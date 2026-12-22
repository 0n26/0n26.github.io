// PiP с Anime4K: улучшенный WebGPU-канвас должен попадать в картинку в
// картинке, а не исходное видео под ним.
//
// Основной путь — Document Picture-in-Picture: окно PiP показывает зеркало
// канваса (canvas.captureStream() в muted <video> внутри PiP-документа) и
// собственные контролы, управляющие основным видео (звук, позиция, буфер и
// Video.js остаются на месте, элемент не перемонтируется). Document PiP
// выбран не ради окна самого по себе: Chromium специально не троттлит
// opener-страницу при открытом Document PiP, поэтому цикл Anime4K на
// requestVideoFrameCallback продолжает рисовать кадры, даже когда вкладка
// скрыта. Обычный video PiP на зеркале канваса этого не даёт: в скрытой
// вкладке rVFC останавливается и картинка замерла бы при живом звуке —
// такой путь хуже честного отката, поэтому его здесь нет.
//
// Фолбэк там, где Document PiP или captureStream недоступны (Safari,
// Chrome на Android и т.п.): обычный PiP исходного видео и понятная
// подсказка в интерфейсе, что Anime4K в PiP в этом браузере недоступен.

export type PipPath = 'document' | 'video' | 'none';

export interface PipSupport {
  /** Anime4K включён: в PiP нужен канвас, а не исходное видео. */
  enhanced: boolean;
  /** window.documentPictureInPicture.requestWindow доступен. */
  documentPip: boolean;
  /** HTMLCanvasElement.captureStream доступен. */
  captureStream: boolean;
  /** Обычный video PiP (requestPictureInPicture) доступен. */
  videoPip: boolean;
}

/** Выбор пути PiP по возможностям браузера; чистая логика для тестов. */
export function choosePipPath(support: PipSupport): PipPath {
  if (support.enhanced && support.documentPip && support.captureStream) {
    return 'document';
  }
  if (support.videoPip) return 'video';
  return 'none';
}

/**
 * Подсказка под плеером при включённом Anime4K: честно говорим, что
 * покажет PiP в этом браузере. Без Anime4K подсказка не нужна.
 */
export function pipHint(support: PipSupport): string | null {
  if (!support.enhanced) return null;
  switch (choosePipPath(support)) {
    case 'document':
      return 'В PiP показывается улучшенное видео Anime4K.';
    case 'video':
      return 'Anime4K в PiP недоступен в этом браузере: PiP покажет исходное видео без улучшения.';
    default:
      return 'PiP недоступен в этом браузере.';
  }
}

/** Размер окна Document PiP по пропорциям видео, с разумными границами. */
export function pipWindowSize(
  videoWidth: number,
  videoHeight: number,
): { width: number; height: number } {
  const aspect = videoWidth > 0 && videoHeight > 0
    ? videoWidth / videoHeight
    : 16 / 9;
  const width = 640;
  const height = Math.round(Math.min(720, Math.max(240, width / aspect)));
  return { width, height };
}

/** Перемотка из PiP-контролов: не уходим за начало и конец серии. */
export function pipSeekTarget(
  currentTime: number,
  deltaSeconds: number,
  duration: number,
): number {
  const target = Math.max(0, currentTime + deltaSeconds);
  return Number.isFinite(duration) && duration > 0
    ? Math.min(target, duration)
    : target;
}

/** Громкость из PiP-контролов в допустимом диапазоне 0..1. */
export function pipVolume(current: number, delta: number): number {
  return Math.min(1, Math.max(0, current + delta));
}

/** Возможности PiP текущего браузера (вызывать только в браузере). */
export function detectPipSupport(enhanced: boolean): PipSupport {
  const docPip = (window as DocumentPipWindow).documentPictureInPicture;
  return {
    enhanced,
    documentPip: typeof docPip?.requestWindow === 'function',
    captureStream: typeof HTMLCanvasElement.prototype.captureStream === 'function',
    videoPip: document.pictureInPictureEnabled
      && typeof HTMLVideoElement.prototype.requestPictureInPicture === 'function',
  };
}

interface DocumentPipOptions {
  width?: number;
  height?: number;
  disallowReturnToOpener?: boolean;
  preferInitialWindowPlacement?: boolean;
}

