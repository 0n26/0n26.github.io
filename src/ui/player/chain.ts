// Цепочка источников плеера (ADR 0015): родные потоки серии первыми; если
// родных playable нет (только embed/пусто) или воспроизведение родного
// упало — резервный резолв прямого HLS; ошибка участнику только когда
// цепочка исчерпана. Чистая логика, юнит-тесты в tests/player-chain.test.ts.
import type { Stream } from '../../app/catalog';

/** Родные playable-потоки: embed не играет в нашем плеере, сортировка по качеству. */
export function nativePlayable(streams: Stream[]): Stream[] {
  return streams
    .filter((s) => s.kind !== 'embed')
    .sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0));
}

export type ChainStage = 'native' | 'resolving' | 'reserve' | 'exhausted';

export interface ChainState {
  stage: ChainStage;
  reserveStreams: Stream[];
  /** Код причины отказа резервного провайдера — для console log, не для UI. */
  reserveErrorCode: string | null;
}

export type ChainEvent =
  | { type: 'reset'; hasNative: boolean }
  | { type: 'native-error' }
  | { type: 'reserve-resolved'; streams: Stream[] }
  | { type: 'reserve-failed'; code: string }
  | { type: 'reserve-error' };

export function initialChain(hasNative: boolean): ChainState {
  return {
    stage: hasNative ? 'native' : 'resolving',
    reserveStreams: [],
    reserveErrorCode: null,
  };
}

export function chainReducer(state: ChainState, event: ChainEvent): ChainState {
  switch (event.type) {
    case 'reset':
      return initialChain(event.hasNative);
    case 'native-error':
      // Родной поток упал — пробуем резервный, ошибку пока не показываем.
      return state.stage === 'native' ? { ...state, stage: 'resolving' } : state;
    case 'reserve-resolved': {
      if (state.stage !== 'resolving') return state;
      const streams = nativePlayable(event.streams);
      return streams.length > 0
        ? { stage: 'reserve', reserveStreams: streams, reserveErrorCode: null }
        : { stage: 'exhausted', reserveStreams: [], reserveErrorCode: 'empty_streams' };
    }
    case 'reserve-failed':
      return state.stage === 'resolving'
        ? { stage: 'exhausted', reserveStreams: [], reserveErrorCode: event.code }
        : state;
    case 'reserve-error':
      // Резервный поток тоже не заиграл — цепочка исчерпана.
      return state.stage === 'reserve' ? { ...state, stage: 'exhausted' } : state;
  }
}

/** Потоки текущего этапа цепочки для плеера и селекта качества. */
export function chainStreams(state: ChainState, native: Stream[]): Stream[] {
  if (state.stage === 'native') return native;
  if (state.stage === 'reserve') return state.reserveStreams;
  return [];
}
