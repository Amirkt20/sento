import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GuestProfile } from '@sento/core';
import { useApi, useMarket, useReservations, useSession, useVenue } from '../api/context.tsx';
import { useText } from '../i18n/index.tsx';
import { useArrive } from '../ui/arrive.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { AppFrame, Button, Empty, Loading } from '../ui/kit.tsx';
import { Wordmark } from '../ui/Logo.tsx';
import { Safe } from '../ui/Safe.tsx';
import { Bookings, BookingScreen, Checkout, NoticeToasts } from './Booking.tsx';
import { ChangeScreen } from './Change.tsx';
import { Explore } from './Explore.tsx';
import { NavContext, useNavigation, type Route } from './nav.ts';
import { Onboarding } from './Onboarding.tsx';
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

function Main({ profile, onLook, onNight }: GuestAppProps & { profile: GuestProfile }) {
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
  const screen = `${route.name}${'id' in route ? route.id : ''}`;
  const place = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLElement | null>(null);
  useArrive(route.name === 'explore' ? list : place, screen, card);
  return (
    <Themed className="main" night={night}>
      <NavContext.Provider value={tracked}>
        <main>
          {/* The list stays mounted behind other screens, so Back returns to the same place in it. */}
          <div className="scroller" ref={list} tabIndex={-1} hidden={route.name !== 'explore'} onFocus={(e) => e.target.matches('button, a') && (card.current = e.target)}><Safe><Explore profile={profile} /></Safe></div>
          {route.name === 'explore' ? null : (
            <div className="scroller" key={screen} ref={place} tabIndex={-1}>
              <Safe>
                {route.name === 'venue' ? <VenueScreen id={route.id} at={route.at} profile={profile} onLook={onLook} />
                  : route.name === 'checkout' ? <Checkout id={route.id} profile={profile} />
                    : route.name === 'booking' ? <BookingScreen id={route.id} profile={profile} />
                      : route.name === 'change' ? <ChangeScreen id={route.id} profile={profile} onLook={onLook} />
                      : route.name === 'bookings' ? <Bookings /> : <Profile profile={profile} />}
              </Safe>
            </div>
          )}
        </main>
        {route.name === 'checkout' ? null : <Tabs route={route} go={tracked.go} />}
        <NoticeToasts />
      </NavContext.Provider>
    </Themed>
  );
}

/**
 * Somebody with a link to one place: from its website, from a code on the door,
 * from a friend. They may look around first. We ask who they are when they want
 * a table, and then they come back to this page.
 */
function Visitor({ id, onJoin }: { id: string; onJoin: () => void }) {
  const t = useText();
  const venue = useVenue(id);
  const nav = useMemo(() => ({ route: { name: 'venue' as const, id }, go: onJoin, swap: onJoin, back: onJoin }), [id, onJoin]);
  if (venue.isPending) return <Themed className="center"><Loading /></Themed>;
  // A bar has to know how old somebody is before they see anything.
  if (venue.isError || venue.data.entryAge > 0) return <Themed className="is-welcome"><Welcome /></Themed>;
  return (
    <Themed className="visitor">
      <NavContext.Provider value={nav}>
        <header><Wordmark size={26} /><p>{t('visitor.about')}</p><button type="button" className="text-link" onClick={onJoin}>{t('visitor.in')}</button></header>
        <main><div className="scroller"><VenueScreen id={id} profile={null} onJoin={onJoin} /></div></main>
      </NavContext.Provider>
    </Themed>
  );
}

export function GuestApp({ onLook, onNight }: GuestAppProps) {
  const t = useText();
  const session = useSession();
  const profile = session.data?.profile;
  const market = useMarket(profile?.marketId ?? 'nl');
  const [night, setNight] = useState(false);
  const [joining, setJoining] = useState(false);
  const api = useApi();
  useEffect(() => onNight?.(night), [night, onNight]);
  if (session.isError) return <Themed className="center"><Empty title={t('error.load')} action={<Button onClick={() => session.refetch()}>{t('kit.again')}</Button>} /></Themed>;
  if (session.isPending || !market) return <Themed className="center"><Loading /></Themed>;
  if (!profile) {
    const [, what, id] = location.pathname.split('/');
    return api.mode === 'live' && what === 'venue' && id && !joining
      ? <PlanProvider market={market}><Visitor id={id} onJoin={() => setJoining(true)} /></PlanProvider>
      : <Themed className="is-welcome"><Welcome /></Themed>;
  }
  if (!profile.onboarded) return <Themed className="is-onboarding" night={night}><Onboarding profile={profile} market={market} onMode={setNight} /></Themed>;
  return <PlanProvider key={market.id} market={market}><Main profile={profile} onLook={onLook} onNight={onNight} /></PlanProvider>;
}
