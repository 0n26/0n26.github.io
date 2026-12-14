export function titleHref(sourceKey: string, alias: string): string {
  return `/anime/${encodeURIComponent(sourceKey)}/${encodeURIComponent(alias)}`;
}

export function readerHref(sourceKey: string, alias: string, chapter: { volume: string; number: string; branchId?: string | null }): string {
  const params = new URLSearchParams({ volume: chapter.volume, number: chapter.number });
  if (chapter.branchId) params.set('branch', chapter.branchId);
  return `/read/${encodeURIComponent(sourceKey)}/${encodeURIComponent(alias)}?${params}`;
}

export function readProgressKey(sourceKey: string, alias: string): string {
  return `0n26:read:${sourceKey}:${alias}`;
}

export function episodeQuery(episodeId: string, voice: string | null = null): string {
  const params = new URLSearchParams({ episode: episodeId });
  if (voice) params.set('voice', voice);
  return `?${params}`;
}

export function voiceParams(params: URLSearchParams, alias: string): URLSearchParams {
  const next = new URLSearchParams(params);
  next.set('voice', alias);
  next.delete('episode');
  return next;
}
