import { render } from 'preact';
import '@fontsource-variable/inter';
import '@fontsource/unbounded/600.css';
import { App } from './app/App';
import { SW_UPDATE_TIMER_MS, shouldCheckSwUpdate } from './app/sw-update';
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
    navigator.serviceWorker.register('/sw.js').then((registration) => {
      // Долгоживущая вкладка не залипает на старой оболочке: проверка
      // обновления при возврате в фокус/сеть и раз в час, с порогом
      // частоты из sw-update.ts. Новая оболочка активируется сама
      // (skipWaiting в sw.js), reload — обработчик controllerchange выше.
      let lastCheckedAt = Date.now();
      const check = () => {
        const now = Date.now();
        if (!shouldCheckSwUpdate(
          lastCheckedAt, now, document.visibilityState === 'visible', navigator.onLine,
        )) return;
        lastCheckedAt = now;
        registration.update().catch(() => { /* офлайн: проверим позже */ });
      };
      document.addEventListener('visibilitychange', check);
      window.addEventListener('focus', check);
      window.addEventListener('online', check);
      window.setInterval(check, SW_UPDATE_TIMER_MS);
    }).catch(() => { /* приложение работает и без SW */ });
  });
}
