// Экономика AnHub (очки, магазин, инвентарь, карточки, торговая площадка).
// Контракт Gateway /api/economy/*, сессия — Bearer как остальные запросы
// (apiRequest из api.ts). Система по образцу Steam Points Shop / Inventory /
// Community Market, ассеты и названия — свои.
//
// Ответы нормализуются оборонительно: backend строится параллельно, поля
// data у предметов (imageUrl фона, style рамки) и форма profile-эндпоинта
// могут отличаться деталями — UI не должен падать от лишнего/отсутствующего.

import { ApiError, apiRequest, getSession } from './api';

export type ItemKind = 'background' | 'frame' | 'showcase_slot' | 'badge' | 'card_pack';
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic' | string;

export interface EconomyMe {
  balance: number;
  earnedTotal: number;
  spentTotal: number;
  inventoryCount: number;
  cardsCount: number;
  listingsCount: number;
}

export interface ShopItem {
  id: string;
  kind: ItemKind | string;
  name: string;
  description: string | null;
  price: number;
  rarity: Rarity;
  owned: boolean;
  data: Record<string, unknown>;
}

export interface InventoryItem {
  instanceId: string;
  itemId: string;
  kind: ItemKind | string;
  name: string;
  rarity: Rarity;
  equipped: boolean;
  acquiredAt: string | null;
  data: Record<string, unknown>;
  tradable: boolean;
}

export interface InventoryCard {
  animeId: number;
  cardNo: number;
  name: string;
  rarity: Rarity;
  count: number;
  /** Копии в инвентаре (доступны для крафта и выставления). */
  ownedCount: number;
  /** Копии, уже выставленные на площадку. */
  listedCount: number;
}

export interface CardSet {
  animeId: number;
  owned: number;
  total: number;
  complete: boolean;
}

export interface MarketListing {
  id: string;
  sellerId: string;
  sellerName: string;
  itemKey: string;
  kind: ItemKind | string;
  name: string;
  rarity: Rarity;
  price: number;
  createdAt: string | null;
  mine: boolean;
  data: Record<string, unknown>;
}

export interface LedgerEntry {
  id: string;
  delta: number;
  reason: string;
  createdAt: string | null;
  balanceAfter: number | null;
}

/** Предмет/значок в публичном профиле (витрины, фон, рамка). */
export interface ProfileEconomyItem {
  name: string;
  kind: string;
  rarity: Rarity;
  data: Record<string, unknown>;
}

export interface ProfileEconomy {
  background: ProfileEconomyItem | null;
  frame: ProfileEconomyItem | null;
  badges: ProfileEconomyItem[];
  items: ProfileEconomyItem[];
}

export interface DroppedCard {
  animeId: number | null;
  cardNo: number | null;
  name: string;
  rarity: Rarity;
}

// --- форматирование и подписи (чистые, тестируются) ---

const pointsFormat = new Intl.NumberFormat('ru-RU');

/** 12345 → «12 345» (tabular-nums задаёт CSS, здесь только группировка). */
export function formatPoints(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return pointsFormat.format(Math.trunc(value));
}

/** Русское склонение: 1 очко, 2 очка, 5 очков. */
export function pointsWord(value: number): string {
  const n = Math.abs(Math.trunc(value)) % 100;
  const last = n % 10;
  if (n > 10 && n < 20) return 'очков';
  if (last > 1 && last < 5) return 'очка';
  if (last === 1) return 'очко';
  return 'очков';
}

export function formatPointsWithWord(value: number): string {
  return `${formatPoints(value)} ${pointsWord(value)}`;
}

/** Сколько очков не хватает на товар: 0, если баланса хватает. */
export function missingPoints(balance: number, price: number): number {
  if (!Number.isFinite(balance) || !Number.isFinite(price)) return 0;
  return Math.max(0, Math.ceil(price - balance));
}

/**
 * Доступное имя кнопки покупки: товар назван всегда, нехватка очков —
 * сразу в имени, чтобы кнопки различались для скринридера и состояние
 * было понятно до нажатия. Видимый текст кнопки остаётся «Купить».
 */
export function buyButtonLabel(itemName: string, missing: number): string {
  return missing > 0
    ? `Купить: ${itemName}. Не хватает ${formatPointsWithWord(missing)}`
    : `Купить: ${itemName}`;
}

export const KIND_LABELS: Record<string, string> = {
  background: 'Фон профиля',
  frame: 'Рамка аватара',
  showcase_slot: 'Слот витрины',
  badge: 'Значок',
  card_pack: 'Набор карточек',
  card: 'Карточка',
};

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

