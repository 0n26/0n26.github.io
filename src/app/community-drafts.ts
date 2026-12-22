// Черновики форм обсуждения (отзыв, комментарий, ответы) в
// sessionStorage: уход со страницы тайтла и возврат в той же вкладке
// текст не теряют, закрытие вкладки черновик уносит с собой. Одна
// запись на форму: ключ по тайтлу, типу формы и родителю ответа, чтобы
// ответы разным участникам и веткам не смешивались. Редактирование
// существующего сообщения черновиком не перекрывается: формы правки
// этот модуль не используют. Запись привязана к владельцу: читается
// только при живой сессии того же участника, гость и другой участник
// чужой текст не видят даже если очистка по storage-событию соседней
// вкладки или при смене аккаунта (schemas.ts, api.ts) не сработала —
// например, вкладка с черновиком была перезагружена на страницу без
// этого ленивого модуля. Ключ и очистка живут в реестре схем.
import {
  COMMUNITY_DRAFT_PREFIX, STORAGE_KEYS, sessionOwnerId, unknownRecordFields,
} from './schemas';

/**
 * Тип формы создания: отзыв тайтла, комментарий тайтла (ответ на
 * комментарий несет родителя) и ответ в ветке отзыва (родитель: отзыв,
 * а для ответа на сообщение ветки еще и это сообщение).
 */
export type CommunityDraftKind = 'review' | 'comment' | 'review-reply';

export interface CommunityDraft {
  body: string;
  spoiler: boolean;
  /** Вердикт отзыва; у комментариев и ответов поля нет. */
  recommended?: boolean | null;
}

/**
 * Ключ черновика: тайтл, тип формы и цепочка родителей. Сегменты
 * родителей кодируются, поэтому двоеточие внутри id не склеит две
 * разные формы в один ключ.
 */
export function communityDraftKey(
  titleId: number,
  kind: CommunityDraftKind,
  ...parentIds: string[]
): string {
  const parents = parentIds.map((id) => encodeURIComponent(id));
  return `${COMMUNITY_DRAFT_PREFIX}${[titleId, kind, ...parents].join(':')}`;
}

function sessionStore(): Storage | null {
  try {
    return (globalThis as Record<string, unknown>).sessionStorage as Storage | null ?? null;
  } catch {
    return null;
  }
}

/** Владелец живой сессии этой вкладки; null — гость или битая сессия. */
function currentOwnerId(): string | null {
  try {
    const store = (globalThis as Record<string, unknown>).localStorage as Storage | null;
    return sessionOwnerId(store?.getItem(STORAGE_KEYS.session) ?? null);
  } catch {
    return null;
  }
}

function parseDraftRecord(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Пустой черновик не храним: форма без текста и выборов записи не оставляет. */
export function isEmptyCommunityDraft(draft: CommunityDraft): boolean {
  return draft.body === '' && !draft.spoiler
    && (draft.recommended === undefined || draft.recommended === null);
}

/**
 * Прочитать черновик формы: только владелец при живой сессии. Гость,
 * другой участник и запись без владельца (до привязки) текста не дают,
 * а сама запись при этом удаляется, чтобы чужой текст не доживал в
 * sessionStorage до следующего входа. Битый JSON, чужая форма записи и
 * недоступный storage дают null: форма открывается пустой, а не
 * падает; битую запись не удаляем, ее могла оставить новая версия.
 */
export function readCommunityDraft(key: string): CommunityDraft | null {
  try {
    const store = sessionStore();
    const record = parseDraftRecord(store?.getItem(key) ?? null);
    if (!record || typeof record.body !== 'string') return null;
    const ownerId = currentOwnerId();
    if (!ownerId || record.ownerId !== ownerId) {
      store?.removeItem(key);
      return null;
    }
    const draft: CommunityDraft = {
      body: record.body.slice(0, 4000),
      spoiler: record.spoiler === true,
    };
    if (typeof record.recommended === 'boolean') {
      draft.recommended = record.recommended;
    }
    return isEmptyCommunityDraft(draft) ? null : draft;
  } catch {
    return null;
  }
}

/**
 * Сохранить черновик по мере ввода с привязкой к владельцу живой
 * сессии. Без сессии не пишем: после выхода или 401 открытая форма не
 * должна воскрешать только что очищенный личный текст. Неизвестные
 * поля записи новой версии сохраняются только у того же владельца:
 * чужая запись целиком заменяется, ее поля новому владельцу не текут.
 */
export function saveCommunityDraft(key: string, draft: CommunityDraft): void {
  try {
    const store = sessionStore();
    if (!store) return;
    if (isEmptyCommunityDraft(draft)) {
      store.removeItem(key);
      return;
    }
    const ownerId = currentOwnerId();
    if (!ownerId) return;
    const raw = store.getItem(key);
    const preserved = parseDraftRecord(raw)?.ownerId === ownerId
      ? unknownRecordFields(raw, ['body', 'spoiler', 'recommended', 'ownerId'])
      : {};
    store.setItem(key, JSON.stringify({ ...preserved, ...draft, ownerId }));
  } catch {
    /* storage недоступен или переполнен: форма продолжает работать */
  }
}

/** Убрать черновик: успешная отправка или подтвержденная отмена. */
export function clearCommunityDraft(key: string): void {
  try {
    sessionStore()?.removeItem(key);
  } catch {
    /* storage недоступен: чистить нечего */
  }
}
