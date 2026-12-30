import { useEffect, useRef, type RefObject } from 'react';
import { BRAND } from '@sento/core';
import { useApi } from '../api/context.tsx';

/**
 * A browser that opens a page starts reading at the top of it. Here only a part of the page
 * changes, and whoever cannot see that would still be on a button that is gone. So put
 * them at the heading of what is new. `screen` names it; the first one needs no help.
 * `back` is where they were when they left this screen, if it is still there.
 */
export function useArrive(place: RefObject<HTMLElement | null>, screen: string, back?: RefObject<HTMLElement | null>): void {
  const before = useRef(screen);
  useEffect(() => {
    if (before.current === screen) return;
    before.current = screen;
    const here = place.current;
    const now = document.activeElement;
    // On the tour two apps share the page. Never take somebody away from the other one.
    if (!here || (now && now !== document.body && !here.closest('.app')?.contains(now))) return;
    if (back?.current && here.contains(back.current)) return back.current.focus({ preventScroll: true });
    const land = () => {
      const heading = here.querySelector<HTMLElement>('h1, h2');
      if (!heading) return false;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      return true;
    };
    if (land()) return;
    // Still loading. Wait here, unless they go somewhere else themselves.
    here.focus({ preventScroll: true });
    const watch = new MutationObserver(() => {
      if (document.activeElement !== here || land()) watch.disconnect();
    });
    watch.observe(here, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [place, screen, back]);
}

/** What the browser's tab and its history say. In the preview the page has a name of its own. */
export function useTitle(title: string | undefined): void {
  const live = useApi().mode === 'live';
  useEffect(() => {
    if (!live || !title) return;
    document.title = `${title} (${BRAND.name})`;
    return () => void (document.title = BRAND.name);
  }, [live, title]);
}
