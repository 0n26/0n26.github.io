// Telegram Login Widget без официального loader-скрипта: loader
// разбирает строковый data-onauth через eval и потому не работает под
// production CSP без глобального unsafe-eval. Сам виджет — iframe
// oauth.telegram.org; подключаем его напрямую и принимаем postMessage
// только от этого iframe и точного origin. Подписанный payload по-прежнему
// проверяет только backend. Домен сайта должен быть указан боту через
// BotFather /setdomain, иначе Telegram виджет не покажет.
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  buildTelegramWidgetUrl, parseTelegramWidgetMessage,
  TELEGRAM_WIDGET_ORIGIN, type TelegramWidgetUser,
} from '../app/telegram';

const DEFAULT_WIDTH = 238;
const DEFAULT_HEIGHT = 40;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function TelegramLoginWidget({ botUsername, disabled, onAuth }: {
  botUsername: string;
  disabled?: boolean;
  onAuth: (user: TelegramWidgetUser) => void;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const authRef = useRef(onAuth);
  authRef.current = onAuth;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [size, setSize] = useState({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (disabled) {
      setSrc(null);
      return;
    }
    setFailed(false);
    setSize({ width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT });
    setSrc(buildTelegramWidgetUrl(
      botUsername,
      window.location.origin,
      window.location.href,
    ));
  }, [botUsername, disabled, attempt]);

  useEffect(() => {
    if (!src || disabled) return;
    const frame = frameRef.current;
    if (!frame) return;

    // До ready iframe ещё на initial about:blank, который наследует origin
    // родителя: postMessage на oauth.telegram.org браузер отклоняет с
    // «recipient has origin beta». Как официальный loader, копим события
    // в очередь и отправляем только после ready от точного origin iframe.
    let ready = false;
    const queue: Array<[string, Record<string, unknown>]> = [];
    const postToFrame = (event: string, data: Record<string, unknown> = {}) => {
      if (!ready) {
        queue.push([event, data]);
        return;
      }
      frame.contentWindow?.postMessage(
        JSON.stringify({ ...data, event }),
        TELEGRAM_WIDGET_ORIGIN,
      );
    };
    const sendFocus = () => postToFrame('focus', { has_focus: document.hasFocus() });
    const sendVisible = () => {
      const rect = frame.getBoundingClientRect();
      if (rect.bottom >= -50 && rect.right >= -50
        && rect.top <= window.innerHeight + 50
        && rect.left <= window.innerWidth + 50) {
        postToFrame('visible', { frame: frame.id });
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== TELEGRAM_WIDGET_ORIGIN
        || event.source !== frame.contentWindow) return;
      const message = parseTelegramWidgetMessage(event.data);
      if (!message) return;
      switch (message.event) {
        case 'ready': {
          const queued = queue.splice(0);
          ready = true;
          sendFocus();
          for (const [queuedEvent, queuedData] of queued) {
            postToFrame(queuedEvent, queuedData);
          }
          sendVisible();
          break;
        }
        case 'resize':
          setSize((prev) => ({
            width: message.width ? clamp(message.width, 120, 360) : prev.width,
            height: message.height ? clamp(message.height, 20, 96) : prev.height,
          }));
          break;
        case 'auth_user':
          // init_auth не запрашиваем: автоматический payload при загрузке
          // не должен сам входить или привязывать аккаунт.
          if (!message.init && message.authData) authRef.current(message.authData);
          break;
        case 'get_coords': {
          const rect = frame.getBoundingClientRect();
          postToFrame('callback', {
            _cb: message.callbackId,
            value: {
              frameTop: rect.top,
              frameBottom: rect.bottom,
              frameLeft: rect.left,
              frameRight: rect.right,
              frameWidth: rect.width,
              frameHeight: rect.height,
              scrollTop: window.pageYOffset,
              scrollLeft: window.pageXOffset,
              clientWidth: document.documentElement.clientWidth,
              clientHeight: document.documentElement.clientHeight,
            },
          });
          break;
        }
        case 'scroll_to':
          window.scrollTo(message.x ?? 0, message.y ?? 0);
          break;
        default:
          break;
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('focus', sendFocus);
    window.addEventListener('blur', sendFocus);
    window.addEventListener('scroll', sendVisible, { passive: true });
    window.addEventListener('resize', sendVisible);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', sendFocus);
      window.removeEventListener('blur', sendFocus);
      window.removeEventListener('scroll', sendVisible);
      window.removeEventListener('resize', sendVisible);
    };
  }, [src, disabled]);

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
      className="telegram-widget"
      data-testid="telegram-widget"
      aria-label="Вход через Telegram"
      aria-busy={disabled ? 'true' : undefined}
    >
      {src && !disabled ? (
        <iframe
          key={attempt}
          ref={frameRef}
          id={`telegram-login-${botUsername.replace(/^@/, '').replace(/[^a-z0-9_]/gi, '-')}`}
          title="Вход через Telegram"
          src={src}
          width={size.width}
          height={size.height}
          scrolling="no"
          referrerPolicy="strict-origin-when-cross-origin"
          style={{ border: 'none', overflow: 'hidden', backgroundColor: 'transparent' }}
          onError={() => setFailed(true)}
        />
      ) : null}
    </div>
  );
}
