import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCommunityDraft, communityDraftKey, isEmptyCommunityDraft,
  readCommunityDraft, saveCommunityDraft,
} from '../src/app/community-drafts';
import {
  COMMUNITY_DRAFT_PREFIX, clearPersonalStorageKeys, isPersonalStorageKey,
} from '../src/app/schemas';
import { clearSession } from '../src/app/api';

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
  // Черновик личный: пишется только при живой сессии.
  localStorage.setItem('anhub.session', '{"sessionToken":"tok"}');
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
      body: 'Старый', spoiler: false, futureField: 'keep-me',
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
