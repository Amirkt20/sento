import { useEffect, useRef, useState } from 'react';
import {
  BRAND, canJoin, DRINKS, isRegistration, MOODS, TASTES, toLocal, type Contact, type Drink, type Floor, type LatLng, type Market, type Mood, type NewVenue, type Taste, type VenueKind, type VenueRole,
} from '@sento/core';
import { makeFloors, TEMPLATES, type TemplateName } from '@sento/seed';
import { useAction, useApi, useMarkets, useLive, useSession, useVenueAdmin } from '../api/context.tsx';
import { keep, kept } from '../api/kept.ts';
import { FloorEditor } from '../floor/FloorEditor.tsx';
import { FixtureArt, Room, TableArt } from '../floor/FloorPlan.tsx';
import { toggled } from '../guest/Onboarding.tsx';
import { SpotPicker, type Spot } from '../guest/Places.tsx';
import type { Viewing } from '../guest/VenueScreen.tsx';
import { Welcome } from '../guest/Welcome.tsx';
import { useLanguage } from '../i18n/index.tsx';
import { doorAt, type Door } from '../map/address.ts';
import { useArrive, useTitle } from '../ui/arrive.ts';
import { Icon, type IconName } from '../ui/Icon.tsx';
import { AppFrame, Button, Chip, Empty, Field, Loading, Segmented, Switch, useRun, useSay } from '../ui/kit.tsx';
import { useLinks } from '../ui/links.tsx';
import { Mark } from '../ui/Logo.tsx';
import { Lost } from '../ui/Lost.tsx';
import { Safe } from '../ui/Safe.tsx';
import { ContactFields, goodContact, NO_CONTACT } from './Contact.tsx';
import { Numbers } from './Numbers.tsx';
import { ToCheck } from './ToCheck.tsx';
import { InsightsTab, MenuTab, OffersTab, PlanTab, SettingsTab } from './Tabs.tsx';
import { Tonight } from './Tonight.tsx';

type Tab = 'tonight' | 'plan' | 'menu' | 'offers' | 'settings' | 'insights';
/** The last two are for whoever runs the site. */
type Page = Tab | 'new' | 'check' | 'numbers';
const isTab = (page: Page): page is Tab => page !== 'new' && page !== 'check' && page !== 'numbers';
const EDITORS: VenueRole[] = ['manager', 'owner'];
/** `for` is who may open it. The server checks the same thing; this only keeps closed doors out of sight. */
const TABS: { name: Tab; icon: IconName; for: VenueRole[] }[] = [
  { name: 'tonight', icon: 'table', for: ['host', 'manager', 'owner'] }, { name: 'plan', icon: 'edit', for: EDITORS }, { name: 'menu', icon: 'list', for: EDITORS },
  { name: 'offers', icon: 'gift', for: EDITORS }, { name: 'settings', icon: 'gear', for: ['owner'] }, { name: 'insights', icon: 'chart', for: EDITORS },
];

function RoomThumb({ floor }: { floor: Floor }) {
  return (
    <svg viewBox={`0 0 ${floor.width} ${floor.height}`} aria-hidden="true"><Room floor={{ ...floor, fixtures: [] }}>
      {floor.fixtures.map((x) => <g key={x.id} transform={`translate(${x.x} ${x.y}) rotate(${x.rot})`}><FixtureArt item={x} /></g>)}
      {floor.tables.map((x) => <g key={x.id} transform={`translate(${x.x} ${x.y})`}><TableArt table={x} look="free" label={false} /></g>)}
    </Room></svg>
  );
}

