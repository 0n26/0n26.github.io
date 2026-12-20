// Персонажи тайтла с Shikimori: клиент контракта
// GET /api/catalog/title/{shikimoriId}/characters (сессия обязательна).
// Контракт: { status: 'ok' | 'empty' | 'error', retryable, characters,
// degraded? } при HTTP 200 и валидной сессии. Пустой список и ошибка —
// разные состояния: empty честно значит «персонажей нет» и кнопки
// «Повторить» не показывает, error с retryable — ошибка с повтором,
// degraded — частичный/устаревший список без повтора. Сетевой сбой и
// 5xx трактуются как error. Ответы старого формата без status
// нормализуются по characters/degraded (обратная совместимость).
import { ApiError, apiRequest } from './api';
import { normalizeDescription } from './catalog';

export type CharacterRole = 'main' | 'supporting';

export interface Seiyu {
  id: number;
  name: string;
  russian: string | null;
  posterUrl: string | null;
}

export interface TitleCharacter {
  id: number;
  name: string;
  russian: string | null;
  posterUrl: string | null;
  role: CharacterRole;
  /** Plain text от backend (BBCode/HTML уже почищены); null — описания нет. */
  description: string | null;
  seiyu: Seiyu[];
  /** Спойлерный персонаж: карточка не показывает имя/постер до клика. */
  spoiler: boolean;
}

export type TitleCharactersStatus = 'ok' | 'empty' | 'error';

export interface TitleCharacters {
  status: TitleCharactersStatus;
  /** Повтор имеет смысл: true только у ошибки, которую можно перезапросить. */
  retryable: boolean;
  characters: TitleCharacter[];
  /** Backend честно сказал, что данные неполные (Shikimori лёг/кэш частичный). */
  degraded: boolean;
}

/** Что показывает блок: список, честное пусто или ошибку (и нужна ли кнопка). */
export interface CharactersView {
  kind: 'list' | 'empty' | 'error';
  showRetry: boolean;
  degraded: boolean;
}

export function charactersView(data: TitleCharacters): CharactersView {
  if (data.status === 'error') {
    return { kind: 'error', showRetry: data.retryable, degraded: data.degraded };
  }
  if (data.status === 'empty' || data.characters.length === 0) {
    return { kind: 'empty', showRetry: false, degraded: data.degraded };
  }
  return { kind: 'list', showRetry: false, degraded: data.degraded };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function positiveId(value: unknown): number | null {
  const id = typeof value === 'number' ? value : Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Постеры только абсолютные http(s): относительный мусор не рендерим. */
function posterUrl(value: unknown): string | null {
  const url = text(value);
  return url && /^https?:\/\//i.test(url) ? url : null;
}

export function normalizeSeiyu(raw: unknown): Seiyu[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const result: Seiyu[] = [];
  for (const item of raw) {
    const entry = record(item);
    if (!entry) continue;
    const id = positiveId(entry.id);
    const name = text(entry.name) ?? text(entry.russian);
    if (id === null || !name || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      name,
      russian: text(entry.russian),
      posterUrl: posterUrl(entry.posterUrl),
    });
  }
  return result;
}

export function normalizeCharacters(raw: unknown): TitleCharacter[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const result: TitleCharacter[] = [];
  for (const item of raw) {
    const entry = record(item);
    if (!entry) continue;
    const id = positiveId(entry.id);
    const name = text(entry.name) ?? text(entry.russian);
    if (id === null || !name || seen.has(id)) continue;
    seen.add(id);
    result.push({
      id,
      name,
      russian: text(entry.russian),
      posterUrl: posterUrl(entry.posterUrl),
      role: entry.role === 'main' ? 'main' : 'supporting',
      description: normalizeDescription(entry.description),
      seiyu: normalizeSeiyu(entry.seiyu),
      spoiler: entry.spoiler === true,
    });
  }
  return result;
}

/** degraded контракта: boolean, строка-причина или список причин. */
export function normalizeDegraded(raw: unknown): boolean {
  if (raw === true) return true;
  if (typeof raw === 'string') return raw.trim().length > 0;
  if (Array.isArray(raw)) return raw.length > 0;
  return false;
}

export function normalizeTitleCharacters(raw: unknown): TitleCharacters {
  const data = record(raw);
  if (!data) {
    // Не объект контракта — это сбой, а не честное «персонажей нет».
    return { status: 'error', retryable: true, characters: [], degraded: false };
  }
  const characters = normalizeCharacters(data.characters);
  const degraded = normalizeDegraded(data.degraded);
  const declared = data.status === 'ok' || data.status === 'empty' || data.status === 'error'
    ? data.status
    : null;

  if (characters.length > 0 && declared !== 'empty') {
    // Список есть — показываем его, даже если статус сказал error:
    // частичные данные честнее пустой ошибки, пометим их degraded.
    return {
      status: 'ok',
      retryable: false,
      characters,
      degraded: degraded || declared === 'error',
    };
  }
  if (declared === 'error') {
    return {
      status: 'error',
      // retryable по контракту boolean; отсутствие поля у ошибки —
      // старый формат, повтор разрешён, явный false уважаем.
      retryable: data.retryable !== false,
      characters: [],
      degraded,
    };
  }
  if (characters.length === 0 && degraded && declared !== 'empty') {
    // Пусто + degraded — «данные временно не отдаются», а не честное
    // «персонажей нет»: это ошибка, и повтор тут уместен. Явный empty
    // контракта уважаем как честное пусто даже со stray degraded.
    return {
      status: 'error',
      retryable: data.retryable !== false,
      characters: [],
      degraded: true,
    };
  }
  // declared empty/ok без списка и старый формат без degraded — честное пусто.
  return { status: 'empty', retryable: false, characters: [], degraded };
}

export async function fetchTitleCharacters(shikimoriId: number): Promise<TitleCharacters> {
  try {
    const data = await apiRequest<unknown>(
      `/api/catalog/title/${shikimoriId}/characters`,
      { auth: true },
    );
    return normalizeTitleCharacters(data);
  } catch (error) {
    // Сетевой сбой (status 0) и 5xx — временная ошибка с повтором.
    // 401/403/404 повтором не лечатся: сессия уже сброшена в apiRequest
    // либо тайтла нет, кнопка только зациклила бы запрос.
    const status = error instanceof ApiError ? error.status : 0;
    return {
      status: 'error',
      retryable: status === 0 || status >= 500,
      characters: [],
      degraded: false,
    };
  }
}

/** Отображаемое имя: русское, если backend его отдал. */
export function characterName(character: TitleCharacter): string {
  return character.russian ?? character.name;
}

/** Второе имя для подписи, если отличается от отображаемого. */
export function characterAltName(character: TitleCharacter): string | null {
  const shown = characterName(character);
  const alt = character.russian ? character.name : null;
  return alt && alt !== shown ? alt : null;
}

export function seiyuName(seiyu: Seiyu): string {
  return seiyu.russian ?? seiyu.name;
}

export function roleLabel(role: CharacterRole): string {
  return role === 'main' ? 'Главная роль' : 'Второстепенная роль';
}

/** Группы для сетки; порядок внутри группы — как отдал backend. */
export function groupCharacters(characters: TitleCharacter[]): {
  main: TitleCharacter[];
  supporting: TitleCharacter[];
} {
  return {
    main: characters.filter((c) => c.role === 'main'),
    supporting: characters.filter((c) => c.role === 'supporting'),
  };
}
