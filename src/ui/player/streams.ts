// Чистая логика потоков плеера: playable-фильтр, порядок качества и
// фолбэк при падении потока. Цепочка источников исчерпывается на backend
// (контракт stream), фронтенд только перебирает выданные потоки и ошибку
// показывает, когда перебирать больше нечего. Тесты — tests/player-streams.test.ts.
import type { Stream } from '../../app/catalog';

/** Playable-потоки: embed не играет в нашем плеере, сортировка по качеству. */
export function playableStreams(streams: Stream[]): Stream[] {
  const seen = new Set<string>();
  return streams
    .filter((s) => {
      if (s.kind === 'embed' || seen.has(s.url)) return false;
      seen.add(s.url);
      return true;
    })
    .sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0));
}

export function streamLabel(stream: Stream): string {
  // Подпись потока — только качество или тип: составная и внутренняя
  // подпись провайдера участнику не показывается.
  if (stream.label && /^(?:\d{3,4}p|hls|mp4)$/i.test(stream.label.trim())) {
    return stream.label.trim();
  }
  return stream.quality ? `${stream.quality}p` : stream.kind.toUpperCase();
}

/**
 * Следующий поток для фолбэка после падения текущего: ещё не пробованные,
 * сначала вниз по качеству от самого тяжёлого пробованного (падение часто
 * значит слабый канал, более тяжёлый поток его не спасёт), затем вверх.
 * null — перебирать нечего, цепочка исчерпана.
 */
export function nextFallback(
  streams: Stream[],
  triedUrls: ReadonlySet<string>,
): Stream | null {
  const untried = streams.filter((s) => !triedUrls.has(s.url));
  if (untried.length === 0) return null;
  const triedQualities = streams
    .filter((s) => triedUrls.has(s.url) && s.quality !== null)
    .map((s) => s.quality as number);
  if (triedQualities.length === 0) return untried[0];
  const ceiling = Math.max(...triedQualities);
  const lighter = untried
    .filter((s) => s.quality !== null && s.quality < ceiling)
    .sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0));
  return lighter[0] ?? untried[0];
}

/**
 * Серия при смене озвучки: та же, если есть у новой озвучки; иначе ближайшая
 * меньшая, иначе первая доступная. null — серий у озвучки нет.
 */
export function episodeForVoice(
  episodeNumbers: number[],
  wanted: number,
): number | null {
  if (episodeNumbers.length === 0) return null;
  if (episodeNumbers.includes(wanted)) return wanted;
  const lower = episodeNumbers.filter((n) => n < wanted);
  return lower.length > 0 ? lower[lower.length - 1] : episodeNumbers[0];
}
