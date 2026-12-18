import { createListCollection, Portal, Select as ChakraSelect } from '@chakra-ui/react';
import { focusOnOpen, OPEN_LISTBOX } from './focus';

export interface SelectItemDef { value: string; label: string }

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
  return (
    <ChakraSelect.Root
      collection={collection}
      value={[value]}
      disabled={disabled}
      onOpenChange={focusOnOpen(OPEN_LISTBOX)}
      onValueChange={(d) => { if (d.value[0]) onValueChange(d.value[0]); }}
      className="field"
    >
      <ChakraSelect.HiddenSelect />
      <ChakraSelect.Label className="field-label">{label}</ChakraSelect.Label>
      <ChakraSelect.Control>
        <ChakraSelect.Trigger data-testid={testId} className="select-trigger" aria-label={label}>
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
              <ChakraSelect.Item key={item.value} item={item} className="overlay-item">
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
