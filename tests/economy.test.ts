import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buyFromMarket, buyShopItem, cancelListing, cardDisplayName, craftBadge, economyErrorMessage,
  equipItem, fetchEconomyMe, fetchInventory, fetchLedger, fetchMarket,
  fetchProfileEconomy, fetchShop, formatPoints, formatPointsWithWord,
  buyButtonLabel, framePaint, groupListings, itemImageUrl, ledgerReasonLabel, listOnMarket,
  missingPoints,
  marketFee, maybeDropCheck, normalizeProfileEconomy, pointsWord, rarityLabel,
  safeCssPaint, safeImageUrl, sellerReceives, unequipKind,
  type MarketListing,
} from '../src/app/economy';
import { ApiError, saveSession } from '../src/app/api';
import { matchRoute, titleFor } from '../src/app/router';
import { CHANGELOG } from '../src/app/changelog';

describe('economy formatting', () => {
  it('groups thousands and survives garbage', () => {
    expect(formatPoints(0)).toBe('0');
    expect(formatPoints(999)).toBe('999');
    expect(formatPoints(12345)).toMatch(/12.345/);
    expect(formatPoints(1234567)).toMatch(/1.234.567/);
    expect(formatPoints(Number.NaN)).toBe('0');
    expect(formatPoints(-2500)).toMatch(/-2.500/);
  });

  it('declines очки in Russian', () => {
    expect(pointsWord(1)).toBe('очко');
    expect(pointsWord(2)).toBe('очка');
    expect(pointsWord(5)).toBe('очков');
    expect(pointsWord(11)).toBe('очков');
    expect(pointsWord(21)).toBe('очко');
    expect(pointsWord(112)).toBe('очков');
    expect(formatPointsWithWord(1)).toBe('1 очко');
  });

  it('rarity and ledger reasons have text labels', () => {
    expect(rarityLabel('rare')).toBe('Редкая');
    expect(rarityLabel('legendary')).toBe('Легендарная');
    expect(rarityLabel('weird')).toBe('weird');
    expect(ledgerReasonLabel('market_sell')).toContain('Продажа');
    expect(ledgerReasonLabel('unknown_reason')).toBe('unknown reason');
    // Реальные причины backend не показываются участнику как есть.
    expect(ledgerReasonLabel('activity:list:52991')).toBe('Тайтл добавлен в список');
    expect(ledgerReasonLabel('activity:episodes:52991')).toBe('Просмотр серий');
    expect(ledgerReasonLabel('activity:completed:52991')).toBe('Тайтл просмотрен');
    expect(ledgerReasonLabel('activity:achievement:first_title')).toBe('Достижение');
    expect(ledgerReasonLabel('shop:bg-frieren')).toBe('Покупка в магазине');
    expect(ledgerReasonLabel('market:buy:card:52991:5')).toBe('Покупка на площадке');
    expect(ledgerReasonLabel('market:sale:frame-neon')).toBe('Продажа на площадке');
    expect(ledgerReasonLabel('craft:set:52991')).toBe('Крафт значка набора');
    expect(ledgerReasonLabel('social:review-helpful')).toBe('Отзыв отметили полезным');
    expect(ledgerReasonLabel('refund:showcase_slot')).toBe('Возврат очков');
  });

  it('недостающие очки и доступное имя кнопки покупки', () => {
    expect(missingPoints(100, 500)).toBe(400);
    expect(missingPoints(500, 500)).toBe(0);
    expect(missingPoints(900, 500)).toBe(0);
    expect(missingPoints(Number.NaN, 500)).toBe(0);
    // Доступное имя называет товар и нехватку до нажатия, с группировкой
    // тысяч и склонением; доступный товар — без предупреждения.
    expect(buyButtonLabel('Фон: Фрирен', 400))
      .toBe('Купить: Фон: Фрирен. Не хватает 400 очков');
    expect(buyButtonLabel('Набор карточек', 1))
      .toBe('Купить: Набор карточек. Не хватает 1 очко');
    expect(buyButtonLabel('Слот витрины', 1234)).toMatch(/Не хватает 1.234 очка$/);
    expect(buyButtonLabel('Рамка: неон', 0)).toBe('Купить: Рамка: неон');
  });

  it('market fee is 10% from the seller', () => {
    expect(sellerReceives(1000)).toBe(900);
    expect(marketFee(1000)).toBe(100);
    expect(sellerReceives(99)).toBe(89);
    expect(marketFee(99)).toBe(10);
    expect(sellerReceives(0)).toBe(0);
    // Паритет с backend: комиссия max(1, round(10% цены)) сжигается.
    for (let price = 1; price <= 1000; price++) {
      const commission = Math.max(1, Math.round(price * 0.1));
      expect(sellerReceives(price)).toBe(price - commission);
      expect(marketFee(price)).toBe(commission);
    }
  });
});

