import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../src/app/api';
import {
  characterAltName, characterName, charactersView, fetchTitleCharacters,
  groupCharacters, normalizeDegraded, normalizeTitleCharacters, roleLabel,
  seiyuName,
} from '../src/app/characters';

const user = { id: 'u1', username: 'nikita', avatarUrl: null, role: 'admin' as const };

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

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  saveSession({ sessionToken: 'tok-1', user });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const frieren = {
  id: 185457,
  name: 'Frieren',
  russian: 'Фрирен',
  posterUrl: 'https://cdn.example/frieren.jpg',
  role: 'main',
  description: 'Эльфийка-маг.\n\nВторой абзац.',
  seiyu: [{ id: 1, name: 'Atsumi Tanezaki', russian: 'Ацуми Танэдзаки', posterUrl: 'https://cdn.example/seiyu.jpg' }],
};

describe('characters client', () => {
  it('fetch hits the contract path with auth and normalizes', async () => {
    fetchMock.mockResolvedValue(new Response(
      JSON.stringify({ status: 'ok', retryable: false, characters: [frieren], degraded: false }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const data = await fetchTitleCharacters(52991);
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(url).pathname).toBe('/api/catalog/title/52991/characters');
    expect(init.headers.authorization).toContain('Bearer ');
    expect(data.status).toBe('ok');
    expect(data.retryable).toBe(false);
    expect(data.degraded).toBe(false);
    expect(data.characters).toHaveLength(1);
    expect(characterName(data.characters[0])).toBe('Фрирен');
    expect(characterAltName(data.characters[0])).toBe('Frieren');
    expect(seiyuName(data.characters[0].seiyu[0])).toBe('Ацуми Танэдзаки');
  });

  it('garbage entries are dropped, unknown role is supporting, dupes collapse', () => {
    const data = normalizeTitleCharacters({
      characters: [
        frieren,
        { ...frieren },
        { id: 'x', name: 'Мусор' },
        { id: 2 },
        null,
        'строка',
        { id: 3, name: 'Fern', russian: '  ', posterUrl: '/relative.jpg', role: 'weird', spoiler: 'yes' },
      ],
    });
    expect(data.characters.map((c) => c.id)).toEqual([185457, 3]);
    const fern = data.characters[1];
    expect(fern.russian).toBeNull();
    expect(fern.posterUrl).toBeNull();
    expect(fern.role).toBe('supporting');
    expect(fern.spoiler).toBe(false);
    expect(fern.description).toBeNull();
    expect(fern.seiyu).toEqual([]);
    expect(characterName(fern)).toBe('Fern');
    expect(characterAltName(fern)).toBeNull();
  });

  it('spoiler flag and seiyu dedupe survive normalization', () => {
    const data = normalizeTitleCharacters({
      characters: [{
        ...frieren,
        spoiler: true,
        seiyu: [frieren.seiyu[0], frieren.seiyu[0], { id: 0, name: 'Нет' }, { name: 'Без id' }],
      }],
    });
    expect(data.characters[0].spoiler).toBe(true);
    expect(data.characters[0].seiyu).toHaveLength(1);
  });

  it('empty is honest and shows no retry, error does', () => {
    const empty = normalizeTitleCharacters({ status: 'empty', retryable: false, characters: [] });
    expect(empty).toEqual({ status: 'empty', retryable: false, characters: [], degraded: false });
    expect(charactersView(empty)).toEqual({ kind: 'empty', showRetry: false, degraded: false });

    const error = normalizeTitleCharacters({ status: 'error', retryable: true, characters: [] });
    expect(error.status).toBe('error');
    expect(charactersView(error)).toEqual({ kind: 'error', showRetry: true, degraded: false });

    const fatal = normalizeTitleCharacters({ status: 'error', retryable: false, characters: [] });
    expect(charactersView(fatal)).toEqual({ kind: 'error', showRetry: false, degraded: false });
  });

  it('degraded list is shown without retry', () => {
    const data = normalizeTitleCharacters({
      status: 'ok', retryable: false, characters: [frieren], degraded: true,
    });
    expect(data.status).toBe('ok');
    expect(data.characters).toHaveLength(1);
    expect(charactersView(data)).toEqual({ kind: 'list', showRetry: false, degraded: true });
  });

  it('old payloads without status normalize by characters/degraded', () => {
    expect(normalizeTitleCharacters({ characters: [frieren] }).status).toBe('ok');
    expect(normalizeTitleCharacters({})).toEqual({
      status: 'empty', retryable: false, characters: [], degraded: false,
    });
    // Пусто + degraded в старом формате — временная недоступность, не честное пусто.
    const degradedEmpty = normalizeTitleCharacters({ characters: [], degraded: true });
    expect(degradedEmpty.status).toBe('error');
    expect(charactersView(degradedEmpty).showRetry).toBe(true);
    expect(normalizeDegraded('shikimori_unavailable')).toBe(true);
    expect(normalizeDegraded(['shikimori'])).toBe(true);
    expect(normalizeDegraded([])).toBe(false);
    expect(normalizeDegraded('')).toBe(false);
    expect(normalizeDegraded(undefined)).toBe(false);
  });

  it('garbage payload is a retryable error, not honest empty', () => {
    for (const raw of [null, 'строка', 42, [frieren]]) {
      const data = normalizeTitleCharacters(raw);
      expect(data.status).toBe('error');
      expect(data.retryable).toBe(true);
      expect(data.characters).toEqual([]);
    }
  });

  it('network failure and 5xx become retryable error, retry refetches', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const network = await fetchTitleCharacters(28977);
    expect(network).toEqual({
      status: 'error', retryable: true, characters: [], degraded: false,
    });

    fetchMock.mockResolvedValueOnce(new Response('upstream down', { status: 502 }));
    const upstream = await fetchTitleCharacters(28977);
    expect(upstream.status).toBe('error');
    expect(upstream.retryable).toBe(true);

    // «Повторить» — новый запрос того же тайтла, после восстановления список есть.
    fetchMock.mockResolvedValueOnce(new Response(
      JSON.stringify({ status: 'ok', retryable: false, characters: [frieren] }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const retried = await fetchTitleCharacters(28977);
    expect(retried.status).toBe('ok');
    expect(retried.characters).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [url] of fetchMock.mock.calls) {
      expect(new URL(url).pathname).toBe('/api/catalog/title/28977/characters');
    }
  });

  it('401 is an error without retry (session already cleared)', async () => {
    fetchMock.mockResolvedValue(new Response(
      JSON.stringify({ error: { code: 'unauthorized', message: 'нет сессии' } }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    ));
    const data = await fetchTitleCharacters(9253);
    expect(data.status).toBe('error');
    expect(data.retryable).toBe(false);
  });

  it('groups keep backend order and role labels are Russian', () => {
    const { characters } = normalizeTitleCharacters({
      characters: [
        { id: 1, name: 'A', role: 'supporting' },
        { id: 2, name: 'B', role: 'main' },
        { id: 3, name: 'C', role: 'main' },
        { id: 4, name: 'D', role: 'supporting' },
      ],
    });
    const groups = groupCharacters(characters);
    expect(groups.main.map((c) => c.id)).toEqual([2, 3]);
    expect(groups.supporting.map((c) => c.id)).toEqual([1, 4]);
    expect(roleLabel('main')).toBe('Главная роль');
    expect(roleLabel('supporting')).toBe('Второстепенная роль');
  });
});
