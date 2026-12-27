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
  PWA_TAB_LOCK_ELECTION_MS,
  PWA_TAB_LOCK_KEY,
  PWA_TAB_LOCK_TTL_MS,
  SAFE_POINT_MESSAGES,
  canAcquireTabLock,
  downloadProgress,
  formatBytes,
  heartbeatTabLock,
  parseTabLockRecord,
  safePointBlock,
  swMessageTimeoutMs,
  tabLockWinner,
  type SafePointSignals,
  type TabLockRecord,
} from './pwa-core';
import { SW_UPDATE_TIMER_MS, shouldCheckSwUpdate } from './sw-update';
import { STORAGE_KEYS } from './schemas';
import { APP_VERSION } from './version';
import {
  CLIENT_POLICY_EVENT, clientIdentity, normalizeClientIdentity,
  type ClientIdentity,
} from './client-identity';
import {
  criticalityLabel, fetchClientPolicy, normalizePolicyCheck, policyReasonLabel,
  previousIsCompatible, reportUpdateEvent, updateErrorCode,
  type ClientPolicyCheck, type ClientUpdateEventType,
} from './client-policy';

export interface PwaSwState {
  status: 'idle' | 'checking' | 'downloading' | 'ready' | 'error';
  channel: 'stable' | 'beta' | null;
  current: { version: string | null; buildId: string } | null;
  previousBuildId: string | null;
  previous: ClientIdentity | null;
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

const DISMISSED_KEY = STORAGE_KEYS.updateDismissed;
const LAST_CHECK_KEY = STORAGE_KEYS.lastCheckAt;
const FORCE_DISMISSED_KEY = STORAGE_KEYS.forceDismissed;

type EditableField = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const fieldBaselines = new WeakMap<EditableField, string>();
const editedFields = new Set<EditableField>();
let fieldTrackingInstalled = false;

function fieldValue(field: EditableField): string {
  if (field instanceof HTMLInputElement
    && (field.type === 'checkbox' || field.type === 'radio')) {
    return field.checked ? '1' : '0';
  }
  return field.value;
}

function editableField(target: EventTarget | null): EditableField | null {
  if (!(target instanceof HTMLElement)) return null;
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement
    ? target
    : null;
}

/**
 * Baseline полей до редактирования: controlled select/checkbox нельзя
 * честно отличить от тронутых по defaultValue/defaultChecked. Focus
 * фиксирует исходное значение, input/change помечает поле отредактированным.
 */
function trackEditedFields(): void {
  if (fieldTrackingInstalled || typeof document === 'undefined') return;
  fieldTrackingInstalled = true;
  document.addEventListener('focusin', (event) => {
    const field = editableField(event.target);
    if (field && !fieldBaselines.has(field)) {
      fieldBaselines.set(field, fieldValue(field));
    }
  }, true);
  const markEdited = (event: Event) => {
    const field = editableField(event.target);
    if (!field) return;
    if (!fieldBaselines.has(field)) fieldBaselines.set(field, fieldValue(field));
    editedFields.add(field);
  };
  document.addEventListener('input', markEdited, true);
  document.addEventListener('change', markEdited, true);
}
trackEditedFields();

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
    // Скрытый native-зеркальный select Chakra и прочие служебные поля не
    // являются вводом участника: их selected/defaultSelected расходятся
    // всегда и раньше навсегда блокировали безопасную точку каталога.
    if (field.getAttribute('aria-hidden') === 'true' || field.tabIndex < 0) return false;
    if (editedFields.has(field)
      && fieldValue(field) !== fieldBaselines.get(field)) return true;
    if (field instanceof HTMLInputElement
      && (field.type === 'checkbox' || field.type === 'radio')) {
      // Controlled checkbox без checked-атрибута неотличим от тронутого
      // по defaultChecked; реальное редактирование ловит tracking выше.
      return false;
    }
    if (field instanceof HTMLSelectElement) {
      const options = [...field.options];
      // Controlled select без selected-атрибутов: baseline неизвестен,
      // редактирование ловит tracking, а не ложное сравнение с default.
      if (!options.some((option) => option.defaultSelected)) return false;
      return options.some((option) => option.selected !== option.defaultSelected);
    }
    return field.value !== field.defaultValue;
  });
  const adminBusy = doc.location.pathname.startsWith('/admin')
    && Boolean(doc.querySelector('[aria-busy="true"]'));
  return { watching, dirtyForm: focusedEditable || dirtyField, adminBusy };
}

