import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../src/app/api';
import {
  fetchCommunitySummary, normalizeCommunitySummary,
} from '../src/app/community-summary';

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubGlobal('sessionStorage', memoryStorage());
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  saveSession({
    sessionToken: 'token-1',
    user: { id: 'u1', username: 'nikita', avatarUrl: null, role: 'member' },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('нормализация community-summary', () => {
  it('контрактная форма production, включая честные нули пустого тайтла', () => {
    expect(normalizeCommunitySummary({
      titleId: 28977,
      reviews: { total: 0, recommended: 0, notRecommended: 0 },
      comments: { total: 0 },
    }, 28977)).toEqual({
      titleId: 28977,
      reviews: { total: 0, recommended: 0, notRecommended: 0 },
      comments: { total: 0 },
    });
    expect(normalizeCommunitySummary({
      titleId: 52991,
      reviews: { total: 3, recommended: 2, notRecommended: 1 },
      comments: { total: 5 },
    })).toEqual({
      titleId: 52991,
      reviews: { total: 3, recommended: 2, notRecommended: 1 },
      comments: { total: 5 },
    });
  });

  it('data-обёртка, snake_case и строки-числа', () => {
    expect(normalizeCommunitySummary({
      data: {
        title_id: '52991',
        reviews: { total: '3', recommended: '2', not_recommended: 1 },
        comments: { total: '5' },
      },
    })).toEqual({
      titleId: 52991,
      reviews: { total: 3, recommended: 2, notRecommended: 1 },
      comments: { total: 5 },
    });
  });

  it('total отзывов восстанавливается из частей и не бывает меньше их суммы', () => {
    expect(normalizeCommunitySummary({
      titleId: 1,
      reviews: { recommended: 2, notRecommended: 1 },
      comments: { total: 0 },
    })?.reviews.total).toBe(3);
    expect(normalizeCommunitySummary({
      titleId: 1,
      reviews: { total: 1, recommended: 2, notRecommended: 1 },
      comments: { total: 0 },
    })?.reviews.total).toBe(3);
  });

  it('битый ответ — null, а не выдуманные нули', () => {
    for (const raw of [
      null,
      'мусор',
      {},
      { titleId: 1 },
      { titleId: 1, reviews: { total: 0, recommended: 0, notRecommended: 0 } },
      { titleId: 1, comments: { total: 0 } },
      {
        titleId: 1,
        reviews: { total: -1, recommended: 0, notRecommended: 0 },
        comments: { total: 0 },
      },
      {
        titleId: 1,
        reviews: { total: 0, recommended: 0, notRecommended: 0 },
        comments: { total: 'нет' },
      },
      {
        titleId: 0,
        reviews: { total: 0, recommended: 0, notRecommended: 0 },
        comments: { total: 0 },
      },
    ]) {
      expect(normalizeCommunitySummary(raw)).toBeNull();
    }
  });

  it('ответ чужого тайтла отбрасывается (гонка смены страницы)', () => {
    expect(normalizeCommunitySummary({
      titleId: 52991,
      reviews: { total: 3, recommended: 2, notRecommended: 1 },
      comments: { total: 5 },
    }, 28977)).toBeNull();
  });
});

describe('fetchCommunitySummary', () => {
  it('ходит в community-summary с сессией', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      titleId: 28977,
      reviews: { total: 0, recommended: 0, notRecommended: 0 },
      comments: { total: 0 },
    }));
    await expect(fetchCommunitySummary(28977)).resolves.toEqual({
      titleId: 28977,
      reviews: { total: 0, recommended: 0, notRecommended: 0 },
      comments: { total: 0 },
    });
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    expect(url).toContain('/api/social/titles/28977/community-summary');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer token-1');
  });

  it('битый ответ и ошибка сервера — исключение, а не нули', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ titleId: 28977 }));
    await expect(fetchCommunitySummary(28977)).rejects.toThrow();
    fetchMock.mockResolvedValue(jsonResponse(
      { error: { code: 'internal', message: 'Сбой' } },
      500,
    ));
    await expect(fetchCommunitySummary(28977)).rejects.toThrow();
  });
});
