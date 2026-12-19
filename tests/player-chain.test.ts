import { describe, expect, it } from 'vitest';
import type { Stream } from '../src/app/catalog';
import {
  chainReducer, chainStreams, initialChain, nativePlayable,
} from '../src/ui/player/chain';

const hls = (quality: number): Stream => ({
  kind: 'hls', url: `https://cdn.example/${quality}.m3u8`, quality,
});
const embed: Stream = { kind: 'embed', url: 'https://player.example/embed/1', quality: null };

describe('player chain (ADR 0015)', () => {
  it('nativePlayable: embed отбрасывается, сортировка по качеству вниз', () => {
    expect(nativePlayable([hls(480), embed, hls(720)]).map((s) => s.quality))
      .toEqual([720, 480]);
    expect(nativePlayable([embed])).toEqual([]);
    expect(nativePlayable([])).toEqual([]);
  });

  it('родные есть — native; только embed/пусто — сразу резервный резолв', () => {
    expect(initialChain(true).stage).toBe('native');
    expect(initialChain(false).stage).toBe('resolving');
  });

  it('падение родного уходит в резерв, а не в ошибку участнику', () => {
    const state = chainReducer(initialChain(true), { type: 'native-error' });
    expect(state.stage).toBe('resolving');
    const resolved = chainReducer(state, {
      type: 'reserve-resolved', streams: [hls(480), hls(720)],
    });
    expect(resolved.stage).toBe('reserve');
    expect(chainStreams(resolved, [hls(360)]).map((s) => s.quality)).toEqual([720, 480]);
  });

  it('отказ провайдера и пустые потоки исчерпывают цепочку с кодом причины', () => {
    const failed = chainReducer(initialChain(false), {
      type: 'reserve-failed', code: 'geo_blocked',
    });
    expect(failed).toMatchObject({ stage: 'exhausted', reserveErrorCode: 'geo_blocked' });
    const empty = chainReducer(initialChain(false), {
      type: 'reserve-resolved', streams: [embed],
    });
    expect(empty.stage).toBe('exhausted');
    expect(empty.reserveErrorCode).toBe('empty_streams');
  });

  it('падение резервного исчерпывает цепочку; чужие события игнорируются', () => {
    const reserve = chainReducer(initialChain(false), {
      type: 'reserve-resolved', streams: [hls(720)],
    });
    expect(chainReducer(reserve, { type: 'reserve-error' }).stage).toBe('exhausted');
    // Поздний ответ резолва после смены серии не воскрешает старую цепочку.
    const native = initialChain(true);
    expect(chainReducer(native, { type: 'reserve-resolved', streams: [hls(720)] }))
      .toBe(native);
    expect(chainReducer(native, { type: 'reserve-error' })).toBe(native);
  });

  it('reset на смену серии/повтор возвращает начало цепочки', () => {
    const exhausted = chainReducer(initialChain(false), {
      type: 'reserve-failed', code: 'not_found',
    });
    expect(chainReducer(exhausted, { type: 'reset', hasNative: true }).stage).toBe('native');
    expect(chainReducer(exhausted, { type: 'reset', hasNative: false }).stage).toBe('resolving');
  });
});
