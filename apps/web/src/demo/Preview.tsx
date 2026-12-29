import { useEffect, useMemo, useState } from 'react';
import { ApiProvider } from '../api/context.tsx';
import { demoApi, DemoWorld } from '../api/demo.ts';
import { GuestApp } from '../guest/GuestApp.tsx';
import { Join } from '../guest/Party.tsx';
import { LinksProvider, type Links } from '../ui/links.tsx';
import { VenueApp } from '../venue/VenueApp.tsx';
import { Stage } from './Stage.tsx';

let storage: Storage | null = null;
try {
  storage = window.localStorage;
} catch { /* blocked: the preview runs without memory */ }

/**
 * The whole product without a server: the guest app, the venue app, the page
 * friends see, and both apps side by side. They share one world in this browser.
 */
export function Preview({ start = '#/', exit }: { start?: string; /** Where "Back to the app" leads when that is another page. */ exit?: string }) {
  const [world] = useState(() => new DemoWorld(storage));
  const [path, setPath] = useState(start);
  const guest = useMemo(() => demoApi(world, 'guest'), [world]);
  const venue = useMemo(() => demoApi(world, 'venue'), [world]);
  const [, part, token] = path.split('/');
  const friend = useMemo(() => demoApi(world, 'guest'), [world, token]);

  // These links lead to other parts of this page, so nothing is loaded and nothing is lost.
  useEffect(() => {
    const follow = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.('a[href^="#/"]');
      if (!link) return;
      e.preventDefault();
      setPath(link.getAttribute('href')!);
    };
    document.addEventListener('click', follow);
    return () => document.removeEventListener('click', follow);
  }, []);
  // The tour can jump to tonight. Outside it there is no way to jump back, so the clock goes right again by itself.
  useEffect(() => {
    if (part === '' && Math.abs(world.now() - Date.now()) > 60_000) world.jumpTo(Date.now());
  }, [part, world]);

  const home = start === '#/tour' ? '#/tour' : '#/';
  const links = useMemo<Links>(() => ({
    guest: part === 'tour' ? exit ?? '#/' : home, venue: '#/venue-app', tour: '#/tour', legal: null, join: (t) => `#/join/${t}`, shareable: false,
  }), [part, exit, home]);
  return (
    <LinksProvider value={links}>
      {part === 'tour' ? <Stage world={world} /> : part === 'venue-app' ? <ApiProvider key="venue" api={venue}><VenueApp /></ApiProvider>
        : part === 'join' && token ? <ApiProvider key="friend" api={friend}><Join token={token} /></ApiProvider> : <ApiProvider key="guest" api={guest}><GuestApp /></ApiProvider>}
    </LinksProvider>
  );
}
