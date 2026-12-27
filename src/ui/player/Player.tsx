// Встроенный плеер тайтла: UI полностью на компонентах Video.js React
// (@videojs/react 10.10) — VideoPlayer (videoFeatures: playback, скорость,
// качество рендишенов, аудиодорожки, громкость, время, fullscreen, PiP,
// remote playback, контролы, субтитры, ошибки, метаданные), Container как
// поверхность скина и fullscreen-цель, контролы/меню/кнопки/индикаторы/
// хоткеи/жесты/контекстное меню из пакета и стили его скина (skin.css).
// Скин собран из публичных компонентов в controls.tsx, потому что пакетный
// VideoSkin не принимает дополнительные контролы, а озвучка, серии, качество
// потоков и Anime4K должны жить внутри плеера. Снаружи на странице выбора
// релиза/источника нет, источник и провайдер в UI не показываются. Контракт
// backend: voices в тайтле, серии по озвучке, потоки по озвучке+серии;
// цепочка источников исчерпывается на backend, ошибка в плеере — только
// когда перебирать потоки больше нечего. Грузится динамическим импортом со
// страницы тайтла (ленивый чанк), Anime4K — ещё одним ленивым импортом по
// включению переключателя в настройках плеера.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  Container, ContextMenu, FullscreenButton, Gesture, Hotkey,
  LoopButton, Menu, MuteButton, PiPButton, PlayButton, Poster,
  SeekIndicator, ShowControlsButton, StatusAnnouncer, StatusIndicator,
  Title, VideoJsVersion, VolumeIndicator,
} from '@videojs/react';
import { createI18n } from '@videojs/react/i18n';
import { Video, VideoPlayer, usePlayer } from '@videojs/react/video';
import { HlsJsVideo } from '@videojs/react/media/hlsjs-video';
import {
  CaptionsOffIcon, CaptionsOnIcon, CheckIcon, ChevronIcon, ControlsIcon,
  FullscreenEnterIcon, FullscreenExitIcon, LoopIcon, MinusIcon, PauseIcon,
  PipEnterIcon, PipExitIcon, PlayIcon, VolumeHighIcon, VolumeLowIcon,
  VolumeOffIcon,
} from '@videojs/react/icons';
// Только русская локаль: дефолтный I18nProvider пакета несёт loader всех
// встроенных паков, и сборщик эмитил 53 локальных чанка в пакет плеера
// (precache). createI18n без loader берёт только зарегистрированную ru.
import '@videojs/react/i18n/locales/ru/register';
import '@videojs/react/video/skin.css';
import {
  dedupeVoices, displayVoiceNames, fetchStream, fetchVoiceEpisodes,
  normalizeScreenshots, type Stream, type Voice, type VoiceEpisode,
} from '../../app/catalog';
import {
  clearEpisodeSeconds, episodeSecondsFor, formatTime, readWatchPosition,
  saveWatchPosition,
} from '../../app/positions';
import {
  loadPlayerSettings, savePlayerSettings, type PlayerSettings,
} from '../../app/settings';
import { maybeDropCheck } from '../../app/drop-check';
import { getSession } from '../../app/api';
import { reportPlayerProgress } from '../../app/list-entry';
import { WatchCoverage } from './progress';
import { episodeForVoice, nextFallback, playableStreams } from './streams';
import {
  currentConnection, HLS_BUFFER_CONFIG, initialQualityCap, initialStream,
  shouldPrefetchNextEpisode, streamCacheKey,
} from './buffering';
import {
  shuffledSplashOrder, splashIndexAt, SPLASH_FADE_MS, SPLASH_ROTATE_MS,
} from './splash';
import { enhanceVideo } from './anime4k';
import {
  choosePipPath, detectPipSupport, openEnhancedPip, pipHint,
  type EnhancedPipHandle,
} from './pip';
import { PlayerControls } from './controls';
import { isNeutralVoiceName } from './voice-label';
import {
  HOLD_RATE, HOLD_RATE_DELAY_MS, holdMovedTooFar, orientationAction,
  rateAfterHold, shouldStartHold,
} from './mobile-gestures';
import {
  activeSkipSegment, fetchSkipSegments, loadSkipSegments, SKIP_LABELS,
  type SkipSegment,
} from './aniskip';

const { I18nProvider } = createI18n();

interface Props {
  shikimoriId: number;
  title: string;
  posterUrl: string | null;
  voices: Voice[];
  /** Общее число серий вышедшего тайтла; у онгоинга null. */
  episodesTotal?: number | null;
  /** Кадры аниме для заставки до первого старта; нет кадров — обложка. */
  screenshots?: string[];
}

type Phase = 'loading' | 'ready' | 'error';

// Плашки поверх видео не висят: уведомление («Продолжаем…» и прочие)
// закрывается кликом и само через NOTICE_TIMEOUT_MS после готовности
// плеера; кнопка пропуска сегмента при игноре прячется через
// SKIP_BUTTON_TIMEOUT_MS, а не висит весь опенинг/эндинг/рекап.
export const NOTICE_TIMEOUT_MS = 5000;
export const SKIP_BUTTON_TIMEOUT_MS = 8000;

