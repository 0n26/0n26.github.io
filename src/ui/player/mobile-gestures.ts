// Мобильные жесты плеера (docs/mobile-pwa.md): долгое удержание пальца —
// скорость 2x, пока удерживается; полный экран на сенсорном устройстве
// пробует альбомную ориентацию. Чистая логика решений — здесь, wiring
// событий — в Player.tsx, существующие жесты Video.js не трогаем.

/** Сколько держать палец, чтобы включилась скорость 2x. */
export const HOLD_RATE_DELAY_MS = 450;
/** Сдвиг пальца дальше этого порога отменяет удержание (это свайп/скролл). */
export const HOLD_MOVE_TOLERANCE_PX = 12;
/** Скорость на время удержания. */
export const HOLD_RATE = 2;

export interface HoldStartInput {
  pointerType: string;
  /** Касание началось на кнопке, меню, слайдере или ссылке контролов. */
  onControl: boolean;
  /** Видео играет: на паузе удержание ничего не ускоряет. */
  playing: boolean;
  /** Уже есть активное касание удержания. */
  alreadyHolding: boolean;
}

export function shouldStartHold(input: HoldStartInput): boolean {
  return input.pointerType === 'touch'
    && !input.onControl
    && input.playing
    && !input.alreadyHolding;
}

export function holdMovedTooFar(
  startX: number, startY: number, x: number, y: number,
): boolean {
  return Math.hypot(x - startX, y - startY) > HOLD_MOVE_TOLERANCE_PX;
}

/** Скорость после отпускания: прежняя, а не сброс к 1. */
export function rateAfterHold(previousRate: number): number {
  return previousRate > 0 ? previousRate : 1;
}

export type OrientationAction = 'lock-landscape' | 'unlock' | 'none';

/**
 * Что делать с ориентацией при смене полного экрана. Фиксируем только
 * на грубом указателе (телефон/планшет): на десктопе lock бессмыслен,
 * а отсутствие API обработает вызывающий тихим откатом.
 */
export function orientationAction(
  fullscreen: boolean, coarsePointer: boolean,
): OrientationAction {
  if (!coarsePointer) return 'none';
  return fullscreen ? 'lock-landscape' : 'unlock';
}
