import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { enhanceVideo } from './anime4k';
import { playbackPoint, readPosition, savePosition } from './media';
import type { PlaybackPoint } from './media';

type PlayerStream = { quality: number; url: string };

export function usePlayerMedia(episodeKey: string, streams: readonly PlayerStream[]) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [initialTime] = useState(() => readPosition(episodeKey));
  const lastPosition = useRef(initialTime);
  const pending = useRef<PlaybackPoint | undefined>(initialTime ? { time: initialTime, playing: false } : undefined);
  const activeEpisode = useRef(episodeKey);

  const options = useMemo(() => [...streams].sort((a, b) => b.quality - a.quality).map(({ quality, url }) => ({
    url, value: String(quality), label: `${quality}p`,
  })), [streams]);
  const [selection, setSelection] = useState<{ episodeKey: string; quality: string }>();
  const quality = selection?.episodeKey === episodeKey ? selection.quality : undefined;
  const stream = options.find(({ value }) => value === quality) ?? options[0];
  const [attempt, setAttempt] = useState(0);
  const [mediaError, setMediaError] = useState<string>();
  const [playNotice, setPlayNotice] = useState<string>();
  const [enhancementNotice, setEnhancementNotice] = useState<string>();
  const [enhanced, setEnhanced] = useState(false);

  useEffect(() => {
    if (activeEpisode.current === episodeKey) return;
    activeEpisode.current = episodeKey;
    const position = readPosition(episodeKey);
    lastPosition.current = position;
    pending.current = position ? { time: position, playing: false } : undefined;
  }, [episodeKey]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    let initialized = false;
    setMediaError(undefined);
    setPlayNotice(undefined);

    const remember = (force: boolean) => {
      if (!initialized || pending.current) return;
      const position = video.ended ? 0 : Math.floor(video.currentTime);
      if (position === lastPosition.current || (!force && Math.abs(position - lastPosition.current) < 5)) return;
      lastPosition.current = position;
      savePosition(episodeKey, position);
    };
    const flush = () => remember(true);
    const initialize = () => {
      if (initialized) return;
      initialized = true;
      const saved = pending.current;
      pending.current = undefined;
      if (saved && saved.time < video.duration) video.currentTime = saved.time;
      if (saved?.playing) {
        void video.play().catch(() => setPlayNotice('Не удалось начать воспроизведение. Нажмите «Воспроизвести».'));
      }
    };
    const onPlay = () => setPlayNotice(undefined);
    const onError = () => {
      flush();
      pending.current = playbackPoint(video, pending.current);
      setMediaError('Не удалось воспроизвести видео.');
    };
    const onTimeUpdate = () => remember(false);
    const onEnded = flush;

    video.addEventListener('loadedmetadata', initialize);
    video.addEventListener('canplay', initialize);
    video.addEventListener('play', onPlay);
    video.addEventListener('error', onError);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('seeked', flush);
    video.addEventListener('ended', onEnded);
    window.addEventListener('pagehide', flush);
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) initialize();

    return () => {
      flush();
      video.removeEventListener('loadedmetadata', initialize);
      video.removeEventListener('canplay', initialize);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('error', onError);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('seeked', flush);
      video.removeEventListener('ended', onEnded);
      window.removeEventListener('pagehide', flush);
    };
  }, [episodeKey, stream, attempt]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!enhanced || mediaError || !video || !canvas) return;
    return enhanceVideo(video, canvas, (message) => {
      setEnhanced(false);
      setEnhancementNotice(message);
    });
  }, [enhanced, mediaError, stream?.url]);

  const changeQuality = useCallback((value: string) => {
    const next = options.find((option) => option.value === value);
    const video = videoRef.current;
    if (!next || !video) return;
    if (next.url !== stream?.url) pending.current = playbackPoint(video, pending.current);
    setSelection({ episodeKey, quality: value });
  }, [episodeKey, options, stream?.url]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const toggleEnhancement = useCallback(() => {
    setEnhancementNotice(undefined);
    setEnhanced((value) => !value);
  }, []);

  return {
    videoRef, canvasRef, stream, options, attempt, mediaError, playNotice,
    enhancementNotice, enhanced,
    canRetry480: !!(mediaError && stream && Number(stream.value) > 480 &&
      options.some((option) => option.value === '480' && option.url !== stream.url)),
    retry, changeQuality, toggleEnhancement,
  };
}
