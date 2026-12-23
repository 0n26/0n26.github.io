// Фокус-обход спайка этапа 0: под preact/compat Ark/Zag не ставит начальный
// фокус оверлеев. Явно фокусируем открытый контент: двойной rAF, затем
// повторные попытки, пока фокус не окажется внутри (тайминг чувствителен).
export function focusOnOpen(selector: string) {
  return (details: { open: boolean }) => {
    if (!details.open) return;
    const attempt = () => {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return false;
      if (el.contains(document.activeElement)) return true;
      // preventScroll: контент ещё может быть не спозиционирован popper-ом,
      // обычный focus утащил бы прокрутку страницы к нему.
      el.focus({ preventScroll: true });
      if (document.activeElement === el) return true;
      // Контент модалки может быть нефокусируемым: фокус на первый элемент внутри.
      el.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
        ?.focus({ preventScroll: true });
      return el.contains(document.activeElement);
    };
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (attempt()) return;
      window.setTimeout(() => { if (!attempt()) window.setTimeout(attempt, 120); }, 50);
    }));
  };
}

export const OPEN_DIALOG = '[role="dialog"][data-state="open"]';
export const OPEN_MENU = '[role="menu"][data-state="open"]';
export const OPEN_LISTBOX = '[role="listbox"][data-scope="select"][data-state="open"]';

export type OverlayPlacement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';

/**
 * Позиционирование-обход: под preact/compat Zag popper не выставляет
 * --x/--y позиционера, и меню/селект остаются за экраном (translate
 * -100vh). Считаем координаты сами от триггера и пишем те же переменные:
 * абсолютные координаты документа держат оверлей у триггера при прокрутке,
 * в fullscreen плеера — координаты вьюпорта без прокрутки страницы.
 */
export function positionOverlay(
  trigger: HTMLElement,
  placement: OverlayPlacement,
  sameWidth = false,
): boolean {
  const contentId = trigger.getAttribute('aria-controls');
  const content = contentId ? document.getElementById(contentId) : null;
  const positioner = content?.parentElement;
  if (!content || !positioner) return false;
  const triggerRect = trigger.getBoundingClientRect();
  if (sameWidth) content.style.minWidth = `${Math.round(triggerRect.width)}px`;
  const contentRect = content.getBoundingClientRect();
  if (contentRect.width === 0 || contentRect.height === 0) return false;

  const gap = 8;
  const inFullscreen = document.fullscreenElement?.contains(trigger) ?? false;
  const scrollX = inFullscreen ? 0 : window.scrollX;
  const scrollY = inFullscreen ? 0 : window.scrollY;

  let y = placement.startsWith('top')
    ? triggerRect.top - contentRect.height - gap
    : triggerRect.bottom + gap;
  if (y < gap && placement.startsWith('top')) {
    y = triggerRect.bottom + gap;
  } else if (
    y + contentRect.height > window.innerHeight - gap
    && placement.startsWith('bottom')
    && triggerRect.top - contentRect.height - gap >= gap
  ) {
    y = triggerRect.top - contentRect.height - gap;
  }
  let x = placement.endsWith('end')
    ? triggerRect.right - contentRect.width
    : triggerRect.left;
  x = Math.min(
    Math.max(x, gap),
    Math.max(gap, window.innerWidth - contentRect.width - gap),
  );

  positioner.style.setProperty('--x', `${Math.round(x + scrollX)}px`);
  positioner.style.setProperty('--y', `${Math.round(y + scrollY)}px`);
  return true;
}

/** Видна ли кнопка-открыватель во вьюпорте (хотя бы частично). */
export function isTriggerInViewport(
  rect: { top: number; bottom: number; left: number; right: number },
  viewport: { width: number; height: number },
): boolean {
  return rect.bottom > 0 && rect.top < viewport.height
    && rect.right > 0 && rect.left < viewport.width;
}

interface OverlayGuardOptions {
  getTrigger: () => HTMLElement | null;
  /** Перепозиционировать открытый оверлей при resize. */
  onResize: (trigger: HTMLElement) => void;
  doc?: Document;
  win?: Window;
  raf?: (callback: () => void) => void;
}