/**
 * Подписи товаров магазина по внутреннему id: лента и журнал получают только
 * код вида shop:<itemId>, названия товара в событии нет. Набор карточек в
 * ленте называется именно так, хотя товар в магазине — «Пак карточек».
 * Неизвестный id подписи не имеет: вызывающий показывает общую фразу,
 * внутренний код участнику не показываем.
 */
export const SHOP_ITEM_LABELS: Record<string, string> = {
  'card-pack': 'Набор карточек',
  'bg-frieren': 'Фон: Фрирен',
  'bg-jujutsu': 'Фон: Магическая битва',
  'bg-titan': 'Фон: Атака титанов',
  'bg-fma': 'Фон: Стальной алхимик',
  'bg-steins': 'Фон: Врата Штейна',
  'bg-demon-slayer': 'Фон: Клинок, рассекающий демонов',
  'bg-death-note': 'Фон: Тетрадь смерти',
  'bg-one-piece': 'Фон: Ван-Пис',
  'frame-neon': 'Рамка: неон',
  'frame-sakura': 'Рамка: сакура',
  'frame-gold': 'Рамка: золото',
  'frame-void': 'Рамка: пустота',
  'showcase-slot': 'Слот витрины',
  'badge-pioneer': 'Значок: первопроходец',
  'badge-marathon': 'Значок: марафонец',
  'badge-collector': 'Значок: коллекционер',
};

export function shopItemLabel(itemId: string | null | undefined): string | null {
  if (!itemId) return null;
  return SHOP_ITEM_LABELS[itemId.trim().toLowerCase()] ?? null;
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

export function rarityClass(rarity: Rarity): string {
  return RARITY_LABELS[rarity] ? `rarity-${rarity}` : 'rarity-common';
}

/** Комиссия площадки 10%: сколько получит продавец с цены лота. */
export const MARKET_FEE_RATE = 0.1;

export function marketFee(price: number): number {
  // Та же формула, что на backend: 10% цены, минимум 1 очко, округление
  // до ближайшего целого; комиссия сжигается.
  const whole = Math.trunc(price);
  if (whole <= 0) return 0;
  return Math.max(1, Math.round(whole * MARKET_FEE_RATE));
}

export function sellerReceives(price: number): number {
  return Math.max(0, Math.trunc(price) - marketFee(price));
}

const REASON_LABELS: Record<string, string> = {
  watch: 'Просмотр серий',
  episode: 'Просмотр серии',
  daily: 'Ежедневный бонус',
  achievement: 'Достижение',
  level_up: 'Новый уровень',
  shop_buy: 'Покупка в магазине',
  purchase: 'Покупка в магазине',
  card_pack: 'Набор карточек',
  craft: 'Крафт значка',
  market_buy: 'Покупка на площадке',
  market_sell: 'Продажа на площадке',
  market_fee: 'Комиссия площадки',
  admin: 'Начисление администрацией',
  grant: 'Начисление',
  refund: 'Возврат',
};

/** Дата операции журнала: «20 декабря 2026, 01:05». */
export function formatEconomyDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(date);
}

const REASON_PREFIX_LABELS: [string, string][] = [
  ['activity:episodes:', 'Просмотр серий'],
  ['activity:completed:', 'Тайтл просмотрен'],
  ['activity:list:', 'Тайтл добавлен в список'],
  ['activity:score:', 'Оценка тайтла'],
  ['activity:friend:', 'Новый друг'],
  ['activity:achievement:', 'Достижение'],
  ['market:buy:', 'Покупка на площадке'],
  ['market:sale:', 'Продажа на площадке'],
  ['craft:set:', 'Крафт значка набора'],
  ['social:review-helpful', 'Отзыв отметили полезным'],
  ['refund:', 'Возврат очков'],
  ['shop:', 'Покупка в магазине'],
];

/** Человеческая подпись операции журнала по реальной причине backend. */
export function ledgerReasonLabel(reason: string): string {
  const exact = REASON_LABELS[reason];
  if (exact) return exact;
  for (const [prefix, label] of REASON_PREFIX_LABELS) {
    if (reason.startsWith(prefix)) return label;
  }
  // Неизвестная причина: без служебных id после двоеточия.
  return reason.split(':')[0].replace(/_/g, ' ');
}

// --- группировка лотов площадки ---

export interface MarketGroup {
  itemKey: string;
  kind: string;
  name: string;
  rarity: Rarity;
  data: Record<string, unknown>;
  /** Лоты по возрастанию цены. */
  listings: MarketListing[];
  /** Минимальная цена — та, по которой покупает market/buy. */
  minPrice: number;
  /** Есть ли среди лотов свои. */
  hasMine: boolean;
}

