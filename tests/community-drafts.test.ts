import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCommunityDraft, communityDraftKey, isEmptyCommunityDraft,
  readCommunityDraft, saveCommunityDraft,
} from '../src/app/community-drafts';
import {
  COMMUNITY_DRAFT_PREFIX, clearPersonalStorageKeys, handleSessionStorageEvent,
  isPersonalStorageKey, sessionOwnerId,
} from '../src/app/schemas';
import { clearSession, saveSession, updateSessionUser } from '../src/app/api';

const sessionRaw = (id: string, token = `tok-${id}`) => JSON.stringify({
  sessionToken: token,
  user: { id, username: id, avatarUrl: null, role: 'member' },
});
const userOf = (id: string) => ({
  id, username: id, avatarUrl: null, role: 'member' as const,
});

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => { map.delete(k); },
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  // Черновик личный: пишется только при живой сессии владельца.
  localStorage.setItem('anhub.session', sessionRaw('u1'));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ключ черновика', () => {
  it('различает тайтл, тип формы и родителя ответа', () => {
    const keys = [
      communityDraftKey(52991, 'review'),
      communityDraftKey(52991, 'comment'),
      communityDraftKey(52991, 'comment', 'c1'),
      communityDraftKey(52991, 'comment', 'c2'),
      communityDraftKey(52991, 'review-reply', 'r1'),
      communityDraftKey(52991, 'review-reply', 'r1', 'm1'),
      communityDraftKey(52991, 'review-reply', 'r1', 'm2'),
      communityDraftKey(123, 'comment'),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(key.startsWith(COMMUNITY_DRAFT_PREFIX)).toBe(true);
  });

  it('двоеточие в id родителя не склеивает разные формы', () => {
    expect(communityDraftKey(1, 'review-reply', 'a:b'))
      .not.toBe(communityDraftKey(1, 'review-reply', 'a', 'b'));
  });
});