/** List a new place: what it is, how it serves, then a plan to start drawing from. */
function NewVenueForm({ market, onDone, onCancel }: { market: Market; onDone: (id: string) => void; onCancel: () => void }) {
  const { t } = useLanguage();
  const { mode } = useApi();
  const say = useSay();
  const [busy, run] = useRun();
  const [step, setStep] = useState<'about' | 'plan'>('about');
  const [name, setName] = useState('');
  const [spot, setSpot] = useState<(Spot & { area: string; town: string }) | null>(null);
  const [contact, setContact] = useState<Contact>(NO_CONTACT);
  const turn = useRef(0);
  /** What they searched for has the address in it. For a tap on the map we look up the nearest door. */
  const setDoor = async (at: LatLng, known?: Door | null) => {
    const mine = ++turn.current;
    const door = known ?? await doorAt(at);
    if (door && mine === turn.current) setContact((c) => ({ ...c, ...door }));
  };
  const [registration, setRegistration] = useState('');
  const [kind, setKind] = useState<VenueKind>('restaurant');
  const [counter, setCounter] = useState(false);
  const [tastes, setTastes] = useState<Taste[]>([]);
  const [drinks, setDrinks] = useState<Drink[]>([]);
  const [moods, setMoods] = useState<Mood[]>([]);
  const [prefix] = useState(() => `${market.region}_n${Math.random().toString(36).slice(2, 8)}`);
  const [template, setTemplate] = useState<TemplateName>('bistro');
  const [base, setBase] = useState<Floor[]>(() => makeFloors('bistro', prefix));
  const [floors, setFloors] = useState<Floor[]>(base);
  const create = useAction((a, input: NewVenue) => a.createVenue(input), ['session', 'discover']);
  const allowed = canJoin({ tableService: true, counterService: counter });
  const known = isRegistration(registration, market.country);
  const pickKind = (k: VenueKind) => {
    setKind(k);
    choose(k === 'bar' ? 'lounge' : 'bistro');
  };
  const choose = (x: TemplateName) => {
    const made = makeFloors(x, prefix);
    setTemplate(x);
    setBase(made);
    setFloors(made);
  };
  const page = useRef<HTMLDivElement>(null);
  useArrive(page, step);
  const ready = name.trim() && spot?.area.trim() && known && allowed && goodContact(contact, market) && (kind === 'bar' ? drinks.length > 0 : tastes.length > 0);
  return (
    <div className="edit-page new-venue" ref={page} tabIndex={-1}>
      <h2>{t(step === 'about' ? 'new.title' : 'new.plan')}</h2>
      {step === 'about' ? (
        <>
          <Segmented label={t('new.kind')} value={kind} onChange={pickKind} options={[{ value: 'restaurant', label: t('new.restaurant'), icon: 'plate' }, { value: 'bar', label: t('new.bar'), icon: 'glass' }]} />
          <Field label={t('new.name')}>{(id) => <input id={id} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />}</Field>
          <h3>{t('new.where')}</h3><p className="hint">{t('new.where_hint')}</p>
          <SpotPicker say="new.door" label={t('new.where')} value={spot} onChange={({ door, ...s }) => (setSpot({ ...s, area: s.area || s.town }), void setDoor(s.at, door))} />
          {spot ? <Field label={t('new.area')} hint={t('new.area_hint')}>{(id) => <input id={id} value={spot.area} maxLength={40} onChange={(e) => setSpot({ ...spot, area: e.target.value })} />}</Field> : null}
          <ContactFields value={contact} market={market} onChange={setContact} />
          <Field label={t('new.registration')} hint={t('new.registration_hint')} error={registration.trim().length >= 8 && !known ? t('error.registration') : null}>
            {(id) => <input id={id} inputMode="numeric" autoComplete="off" maxLength={12} value={registration} onChange={(e) => setRegistration(e.target.value)} />}</Field>
          <Switch on={counter} onChange={setCounter} label={t('new.counter')} />
          {allowed ? null : <p className="notice-box" role="alert">{t('error.not_table_service')}</p>}
          <h3>{t(kind === 'bar' ? 'filter.drinks' : 'filter.food')}</h3>
          <div className="chips">{kind === 'bar' ? DRINKS.map((x) => <Chip key={x} on={drinks.includes(x)} onClick={() => setDrinks(toggled(drinks, x))}>{t(`drink.${x}`)}</Chip>) : TASTES.map((x) => <Chip key={x} on={tastes.includes(x)} onClick={() => setTastes(toggled(tastes, x))}>{t(`taste.${x}`)}</Chip>)}</div>
          {kind === 'bar' ? <><h3>{t('filter.mood')}</h3><div className="chips">{MOODS.map((x) => <Chip key={x} on={moods.includes(x)} onClick={() => setMoods(toggled(moods, x))}>{t(`mood.${x}`)}</Chip>)}</div></> : null}
          <h3>{t('new.template')}</h3>
          <div className="templates">{TEMPLATES.filter((x) => x.kind === kind || x.kind === 'both').map((x) => <button key={x.name} type="button" aria-pressed={x.name === template} onClick={() => choose(x.name)}><RoomThumb floor={makeFloors(x.name, `p${x.name}`)[0]!} /><span>{t(`template.${x.name}`)}</span></button>)}</div>
          <div className="two-buttons"><Button kind="line" onClick={onCancel}>{t('kit.cancel')}</Button><Button disabled={!ready} onClick={() => setStep('plan')}>{t('start.next')}</Button></div>
        </>
      ) : (
        <>
          <FloorEditor floors={base} market={market} idPrefix={prefix} scene={{ bar: kind === 'bar', high: moods.includes('rooftop'), surface: kind === 'bar' ? 'walnut' : 'oak', location: spot?.at }} onChange={setFloors} />
          <div className="two-buttons"><Button kind="line" onClick={() => (setBase(floors), setStep('about'))}>{t('kit.back')}</Button>
            <Button busy={busy} onClick={() => run(async () => {
              const v = await create.mutateAsync({
                name: name.trim(), area: spot!.area.trim(), town: spot!.town, location: spot!.at, contact, registration: registration.trim(), kind, marketId: market.id,
                tastes, drinks, moods, tableService: true, counterService: counter, floors,
              });
              say(t(mode === 'live' ? 'new.review' : 'new.done', { name: v.name }), 'good');
              onDone(v.id);
            })}>{t('new.open')}</Button></div>
        </>
      )}
    </div>
  );
}

