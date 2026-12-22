// Черновики форм обсуждения (отзыв, комментарий, ответы) в
// sessionStorage: уход со страницы тайтла и возврат в той же вкладке
// текст не теряют, закрытие вкладки черновик уносит с собой. Одна
// запись на форму: ключ по тайтлу, типу формы и родителю ответа, чтобы
// ответы разным участникам и веткам не смешивались. Редактирование
// существующего сообщения черновиком не перекрывается: формы правки
// этот модуль не используют. Ключ и очистка при выходе и 401 живут в
// центральном реестре схем (schemas.ts), здесь только чтение и запись.
import {
  COMMUNITY_DRAFT_PREFIX, STORAGE_KEYS, unknownRecordFields,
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

function hasSession(): boolean {
  try {
    const store = (globalThis as Record<string, unknown>).localStorage as Storage | null;
    return Boolean(store?.getItem(STORAGE_KEYS.session));
  } catch {
    return false;
  }
}

/** Пустой черновик не храним: форма без текста и выборов записи не оставляет. */
export function isEmptyCommunityDraft(draft: CommunityDraft): boolean {
  return draft.body === '' && !draft.spoiler
    && (draft.recommended === undefined || draft.recommended === null);
}

/**
 * Прочитать черновик формы. Битый JSON, чужая форма записи и недоступный
 * storage дают null: форма открывается пустой, а не падает. Запись при
 * этом не удаляем: ее могла оставить более новая версия приложения.
 */
export function readCommunityDraft(key: string): CommunityDraft | null {
  try {
    const raw = sessionStore()?.getItem(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    if (typeof record.body !== 'string') return null;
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
 * Сохранить черновик по мере ввода. Без сессии не пишем: после выхода
 * или 401 открытая форма не должна воскрешать только что очищенный
 * личный текст. Неизвестные поля записи новой версии сохраняются.
 */
export function saveCommunityDraft(key: string, draft: CommunityDraft): void {
  try {
    const store = sessionStore();
    if (!store) return;
    if (isEmptyCommunityDraft(draft)) {
      store.removeItem(key);
      return;
    }
    if (!hasSession()) return;
    const preserved = unknownRecordFields(
      store.getItem(key), ['body', 'spoiler', 'recommended'],
    );
    store.setItem(key, JSON.stringify({ ...preserved, ...draft }));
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