function listing(patch: Partial<MarketListing>): MarketListing {
  return {
    id: 'l1', sellerId: 'u2', sellerName: 'Друг', itemKey: 'bg-neon',
    kind: 'background', name: 'Неоновый город', rarity: 'epic',
    price: 500, createdAt: '2026-12-19T10:00:00Z', mine: false, data: {},
    ...patch,
  };
}

describe('card display names', () => {
  it('непопулярный тайтл получает имя из каталога, без каталога — без id', () => {
    const card = { animeId: 12345, cardNo: 3, name: 'Карточка 3 · тайтл 12345' };
    expect(cardDisplayName(card, 'Непопулярное аниме'))
      .toBe('Непопулярное аниме · карточка 3');
    expect(cardDisplayName(card)).toBe('Карточка 3');
    expect(cardDisplayName(card, 'Аниме #12345')).toBe('Карточка 3');
    expect(cardDisplayName(
      { animeId: 52991, cardNo: 5, name: 'Фрирен · карточка 5' },
    )).toBe('Фрирен · карточка 5');
  });
});

describe('market grouping', () => {
  it('groups by itemKey with min price and sorted listings', () => {
    const groups = groupListings([
      listing({ id: 'a', price: 700 }),
      listing({ id: 'b', price: 450, sellerName: 'Аня' }),
      listing({ id: 'c', itemKey: 'frame-gold', kind: 'frame', name: 'Золотая рамка', price: 300 }),
      listing({ id: 'd', price: 900, mine: true }),
    ]);
    expect(groups).toHaveLength(2);
    // Группы сортируются по минимальной цене.
    expect(groups[0].itemKey).toBe('frame-gold');
    expect(groups[0].minPrice).toBe(300);
    expect(groups[1].minPrice).toBe(450);
    expect(groups[1].listings.map((l) => l.id)).toEqual(['b', 'a', 'd']);
    expect(groups[1].hasMine).toBe(true);
    expect(groups[0].hasMine).toBe(false);
  });

  it('empty market groups to nothing', () => {
    expect(groupListings([])).toEqual([]);
  });
});

describe('item data safety', () => {
  it('only http(s) and relative image urls pass', () => {
    expect(safeImageUrl('https://img.example/bg.png')).toBe('https://img.example/bg.png');
    expect(safeImageUrl('/bg.png')).toBe('/bg.png');
    expect(safeImageUrl('javascript:alert(1)')).toBeNull();
    expect(safeImageUrl('//evil.example/bg.png')).toBeNull();
    expect(safeImageUrl('data:image/svg+xml,<svg/>')).toBeNull();
    expect(itemImageUrl({ imageUrl: 'https://img.example/a.jpg' }))
      .toBe('https://img.example/a.jpg');
    expect(itemImageUrl({})).toBeNull();
  });

  it('frame paint accepts colors and gradients, rejects injection', () => {
    expect(safeCssPaint('#FFD700')).toBe('#FFD700');
    expect(safeCssPaint('linear-gradient(135deg, #FFD700, #B85C00)'))
      .toContain('linear-gradient');
    expect(safeCssPaint('red; background: url(evil)')).toBeNull();
    expect(safeCssPaint('url(https://evil.example/x)')).toBeNull();
    expect(safeCssPaint('expression(alert(1))')).toBeNull();
    expect(framePaint({ style: '#8A6D00' })).toBe('#8A6D00');
    expect(framePaint({ style: { gradient: 'linear-gradient(90deg, #111, #eee)' } }))
      .toContain('linear-gradient');
    expect(framePaint({})).toBeNull();
  });
});

