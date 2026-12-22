// Настройки приложения PWA (ADR 0024, этап 4): текущая/доступная версия,
// build и канал, размер дельты, состояние обновления, Проверить/Обновить/
// Починить приложение, storage estimate/quota/persistent, офлайн-пакеты и
// время каталога, сброс оболочки отдельно от каталога и сессии.
//
// Ленивый чанк профиля. Действия выполняет стабильный SW-роутер
// (public/sw.js), безопасная точка и лидерство вкладки — менеджер версий
// src/app/pwa-update.tsx, он подгружается динамически по действию.
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  formatBytes, swMessageTimeoutMs, validateReleaseManifest,
  type ReleaseManifest,
} from '../app/pwa-core';
import {
  catalogTimeLabel, channelLabel, classifyCache, summarizePackages,
  summarizeStorage, summarizeUpdateStatus, type StorageSummary,
} from '../app/pwa-settings-core';
import { clientIdentity, clientMirror } from '../app/client-identity';
import { isBetaChannel } from '../app/pwa-install';
import { catalogSnapshotStore } from '../app/catalog-cache';

interface SwState {
  status: 'idle' | 'checking' | 'downloading' | 'ready' | 'error';
  channel: 'stable' | 'beta' | null;
  current: { version: string | null; buildId: string } | null;
  previousBuildId: string | null;
  available: {
    version: string; buildId: string; deltaBytes: number;
    optionalDeltaBytes: number; ready: boolean;
  } | null;
  deltaBytes: number;
  downloadedBytes: number;
  optionalStatus: string;
  optionalReady?: Partial<Record<'player' | 'scene3d' | 'deferred', boolean>>;
  error: string | null;
  failedBuildId: string | null;
  lastCheckedAt: number;
}

interface CatalogInfo {
  storedAt: string | null;
  builtAt: string | null;
  version: number | null;
  total: number | null;
}

async function postToSw(action: string): Promise<SwState | null> {
  // Ожидающий новый роутер важнее контроллера: контроллер может быть
  // старым SW предыдущей оболочки без ответов на сообщения, настройки
  // на нём не должны висеть.
  const registration = await navigator.serviceWorker
    ?.getRegistration().catch(() => undefined);
  const worker = registration?.waiting
    ?? navigator.serviceWorker?.controller
    ?? registration?.active;
  if (!worker) return null;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(
      () => resolve(null), swMessageTimeoutMs(action),
    );
    channel.port1.onmessage = (event: MessageEvent) => {
      window.clearTimeout(timer);
      resolve((event.data as { state?: SwState | null })?.state ?? null);
    };
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    worker.postMessage(
      {
        type: 'anhub-pwa',
        action,
        hints: {
          saveData: Boolean(connection?.saveData),
          effectiveType: connection?.effectiveType,
        },
      },
      [channel.port2],
    );
  });
}

/**
 * Только число записей кэшей каталога/постеров. Тела ответов не читаем:
 * размер устройства честно показывает storage.estimate, а чтение всех
 * blob постеров ради подсказки тормозило профиль.
 */
async function countCacheEntries(): Promise<{ catalog: number; posters: number } | null> {
  if (!('caches' in window)) return null;
  const result = { catalog: 0, posters: 0 };
  try {
    for (const name of await caches.keys()) {
      const kind = classifyCache(name);
      if (kind !== 'catalog' && kind !== 'posters') continue;
      const cache = await caches.open(name);
      result[kind] += (await cache.keys()).length;
    }
    return result;
  } catch {
    return null;
  }
}

