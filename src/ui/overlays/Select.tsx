import { useEffect, useRef } from 'preact/hooks';
import { createListCollection, Portal, Select as ChakraSelect } from '@chakra-ui/react';
import { attachOverlayGuards, closeOtherOverlays, focusOnOpen, OPEN_LISTBOX, positionOverlay, scheduleOverlayPosition } from './focus';

export interface SelectItemDef { value: string; label: string; disabled?: boolean }

interface Props {
  label: string;
  items: SelectItemDef[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  testId?: string;
  disabled?: boolean;
  /** Доступное имя триггера, если видимая подпись короче контекста. */
  ariaLabel?: string;
  /** Дополнительный класс корня поля (раскладка конкретного экрана). */
  className?: string;
}

/** Единственный способ показать Select в AnHub (см. README папки). */
export function AppSelect({ label, items, value, onValueChange, placeholder, testId, disabled, ariaLabel, className }: Props) {
  const collection = createListCollection({ items });
  // Zag ставит триггеру aria-labelledby только на Label, поэтому без
  // явного aria-label текущее значение в доступное имя не попадает (P2-1).
  const selectedLabel = items.find((item) => item.value === value)?.label ?? placeholder;
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Как и в AppMenu: Escape/прокрутка/resize — attachOverlayGuards.
  useEffect(() => attachOverlayGuards({
    getTrigger: () => triggerRef.current,
    onResize: (trigger) => positionOverlay(trigger, 'bottom-start', true),
  }), []);

  return (
    <ChakraSelect.Root
      collection={collection}
      value={[value]}
      disabled={disabled}
      onOpenChange={(details) => {
        if (details.open) closeOtherOverlays(triggerRef.current);
        focusOnOpen(OPEN_LISTBOX)(details);
        if (details.open) scheduleOverlayPosition(triggerRef.current, 'bottom-start', true);
      }}
      onValueChange={(d) => { if (d.value[0]) onValueChange(d.value[0]); }}
      className={`field${className ? ` ${className}` : ''}`}
    >
      <ChakraSelect.HiddenSelect />
      <ChakraSelect.Label className="field-label">{label}</ChakraSelect.Label>
      <ChakraSelect.Control>
        <ChakraSelect.Trigger
          ref={triggerRef}
          data-testid={testId}
          className="select-trigger"
          aria-label={selectedLabel ? `${ariaLabel ?? label}: ${selectedLabel}` : (ariaLabel ?? label)}
        >
          <ChakraSelect.ValueText placeholder={placeholder} />
        </ChakraSelect.Trigger>
        <ChakraSelect.IndicatorGroup>
          <ChakraSelect.Indicator />
        </ChakraSelect.IndicatorGroup>
      </ChakraSelect.Control>
      <Portal>
        <ChakraSelect.Positioner>
          <ChakraSelect.Content className="overlay-surface">
            {items.map((item) => (
              <ChakraSelect.Item key={item.value} item={item}
                className={`overlay-item${item.disabled ? ' overlay-item-disabled' : ''}`}>
                {item.label}
                <ChakraSelect.ItemIndicator />
              </ChakraSelect.Item>
            ))}
          </ChakraSelect.Content>
        </ChakraSelect.Positioner>
      </Portal>
    </ChakraSelect.Root>
  );
}
