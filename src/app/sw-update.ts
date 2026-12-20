// Проверка обновления оболочки PWA (docs/mobile-pwa.md): долгоживущая
// вкладка не должна залипать на старой оболочке. Проверяем при возврате
// в фокус, возврате сети и по таймеру, но не чаще порога — registration
// .update() дёргает сеть, спамить им на каждый focus не нужно.

/** Минимальный интервал между проверками обновления оболочки. */
export const SW_UPDATE_MIN_INTERVAL_MS = 15 * 60_000;
/** Период фоновой проверки на долгоживущей вкладке. */
export const SW_UPDATE_TIMER_MS = 60 * 60_000;

export function shouldCheckSwUpdate(
  lastCheckedAt: number, now: number, visible: boolean, online: boolean,
): boolean {
  if (!visible || !online) return false;
  return now - lastCheckedAt >= SW_UPDATE_MIN_INTERVAL_MS;
}