interface DocumentPictureInPicture {
  requestWindow(options?: DocumentPipOptions): Promise<Window>;
  readonly window: Window | null;
}

type DocumentPipWindow = Window & {
  documentPictureInPicture?: DocumentPictureInPicture;
};

export interface EnhancedPipHandle {
  close(): void;
  setTitle(title: string): void;
  /** Видеоэлемент пересоздался (смена потока HLS<->MP4) — контролы на новый. */
  rebind(video: HTMLVideoElement): void;
}

export interface EnhancedPipOptions {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement;
  title: string;
  posterUrl: string | null;
  formatTime: (seconds: number) => string;
  /** Окно закрылось (кнопка, крестик браузера, close()) — сбросить состояние. */
  onClose: () => void;
}

// Отдельный документ PiP не видит styles.css: токены движения контура
// (180 мс, общая кривая) и reduced motion дублируются здесь явно.
const PIP_CSS = `
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
  body {
    font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
    color: #fff; user-select: none;
  }
  .stage { position: relative; width: 100%; height: 100%; }
  video.mirror {
    position: absolute; inset: 0; width: 100%; height: 100%;
    object-fit: contain; background: #000;
  }
  .chrome {
    position: absolute; inset: auto 0 0 0; padding: 28px 12px 10px;
    background: linear-gradient(transparent, rgba(0,0,0,.78));
    opacity: 0; transition: opacity 180ms cubic-bezier(.22, 1, .36, 1);
  }
  .stage:hover .chrome, .stage:focus-within .chrome,
  .stage.paused .chrome { opacity: 1; }
  .title {
    position: absolute; top: 0; left: 0; right: 0; padding: 10px 12px 24px;
    background: linear-gradient(rgba(0,0,0,.62), transparent);
    font-size: 13px; font-weight: 650; white-space: nowrap;
    overflow: hidden; text-overflow: ellipsis;
    opacity: 0; transition: opacity 180ms cubic-bezier(.22, 1, .36, 1);
    pointer-events: none;
  }
  .stage:hover .title, .stage.paused .title { opacity: 1; }
  .row { display: flex; align-items: center; gap: 6px; }
  button {
    appearance: none; border: 0; background: transparent; color: #fff;
    width: 36px; height: 36px; padding: 7px; border-radius: 8px;
    cursor: pointer; flex: none;
    transition: background-color 160ms cubic-bezier(.22, 1, .36, 1);
  }
  button:hover { background: rgba(255,255,255,.16); }
  button:focus-visible { outline: 2px solid #fff; outline-offset: 1px; }
  button svg { width: 100%; height: 100%; display: block; fill: currentColor; }
  .time { font-size: 12px; font-variant-numeric: tabular-nums; opacity: .92; }
  .spacer { flex: 1; }
  input[type="range"] {
    width: 100%; margin: 0 0 4px; accent-color: #fff; cursor: pointer;
  }
  .badge {
    position: absolute; top: 10px; right: 12px; font-size: 11px;
    font-weight: 700; letter-spacing: .04em; padding: 3px 7px;
    border-radius: 999px; background: rgba(0,0,0,.55);
    opacity: 0; transition: opacity 180ms cubic-bezier(.22, 1, .36, 1);
    pointer-events: none;
  }
  .stage:hover .badge, .stage.paused .badge { opacity: 1; }
  @media (prefers-reduced-motion: reduce) {
    .chrome, .title, .badge, button { transition: none; }
  }
`;

const ICONS = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5V1.8L6.8 6 12 10.2V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z"/><text x="12" y="16.5" font-size="7" font-weight="700" text-anchor="middle">10</text></svg>',
  forward: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5V1.8L17.2 6 12 10.2V7a5 5 0 1 0 5 5h2a7 7 0 1 1-7-7z"/><text x="12" y="16.5" font-size="7" font-weight="700" text-anchor="middle">10</text></svg>',
  volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.6V5.4L7.5 9.5H4zm12.5 2.5a3.2 3.2 0 0 0-1.8-2.9v5.8a3.2 3.2 0 0 0 1.8-2.9zM14.7 5.2v2.1a6 6 0 0 1 0 9.4v2.1a8 8 0 0 0 0-13.6z"/></svg>',
  muted: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.6V5.4L7.5 9.5H4zm13.6 3.9 2.2-2.2-1.4-1.4-2.2 2.2-2.2-2.2-1.4 1.4 2.2 2.2-2.2 2.2 1.4 1.4 2.2-2.2 2.2 2.2 1.4-1.4z"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z"/></svg>',
};

