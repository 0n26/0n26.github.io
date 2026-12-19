// Плеер (0N2-20/21/23): Video.js React через preact/compat, HLS через
// hls.js (HlsJsVideo), MP4 обычным Video, Kodik — embed iframe.
// Грузится только динамическим импортом со страницы тайтла (ленивый чанк),
// Anime4K — ещё одним ленивым импортом по включению переключателя.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { I18nProvider } from '@videojs/react';
import { Video, VideoPlayer, VideoSkin } from '@videojs/react/video';
import { HlsJsVideo } from '@videojs/react/media/hlsjs-video';
import '@videojs/react/i18n/locales/ru/register';
import '@videojs/react/video/skin.css';
import type { Episode, Stream } from '../../app/catalog';
import { clearPosition, readPosition, savePosition } from '../../app/positions';
import { AppSelect } from '../overlays/Select';
import { enhanceVideo } from './anime4k';

export interface PlayerPositionRef {
  shikimoriId: number;
  source: string;
  sourceId: string;
  title: string;
  posterUrl: string | null;
}

interface Props {
  episode: Episode;
  positionRef: PlayerPositionRef;
  autoPlay: boolean;
  onEnded?: () => void;
}

const SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '2'];

function streamLabel(stream: Stream): string {
  if (stream.label) return stream.label;
  return stream.quality ? `${stream.quality}p` : stream.kind.toUpperCase();
}

