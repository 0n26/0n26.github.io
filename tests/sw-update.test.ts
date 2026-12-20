import { describe, expect, it } from 'vitest';
import {
  SW_UPDATE_MIN_INTERVAL_MS, SW_UPDATE_TIMER_MS, shouldCheckSwUpdate,
} from '../src/app/sw-update';

describe('sw-update: проверка обновления оболочки', () => {
  it('первая проверка и проверка после порога разрешены', () => {
    expect(shouldCheckSwUpdate(0, SW_UPDATE_MIN_INTERVAL_MS, true, true)).toBe(true);
    expect(shouldCheckSwUpdate(1_000, 1_000 + SW_UPDATE_MIN_INTERVAL_MS, true, true)).toBe(true);
  });

  it('чаще порога не проверяем', () => {
    expect(shouldCheckSwUpdate(1_000, 1_000 + SW_UPDATE_MIN_INTERVAL_MS - 1, true, true)).toBe(false);
  });

  it('скрытая вкладка и офлайн проверку пропускают', () => {
    const now = SW_UPDATE_MIN_INTERVAL_MS * 2;
    expect(shouldCheckSwUpdate(0, now, false, true)).toBe(false);
    expect(shouldCheckSwUpdate(0, now, true, false)).toBe(false);
  });

  it('фоновый таймер реже порога не срабатывает впустую', () => {
    expect(SW_UPDATE_TIMER_MS).toBeGreaterThan(SW_UPDATE_MIN_INTERVAL_MS);
  });
});
