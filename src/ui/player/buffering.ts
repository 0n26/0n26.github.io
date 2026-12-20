// Буферизация плеера: конфигурация hls.js и чистая логика быстрого старта
// и предзагрузки следующей серии. Передаётся в Video.js HlsJsVideo через
// source.engine.hlsJs (Partial<HlsConfig> прокидывается в hls.js как есть).
// Тесты — tests/player-buffering.test.ts.
import type { Stream } from '../../app/catalog';

/**
 * Буфер вперёд: 90 секунд целимся, до 180 при быстром канале, потолок
 * памяти 120 МБ. Назад держим 30 секунд, чтобы перемотка назад не
 * перезапрашивала сегменты. Быстрый старт: ABR начинает с консервативной
 * оценки канала 1 Мбит/с и поднимается по фактическим замерам
 * (abrBandWidthUpFactor ниже единицы — подъём осторожнее спуска).
 * startFragPrefetch тянет первый сегмент параллельно с манифестом уровня.
 * Ретраи загрузки фрагментов/манифестов — устойчивость на слабом интернете
 * без бесконечного ожидания: maxStarvationDelay ограничивает голод буфера.
 */
export const HLS_BUFFER_CONFIG = {
  maxBufferLength: 90,
  maxMaxBufferLength: 180,
  maxBufferSize: 120 * 1000 * 1000,
  backBufferLength: 30,
  startLevel: -1,
  abrEwmaDefaultEstimate: 1_000_000,
  abrBandWidthFactor: 0.95,
  abrBandWidthUpFactor: 0.7,
  maxStarvationDelay: 4,
  maxLoadingDelay: 4,
  startFragPrefetch: true,
  testBandwidth: true,
  fragLoadingMaxRetry: 6,
  manifestLoadingMaxRetry: 4,
  levelLoadingMaxRetry: 4,
} as const;

/** Потолок качества быстрого старта: выше — после прогрева канала. */
export const FAST_START_MAX_QUALITY = 720;

/**
 * Стартовый поток: самое высокое качество не выше потолка быстрого старта
 * (HLS предпочтительнее MP4 при равном качестве — у него ABR внутри).
 * Все потоки выше потолка — берём самый лёгкий из них. Ручной выбор
 * качества в меню этот выбор не ограничивает.
 */
export function initialStream(streams: Stream[]): Stream | null {
  if (streams.length === 0) return null;
  const byQuality = [...streams].sort((a, b) => {
    const quality = (b.quality ?? 0) - (a.quality ?? 0);
    if (quality !== 0) return quality;
    return (a.kind === 'hls' ? 0 : 1) - (b.kind === 'hls' ? 0 : 1);
  });
  const underCap = byQuality.filter(
    (s) => s.quality !== null && s.quality <= FAST_START_MAX_QUALITY,
  );
  if (underCap.length > 0) return underCap[0];
  const unknown = byQuality.filter((s) => s.quality === null);
  if (unknown.length > 0) return unknown[0];
  return byQuality[byQuality.length - 1];
}

/** За сколько секунд до конца серии предзагружаем следующую. */
export const NEXT_EPISODE_PREFETCH_REMAINING_SECONDS = 90;

/** Пора предзагружать следующую серию: конец близко, но ещё не финал. */
export function shouldPrefetchNextEpisode(
  currentTime: number,
  duration: number,
): boolean {
  if (!Number.isFinite(duration) || duration <= 0) return false;
  const remaining = duration - currentTime;
  return remaining > 0 && remaining <= NEXT_EPISODE_PREFETCH_REMAINING_SECONDS;
}

/** Ключ кэша разрешённых потоков внутри сессии плеера. */
export function streamCacheKey(voiceId: string, episode: number): string {
  return `${voiceId}:${episode}`;
}