function readTabLock(): TabLockRecord | null {
  try {
    return parseTabLockRecord(localStorage.getItem(PWA_TAB_LOCK_KEY));
  } catch {
    return null;
  }
}

function tabLockIntentKey(owner: string): string {
  return `${PWA_TAB_LOCK_KEY}.${owner}`;
}

/** Все intent-записи выборов; просроченные чужие прибираются по пути. */
function readTabLockIntents(now: number): TabLockRecord[] {
  const records: TabLockRecord[] = [];
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(`${PWA_TAB_LOCK_KEY}.`)) continue;
      const record = parseTabLockRecord(localStorage.getItem(key));
      if (!record) continue;
      if (record.expiresAt <= now) stale.push(key);
      else records.push(record);
    }
    for (const key of stale) localStorage.removeItem(key);
  } catch { /* localStorage недоступен: SW всё равно сериализует staging */ }
  return records;
}

/**
 * Лидерство одной вкладки: Web Locks, где есть; иначе выборы через
 * intent-записи localStorage (см. pwa-core): одновременный захват даёт
 * одного лидера, heartbeat чужой lock не перезаписывает. Не лидер —
 * операция пропускается, состояние придёт broadcast-ом от SW и лидера.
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
  const startedAt = Date.now();
  // Claim предыдущей версии: живой чужой общий lock уважаем сразу.
  if (!canAcquireTabLock(readTabLock(), owner, startedAt)) return false;
  const intentKey = tabLockIntentKey(owner);
  const intent: TabLockRecord = {
    owner, startedAt, expiresAt: startedAt + PWA_TAB_LOCK_TTL_MS,
  };
  try {
    localStorage.setItem(intentKey, JSON.stringify(intent));
  } catch {
    // Без localStorage выборов нет: SW сериализует staging сам.
    await fn();
    return true;
  }
  await new Promise((resolve) => {
    window.setTimeout(resolve, PWA_TAB_LOCK_ELECTION_MS);
  });
  const now = Date.now();
  const winner = tabLockWinner(readTabLockIntents(now), now);
  const legacyClaim = readTabLock();
  if (winner?.owner !== owner
    || !canAcquireTabLock(legacyClaim, owner, now)) {
    try { localStorage.removeItem(intentKey); } catch { /* noop */ }
    return false;
  }
  const writeClaim = () => {
    try {
      localStorage.setItem(PWA_TAB_LOCK_KEY, JSON.stringify({
        owner, startedAt, expiresAt: Date.now() + PWA_TAB_LOCK_TTL_MS,
      } satisfies TabLockRecord));
    } catch { /* noop */ }
  };
  writeClaim();
  const heartbeat = window.setInterval(() => {
    try {
      const own = heartbeatTabLock(
        parseTabLockRecord(localStorage.getItem(intentKey)), owner, Date.now(),
      );
      if (own) localStorage.setItem(intentKey, JSON.stringify(own));
      // Общий claim продлеваем, только пока он наш.
      if (readTabLock()?.owner === owner) writeClaim();
    } catch { /* noop */ }
  }, PWA_TAB_LOCK_TTL_MS / 3);
  try {
    await fn();
    return true;
  } finally {
    window.clearInterval(heartbeat);
    try {
      localStorage.removeItem(intentKey);
      if (readTabLock()?.owner === owner) localStorage.removeItem(PWA_TAB_LOCK_KEY);
    } catch { /* noop */ }
  }
}

