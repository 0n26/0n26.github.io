// Лёгкая часть экономики для оболочки: баланс очков, события изменения
// баланса/дропа карточки, форматирование очков и подписи редкости.
// Подписи товаров — shop-labels.ts, проверка дропа плеера — drop-check.ts:
// оболочке они не нужны, а главный чанк в бюджете 150 KiB gzip. Тяжёлый
// клиент магазина/инвентаря/площадки — economy.ts: импорт оттуда ради
// баланса поднимал его целиком в главный чанк как общий с ленивыми
// магазином и профилем.
import { apiRequest } from './api';
import { emitDataChange } from './data-events';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic' | string;

export interface EconomyMe {
  balance: number;
  earnedTotal: number;
  spentTotal: number;
  inventoryCount: number;
  cardsCount: number;
  listingsCount: number;
}

export interface DroppedCard {
  animeId: number | null;
  cardNo: number | null;
  name: string;
  rarity: Rarity;
}

const pointsFormat = new Intl.NumberFormat('ru-RU');

/** 12345 → «12 345» (tabular-nums задаёт CSS, здесь только группировка). */
export function formatPoints(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return pointsFormat.format(Math.trunc(value));
}

export const RARITY_LABELS: Record<string, string> = {
  common: 'Обычная',
  uncommon: 'Необычная',
  rare: 'Редкая',
  epic: 'Эпическая',
  legendary: 'Легендарная',
  mythic: 'Мифическая',
};

/** Подпись редкости: цвет никогда не единственный носитель смысла. */
export function rarityLabel(rarity: Rarity): string {
  return RARITY_LABELS[rarity] ?? rarity;
}

// --- событие изменения баланса (шапка перечитывает очки) ---

export const ECONOMY_EVENT = 'anhub:economy';
export const CARD_DROP_EVENT = 'anhub:card-drop';

export function emitEconomyChange(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(ECONOMY_EVENT));
    emitDataChange(['economy', 'profile', 'feed']);
  } catch { /* вне браузера событие не нужно */ }
}

// --- запрос баланса ---

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export async function fetchEconomyMe(): Promise<EconomyMe> {
  const data = asRecord(await apiRequest('/api/economy/me', { auth: true }));
  return {
    balance: asNumber(data.balance),
    earnedTotal: asNumber(data.earnedTotal),
    spentTotal: asNumber(data.spentTotal),
    inventoryCount: asNumber(data.inventoryCount),
    cardsCount: asNumber(data.cardsCount),
    listingsCount: asNumber(data.listingsCount),
  };
}