export function Player({
  shikimoriId, title, posterUrl, voices: rawVoices, screenshots, episodesTotal = null,
}: Props) {
  const sessionToken = useRef(getSession()?.sessionToken).current;
  const sessionCurrent = () => Boolean(sessionToken && getSession()?.sessionToken === sessionToken);
  const voices = useMemo(() => dedupeVoices(rawVoices), [rawVoices]);
  // В плеере всегда название озвучки: студия канонично, команда как есть,
  // контейнер/провайдер — «Озвучка без названия» в меню, заголовке и
  // доступном имени (displayVoiceNames), id и логика выбора не меняются.
  const displayVoices = useMemo(() => {
    const names = displayVoiceNames(voices);
    return voices.map((voice, i) => (
      names[i] === voice.name ? voice : { ...voice, name: names[i] }
    ));
  }, [voices]);
  const saved = useMemo(() => readWatchPosition(shikimoriId), [shikimoriId]);
  // Новый тайтл открывается с предпочтительной студии из настроек, если
  // она есть у тайтла; сохранённая позиция важнее предпочтения.
  const preferredVoice = loadPlayerSettings().preferredVoice;
  const initialVoice = voices.find((v) => v.id === saved?.voiceId)
    ?? voices.find((v) => preferredVoice !== null
      && v.id.replace(/-subs$/, '') === preferredVoice && v.trackType !== 'subs')
    ?? voices[0] ?? null;
  const initialEpisode = saved?.episode ?? 1;
  const initialSeconds = episodeSecondsFor(saved, initialEpisode);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [voiceId, setVoiceId] = useState<string | null>(initialVoice?.id ?? null);
  const [episode, setEpisode] = useState(initialEpisode);
  const [episodes, setEpisodes] = useState<VoiceEpisode[] | null>(null);
  const [episodesError, setEpisodesError] = useState(false);
  const [streams, setStreams] = useState<Stream[]>([]);
  const [stream, setStream] = useState<Stream | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(
    initialSeconds >= 5
      ? `Продолжаем: серия ${initialEpisode} с ${formatTime(initialSeconds)}`
      : null,
  );
  const [noticeHeld, setNoticeHeld] = useState(false);
  // Автоскрытие уведомления: таймер стартует, когда плеер готов (плашка
  // продолжения не сгорит за время загрузки потока), наведение/фокус на
  // плашке таймер придерживают, чтобы её можно было дочитать и закрыть.
  useEffect(() => {
    if (!notice || noticeHeld || phase === 'loading') return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [notice, noticeHeld, phase]);
  // Настройки профиля (settings.ts) читаются при открытии тайтла: Anime4K
  // и скорость по умолчанию, автопропуск и автопереход. Автопропуск и
  // автопереход меняются прямо в настройках плеера и пишутся в тот же
  // anhub.settings, что правит профиль; ref нужен обработчикам ended и
  // предзагрузки, которые живут дольше одного рендера.
  const [playerSettings, setPlayerSettings] = useState(loadPlayerSettings);
  const playerSettingsRef = useRef(playerSettings);
  playerSettingsRef.current = playerSettings;
  const updatePlayerSettings = (patch: Partial<PlayerSettings>) => {
    if (!sessionCurrent()) return;
    setPlayerSettings(savePlayerSettings(patch));
  };
  const [enhanced, setEnhanced] = useState(playerSettings.anime4kDefault);
  const rateRef = useRef<number>(playerSettings.defaultRate);
  // PiP с Anime4K: Document PiP с зеркалом канваса, где браузер даёт;
  // иначе обычный PiP исходного видео с подсказкой (см. pip.ts).
  const pipSupport = useMemo(() => detectPipSupport(false), []);
  const [pipMode, setPipMode] = useState<'none' | 'document' | 'video'>('none');
  const pipHandleRef = useRef<EnhancedPipHandle | null>(null);
  // AniSkip: сегменты опенинга/эндинга текущей серии и активный сегмент
  // по секунде просмотра. Нет таймингов — кнопки нет (честный откат).
  const [skipSegments, setSkipSegments] = useState<SkipSegment[]>([]);
  const [activeSkip, setActiveSkip] = useState<SkipSegment | null>(null);
  const [skipVisible, setSkipVisible] = useState(false);
  const skipSegmentsRef = useRef<SkipSegment[]>([]);
  const autoSkippedRef = useRef(new Set<string>());
  // Сегменты, чью кнопку уже спрятали (клик или игнор-таймаут) в текущем
  // входе в сегмент; выход из сегмента сбрасывает, повторный вход покажет снова.
  const dismissedSkipRef = useRef(new Set<string>());
  const pipOpeningRef = useRef(false);

  // Заставка до первого старта: случайный кадр вместо обложки, ротация
  // каждые ~6 секунд с crossfade. После первого play уходит навсегда
  // (на паузе не возвращается); нет кадров или все битые — обложка Poster.
  const [started, setStarted] = useState(false);
  // Удержание пальца: скорость 2x, пока палец на видео (mobile-gestures).
  const [holdRate, setHoldRate] = useState(false);
  const holdRef = useRef<{ pointerId: number; x: number; y: number; timer: number; prevRate: number; active: boolean } | null>(null);
  const [failedShots, setFailedShots] = useState<ReadonlySet<string>>(new Set());
  const shots = useMemo(
    () => normalizeScreenshots(screenshots).filter((url) => !failedShots.has(url)),
    [screenshots, failedShots],
  );
  const shotsKey = shots.join('\n');
  // Колода перемешивается при монтировании: стартовый кадр каждый раз другой.
  const splashOrder = useMemo(
    () => shuffledSplashOrder(shotsKey ? shotsKey.split('\n').length : 0),
    [shotsKey],
  );
  const [splashPos, setSplashPos] = useState(0);
  const [splashPrev, setSplashPrev] = useState<string | null>(null);
  const splashCurrent = shots[splashIndexAt(splashOrder, splashPos)] ?? null;
  const splashCurrentRef = useRef(splashCurrent);
  splashCurrentRef.current = splashCurrent;
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(query.matches);
    onChange();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  // Ротация кадров; при reduced motion кадр статичный.
  useEffect(() => {
    if (started || reducedMotion || shots.length < 2) return;
    const timer = window.setInterval(() => {
      setSplashPrev(splashCurrentRef.current);
      setSplashPos((pos) => pos + 1);
    }, SPLASH_ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [started, reducedMotion, shots.length, splashPos]);
  // Предыдущий кадр живёт только на время crossfade.
  useEffect(() => {
    if (!splashPrev) return;
    const timer = window.setTimeout(() => setSplashPrev(null), SPLASH_FADE_MS + 100);
    return () => window.clearTimeout(timer);
  }, [splashPrev]);
  // Следующий кадр колоды подгружаем заранее, чтобы crossfade не мигал.
  useEffect(() => {
    if (started || reducedMotion || shots.length < 2) return;
    const next = shots[splashIndexAt(splashOrder, splashPos + 1)];
    if (next) {
      const preload = new Image();
      preload.referrerPolicy = 'no-referrer';
      preload.src = next;
    }
  }, [started, reducedMotion, shots, splashOrder, splashPos]);
  const markShotFailed = (url: string) => {
    setSplashPrev((prev) => (prev === url ? null : prev));
    setFailedShots((prev) => new Set(prev).add(url));
  };

  const voiceRef = useRef(voiceId);
  voiceRef.current = voiceId;
  const episodeRef = useRef(episode);
  episodeRef.current = episode;
  const episodesRef = useRef(episodes);
  episodesRef.current = episodes;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const episodesCache = useRef(new Map<string, VoiceEpisode[]>());
  // Разрешённые потоки сессии: смена озвучки туда-обратно и предзагрузка
  // следующей серии не дёргают backend повторно, подписанные ссылки живут
  // минуты, поэтому кэш только на время жизни страницы тайтла.
  const streamCache = useRef(new Map<string, Stream[]>());
  const prefetchedNext = useRef<string | null>(null);
  const requestSeq = useRef(0);
  const triedUrls = useRef(new Set<string>());
  const pendingSeek = useRef<{ seconds: number; playing: boolean }>({
    seconds: initialSeconds,
    playing: false,
  });
  const lastSaved = useRef(initialSeconds);
  const wasPlaying = useRef(false);
  const coverageByEpisode = useRef(new Map<number, WatchCoverage>());
  const progressReported = useRef(new Set<number>());
  const progressInFlight = useRef(new Set<number>());
  const progressLastAttempt = useRef(new Map<number, number>());

  const coverageFor = (forEpisode: number, seedSeconds = 0) => {
    let coverage = coverageByEpisode.current.get(forEpisode);
    if (!coverage) {
      coverage = new WatchCoverage();
      if (seedSeconds > 0) coverage.seed(seedSeconds);
      coverageByEpisode.current.set(forEpisode, coverage);
    }
    return coverage;
  };

  const maybeReportProgress = (forEpisode: number, duration: number, force = false) => {
    if (!sessionCurrent() || progressReported.current.has(forEpisode)
      || progressInFlight.current.has(forEpisode)) return;
    const coverage = coverageFor(forEpisode);
    const ratio = coverage.ratio(duration);
    if (!coverage.reached(duration)) return;
    const now = performance.now();
    const lastAttempt = progressLastAttempt.current.get(forEpisode);
    // Троттлинг повторов не должен терять засчёт на конце серии, смене
    // серии и уходе со страницы: эти точки зовут с force.
    if (!force && lastAttempt !== undefined && now - lastAttempt < 15_000) return;
    progressLastAttempt.current.set(forEpisode, now);
    progressInFlight.current.add(forEpisode);
    void reportPlayerProgress(shikimoriId, forEpisode, episodesTotal, ratio)
      .then(() => {
        if (!sessionCurrent()) return;
        progressReported.current.add(forEpisode);
        maybeDropCheck(shikimoriId, forEpisode);
      })
      .catch(() => {
        // Сбой сигнала не теряет серию: повтор по таймеру даже если
        // плеер уже перешёл к следующей серии или страница закрыта для
        // timeupdate; серверный прогресс монотонный и идемпотентный.
        window.setTimeout(() => maybeReportProgress(forEpisode, duration, true), 5_000);
      })
      .finally(() => progressInFlight.current.delete(forEpisode));
  };

  const displayVoice = displayVoices.find((v) => v.id === voiceId) ?? null;
  const episodeTitle = episodes?.find((e) => e.number === episode)?.title ?? null;
  const prevEpisode = episodes
    ? [...episodes].reverse().find((e) => e.number < episode) ?? null
    : null;
  const nextEpisode = episodes?.find((e) => e.number > episode) ?? null;

  const persist = (seconds: number, duration: number | null) => {
    if (!sessionCurrent()) return;
    saveWatchPosition({
      shikimoriId,
      voiceId: voiceRef.current,
      episode: episodeRef.current,
      seconds,
      duration,
      title,
      posterUrl,
    });
    lastSaved.current = Math.floor(seconds);
  };

  /** Текущая секунда и состояние воспроизведения до переключения. */
  const capture = () => {
    const video = videoRef.current;
    if (!video || !stream) {
      return { seconds: pendingSeek.current.seconds, playing: wasPlaying.current };
    }
    return {
      seconds: video.currentTime,
      playing: !video.paused && !video.ended,
    };
  };

  const loadEpisodes = async (forVoiceId: string): Promise<VoiceEpisode[] | null> => {
    const cached = episodesCache.current.get(forVoiceId);
    if (cached) {
      setEpisodes(cached);
      setEpisodesError(false);
      return cached;
    }
    try {
      const list = await fetchVoiceEpisodes(shikimoriId, forVoiceId);
      episodesCache.current.set(forVoiceId, list);
      if (voiceRef.current === forVoiceId) {
        setEpisodes(list);
        setEpisodesError(false);
      }
      return list;
    } catch {
      if (voiceRef.current === forVoiceId) setEpisodesError(true);
      return null;
    }
  };

  /**
   * Открыть озвучку+серию с заданной секунды. Старый поток играет, пока
   * новый не придёт; ошибка — только когда backend цепочка исчерпана
   * (запрос упал или playable-потоков нет).
   */
  const openSelection = async (
    nextVoiceId: string,
    nextEpisode: number,
    seconds: number,
    playing: boolean,
    prefetched?: Promise<Stream[]>,
  ) => {
    const seq = ++requestSeq.current;
    setPhase('loading');
    coverageFor(nextEpisode, seconds);
    pendingSeek.current = { seconds, playing };
    try {
      const cacheKey = streamCacheKey(nextVoiceId, nextEpisode);
      const cached = streamCache.current.get(cacheKey);
      const list = cached
        ?? await (prefetched ?? fetchStream(shikimoriId, nextVoiceId, nextEpisode));
      if (seq !== requestSeq.current) return;
      const playable = playableStreams(list);
      if (playable.length === 0) throw new Error('empty_streams');
      streamCache.current.set(cacheKey, playable);
      // Быстрый старт: не выше 720p, на слабом канале — 480p; качество
      // поднимется ручным выбором, меню этим потолком не ограничено.
      const start = initialStream(
        playable, initialQualityCap(currentConnection()),
      ) ?? playable[0];
      triedUrls.current = new Set([start.url]);
      setStreams(playable);
      setStream(start);
      setAttempt((a) => a + 1);
      setPhase('ready');
      lastSaved.current = Math.floor(seconds);
    } catch (error) {
      if (seq !== requestSeq.current) return;
      console.warn('[player] stream chain exhausted', error);
      setPhase('error');
      videoRef.current?.pause();
    }
  };

  // Первое открытие: своя озвучка и серия с сохранённой секунды (пауза —
  // воспроизведение запускает участник), новый тайтл — первая озвучка и серия.
  useEffect(() => {
    if (!initialVoice) return;
    let cancelled = false;
    void (async () => {
      // Список серий и резолв потока — параллельно: раньше поток ждал
      // список, хотя серия почти всегда та же, и старт терял один RTT
      // до gateway. Если сохранённой серии у озвучки нет, предзагруженный
      // поток просто не используем и открываем целевую серию обычным путём.
      const prefetched = fetchStream(shikimoriId, initialVoice.id, initialEpisode);
      prefetched.catch(() => undefined);
      const list = await loadEpisodes(initialVoice.id);
      if (cancelled) return;
      const target = list
        ? episodeForVoice(list.map((e) => e.number), initialEpisode) ?? initialEpisode
        : initialEpisode;
      if (target !== initialEpisode) {
        setEpisode(target);
        episodeRef.current = target;
        pendingSeek.current = {
          seconds: episodeSecondsFor(saved, target),
          playing: false,
        };
        setNotice(null);
      }
      await openSelection(
        initialVoice.id, target, pendingSeek.current.seconds, false,
        target === initialEpisode ? prefetched : undefined,
      );
    })();
    return () => { cancelled = true; };
    // Только при монтировании: начальный выбор зафиксирован выше.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Сегменты пропуска серии: родные тайминги озвучки из списка серий
  // в приоритете и без внешнего запроса, при их отсутствии — прежний
  // AniSkip (кэш в aniskip.ts). Смена озвучки и серии пересчитывает
  // сегменты по списку именно текущей озвучки; пока список не пришёл,
  // внешний запрос не делаем — иначе родные тайминги не успели бы
  // отменить AniSkip. Ошибка списка серий — честный запасной путь.
  useEffect(() => {
    let cancelled = false;
    setSkipSegments([]);
    skipSegmentsRef.current = [];
    setActiveSkip(null);
    if (!episodes && !episodesError) return;
    const native = episodes
      ?.find((item) => item.number === episode)?.skipSegments
      ?.map((segment) => ({ ...segment, origin: 'episode' as const }));
    void loadSkipSegments(
      native,
      () => fetchSkipSegments(shikimoriId, episode),
    ).then((segments) => {
      if (cancelled) return;
      skipSegmentsRef.current = segments;
      setSkipSegments(segments);
    });
    return () => { cancelled = true; };
  }, [shikimoriId, episode, voiceId, episodes, episodesError]);

  // Активный сегмент по секунде просмотра; автопропуск из профиля — один
  // раз на сегмент серии: перемотка обратно в опенинг вручную его не
  // пропускает повторно.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || skipSegments.length === 0) return;
    const update = () => {
      const segment = activeSkipSegment(
        skipSegmentsRef.current,
        video.currentTime,
        Number.isFinite(video.duration) ? video.duration : null,
      );
      setActiveSkip((prev) => (
        prev?.kind === segment?.kind && prev?.start === segment?.start
          ? prev
          : segment
      ));
      if (segment && playerSettings.autoSkip && !video.paused) {
        const key = `${episodeRef.current}:${segment.kind}:${segment.start}`;
        if (!autoSkippedRef.current.has(key)) {
          autoSkippedRef.current.add(key);
          coverageFor(episodeRef.current).skipSegment(segment.start, segment.end, performance.now());
          video.currentTime = Math.min(
            segment.end,
            Number.isFinite(video.duration) ? video.duration : segment.end,
          );
          // Родной сегмент озвучки внешнему источнику не приписываем.
          setNotice(segment.origin === 'episode'
            ? SKIP_LABELS[segment.kind].replace('Пропустить', 'Пропущен')
            : `${SKIP_LABELS[segment.kind].replace('Пропустить', 'Пропущен')}: AniSkip`);
        }
      }
    };
    update();
    video.addEventListener('timeupdate', update);
    video.addEventListener('seeked', update);
    video.addEventListener('play', update);
    return () => {
      video.removeEventListener('timeupdate', update);
      video.removeEventListener('seeked', update);
      video.removeEventListener('play', update);
    };
  }, [skipSegments, stream?.kind, playerSettings.autoSkip]);

  // Видимость кнопки пропуска: показывается при входе в сегмент, при
  // игноре прячется по таймауту до выхода из сегмента; фокус на кнопке
  // таймаут придерживает (не уводим фокус из-под клавиатуры).
  useEffect(() => {
    if (!activeSkip) {
      setSkipVisible(false);
      dismissedSkipRef.current.clear();
      return;
    }
    const key = `${episodeRef.current}:${activeSkip.kind}:${activeSkip.start}`;
    if (dismissedSkipRef.current.has(key)) {
      setSkipVisible(false);
      return;
    }
    setSkipVisible(true);
    let timer = 0;
    const hide = () => {
      if (document.activeElement?.getAttribute('data-testid') === 'player-skip') {
        timer = window.setTimeout(hide, 2000);
        return;
      }
      dismissedSkipRef.current.add(key);
      setSkipVisible(false);
    };
    timer = window.setTimeout(hide, SKIP_BUTTON_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [activeSkip]);

  const skipActiveSegment = () => {
    const video = videoRef.current;
    if (!video || !activeSkip) return;
    const key = `${episodeRef.current}:${activeSkip.kind}:${activeSkip.start}`;
    autoSkippedRef.current.add(key);
    dismissedSkipRef.current.add(key);
    setSkipVisible(false);
    coverageFor(episodeRef.current).skipSegment(activeSkip.start, activeSkip.end, performance.now());
    video.currentTime = Math.min(
      activeSkip.end,
      Number.isFinite(video.duration) ? video.duration : activeSkip.end,
    );
    setActiveSkip(null);
  };

  // Сохранение при уходе со страницы.
  useEffect(() => () => {
    const video = videoRef.current;
    if (video && video.currentTime > 0) {
      persist(video.currentTime, Number.isFinite(video.duration) ? video.duration : null);
    }
    // persist читает актуальные ref-ы.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchVoice = async (nextVoiceId: string) => {
    if (!sessionCurrent() || nextVoiceId === voiceId) return;
    const { seconds, playing } = capture();
    // Указатель сразу на новую озвучку: та же серия и секунда.
    voiceRef.current = nextVoiceId;
    setVoiceId(nextVoiceId);
    setEpisodes(episodesCache.current.get(nextVoiceId) ?? null);
    // Ошибка списка прежней озвучки не должна открывать запасной путь
    // сегментов до прихода списка новой (родные тайминги в приоритете).
    setEpisodesError(false);
    saveWatchPosition({
      shikimoriId,
      voiceId: nextVoiceId,
      episode: episodeRef.current,
      seconds,
      duration: null,
      title,
      posterUrl,
    });
    setNotice(null);
    const seq = ++requestSeq.current;
    setPhase('loading');
    // Как и при первом открытии: поток той же серии резолвится
    // параллельно со списком серий новой озвучки.
    const episodeAtSwitch = episodeRef.current;
    const prefetched = streamCache.current.has(
      streamCacheKey(nextVoiceId, episodeAtSwitch),
    )
      ? undefined
      : fetchStream(shikimoriId, nextVoiceId, episodeAtSwitch);
    prefetched?.catch(() => undefined);
    const list = await loadEpisodes(nextVoiceId);
    if (seq !== requestSeq.current) return;
    const target = list
      ? episodeForVoice(list.map((e) => e.number), episodeRef.current) ?? episodeRef.current
      : episodeRef.current;
    const targetSeconds = target === episodeRef.current
      ? seconds
      : episodeSecondsFor(readWatchPosition(shikimoriId), target);
    if (target !== episodeRef.current) {
      setEpisode(target);
      episodeRef.current = target;
      setNotice(`У этой озвучки нет серии ${episode}; открыли серию ${target}.`);
    }
    await openSelection(
      nextVoiceId, target, targetSeconds, playing,
      target === episodeAtSwitch ? prefetched : undefined,
    );
  };

  const switchEpisode = (nextEpisode: number, playing = true) => {
    if (nextEpisode === episodeRef.current && phaseRef.current !== 'error') return;
    const video = videoRef.current;
    if (video) maybeReportProgress(episodeRef.current, video.duration, true);
    const { seconds } = capture();
    persist(seconds, null);
    const targetSeconds = episodeSecondsFor(readWatchPosition(shikimoriId), nextEpisode);
    setEpisode(nextEpisode);
    episodeRef.current = nextEpisode;
    persist(targetSeconds, null);
    setNotice(
      targetSeconds >= 5
        ? `Серия ${nextEpisode}: продолжаем с ${formatTime(targetSeconds)}`
        : null,
    );
    if (voiceRef.current) {
      void openSelection(voiceRef.current, nextEpisode, targetSeconds, playing);
    }
  };

  /**
   * Предзагрузка следующей серии в конце текущей: резолв потока в кэш и
   * прогрев HLS-манифеста, чтобы автовыбор следующей серии стартовал без
   * ожидания backend. Трафик ограничен одним манифестом, сегменты заранее
   * не тянем; позиция и текущее воспроизведение не затрагиваются.
   */
  const prefetchNextEpisode = () => {
    // Автопереход выключен: следующую серию заранее не тянем.
    if (!playerSettingsRef.current.autoNextEpisode) return;
    const video = videoRef.current;
    const voiceIdNow = voiceRef.current;
    if (!video || !voiceIdNow) return;
    if (!shouldPrefetchNextEpisode(video.currentTime, video.duration)) return;
    const next = episodesRef.current?.find((e) => e.number > episodeRef.current);
    if (!next) return;
    const cacheKey = streamCacheKey(voiceIdNow, next.number);
    if (prefetchedNext.current === cacheKey || streamCache.current.has(cacheKey)) return;
    prefetchedNext.current = cacheKey;
    void (async () => {
      try {
        const playable = playableStreams(
          await fetchStream(shikimoriId, voiceIdNow, next.number),
        );
        if (playable.length === 0) return;
        streamCache.current.set(cacheKey, playable);
        const start = initialStream(
          playable, initialQualityCap(currentConnection()),
        );
        if (start?.kind === 'hls') {
          await fetch(start.url, { credentials: 'omit' }).catch(() => undefined);
        }
      } catch {
        // Предзагрузка необязательна: следующая серия разрешится обычным путём.
        prefetchedNext.current = null;
      }
    })();
  };

  const retry = () => {
    if (!voiceRef.current) return;
    const { seconds } = capture();
    setNotice(null);
    void openSelection(voiceRef.current, episodeRef.current, seconds, true);
  };

  const changeQuality = (url: string) => {
    const target = streams.find((s) => s.url === url);
    if (!target || target.url === stream?.url) return;
    const { seconds, playing } = capture();
    pendingSeek.current = { seconds, playing };
    triedUrls.current = new Set([target.url]);
    setStream(target);
    setAttempt((a) => a + 1);
    setPhase('ready');
  };

  // Жизненный цикл видео: восстановление секунды, сохранение позиции,
  // фолбэк на следующий поток при падении, автовыбор следующей серии.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    let initialized = false;

    const remember = (force: boolean) => {
      if (!initialized) return;
      const seconds = Math.floor(video.currentTime);
      if (!force && Math.abs(seconds - lastSaved.current) < 5) return;
      persist(seconds, Number.isFinite(video.duration) ? video.duration : null);
    };
    const flush = () => remember(true);
    const initialize = () => {
      if (initialized) return;
      initialized = true;
      video.playbackRate = rateRef.current || 1;
      const pending = pendingSeek.current;
      if (pending.seconds > 0
        && (!Number.isFinite(video.duration) || pending.seconds < video.duration)) {
        video.currentTime = pending.seconds;
      }
      if (pending.playing) {
        video.play().catch(() => setNotice('Нажмите «Воспроизвести», чтобы начать.'));
      }
    };
    const onError = () => {
      if (phaseRef.current === 'error') return;
      const { seconds, playing } = capture();
      pendingSeek.current = { seconds, playing };
      const fallback = nextFallback(streams, triedUrls.current);
      if (fallback) {
        console.warn('[player] stream failed, trying next quality');
        triedUrls.current.add(fallback.url);
        setNotice('Поток недоступен, подбираем другой…');
        setStream(fallback);
        setAttempt((a) => a + 1);
      } else {
        console.warn('[player] all streams failed, chain exhausted');
        setPhase('error');
      }
    };
    const onEnded = () => {
      if (!sessionCurrent()) return;
      const forEpisode = episodeRef.current;
      coverageFor(forEpisode).sample(
        video.currentTime, performance.now(), video.playbackRate, true,
      );
      if (progressReported.current.has(forEpisode)) {
        maybeDropCheck(shikimoriId, forEpisode);
      } else {
        maybeReportProgress(forEpisode, video.duration, true);
        // Если прогресс уже был раньше, дроп возможен и без нового сигнала;
        // allowRetry не съедает попытку до засчёта серии.
        maybeDropCheck(shikimoriId, forEpisode, { allowRetry: true });
      }
      clearEpisodeSeconds(shikimoriId, episodeRef.current);
      const next = episodesRef.current?.find((e) => e.number > episodeRef.current);
      if (next && !playerSettingsRef.current.autoNextEpisode) {
        // Ручной переход кнопкой и меню серий остаётся доступен.
        setNotice(
          `Серия ${episodeRef.current} закончилась. Автопереход выключен: `
          + `серию ${next.number} можно открыть вручную.`,
        );
      } else if (next) {
        setNotice(`Серия ${next.number}`);
        // Следующая серия — с её сохранённой секунды или с начала.
        const targetSeconds = episodeSecondsFor(readWatchPosition(shikimoriId), next.number);
        setEpisode(next.number);
        episodeRef.current = next.number;
        persist(targetSeconds, null);
        if (voiceRef.current) {
          void openSelection(voiceRef.current, next.number, targetSeconds, true);
        }
      } else {
        setNotice('Это последняя доступная серия.');
      }
    };
    const onTimeUpdate = () => {
      coverageFor(episodeRef.current).sample(
        video.currentTime, performance.now(), video.playbackRate,
        !video.paused && !video.ended,
      );
      maybeReportProgress(episodeRef.current, video.duration);
      remember(false);
      prefetchNextEpisode();
    };
    const onPlay = () => { wasPlaying.current = true; setStarted(true); };
    const onPause = () => {
      wasPlaying.current = false;
      coverageFor(episodeRef.current).sample(
        video.currentTime, performance.now(), video.playbackRate, false,
      );
      flush();
    };
    const onSeeked = () => {
      coverageFor(episodeRef.current).seek(video.currentTime, performance.now());
      flush();
    };

    video.addEventListener('loadedmetadata', initialize);
    video.addEventListener('canplay', initialize);
    video.addEventListener('error', onError);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ended', onEnded);
    window.addEventListener('pagehide', flush);
    // Повтор того же URL после ошибки: элемент не перемонтируется,
    // перезагружаем источник явно.
    if (video.error) video.load();
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) initialize();
    return () => {
      flush();
      video.removeEventListener('loadedmetadata', initialize);
      video.removeEventListener('canplay', initialize);
      video.removeEventListener('error', onError);
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ended', onEnded);
      window.removeEventListener('pagehide', flush);
    };
    // streams — снимок текущего выбора.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream?.url, attempt]);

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

  const playerTitle = `Серия ${episode}${episodeTitle ? ` · ${episodeTitle}` : ''}`
    + (displayVoice ? ` · ${displayVoice.name}` : '');

  /**
   * PiP при включённом Anime4K: Document PiP с улучшенным канвасом, где
   * браузер даёт; иначе обычный PiP исходного видео и честная подсказка.
   * Вызывается синхронно из клика/клавиши — requestWindow и
   * requestPictureInPicture требуют transient activation.
   */
  const togglePip = () => {
    if (pipHandleRef.current) {
      pipHandleRef.current.close();
      return;
    }
    if (pipOpeningRef.current) return;
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture().catch(() => undefined);
      return;
    }
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video) return;
    const path = choosePipPath({ ...pipSupport, enhanced: true });
    if (path === 'document' && canvas) {
      pipOpeningRef.current = true;
      let closedEarly = false;
      void openEnhancedPip({
        video,
        canvas,
        title: playerTitle,
        posterUrl,
        formatTime,
        onClose: () => {
          closedEarly = true;
          pipHandleRef.current = null;
          setPipMode('none');
        },
      }).then((handle) => {
        pipOpeningRef.current = false;
        if (closedEarly) {
          handle.close();
          return;
        }
        pipHandleRef.current = handle;
        setPipMode('document');
        setNotice(null);
      }).catch(() => {
        pipOpeningRef.current = false;
        // Document PiP не открылся (политика браузера, tainted canvas и
        // т.п.) — честный откат на обычный PiP исходного видео.
        setNotice(
          'Anime4K в PiP не открылся в этом браузере — PiP показывает исходное видео без улучшения.',
        );
        void video.requestPictureInPicture().catch(() => {
          setNotice('Не удалось открыть PiP.');
        });
      });
    } else if (path === 'video') {
      setNotice(
        'Anime4K в PiP недоступен в этом браузере — PiP показывает исходное видео без улучшения.',
      );
      void video.requestPictureInPicture().catch(() => {
        setNotice('Не удалось открыть PiP.');
      });
    } else {
      setNotice('PiP недоступен в этом браузере.');
    }
  };
  const togglePipRef = useRef(togglePip);
  togglePipRef.current = togglePip;

  // Anime4K выключили или он упал в откат — зеркало канваса в PiP больше
  // не обновляется, окно закрываем. Смена озвучки/серии PiP не трогает:
  // канвас тот же, зеркало подхватит новые кадры.
  useEffect(() => {
    if (!enhanced) pipHandleRef.current?.close();
  }, [enhanced]);
  // Уход со страницы тайтла закрывает PiP-окно.
  useEffect(() => () => {
    pipHandleRef.current?.close();
    pipHandleRef.current = null;
  }, []);
  // Заголовок PiP следует за серией и озвучкой.
  useEffect(() => {
    pipHandleRef.current?.setTitle(playerTitle);
  }, [playerTitle]);
  // Смена озвучки/качества может пересоздать видеоэлемент (HLS<->MP4):
  // контролы открытого PiP переезжают на новый элемент, окно не закрывается.
  useEffect(() => {
    if (videoRef.current) pipHandleRef.current?.rebind(videoRef.current);
  }, [stream?.kind, attempt]);
  // Обычный PiP (фолбэк) отслеживаем событиями видеоэлемента; элемент
  // пересоздаётся только при смене HLS/native.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnter = () => setPipMode('video');
    const onLeave = () => setPipMode((mode) => (mode === 'video' ? 'none' : mode));
    video.addEventListener('enterpictureinpicture', onEnter);
    video.addEventListener('leavepictureinpicture', onLeave);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnter);
      video.removeEventListener('leavepictureinpicture', onLeave);
    };
  }, [stream?.kind]);
  // Клавиша I при включённом Anime4K идёт нашим путём PiP; нативный хоткей
  // Video.js в этом случае не монтируется (см. PlayerHotkeys).
  useEffect(() => {
    if (!enhanced) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'KeyI' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      togglePipRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enhanced]);


  // Полный экран на сенсорном устройстве — альбомная ориентация; API
  // может отсутствовать (iOS Safari) или отказать — тихий откат.
  useEffect(() => {
    const onFullscreen = () => {
      const coarse = window.matchMedia('(pointer: coarse)').matches;
      const action = orientationAction(Boolean(document.fullscreenElement), coarse);
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (value: string) => Promise<void>;
      };
      if (action === 'lock-landscape') {
        orientation.lock?.('landscape').catch(() => { /* ориентация как есть */ });
      } else if (action === 'unlock') {
        try { orientation.unlock(); } catch { /* не была зафиксирована */ }
      }
    };
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => document.removeEventListener('fullscreenchange', onFullscreen);
  }, []);

  const endHold = () => {
    const hold = holdRef.current;
    if (!hold) return;
    window.clearTimeout(hold.timer);
    holdRef.current = null;
    if (hold.active) {
      const video = videoRef.current;
      if (video) video.playbackRate = rateAfterHold(hold.prevRate);
      setHoldRate(false);
    }
  };
  const onPlayerPointerDown = (event: PointerEvent) => {
    const video = videoRef.current;
    const target = event.target as HTMLElement | null;
    const onControl = Boolean(target?.closest(
      'button, a, input, select, textarea, [role="menu"], [role="slider"], .media-menu-popup',
    ));
    if (!video || !shouldStartHold({
      pointerType: event.pointerType, onControl,
      playing: !video.paused && !video.ended,
      alreadyHolding: holdRef.current !== null,
    })) return;
    const hold = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      prevRate: video.playbackRate, active: false, timer: 0,
    };
    hold.timer = window.setTimeout(() => {
      if (holdRef.current !== hold) return;
      hold.active = true;
      const current = videoRef.current;
      if (current) current.playbackRate = HOLD_RATE;
      setHoldRate(true);
    }, HOLD_RATE_DELAY_MS);
    holdRef.current = hold;
  };
  const onPlayerPointerMove = (event: PointerEvent) => {
    const hold = holdRef.current;
    if (!hold || hold.pointerId !== event.pointerId) return;
    if (holdMovedTooFar(hold.x, hold.y, event.clientX, event.clientY)) endHold();
  };
  const onPlayerPointerEnd = (event: PointerEvent) => {
    if (holdRef.current?.pointerId === event.pointerId) endHold();
  };
  // Уход со страницы посреди удержания не оставляет скорость 2x.
  useEffect(() => () => {
    const hold = holdRef.current;
    if (hold) window.clearTimeout(hold.timer);
  }, []);

  return (
    <div className="player-block">
      <div
        className="player-frame"
        role="region"
        onPointerDown={onPlayerPointerDown}
        onPointerMove={onPlayerPointerMove}
        onPointerUp={onPlayerPointerEnd}
        onPointerCancel={onPlayerPointerEnd}
        onPointerLeave={onPlayerPointerEnd}
        aria-label={`Видеоплеер, серия ${episode}${displayVoice ? `, ${isNeutralVoiceName(displayVoice.name) ? displayVoice.name : `озвучка ${displayVoice.name}`}` : ''}`}
      >
        <VideoPlayer poster={posterUrl ?? undefined} title={playerTitle}>
          <I18nProvider locale="ru">
            <Container
              className={`media-skin media-container video-skin player-skin${phase === 'error' ? ' player-has-error' : ''}`}
              data-theme="default"
              data-preset="video"
            >
              {/* preload="auto": манифест и первые сегменты грузятся при
                  открытии страницы без автоплея (у Video.js HLS metadata
                  держит буфер в 1 секунду до play). Элемент не
                  перемонтируется при смене потока/озвучки: ключ стабилен,
                  буфер, громкость, скорость и fullscreen сохраняются,
                  позиция восстанавливается pendingSeek. */}
              {stream?.kind === 'hls' ? (
                <HlsJsVideo
                  ref={videoRef}
                  key="hls"
                  source={{
                    src: stream.url,
                    type: 'application/vnd.apple.mpegurl',
                    engine: { hlsJs: { ...HLS_BUFFER_CONFIG } },
                  }}
                  className="player-video"
                  crossOrigin="anonymous"
                  preload="auto"
                  playsInline
                />
              ) : (
                <Video
                  ref={videoRef}
                  key="native"
                  src={stream?.url}
                  className="player-video"
                  crossOrigin="anonymous"
                  preload="auto"
                  playsInline
                />
              )}
              {enhanced ? (
                <canvas ref={canvasRef} className="player-canvas" aria-hidden="true" hidden />
              ) : null}
              <Poster.Root className="media-poster">
                <Poster.Image className="media-poster-image" referrerPolicy="no-referrer" />
              </Poster.Root>
              {!started && splashCurrent ? (
                <div
                  className="player-splash"
                  aria-hidden="true"
                  data-testid="player-splash"
                >
                  {splashPrev && splashPrev !== splashCurrent ? (
                    <img
                      className="player-splash-img"
                      src={splashPrev}
                      alt=""
                      referrerPolicy="no-referrer"
                    />
                  ) : null}
                  <img
                    key={`${splashCurrent}:${splashPos}`}
                    className="player-splash-img player-splash-img-current"
                    src={splashCurrent}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={() => markShotFailed(splashCurrent)}
                  />
                  <span className="player-splash-scrim" />
                </div>
              ) : null}
              <Title className="media-title" />
              <RateSync rateRef={rateRef} defaultRate={playerSettings.defaultRate} />
              <PlayerControls
                voices={displayVoices}
                voiceId={voiceId}
                voiceName={displayVoice?.name ?? null}
                episode={episode}
                episodes={episodes}
                streams={streams}
                stream={stream}
                enhanced={enhanced}
                autoSkip={playerSettings.autoSkip}
                autoNextEpisode={playerSettings.autoNextEpisode}
                pipActive={pipMode !== 'none'}
                onPip={enhanced ? togglePip : null}
                onVoice={(value) => void switchVoice(value)}
                onEpisode={(value) => switchEpisode(value)}
                onQuality={changeQuality}
                onEnhanced={(value) => { setNotice(null); setEnhanced(value); }}
                onAutoSkip={(value) => updatePlayerSettings({ autoSkip: value })}
                onAutoNextEpisode={(value) => updatePlayerSettings({ autoNextEpisode: value })}
                onPrevEpisode={prevEpisode ? () => switchEpisode(prevEpisode.number) : null}
                onNextEpisode={nextEpisode ? () => switchEpisode(nextEpisode.number) : null}
              />
              <PlayerHotkeys enhanced={enhanced} />
              <PlayerGestures />
              <div className="video-status-indicators">
                <StatusAnnouncer className="media-status-announcer" />
                <VolumeIndicator.Root className="media-indicator media-volume-indicator">
                  <VolumeIndicator.Fill className="media-indicator-content media-volume-indicator-fill">
                    <VolumeHighIcon className="media-volume-indicator-high-icon" aria-hidden="true" />
                    <VolumeLowIcon className="media-volume-indicator-low-icon" aria-hidden="true" />
                    <VolumeOffIcon className="media-volume-indicator-off-icon" aria-hidden="true" />
                    <VolumeIndicator.Value className="media-volume-indicator-value" />
                  </VolumeIndicator.Fill>
                </VolumeIndicator.Root>
                <StatusIndicator.Root className="media-indicator media-status-indicator">
                  <div className="media-indicator-content media-status-indicator-content">
                    <CaptionsOnIcon className="media-status-indicator-captions-on-icon" aria-hidden="true" />
                    <CaptionsOffIcon className="media-status-indicator-captions-off-icon" aria-hidden="true" />
                    <FullscreenEnterIcon className="media-status-indicator-fullscreen-enter-icon" aria-hidden="true" />
                    <FullscreenExitIcon className="media-status-indicator-fullscreen-exit-icon" aria-hidden="true" />
                    <PipEnterIcon className="media-status-indicator-pip-enter-icon" aria-hidden="true" />
                    <PipExitIcon className="media-status-indicator-pip-exit-icon" aria-hidden="true" />
                    <StatusIndicator.Value className="media-status-indicator-value" />
                  </div>
                </StatusIndicator.Root>
                <SeekIndicator.Root className="media-seek-indicator">
                  <ChevronIcon className="media-seek-indicator-icon" aria-hidden="true" />
                  <SeekIndicator.Value className="media-seek-indicator-value" />
                </SeekIndicator.Root>
              </div>
              <PlayerContextMenu
                enhanced={enhanced}
                pipActive={pipMode !== 'none'}
                onPip={togglePip}
              />
              {activeSkip && skipVisible && phase !== 'error' ? (
                <button
                  type="button"
                  className="player-skip-button"
                  data-testid="player-skip"
                  aria-label={SKIP_LABELS[activeSkip.kind]}
                  onClick={skipActiveSegment}
                >
                  {/* На узком экране подпись короче: полная не помещается
                      рядом с уведомлением и заголовком кадра 320. */}
                  <span className="player-skip-label-full">{SKIP_LABELS[activeSkip.kind]}</span>
                  <span className="player-skip-label-short" aria-hidden="true">Пропустить</span>
                </button>
              ) : null}
              {holdRate ? (
                <p className="player-hold-rate-badge" role="status" data-testid="player-hold-rate">2x</p>
              ) : null}
              {phase === 'loading' ? (
                <p className="player-loading-badge" role="status">Загружаем…</p>
              ) : null}
              {notice ? (
                <button
                  type="button"
                  className="player-notice-badge"
                  data-testid="player-notice"
                  aria-label={`${notice}. Скрыть уведомление`}
                  onClick={() => setNotice(null)}
                  onMouseEnter={() => setNoticeHeld(true)}
                  onMouseLeave={() => setNoticeHeld(false)}
                  onFocus={() => setNoticeHeld(true)}
                  onBlur={() => setNoticeHeld(false)}
                >
                  <span role="status">{notice}</span>
                  <span aria-hidden="true" className="player-notice-close">×</span>
                </button>
              ) : null}
              {phase === 'error' ? (
                <div className="player-error" role="alert">
                  <p><strong>Не удалось воспроизвести эту серию.</strong></p>
                  <p className="player-error-hint">
                    Попробуйте ещё раз или выберите другую озвучку или серию
                    в меню плеера.
                  </p>
                  <div className="player-error-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      data-testid="player-retry"
                      onClick={retry}
                    >
                      Повторить
                    </button>
                  </div>
                </div>
              ) : null}
            </Container>
          </I18nProvider>
        </VideoPlayer>
      </div>

      {episodesError ? (
        <p className="muted small" role="alert">
          Не удалось загрузить список серий.{' '}
          <button
            type="button"
            className="btn btn-ghost player-inline-btn"
            data-testid="episodes-retry"
            onClick={() => { if (voiceRef.current) void loadEpisodes(voiceRef.current); }}
          >
            Повторить
          </button>
        </p>
      ) : null}
      <p className="muted small player-hint">
        <span className="player-hint-desktop">
          Клавиши плеера: K: пауза, стрелки: перемотка и громкость, F: полный
          экран, I: картинка в картинке, &lt; и &gt;: скорость.
        </span>
        <span className="player-hint-mobile">
          Жесты: касание показывает контролы, двойное касание по краям
          перематывает на 10 секунд, по центру открывает полный экран,
          удержание пальца включает скорость 2x.
        </span>
        {(() => {
          const hint = pipHint({ ...pipSupport, enhanced });
          return hint ? ` ${hint}` : '';
        })()}
      </p>
    </div>
  );
}

