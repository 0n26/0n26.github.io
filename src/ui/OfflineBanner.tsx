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

export function OfflineBanner() {
  const online = useOnlineStatus();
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
      Нет сети, показываем сохранённый каталог — он обновится сам, когда сеть вернётся. Видео офлайн недоступно.
    </div>
  );
}