describe('profile economy normalization', () => {
  it('tolerates missing and odd shapes from a parallel backend', () => {
    expect(normalizeProfileEconomy(null)).toEqual({
      background: null, frame: null, badges: [], items: [],
    });
    const profile = normalizeProfileEconomy({
      background: { name: 'Неон', rarity: 'epic', data: { imageUrl: 'https://img.example/bg.jpg' } },
      frame: { name: 'Золото', style: '#FFD700' },
      badges: [{ name: 'Значок Фрирен', rarity: 'rare' }, null, 'Старый значок'],
      items: 'мусор',
    });
    expect(profile.background?.name).toBe('Неон');
    expect(itemImageUrl(profile.background?.data ?? {})).toBe('https://img.example/bg.jpg');
    expect(framePaint(profile.frame?.data ?? {})).toBe('#FFD700');
    expect(profile.badges.map((b) => b.name)).toEqual(['Значок Фрирен', 'Старый значок']);
    expect(profile.items).toEqual([]);
  });
});

describe('economy routes and changelog', () => {
  it('shop, inventory and market are clean routes', () => {
    expect(matchRoute('/shop')).toBe('/shop');
    expect(matchRoute('/inventory')).toBe('/inventory');
    expect(matchRoute('/market')).toBe('/market');
    expect(matchRoute('/shop/')).toBe('/shop');
    expect(titleFor('/shop')).toContain('Магазин');
    expect(titleFor('/market')).toContain('площадка');
  });

  it('2.0.0 root changelog describes the economy', () => {
    const text = CHANGELOG.find((entry) => entry.version === '2.0.0')!.items.join('\n');
    expect(text).toContain('экономика и торговая площадка');
    expect(text).toContain('профили, друзья и списки');
  });
});

