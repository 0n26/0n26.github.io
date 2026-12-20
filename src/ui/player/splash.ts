// Заставка плеера до первого старта: случайный кадр аниме вместо обложки.
// Порядок кадров — перемешанная колода: при каждом монтировании плеера
// стартовый кадр другой, ротация идёт по колоде без повторов, пока она не
// исчерпается, дальше — заново с начала той же колоды.

/** Период смены кадра заставки. */
export const SPLASH_ROTATE_MS = 6000;

/** Длительность crossfade между кадрами (совпадает с CSS-анимацией). */
export const SPLASH_FADE_MS = 800;

/**
 * Перемешанный порядок индексов 0..count-1 (Фишер–Йетс).
 * random инъектируется для тестов; по умолчанию Math.random.
 */
export function shuffledSplashOrder(
  count: number,
  random: () => number = Math.random,
): number[] {
  const order = Array.from({ length: Math.max(0, Math.floor(count)) }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Индекс кадра на позиции ротации; -1, если кадров нет. */
export function splashIndexAt(order: number[], position: number): number {
  if (order.length === 0) return -1;
  const wrapped = ((position % order.length) + order.length) % order.length;
  return order[wrapped];
}