/**
 * Скорость живёт в store плеера; ref нужен инициализации нового потока.
 * Скорость по умолчанию из профиля применяется один раз при монтировании:
 * store стартует с 1 и до применения не должен затирать ref дефолтом.
 */
function RateSync({ rateRef, defaultRate }: {
  rateRef: { current: number };
  defaultRate: number;
}) {
  const playbackRate = usePlayer((state) => state.playbackRate);
  const setPlaybackRate = usePlayer((state) => state.setPlaybackRate);
  const defaultApplied = useRef(defaultRate === 1);
  useEffect(() => {
    if (defaultApplied.current) return;
    // Флаг ставит синхронизация ниже, когда store дойдёт до дефолта:
    // если медиа ещё не готово и вызов не сработал, ref сохранит дефолт
    // и initialize() применит его к видео напрямую.
    setPlaybackRate?.(defaultRate);
  }, [defaultRate, setPlaybackRate]);
  useEffect(() => {
    if (!playbackRate) return;
    if (!defaultApplied.current && playbackRate === 1 && defaultRate !== 1) return;
    if (playbackRate === defaultRate) defaultApplied.current = true;
    rateRef.current = playbackRate;
  }, [playbackRate, rateRef, defaultRate]);
  return null;
}

/**
 * Горячие клавиши скина Video.js для on-demand видео. При включённом
 * Anime4K клавишу I обрабатывает сам плеер (Document PiP с канвасом),
 * нативный togglePictureInPicture показал бы исходное видео.
 */