describe('economy API contract', () => {
  const fetchMock = vi.fn();

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status, headers: { 'content-type': 'application/json' },
    });
  }

  function lastCall(): { path: string; init: RequestInit } {
    const call = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    return { path: new URL(call[0]).pathname + new URL(call[0]).search, init: call[1] };
  }

  beforeEach(() => {
    const storage = (): Storage => {
      const map = new Map<string, string>();
      return {
        get length() { return map.size; },
        clear: () => map.clear(),
        getItem: (k) => map.get(k) ?? null,
        key: (i) => [...map.keys()][i] ?? null,
        removeItem: (k) => { map.delete(k); },
        setItem: (k, v) => { map.set(k, String(v)); },
      };
    };
    vi.stubGlobal('localStorage', storage());
    vi.stubGlobal('sessionStorage', storage());
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    saveSession({
      sessionToken: 'token-1',
      user: { id: 'u1', username: 'member', avatarUrl: null, role: 'member' },
    });
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it('me, shop, inventory, market и ledger ходят в свои ручки с авторизацией', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({
      balance: 1200, earnedTotal: 2000, spentTotal: 800,
      inventoryCount: 3, cardsCount: 5, listingsCount: 1,
    }));
    await expect(fetchEconomyMe()).resolves.toMatchObject({ balance: 1200, cardsCount: 5 });
    expect(lastCall().path).toBe('/api/economy/me');
    expect(lastCall().init.headers).toMatchObject({ authorization: 'Bearer token-1' });

    fetchMock.mockImplementation(async () => jsonResponse({
      balance: 1200,
      items: [{ id: 'bg-1', kind: 'background', name: 'Неон', price: 500, rarity: 'epic', owned: true }],
    }));
    const shop = await fetchShop();
    expect(lastCall().path).toBe('/api/economy/shop');
    expect(shop.items[0]).toMatchObject({ id: 'bg-1', price: 500, owned: true });

    fetchMock.mockImplementation(async () => jsonResponse({
      balance: 1200,
      items: [{ instanceId: 'i1', itemId: 'bg-1', kind: 'background', name: 'Неон', equipped: true }],
      cards: [{
        animeId: 52991, cardNo: 2, name: 'Фрирен', count: 3,
        ownedCount: 2, listedCount: 1,
      }],
      sets: [{ animeId: 52991, owned: 3, total: 5, complete: false }],
    }));
    const inventory = await fetchInventory();
    expect(lastCall().path).toBe('/api/economy/inventory');
    expect(inventory.items[0].equipped).toBe(true);
    expect(inventory.cards[0].count).toBe(3);
    expect(inventory.cards[0].ownedCount).toBe(2);
    expect(inventory.cards[0].listedCount).toBe(1);
    expect(inventory.sets[0]).toEqual({ animeId: 52991, owned: 3, total: 5, complete: false });

    fetchMock.mockImplementation(async () => jsonResponse({
      balance: 1200,
      listings: [{ id: 'l1', itemKey: 'bg-1', kind: 'background', name: 'Неон', price: 700, mine: false }],
    }));
    const market = await fetchMarket();
    expect(lastCall().path).toBe('/api/economy/market');
    expect(market.listings[0].price).toBe(700);

    fetchMock.mockImplementation(async () => jsonResponse({
      entries: [{ id: 'e1', delta: -500, reason: 'shop_buy', balanceAfter: 700 }],
    }));
    const ledger = await fetchLedger(10_000);
    // Лимит зажимается в контрактное окно, а не уходит как есть.
    expect(lastCall().path).toBe('/api/economy/ledger?limit=200');
    expect(ledger[0]).toMatchObject({ delta: -500, balanceAfter: 700 });
  });

  it('покупки и действия рынка: POST и тела по контракту', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ balance: 700, granted: { id: 'bg-1' } }));
    await expect(buyShopItem('bg-1')).resolves.toMatchObject({ balance: 700 });
    expect(lastCall().path).toBe('/api/economy/shop/buy');
    expect(lastCall().init.method).toBe('POST');
    const shopBody = JSON.parse(String(lastCall().init.body));
    expect(shopBody.itemId).toBe('bg-1');
    expect(typeof shopBody.idempotencyKey).toBe('string');
    expect(shopBody.idempotencyKey.length).toBeGreaterThan(0);

    fetchMock.mockImplementation(async () => jsonResponse({}));
    await equipItem('i1');
    expect(lastCall().path).toBe('/api/economy/inventory/equip');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ instanceId: 'i1' });
    await unequipKind('background');
    expect(lastCall().path).toBe('/api/economy/inventory/unequip');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ kind: 'background' });
    await craftBadge(52991);
    expect(lastCall().path).toBe('/api/economy/cards/craft');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ animeId: 52991 });

    await listOnMarket({ instanceId: 'i1', price: 700 });
    expect(lastCall().path).toBe('/api/economy/market/list');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ instanceId: 'i1', price: 700 });

    fetchMock.mockImplementation(async () => jsonResponse({
      balance: 0, price: 700, commission: 70,
    }));
    await expect(buyFromMarket('bg-1')).resolves.toEqual({
      balance: 0, price: 700, commission: 70,
    });
    expect(lastCall().path).toBe('/api/economy/market/buy');
    const marketBody = JSON.parse(String(lastCall().init.body));
    expect(marketBody.itemKey).toBe('bg-1');
    expect(typeof marketBody.idempotencyKey).toBe('string');
    expect(marketBody.idempotencyKey.length).toBeGreaterThan(0);

    fetchMock.mockImplementation(async () => jsonResponse({}));
    await cancelListing('l1');
    expect(lastCall().path).toBe('/api/economy/market/cancel');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ listingId: 'l1' });

    fetchMock.mockImplementation(async () => jsonResponse({ background: null, frame: null, badges: [], items: [] }));
    await fetchProfileEconomy('user/with slash');
    expect(lastCall().path).toBe('/api/economy/profile/user%2Fwith%20slash');
  });

  it('drop-check: один запрос на пару тайтл+серия, мусор не ходит в сеть', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ dropped: false }));
    maybeDropCheck(987654, 3);
    maybeDropCheck(987654, 3);
    maybeDropCheck(0, 3);
    maybeDropCheck(987654, 0);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(lastCall().path).toBe('/api/economy/cards/drop-check');
    expect(JSON.parse(String(lastCall().init.body))).toEqual({ animeId: 987654, episode: 3 });
  });

  it('ошибки экономики человеческие по статусу контракта', () => {
    expect(economyErrorMessage(new ApiError('x', 'raw', 402))).toContain('Не хватает очков');
    expect(economyErrorMessage(new ApiError('x', 'raw', 409))).toContain('уже у вас есть');
    expect(economyErrorMessage(new ApiError('x', 'raw', 422))).toContain('не собран');
    expect(economyErrorMessage(new Error('boom'))).toContain('Что-то пошло не так');
  });
});
