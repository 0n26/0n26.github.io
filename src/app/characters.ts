// Персонажи тайтла с Shikimori: клиент контракта
// GET /api/catalog/title/{shikimoriId}/characters (сессия обязательна).
// Ответ нормализуется защитно: мусор контракта не должен ронять страницу
// тайтла, блок персонажей просто покажет тихий откат.
import { apiRequest } from './api';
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

export interface TitleCharacters {
  characters: TitleCharacter[];
  /** Backend честно сказал, что данные неполные (Shikimori лёг/кэш частичный). */
  degraded: boolean;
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
  if (!data) return { characters: [], degraded: false };
  return {
    characters: normalizeCharacters(data.characters),
    degraded: normalizeDegraded(data.degraded),
  };
}

export async function fetchTitleCharacters(shikimoriId: number): Promise<TitleCharacters> {
  const data = await apiRequest<unknown>(
    `/api/catalog/title/${shikimoriId}/characters`,
    { auth: true },
  );
  return normalizeTitleCharacters(data);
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
