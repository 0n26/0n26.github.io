// Telegram Login Widget: официальный скрипт telegram.org, callback
// получает подписанный payload и сразу уходит на проверку backend.
// Домен сайта должен быть указан боту через BotFather /setdomain,
// иначе Telegram виджет не покажет.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { TelegramWidgetUser } from '../app/telegram';

let widgetSeq = 0;

export function TelegramLoginWidget({ botUsername, disabled, onAuth }: {
  botUsername: string;
  disabled?: boolean;
  onAuth: (user: TelegramWidgetUser) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const authRef = useRef(onAuth);
  authRef.current = onAuth;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || disabled) return;
    setFailed(false);
    host.replaceChildren();
    widgetSeq += 1;
    const callbackName = `__anhubTelegramAuth${widgetSeq}`;
    const w = window as unknown as Record<string, unknown>;
    w[callbackName] = (user: TelegramWidgetUser) => authRef.current(user);
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://telegram.org/js/telegram-widget.js?22';
    script.dataset.telegramLogin = botUsername.replace(/^@/, '');
    script.dataset.size = 'large';
    script.dataset.radius = '12';
    script.dataset.onauth = `${callbackName}(user)`;
    script.onerror = () => setFailed(true);
    host.appendChild(script);
    return () => {
      delete w[callbackName];
      host.replaceChildren();
    };
  }, [botUsername, disabled, attempt]);

  if (failed) {
    return (
      <div className="telegram-widget-fallback">
        <p className="muted small" role="alert">
          Виджет Telegram не загрузился. Проверьте соединение и попробуйте ещё раз.
        </p>
        <button type="button" className="btn btn-ghost" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>
          Повторить
        </button>
      </div>
    );
  }
  return (
    <div
      ref={hostRef}
      className="telegram-widget"
      data-testid="telegram-widget"
      aria-label="Вход через Telegram"
      aria-busy={disabled ? 'true' : undefined}
    />
  );
}
