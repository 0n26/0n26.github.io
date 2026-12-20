// Установка PWA (этап 4): кнопка «Установить AnHub» на beforeinstallprompt.
//
// Интеграция (координатор), рекомендация — профиль, а не шапка: установка
// нужна один раз и не должна спорить за место с навигацией на каждом экране.
// В src/pages/Profile.tsx после <h1 className="page-title">Профиль</h1>
// в авторизованной ветке:
//   import { InstallPrompt } from '../ui/InstallPrompt';
//   <InstallPrompt />
// Если захочется баннером в шапке — тот же компонент без пропсов в App.tsx
// после <Header ... /> рядом с <OfflineBanner />; отклонение запоминается
// в localStorage и повторно не надоедает. В профиле можно передать force,
// чтобы предложение оставалось доступно и после отклонения баннера:
//   <InstallPrompt force />
//
// Стили — существующие классы .btn/.btn-primary/.btn-ghost из styles.css и
// инлайн-контейнер на переменных темы; отдельный css не нужен.
import { useEffect, useState } from 'preact/hooks';

/** Ключ отклонения предложения установки (localStorage). */
export const INSTALL_DISMISSED_KEY = 'anhub.installDismissed';

/** beforeinstallprompt нет в типах DOM lib — описываем используемую часть. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(display-mode: standalone)').matches
    // iOS Safari не поддерживает display-mode в matchMedia для PWA.
    || (navigator as { standalone?: boolean }).standalone === true;
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua)
    // iPadOS 13+ маскируется под macOS, выдаёт его только touch.
    || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  // Chrome/Firefox на iOS не умеют «На экран Домой» из своего меню так же,
  // подсказка про Safari им только запутает.
  return ios && !/crios|fxios|edgios/i.test(ua);
}

function wasDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined'
      && localStorage.getItem(INSTALL_DISMISSED_KEY) !== null;
  } catch {
    return false;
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

export function InstallPrompt({ force = false }: { force?: boolean } = {}) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(stashedPrompt);
  const [installed, setInstalled] = useState<boolean>(isStandalone);
  const [dismissed, setDismissed] = useState<boolean>(() => !force && wasDismissed());
  const [iosHint] = useState<boolean>(isIosSafari);

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      // Не даём браузеру показать свой мини-баннер: кнопку показываем сами.
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      clearStashedPrompt();
    };
    // main.tsx перехватил событие раньше нас и припрятал: забираем из тайника.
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

  if (installed || dismissed) return null;
  // Ни Chromium-подсказки, ни iOS: устанавливать нечем, молчим.
  if (!deferred && !iosHint) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
    } catch { /* без localStorage просто прячем до перезагрузки */ }
    setDismissed(true);
  };

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const choice = await deferred.userChoice;
    setDeferred(null);
    clearStashedPrompt();
    if (choice.outcome === 'accepted') setInstalled(true);
    else dismiss();
  };

  return (
    <div
      data-testid="install-prompt"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        flexWrap: 'wrap',
        background: 'var(--surface, #FFFFFF)',
        color: 'var(--text, #17171C)',
        border: '1px solid var(--border, #E3E3DC)',
        borderRadius: '16px',
        padding: '16px',
        margin: '16px 0',
      }}
    >
      <span style={{ flex: '1 1 220px' }}>
        <strong>AnHub как приложение</strong>
        <br />
        <span style={{ color: 'var(--text-muted, #55555F)', fontSize: '14px' }}>
          {deferred
            ? 'Каталог будет открываться с домашнего экрана и работать офлайн.'
            : 'На iPhone: «Поделиться» → «На экран „Домой"». Каталог будет работать офлайн.'}
        </span>
      </span>
      {deferred ? (
        <button type="button" className="btn btn-primary" onClick={install}>
          Установить AnHub
        </button>
      ) : null}
      <button
        type="button"
        className="btn btn-ghost"
        aria-label="Скрыть предложение установки"
        onClick={dismiss}
      >
        Не сейчас
      </button>
    </div>
  );
}
