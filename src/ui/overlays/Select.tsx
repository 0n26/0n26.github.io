import { useEffect, useRef } from 'preact/hooks';
import { createListCollection, Portal, Select as ChakraSelect } from '@chakra-ui/react';
import { focusOnOpen, OPEN_LISTBOX, positionOverlay, scheduleOverlayPosition } from './focus';

export interface SelectItemDef { value: string; label: string; disabled?: boolean }

interface Props {
  label: string;
  items: SelectItemDef[];
  value: string;
  onValueChange: (value: string) => void;
  placeholder?: string;
  testId?: string;
  disabled?: boolean;
}

/** Единственный способ показать Select в AnHub (см. README папки). */
export function AppSelect({ label, items, value, onValueChange, placeholder, testId, disabled }: Props) {
  const collection = createListCollection({ items });
  // Zag ставит триггеру aria-labelledby только на Label, поэтому без
  // явного aria-label текущее значение в доступное имя не попадает (P2-1).
  const selectedLabel = items.find((item) => item.value === value)?.label ?? placeholder;
  const triggerRef = useRef<HTMLButtonElement>(null);

  // Как и в AppMenu: под preact/compat Escape не закрывает оверлей сам,
  // а state/controlled open ломают позиционирование Zag popper.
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
        positionOverlay(triggerEl, 'bottom-start', true);
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return (
    <ChakraSelect.Root
      collection={collection}
      value={[value]}
      disabled={disabled}
      onOpenChange={(details) => {
        focusOnOpen(OPEN_LISTBOX)(details);
        if (details.open) scheduleOverlayPosition(triggerRef.current, 'bottom-start', true);
      }}
      onValueChange={(d) => { if (d.value[0]) onValueChange(d.value[0]); }}
      className="field"
    >
      <ChakraSelect.HiddenSelect />
      <ChakraSelect.Label className="field-label">{label}</ChakraSelect.Label>
      <ChakraSelect.Control>
        <ChakraSelect.Trigger
          ref={triggerRef}
          data-testid={testId}
          className="select-trigger"
          aria-label={selectedLabel ? `${label}: ${selectedLabel}` : label}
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