export function AppSettings() {
  const identity = clientIdentity();
  const beta = isBetaChannel(window.location.hostname, identity.channel);
  const [swState, setSwState] = useState<SwState | null>(null);
  const [manifest, setManifest] = useState<ReleaseManifest | null>(null);
  const [storage, setStorage] = useState<StorageSummary | null>(null);
  const [cacheCounts, setCacheCounts] = useState<{ catalog: number; posters: number } | null>(null);
  const [swAvailability, setSwAvailability] = useState<'checking' | 'available' | 'unavailable'>(
    () => ('serviceWorker' in navigator ? 'checking' : 'unavailable'),
  );
  const [catalog, setCatalog] = useState<CatalogInfo | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const tabIdRef = useRef(`tab-${Math.random().toString(36).slice(2)}-${Date.now()}`);

  const refreshStorage = useCallback(async () => {
    try {
      const estimate = await navigator.storage?.estimate?.();
      const persistent = await navigator.storage?.persisted?.().catch(() => null);
      setStorage(summarizeStorage({
        usage: estimate?.usage ?? null,
        quota: estimate?.quota ?? null,
        persistent: persistent ?? null,
      }));
    } catch {
      setStorage(summarizeStorage({}));
    }
    setCacheCounts(await countCacheEntries());
  }, []);

  useEffect(() => {
    let alive = true;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; state?: SwState };
      if (data?.type === 'anhub-pwa-state' && data.state && alive) setSwState(data.state);
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);
    void postToSw('get-state').then((state) => {
      if (!alive) return;
      if (state) {
        setSwState(state);
        setSwAvailability('available');
      } else {
        setSwAvailability('unavailable');
      }
    });
    fetch('/release-manifest.json', { cache: 'no-store' })
      .then(async (res) => (res.ok ? validateReleaseManifest(await res.json()) : null))
      .then((next) => { if (alive) setManifest(next); })
      .catch(() => { /* офлайн: пакеты покажем по состоянию SW */ });
    void (catalogSnapshotStore().readMeta?.() ?? Promise.resolve(null))
      .then((meta) => {
        if (!alive) return;
        setCatalog(meta ?? { storedAt: null, builtAt: null, version: null, total: null });
      });
    void refreshStorage();
    return () => {
      alive = false;
      navigator.serviceWorker?.removeEventListener('message', onSwMessage);
    };
  }, [refreshStorage]);

  /** Действие SW под лидерством вкладки и в безопасной точке для reload. */
  const runAction = async (
    action: 'check' | 'apply' | 'repair' | 'reset-shell',
    options: { reload?: boolean } = {},
  ): Promise<SwState | null> => {
    setBusy(action);
    setError(null);
    setNotice(null);
    try {
      const manager = await import('../app/pwa-update');
      if (options.reload) {
        const { safePointBlock, SAFE_POINT_MESSAGES } = await import('../app/pwa-core');
        const block = safePointBlock(manager.collectSafePointSignals());
        if (block) {
          setNotice(SAFE_POINT_MESSAGES[block]);
          return null;
        }
      }
      const holder: { result: SwState | null } = { result: null };
      const led = await manager.withLeaderLock(tabIdRef.current, async () => {
        holder.result = await postToSw(action);
        if (holder.result) setSwState(holder.result);
      });
      const result = holder.result;
      if (!led) {
        setNotice('Действие уже выполняет другая вкладка AnHub.');
        return null;
      }
      if (!result) {
        setSwAvailability('unavailable');
        setError('Service worker недоступен в этом браузере: приложение работает без офлайн-оболочки.');
        return null;
      }
      if (result.status === 'error' && result.error) {
        setError(result.error);
        return result;
      }
      if (options.reload) window.location.reload();
      return result;
    } finally {
      setBusy(null);
    }
  };

  const check = async () => {
    const result = await runAction('check');
    if (result && result.status !== 'error') {
      setNotice(result.available
        ? `Доступна версия ${result.available.version}, дельта ${formatBytes(result.available.deltaBytes)}.`
        : 'Установлена актуальная версия.');
      void refreshStorage();
    }
  };

  const update = async () => {
    if (swState?.available?.ready) {
      await runAction('apply', { reload: true });
      return;
    }
    const checked = await runAction('check');
    if (checked?.available?.ready) await runAction('apply', { reload: true });
    else if (checked && checked.status !== 'error') {
      setNotice('Новой версии пока нет: установлена актуальная.');
    }
  };

  const repair = async () => {
    if (!navigator.onLine) {
      setError('Для ремонта нужна сеть: пакеты перекачиваются с сервера. Каталог и вход не затрагиваются.');
      return;
    }
    await runAction('repair', { reload: true });
  };

  const resetShell = async () => {
    if (!navigator.onLine) {
      setError('Сброс оболочки доступен только онлайн: оболочка скачается заново. Каталог и вход сохранятся.');
      return;
    }
    setConfirmReset(false);
    await runAction('reset-shell', { reload: true });
  };

  const requestPersistent = async () => {
    try {
      const granted = await navigator.storage?.persist?.();
      setNotice(granted
        ? 'Браузер разрешил постоянное хранилище: офлайн-данные не вытеснят при нехватке места.'
        : 'Браузер не разрешил постоянное хранилище. Каталог и пакеты могут быть вытеснены при нехватке места.');
    } catch {
      setNotice('Постоянное хранилище в этом браузере недоступно.');
    }
    void refreshStorage();
  };

  const updateStatus = summarizeUpdateStatus(swState);
  const packages = summarizePackages({
    manifest,
    hasActiveGeneration: Boolean(swState?.current),
    optionalReady: swState?.optionalReady,
    optionalStatus: swState?.optionalStatus,
    hasServiceWorker: swAvailability !== 'unavailable',
  });
  const packagesBytes = packages
    .filter((pkg) => pkg.offline)
    .reduce((sum, pkg) => sum + pkg.sizeBytes, 0);
  const mirror = clientMirror();
  const swUnavailable = swAvailability === 'unavailable';

  return (
    <section className="card card-wide pwa-settings" aria-labelledby="pwa-settings-title"
      data-testid="pwa-settings">
      <h2 id="pwa-settings-title" className="card-title">
        Приложение
        {beta ? <span className="pwa-beta-badge">beta</span> : null}
      </h2>
      <p className="muted small">
        Версия, обновления, офлайн-пакеты и хранилище на этом устройстве.
        {beta ? ' Вы на beta-канале: обновления приходят раньше основного.' : ''}
      </p>
      {swUnavailable ? (
        <p className="alert" role="status" data-testid="pwa-settings-no-sw">
          Service worker недоступен в этом браузере: офлайн-оболочка и
          обновления через приложение не работают, состояние пакетов
          неизвестно. Каталог онлайн и вход от этого не страдают.
        </p>
      ) : null}

      <h3 className="pwa-settings-subtitle">Версия и обновление</h3>
      <dl className="pwa-settings-defs">
        <div>
          <dt>Текущая версия</dt>
          <dd>{swState?.current?.version ?? identity.version}</dd>
        </div>
        <div>
          <dt>Сборка</dt>
          <dd className="pwa-settings-build">{swState?.current?.buildId ?? identity.buildId}</dd>
        </div>
        <div>
          <dt>Канал</dt>
          <dd>{channelLabel(swState?.channel ?? identity.channel, beta)}</dd>
        </div>
        <div>
          <dt>Зеркало</dt>
          <dd>{mirror === 'beta' ? 'beta preview'
            : mirror === 'pages' ? '0n26.pages.dev'
              : mirror === 'github' ? '0n26.github.io' : window.location.hostname}</dd>
        </div>
        <div>
          <dt>Доступная версия</dt>
          <dd>{swState?.available
            ? `${swState.available.version} · дельта ${formatBytes(swState.available.deltaBytes)}`
              + (swState.available.optionalDeltaBytes > 0
                ? ` · плеер и 3D ещё ${formatBytes(swState.available.optionalDeltaBytes)} фоном`
                : '')
            : swUnavailable ? 'нет данных без service worker'
              : manifest && manifest.buildId !== (swState?.current?.buildId ?? identity.buildId)
              ? manifest.version
              : 'нет новее текущей'}</dd>
        </div>
        <div>
          <dt>Состояние обновления</dt>
          <dd data-testid="pwa-settings-update-state">{updateStatus.label}
            {swState?.lastCheckedAt
              ? ` · проверка ${new Intl.DateTimeFormat('ru-RU', {
                day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
              }).format(new Date(swState.lastCheckedAt))}`
              : ''}</dd>
        </div>
      </dl>

      <div className="pwa-settings-actions">
        <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || swUnavailable}
          onClick={() => { void check(); }}>
          {busy === 'check' ? 'Проверяем…' : 'Проверить обновления'}
        </button>
        <button type="button" className="btn btn-primary" disabled={Boolean(busy) || swUnavailable}
          onClick={() => { void update(); }}>
          {busy === 'apply' ? 'Обновляем…' : 'Обновить'}
        </button>
        <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || swUnavailable}
          onClick={() => { void repair(); }}>
          {busy === 'repair' ? 'Чиним…' : 'Починить приложение'}
        </button>
      </div>
      <p className="muted small">
        «Починить приложение» перекачивает и проверяет пакеты оболочки.
        Каталог, постеры и вход при этом не затрагиваются.
      </p>
      {notice ? <p className="pwa-settings-notice" role="status">{notice}</p> : null}
      {error ? <p className="error" role="alert">{error}</p> : null}

      <h3 className="pwa-settings-subtitle">Офлайн</h3>
      <ul className="pwa-settings-packages">
        {packages.map((pkg) => (
          <li key={pkg.package}>
            <span>
              <strong>{pkg.label}</strong>
              <span className="muted small">
                {' '}{pkg.required ? 'обязательный' : 'необязательный'}
                {pkg.sizeBytes > 0 ? ` · ${formatBytes(pkg.sizeBytes)}` : ''}
              </span>
            </span>
            <span className={`pwa-package-state is-${pkg.state}`}>
              {pkg.state === 'ready' ? 'доступен офлайн'
                : pkg.state === 'downloading' ? 'догружается'
                  : pkg.state === 'missing' ? 'ещё не скачан'
                    : 'нет данных'}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small" data-testid="pwa-settings-catalog">
        {catalogTimeLabel(catalog, Date.now())}
      </p>

      <h3 className="pwa-settings-subtitle">Хранилище</h3>
      <dl className="pwa-settings-defs">
        <div>
          <dt>Занято AnHub</dt>
          <dd>{storage?.usageLabel ?? 'считаем…'}</dd>
        </div>
        <div>
          <dt>Квота браузера</dt>
          <dd>{storage?.quotaLabel ?? 'считаем…'}
            {storage?.usageRatio !== null && storage?.usageRatio !== undefined
              ? ` · занято ${Math.round(storage.usageRatio * 100)}%`
              : ''}</dd>
        </div>
        <div>
          <dt>Постоянное хранилище</dt>
          <dd>{storage?.persistent === true ? 'разрешено'
            : storage?.persistent === false ? 'не разрешено' : 'нет данных'}</dd>
        </div>
        <div>
          <dt>Пакеты офлайн</dt>
          <dd>{packagesBytes > 0 ? formatBytes(packagesBytes) : 'нет данных'}</dd>
        </div>
        <div>
          <dt>Страниц каталога в кэше</dt>
          <dd>{cacheCounts ? cacheCounts.catalog.toLocaleString('ru-RU') : 'нет данных'}</dd>
        </div>
        <div>
          <dt>Постеров в кэше</dt>
          <dd>{cacheCounts ? cacheCounts.posters.toLocaleString('ru-RU') : 'нет данных'}</dd>
        </div>
      </dl>
      {storage?.usageRatio !== null && storage?.usageRatio !== undefined ? (
        <div className="pwa-update-progress" role="progressbar"
          aria-label="Доля занятой квоты хранилища"
          aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(storage.usageRatio * 100)}>
          <span style={{ transform: `scaleX(${storage.usageRatio})` }} />
        </div>
      ) : null}
      {storage?.persistent === false ? (
        <div className="pwa-settings-actions">
          <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || swUnavailable}
            onClick={() => { void requestPersistent(); }}>
            Запросить постоянное хранилище
          </button>
        </div>
      ) : null}

      <h3 className="pwa-settings-subtitle">Сброс</h3>
      <p className="muted small">
        Скачивает и проверяет текущую оболочку заново и только после
        этого удаляет остальные версии: при сбое сети рабочая оболочка
        останется. Офлайн-каталог, постеры, настройки и вход сохраняются.
        Нужна сеть.
      </p>
      {confirmReset ? (
        <div className="pwa-settings-actions" role="group" aria-label="Подтверждение сброса оболочки">
          <button type="button" className="btn btn-primary" disabled={Boolean(busy) || swUnavailable}
            onClick={() => { void resetShell(); }}>
            {busy === 'reset-shell' ? 'Сбрасываем…' : 'Да, сбросить оболочку'}
          </button>
          <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || swUnavailable}
            onClick={() => setConfirmReset(false)}>
            Отмена
          </button>
        </div>
      ) : (
        <div className="pwa-settings-actions">
          <button type="button" className="btn btn-ghost" disabled={Boolean(busy) || swUnavailable}
            onClick={() => setConfirmReset(true)}>
            Сбросить оболочку
          </button>
        </div>
      )}
    </section>
  );
}
