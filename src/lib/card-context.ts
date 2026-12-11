import { signal } from '@preact/signals';
import { textEditor } from './keyboard-navigation';
import { isPhoneLayout } from './phone-navigation';
import { getSession } from './session';
import type { Anime } from './types';

export const cardContext = signal<{
  anime: Anime;
  x: number;
  y: number;
  source: HTMLElement;
  owner: string | null;
} | null>(null);

export function cardMenuEvents(anime: Anime) {
  const open = (event: MouseEvent | KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const source = event.currentTarget as HTMLElement;
    const rect = source.getBoundingClientRect();
    const pointer = event instanceof MouseEvent && (event.clientX || event.clientY);
    cardContext.value = {
      anime,
      x: pointer ? (event as MouseEvent).clientX : rect.left + Math.min(24, rect.width / 2),
      y: pointer ? (event as MouseEvent).clientY : rect.top + Math.min(32, rect.height / 2),
      source,
      owner: getSession()?.token || null,
    };
  };
  return {
    'data-card-context-source': '',
    onContextMenu: (event: MouseEvent) => open(event),
    onKeyDown: (event: KeyboardEvent) => {
      if (event.defaultPrevented || textEditor(event.target)) return;
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) open(event);
    },
  };
}

export function installCardLongPress() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let origin: Touch | undefined;
  let held: HTMLElement | undefined;
  let suppressUntil = 0;

  const cancel = () => {
    clearTimeout(timer);
    origin = undefined;
  };
  const start = (event: TouchEvent) => {
    cancel();
    held = undefined;
    const target = event.target;
    if (
      event.touches.length !== 1 ||
      !isPhoneLayout() ||
      !(target instanceof Element) ||
      target.closest('button, input, textarea, select, [contenteditable]')
    )
      return;
    const source = target.closest<HTMLElement>('[data-card-context-source]');
    if (!source || cardContext.value) return;

    const touch = event.touches[0];
    origin = touch;
    timer = setTimeout(() => {
      if (!source.isConnected) return;
      held = source;
      suppressUntil = Infinity;
      if (cardContext.value?.source === source) return;
      source.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: touch.clientX,
          clientY: touch.clientY,
        })
      );
    }, 450);
  };
  const move = (event: TouchEvent) => {
    if (!origin) return;
    const touch = event.touches[0];
    if (
      event.touches.length !== 1 ||
      touch.identifier !== origin.identifier ||
      Math.hypot(touch.clientX - origin.clientX, touch.clientY - origin.clientY) > 9
    )
      cancel();
  };
  const end = (event: TouchEvent) => {
    cancel();
    if (!held) return;
    suppressUntil = performance.now() + 500;
    if (event.type === 'touchend' && event.cancelable) event.preventDefault();
  };
  const click = (event: MouseEvent) => {
    if (
      performance.now() > suppressUntil ||
      !(event.target instanceof Node) ||
      !held?.contains(event.target)
    )
      return;
    held = undefined;
    event.preventDefault();
    event.stopPropagation();
  };

  document.addEventListener('touchstart', start, { passive: true, capture: true });
  document.addEventListener('touchmove', move, { passive: true, capture: true });
  document.addEventListener('touchend', end, { passive: false, capture: true });
  document.addEventListener('touchcancel', end, true);
  document.addEventListener('scroll', cancel, true);
  document.addEventListener('click', click, true);
  window.addEventListener('resize', cancel);
  return () => {
    cancel();
    document.removeEventListener('touchstart', start, true);
    document.removeEventListener('touchmove', move, true);
    document.removeEventListener('touchend', end, true);
    document.removeEventListener('touchcancel', end, true);
    document.removeEventListener('scroll', cancel, true);
    document.removeEventListener('click', click, true);
    window.removeEventListener('resize', cancel);
  };
}