/** Группировка по itemKey, сортировка групп по минимальной цене. */
export function groupListings(listings: readonly MarketListing[]): MarketGroup[] {
  const byKey = new Map<string, MarketListing[]>();
  for (const listing of listings) {
    const list = byKey.get(listing.itemKey) ?? [];
    list.push(listing);
    byKey.set(listing.itemKey, list);
  }
  const groups: MarketGroup[] = [];
  for (const [itemKey, group] of byKey) {
    const sorted = [...group].sort((a, b) => a.price - b.price
      || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
    const cheapest = sorted[0];
    groups.push({
      itemKey,
      kind: cheapest.kind,
      name: cheapest.name,
      rarity: cheapest.rarity,
      data: cheapest.data,
      listings: sorted,
      minPrice: cheapest.price,
      hasMine: sorted.some((listing) => listing.mine),
    });
  }
  return groups.sort((a, b) => a.minPrice - b.minPrice
    || a.name.localeCompare(b.name, 'ru'));
}

// --- data предметов: превью фона и рамки ---

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** Только http(s) и относительные URL: чужие схемы в <img>/фон не пускаем. */
export function safeImageUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const url = value.trim();
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

export function itemImageUrl(data: Record<string, unknown>): string | null {
  return safeImageUrl(data.imageUrl ?? data.image_url ?? data.url);
}

/**
 * Безопасное значение CSS-фона/цвета рамки из data.style. Принимаем строку
 * (цвет или градиент) или объект {color|gradient|background}. url(),
 * expression и разделители деклараций отбрасываем: стиль приходит с
 * backend, но встраивается в страницу как есть.
 */
export function safeCssPaint(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const paint = value.trim();
  if (!paint || paint.length > 300) return null;
  if (/url\s*\(|expression|javascript:|[;{}<>\\]/i.test(paint)) return null;
  const color = /^#[0-9a-f]{3,8}$/i.test(paint)
    || /^(rgb|rgba|hsl|hsla)\([\d\s.,%/]+\)$/i.test(paint)
    || /^[a-z]+$/i.test(paint);
  const gradient = /^(linear|radial|conic)-gradient\([\w\s#.,%/()+-]+\)$/i.test(paint);
  return color || gradient ? paint : null;
}

export function framePaint(data: Record<string, unknown>): string | null {
  const style = data.style;
  if (typeof style === 'string') return safeCssPaint(style);
  const record = asRecord(style);
  return safeCssPaint(record.gradient ?? record.background ?? record.color
    ?? record.borderColor ?? data.color ?? data.gradient);
}

// --- нормализация ответов ---

function normalizeShopItem(raw: unknown): ShopItem {
  const item = asRecord(raw);
  return {
    id: asString(item.id),
    kind: asString(item.kind),
    name: asString(item.name, 'Предмет'),
    description: typeof item.description === 'string' ? item.description : null,
    price: asNumber(item.price),
    rarity: asString(item.rarity, 'common'),
    owned: item.owned === true,
    data: asRecord(item.data),
  };
}

function normalizeInventoryItem(raw: unknown): InventoryItem {
  const item = asRecord(raw);
  return {
    instanceId: asString(item.instanceId ?? item.id),
    itemId: asString(item.itemId),
    kind: asString(item.kind),
    name: asString(item.name, 'Предмет'),
    rarity: asString(item.rarity, 'common'),
    equipped: item.equipped === true,
    acquiredAt: typeof item.acquiredAt === 'string' ? item.acquiredAt : null,
    data: asRecord(item.data),
    tradable: item.tradable !== false,
  };
}

function normalizeCard(raw: unknown): InventoryCard {
  const card = asRecord(raw);
  const count = Math.max(0, asNumber(card.count, 1));
  const listedCount = Math.max(0, asNumber(card.listedCount, 0));
  return {
    animeId: asNumber(card.animeId),
    cardNo: asNumber(card.cardNo),
    name: asString(card.name, 'Карточка'),
    rarity: asString(card.rarity, 'common'),
    count,
    ownedCount: Math.max(0, asNumber(card.ownedCount, count - listedCount)),
    listedCount,
  };
}

/**
 * Имя карточки для участника: у непопулярных тайтлов backend знает только
 * «Карточка N · тайтл <id>», настоящее название берётся из каталога.
 */
export function cardDisplayName(
  card: { animeId: number; cardNo: number; name: string },
  titleName?: string | null,
): string {
  if (titleName && !titleName.startsWith('Аниме #')) {
    return `${titleName} · карточка ${card.cardNo}`;
  }
  return card.name.replace(/ · тайтл \d+$/, ` · карточка ${card.cardNo}`)
    .replace(/^Карточка \d+ · карточка/, 'Карточка');
}

function normalizeListing(raw: unknown): MarketListing {
  const listing = asRecord(raw);
  return {
    id: asString(listing.id),
    sellerId: asString(listing.sellerId),
    sellerName: asString(listing.sellerName, 'Участник'),
    itemKey: asString(listing.itemKey),
    kind: asString(listing.kind),
    name: asString(listing.name, 'Предмет'),
    rarity: asString(listing.rarity, 'common'),
    price: asNumber(listing.price),
    createdAt: typeof listing.createdAt === 'string' ? listing.createdAt : null,
    mine: listing.mine === true,
    data: asRecord(listing.data),
  };
}

function normalizeProfileItem(raw: unknown, fallbackKind: string): ProfileEconomyItem | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    return { name: raw, kind: fallbackKind, rarity: 'common', data: {} };
  }
  const item = asRecord(raw);
  if (Object.keys(item).length === 0) return null;
  // data может лежать рядом (imageUrl/style на верхнем уровне).
  const data = { ...item, ...asRecord(item.data) };
  return {
    name: asString(item.name, kindLabel(fallbackKind)),
    kind: asString(item.kind, fallbackKind),
    rarity: asString(item.rarity, 'common'),
    data,
  };
}

export function normalizeProfileEconomy(raw: unknown): ProfileEconomy {
  const body = asRecord(raw);
  const badges = Array.isArray(body.badges) ? body.badges : [];
  const items = Array.isArray(body.items) ? body.items : [];
  return {
    background: normalizeProfileItem(body.background, 'background'),
    frame: normalizeProfileItem(body.frame, 'frame'),
    badges: badges
      .map((badge) => normalizeProfileItem(badge, 'badge'))
      .filter((badge): badge is ProfileEconomyItem => badge !== null),
    items: items
      .map((item) => normalizeProfileItem(item, 'badge'))
      .filter((item): item is ProfileEconomyItem => item !== null),
  };
}

// --- событие изменения баланса (шапка перечитывает очки) ---

export const ECONOMY_EVENT = 'anhub:economy';
export const CARD_DROP_EVENT = 'anhub:card-drop';

export function emitEconomyChange(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(ECONOMY_EVENT));
  } catch { /* вне браузера событие не нужно */ }
}