/**
 * Открыть Document PiP с зеркалом Anime4K-канваса. Вызывать синхронно из
 * жеста пользователя (клик/клавиша): requestWindow требует transient
 * activation, поэтому до него никаких await.
 */
export async function openEnhancedPip(
  options: EnhancedPipOptions,
): Promise<EnhancedPipHandle> {
  const { video, canvas, formatTime, onClose } = options;
  const docPip = (window as DocumentPipWindow).documentPictureInPicture;
  if (!docPip) throw new Error('document_pip_unavailable');
  // captureStream синхронно: ошибка (например, tainted canvas) должна
  // случиться до открытия окна, чтобы вызывающий откатился на обычный PiP.
  const stream = canvas.captureStream();
  const size = pipWindowSize(video.videoWidth, video.videoHeight);
  // Видеоэлемент может пересоздаться при смене потока HLS<->MP4 (озвучка,
  // качество): контролы PiP переезжают на новый элемент через rebind().
  let currentVideo = video;
  let pipWindow: Window;
  try {
    pipWindow = await docPip.requestWindow(size);
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    throw error;
  }

  const doc = pipWindow.document;
  doc.title = options.title;
  const style = doc.createElement('style');
  style.textContent = PIP_CSS;
  doc.head.append(style);

  const stage = doc.createElement('div');
  stage.className = 'stage';
  const mirror = doc.createElement('video');
  mirror.className = 'mirror';
  mirror.muted = true;
  mirror.playsInline = true;
  mirror.disablePictureInPicture = true;
  if (options.posterUrl) mirror.poster = options.posterUrl;
  mirror.srcObject = stream;

  const titleEl = doc.createElement('div');
  titleEl.className = 'title';
  titleEl.textContent = options.title;
  const badge = doc.createElement('div');
  badge.className = 'badge';
  badge.textContent = 'Anime4K';

  const chrome = doc.createElement('div');
  chrome.className = 'chrome';
  const seek = doc.createElement('input');
  seek.type = 'range';
  seek.min = '0';
  seek.max = '1000';
  seek.value = '0';
  seek.setAttribute('aria-label', 'Позиция воспроизведения');
  const row = doc.createElement('div');
  row.className = 'row';

  const makeButton = (label: string, icon: string) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = label;
    button.innerHTML = icon;
    return button;
  };
  const backButton = makeButton('Назад на 10 секунд', ICONS.back);
  const playButton = makeButton('Пауза', ICONS.pause);
  const forwardButton = makeButton('Вперёд на 10 секунд', ICONS.forward);
  const muteButton = makeButton('Без звука', ICONS.volume);
  const timeEl = doc.createElement('span');
  timeEl.className = 'time';
  const spacer = doc.createElement('span');
  spacer.className = 'spacer';
  const closeButton = makeButton('Закрыть картинку в картинке', ICONS.close);
  row.append(backButton, playButton, forwardButton, muteButton, timeEl, spacer, closeButton);
  chrome.append(seek, row);
  stage.append(mirror, titleEl, badge, chrome);
  doc.body.append(stage);

  let closed = false;
  let scrubbing = false;

  const togglePlay = () => {
    if (currentVideo.paused || currentVideo.ended) {
      void currentVideo.play().catch(() => undefined);
    } else {
      currentVideo.pause();
    }
  };
  const seekBy = (delta: number) => {
    currentVideo.currentTime = pipSeekTarget(currentVideo.currentTime, delta, currentVideo.duration);
  };

  const update = () => {
    if (closed) return;
    const paused = currentVideo.paused || currentVideo.ended;
    stage.classList.toggle('paused', paused);
    playButton.innerHTML = paused ? ICONS.play : ICONS.pause;
    playButton.setAttribute('aria-label', paused ? 'Воспроизвести' : 'Пауза');
    playButton.title = paused ? 'Воспроизвести' : 'Пауза';
    const silent = currentVideo.muted || currentVideo.volume === 0;
    muteButton.innerHTML = silent ? ICONS.muted : ICONS.volume;
    muteButton.setAttribute('aria-label', silent ? 'Включить звук' : 'Без звука');
    muteButton.title = silent ? 'Включить звук' : 'Без звука';
    const duration = Number.isFinite(currentVideo.duration) ? currentVideo.duration : 0;
    timeEl.textContent = duration > 0
      ? `${formatTime(currentVideo.currentTime)} / ${formatTime(duration)}`
      : formatTime(currentVideo.currentTime);
    if (!scrubbing && duration > 0) {
      seek.value = String(Math.round((currentVideo.currentTime / duration) * 1000));
    }
    // Зеркало должно жить вместе с основным видео: пауза основного не
    // ставит зеркало на паузу (последний улучшенный кадр остаётся виден),
    // но если браузер сам остановил зеркало — запускаем снова.
    if (mirror.paused && !paused) void mirror.play().catch(() => undefined);
  };

  const videoEvents = [
    'play', 'playing', 'pause', 'ended', 'waiting', 'seeked',
    'timeupdate', 'durationchange', 'volumechange',
  ] as const;
  for (const event of videoEvents) currentVideo.addEventListener(event, update);

  playButton.addEventListener('click', togglePlay);
  backButton.addEventListener('click', () => seekBy(-10));
  forwardButton.addEventListener('click', () => seekBy(10));
  muteButton.addEventListener('click', () => { currentVideo.muted = !currentVideo.muted; });
  mirror.addEventListener('click', togglePlay);
  seek.addEventListener('input', () => { scrubbing = true; });
  seek.addEventListener('change', () => {
    scrubbing = false;
    if (Number.isFinite(currentVideo.duration) && currentVideo.duration > 0) {
      currentVideo.currentTime = (Number(seek.value) / 1000) * currentVideo.duration;
    }
    update();
  });
  // Клавиатура внутри PiP-окна повторяет основные клавиши плеера.
  pipWindow.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' && target !== seek)) return;
    switch (event.code) {
      case 'Space':
      case 'KeyK':
        if (target?.tagName === 'BUTTON') return; // кнопка сработает сама
        event.preventDefault();
        togglePlay();
        break;
      case 'ArrowLeft':
      case 'KeyJ':
        event.preventDefault();
        seekBy(-10);
        break;
      case 'ArrowRight':
      case 'KeyL':
        event.preventDefault();
        seekBy(10);
        break;
      case 'ArrowUp':
        event.preventDefault();
        currentVideo.muted = false;
        currentVideo.volume = pipVolume(currentVideo.volume, 0.1);
        break;
      case 'ArrowDown':
        event.preventDefault();
        currentVideo.volume = pipVolume(currentVideo.volume, -0.1);
        break;
      case 'KeyM':
        currentVideo.muted = !currentVideo.muted;
        break;
      case 'KeyI':
      case 'Escape':
        close();
        break;
      default:
        break;
    }
  });

  const cleanup = () => {
    if (closed) return;
    closed = true;
    for (const event of videoEvents) currentVideo.removeEventListener(event, update);
    mirror.pause();
    mirror.srcObject = null;
    stream.getTracks().forEach((track) => track.stop());
    onClose();
  };
  const close = () => {
    // pagehide окна вызовет cleanup; если окно уже закрыто браузером,
    // cleanup сработает напрямую.
    try {
      pipWindow.close();
    } catch {
      cleanup();
    }
    // Страховка: pagehide мог не прийти, если окно умерло раньше.
    window.setTimeout(cleanup, 300);
  };
  closeButton.addEventListener('click', close);
  pipWindow.addEventListener('pagehide', cleanup);

  update();
  void mirror.play().catch(() => undefined);
  playButton.focus();

  return {
    close,
    setTitle(title: string) {
      titleEl.textContent = title;
      doc.title = title;
    },
    rebind(next: HTMLVideoElement) {
      if (closed || next === currentVideo) return;
      for (const event of videoEvents) currentVideo.removeEventListener(event, update);
      currentVideo = next;
      for (const event of videoEvents) currentVideo.addEventListener(event, update);
      update();
    },
  };
}
