import { describe, expect, it } from 'vitest';
import { scrollTopToReveal } from '../src/ui/player/menu-scroll';

describe('scrollTopToReveal', () => {
  const base = { scrollTop: 0, clientHeight: 410, itemHeight: 42, scrollHeight: 1003 };

  it('видимый пункт прокрутку не трогает', () => {
    expect(scrollTopToReveal({ ...base, itemTop: 100 })).toBe(0);
    expect(scrollTopToReveal({ ...base, scrollTop: 300, itemTop: 400 })).toBe(300);
  });

  it('пункт из середины длинного списка центрируется', () => {
    // Озвучка из середины списка: верх 700 при видимых 410.
    expect(scrollTopToReveal({ ...base, itemTop: 700 })).toBe(700 - 184);
  });

  it('края контента клампятся, отрицательной прокрутки нет', () => {
    expect(scrollTopToReveal({ ...base, scrollTop: 593, itemTop: 0 })).toBe(0);
    expect(scrollTopToReveal({ ...base, itemTop: 961 })).toBe(1003 - 410);
    expect(scrollTopToReveal({
      scrollTop: 0, clientHeight: 410, itemTop: 10, itemHeight: 42, scrollHeight: 200,
    })).toBe(0);
  });
});