function Console({ venueId, role, tab, focus }: { venueId: string; role: VenueRole; tab: Tab; focus: Viewing | null }) {
  const { t } = useLanguage();
  const venue = useVenueAdmin(venueId);
  const markets = useMarkets().data;
  if (venue.isLoadingError) return <Empty title={t('error.load')} action={<Button onClick={() => venue.refetch()}>{t('kit.again')}</Button>} />;
  const v = venue.data;
  const market = markets?.find((c) => c.id === v?.marketId);
  if (!v || !market) return <Loading />;
  const props = { venue: v, market };
  return tab === 'tonight' ? <Tonight key={v.id} {...props} mayClose={role !== 'host'} focus={focus} /> : tab === 'plan' ? <PlanTab {...props} /> : tab === 'menu' ? <MenuTab key={v.id} {...props} />
    : tab === 'offers' ? <OffersTab key={v.id} {...props} /> : tab === 'settings' ? <SettingsTab key={v.id} {...props} /> : <InsightsTab {...props} />;
}

/** A new booking is news wherever the host is in the app. */
function BookingToasts() {
  const { t, f } = useLanguage();
  const api = useApi();
  const say = useSay();
  const markets = useMarkets().data ?? [];
  useLive((e) => {
    if (e.type !== 'booked' && e.type !== 'moved') return;
    const market = markets.find((c) => e.venueId.startsWith(`${c.region}_`));
    if (market) say(t(e.type === 'booked' ? 'host.new' : 'host.moved', { name: e.guestName, n: e.party, table: e.tableLabel, time: f.time(e.startsAt, market), day: f.day(toLocal(e.startsAt, market.timeZone).date, toLocal(api.now(), market.timeZone).date) }), 'good');
  });
  return null;
}

