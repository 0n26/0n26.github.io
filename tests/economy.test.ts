import { describe, expect, it } from 'vitest';
import {
  formatPoints, formatPointsWithWord, framePaint, groupListings,
  itemImageUrl, ledgerReasonLabel, marketFee, normalizeProfileEconomy,
  pointsWord, rarityLabel, safeCssPaint, safeImageUrl, sellerReceives,
  type MarketListing,
} from '../src/app/economy';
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
  });

  it('market fee is 10% from the seller', () => {
    expect(sellerReceives(1000)).toBe(900);
    expect(marketFee(1000)).toBe(100);
    expect(sellerReceives(99)).toBe(89);
    expect(marketFee(99)).toBe(10);
    expect(sellerReceives(0)).toBe(0);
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

  it('2.0.0 changelog draft describes the economy', () => {
    const text = CHANGELOG.find((entry) => entry.version === '2.0.0')!.items.join('\n');
    expect(text).toContain('Экономика на очках');
    expect(text).toContain('Магазин очков');
    expect(text).toContain('Инвентарь и карточки');
    expect(text).toContain('Торговая площадка');
    expect(text).toContain('комиссия площадки 10%');
  });
});