function PlayerHotkeys({ enhanced }: { enhanced: boolean }) {
  return (
    <>
      <Hotkey keys="Space" action="togglePaused" />
      <Hotkey keys="k" action="togglePaused" />
      <Hotkey keys="m" action="toggleMuted" />
      <Hotkey keys="f" action="toggleFullscreen" />
      <Hotkey keys="c" action="toggleSubtitles" />
      {!enhanced ? <Hotkey keys="i" action="togglePictureInPicture" /> : null}
      <Hotkey keys="ArrowRight" action="seekStep" />
      <Hotkey keys="ArrowLeft" action="seekStep" />
      <Hotkey keys="l" action="seekStep" />
      <Hotkey keys="j" action="seekStep" />
      <Hotkey keys="ArrowUp" action="volumeStep" />
      <Hotkey keys="ArrowDown" action="volumeStep" />
      <Hotkey keys="0-9" action="seekToPercent" />
      <Hotkey keys="Home" action="seekToPercent" value={0} />
      <Hotkey keys="End" action="seekToPercent" value={100} />
      <Hotkey keys=">" action="speedUp" />
      <Hotkey keys="<" action="speedDown" />
    </>
  );
}

/** Жесты скина: клик — пауза, касание — контролы, двойной — перемотка/fullscreen. */
function PlayerGestures() {
  return (
    <>
      <Gesture type="tap" action="togglePaused" pointer="mouse" region="center" />
      <Gesture type="tap" action="toggleControls" pointer="touch" />
      <Gesture type="doubletap" action="seekStep" region="left" />
      <Gesture type="doubletap" action="toggleFullscreen" region="center" />
      <Gesture type="doubletap" action="seekStep" region="right" />
    </>
  );
}

