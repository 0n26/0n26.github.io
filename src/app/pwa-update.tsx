// Менеджер версий PWA на странице (ADR 0024, этап 2): регистрация
// стабильного SW-роутера, проверка обновлений при запуске/фокусе/online и
// периодически с троттлингом, prompt готового обновления с размером
// дельты и прогрессом, применение только в безопасной точке и multi-tab
// координация (одна вкладка-лидер качает/применяет, остальные
// синхронизируются и сами посреди работы не перезагружаются).
//
// Ленивый чанк (routes): главный чанк в бюджете 150 KiB, менеджер грузится
// динамическим импортом из App после первого рендера. Настройки версии/
// ремонта/storage — этап 4, здесь только prompt и состояние обновления.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  PWA_BROADCAST_CHANNEL,
  PWA_LOCK_NAME,
  PWA_TAB_LOCK_KEY,
  PWA_TAB_LOCK_TTL_MS,
  SAFE_POINT_MESSAGES,
  canAcquireTabLock,
  downloadProgress,
  formatBytes,
  safePointBlock,
  type SafePointSignals,
  type TabLockRecord,
} from './pwa-core';
import { SW_UPDATE_TIMER_MS, shouldCheckSwUpdate } from './sw-update';
import { APP_VERSION } from './version';

export interface PwaSwState {
  status: 'idle' | 'checking' | 'downloading' | 'ready' | 'error';
  channel: 'stable' | 'beta' | null;
  current: { version: string | null; buildId: string } | null;
  previousBuildId: string | null;
  available: {
    version: string;
    buildId: string;
    deltaBytes: number;
    optionalDeltaBytes: number;
    ready: boolean;
  } | null;
  deltaBytes: number;
  downloadedBytes: number;
  optionalStatus: 'idle' | 'downloading' | 'ready' | 'error' | 'skipped';
  error: string | null;
  failedBuildId: string | null;
  lastCheckedAt: number;
}

const DISMISSED_KEY = 'anhub.pwa.dismissed';
const LAST_CHECK_KEY = 'anhub.pwa.lastCheckAt';

function connectionHints(): { saveData: boolean; effectiveType?: string } {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  return { saveData: Boolean(connection?.saveData), effectiveType: connection?.effectiveType };
}

/** Сигналы безопасной точки из живого DOM вкладки. */
export function collectSafePointSignals(doc: Document = document): SafePointSignals {
  const watching = [...doc.querySelectorAll('video')].some((video) => (
    !video.ended && video.currentTime > 0 && (video.readyState > 0)
    && (!video.paused || video.currentTime < video.duration - 1)
  ));
  const active = doc.activeElement as HTMLElement | null;
  const focusedEditable = Boolean(active && (
    active.tagName === 'TEXTAREA' || active.tagName === 'SELECT'
    || active.isContentEditable
    || (active.tagName === 'INPUT'
      && !['button', 'submit', 'checkbox', 'radio', 'hidden'].includes(
        (active as HTMLInputElement).type,
      ))
  ));
  const dirtyField = [...doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
    'input, textarea, select',
  )].some((field) => {
    if (field instanceof HTMLInputElement
      && (field.type === 'checkbox' || field.type === 'radio')) {
      return field.checked !== field.defaultChecked;
    }
    if (field instanceof HTMLSelectElement) {
      return [...field.options].some((option) => option.selected !== option.defaultSelected);
    }
    return field.value !== field.defaultValue;
  });
  const adminBusy = doc.location.pathname.startsWith('/admin')
    && Boolean(doc.querySelector('[aria-busy="true"]'));
  return { watching, dirtyForm: focusedEditable || dirtyField, adminBusy };
}

function readTabLock(): TabLockRecord | null {
  try {
    const raw = localStorage.getItem(PWA_TAB_LOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TabLockRecord;
    return typeof parsed.owner === 'string' && typeof parsed.expiresAt === 'number'
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/**
 * Лидерство одной вкладки: Web Locks, где есть; иначе localStorage-lock с
 * heartbeat. Не лидер — операция пропускается, состояние придёт
 * broadcast-ом от SW и лидера.
 */
export async function withLeaderLock(owner: string, fn: () => Promise<void>): Promise<boolean> {
  const locks = (navigator as Navigator & {
    locks?: {
      request: (
        name: string,
        options: { ifAvailable: boolean },
        callback: (lock: unknown) => Promise<boolean>,
      ) => Promise<boolean>;
    };
  }).locks;
  if (locks) {
    return locks.request(PWA_LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (!lock) return false;
      await fn();
      return true;
    });
  }
  if (!canAcquireTabLock(readTabLock(), owner, Date.now())) return false;
  const write = () => {
    try {
      localStorage.setItem(PWA_TAB_LOCK_KEY, JSON.stringify({
        owner, expiresAt: Date.now() + PWA_TAB_LOCK_TTL_MS,
      } satisfies TabLockRecord));
    } catch { /* localStorage недоступен: SW всё равно сериализует staging */ }
  };
  write();
  const heartbeat = window.setInterval(write, PWA_TAB_LOCK_TTL_MS / 3);
  try {
    await fn();
    return true;
  } finally {
    window.clearInterval(heartbeat);
    try {
      if (readTabLock()?.owner === owner) localStorage.removeItem(PWA_TAB_LOCK_KEY);
    } catch { /* noop */ }
  }
}

function postToSw(worker: ServiceWorker, action: string): Promise<PwaSwState | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(null), 120_000);
    channel.port1.onmessage = (event: MessageEvent) => {
      window.clearTimeout(timer);
      resolve((event.data as { state?: PwaSwState | null })?.state ?? null);
    };
    worker.postMessage(
      { type: 'anhub-pwa', action, hints: connectionHints() },
      [channel.port2],
    );
  });
}