describe('сохранение и восстановление', () => {
  it('текст, спойлер и вердикт отзыва переживают перечитывание', () => {
    const key = communityDraftKey(52991, 'review');
    saveCommunityDraft(key, { body: 'Длинный отзыв', spoiler: true, recommended: false });
    expect(readCommunityDraft(key)).toEqual({
      body: 'Длинный отзыв', spoiler: true, recommended: false,
    });
  });

  it('ответы разным родителям не смешиваются', () => {
    const first = communityDraftKey(52991, 'comment', 'c1');
    const second = communityDraftKey(52991, 'comment', 'c2');
    saveCommunityDraft(first, { body: 'Первому', spoiler: false });
    saveCommunityDraft(second, { body: 'Второму', spoiler: true });
    expect(readCommunityDraft(first)?.body).toBe('Первому');
    expect(readCommunityDraft(second)).toEqual({ body: 'Второму', spoiler: true });
    clearCommunityDraft(first);
    expect(readCommunityDraft(first)).toBeNull();
    expect(readCommunityDraft(second)?.body).toBe('Второму');
  });

  it('пустой черновик запись не оставляет и стирает прежнюю', () => {
    const key = communityDraftKey(52991, 'comment');
    saveCommunityDraft(key, { body: 'Текст', spoiler: false });
    saveCommunityDraft(key, { body: '', spoiler: false });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(readCommunityDraft(key)).toBeNull();
    expect(isEmptyCommunityDraft({ body: '', spoiler: false, recommended: null })).toBe(true);
    expect(isEmptyCommunityDraft({ body: '', spoiler: true })).toBe(false);
  });

  it('без сессии черновик не пишется и не воскресает после очистки', () => {
    const key = communityDraftKey(52991, 'comment');
    localStorage.removeItem('anhub.session');
    saveCommunityDraft(key, { body: 'Чужой текст', spoiler: false });
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('неизвестные поля записи новой версии не затираются', () => {
    const key = communityDraftKey(52991, 'comment');
    sessionStorage.setItem(key, JSON.stringify({
      body: 'Старый', spoiler: false, ownerId: 'u1', futureField: 'keep-me',
    }));
    saveCommunityDraft(key, { body: 'Новый', spoiler: true });
    expect(JSON.parse(sessionStorage.getItem(key)!))
      .toMatchObject({ body: 'Новый', spoiler: true, futureField: 'keep-me' });
  });
});

describe('битые данные storage', () => {
  it('битый JSON и чужая форма записи дают null, а не падение', () => {
    const key = communityDraftKey(52991, 'comment');
    for (const raw of ['not json', '"строка"', '[1,2]', '{"body":42}', '{"spoiler":true}']) {
      sessionStorage.setItem(key, raw);
      expect(readCommunityDraft(key)).toBeNull();
    }
  });

  it('после битой записи форма сохраняет новый черновик', () => {
    const key = communityDraftKey(52991, 'comment');
    sessionStorage.setItem(key, 'not json');
    saveCommunityDraft(key, { body: 'Свежий текст', spoiler: false });
    expect(readCommunityDraft(key)?.body).toBe('Свежий текст');
  });
});

describe('очистка личных данных', () => {
  it('ключ черновика личный, чужие ключи очистка не трогает', () => {
    const key = communityDraftKey(52991, 'review');
    expect(isPersonalStorageKey(key)).toBe(true);
    saveCommunityDraft(key, { body: 'Личный отзыв', spoiler: false });
    sessionStorage.setItem('anhub.pwa.updateEventReported', '1');
    clearPersonalStorageKeys(sessionStorage);
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(sessionStorage.getItem('anhub.pwa.updateEventReported')).toBe('1');
  });

  it('выход и 401 через clearSession чистят черновики из sessionStorage', () => {
    const reviewKey = communityDraftKey(52991, 'review');
    const replyKey = communityDraftKey(52991, 'comment', 'c1');
    saveCommunityDraft(reviewKey, { body: 'Отзыв', spoiler: true, recommended: true });
    saveCommunityDraft(replyKey, { body: 'Ответ', spoiler: false });
    clearSession();
    expect(sessionStorage.getItem(reviewKey)).toBeNull();
    expect(sessionStorage.getItem(replyKey)).toBeNull();
    expect(localStorage.getItem('anhub.session')).toBeNull();
  });
});

describe('владелец черновика', () => {
  it('запись несёт ownerId и читается только своей живой сессией', () => {
    const key = communityDraftKey(52991, 'comment');
    saveCommunityDraft(key, { body: 'Мой текст', spoiler: false });
    expect(JSON.parse(sessionStorage.getItem(key)!).ownerId).toBe('u1');
    expect(readCommunityDraft(key)?.body).toBe('Мой текст');
    // Обновление токена того же участника черновик не теряет.
    localStorage.setItem('anhub.session', sessionRaw('u1', 'tok-new'));
    expect(readCommunityDraft(key)?.body).toBe('Мой текст');
  });

  it('гость чужой черновик не видит, запись удаляется', () => {
    const key = communityDraftKey(52991, 'comment');
    saveCommunityDraft(key, { body: 'Личный текст', spoiler: true });
    localStorage.removeItem('anhub.session');
    expect(readCommunityDraft(key)).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('другой участник чужой черновик не видит, запись удаляется', () => {
    const key = communityDraftKey(52991, 'review');
    saveCommunityDraft(key, { body: 'Отзыв первого', spoiler: false, recommended: true });
    localStorage.setItem('anhub.session', sessionRaw('u2'));
    expect(readCommunityDraft(key)).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('запись без владельца и сессия без токена или id текста не дают', () => {
    const key = communityDraftKey(52991, 'comment');
    sessionStorage.setItem(key, JSON.stringify({ body: 'Старый формат', spoiler: false }));
    expect(readCommunityDraft(key)).toBeNull();
    expect(sessionStorage.getItem(key)).toBeNull();
    saveCommunityDraft(key, { body: 'Мой', spoiler: false });
    localStorage.setItem('anhub.session', '{"user":{"id":"u1"}}');
    expect(readCommunityDraft(key)).toBeNull();
    expect(sessionOwnerId('{"sessionToken":"t","user":{}}')).toBeNull();
    expect(sessionOwnerId('not json')).toBeNull();
    expect(sessionOwnerId(null)).toBeNull();
  });

  it('чужую запись новый владелец перезаписывает целиком, без её полей', () => {
    const key = communityDraftKey(52991, 'comment');
    sessionStorage.setItem(key, JSON.stringify({
      body: 'Чужой', spoiler: true, ownerId: 'u2', futureField: 'secret',
    }));
    saveCommunityDraft(key, { body: 'Мой новый', spoiler: false });
    const record = JSON.parse(sessionStorage.getItem(key)!);
    expect(record).toEqual({ body: 'Мой новый', spoiler: false, ownerId: 'u1' });
    expect(readCommunityDraft(key)?.body).toBe('Мой новый');
  });
});

describe('смена сессии в соседней вкладке', () => {
  const seedDrafts = () => {
    const reviewKey = communityDraftKey(52991, 'review');
    const replyKey = communityDraftKey(52991, 'comment', 'c1');
    saveCommunityDraft(reviewKey, { body: 'Отзыв', spoiler: false, recommended: true });
    saveCommunityDraft(replyKey, { body: 'Ответ', spoiler: false });
    return [reviewKey, replyKey];
  };

  it('удаление сессии (выход и 401) чистит черновики этой вкладки', () => {
    const keys = seedDrafts();
    handleSessionStorageEvent({
      key: 'anhub.session', oldValue: sessionRaw('u1'), newValue: null,
    });
    for (const key of keys) expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('смена аккаунта и localStorage.clear() чистят черновики', () => {
    let keys = seedDrafts();
    handleSessionStorageEvent({
      key: 'anhub.session', oldValue: sessionRaw('u1'), newValue: sessionRaw('u2'),
    });
    for (const key of keys) expect(sessionStorage.getItem(key)).toBeNull();
    keys = seedDrafts();
    handleSessionStorageEvent({ key: null, oldValue: null, newValue: null });
    for (const key of keys) expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('вход поверх оставшегося черновика чистит его, тот же участник — нет', () => {
    const keys = seedDrafts();
    // Профиль или токен того же участника обновился в соседней вкладке.
    handleSessionStorageEvent({
      key: 'anhub.session', oldValue: sessionRaw('u1'), newValue: sessionRaw('u1', 'tok-2'),
    });
    for (const key of keys) expect(sessionStorage.getItem(key)).not.toBeNull();
    // Чужие ключи storage черновики не трогают.
    handleSessionStorageEvent({ key: 'anhub.settings', oldValue: '1', newValue: null });
    for (const key of keys) expect(sessionStorage.getItem(key)).not.toBeNull();
    // Сессии не было, в соседней вкладке вошли: оставшийся черновик чужой.
    handleSessionStorageEvent({
      key: 'anhub.session', oldValue: null, newValue: sessionRaw('u1'),
    });
    for (const key of keys) expect(sessionStorage.getItem(key)).toBeNull();
  });
});

describe('saveSession и смена аккаунта в своей вкладке', () => {
  it('вход другим участником чистит черновики до новой сессии', () => {
    const key = communityDraftKey(52991, 'comment');
    saveCommunityDraft(key, { body: 'Текст первого', spoiler: false });
    saveSession({ sessionToken: 'tok-u2', user: userOf('u2') });
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(readCommunityDraft(key)).toBeNull();
  });

  it('первый вход поверх оставшегося черновика чистит его', () => {
    const key = communityDraftKey(52991, 'comment');
    saveCommunityDraft(key, { body: 'Оставшийся', spoiler: false });
    localStorage.removeItem('anhub.session');
    saveSession({ sessionToken: 'tok-u1', user: userOf('u1') });
    expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('тот же участник при обновлении профиля и токена черновик сохраняет', () => {
    const key = communityDraftKey(52991, 'comment');
    saveCommunityDraft(key, { body: 'Мой черновик', spoiler: true });
    updateSessionUser({ ...userOf('u1'), displayName: 'Новое имя' });
    expect(readCommunityDraft(key)?.body).toBe('Мой черновик');
    saveSession({ sessionToken: 'tok-refreshed', user: userOf('u1') });
    expect(readCommunityDraft(key)).toEqual({ body: 'Мой черновик', spoiler: true });
  });
});
