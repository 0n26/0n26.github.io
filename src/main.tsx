import { render } from 'preact';
import './fonts.css';
import { App } from './app/App';
import { clientIdentity } from './app/client-identity';
import './styles.css';

// beforeinstallprompt стреляет один раз за загрузку страницы, а кнопка
// установки (src/ui/InstallPrompt.tsx) может смонтироваться позже, например
// только в профиле. Перехватываем событие рано и прячем для компонента;
// он заберёт его при монтировании или по событию anhub:installprompt.
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  (window as unknown as { __anhubDeferredInstall?: Event }).__anhubDeferredInstall = event;
  window.dispatchEvent(new Event('anhub:installprompt'));
});
window.addEventListener('appinstalled', () => {
  delete (window as unknown as { __anhubDeferredInstall?: Event }).__anhubDeferredInstall;
});

render(<App />, document.getElementById('app')!);

// Service worker — стабильный роутер поколений (ADR 0024): регистрация,
// проверки обновления и prompt живут в ленивом менеджере
// src/app/pwa-update.tsx, главный чанк их не несёт. Здесь только раннее
// подтверждение запуска активной генерации: если новая версия не дойдёт
// до этого места несколько запусков подряд, роутер сам откатится на
// предыдущую. Reload при смене контроллера нет: обновление применяется
// по кнопке в безопасной точке или при следующем запуске.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.controller?.postMessage({ type: 'anhub-pwa', action: 'boot-ok', buildId: clientIdentity().buildId });
}