/**
 * Закрыть все открытые Menu/Select, кроме указанного триггера. Под
 * preact/compat dismissable-слой Zag не закрывает предыдущее меню при
 * открытии следующего: в шапке все меню висели открытыми одновременно.
 * Открытие одного оверлея кликом закрывает остальные их триггерами.
 */
export function closeOtherOverlays(current: HTMLElement | null, doc: Document = document): void {
  doc.querySelectorAll<HTMLElement>('[aria-expanded="true"][aria-controls]').forEach((trigger) => {
    if (trigger !== current) trigger.click();
  });
}

/**
 * Стражи открытого Menu/Select. Под preact/compat dismissable-слой Zag не
 * ловит Escape и клик вне, а позиционер в координатах документа при
 * прокрутке уезжает от триггера в sticky-шапке: меню остаётся открытым
 * вне экрана с фокусом внутри. Поэтому Escape, клик вне, смена маршрута
 * и прокрутка вне самого меню закрывают оверлей кликом по триггеру
 * (без state/controlled open — ре-рендер при открытии ломает popper),
 * фокус возвращается на триггер, если он был внутри меню и триггер
 * виден; resize перепозиционирует оверлей у триггера.
 * Возвращает функцию снятия слушателей.
 */
export function attachOverlayGuards({
  getTrigger, onResize,
  doc = document, win = window,
  raf = (callback) => { requestAnimationFrame(callback); },
}: OverlayGuardOptions): () => void {
  const openTrigger = () => {
    const trigger = getTrigger();
    return trigger?.getAttribute('aria-expanded') === 'true' ? trigger : null;
  };
  const close = (trigger: HTMLElement, returnFocus: boolean) => {
    trigger.click();
    // preventScroll: возврат фокуса не должен дёргать прокрутку страницы.
    if (returnFocus) raf(() => trigger.focus({ preventScroll: true }));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    const trigger = openTrigger();
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    close(trigger, true);
  };
  const onScroll = (event: Event) => {
    const trigger = openTrigger();
    if (!trigger) return;
    const contentId = trigger.getAttribute('aria-controls');
    const content = contentId ? doc.getElementById(contentId) : null;
    // Прокрутка внутри самого меню (длинный список) его не закрывает.
    if (content && event.target && content.contains(event.target as Node)) return;
    const focusInside = !!content && content.contains(doc.activeElement);
    const triggerVisible = isTriggerInViewport(trigger.getBoundingClientRect(), {
      width: win.innerWidth, height: win.innerHeight,
    });
    // Фокус не должен остаться в закрытом меню и не должен утащить
    // страницу обратно к уехавшему за экран триггеру.
    close(trigger, focusInside && triggerVisible);
  };
  const onWindowResize = () => {
    const trigger = openTrigger();
    if (trigger) onResize(trigger);
  };
  const onPointerDown = (event: PointerEvent) => {
    const trigger = openTrigger();
    if (!trigger) return;
    const target = event.target as Node | null;
    if (!target) return;
    if (trigger.contains(target)) return;
    const contentId = trigger.getAttribute('aria-controls');
    const content = contentId ? doc.getElementById(contentId) : null;
    if (content?.contains(target)) return;
    // Клик по другому триггеру: это меню закрываем сейчас, следующее
    // откроется тем же кликом — открытым останется ровно одно.
    close(trigger, false);
  };
  const onPopState = () => {
    const trigger = openTrigger();
    if (trigger) close(trigger, false);
  };
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('pointerdown', onPointerDown, true);
  win.addEventListener('popstate', onPopState);
  // Capture: прокрутка любого предка (страница, диалог) закрывает оверлей,
  // а не только прокрутка документа.
  doc.addEventListener('scroll', onScroll, true);
  win.addEventListener('resize', onWindowResize);
  return () => {
    doc.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('scroll', onScroll, true);
    win.removeEventListener('resize', onWindowResize);
    win.removeEventListener('popstate', onPopState);
  };
}

/** Позиционирование после открытия: двойной rAF и повторные попытки. */
export function scheduleOverlayPosition(
  trigger: HTMLElement | null,
  placement: OverlayPlacement,
  sameWidth = false,
): void {
  if (!trigger) return;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    positionOverlay(trigger, placement, sameWidth);
    window.setTimeout(() => positionOverlay(trigger, placement, sameWidth), 60);
  }));
}
