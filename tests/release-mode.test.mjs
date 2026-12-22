import { describe, expect, it } from 'vitest';
import {
  readReleaseModeConfig,
  resolveReleaseMode,
  validateReleaseModeConfig,
  verifyCutover,
} from '../scripts/release-mode.mjs';

const config = {
  mode: 'train',
  cutover: {
    baseTag: 'v2.28.3',
    baseSha: 'ea07bc79ddab3f2fa0f2a000008d7dbc3523c84c',
    switchedAt: '2026-12-22',
  },
  rollbackVariable: 'ANHUB_RELEASE_MODE',
};

describe('switch-over: точка cutover и переключатель отката', () => {
  it('файл репозитория фиксирует поезд и базу v2.28.3', () => {
    expect(readReleaseModeConfig()).toEqual(config);
  });

  it('без переключателя действует режим файла', () => {
    expect(resolveReleaseMode({ config })).toEqual({
      mode: 'train', source: 'release-mode.json',
    });
    expect(resolveReleaseMode({ config, override: '  ' }).mode).toBe('train');
  });

  it('один переключатель возвращает старую систему и обратно', () => {
    expect(resolveReleaseMode({ config, override: 'legacy' })).toEqual({
      mode: 'legacy', source: 'ANHUB_RELEASE_MODE',
    });
    expect(resolveReleaseMode({ config, override: 'train' }).mode).toBe('train');
  });

  it('неизвестное значение останавливает выпуск, а не выбирает систему молча', () => {
    expect(() => resolveReleaseMode({ config, override: 'both' }))
      .toThrow(/допустимы только train и legacy/);
    expect(() => validateReleaseModeConfig({ ...config, mode: 'auto' }))
      .toThrow(/неизвестный режим/);
  });

  it('битая точка cutover не проходит валидацию', () => {
    expect(() => validateReleaseModeConfig({
      ...config, cutover: { ...config.cutover, baseTag: '2.28.3' },
    })).toThrow(/baseTag/);
    expect(() => validateReleaseModeConfig({
      ...config, cutover: { ...config.cutover, baseSha: 'ea07bc7' },
    })).toThrow(/baseSha/);
  });

  it('учёт: источник тега совпал и является предком HEAD', () => {
    const calls = [];
    const headSha = 'a'.repeat(40);
    const runGit = (...args) => {
      calls.push(args);
      if (args[0] === 'show') return 'Release snapshot: v2.28.3';
      if (args[1] === 'refs/tags/v2.28.3^') return config.cutover.baseSha;
      if (args[0] === 'rev-parse') return headSha;
      return '';
    };
    expect(verifyCutover(config, 'HEAD', runGit)).toEqual({
      baseTag: 'v2.28.3', baseSha: config.cutover.baseSha, headSha,
    });
    expect(calls).toContainEqual(
      ['merge-base', '--is-ancestor', config.cutover.baseSha, 'HEAD'],
    );
    // Чужой исходный коммит тега — учёт не сходится, cutover не принимается.
    expect(() => verifyCutover(config, 'HEAD', (...args) => (
      args[0] === 'show' ? 'Release snapshot: v2.28.3' : 'b'.repeat(40)
    ))).toThrow(/не совпадает/);
  });
});
