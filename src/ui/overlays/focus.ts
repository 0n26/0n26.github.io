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
      el.focus();
      if (document.activeElement === el) return true;
      // Контент модалки может быть нефокусируемым: фокус на первый элемент внутри.
      el.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')?.focus();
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
