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
