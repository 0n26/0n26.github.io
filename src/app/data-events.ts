// Шина инвалидации данных (AJAX-обновления без перезагрузки).
// Мутация публикует темы, экраны подписаны на свои темы и тихо
// перечитывают данные. BroadcastChannel доставляет событие соседним
// вкладкам того же origin; отправитель своё событие каналом не получает,
// поэтому локально событие идёт обычным CustomEvent.
// Модуль лёгкий: его импортирует оболочка, главный чанк в бюджете.

export type DataTopic =
  | 'feed' | 'profile' | 'lists' | 'economy' | 'members'
  | 'schedule' | 'catalog' | 'recommendations' | 'community';

export const DATA_EVENT = 'anhub:data';
const CHANNEL_NAME = 'anhub-data';

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    try { channel = new BroadcastChannel(CHANNEL_NAME); } catch { channel = null; }
  }
  return channel;
}

export function emitDataChange(topics: readonly DataTopic[]): void {
  if (typeof window === 'undefined' || topics.length === 0) return;
  try {
    window.dispatchEvent(new CustomEvent<readonly DataTopic[]>(DATA_EVENT, { detail: topics }));
  } catch { /* вне браузера событие не нужно */ }
  try { getChannel()?.postMessage([...topics]); } catch { /* канал недоступен */ }
}

export function subscribeDataChange(
  topics: readonly DataTopic[],
  callback: (changed: readonly DataTopic[]) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const wanted = new Set(topics);
  const deliver = (changed: unknown) => {
    if (!Array.isArray(changed)) return;
    const hit = changed.filter((t): t is DataTopic => wanted.has(t as DataTopic));
    if (hit.length > 0) callback(hit);
  };
  const onLocal = (event: Event) => deliver((event as CustomEvent).detail);
  const onChannel = (event: MessageEvent) => deliver(event.data);
  window.addEventListener(DATA_EVENT, onLocal);
  const bc = getChannel();
  bc?.addEventListener('message', onChannel);
  return () => {
    window.removeEventListener(DATA_EVENT, onLocal);
    bc?.removeEventListener('message', onChannel);
  };
}

/** Можно ли тихо обновиться сейчас: видимая вкладка, сеть есть, троттлинг прошёл. */
export function shouldWake(
  lastAt: number, now: number, visible: boolean, online: boolean, throttleMs: number,
): boolean {
  return visible && online && now - lastAt >= throttleMs;
}

/**
 * Тихое обновление при возврате: фокус окна, вкладка снова видима,
 * сеть вернулась. Скрытая вкладка и офлайн запросов не делают,
 * пачка событий гасится троттлингом. Прокрутку и фокус не трогает:
 * обновление данных остаётся делом экрана.
 */
export function onDataWake(callback: () => void, throttleMs = 60_000): () => void {
  if (typeof window === 'undefined') return () => {};
  let lastAt = Date.now();
  const wake = () => {
    const now = Date.now();
    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const online = typeof navigator === 'undefined' || navigator.onLine !== false;
    if (!shouldWake(lastAt, now, visible, online, throttleMs)) return;
    lastAt = now;
    callback();
  };
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  return () => {
    window.removeEventListener('focus', wake);
    window.removeEventListener('online', wake);
    document.removeEventListener('visibilitychange', wake);
  };
}
