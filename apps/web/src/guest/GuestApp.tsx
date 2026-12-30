import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GuestProfile, Market } from '@sento/core';
import { useApi, useMarket, useReservations, useSession, useSessionAction, useVenue } from '../api/context.tsx';
import { useText } from '../i18n/index.tsx';
import { useArrive } from '../ui/arrive.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { AppFrame, Button, Empty, Loading } from '../ui/kit.tsx';
import { Wordmark } from '../ui/Logo.tsx';
import { Lost } from '../ui/Lost.tsx';
import { Safe } from '../ui/Safe.tsx';
import { Bookings, BookingScreen, Checkout, NoticeToasts } from './Booking.tsx';
import { ChangeScreen } from './Change.tsx';
import { Explore } from './Explore.tsx';
import { NavContext, useNavigation, type Route } from './nav.ts';
import { Onboarding } from './Onboarding.tsx';
import { SpotPicker, type Spot } from './Places.tsx';
import { PlanProvider, usePlan } from './plan.tsx';
import { Profile } from './Profile.tsx';
import { VenueScreen, type Viewing } from './VenueScreen.tsx';
import { Welcome } from './Welcome.tsx';

const TABS: { name: 'explore' | 'bookings' | 'profile'; icon: IconName }[] = [
  { name: 'explore', icon: 'table' }, { name: 'bookings', icon: 'ticket' }, { name: 'profile', icon: 'user' },
];

function Tabs({ route, go }: { route: Route; go: (r: Route) => void }) {
  const t = useText();
  const list = useReservations();
  const coming = list.data?.filter((r) => r.status === 'confirmed' || r.status === 'seated').length ?? 0;
  const active = route.name === 'booking' || route.name === 'change' ? 'bookings' : route.name === 'venue' ? 'explore' : route.name;
  return (
    <nav className="tabs" aria-label={t('tabs.label')}>
      <span className="tabs-mark" aria-hidden="true"><Wordmark size={25} /></span>
      {TABS.map((x) => (
        <button key={x.name} type="button" aria-current={active === x.name ? 'page' : undefined} onClick={() => go({ name: x.name })}>
          <Icon name={x.icon} size={23} /><span>{t(`tabs.${x.name}`)}</span>{x.name === 'bookings' && coming ? <i aria-hidden="true" /> : null}
        </button>
      ))}
    </nav>
  );
}

/** The bar half of the app is dark on purpose: people use it at night, in the street and at the counter. */
function Themed({ children, className, night }: { children: ReactNode; className: string; night?: boolean }) {
  return <AppFrame className={`guest ${className}`} mode={night ? 'night' : 'day'}>{children}</AppFrame>;
}

interface GuestAppProps {
  /** Tells the page around the app what the guest is looking at, and when the app turns dark. */
  onLook?: (look: Viewing) => void;
  onNight?: (night: boolean) => void;
}

/** The list stays mounted behind other screens, so Back returns to the same place in it. */
function Stage({ route, list: shown, children }: { route: Route; list: ReactNode; children: ReactNode }) {
  const screen = `${route.name}${'id' in route ? route.id : ''}`;
  const place = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement | null>(null);
  useArrive(route.name === 'explore' ? list : place, screen, card);
  return (
    <main>
      <div className="scroller" ref={list} tabIndex={-1} hidden={route.name !== 'explore'} onFocus={(e) => e.target.matches('button, a') && (card.current = e.target)}><Safe>{shown}</Safe></div>
      {route.name === 'explore' ? null : <div className="scroller" key={screen} ref={place} tabIndex={-1}><Safe>{children}</Safe></div>}
    </main>
  );
}

function Main({ profile, onLook, onNight }: GuestAppProps & { profile: GuestProfile }) {
  const t = useText();
  const api = useApi();
  const plan = usePlan();
  const nav = useNavigation(api.mode === 'live');
  const { route } = nav;
  const night = plan.kind === 'bar';
  useEffect(() => onNight?.(night), [night, onNight]);
  const tracked = { ...nav, go: (r: Route) => {
    if (r.name === 'venue') onLook?.({ venueId: r.id });
    nav.go(r);
  } };
  return (
    <Themed className="main" night={night}>
      <NavContext.Provider value={tracked}>
        <Lost>{route.name === 'bookings' || route.name === 'booking' ? null : <button type="button" className="text-link" onClick={() => nav.go({ name: 'bookings' })}>{t('lost.bookings')}</button>}</Lost>
        <Stage route={route} list={<Explore profile={profile} />}>
          {route.name === 'venue' ? <VenueScreen id={route.id} at={route.at} profile={profile} onLook={onLook} />
            : route.name === 'checkout' ? <Checkout id={route.id} profile={profile} />
              : route.name === 'booking' ? <BookingScreen id={route.id} profile={profile} />
                : route.name === 'change' ? <ChangeScreen id={route.id} profile={profile} onLook={onLook} />
                  : route.name === 'bookings' ? <Bookings /> : <Profile profile={profile} />}
        </Stage>
        {route.name === 'checkout' ? null : <Tabs route={route} go={tracked.go} />}
        <NoticeToasts />
      </NavContext.Provider>
    </Themed>
  );
}

/** Where somebody said they are before they had an account. It stays in this tab, and signing up does not ask again. */
const SPOT = 'sento.spot';
const readSpot = (): Spot | null => {
  try {
    return JSON.parse(sessionStorage.getItem(SPOT) ?? 'null') as Spot | null;
  } catch {
    return null;
  }
};
const keepSpot = (spot: Spot | null): void => {
  try {
    if (spot) sessionStorage.setItem(SPOT, JSON.stringify(spot));
    else sessionStorage.removeItem(SPOT);
  } catch { /* blocked: it lasts as long as the page does */ }
};