function postToSw(worker: ServiceWorker, action: string): Promise<PwaSwState | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(null), swMessageTimeoutMs(action));
    channel.port1.onmessage = (event: MessageEvent) => {
      window.clearTimeout(timer);
      resolve((event.data as { state?: PwaSwState | null })?.state ?? null);
    };
    worker.postMessage(
      { type: 'anhub-pwa', action, hints: connectionHints(), buildId: clientIdentity().buildId },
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
  const [policyCheck, setPolicyCheck] = useState<ClientPolicyCheck | null>(null);
  const [forceDismissed, setForceDismissedState] = useState<string | null>(() => {
    try { return sessionStorage.getItem(FORCE_DISMISSED_KEY); } catch { return null; }
  });
  const setForceDismissed = (value: string | null) => {
    setForceDismissedState(value);
    try {
      if (value) sessionStorage.setItem(FORCE_DISMISSED_KEY, value);
      else sessionStorage.removeItem(FORCE_DISMISSED_KEY);
    } catch { /* офлайн-каталог доступен и без storage */ }
  };
  const [forceBlock, setForceBlock] = useState<string | null>(null);
  const [forceError, setForceError] = useState<string | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const lastPolicyCheckRef = useRef(0);
  const lastActionRef = useRef<string | null>(null);
  const forcePrimaryRef = useRef<HTMLButtonElement | null>(null);
  const forceCardRef = useRef<HTMLElement | null>(null);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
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
      // Ожидающий новый роутер важнее контроллера: контроллер может быть
      // старым SW предыдущей оболочки, который на сообщения не отвечает
      // и только блокировал бы проверку и применение кнопкой.
      const worker = registrationRef.current?.waiting
        ?? navigator.serviceWorker.controller
        ?? registrationRef.current?.active;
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

  // Политика версий: проверка при запуске/фокусе/online с троттлингом и
  // мгновенно по структурированному 426 любого API-запроса. Обычный релиз
  // force не создаёт — блокирует только decision.forceUpdate backend.
  useEffect(() => {
    let alive = true;
    const checkPolicy = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastPolicyCheckRef.current < 5 * 60_000) return;
      lastPolicyCheckRef.current = now;
      const result = await fetchClientPolicy();
      if (alive && result) setPolicyCheck(result);
    };
    const onPolicyEvent = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const parsed = normalizePolicyCheck(detail);
      if (parsed) {
        lastPolicyCheckRef.current = Date.now();
        setPolicyCheck(parsed);
        setForceDismissed(null);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkPolicy();
    };
    void checkPolicy(true);
    window.addEventListener(CLIENT_POLICY_EVENT, onPolicyEvent);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.removeEventListener(CLIENT_POLICY_EVENT, onPolicyEvent);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const force = policyCheck?.decision.forceUpdate ? policyCheck : null;
  const forceKey = force
    ? `${force.policy.channel}:${force.policy.revision}:${force.decision.reason}`
    : null;

  // Безопасная точка force: просмотр, грязная форма и админское действие
  // не прерываются — вместо экрана плашка, экран появится сам, когда
  // сигналы очистятся. Раздел версий не блокируем: там policy чинят.
  useEffect(() => {
    if (!force) {
      setForceBlock(null);
      return undefined;
    }
    const update = () => {
      if (window.location.pathname === '/admin/versions') {
        setForceBlock('Раздел версий открыт для восстановления политики.');
        return;
      }
      const block = safePointBlock(collectSafePointSignals());
      setForceBlock(block ? SAFE_POINT_MESSAGES[block] : null);
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [forceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const forceScreen = Boolean(force && !forceBlock && forceDismissed !== forceKey);
  useEffect(() => {
    if (!forceScreen) return undefined;
    const previousFocus = document.activeElement instanceof HTMLElement
      && !forceCardRef.current?.contains(document.activeElement)
      ? document.activeElement
      : null;
    forcePrimaryRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Escape равен явному «Каталог офлайн»: экран уходит в плашку,
        // серверные разделы остаются закрыты политикой.
        event.preventDefault();
        setForceDismissed(forceKey);
        return;
      }
      if (event.key !== 'Tab' || !forceCardRef.current) return;
      const focusable = [...forceCardRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!forceCardRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [forceScreen, forceKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Агрегатные отчёты ошибок обновления: только enum-тип/код, dedup внутри
  // reportUpdateEvent. Текст ошибки SW на сервер не уходит.
  useEffect(() => {
    if (state?.failedBuildId) {
      void reportUpdateEvent('activation_failed', 'boot', state.failedBuildId);
    }
    if (state?.status === 'error' && state.error) {
      const eventType: ClientUpdateEventType = lastActionRef.current === 'repair'
        ? 'repair_failed'
        : lastActionRef.current === 'rollback'
          ? 'rollback'
          : 'staging_failed';
      void reportUpdateEvent(
        eventType,
        updateErrorCode(state.error),
        state.failedBuildId ?? state.available?.buildId ?? clientIdentity().buildId,
      );
    }
  }, [state?.status, state?.error, state?.failedBuildId, state?.available?.buildId]);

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
    lastActionRef.current = 'apply';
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

  const runAction = async (
    action: 'check' | 'repair' | 'rollback',
  ): Promise<PwaSwState | null> => {
    lastActionRef.current = action;
    setBusy(true);
    setDeferred(null);
    let result: PwaSwState | null = null;
    try {
      await withLeaderLock(tabIdRef.current, async () => {
        const worker = registrationRef.current?.waiting
          ?? navigator.serviceWorker.controller
          ?? registrationRef.current?.active;
        if (!worker) return;
        const next = await postToSw(worker, action);
        result = next;
        if (next) setState(next);
        if (action === 'rollback') {
          broadcastApplied();
          window.location.reload();
        }
      });
    } finally {
      setBusy(false);
    }
    return result;
  };

  const previousIdentity = normalizeClientIdentity(state?.previous);
  const canRollback = Boolean(force
    && force.decision.reason === 'banned_build'
    && previousIsCompatible(force.policy, previousIdentity));

  const forceUpdate = async () => {
    if (!force || busy) return;
    const block = safePointBlock(collectSafePointSignals());
    if (block) {
      setForceBlock(SAFE_POINT_MESSAGES[block]);
      return;
    }
    setForceError(null);
    if (canRollback) {
      await runAction('rollback');
      return;
    }
    if (state?.available?.ready || waitingRouter) {
      await apply();
      return;
    }
    // Готовой pending ещё нет: проверяем manifest и staging сейчас, а не
    // ждём периодическую проверку. Битый staging активную не трогает.
    const next = await runAction('check');
    if (next?.available?.ready || waitingRouter) {
      await apply();
      return;
    }
    if (next?.status === 'error') {
      setForceError(next.error ?? 'Не удалось скачать обновление. Текущая версия и офлайн-каталог сохранены.');
      return;
    }
    setForceError(
      'Новая версия пока недоступна для скачивания. Если политика задана ошибочно, '
      + 'администратор может исправить её в разделе версий — затем нажмите «Проверить снова».',
    );
  };

  const retryPolicy = async () => {
    if (busy) return;
    setBusy(true);
    setForceError(null);
    try {
      lastPolicyCheckRef.current = Date.now();
      const result = await fetchClientPolicy(false);
      if (result) {
        setPolicyCheck(result);
        if (!result.decision.forceUpdate) return;
      } else {
        setForceError('Не удалось проверить политику версий. Проверьте соединение и попробуйте ещё раз.');
        return;
      }
    } finally {
      setBusy(false);
    }
    await runAction('check');
  };

  const forceRepair = async () => {
    if (busy) return;
    const block = safePointBlock(collectSafePointSignals());
    if (block) {
      setForceBlock(SAFE_POINT_MESSAGES[block]);
      return;
    }
    setForceError(null);
    const next = await runAction('repair');
    if (next?.status === 'error') {
      setForceError(next.error ?? 'Не удалось починить оболочку. Каталог не затронут.');
      return;
    }
    broadcastApplied();
    window.location.reload();
  };

  const dismiss = () => {
    const buildId = state?.available?.buildId ?? 'router';
    setDismissedBuild(buildId);
    try { sessionStorage.setItem(DISMISSED_KEY, buildId); } catch { /* noop */ }
  };

  if (force) {
    const identity = clientIdentity();
    const required = force.policy.minimumVersion
      ? `нужна версия не ниже ${force.policy.minimumVersion}`
      : force.policy.latestVersion
        ? `актуальная версия ${force.policy.latestVersion}`
        : 'нужна актуальная версия';
    const downloading = state?.status === 'downloading';
    const progressValue = downloadProgress(
      state?.downloadedBytes ?? 0, state?.deltaBytes ?? 0,
    );
    const details = (
      <>
        <p className="pwa-force-reason">
          {policyReasonLabel(force.decision.reason)}
          {force.decision.criticality
            ? ` · причина: ${criticalityLabel(force.decision.criticality)}`
            : ''}
          .
        </p>
        {force.decision.message ? <p>{force.decision.message}</p> : null}
        <dl className="pwa-force-defs">
          <div><dt>Сейчас</dt><dd>{identity.version} · {identity.buildId}</dd></div>
          <div><dt>Требуется</dt><dd>{required}</dd></div>
          <div>
            <dt>Канал</dt>
            <dd>{force.policy.channel === 'beta' ? 'предварительный' : 'основной'}</dd>
          </div>
          {canRollback && previousIdentity ? (
            <div>
              <dt>Предыдущая</dt>
              <dd>{previousIdentity.version} · совместима, можно вернуться</dd>
            </div>
          ) : null}
        </dl>
        {downloading ? (
          <div
            className="pwa-update-progress"
            role="progressbar"
            aria-label="Прогресс скачивания обязательного обновления"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressValue * 100)}
          >
            <span style={{ transform: `scaleX(${progressValue})` }} />
          </div>
        ) : null}
        {forceError ? <p className="error" role="alert">{forceError}</p> : null}
        <p className="muted small">
          Офлайн-каталог и скачанные пакеты не удаляются. Серверные разделы
          заработают после обновления.
        </p>
      </>
    );
    const actions = (
      <div className="pwa-force-actions">
        <button
          ref={forcePrimaryRef}
          type="button"
          className="btn btn-primary"
          disabled={busy || downloading}
          data-testid="pwa-force-update"
          onClick={() => { void forceUpdate(); }}
        >
          {busy || downloading
            ? 'Готовим обновление…'
            : canRollback
              ? 'Вернуть предыдущую версию'
              : 'Обновить сейчас'}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => { void retryPolicy(); }}
        >
          Проверить снова
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => { void forceRepair(); }}
        >
          Починить оболочку
        </button>
        <a
          className="btn btn-ghost"
          href="/"
          onClick={() => setForceDismissed(forceKey)}
        >
          Каталог офлайн
        </a>
      </div>
    );
    if (forceScreen) {
      return (
        <div className="pwa-force-backdrop" data-testid="pwa-force-screen">
          <section
            ref={forceCardRef}
            className="pwa-force-card"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="pwa-force-title"
            aria-describedby="pwa-force-description"
          >
            <p className="pwa-force-kicker">Обязательное обновление</p>
            <h2 id="pwa-force-title">AnHub нужно обновить</h2>
            <div id="pwa-force-description">{details}</div>
            {actions}
          </section>
        </div>
      );
    }
    return (
      <section
        className="pwa-update-prompt pwa-force-banner"
        role="alert"
        aria-live="polite"
        data-testid="pwa-force-banner"
        data-state="force-deferred"
      >
        <div className="pwa-update-text">
          <strong>Нужно обязательное обновление AnHub</strong>
          <span>
            {policyReasonLabel(force.decision.reason)}. Сейчас {identity.version}, {required}.
            {forceBlock ? ` ${forceBlock}` : ''}
            {forceDismissed === forceKey
              ? ' Офлайн-каталог доступен, серверные разделы — после обновления.'
              : ''}
          </span>
          {forceError ? <span className="error">{forceError}</span> : null}
        </div>
        <div className="pwa-update-actions">
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={busy || downloading}
            data-testid="pwa-force-update"
            onClick={() => {
              setForceDismissed(null);
              void forceUpdate();
            }}
          >
            {canRollback ? 'Вернуть предыдущую' : 'Обновить'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            disabled={busy}
            onClick={() => { void retryPolicy(); }}
          >
            Проверить снова
          </button>
        </div>
      </section>
    );
  }

  const available = state?.available;
  const ready = Boolean(available?.ready) || waitingRouter;
  const readyBuild = available?.buildId ?? 'router';
  const showReady = ready && dismissedBuild !== readyBuild && !appliedElsewhere;
  const showDownloading = state?.status === 'downloading';
  const errorKey = state?.status === 'error' && state.error
    ? `${state.failedBuildId ?? state.available?.buildId ?? 'error'}:${state.error}`
    : null;
  const showError = Boolean(errorKey && dismissedError !== errorKey);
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
            <span style={{ transform: `scaleX(${progress})` }} />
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
              onClick={() => { setDismissedError(null); void runAction('check'); }}>
              Повторить
            </button>
            <button type="button" className="btn btn-ghost btn-small" disabled={busy}
              onClick={() => {
                setDismissedError(errorKey);
                document.getElementById('content')?.focus({ preventScroll: true });
              }}>
              Позже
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
