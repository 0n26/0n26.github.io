// Плеер (0N2-20/21/23, ADR 0015): Video.js React через preact/compat,
// HLS через hls.js (HlsJsVideo), MP4 обычным Video. Цепочка источников:
// родные потоки серии первыми; нет playable (только embed/пусто) или родной
// упал — резервный скрытый провайдер резолвит прямой HLS одной серии, имя
// провайдера в UI не показывается, причина отказа — только в console log.
// Грузится динамическим импортом со страницы тайтла (ленивый чанк),
// Anime4K — ещё одним ленивым импортом по включению переключателя.
import { useEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks';
import { I18nProvider } from '@videojs/react';
import { Video, VideoPlayer, VideoSkin } from '@videojs/react/video';
import { HlsJsVideo } from '@videojs/react/media/hlsjs-video';
import '@videojs/react/i18n/locales/ru/register';
import '@videojs/react/video/skin.css';
import { fetchReserveStream, type Episode, type Stream } from '../../app/catalog';
import { clearPosition, readPosition, savePosition } from '../../app/positions';
import { AppSelect } from '../overlays/Select';
import { chainReducer, chainStreams, initialChain, nativePlayable } from './chain';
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
  /** Подсказка озвучки выбранного релиза для резервного источника. */
  dubHint?: string | null;
  onEnded?: () => void;
}

const SPEEDS = ['0.5', '0.75', '1', '1.25', '1.5', '2'];

function streamLabel(stream: Stream): string {
  if (stream.label) return stream.label;
  return stream.quality ? `${stream.quality}p` : stream.kind.toUpperCase();
}

export function Player({ episode, positionRef, autoPlay, dubHint, onEnded }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [enhanced, setEnhanced] = useState(false);
  const [speed, setSpeed] = useState('1');

  const native = useMemo(() => nativePlayable(episode.streams), [episode]);
  const [chain, dispatch] = useReducer(chainReducer, native.length > 0, initialChain);
  const chainRef = useRef(chain);
  chainRef.current = chain;
  const playable = chainStreams(chain, native);

  const episodeId = `${positionRef.shikimoriId}:${positionRef.source}:${positionRef.sourceId}:${episode.number}`;
  const [selection, setSelection] = useState<{ episodeId: string; url: string } | null>(null);
  const stream = playable.find((s) => selection?.episodeId === episodeId && s.url === selection.url)
    ?? playable[0]
    ?? null;

  // Позиция: восстановление при старте серии, сохранение по ходу просмотра.
  const pending = useRef<{ time: number; playing: boolean } | null>(null);
  const lastSaved = useRef(0);
  const wasPlaying = useRef(false);
  useEffect(() => {
    const saved = readPosition(
      positionRef.shikimoriId, positionRef.source, positionRef.sourceId, episode.number,
    );
    pending.current = saved ? { time: saved.time, playing: autoPlay } : null;
    lastSaved.current = saved?.time ?? 0;
    wasPlaying.current = false;
    setNotice(null);
    dispatch({ type: 'reset', hasNative: native.length > 0 });
    // autoPlay и native учитываем только в момент смены серии.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId]);

  // Резервный резолв: одна серия по запросу, когда цепочка дошла до него.
  useEffect(() => {
    if (chain.stage !== 'resolving') return;
    let cancelled = false;
    fetchReserveStream(positionRef.shikimoriId, episode.number, dubHint)
      .then((result) => {
        if (cancelled) return;
        if (result.ok && result.streams && result.streams.length > 0) {
          console.info(
            `[player] reserve stream provider=kodik dub=${result.dubLabel ?? '-'} ` +
            `qualities=${result.streams.map((s) => s.quality ?? '?').join(',')}`,
          );
          dispatch({ type: 'reserve-resolved', streams: result.streams });
        } else {
          console.warn(
            `[player] reserve stream provider=kodik failed code=${result.code ?? 'empty_streams'}`,
          );
          dispatch({ type: 'reserve-failed', code: result.code ?? 'empty_streams' });
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const code = (error as { code?: string })?.code ?? 'network_error';
        console.warn(`[player] reserve stream provider=kodik failed code=${code}`);
        dispatch({ type: 'reserve-failed', code });
      });
    return () => { cancelled = true; };
    // dubHint фиксируется на серию вместе с episodeId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chain.stage, episodeId]);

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
      if (time > 0) pending.current = { time, playing: wasPlaying.current || autoPlay };
      if (chainRef.current.stage === 'native') {
        // Ошибку участнику пока не показываем: цепочка пробует резерв.
        console.warn('[player] native stream failed, resolving reserve stream');
        setNotice('Источник недоступен, подбираем другой…');
        dispatch({ type: 'native-error' });
      } else {
        console.warn(
          `[player] reserve stream playback failed code=${chainRef.current.reserveErrorCode ?? 'playback_error'}`,
        );
        dispatch({ type: 'reserve-error' });
      }
    };
    const onEndedInternal = () => {
      clearPosition(positionRef.shikimoriId, positionRef.source, positionRef.sourceId, episode.number);
      onEnded?.();
    };
    const onTimeUpdate = () => remember(false);
    const onPlay = () => { wasPlaying.current = true; };
    const onPause = () => { wasPlaying.current = false; flush(); };

    video.addEventListener('loadedmetadata', initialize);
    video.addEventListener('canplay', initialize);
    video.addEventListener('error', onError);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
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
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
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
    if (!enhanced || !stream || !video || !canvas) return;
    return enhanceVideo(video, canvas, (message) => {
      setEnhanced(false);
      setNotice(message);
    });
  }, [enhanced, stream?.url, attempt]);

  if (chain.stage === 'resolving') {
    return (
      <div className="player-block">
        <div className="player-frame player-loading" role="status">
          <p className="muted">Подбираем источник видео…</p>
        </div>
        {notice ? <p className="muted small" role="status">{notice}</p> : null}
      </div>
    );
  }

  if (!stream) {
    return (
      <div className="empty-state" role="alert">
        <strong>Не удалось воспроизвести эту серию.</strong>
        <span>Источники недоступны. Попробуйте ещё раз или другой релиз выше.</span>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setNotice(null);
            setAttempt((a) => a + 1);
            dispatch({ type: 'reset', hasNative: native.length > 0 });
          }}
        >
          Повторить
        </button>
      </div>
    );
  }

  const Media = stream.kind === 'hls' ? HlsJsVideo : Video;

  const changeQuality = (url: string) => {
    const video = videoRef.current;
    if (video && url !== stream.url) {
      pending.current = { time: video.currentTime, playing: !video.paused && !video.ended };
    }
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
              {enhanced ? (
                <canvas ref={canvasRef} className="player-canvas" aria-hidden="true" hidden />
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
