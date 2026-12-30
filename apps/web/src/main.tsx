import { lazy, StrictMode, Suspense, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { ApiProvider } from './api/context.tsx';
import { httpApi } from './api/http.ts';
import { dressForVenues, watchForInstall } from './api/install.ts';
import { watchForProblems } from './api/problems.ts';
import { loadSettings, settings } from './api/settings.ts';
import './fonts.css';
import { approvePayment } from './guest/CardForm.tsx';
import { setAddresses } from './map/address.ts';
import { setTileServer } from './map/CountryMap.tsx';
import './styles/app.css';
import './styles/page.css';
import { Safe } from './ui/Safe.tsx';

const base = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
const api = httpApi({ base, approve: approvePayment });
watchForProblems((problem) => void fetch(`${base}/v1/problems`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(problem), keepalive: true }).catch(() => {}));

// Several small apps, one address. Nobody downloads the ones they do not use.
// The link in a mail for a new password has its secret behind a #, where no server sees it.
const [, part, token = location.hash.slice(1)] = location.pathname.split('/');
if (part === 'venue-app') dressForVenues();
watchForInstall();
const load = (): Promise<ComponentType> => {
  switch (part) {
    case 'venue-app': return import('./venue/VenueApp.tsx').then((m) => () => <m.VenueApp />);
    case 'join': return import('./guest/Party.tsx').then((m) => () => <m.Join token={token} />);
    case 'reset': return import('./guest/Welcome.tsx').then((m) => () => <m.ResetPassword token={token} />);
    case 'privacy': case 'terms': case 'accessibility': return import('./guest/Legal.tsx').then((m) => () => <m.Legal page={part} />);
    case 'tour': return import('./demo/tour.ts').then((m) => () => <m.Preview start="#/tour" exit="/" />);
    default: return import('./guest/GuestApp.tsx').then((m) => () => <m.GuestApp />);
  }
};
const Part = lazy(() => load().then((component) => ({ default: component })));

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Three tries, then on without: the screens say themselves what does not work. */
async function ready(): Promise<void> {
  for (const wait of [0, 1500, 4000]) {
    await pause(wait);
    try {
      return await loadSettings(base);
    } catch { /* once more */ }
  }
}

void (part === 'tour' ? Promise.resolve() : ready()).then(() => {
  setTileServer(settings.mapTiles);
  setAddresses(settings.addresses);
  createRoot(document.getElementById('root')!).render(<StrictMode><Safe whole><ApiProvider api={api}><Suspense><Part /></Suspense></ApiProvider></Safe></StrictMode>);
});