export function Player({ episode, positionRef, autoPlay, onEnded }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [enhanced, setEnhanced] = useState(false);
  const [speed, setSpeed] = useState('1');

  const playable = useMemo(
    () => episode.streams
      .filter((s) => s.kind !== 'embed')
      .sort((a, b) => (b.quality ?? 0) - (a.quality ?? 0)),
    [episode],
  );
  const embed = episode.streams.find((s) => s.kind === 'embed') ?? null;

  const episodeId = `${positionRef.shikimoriId}:${positionRef.source}:${positionRef.sourceId}:${episode.number}`;
  const [selection, setSelection] = useState<{ episodeId: string; url: string } | null>(null);
  const stream = playable.find((s) => selection?.episodeId === episodeId && s.url === selection.url)
    ?? playable[0]
    ?? null;

  // Позиция: восстановление при старте серии, сохранение по ходу просмотра.
  const pending = useRef<{ time: number; playing: boolean } | null>(null);
  const lastSaved = useRef(0);
  useEffect(() => {
    const saved = readPosition(
      positionRef.shikimoriId, positionRef.source, positionRef.sourceId, episode.number,
    );
    pending.current = saved ? { time: saved.time, playing: autoPlay } : null;
    lastSaved.current = saved?.time ?? 0;
    setMediaError(null);
    // autoPlay учитываем только в момент смены серии.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    let initialized = false;

    const remember = (force: boolean) => {
      if (!initialized || pending.current) return;
      const time = Math.floor(video.currentTime);
      if (!force && Math.abs(time - lastSaved.current) < 5) return;
      lastSaved.current = time;
      savePosition({
        shikimoriId: positionRef.shikimoriId,
        source: positionRef.source,
        sourceId: positionRef.sourceId,
        episode: episode.number,
        time,
        duration: Number.isFinite(video.duration) ? video.duration : null,
        title: positionRef.title,
        posterUrl: positionRef.posterUrl,
      });
    };
    const flush = () => remember(true);
    const initialize = () => {
      if (initialized) return;
      initialized = true;
      video.playbackRate = Number(speed) || 1;
      const saved = pending.current;
      pending.current = null;
      if (saved && saved.time > 0 && saved.time < video.duration) {
        video.currentTime = saved.time;
        setNotice(`Продолжаем с ${Math.floor(saved.time / 60)}:${String(Math.floor(saved.time % 60)).padStart(2, '0')}`);
      }
      if (saved?.playing || autoPlay) {
        video.play().catch(() => setNotice('Нажмите «Воспроизвести», чтобы начать.'));
      }
    };
    const onError = () => {
      flush();
      const time = video.currentTime;
      if (time > 0) pending.current = { time, playing: false };
      setMediaError('Не удалось воспроизвести видео. Источник мог ограничить доступ или поток недоступен.');
    };
    const onEndedInternal = () => {
      clearPosition(positionRef.shikimoriId, positionRef.source, positionRef.sourceId, episode.number);
      onEnded?.();
    };
    const onTimeUpdate = () => remember(false);

    video.addEventListener('loadedmetadata', initialize);
    video.addEventListener('canplay', initialize);
    video.addEventListener('error', onError);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('pause', flush);
    video.addEventListener('seeked', flush);
    video.addEventListener('ended', onEndedInternal);
    window.addEventListener('pagehide', flush);
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) initialize();
    return () => {
      flush();
      video.removeEventListener('loadedmetadata', initialize);
      video.removeEventListener('canplay', initialize);
      video.removeEventListener('error', onError);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('pause', flush);
      video.removeEventListener('seeked', flush);
      video.removeEventListener('ended', onEndedInternal);
      window.removeEventListener('pagehide', flush);
    };
    // speed применяется отдельным эффектом, autoPlay — при смене серии.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId, stream?.url, attempt]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = Number(speed) || 1;
  }, [speed, stream?.url, attempt]);

  // Anime4K: канвас поверх видео; при смене потока/серии переинициализация.
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!enhanced || mediaError || !video || !canvas) return;
    return enhanceVideo(video, canvas, (message) => {
      setEnhanced(false);
      setNotice(message);
    });
  }, [enhanced, mediaError, stream?.url, attempt]);

  if (!stream && embed) {
    return (
      <div className="player-block">
        <div className="player-frame">
          <iframe
            className="player-embed"
            src={embed.url}
            title={`Серия ${episode.number} — плеер Kodik`}
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>
        <p className="muted small" role="status">
          Серия играет во встроенном плеере Kodik: качество и скорость настраиваются внутри него,
          позиция просмотра для embed не сохраняется.
        </p>
      </div>
    );
  }

  if (!stream) {
    return (
      <div className="empty-state" role="alert">
        <strong>Нет доступных видеопотоков для этой серии.</strong>
        <span>Попробуйте другой релиз или источник выше.</span>
      </div>
    );
  }

  const Media = stream.kind === 'hls' ? HlsJsVideo : Video;
  const lowerQuality = playable.find(
    (s) => s.url !== stream.url && (s.quality ?? 0) < (stream.quality ?? 0),
  );

  const changeQuality = (url: string) => {
    const video = videoRef.current;
    if (video && url !== stream.url) {
      pending.current = { time: video.currentTime, playing: !video.paused && !video.ended };
    }
    setMediaError(null);
    setSelection({ episodeId, url });
  };

  const togglePip = async () => {
    const video = videoRef.current as (HTMLVideoElement & {
      requestPictureInPicture?: () => Promise<unknown>;
    }) | null;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video?.requestPictureInPicture?.();
    } catch {
      setNotice('Картинка в картинке недоступна в этом браузере.');
    }
  };

  return (
    <div className="player-block">
      <div className="player-frame" role="region" aria-label={`Видеоплеер, серия ${episode.number}`}>
        <VideoPlayer key={`${stream.url}:${attempt}`} poster={positionRef.posterUrl ?? undefined}>
          <I18nProvider locale="ru">
            <VideoSkin className="player-skin">
              <Media
                ref={videoRef}
                key={`${stream.url}:${attempt}`}
                src={stream.url}
                className="player-video"
                crossOrigin="anonymous"
                preload="metadata"
                playsInline
              />
              {enhanced && !mediaError ? (
                <canvas ref={canvasRef} className="player-canvas" aria-hidden="true" hidden />
              ) : null}
              {mediaError ? (
                <div className="player-error">
                  <p role="alert">{mediaError}</p>
                  <div className="player-error-actions">
                    <button type="button" className="btn btn-primary"
                      onClick={() => { setMediaError(null); setAttempt((a) => a + 1); }}>
                      Повторить
                    </button>
                    {lowerQuality ? (
                      <button type="button" className="btn btn-ghost"
                        onClick={() => changeQuality(lowerQuality.url)}>
                        Попробовать {streamLabel(lowerQuality)}
                      </button>
                    ) : null}
                    {embed ? (
                      <a className="btn btn-ghost" href={embed.url} target="_blank" rel="noreferrer">
                        Открыть в Kodik
                      </a>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </VideoSkin>
          </I18nProvider>
        </VideoPlayer>
      </div>

      <div className="player-toolbar">
        <AppSelect
          label="Качество"
          items={playable.map((s) => ({ value: s.url, label: streamLabel(s) }))}
          value={stream.url}
          onValueChange={changeQuality}
          testId="quality-select"
          disabled={playable.length < 2}
        />
        <AppSelect
          label="Скорость"
          items={SPEEDS.map((s) => ({ value: s, label: `${s.replace('.', ',')}×` }))}
          value={speed}
          onValueChange={setSpeed}
          testId="speed-select"
        />
        <div className="field">
          <span className="field-label" id="anime4k-label">Улучшение</span>
          <button
            type="button"
            className={enhanced ? 'btn btn-primary' : 'btn btn-ghost'}
            aria-pressed={enhanced}
            aria-labelledby="anime4k-label"
            data-testid="anime4k-toggle"
            disabled={Boolean(mediaError)}
            onClick={() => { setNotice(null); setEnhanced((v) => !v); }}
          >
            Anime4K {enhanced ? 'вкл' : 'выкл'}
          </button>
        </div>
        <div className="field">
          <span className="field-label">Окно</span>
          <button type="button" className="btn btn-ghost" onClick={() => void togglePip()}>
            Картинка в картинке
          </button>
        </div>
      </div>
      {notice ? <p className="muted small" role="status">{notice}</p> : null}
      <p className="muted small">
        Клавиши плеера: K — пауза, стрелки — перемотка и громкость, F — полный экран.
        {enhanced ? ' В PiP показывается исходное видео без Anime4K.' : ''}
      </p>
    </div>
  );
}
