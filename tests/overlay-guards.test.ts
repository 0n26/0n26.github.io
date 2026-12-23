import { describe, expect, it, vi } from 'vitest';
import { attachOverlayGuards, closeOtherOverlays, isTriggerInViewport } from '../src/ui/overlays/focus';

// Функциональный тест стражей оверлея без браузера: прокрутка закрывает
// открытое меню/селект (в sticky-шапке оно иначе уезжает за экран с фокусом
// внутри), Escape закрывает с возвратом фокуса, resize перепозиционирует.

function setup(options: {
  expanded?: boolean;
  focusInside?: boolean;
  triggerRect?: { top: number; bottom: number; left: number; right: number };
} = {}) {
  const item = { name: 'item' };
  const content = {
    contains: (node: unknown) => node === item || node === content,
  };
  const trigger = {
    getAttribute: (name: string) => (name === 'aria-expanded'
      ? String(options.expanded ?? true)
      : name === 'aria-controls' ? 'menu-content' : null),
    getBoundingClientRect: () => options.triggerRect
      ?? { top: 10, bottom: 50, left: 1000, right: 1200 },
    click: vi.fn(),
    focus: vi.fn(),
    contains: (node: unknown) => node === trigger,
  };
  const listeners = new Map<string, (event: never) => void>();
  const doc = {
    activeElement: (options.focusInside ?? true) ? item : { name: 'body' },
    getElementById: (id: string) => (id === 'menu-content' ? content : null),
    addEventListener: (type: string, fn: (event: never) => void) => listeners.set(`doc:${type}`, fn),
    removeEventListener: (type: string) => listeners.delete(`doc:${type}`),
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 900,
    addEventListener: (type: string, fn: (event: never) => void) => listeners.set(`win:${type}`, fn),
    removeEventListener: (type: string) => listeners.delete(`win:${type}`),
  };
  const onResize = vi.fn();
  const detach = attachOverlayGuards({
    getTrigger: () => trigger as never,
    onResize,
    doc: doc as never,
    win: win as never,
    raf: (callback) => callback(),
  });
  const fire = (key: string, event: unknown = {}) => listeners.get(key)?.(event as never);
  return { trigger, content, item, onResize, detach, fire, listeners };
}

describe('overlay guards', () => {
  it('scroll closes open menu and returns focus to visible trigger', () => {
    const { trigger, fire } = setup();
    fire('doc:scroll', { target: { name: 'document' } });
    expect(trigger.click).toHaveBeenCalledTimes(1);
    expect(trigger.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('scroll inside the menu itself does not close it', () => {
    const { trigger, content, fire } = setup();
    fire('doc:scroll', { target: content });
    expect(trigger.click).not.toHaveBeenCalled();
  });

  it('scroll does not yank focus back to an off-screen trigger', () => {
    const { trigger, fire } = setup({
      triggerRect: { top: -200, bottom: -160, left: 100, right: 300 },
    });
    fire('doc:scroll', { target: { name: 'document' } });
    expect(trigger.click).toHaveBeenCalledTimes(1);
    expect(trigger.focus).not.toHaveBeenCalled();
  });

  it('scroll leaves focus alone when it was not inside the menu', () => {
    const { trigger, fire } = setup({ focusInside: false });
    fire('doc:scroll', { target: { name: 'document' } });
    expect(trigger.click).toHaveBeenCalledTimes(1);
    expect(trigger.focus).not.toHaveBeenCalled();
  });

  it('closed overlay ignores scroll, Escape and resize', () => {
    const { trigger, onResize, fire } = setup({ expanded: false });
    fire('doc:scroll', { target: { name: 'document' } });
    fire('doc:keydown', { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() });
    fire('win:resize');
    expect(trigger.click).not.toHaveBeenCalled();
    expect(onResize).not.toHaveBeenCalled();
  });

  it('Escape closes and returns focus; other keys do not', () => {
    const { trigger, fire } = setup();
    fire('doc:keydown', { key: 'Tab', preventDefault: vi.fn(), stopPropagation: vi.fn() });
    expect(trigger.click).not.toHaveBeenCalled();
    const event = { key: 'Escape', preventDefault: vi.fn(), stopPropagation: vi.fn() };
    fire('doc:keydown', event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(trigger.click).toHaveBeenCalledTimes(1);
    expect(trigger.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('resize repositions the open overlay instead of closing it', () => {
    const { trigger, onResize, fire } = setup();
    fire('win:resize');
    expect(onResize).toHaveBeenCalledWith(trigger);
    expect(trigger.click).not.toHaveBeenCalled();
  });

  it('detach removes all listeners', () => {
    const { detach, listeners } = setup();
    expect(listeners.size).toBe(5);
    detach();
    expect(listeners.size).toBe(0);
  });

  it('pointerdown outside closes, inside trigger or menu does not', () => {
    const { trigger, content, fire } = setup();
    fire('doc:pointerdown', { target: trigger });
    fire('doc:pointerdown', { target: content });
    expect(trigger.click).not.toHaveBeenCalled();
    fire('doc:pointerdown', { target: { name: 'page' } });
    expect(trigger.click).toHaveBeenCalledTimes(1);
    expect(trigger.focus).not.toHaveBeenCalled();
  });

  it('route change (popstate) closes the open overlay', () => {
    const { trigger, fire } = setup();
    fire('win:popstate');
    expect(trigger.click).toHaveBeenCalledTimes(1);
  });

  it('closeOtherOverlays clicks every open trigger except current', () => {
    const current = { click: vi.fn() };
    const otherA = { click: vi.fn() };
    const otherB = { click: vi.fn() };
    const doc = {
      querySelectorAll: () => [current, otherA, otherB],
    };
    closeOtherOverlays(current as never, doc as never);
    expect(current.click).not.toHaveBeenCalled();
    expect(otherA.click).toHaveBeenCalledTimes(1);
    expect(otherB.click).toHaveBeenCalledTimes(1);
  });

  it('isTriggerInViewport checks partial visibility', () => {
    const viewport = { width: 1280, height: 900 };
    expect(isTriggerInViewport({ top: 0, bottom: 40, left: 0, right: 100 }, viewport)).toBe(true);
    expect(isTriggerInViewport({ top: -20, bottom: 20, left: 0, right: 100 }, viewport)).toBe(true);
    expect(isTriggerInViewport({ top: -60, bottom: -20, left: 0, right: 100 }, viewport)).toBe(false);
    expect(isTriggerInViewport({ top: 920, bottom: 960, left: 0, right: 100 }, viewport)).toBe(false);
  });
});