export function PwaUpdatePrompt() {
  const [state, setState] = useState<PwaSwState | null>(null);
  const [waitingRouter, setWaitingRouter] = useState(false);
  const [dismissedBuild, setDismissedBuild] = useState<string | null>(() => {
    try { return sessionStorage.getItem(DISMISSED_KEY); } catch { return null; }
  });
  const [deferred, setDeferred] = useState<string | null>(null);
  const [appliedElsewhere, setAppliedElsewhere] = useState(false);
  const [busy, setBusy] = useState(false);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const tabIdRef = useRef(`tab-${Math.random().toString(36).slice(2)}-${Date.now()}`);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return undefined;
    let alive = true;
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(PWA_BROADCAST_CHANNEL);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string };
        // Соседняя вкладка применила обновление: эту не перезагружаем
        // сами, показываем prompt; её ассеты SW отдаёт из предыдущей
        // генерации, пока участник сам не обновит вкладку.
        if (data?.type === 'applied') setAppliedElsewhere(true);
      };
    } catch { /* BroadcastChannel нет: состояние всё равно придёт от SW */ }

    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; state?: PwaSwState };
      if (data?.type === 'anhub-pwa-state' && data.state && alive) setState(data.state);
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);

    const sendToController = async (action: string) => {
      const worker = navigator.serviceWorker.controller
        ?? registrationRef.current?.active
        ?? registrationRef.current?.waiting;
      if (!worker) return null;
      const next = await postToSw(worker, action);
      if (next && alive) setState(next);
      return next;
    };

    const check = async (force = false) => {
      const registration = registrationRef.current;
      if (!registration) return;
      let lastCheckedAt = 0;
      try { lastCheckedAt = Number(localStorage.getItem(LAST_CHECK_KEY) ?? 0); } catch { /* noop */ }
      if (!force && !shouldCheckSwUpdate(
        lastCheckedAt, Date.now(), document.visibilityState === 'visible', navigator.onLine,
      )) return;
      await withLeaderLock(tabIdRef.current, async () => {
        try { localStorage.setItem(LAST_CHECK_KEY, String(Date.now())); } catch { /* noop */ }
        // Новый роутер (редко) и новая версия приложения (manifest)
        // проверяются вместе; роутер сам версию приложения не переключает.
        await registration.update().catch(() => { /* офлайн: позже */ });
        if (registration.waiting && navigator.serviceWorker.controller) setWaitingRouter(true);
        await sendToController('check');
      });
    };

    navigator.serviceWorker.register('/sw.js').then(async (registration) => {
      if (!alive) return;
      registrationRef.current = registration;
      if (registration.waiting && navigator.serviceWorker.controller) setWaitingRouter(true);
      registration.addEventListener('updatefound', () => {
        const installing = registration.installing;
        installing?.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            setWaitingRouter(true);
          }
        });
      });
      // Приложение запустилось: подтверждаем boot активной генерации
      // (main.tsx шлёт раньше, это страховка) и проверяем обновление.
      await sendToController('boot-ok');
      await sendToController('get-state');
      // Проверка при запуске — с тем же троттлингом: свежую сборку на
      // сервере роутер и так заметит по HTML навигации и проверит фоном.
      await check();
    }).catch(() => { /* приложение работает и без SW */ });

    const onVisible = () => { void check(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    const timer = window.setInterval(() => { void check(); }, SW_UPDATE_TIMER_MS);
    return () => {
      alive = false;
      channel?.close();
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
      window.clearInterval(timer);
    };
  }, []);

  const broadcastApplied = () => {
    try {
      const channel = new BroadcastChannel(PWA_BROADCAST_CHANNEL);
      channel.postMessage({ type: 'applied' });
      channel.close();
    } catch { /* соседние вкладки узнают из состояния SW */ }
  };

  const apply = async () => {
    const block = safePointBlock(collectSafePointSignals());
    if (block) {
      // Не reload посреди просмотра/формы/админки: pending применится
      // при следующем запуске сам.
      setDeferred(SAFE_POINT_MESSAGES[block]);
      return;
    }
    setBusy(true);
    try {
      const led = await withLeaderLock(tabIdRef.current, async () => {
        const registration = registrationRef.current;
        if (waitingRouter && registration?.waiting) {
          const reloaded = new Promise<void>((resolve) => {
            navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
            window.setTimeout(resolve, 3000);
          });
          registration.waiting.postMessage({ type: 'anhub-pwa', action: 'skip-waiting' });
          await reloaded;
        }
        const worker = navigator.serviceWorker.controller ?? registration?.active;
        if (worker) await postToSw(worker, 'apply');
        broadcastApplied();
        window.location.reload();
      });
      if (!led) setDeferred('Обновление уже применяет другая вкладка.');
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (action: 'check' | 'repair' | 'rollback') => {
    setBusy(true);
    setDeferred(null);
    try {
      await withLeaderLock(tabIdRef.current, async () => {
        const worker = navigator.serviceWorker.controller
          ?? registrationRef.current?.active;
        if (!worker) return;
        const next = await postToSw(worker, action);
        if (next) setState(next);
        if (action === 'rollback') {
          broadcastApplied();
          window.location.reload();
        }
      });
    } finally {
      setBusy(false);
    }
  };

  const dismiss = () => {
    const buildId = state?.available?.buildId ?? 'router';
    setDismissedBuild(buildId);
    try { sessionStorage.setItem(DISMISSED_KEY, buildId); } catch { /* noop */ }
  };

  const available = state?.available;
  const ready = Boolean(available?.ready) || waitingRouter;
  const readyBuild = available?.buildId ?? 'router';
  const showReady = ready && dismissedBuild !== readyBuild && !appliedElsewhere;
  const showDownloading = state?.status === 'downloading';
  const showError = state?.status === 'error' && Boolean(state.error);
  if (!showReady && !showDownloading && !showError && !appliedElsewhere && !deferred) {
    return null;
  }

  const progress = downloadProgress(state?.downloadedBytes ?? 0, state?.deltaBytes ?? 0);
  return (
    <section
      className="pwa-update-prompt"
      role={showError ? 'alert' : 'status'}
      aria-live="polite"
      data-testid="pwa-update-prompt"
      data-state={appliedElsewhere ? 'applied-elsewhere'
        : showError ? 'error' : showDownloading ? 'downloading' : 'ready'}
    >
      <div className="pwa-update-text">
        <strong>
          {appliedElsewhere
            ? 'В другой вкладке уже новая версия'
            : showError
              ? 'Не удалось подготовить обновление'
              : showDownloading
                ? `Скачиваем обновление${available ? ` ${available.version}` : ''}…`
                : `Доступно обновление${available ? ` ${available.version}` : ''}`}
        </strong>
        <span>
          {appliedElsewhere
            ? `Эта вкладка продолжает работать на версии ${APP_VERSION}; обновите её, когда будет удобно.`
            : showError
              ? `${state?.error} Текущая версия ${state?.current?.version ?? APP_VERSION} продолжает работать, каталог и вход не затронуты.`
              : showDownloading
                ? `Загружено ${formatBytes(state?.downloadedBytes ?? 0)} из ${formatBytes(state?.deltaBytes ?? 0)}. Можно продолжать пользоваться AnHub.`
                : `Сейчас ${state?.current?.version ?? APP_VERSION}. Дельта ${formatBytes(available?.deltaBytes ?? 0)} уже скачана и проверена`
                  + `${(available?.optionalDeltaBytes ?? 0) > 0
                    ? `, плеер и 3D догрузятся фоном (${formatBytes(available?.optionalDeltaBytes ?? 0)})`
                    : ''}. Применится по кнопке или при следующем запуске.`}
        </span>
        {deferred ? <span data-testid="pwa-update-deferred">{deferred}</span> : null}
        {showDownloading ? (
          <div
            className="pwa-update-progress"
            role="progressbar"
            aria-label="Прогресс скачивания обновления"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        ) : null}
      </div>
      <div className="pwa-update-actions">
        {appliedElsewhere ? (
          <>
            <button type="button" className="btn btn-primary btn-small" disabled={busy}
              onClick={() => {
                const block = safePointBlock(collectSafePointSignals());
                if (block) setDeferred(SAFE_POINT_MESSAGES[block]);
                else window.location.reload();
              }}>
              Обновить вкладку
            </button>
            <button type="button" className="btn btn-ghost btn-small"
              onClick={() => setAppliedElsewhere(false)}>
              Позже
            </button>
          </>
        ) : showError ? (
          <>
            <button type="button" className="btn btn-primary btn-small" disabled={busy}
              onClick={() => { void runAction('check'); }}>
              Повторить
            </button>
            <button type="button" className="btn btn-ghost btn-small" disabled={busy}
              onClick={() => { void runAction('repair'); }}>
              Починить оболочку
            </button>
            {state?.previousBuildId ? (
              <button type="button" className="btn btn-ghost btn-small" disabled={busy}
                onClick={() => { void runAction('rollback'); }}>
                Вернуть предыдущую
              </button>
            ) : null}
          </>
        ) : showReady ? (
          <>
            <button type="button" className="btn btn-primary btn-small" disabled={busy}
              data-testid="pwa-update-apply" onClick={() => { void apply(); }}>
              Обновить
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={dismiss}>
              Позже
            </button>
          </>
        ) : null}
      </div>
    </section>
  );
}