/** Without an account the list needs one answer: where they are. */
function Where({ onPick }: { onPick: (spot: Spot) => void }) {
  const t = useText();
  const [spot, setSpot] = useState<Spot | null>(null);
  return (
    <div className="onboarding">
      <div className="onboarding-body"><h1>{t('visitor.where')}</h1><p>{t('visitor.where_text')}</p>
        <SpotPicker label={t('visitor.where')} value={spot} onChange={({ at, label }) => setSpot({ at, label })} /></div>
      <footer><Button wide disabled={!spot} onClick={() => onPick(spot!)}>{t('start.finish')}</Button></footer>
    </div>
  );
}

/** A bar has to know how old somebody is before they see anything of it. */
function Door({ id, at, onJoin }: { id: string; at?: number; onJoin: () => void }) {
  const t = useText();
  const venue = useVenue(id);
  return venue.data?.kind === 'bar' && venue.data.entryAge > 0
    ? <Empty title={t('visitor.bar')} action={<Button onClick={onJoin}>{t('visitor.up')}</Button>}>{t('gate.visitor', { age: venue.data.entryAge })}</Empty>
    : <VenueScreen id={id} at={at} profile={null} onJoin={onJoin} />;
}

/**
 * Somebody without an account: curious, or here from a restaurant's website, a code on its door or a
 * friend. They may see everything but bars. We ask who they are when they want a table, and then they
 * come back to where they were.
 */
function Visitor({ market, spot, onSpot, onJoin, onNight }: { market: Market; spot: Spot | null; onSpot: (spot: Spot) => void; onJoin: () => void; onNight?: (night: boolean) => void }) {
  const t = useText();
  const plan = usePlan();
  const browser = useNavigation(true);
  const nav = useMemo(() => ({ ...browser, go: (r: Route) => (r.name === 'explore' || r.name === 'venue' ? browser.go(r) : onJoin()) }), [browser, onJoin]);
  const { route } = nav;
  const at = route.name === 'venue' ? route : null;
  const night = !at && plan.kind === 'bar';
  useEffect(() => onNight?.(night), [night, onNight]);
  const profile: GuestProfile | null = spot && {
    name: '', email: '', emailConfirmed: false, birthDate: null, tastes: [], drinks: [], moods: [], diets: [], drinksAlcohol: null,
    marketId: market.id, home: spot.at, homeLabel: spot.label, onboarded: false,
  };
  return (
    <Themed className="visitor" night={night}>
      <NavContext.Provider value={nav}>
        <Lost />
        <header><Wordmark size={26} /><p>{t('visitor.about')}</p><button type="button" className="text-link" onClick={onJoin}>{t('visitor.in')}</button></header>
        <Stage route={at ?? { name: 'explore' }} list={profile ? <Explore profile={profile} visitor={{ move: onSpot, join: onJoin }} /> : at ? null : <Where onPick={onSpot} />}>
          {at ? <Door id={at.id} at={at.at} onJoin={onJoin} /> : null}
        </Stage>
      </NavContext.Provider>
    </Themed>
  );
}

/** Who looks around in the preview: somebody who has said already what they like. There, nobody has to sign up for a table either. */
const SAM: Partial<GuestProfile> = {
  birthDate: '1998-04-12', tastes: ['steak', 'seafood'], drinks: ['negroni'], moods: ['live_music'], drinksAlcohol: true,
  home: { lat: 52.3683, lng: 4.8903 }, homeLabel: 'Jordaan, Amsterdam', onboarded: true,
};

export function GuestApp({ onLook, onNight }: GuestAppProps) {
  const t = useText();
  const session = useSession();
  const profile = session.data?.profile;
  const market = useMarket(profile?.marketId ?? 'nl');
  const [night, setNight] = useState(false);
  const live = useApi().mode === 'live';
  const sam = useSessionAction(async (api) => (await api.signInWithGoogle(), api.saveProfile(SAM)));
  const [spot, setSpot] = useState(readSpot);
  // Whoever follows a link to one place, or was looking around before a reload, goes on with that.
  const [looking, setLooking] = useState(() => live && (spot !== null || location.pathname.startsWith('/venue/')));
  useEffect(() => onNight?.(night), [night, onNight]);
  useEffect(() => {
    if (profile?.onboarded) keepSpot(null);
  }, [profile?.onboarded]);
  if (session.isLoadingError) return <Themed className="center"><Empty title={t('error.load')} action={<Button onClick={() => session.refetch()}>{t('kit.again')}</Button>} /></Themed>;
  if (session.isPending || !market) return <Themed className="center"><Loading /></Themed>;
  const look = () => {
    // An address that is only for somebody with an account says nothing to a visitor.
    if (!location.pathname.startsWith('/venue/')) history.replaceState(null, '', '/');
    setLooking(true);
  };
  // One plan for all of them, so the evening that somebody chose is still there after they have signed up.
  return (
    <PlanProvider key={market.id} market={market}>
      {profile?.onboarded ? <Main profile={profile} onLook={onLook} onNight={onNight} />
        : profile ? <Themed className="is-onboarding" night={night}><Onboarding profile={profile} market={market} from={spot} onMode={setNight} /></Themed>
          : looking ? <Visitor market={market} spot={spot} onSpot={(to) => (keepSpot(to), setSpot(to))} onJoin={() => setLooking(false)} onNight={onNight} />
            : <Themed className="is-welcome"><Welcome onLook={live ? look : () => sam.mutate(undefined)} /></Themed>}
    </PlanProvider>
  );
}
