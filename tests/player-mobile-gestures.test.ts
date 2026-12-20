import { describe, expect, it } from 'vitest';
import {
  HOLD_MOVE_TOLERANCE_PX, HOLD_RATE, holdMovedTooFar, orientationAction,
  rateAfterHold, shouldStartHold,
} from '../src/ui/player/mobile-gestures';

const base = { pointerType: 'touch', onControl: false, playing: true, alreadyHolding: false };

describe('player mobile gestures: удержание 2x', () => {
  it('стартует только от пальца по видео во время воспроизведения', () => {
    expect(shouldStartHold(base)).toBe(true);
    expect(shouldStartHold({ ...base, pointerType: 'mouse' })).toBe(false);
    expect(shouldStartHold({ ...base, pointerType: 'pen' })).toBe(false);
    expect(shouldStartHold({ ...base, onControl: true })).toBe(false);
    expect(shouldStartHold({ ...base, playing: false })).toBe(false);
    expect(shouldStartHold({ ...base, alreadyHolding: true })).toBe(false);
  });

  it('сдвиг в пределах допуска не отменяет, дальше — отменяет', () => {
    expect(holdMovedTooFar(100, 100, 100 + HOLD_MOVE_TOLERANCE_PX, 100)).toBe(false);
    expect(holdMovedTooFar(100, 100, 100 + HOLD_MOVE_TOLERANCE_PX + 1, 100)).toBe(true);
    expect(holdMovedTooFar(100, 100, 109, 109)).toBe(true);
  });

  it('после отпускания возвращается прежняя скорость', () => {
    expect(HOLD_RATE).toBe(2);
    expect(rateAfterHold(1.25)).toBe(1.25);
    expect(rateAfterHold(0)).toBe(1);
  });
});

describe('player mobile gestures: ориентация полного экрана', () => {
  it('сенсорное устройство: вход — альбомная, выход — снятие фиксации', () => {
    expect(orientationAction(true, true)).toBe('lock-landscape');
    expect(orientationAction(false, true)).toBe('unlock');
  });

  it('десктоп ориентацию не трогает', () => {
    expect(orientationAction(true, false)).toBe('none');
    expect(orientationAction(false, false)).toBe('none');
  });
});