// --- запросы ---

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

export async function fetchShop(): Promise<{ balance: number; items: ShopItem[] }> {
  const data = asRecord(await apiRequest('/api/economy/shop', { auth: true }));
  const items = Array.isArray(data.items) ? data.items : [];
  return { balance: asNumber(data.balance), items: items.map(normalizeShopItem) };
}

export interface BuyResult { balance: number; granted: unknown }

function newIdempotencyKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export async function buyShopItem(itemId: string): Promise<BuyResult> {
  const data = asRecord(await apiRequest('/api/economy/shop/buy', {
    method: 'POST', auth: true,
    body: { itemId, idempotencyKey: newIdempotencyKey() },
  }));
  emitEconomyChange();
  return { balance: asNumber(data.balance), granted: data.granted ?? null };
}

export interface InventoryData {
  balance: number;
  items: InventoryItem[];
  cards: InventoryCard[];
  sets: CardSet[];
}

export async function fetchInventory(): Promise<InventoryData> {
  const data = asRecord(await apiRequest('/api/economy/inventory', { auth: true }));
  const items = Array.isArray(data.items) ? data.items : [];
  const cards = Array.isArray(data.cards) ? data.cards : [];
  const sets = Array.isArray(data.sets) ? data.sets : [];
  return {
    balance: asNumber(data.balance),
    items: items.map(normalizeInventoryItem),
    cards: cards.map(normalizeCard),
    sets: sets.map((raw) => {
      const set = asRecord(raw);
      return {
        animeId: asNumber(set.animeId),
        owned: asNumber(set.owned),
        total: asNumber(set.total),
        complete: set.complete === true,
      };
    }),
  };
}

export async function equipItem(instanceId: string): Promise<void> {
  await apiRequest('/api/economy/inventory/equip', {
    method: 'POST', auth: true, body: { instanceId },
  });
}

export async function unequipKind(kind: string): Promise<void> {
  await apiRequest('/api/economy/inventory/unequip', {
    method: 'POST', auth: true, body: { kind },
  });
}

export async function craftBadge(animeId: number): Promise<unknown> {
  const data = await apiRequest('/api/economy/cards/craft', {
    method: 'POST', auth: true, body: { animeId },
  });
  emitEconomyChange();
  return data;
}

