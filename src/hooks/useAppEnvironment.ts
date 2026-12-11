import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { focusTarget, textEditor } from '~/lib/keyboard-navigation';

export function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);

  useEffect(() => {
    const connect = () => setOnline(true);
    const disconnect = () => setOnline(false);
    window.addEventListener('online', connect);
    window.addEventListener('offline', disconnect);
    return () => {
      window.removeEventListener('online', connect);
      window.removeEventListener('offline', disconnect);
    };
  }, []);

  return online;
}

const searchRoute = (path: string) => path.split('?')[0] === '/search';
const focusSearch = () => {
  const field = document.getElementById('anime-search');
  if (field && !field.closest('[hidden],[inert]')) focusTarget(field, true);
};

export function useAppEnvironment(path: string) {
  const online = useOnline();
  const pendingSearchFocus = useRef(false);

  useLayoutEffect(() => {
    if (!pendingSearchFocus.current) return;
    pendingSearchFocus.current = false;
    if (searchRoute(path)) focusSearch();
  }, [path]);

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        textEditor(event.target)
      )
        return;

      const search =
        event.ctrlKey || event.metaKey
          ? event.key === 'k'
          : (event.key === '/' || event.code === 'Slash') &&
            !(event.target instanceof Element && event.target.closest('select'));
      if (!search) return;

      event.preventDefault();
      document.documentElement.dataset.inputMode = 'keyboard';
      if (searchRoute(path)) focusSearch();
      else {
        pendingSearchFocus.current = true;
        location.hash = '/search';
      }
    };

    window.addEventListener('keydown', keyboard);

    return () => window.removeEventListener('keydown', keyboard);
  }, [path]);

  return online;
}
