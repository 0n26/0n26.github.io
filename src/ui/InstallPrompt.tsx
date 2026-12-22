// Онбординг установки PWA (ADR 0024, этап 4): превью иконки/названия,
// Android/desktop — системный prompt, iOS Safari — пошагово, Telegram и
// in-app браузеры — переход в системный браузер, beta-канал явно.
// Отказ откладывает повтор на 30 дней; установленная PWA не предлагает
// повторно; force (профиль) показывает всегда, кроме установленной.
//
// Ленивый чанк: из App грузится динамическим импортом, главный чанк в
// бюджете 150 KiB онбординг не несёт. Чистая логика — src/app/pwa-install.ts.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  INSTALL_DISMISSED_KEY,
  detectInstallEnvironment,
  installEnvironmentLabel,
  installSteps,
  isBetaChannel,
  parseInstallDismissed,
  shouldOfferInstall,
  systemBrowserHref,
  type InstallEnvironment,
} from '../app/pwa-install';
import { clientIdentity } from '../app/client-identity';

export { INSTALL_DISMISSED_KEY };

/** beforeinstallprompt нет в типах DOM lib — описываем используемую часть. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return ['standalone', 'minimal-ui', 'fullscreen', 'window-controls-overlay']
    .some((mode) => window.matchMedia(`(display-mode: ${mode})`).matches)
    // iOS Safari не поддерживает display-mode в matchMedia для PWA.
    || (navigator as { standalone?: boolean }).standalone === true;
}

function readDismissed(): number | null {
  try {
    return parseInstallDismissed(localStorage.getItem(INSTALL_DISMISSED_KEY), Date.now());
  } catch {
    return null;
  }
}

/** Событие, припрятанное main.tsx до монтирования компонента. */
function stashedPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  const stash = (window as unknown as { __anhubDeferredInstall?: Event }).__anhubDeferredInstall;
  return (stash as BeforeInstallPromptEvent | undefined) ?? null;
}

function clearStashedPrompt(): void {
  if (typeof window === 'undefined') return;
  delete (window as unknown as { __anhubDeferredInstall?: Event }).__anhubDeferredInstall;
}

function currentEnvironment(hasPrompt: boolean): InstallEnvironment {
  const w = window as unknown as {
    TelegramWebviewProxy?: unknown;
    TelegramWebApp?: unknown;
  };
  return detectInstallEnvironment({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: isStandalone(),
    hasPrompt,
    telegramWebView: Boolean(w.TelegramWebviewProxy || w.TelegramWebApp),
  });
}

export function InstallPrompt({ force = false }: { force?: boolean } = {}) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(stashedPrompt);
  const [installed, setInstalled] = useState<boolean>(isStandalone);
  const [dismissedAt, setDismissedAt] = useState<number | null>(readDismissed);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const returnFocus = () => {
    // Баннер исчезает под фокусом: возвращаем клавиатуру к содержимому,
    // а не в body, откуда Tab начинается сначала страницы.
    document.getElementById('content')?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      clearStashedPrompt();
    };
    const onStashed = () => setDeferred(stashedPrompt());
    onStashed();
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('anhub:installprompt', onStashed);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('anhub:installprompt', onStashed);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const environment: InstallEnvironment = installed
    ? 'installed'
    : currentEnvironment(Boolean(deferred));
  const beta = isBetaChannel(window.location.hostname, clientIdentity().channel);

  if (environment === 'installed') {
    // В профиле честно подтверждаем установку, баннером молчим.
    if (!force) return null;
    return (
      <section className="pwa-install" data-testid="install-prompt" data-env="installed"
        aria-label="Приложение AnHub">
        <div className="pwa-install-head">
          <img className="pwa-install-icon" src="/icon-192.png" alt="" width={40} height={40} />
          <div className="pwa-install-title">
            <strong>AnHub установлен</strong>
            <span>Приложение открыто с домашнего экрана, каталог доступен офлайн.
              {beta ? ' Это beta-канал (предварительная версия).' : ''}</span>
          </div>
        </div>
      </section>
    );
  }

  if (!shouldOfferInstall({
    environment, dismissedAt, now: Date.now(), force,
  })) return null;

  const dismiss = () => {
    const now = Date.now();
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, String(now));
    } catch { /* без localStorage просто прячем до перезагрузки */ }
    setDismissedAt(now);
    setExpanded(false);
    returnFocus();
  };

  const install = async () => {
    if (!deferred) return;
    setInstallError(null);
    try {
      await deferred.prompt();
      const choice = await deferred.userChoice;
      setDeferred(null);
      clearStashedPrompt();
      if (choice.outcome === 'accepted') { setInstalled(true); returnFocus(); }
      else dismiss();
    } catch {
      setInstallError('Браузер не показал окно установки. Попробуйте из меню браузера: «Установить приложение».');
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setCopied(false);
      setInstallError('Не удалось скопировать ссылку — скопируйте адрес из адресной строки.');
    }
  };

  const externalHref = systemBrowserHref(
    environment, window.location.href, navigator.userAgent,
  );
  const steps = installSteps(environment);

  return (
    <section
      ref={sectionRef}
      className="pwa-install pwa-install-compact"
      data-testid="install-prompt"
      data-env={environment}
      aria-label="Установка AnHub как приложения"
    >
      <div className="pwa-install-head">
        <img className="pwa-install-icon" src="/icon-192.png" alt="" width={40} height={40} />
        <div className="pwa-install-title">
          <strong>
            AnHub как приложение
            {beta ? <span className="pwa-beta-badge">beta</span> : null}
          </strong>
          <span>
            {installEnvironmentLabel(environment)}. Каталог будет открываться
            с домашнего экрана и работать офлайн.
            {beta ? ' Вы на beta-канале: установится предварительная версия.' : ''}
          </span>
        </div>
      </div>

      {expanded && steps.length > 0 ? (
        <ol className="pwa-install-steps" id="pwa-install-steps">
          {steps.map((step, index) => (
            <li key={step.title}>
              <span className="pwa-install-step-num" aria-hidden="true">{index + 1}</span>
              <span>
                <strong>{step.title}</strong>
                <span className="pwa-install-step-text">{step.text}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {installError ? <p className="error" role="alert">{installError}</p> : null}

      <div className="pwa-install-actions">
        {environment === 'prompt' && deferred ? (
          <button type="button" className="btn btn-primary" onClick={() => { void install(); }}>
            Установить AnHub
          </button>
        ) : null}
        {externalHref ? (
          <a className="btn btn-primary" href={externalHref}>
            Открыть в системном браузере
          </a>
        ) : null}
        {(environment === 'telegram' || environment === 'in-app'
          || environment === 'ios-browser') ? (
          <button type="button" className="btn btn-ghost" onClick={() => { void copyLink(); }}>
            {copied ? 'Ссылка скопирована' : 'Скопировать ссылку'}
          </button>
        ) : null}
        {steps.length > 0 ? (
          <button type="button" className="btn btn-ghost" aria-expanded={expanded}
            aria-controls="pwa-install-steps"
            onClick={() => setExpanded((value) => !value)}>
            {expanded ? 'Скрыть шаги' : 'Как установить'}
          </button>
        ) : null}
        {!force ? (
          <button
            type="button"
            className="btn btn-ghost"
            aria-label="Скрыть предложение установки на 30 дней"
            onClick={dismiss}
          >
            Не сейчас
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** Обёртка без пропсов для ленивой оболочки App. */
export function InstallPromptShell() {
  return <InstallPrompt />;
}