export function VenueApp({ follow }: { follow?: Viewing | null }) {
  const { t, f } = useLanguage();
  const api = useApi();
  const links = useLinks();
  const session = useSession();
  const markets = useMarkets().data ?? [];
  const venues = session.data?.venues ?? [];
  // Somebody with several places comes back to the one they were looking at.
  const real = api.mode === 'live';
  const [chosen, setChosen] = useState<string | null>(() => (real ? kept<string>('place')?.what ?? null : null));
  useEffect(() => {
    if (real && chosen) keep('place', chosen);
  }, [real, chosen]);
  const [wanted, setPage] = useState<Page>('tonight');
  // In the demo this side opens whatever venue the guest is looking at.
  useEffect(() => {
    if (follow?.venueId) {
      setChosen(follow.venueId);
      setPage((p) => (p === 'new' ? 'tonight' : p));
    }
  }, [follow?.venueId]);
  const current = venues.find((v) => v.id === chosen) ?? venues[0];
  const venueId = current?.id;
  const operator = session.data?.operator ?? false;
  const tabs = TABS.filter((x) => !current || x.for.includes(current.role));
  const page: Page = wanted === 'new' || (operator && !isTab(wanted)) || tabs.some((x) => x.name === wanted) ? wanted : 'tonight';
  useTitle(page === 'new' ? t('new.title') : page === 'check' ? t('check.tab') : page === 'numbers' ? t('numbers.tab') : current ? f.parts(t(`host.tab_${page}`), current.name) : undefined);
  if (api.mode === 'live' && session.data === null) return <AppFrame className="guest is-welcome" mode="day"><Welcome host /></AppFrame>;
  if (session.isLoadingError) return <AppFrame className="host center" mode="day"><Empty title={t('error.load')} action={<Button onClick={() => session.refetch()}>{t('kit.again')}</Button>} /></AppFrame>;
  const several = markets.length > 1;
  const options = (list: typeof venues) => list.map((v) => <option key={v.id} value={v.id}>{v.name}</option>);
  return (
    <AppFrame className="host" mode="day">
      <Lost />
      <header className="host-head">
        <span className="host-mark"><Mark size={26} /></span>
        <label className="host-venue"><span className="sr">{t('host.venue')}</span>
          <select value={page === 'new' ? '' : venueId ?? ''} onChange={(e) => (setChosen(e.target.value), setPage((p) => (isTab(p) ? p : 'tonight')))}>
            {page === 'new' ? <option value="">{t('new.title')}</option> : null}
            {several ? markets.map((c) => <optgroup key={c.id} label={c.name}>{options(venues.filter((v) => v.id.startsWith(`${c.region}_`)))}</optgroup>) : options(venues)}
          </select><Icon name="down" size={15} />
        </label>
        {markets.length ? <Button kind="text" icon="plus" onClick={() => setPage('new')}>{t('new.add')}</Button> : null}
        {follow === undefined ? <a className="button text" href={links.guest}><Icon name="user" size={18} /><span>{t('host.guest_app')}</span></a> : null}
      </header>
      <nav className="host-tabs" aria-label={t('host.sections')}>
        {tabs.map((x) => <button key={x.name} type="button" aria-current={page === x.name ? 'page' : undefined} onClick={() => setPage(x.name)}><Icon name={x.icon} size={19} /><span>{t(`host.tab_${x.name}`)}</span></button>)}
        {operator ? <button type="button" aria-current={page === 'check' ? 'page' : undefined} onClick={() => setPage('check')}><Icon name="check" size={19} /><span>{t('check.tab')}</span></button> : null}
        {operator ? <button type="button" aria-current={page === 'numbers' ? 'page' : undefined} onClick={() => setPage('numbers')}><Icon name="globe" size={19} /><span>{t('numbers.tab')}</span></button> : null}
      </nav>
      {/* Figures have nothing to press, so without a stop of its own the keyboard could not scroll them. */}
      <main className="scroller" tabIndex={page === 'insights' || page === 'numbers' ? 0 : undefined} key={isTab(page) ? `${page}${venueId}` : page}>
        {/* What everybody can see from the bar at the top. */}
        <h1 className="sr">{current?.name ?? BRAND.name}</h1>
        {isTab(page) ? <h2 className="sr">{t(`host.tab_${page}`)}</h2> : null}
        {current && current.state !== 'open' && isTab(page) ? <p className="notice-box in-review"><Icon name="clock" size={20} /><span>{t(current.state === 'new' ? 'host.in_review' : current.state === 'offline' ? 'host.offline' : 'host.declined')}</span></p> : null}
        {session.isPending || !markets.length ? <Loading /> : page === 'check' && api.real ? <ToCheck real={api.real} /> : page === 'numbers' && api.real ? <Numbers real={api.real} />
          : page === 'new' ? <NewVenueForm market={markets[0]!} onCancel={() => setPage('tonight')} onDone={(id) => (setChosen(id), setPage('tonight'))} />
            : venueId ? <Safe><Console venueId={venueId} role={current!.role} tab={page as Tab} focus={follow?.venueId === venueId ? follow! : null} /></Safe>
              : <Empty title={t('host.none')} action={<Button onClick={() => setPage('new')}>{t('new.add')}</Button>}>{t('host.none_text')}</Empty>}
      </main>
      <BookingToasts />
    </AppFrame>
  );
}
