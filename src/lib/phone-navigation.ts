import { isTvMode } from './tv-mode';

export const PHONE_LAYOUT_QUERY = '(max-width: 760px), (max-width: 1000px) and (pointer: coarse)';
export const PHONE_LANDSCAPE_QUERY =
  '(max-width: 1000px) and (max-height: 500px) and (orientation: landscape) and (pointer: coarse)';

export const phoneTabs = [
  { href: '/', icon: 'home', title: 'Каталог' },
  { href: '/catalog', icon: 'grid', title: 'Все аниме' },
  { href: '/search', icon: 'search', title: 'Поиск' },
  { href: '/schedule', icon: 'calendar', title: 'Расписание' },
  { href: '/settings', icon: 'settings', title: 'Настройки' },
] as const;

export function phoneTabIndex(path: string) {
  const route = path.split('?')[0];
  return phoneTabs.findIndex(tab => tab.href === route);
}

export const isPhoneLayout = () => !isTvMode() && !!window.matchMedia?.(PHONE_LAYOUT_QUERY).matches;

export function phoneTabDirection(from: string, to: string) {
  if (!isPhoneLayout()) return;
  const previousTab = phoneTabIndex(from);
  const nextTab = phoneTabIndex(to);
  if (previousTab >= 0 && nextTab >= 0 && previousTab !== nextTab)
    return nextTab > previousTab ? 'forward' : 'back';
}

const currentPath = () => location.hash.slice(1) || '/';

export function installPhoneTabSwipe(root: HTMLElement) {
  let swipe: { id: number; x: number; y: number; path: string; horizontal: boolean } | undefined;

  const reset = () => {
    swipe = undefined;
  };
  const start = (event: TouchEvent) => {
    reset();
    const path = currentPath();
    if (
      !isPhoneLayout() ||
      phoneTabIndex(path) < 0 ||
      event.touches.length !== 1 ||
      document.documentElement.dataset.keyboard === 'open' ||
      document.querySelector('dialog[open], [data-sidebar-open=true], [data-card-context-menu]') ||
      window.getSelection()?.isCollapsed === false
    )
      return;

    const target = event.target;
    if (!(target instanceof Element)) return;
    const surface = target.closest('.media-scroll, .phone-nav');
    if (
      !surface ||
      target.closest('button, input, textarea, select, [contenteditable], [role=slider]')
    )
      return;

    // A horizontal rail owns gestures started inside it, including at its ends.
    for (let node: Element | null = target; node && node !== surface; node = node.parentElement) {
      if (
        node.scrollWidth > node.clientWidth + 1 &&
        /^(auto|scroll)$/.test(getComputedStyle(node).overflowX)
      )
        return;
    }

    const touch = event.touches[0];
    if (touch.clientX < 24 || touch.clientX > innerWidth - 24) return;
    swipe = { id: touch.identifier, x: touch.clientX, y: touch.clientY, path, horizontal: false };
  };

  const move = (event: TouchEvent) => {
    if (!swipe) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== swipe.id) return reset();

    const x = Math.abs(touch.clientX - swipe.x);
    const y = Math.abs(touch.clientY - swipe.y);
    if (!swipe.horizontal) {
      if (x >= 12 && x > y * 1.4) swipe.horizontal = true;
      else if (y >= 12) return reset();
    }
    if (swipe.horizontal && event.cancelable) event.preventDefault();
  };

  const end = (event: TouchEvent) => {
    const gesture = swipe;
    reset();
    if (!gesture?.horizontal) return;
    const touch = Array.from(event.changedTouches).find(touch => touch.identifier === gesture.id);
    if (!touch) return;

    if (event.cancelable) event.preventDefault();
    const x = touch.clientX - gesture.x;
    const y = touch.clientY - gesture.y;
    if (
      Math.abs(x) < 48 ||
      Math.abs(x) < Math.abs(y) * 1.4 ||
      gesture.path !== currentPath() ||
      document.querySelector('[data-card-context-menu]')
    )
      return;

    const next = phoneTabs[phoneTabIndex(gesture.path) + (x < 0 ? 1 : -1)];
    if (next) location.hash = next.href;
  };

  root.addEventListener('touchstart', start, { passive: true });
  root.addEventListener('touchmove', move, { passive: false });
  root.addEventListener('touchend', end, { passive: false });
  root.addEventListener('touchcancel', reset);
  window.addEventListener('resize', reset);
  return () => {
    root.removeEventListener('touchstart', start);
    root.removeEventListener('touchmove', move);
    root.removeEventListener('touchend', end);
    root.removeEventListener('touchcancel', reset);
    window.removeEventListener('resize', reset);
  };
}
