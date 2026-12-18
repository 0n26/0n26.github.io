import type { ComponentChildren } from 'preact';
import { Button, Menu as ChakraMenu, Portal } from '@chakra-ui/react';
import { focusOnOpen, OPEN_MENU } from './focus';

export interface MenuItemDef { value: string; label: string }

interface Props {
  trigger: ComponentChildren;
  ariaLabel: string;
  items: MenuItemDef[];
  onSelect: (value: string) => void;
  testId?: string;
  triggerClassName?: string;
}

/** Единственный способ показать Menu в AnHub (см. README папки). */
export function AppMenu({ trigger, ariaLabel, items, onSelect, testId, triggerClassName }: Props) {
  return (
    <ChakraMenu.Root
      onOpenChange={focusOnOpen(OPEN_MENU)}
      onSelect={(d) => onSelect(d.value)}
      positioning={{ placement: 'bottom-end' }}
    >
      <ChakraMenu.Trigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={ariaLabel}
          data-testid={testId}
          className={triggerClassName ?? 'btn btn-ghost'}
        >
          {trigger}
        </Button>
      </ChakraMenu.Trigger>
      <Portal>
        <ChakraMenu.Positioner>
          <ChakraMenu.Content className="overlay-surface">
            {items.map((item) => (
              <ChakraMenu.Item key={item.value} value={item.value} className="overlay-item">
                {item.label}
              </ChakraMenu.Item>
            ))}
          </ChakraMenu.Content>
        </ChakraMenu.Positioner>
      </Portal>
    </ChakraMenu.Root>
  );
}
