import type { ComponentChildren } from 'preact';
import { useEffect } from 'preact/hooks';
import { Button, Dialog as ChakraDialog, Portal } from '@chakra-ui/react';
import { focusOnOpen, OPEN_DIALOG } from './focus';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ComponentChildren;
  footer?: ComponentChildren;
  testId?: string;
  /** Дополнительный класс поверхности (например, шире обычной модалки). */
  className?: string;
}

/** Единственный способ показать Dialog в AnHub (см. README папки). */
export function AppDialog({ open, onOpenChange, title, children, footer, testId, className }: Props) {
  // При внешнем controlled-open Chakra не вызывает onOpenChange: фокус по эффекту.
  useEffect(() => { if (open) focusOnOpen(OPEN_DIALOG)({ open: true }); }, [open ]);
  return (
    <ChakraDialog.Root
      lazyMount={false}
      unmountOnExit={false}
      open={open}
      onOpenChange={(d) => {
        focusOnOpen(OPEN_DIALOG)(d);
        onOpenChange(d.open);
      }}
      placement="center"
      motionPreset="none"
    >
      <Portal>
        <ChakraDialog.Backdrop className="overlay-backdrop" />
        <ChakraDialog.Positioner>
          <ChakraDialog.Content className={`overlay-surface dialog-surface${className ? ` ${className}` : ''}`} data-testid={testId}>
            <ChakraDialog.Header>
              <ChakraDialog.Title className="dialog-title">{title}</ChakraDialog.Title>
            </ChakraDialog.Header>
            <ChakraDialog.Body className="dialog-body">{children}</ChakraDialog.Body>
            <ChakraDialog.Footer className="dialog-footer">
              {footer ?? (
                <ChakraDialog.ActionTrigger asChild>
                  <Button type="button" className="btn btn-primary" data-testid="dialog-ok">Понятно</Button>
                </ChakraDialog.ActionTrigger>
              )}
            </ChakraDialog.Footer>
            <ChakraDialog.CloseTrigger asChild>
              <Button type="button" variant="ghost" aria-label="Закрыть диалог" className="btn btn-ghost dialog-close">✕</Button>
            </ChakraDialog.CloseTrigger>
          </ChakraDialog.Content>
        </ChakraDialog.Positioner>
      </Portal>
    </ChakraDialog.Root>
  );
}
