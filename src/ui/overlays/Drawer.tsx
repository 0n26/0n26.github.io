import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { Button, Drawer as ChakraDrawer, Portal } from '@chakra-ui/react';
import { focusOnOpen, OPEN_DIALOG } from './focus';

interface Props {
  trigger: ComponentChildren;
  ariaLabel: string;
  title: string;
  children: ComponentChildren;
  testId?: string;
  triggerClassName?: string;
}

/** Единственный способ показать Drawer в AnHub (см. README папки). */
export function AppDrawer({ trigger, ariaLabel, title, children, testId, triggerClassName }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <ChakraDrawer.Root
      lazyMount={false}
      unmountOnExit={false}
      open={open}
      onOpenChange={(d) => {
        focusOnOpen(OPEN_DIALOG)(d);
        setOpen(d.open);
      }}
      placement="start"
    >
      <ChakraDrawer.Trigger asChild>
        <Button
          type="button"
          variant="outline"
          aria-label={ariaLabel}
          data-testid={testId}
          className={triggerClassName ?? 'btn btn-ghost'}
        >
          {trigger}
        </Button>
      </ChakraDrawer.Trigger>
      <Portal>
        <ChakraDrawer.Backdrop className="overlay-backdrop" />
        <ChakraDrawer.Positioner>
          <ChakraDrawer.Content className="overlay-surface drawer-surface">
            <ChakraDrawer.Header>
              <ChakraDrawer.Title className="dialog-title">{title}</ChakraDrawer.Title>
            </ChakraDrawer.Header>
            <ChakraDrawer.Body onClick={() => setOpen(false)}>{children}</ChakraDrawer.Body>
            <ChakraDrawer.CloseTrigger asChild>
              <Button type="button" variant="ghost" aria-label="Закрыть меню" className="btn btn-ghost dialog-close">✕</Button>
            </ChakraDrawer.CloseTrigger>
          </ChakraDrawer.Content>
        </ChakraDrawer.Positioner>
      </Portal>
    </ChakraDrawer.Root>
  );
}
