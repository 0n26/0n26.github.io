import { describe, expect, it } from 'vitest';
import { parseThemeChoice, resolveDark } from '../src/theme/theme';
import { dark, light } from '../src/theme/tokens';

describe('theme', () => {
  it('parses stored choice, defaults to system', () => {
    expect(parseThemeChoice('light')).toBe('light');
    expect(parseThemeChoice('dark')).toBe('dark');
    expect(parseThemeChoice('system')).toBe('system');
    expect(parseThemeChoice(null)).toBe('system');
    expect(parseThemeChoice('garbage')).toBe('system');
  });
  it('resolves dark from choice and system', () => {
    expect(resolveDark('dark', false)).toBe(true);
    expect(resolveDark('light', true)).toBe(false);
    expect(resolveDark('system', true)).toBe(true);
    expect(resolveDark('system', false)).toBe(false);
  });
  it('tokens match Figma values', () => {
    expect(light.bg).toBe('#FAFAF8');
    expect(light.accent).toBe('#5B4BD6');
    expect(dark.bg).toBe('#101014');
    expect(dark.accent).toBe('#9A8CFF');
    expect(Object.keys(dark)).toEqual(Object.keys(light));
  });
});
