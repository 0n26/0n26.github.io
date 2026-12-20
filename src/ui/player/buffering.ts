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
/** Потолок старта на слабом канале: 720p там едва держит буфер вперёд. */
export const SLOW_START_MAX_QUALITY = 480;

export interface ConnectionHints {
  saveData?: boolean;
  effectiveType?: string;
  /** Оценка канала браузером, Мбит/с (Network Information API). */
  downlink?: number;
}

/** Подсказки канала из браузера; нет API — пустой объект, старт обычный. */
export function currentConnection(): ConnectionHints {
  if (typeof navigator === 'undefined') return {};
  const connection = (navigator as Navigator & {
    connection?: ConnectionHints;
  }).connection;
  return connection ?? {};
}

/**
 * Слабый канал по подсказкам браузера: экономия трафика, не-4G тип сети
 * или оценка не выше 1 Мбит/с. Замер 2026-12-20 (локальный HLS 720p
 * ~2,3 Мбит/с): на канале 2,5 Мбит/с буфер вперёд после 12 секунд игры
 * был 4,5 секунды против 16 секунд на 5 Мбит/с — старт с 720p на слабом
 * канале впритык, любой провал сети даёт остановку. Потоки у нас —
 * отдельные URL по качеству, ABR внутри одного плейлиста канал не спасёт.
 * Порог downlink низкий намеренно: оценка Chrome шумная (headless на
 * быстром канале сообщал 1,3 Мбит/с), занижать старт всем подряд нельзя.
 */
export function isSlowConnection(connection: ConnectionHints): boolean {
  if (connection.saveData) return true;
  if (connection.effectiveType && connection.effectiveType !== '4g') return true;
  return connection.downlink !== undefined && connection.downlink <= 1;
}

export function initialQualityCap(connection: ConnectionHints): number {
  return isSlowConnection(connection)
    ? SLOW_START_MAX_QUALITY
    : FAST_START_MAX_QUALITY;
}

/**
 * Чанк плеера (~286 КБ gzip) стоит качать параллельно с запросом тайтла,
 * а не после него, но на слабом канале он спорил бы за сеть с самим
 * тайтлом и мог оказаться лишним, если у тайтла нет озвучек.
 */
export function shouldPreloadPlayerChunk(connection: ConnectionHints): boolean {
  return !isSlowConnection(connection);
}

/**
 * Стартовый поток: самое высокое качество не выше потолка быстрого старта
 * (HLS предпочтительнее MP4 при равном качестве — у него ABR внутри).
 * Все потоки выше потолка — берём самый лёгкий из них. Ручной выбор
 * качества в меню этот выбор не ограничивает.
 */
export function initialStream(
  streams: Stream[],
  maxQuality: number = FAST_START_MAX_QUALITY,
): Stream | null {
  if (streams.length === 0) return null;
  const byQuality = [...streams].sort((a, b) => {
    const quality = (b.quality ?? 0) - (a.quality ?? 0);
    if (quality !== 0) return quality;
    return (a.kind === 'hls' ? 0 : 1) - (b.kind === 'hls' ? 0 : 1);
  });
  const underCap = byQuality.filter(
    (s) => s.quality !== null && s.quality <= maxQuality,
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