export async function fetchMarket(): Promise<{ balance: number; listings: MarketListing[] }> {
  const data = asRecord(await apiRequest('/api/economy/market', { auth: true }));
  const listings = Array.isArray(data.listings) ? data.listings : [];
  return { balance: asNumber(data.balance), listings: listings.map(normalizeListing) };
}

export async function listOnMarket(body: {
  instanceId?: string; animeId?: number; cardNo?: number; price: number;
}): Promise<void> {
  await apiRequest('/api/economy/market/list', { method: 'POST', auth: true, body });
  emitEconomyChange();
}

export async function buyFromMarket(itemKey: string): Promise<{
  balance: number | null; price: number | null; commission: number | null;
}> {
  const data = asRecord(await apiRequest('/api/economy/market/buy', {
    method: 'POST', auth: true,
    body: { itemKey, idempotencyKey: newIdempotencyKey() },
  }));
  emitEconomyChange();
  return {
    balance: typeof data.balance === 'number' ? data.balance : null,
    // Фактическая цена лота: самый дешёвый мог уйти, пока диалог был открыт.
    price: typeof data.price === 'number' ? data.price : null,
    commission: typeof data.commission === 'number' ? data.commission : null,
  };
}

export async function cancelListing(listingId: string): Promise<void> {
  await apiRequest('/api/economy/market/cancel', {
    method: 'POST', auth: true, body: { listingId },
  });
  emitEconomyChange();
}

export async function fetchLedger(limit = 50): Promise<LedgerEntry[]> {
  const data = asRecord(await apiRequest(
    `/api/economy/ledger?limit=${Math.max(1, Math.min(200, Math.trunc(limit)))}`,
    { auth: true },
  ));
  const entries = Array.isArray(data.entries) ? data.entries : [];
  return entries.map((raw) => {
    const entry = asRecord(raw);
    return {
      id: asString(entry.id),
      delta: asNumber(entry.delta),
      reason: asString(entry.reason),
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null,
      balanceAfter: typeof entry.balanceAfter === 'number' ? entry.balanceAfter : null,
    };
  });
}

export async function fetchProfileEconomy(userId: string): Promise<ProfileEconomy> {
  const data = await apiRequest(
    `/api/economy/profile/${encodeURIComponent(userId)}`,
    { auth: true },
  );
  return normalizeProfileEconomy(data);
}

// --- дроп карточки при просмотре ---

/**
 * Одна проверка на пару тайтл+серия за сессию страницы: сохранение позиции
 * идёт каждые несколько секунд, спамить drop-check нельзя. Ошибки молча —
 * просмотр важнее карточки. При дропе — событие для тоста в App.
 */
const dropChecked = new Set<string>();

export function maybeDropCheck(animeId: number, episode: number): void {
  if (!getSession() || !Number.isSafeInteger(animeId) || animeId <= 0
    || !Number.isSafeInteger(episode) || episode <= 0) return;
  const key = `${animeId}:${episode}`;
  if (dropChecked.has(key)) return;
  dropChecked.add(key);
  void (async () => {
    try {
      const data = asRecord(await apiRequest('/api/economy/cards/drop-check', {
        method: 'POST', auth: true, body: { animeId, episode },
      }));
      if (data.dropped !== true) return;
      const rawCard = asRecord(data.card);
      const card: DroppedCard = {
        animeId: typeof rawCard.animeId === 'number' ? rawCard.animeId : animeId,
        cardNo: typeof rawCard.cardNo === 'number' ? rawCard.cardNo : null,
        name: asString(rawCard.name, 'Карточка'),
        rarity: asString(rawCard.rarity, 'common'),
      };
      emitEconomyChange();
      window.dispatchEvent(new CustomEvent<DroppedCard>(CARD_DROP_EVENT, { detail: card }));
    } catch {
      // Молча: нет backend/сессии/сети — просто нет карточки в этот раз.
      // Ключ не сбрасываем: повтор на каждом сохранении позиции — спам.
    }
  })();
}

/** Честный текст ошибки экономики по статусу контракта. */
export function economyErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 402) return 'Не хватает очков для этой покупки.';
    if (error.status === 409) return 'Этот предмет уже у вас есть.';
    if (error.status === 422) return 'Набор карточек ещё не собран полностью.';
    if (error.status === 404) return 'Экономика AnHub ещё не подключена на сервере.';
    if (error.message && error.code !== 'http_error') return error.message;
  }
  return 'Что-то пошло не так. Попробуйте ещё раз.';
}
