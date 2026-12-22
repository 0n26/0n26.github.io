// Подписи товаров магазина по внутреннему id: лента и журнал получают
// только код вида shop:<itemId>, названия товара в событии нет. Отдельный
// лёгкий модуль: подписи нужны ленте обсуждения и тяжёлому economy.ts, а
// оболочке — нет, поэтому в главный чанк они не попадают. Набор карточек в
// ленте называется именно так, хотя товар в магазине — «Пак карточек».
// Неизвестный id подписи не имеет: вызывающий показывает общую фразу,
// внутренний код участнику не показываем.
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
