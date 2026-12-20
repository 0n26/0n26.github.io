import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { Button, Menu as ChakraMenu, Portal } from '@chakra-ui/react';
import { focusOnOpen, OPEN_MENU, positionOverlay, scheduleOverlayPosition } from './focus';

export interface MenuItemDef {
  value: string;
  label: string;
  /** Подсказка пункта (например, название серии в сетке). */
  title?: string;
  ariaLabel?: string;
}

type MenuPlacement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';

interface Props {
  trigger: ComponentChildren;
  ariaLabel: string;
  items: MenuItemDef[];
  onSelect: (value: string) => void;
  testId?: string;
  triggerClassName?: string;
  /** Текущее значение: пункты становятся radio с отметкой выбранного. */
  value?: string;
  placement?: MenuPlacement;
  /**
   * Портал в body по умолчанию. Плеер отключает портал, чтобы меню жили
   * внутри его полноэкранного элемента и не пропадали в fullscreen.
   */
  portal?: boolean;
  contentClassName?: string;
  disabled?: boolean;
}

/** Единственный способ показать Menu в AnHub (см. README папки). */
export function AppMenu({
  trigger, ariaLabel, items, onSelect, testId, triggerClassName,
  value, placement = 'bottom-end', portal = true, contentClassName, disabled,
}: Props) {
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Под preact/compat dismissable-слой Zag не ловит Escape: закрываем сами
  // кликом по триггеру и возвращаем на него фокус. Без state и controlled
  // open: ре-рендер при открытии ломает позиционирование Zag popper.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const triggerEl = triggerRef.current;
      if (!triggerEl || triggerEl.getAttribute('aria-expanded') !== 'true') return;
      event.preventDefault();
      event.stopPropagation();
      triggerEl.click();
      requestAnimationFrame(() => triggerEl.focus());
    };
    document.addEventListener('keydown', onKeyDown, true);
    const onResize = () => {
      const triggerEl = triggerRef.current;
      if (triggerEl?.getAttribute('aria-expanded') === 'true') {
        positionOverlay(triggerEl, placement);
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
    // placement фиксируется на время жизни меню.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const content = (
    <ChakraMenu.Positioner>
      <ChakraMenu.Content className={`overlay-surface${contentClassName ? ` ${contentClassName}` : ''}`}>
        {value !== undefined ? (
          <ChakraMenu.RadioItemGroup value={value} onValueChange={(d) => onSelect(d.value)}>
            {items.map((item) => (
              <ChakraMenu.RadioItem
                key={item.value}
                value={item.value}
                className="overlay-item"
                title={item.title}
                aria-label={item.ariaLabel}
              >
                <ChakraMenu.ItemIndicator />
                {item.label}
              </ChakraMenu.RadioItem>
            ))}
          </ChakraMenu.RadioItemGroup>
        ) : items.map((item) => (
          <ChakraMenu.Item
            key={item.value}
            value={item.value}
            className="overlay-item"
            title={item.title}
            aria-label={item.ariaLabel}
          >
            {item.label}
          </ChakraMenu.Item>
        ))}
      </ChakraMenu.Content>
    </ChakraMenu.Positioner>
  );
  return (
    <ChakraMenu.Root
      onOpenChange={(details) => {
        focusOnOpen(OPEN_MENU)(details);
        if (details.open) scheduleOverlayPosition(triggerRef.current, placement);
      }}
      onSelect={value === undefined ? (d) => onSelect(d.value) : undefined}
      positioning={{ placement }}
    >
      <ChakraMenu.Trigger asChild>
        <Button
          ref={triggerRef}
          type="button"
          variant="outline"
          aria-label={ariaLabel}
          data-testid={testId}
          disabled={disabled}
          className={triggerClassName ?? 'btn btn-ghost'}
        >
          {trigger}
        </Button>
      </ChakraMenu.Trigger>
      {portal ? <Portal>{content}</Portal> : content}
    </ChakraMenu.Root>
  );
}
