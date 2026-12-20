import { render } from 'preact';
import '@fontsource-variable/inter';
import '@fontsource/unbounded/600.css';
import { App } from './app/App';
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

// Service worker только в production: оболочка PWA + офлайн-каталог
// (стратегии и запреты — public/sw.js и src/app/sw-rules.ts).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // Была ли страница уже под контролем SW до регистрации. Первая установка
  // (controller === null) перезагрузки не требует: страница и так свежая.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Новый SW активировался (skipWaiting + clients.claim в sw.js) и снёс
    // кэш старой оболочки: открытая страница со старым бандлом может
    // запросить уже удалённый хешированный чанк. Один мягкий reload
    // приводит страницу к новой оболочке. Защита от цикла: флаг на время
    // жизни страницы + метка в sessionStorage (не чаще раза в 30 секунд).
    if (!hadController || reloading) return;
    try {
      const last = Number(sessionStorage.getItem('anhub.swReloadAt') ?? 0);
      if (Date.now() - last < 30_000) return;
      sessionStorage.setItem('anhub.swReloadAt', String(Date.now()));
    } catch { /* sessionStorage недоступен — хватит флага reloading */ }
    reloading = true;
    window.location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* приложение работает и без SW */ });
  });
}
