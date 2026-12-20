import { describe, expect, it } from 'vitest';
import {
  choosePipPath, pipHint, pipSeekTarget, pipVolume, pipWindowSize,
  type PipSupport,
} from '../src/ui/player/pip';

const support = (over: Partial<PipSupport>): PipSupport => ({
  enhanced: true,
  documentPip: false,
  captureStream: false,
  videoPip: false,
  ...over,
});

describe('player pip path', () => {
  it('Anime4K + Document PiP + captureStream — улучшенный канвас в PiP', () => {
    expect(choosePipPath(support({
      documentPip: true, captureStream: true, videoPip: true,
    }))).toBe('document');
    // Обычный video PiP для этого пути не нужен.
    expect(choosePipPath(support({
      documentPip: true, captureStream: true, videoPip: false,
    }))).toBe('document');
  });

  it('без Document PiP — честный откат на обычный PiP исходного видео', () => {
    // Safari / Chrome Android: captureStream есть, Document PiP нет.
    // Зеркало канваса в обычном PiP замерло бы в скрытой вкладке, поэтому
    // выбираем живое исходное видео, а не замороженное улучшение.
    expect(choosePipPath(support({
      documentPip: false, captureStream: true, videoPip: true,
    }))).toBe('video');
    expect(choosePipPath(support({
      documentPip: true, captureStream: false, videoPip: true,
    }))).toBe('video');
  });

  it('без Anime4K — обычный PiP, Document PiP не открываем', () => {
    expect(choosePipPath(support({
      enhanced: false, documentPip: true, captureStream: true, videoPip: true,
    }))).toBe('video');
  });

  it('PiP нет совсем — none', () => {
    expect(choosePipPath(support({}))).toBe('none');
    expect(choosePipPath(support({ enhanced: false }))).toBe('none');
    expect(choosePipPath(support({ captureStream: true }))).toBe('none');
  });

  it('подсказка честно говорит, что покажет PiP', () => {
    expect(pipHint(support({ documentPip: true, captureStream: true })))
      .toContain('Anime4K');
    const fallback = pipHint(support({ captureStream: true, videoPip: true }));
    expect(fallback).toContain('недоступен в этом браузере');
    expect(fallback).toContain('исходное видео без улучшения');
    expect(pipHint(support({}))).toContain('PiP недоступен');
    // Без Anime4K подсказка не нужна: PiP и так показывает то же видео.
    expect(pipHint(support({ enhanced: false, videoPip: true }))).toBeNull();
  });

  it('размер окна PiP по пропорциям видео с границами', () => {
    expect(pipWindowSize(1920, 1080)).toEqual({ width: 640, height: 360 });
    expect(pipWindowSize(1280, 720)).toEqual({ width: 640, height: 360 });
    // Вертикальное видео не делает окно выше границы.
    expect(pipWindowSize(720, 1280).height).toBe(720);
    // Широкое кино не делает окно ниже границы.
    expect(pipWindowSize(2560, 720).height).toBe(240);
    // Метаданных ещё нет — 16:9 по умолчанию.
    expect(pipWindowSize(0, 0)).toEqual({ width: 640, height: 360 });
  });

  it('перемотка и громкость из PiP-контролов ограничены', () => {
    expect(pipSeekTarget(100, 10, 1400)).toBe(110);
    expect(pipSeekTarget(5, -10, 1400)).toBe(0);
    expect(pipSeekTarget(1395, 10, 1400)).toBe(1400);
    expect(pipSeekTarget(100, 10, Number.NaN)).toBe(110);
    expect(pipVolume(0.5, 0.1)).toBeCloseTo(0.6);
    expect(pipVolume(0.95, 0.1)).toBe(1);
    expect(pipVolume(0.05, -0.1)).toBe(0);
  });
});
