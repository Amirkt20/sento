import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type Route =
  | { name: 'explore' }
  | { name: 'bookings' }
  | { name: 'profile' }
  | { name: 'venue'; id: string; at?: number }
  | { name: 'checkout'; id: string }
  | { name: 'booking'; id: string }
  | { name: 'change'; id: string };

const toPath = (r: Route): string => {
  switch (r.name) {
    case 'explore': return '/';
    case 'venue': return `/venue/${r.id}`;
    case 'checkout': return `/checkout/${r.id}`;
    case 'booking': return `/booking/${r.id}`;
    case 'change': return `/booking/${r.id}/change`;
    default: return `/${r.name}`;
  }
};
const fromPath = (path: string): Route => {
  const [, name, id, more] = path.split('/');
  if (name === 'booking' && id && more === 'change') return { name: 'change', id };
  if ((name === 'venue' || name === 'checkout' || name === 'booking') && id) return { name, id };
  if (name === 'bookings' || name === 'profile') return { name };
  return { name: 'explore' };
};

export interface Nav {
  route: Route;
  go: (route: Route) => void;
  /** Swap the current screen, so Back skips it (after paying, say). */
  swap: (route: Route) => void;
  back: () => void;
}

/** In the browser every screen has its own address. In the demo the phone keeps its history to itself. */
export function useNavigation(useBrowser: boolean): Nav {
  const [stack, setStack] = useState<Route[]>(() => [useBrowser ? fromPath(location.pathname) : { name: 'explore' }]);
  useEffect(() => {
    if (!useBrowser) return;
    const pop = () => setStack([fromPath(location.pathname)]);
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, [useBrowser]);
  const go = useCallback((r: Route) => {
    if (useBrowser) history.pushState(null, '', toPath(r));
    setStack((s) => (r.name === 'explore' || r.name === 'bookings' || r.name === 'profile' ? [r] : [...s, r]));
  }, [useBrowser]);
  const swap = useCallback((r: Route) => {
    if (useBrowser) history.replaceState(null, '', toPath(r));
    setStack((s) => [...s.slice(0, -1), r]);
  }, [useBrowser]);
  const back = useCallback(() => {
    if (useBrowser && history.length > 1) history.back();
    else setStack((s) => (s.length > 1 ? s.slice(0, -1) : [{ name: 'explore' }]));
  }, [useBrowser]);
  return useMemo(() => ({ route: stack.at(-1)!, go, swap, back }), [stack, go, swap, back]);
}

export const NavContext = createContext<Nav | null>(null);
export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error('NavContext is missing');
  return nav;
}
