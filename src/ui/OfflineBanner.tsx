// Индикатор офлайна (этап 4): честно говорит, что каталог на экране —
// сохранённый service worker-ом, а не свежий с gateway. Видео офлайн не
// работает, об этом тоже прямо в тексте.
//
// Интеграция (координатор): в src/app/App.tsx сразу после <Header ... />:
//   import { OfflineBanner } from '../ui/OfflineBanner';
//   <OfflineBanner />
// Стили инлайн на CSS-переменных темы из styles.css: отдельный css не нужен,
// баннер самодостаточен и не трогает чужие файлы.
import { useEffect, useState } from 'preact/hooks';

/**
 * Онлайн ли браузер по событиям online/offline и navigator.onLine.
 * Оговорка: onLine=true означает лишь «есть сетевой интерфейс», gateway при
 * этом может быть недоступен — поэтому баннер не обещает обратного и просто
 * молчит, пока браузер не скажет, что сети нет.
 */
export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(
    () => typeof navigator === 'undefined' || navigator.onLine,
  );
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  return online;
}

function offlineText(pathname: string): string {
  if (pathname === '/' || pathname.startsWith('/anime/')) {
    return 'Нет сети: каталог показан из сохранённой копии и обновится сам, '
      + 'когда сеть вернётся. Видео офлайн недоступно.';
  }
  if (pathname.startsWith('/admin/')) {
    return 'Нет сети: админка требует сервер, данные на экране могут быть '
      + 'устаревшими, а действия не выполнятся до возвращения сети.';
  }
  if (pathname === '/schedule') {
    return 'Нет сети: расписание может быть устаревшим. Каталог из сохранённой '
      + 'копии доступен, видео офлайн недоступно.';
  }
  return 'Нет сети: этот раздел требует сервер и может быть недоступен или '
    + 'устаревшим. Сохранённый каталог доступен с главной, видео офлайн недоступно.';
}

export function OfflineBanner() {
  const online = useOnlineStatus();
  const [pathname, setPathname] = useState(() => window.location.pathname);
  useEffect(() => {
    const sync = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  if (online) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      style={{
        background: 'var(--surface-muted, #F1F1EC)',
        color: 'var(--text, #17171C)',
        borderBottom: '1px solid var(--border, #E3E3DC)',
        padding: '10px max(16px, env(safe-area-inset-right, 0px)) 10px max(16px, env(safe-area-inset-left, 0px))',
        textAlign: 'center',
        fontSize: '14px',
        fontWeight: 600,
      }}
    >
      {offlineText(pathname)}
    </div>
  );
}