/** Контекстное меню плеера на кнопках Video.js как пунктах меню. */
function PlayerContextMenu({
  enhanced, pipActive, onPip,
}: {
  enhanced: boolean;
  pipActive: boolean;
  onPip: () => void;
}) {
  const indicator = (
    <Menu.ItemIndicator forceMount className="media-context-menu-mixed-indicator">
      <CheckIcon className="media-context-menu-checked-icon" aria-hidden="true" />
      <MinusIcon className="media-context-menu-mixed-icon" aria-hidden="true" />
    </Menu.ItemIndicator>
  );
  return (
    <ContextMenu.Root>
      <ContextMenu.Popup className="media-popup media-popup-surface media-menu-popup media-context-menu-popup">
        <Menu.Content className="media-menu-content media-context-menu-content">
          <PlayButton role="menuitem" className="media-context-menu-item">
            <PlayIcon className="media-context-menu-icon media-context-menu-play-label" aria-hidden="true" />
            <PauseIcon className="media-context-menu-icon media-context-menu-pause-label" aria-hidden="true" />
            <span className="media-context-menu-play-label">Воспроизвести</span>
            <span className="media-context-menu-pause-label">Пауза</span>
          </PlayButton>
          <Menu.Separator className="media-menu-separator media-context-menu-separator" />
          <MuteButton role="menuitemcheckbox" className="media-context-menu-item">
            <VolumeOffIcon className="media-context-menu-icon" aria-hidden="true" />
            Без звука
            {indicator}
          </MuteButton>
          <LoopButton role="menuitemcheckbox" className="media-context-menu-item">
            <LoopIcon className="media-context-menu-icon" aria-hidden="true" />
            Повтор
            {indicator}
          </LoopButton>
          <ShowControlsButton role="menuitemcheckbox" className="media-context-menu-item">
            <ControlsIcon className="media-context-menu-icon" aria-hidden="true" />
            Показывать контролы
            {indicator}
          </ShowControlsButton>
          {enhanced ? (
            <Menu.Item
              role="menuitemcheckbox"
              aria-checked={pipActive}
              className="media-context-menu-item"
              onSelect={onPip}
            >
              <PipEnterIcon className="media-context-menu-icon" aria-hidden="true" />
              Картинка в картинке
              {pipActive ? (
                <Menu.ItemIndicator forceMount className="media-context-menu-mixed-indicator">
                  <CheckIcon className="media-context-menu-checked-icon" aria-hidden="true" />
                </Menu.ItemIndicator>
              ) : null}
            </Menu.Item>
          ) : (
            <PiPButton role="menuitemcheckbox" className="media-context-menu-item">
              <PipEnterIcon className="media-context-menu-icon" aria-hidden="true" />
              Картинка в картинке
              {indicator}
            </PiPButton>
          )}
          <FullscreenButton role="menuitemcheckbox" className="media-context-menu-item">
            <FullscreenEnterIcon className="media-context-menu-icon" aria-hidden="true" />
            Полный экран
            {indicator}
          </FullscreenButton>
          <Menu.Separator className="media-menu-separator media-context-menu-separator" />
          <VideoJsVersion className="media-context-menu-item media-context-menu-about" />
        </Menu.Content>
      </ContextMenu.Popup>
    </ContextMenu.Root>
  );
}
