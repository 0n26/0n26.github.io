export type PlaybackPoint = { time: number; playing: boolean };

export function playbackPoint(
  video: Pick<HTMLVideoElement, 'currentTime' | 'paused' | 'ended'>,
  pending: PlaybackPoint | undefined,
): PlaybackPoint {
  // A replacement stream that has not initialized yet has no playback state to save.
  return pending ?? { time: video.currentTime, playing: !video.paused && !video.ended };
}

export function readPosition(key: string) {
  try {
    const value = Number(localStorage.getItem(`player:position:${key}`));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0; // Storage can be disabled for the site.
  }
}

export function savePosition(key: string, seconds: number) {
  try {
    const storageKey = `player:position:${key}`;
    if (seconds > 0) localStorage.setItem(storageKey, String(seconds));
    else localStorage.removeItem(storageKey);
  } catch {
    // Playback does not depend on storage access or quota.
  }
}
