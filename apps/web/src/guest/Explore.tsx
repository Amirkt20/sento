import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  addDays, alongRoads, BOOK_DAYS, currencyDigits, DIETS, distanceMetres, DRINKS, middleOf, minutesOf, MOODS, readWish, SLOT_MINUTES, splitPlace, surprise, TASTES, toInstant, townCounts, travel,
  VENUE_FEATURES,
  type AlcoholAccess, type Diet, type DiscoverQuery, type Drink, type GuestProfile, type LatLng, type Mood, type Reason, type SortKey, type Taste,
  type VenueCard, type VenueFeature, type VenueKind,
} from '@sento/core';
import { useDiscover, useOverview, useSessionAction } from '../api/context.tsx';
import { Candle, Dish, Glass, VenueTable } from '../art/Tabletop.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { places } from '../map/atlas.ts';
import { CountryMap, type Look } from '../map/CountryMap.tsx';
import { glide } from '../ui/calm.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chip, Empty, IconButton, Loading, Segmented, Sheet, Stepper, Switch, useSay } from '../ui/kit.tsx';
import { useNav } from './nav.ts';
import { toggled } from './Onboarding.tsx';
import { Friends, nameSpot, SpotPicker, type Spot } from './Places.tsx';
import { PARTY_MAX, usePlan } from './plan.tsx';
import { SaveButton, useSaved } from './Saved.tsx';

interface Filters {
  tastes: Taste[];
  drinks: Drink[];
  moods: Mood[];
  diets: Diet[];
  features: VenueFeature[];
  maxPrice: number | null;
  offersOnly: boolean;
  openOnly: boolean;
  sunny: boolean;
  /** Only what this guest has saved, wherever it is. */
  saved: boolean;
  /** In kilometres. Undefined lets the app decide, null is the whole country. */
  within: number | null | undefined;
  name: string;
}
const NO_FILTERS: Filters = { tastes: [], drinks: [], moods: [], diets: [], features: [], maxPrice: null, offersOnly: false, openOnly: false, sunny: false, saved: false, within: undefined, name: '' };
const SORTS: SortKey[] = ['match', 'near', 'rating_desc', 'rating_asc', 'price_asc', 'price_desc'];

/** The guest's favourite plates on a cloth. Switching to bars pulls the cloth away. */
function Cloth({ kind, profile }: { kind: VenueKind; profile: GuestProfile }) {
  const plates = [...profile.tastes, 'pasta', 'sushi'].slice(0, 2) as Taste[];
  const glasses = [...profile.drinks, 'negroni', 'zero'].slice(0, 2) as Drink[];
  return (
    <div className="cloth" data-kind={kind} aria-hidden="true">
      <div className="cloth-day"><svg viewBox="0 0 200 200"><Dish kind={plates[0]!} x={132} y={62} r={74} turn={-10} /><Dish kind={plates[1]!} x={176} y={176} r={48} turn={16} /></svg></div>
      <div className="cloth-night"><svg viewBox="0 0 200 200"><Candle x={78} y={34} r={13} /><Glass kind={glasses[0]!} x={142} y={66} r={52} turn={-14} /><Glass kind={glasses[1]!} x={178} y={168} r={38} turn={12} /></svg></div>
    </div>
  );
}

export function WhenSheet({ onClose }: { onClose: () => void }) {
  const t = useText();
  const f = useFormats();
  const plan = usePlan();
  const times = useMemo(() => {
    const [from, to] = plan.kind === 'bar' ? [15 * 60, 24 * 60] : [8 * 60, 22 * 60];
    return Array.from({ length: (to - from) / SLOT_MINUTES }, (_, i) => {
      const m = from + i * SLOT_MINUTES;
      return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    });
  }, [plan.kind]);
  const wall = (time: string) => f.time(Date.UTC(2026, 0, 1, 0, minutesOf(time)), { timeZone: 'UTC' });
  return (
    <Sheet title={t('when.title')} onClose={onClose} footer={<Button wide onClick={onClose}>{t('when.done')}</Button>}>
      <h3>{t('when.party')}</h3>
      <Stepper label={t('when.party')} value={plan.party} max={PARTY_MAX} onChange={(party) => plan.set({ party })} show={(n) => t('people', { n })} />
      <h3>{t('when.day')}</h3>
      <DayStrip value={plan.date} today={plan.today} onChange={(date) => plan.set({ date })} />
      <h3>{t('when.time')}</h3>
      <div className="time-grid">{times.map((time) => <Chip key={time} on={time === plan.time} onClick={() => plan.set({ time })}>{wall(time)}</Chip>)}</div>
    </Sheet>
  );
}

export function DayStrip({ value, today, onChange, days = 14 }: { value: string; today: string; onChange: (date: string) => void; days?: number }) {
  const t = useText();
  const f = useFormats();
  const strip = useRef<HTMLDivElement>(null);
  const soon = Array.from({ length: days }, (_, i) => addDays(today, i));
  // The chosen day stands in the middle, so there is always another one to press on either side.
  useEffect(() => {
    const [box, day] = [strip.current, strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')];
    if (box && day) box.scrollTo({ left: day.offsetLeft - box.offsetLeft - box.clientWidth / 2 + day.clientWidth / 2, behavior: glide() });
  }, [value]);
  return (
    <div className="day-strip" ref={strip} role="group" aria-label={t('when.day')}>
      {[...soon, ...(soon.includes(value) ? [] : [value])].map((d, i) => {
        const s = f.shortDay(d);
        const [above, more] = i === 0 ? [t('day.today'), ` ${s.month}`] : i === 1 ? [s.weekday, ` ${s.month}, ${t('day.tomorrow')}`] : i < days ? [s.weekday, ` ${s.month}`] : [s.month, `, ${s.weekday}`];
        // Whoever talks to their phone says what they see, so the name begins with exactly that.
        return <button key={d} type="button" aria-pressed={d === value} aria-label={`${above} ${s.day}${more}`} onClick={() => onChange(d)}><small>{above}</small> <b>{s.day}</b></button>;
      })}
      <label className="day-later"><Icon name="calendar" size={20} /><small>{t('day.later')}</small>
        <input type="date" aria-label={t('day.other')} min={today} max={addDays(today, BOOK_DAYS)} value={value}
          onChange={(e) => e.target.value >= today && e.target.value <= addDays(today, BOOK_DAYS) && onChange(e.target.value)} /></label>
    </div>
  );
}

function FilterSheet({ value, onChange, onClose, count }: { value: Filters; onChange: (f: Filters) => void; onClose: () => void; count: number }) {
  const t = useText();
  const f = useFormats();
  const { kind, market } = usePlan();
  const set = (patch: Partial<Filters>) => onChange({ ...value, ...patch });
  const steps = [15, 25, 40, 60, 90, 150];
  return (
    <Sheet title={t('filter.title')} tall onClose={onClose} footer={<><Button kind="line" onClick={() => onChange(NO_FILTERS)}>{t('filter.clear')}</Button><Button onClick={onClose}>{t('filter.show', { n: count })}</Button></>}>
      <Switch on={value.openOnly} onChange={(openOnly) => set({ openOnly })} label={t('filter.open')} hint={t('filter.open_hint')} />
      <Switch on={value.offersOnly} onChange={(offersOnly) => set({ offersOnly })} label={t('filter.offers')} />
      <Switch on={value.sunny} onChange={(sunny) => set({ sunny })} label={t('filter.sunny')} hint={t('filter.sunny_hint')} />
      <h3>{t('filter.distance')}</h3>
      <div className="chips">{([undefined, 5, 15, 50, null] as const).map((n) => <Chip key={String(n)} on={value.within === n} onClick={() => set({ within: n })}>{n === undefined ? t('filter.auto') : n === null ? t('filter.everywhere') : t('filter.km', { n })}</Chip>)}</div>
      <h3>{t('filter.price')}</h3>
      <div className="chips">{steps.map((s) => <Chip key={s} on={value.maxPrice === s} onClick={() => set({ maxPrice: value.maxPrice === s ? null : s })}>{t('filter.under', { price: f.money(s * 10 ** currencyDigits(market.currency), market.currency) })}</Chip>)}</div>
      {kind === 'restaurant' ? (
        <><h3>{t('filter.food')}</h3><div className="chips">{TASTES.map((x) => <Chip key={x} on={value.tastes.includes(x)} onClick={() => set({ tastes: toggled(value.tastes, x) })}>{t(`taste.${x}`)}</Chip>)}</div></>
      ) : (
        <>
          <h3>{t('filter.drinks')}</h3><div className="chips">{DRINKS.map((x) => <Chip key={x} on={value.drinks.includes(x)} onClick={() => set({ drinks: toggled(value.drinks, x) })}>{t(`drink.${x}`)}</Chip>)}</div>
          <h3>{t('filter.mood')}</h3><div className="chips">{MOODS.map((x) => <Chip key={x} on={value.moods.includes(x)} onClick={() => set({ moods: toggled(value.moods, x) })}>{t(`mood.${x}`)}</Chip>)}</div>
        </>
      )}
      <h3>{t('filter.diet')}</h3><div className="chips">{DIETS.map((x) => <Chip key={x} on={value.diets.includes(x)} onClick={() => set({ diets: toggled(value.diets, x) })}>{t(`diet.${x}`)}</Chip>)}</div>
      <h3>{t('filter.place')}</h3><div className="chips">{VENUE_FEATURES.map((x) => <Chip key={x} on={value.features.includes(x)} onClick={() => set({ features: toggled(value.features, x) })}>{t(`feature.${x}`)}</Chip>)}</div>
    </Sheet>
  );
}

function useReason(): (r: Reason) => string | null {
  const t = useText();
  const f = useFormats();
  return (r) => {
    if (r.kind === 'taste') return t('why.taste', { what: f.list(r.tastes.slice(0, 2).map((x) => t(`taste.${x}`))) });
    if (r.kind === 'drink') return t('why.taste', { what: f.list(r.drinks.slice(0, 2).map((x) => t(`drink.${x}`))) });
    if (r.kind === 'mood') return t('why.mood', { what: f.list(r.moods.slice(0, 1).map((x) => t(`mood.${x}`))) });
    return null;
  };
}

export function Rating({ value, count }: { value: number | null; count: number }) {
  const t = useText();
  const f = useFormats();
  if (value === null) return <span className="rating new">{t('card.new')}</span>;
  return <span className="rating" aria-label={t('card.rating', { rating: f.number(value, 1), n: count })}><Icon name="star" size={15} fill /><b>{f.number(value, 1)}</b><small>({f.number(count)})</small></span>;
}

export function kindLine(v: Pick<VenueCard, 'kind' | 'tastes' | 'moods' | 'drinks'>, t: ReturnType<typeof useText>, f: ReturnType<typeof useFormats>): string {
  return v.kind === 'bar'
    ? f.list(v.moods.slice(0, 1).map((m) => t(`mood.${m}`)))
    : f.list(v.tastes.slice(0, 2).map((x) => t(`taste.${x}`)));
}

/** How to get there and how long it takes. */
export function Way({ metres }: { metres: number }) {
  const f = useFormats();
  return <span><Icon name={travel(metres).by === 'bike' ? 'bike' : travel(metres).by === 'road' ? 'pin' : 'walk'} size={17} />{f.travel(metres)}</span>;
}

function Card({ card, index, people }: { card: VenueCard; index: number; people: readonly string[] }) {
  const t = useText();
  const f = useFormats();
  const nav = useNav();
  const { market } = usePlan();
  const reason = useReason();
  const why = card.reasons.map(reason).find(Boolean);
  const open = (at?: number) => nav.go(at === undefined ? { name: 'venue', id: card.id } : { name: 'venue', id: card.id, at });
  return (
    <article className="card">
      <button type="button" className="card-main" onClick={() => open()}>
        <span className="card-art"><VenueTable look={card.look} variant={index} />
          {card.offer ? <span className="flag" data-kind={card.offer.kind}><Icon name={card.offer.kind === 'event' ? 'ticket' : 'gift'} size={15} />{card.offer.title}</span> : null}
          {card.sunny ? <span className="flag sun"><Icon name="sun" size={15} />{t('card.sunny')}</span> : null}
          {card.entryAge > 18 ? <span className="flag age">{t('card.from_age', { age: card.entryAge })}</span> : null}
        </span>
        <span className="card-head"><strong>{card.name}</strong><Rating value={card.rating} count={card.ratingCount} /></span>
        <span className="card-line"><span className="before-tag">{t('card.where', { what: kindLine(card, t, f), area: f.parts(card.area, card.town) })}</span>{card.sample ? <> <small className="sample-tag">{t('card.sample')}</small></> : null}</span>
        <span className="card-facts">
          {people.length ? <span className="ways"><Icon name="people" size={17} />{f.list([t('travel.you', { way: f.travel(card.ways[0]!) }), ...people.map((name, i) => t('travel.them', { name, way: f.travel(card.ways[i + 1] ?? 0) }))])}</span> : <Way metres={card.ways[0]!} />}
          <span><Icon name="wallet" size={17} />{t('card.each', { price: f.money(card.averagePerGuest, card.currency) })}</span>
          {why ? <span className="why"><Icon name="heart" size={16} />{why}</span> : null}
        </span>
      </button>
      <SaveButton id={card.id} name={card.name} />
      {card.openings.length ? (
        <div className="card-times" role="group" aria-label={t('card.times', { name: card.name })}>
          {card.openings.map((o) => <button key={o.at} type="button" onClick={() => open(o.at)}><b>{f.time(o.at, market)}</b><small>{t('card.free', { n: o.free })}</small></button>)}
        </div>
      ) : <p className="card-full">{t(card.closed ? 'card.closed' : card.late ? 'card.late' : 'card.full')}</p>}
    </article>
  );
}

/** Bars need a birth date, and the age the country asks for. Say which it is, and what to do. */
function BarGate({ access, onBirth, onJoin }: { access: Exclude<AlcoholAccess, 'ok'>; onBirth: () => void; onJoin?: () => void }) {
  const t = useText();
  const { market } = usePlan();
  return (
    <div className="gate"><Icon name="lock" size={22} />
      <p>{access === 'unknown_age' ? t(onJoin ? 'gate.visitor' : 'gate.unknown', { age: market.drinkingAge ?? 0 }) : t(access === 'not_sold' ? 'gate.not_sold' : 'gate.young', { market: market.name })}</p>
      {access === 'unknown_age' ? <Button kind="soft" onClick={onJoin ?? onBirth}>{t(onJoin ? 'visitor.up' : 'gate.add')}</Button> : null}
    </div>
  );
}

/** Somewhere else than home, for this search only: a town from the search box, or where the map ended up. */
interface Elsewhere extends Spot {
  within?: number;
}

/** `visitor` is for somebody without an account: we remember where they are only here, and they join when they want more. */
export function Explore({ profile, visitor }: { profile: GuestProfile; visitor?: { move: (spot: Spot) => void; join: () => void } }) {
  const t = useText();
  const f = useFormats();
  const say = useSay();
  const nav = useNav();
  const plan = usePlan();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [sort, setSort] = useState<SortKey>('match');
  const [view, setView] = useState<'list' | 'map'>('list');
  const [sheet, setSheet] = useState<'when' | 'filter' | 'place' | null>(null);
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<Spot>({ at: profile.home, label: profile.homeLabel });
  const [friends, setFriends] = useState<Spot[]>([]);
  const [elsewhere, setElsewhere] = useState<Elsewhere | null>(null);
  const [look, setLook] = useState<Look | null>(null);
  const savePlace = useSessionAction((api, patch: Partial<GuestProfile>) => api.saveProfile(patch));
  const input = useRef<HTMLInputElement>(null);

  const people = [profile.home, ...friends.map((x) => x.at)];
  const near: LatLng = elsewhere?.at ?? middleOf(people);
  const within = filters.within === undefined ? elsewhere?.within : filters.within === null ? null : filters.within * 1000;
  const query: DiscoverQuery = {
    marketId: profile.marketId, near, from: elsewhere ? [elsewhere.at] : people, ...(elsewhere ? { enough: 3 } : {}), kind: plan.kind, date: plan.date, time: plan.time, party: plan.party, sort,
    ...(within === undefined ? {} : { within }),
    tastes: filters.tastes, drinks: filters.drinks, moods: filters.moods, diets: filters.diets, features: filters.features,
    ...(filters.maxPrice === null ? {} : { maxPrice: filters.maxPrice * 10 ** currencyDigits(plan.market.currency) }),
    offersOnly: filters.offersOnly, openOnly: filters.openOnly, sunny: filters.sunny, saved: filters.saved, name: filters.name,
  };
  const result = useDiscover(query);
  const towns = useOverview(profile.marketId, plan.kind, view === 'map');
  const cards = result.data?.cards ?? [];
  // Tonight's offers are for tonight: no use in one from the other end of the country.
  const offers = cards.filter((c) => c.offer && c.ways[0]! < 20_000).slice(0, 6);
  const onThen = plan.date === plan.today ? t('explore.on_today') : plan.date === addDays(plan.today, 1) ? t('explore.on_tomorrow') : t('explore.on_day', { day: f.day(plan.date, plan.today) });
  const activeFilters = filters.tastes.length + filters.drinks.length + filters.moods.length + filters.diets.length + filters.features.length
    + Number(filters.maxPrice !== null) + Number(filters.offersOnly) + Number(filters.openOnly) + Number(filters.sunny) + Number(filters.within !== undefined) + Number(filters.name !== '');
  const narrowed = activeFilters > 0 || filters.saved;
  const saved = useSaved();
  const access = result.data?.access;
  const names = elsewhere ? [] : friends.map((x) => x.label);
  const here = elsewhere ? t('explore.around', { place: elsewhere.label }) : names.length ? t('place.middle', { names: f.list(names) }) : profile.homeLabel;

  // A map needs room: slide the header out of the way, inside the app's own list.
  useEffect(() => {
    const form = input.current?.closest('form');
    if (view === 'map' && form) form.closest('.scroller')?.scrollTo({ top: form.offsetTop - 10, behavior: glide() });
  }, [view]);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    input.current?.blur();
    if (!text.trim()) return void (setFilters(NO_FILTERS), setElsewhere(null));
    const w = readWish(text);
    const book = await places().catch(() => null);
    const { place, name } = splitPlace(w.rest, (words) => book?.find(words) ?? null);
    plan.set({
      ...(w.kind ? { kind: w.kind } : {}), ...(w.party ? { party: Math.min(PARTY_MAX, w.party) } : {}), ...(w.time ? { time: w.time } : {}),
      ...(w.day === undefined ? {} : { date: addDays(plan.today, w.day) }),
      ...(w.service === 'breakfast' && !w.time ? { time: '09:00' } : (w.service === 'lunch' || w.sunny) && !w.time ? { time: '12:30' } : {}),
    });
    if (w.sort) setSort(w.sort);
    setElsewhere(place ? { at: place.at, label: place.name === place.town ? place.name : f.parts(place.name, place.town) } : null);
    setFilters({
      ...NO_FILTERS, tastes: w.tastes, drinks: w.kind === 'bar' ? w.drinks : [], moods: w.quiet && w.kind === 'bar' ? toggled(w.moods, 'quiet') : w.moods,
      diets: w.diets, features: w.features, maxPrice: w.maxPrice ?? null, sunny: w.sunny ?? false, name,
      // Somebody who types the name of a place means that place, wherever it is.
      within: name && !place ? null : undefined,
    });
  };
  const clear = () => (setText(''), setFilters(NO_FILTERS), setElsewhere(null));
  const drop = (patch: Partial<Filters>) => setFilters((v) => ({ ...v, ...patch }));
  const tags: { key: string; label: string; off: () => void }[] = [
    ...(elsewhere ? [{ key: 'where', label: elsewhere.label, off: () => setElsewhere(null) }] : []),
    ...filters.tastes.map((x) => ({ key: x, label: t(`taste.${x}`), off: () => drop({ tastes: toggled(filters.tastes, x) }) })),
    ...filters.drinks.map((x) => ({ key: x, label: t(`drink.${x}`), off: () => drop({ drinks: toggled(filters.drinks, x) }) })),
    ...filters.moods.map((x) => ({ key: x, label: t(`mood.${x}`), off: () => drop({ moods: toggled(filters.moods, x) }) })),
    ...filters.diets.map((x) => ({ key: x, label: t(`diet.${x}`), off: () => drop({ diets: toggled(filters.diets, x) }) })),
    ...filters.features.map((x) => ({ key: x, label: t(`feature.${x}`), off: () => drop({ features: toggled(filters.features, x) }) })),
    ...(filters.maxPrice === null ? [] : [{ key: 'price', label: t('filter.under', { price: f.money(query.maxPrice!, plan.market.currency) }), off: () => drop({ maxPrice: null }) }]),
    ...(filters.offersOnly ? [{ key: 'offers', label: t('filter.offers'), off: () => drop({ offersOnly: false }) }] : []),
    ...(filters.openOnly ? [{ key: 'open', label: t('filter.open'), off: () => drop({ openOnly: false }) }] : []),
    ...(filters.sunny ? [{ key: 'sunny', label: t('filter.sunny'), off: () => drop({ sunny: false }) }] : []),
    ...(filters.within === undefined ? [] : [{ key: 'within', label: filters.within === null ? t('explore.country') : t('explore.within', { n: filters.within }), off: () => drop({ within: undefined }) }]),
    ...(filters.name ? [{ key: 'name', label: `“${filters.name}”`, off: () => drop({ name: '' }) }] : []),
  ];
  const wall = f.time(Date.UTC(2026, 0, 1, 0, minutesOf(plan.time)), { timeZone: 'UTC' });
  const chosen = cards.find((c) => c.id === picked);
  // The map opens on the nearest places, however far that is.
  const nearest = cards.map((c) => c.location).sort((a, b) => distanceMetres(near, a) - distanceMetres(near, b)).slice(0, 7);
  const closest = [...(elsewhere ? [] : people), near, ...nearest];
  // The map has wandered off when its middle lies outside what the list covers.
  const strayed = look && distanceMetres(look.at, near) > Math.max(1200, look.metres * 0.6);
  const searchHere = async () => {
    const at = look!.at;
    const name = await nameSpot(at).catch(() => null);
    setElsewhere({ at, label: name?.label ?? t('explore.country'), within: Math.round(alongRoads(Math.max(1200, look!.metres * 1.2))) });
    setLook(null);
  };
  const lucky = () => {
    const c = surprise(cards, toInstant(plan.date, plan.time, plan.market.timeZone));
    if (c) nav.go({ name: 'venue', id: c.id, at: toInstant(plan.date, plan.time, plan.market.timeZone) });
    else say(t('explore.surprise_none'));
  };

  return (
    <div className="screen explore">
      <header className="explore-head">
        <Cloth kind={plan.kind} profile={profile} />
        <button type="button" className="place-button" onClick={() => (setDraft({ at: profile.home, label: profile.homeLabel }), setSheet('place'))}><Icon name="pin" size={18} /><span>{here}</span><Icon name="down" size={15} /></button>
        <h1>{plan.kind === 'bar' ? t('explore.title_bar') : t('explore.title')}</h1>
        <button type="button" className="when-button" onClick={() => setSheet('when')}>
          <span><Icon name="clock" size={18} />{f.parts(f.day(plan.date, plan.today), wall)}</span><span><Icon name="people" size={18} />{t('people', { n: plan.party })}</span>
        </button>
        <Segmented label={t('explore.kind')} value={plan.kind} onChange={(kind) => {
          // Somebody who had chosen a time for lunch does not mean that for a bar.
          plan.set({ kind, ...(kind === 'bar' && minutesOf(plan.time) < 17 * 60 ? { time: '21:00' } : {}) });
          setFilters((v) => ({ ...NO_FILTERS, diets: v.diets, saved: v.saved }));
        }} options={[{ value: 'restaurant', label: t('explore.restaurants'), icon: 'plate' }, { value: 'bar', label: t('explore.bars'), icon: 'glass' }]} />
      </header>

      <form className="search" role="search" onSubmit={search}>
        <Icon name="search" size={19} />
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="search" aria-label={t('explore.search')} placeholder={plan.kind === 'bar' ? t('explore.hint_bar') : t('explore.hint')} />
        {text ? <button type="button" aria-label={t('kit.clear')} onClick={clear}><Icon name="close" size={16} /></button> : null}
      </form>
      {tags.length ? <div className="tags">{tags.map((x) => <button key={x.key} type="button" onClick={x.off} aria-label={t('filter.remove', { what: x.label })}><span>{x.label}</span><Icon name="close" size={13} /></button>)}</div> : null}

      <div className="toolbar">
        <label className="sort"><span className="sr">{t('explore.sort')}</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>{SORTS.map((s) => <option key={s} value={s}>{t(`sort.${s}`)}</option>)}</select><Icon name="down" size={15} />
        </label>
        <Button kind="line" icon="sliders" onClick={() => setSheet('filter')}>{activeFilters ? t('explore.filters_on', { n: activeFilters }) : t('explore.filters')}</Button>
        {saved?.length || filters.saved ? <IconButton icon="bookmark" label={t('explore.saved_only')} fill={filters.saved} aria-pressed={filters.saved} onClick={() => setFilters((v) => ({ ...v, saved: !v.saved }))} /> : null}
        <IconButton icon={view === 'list' ? 'map' : 'list'} label={view === 'list' ? t('explore.map') : t('explore.list')} onClick={() => (setView(view === 'list' ? 'map' : 'list'), setLook(null))} />
      </div>

      {plan.kind === 'bar' && access && access !== 'ok' ? <BarGate access={access} onBirth={() => nav.go({ name: 'profile' })} onJoin={visitor?.join} /> : null}

      {view === 'map' ? (
        <div className="map-box tall">
          <CountryMap home={profile.home} people={friends.map((x) => ({ at: x.at, name: x.label }))} selected={picked} onPick={setPicked} onLook={setLook}
            onTown={(town) => setElsewhere({ at: town.at, label: town.town, within: Math.round(alongRoads(9000)) })}
            towns={narrowed ? townCounts(cards.map(({ town, location }) => ({ town, location }))) : towns.data ?? []} focus={elsewhere?.within ? undefined : { points: closest }}
            pins={cards.map((c) => ({ id: c.id, at: c.location, label: f.money(c.averagePerGuest, c.currency), title: c.name, dim: c.openings.length === 0 }))}>
            {strayed && look.metres < 40_000 ? <Button className="map-here" onClick={searchHere}>{t('map.here')}</Button> : null}
            {chosen ? (
              <button type="button" className="map-card" onClick={() => nav.go({ name: 'venue', id: chosen.id })}>
                <VenueTable look={chosen.look} /><span><b>{chosen.name}</b><small>{f.parts(kindLine(chosen, t, f), f.travel(chosen.ways[0]!))}</small><Rating value={chosen.rating} count={chosen.ratingCount} /></span><Icon name="next" />
              </button>
            ) : null}
          </CountryMap>
        </div>
      ) : result.isPending ? <Loading /> : result.isLoadingError ? (
        <Empty title={t('error.load')} action={<Button onClick={() => result.refetch()}>{t('kit.again')}</Button>} />
      ) : cards.length === 0 ? (
        <Empty title={t(filters.saved ? 'explore.none_saved' : 'explore.none')} action={narrowed ? <Button kind="soft" onClick={clear}>{t(activeFilters ? 'filter.clear' : 'explore.all')}</Button> : undefined}>{t(filters.saved && !activeFilters ? 'explore.none_saved_text' : activeFilters ? 'explore.none_filters' : 'explore.none_text')}</Empty>
      ) : (
        <>
          {elsewhere && !elsewhere.within && cards.every((c) => c.ways[0]! > 6000) ? <p className="hint nearest">{t('explore.nearest', { place: elsewhere.label })}</p> : null}
          {offers.length > 1 && !narrowed ? (
            <section className="offers" aria-label={onThen}>
              <h2>{onThen}</h2>
              <div className="rail">
                {offers.map((c) => (
                  <button key={c.id} type="button" className="offer" onClick={() => nav.go({ name: 'venue', id: c.id })}>
                    <small><Icon name={c.offer!.kind === 'event' ? 'ticket' : 'gift'} size={15} />{c.name}</small><b dir="auto">{c.offer!.title}</b><span dir="auto">{c.offer!.body}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          <div className="list-title"><h2>{t(filters.saved ? 'explore.saved' : sort === 'match' ? visitor ? 'explore.for_all' : 'explore.for_you' : `sort.${sort}`)}<small>{result.data?.within === null ? t('explore.country') : t('explore.within', { n: result.data!.within! / 1000 })}</small></h2>
            <Button kind="soft" icon="dice" onClick={lucky}>{t('explore.surprise')}</Button></div>
          <div className="cards" data-stale={result.isPlaceholderData || undefined}>{cards.map((c, i) => <Card key={c.id} card={c} index={i} people={c.ways.length > 1 ? names : []} />)}</div>
          {cards.some((c) => c.sample) ? <p className="fine sample">{t('demo.sample')}</p> : null}
        </>
      )}

      {sheet === 'when' ? <WhenSheet onClose={() => setSheet(null)} /> : null}
      {sheet === 'filter' ? <FilterSheet value={filters} onChange={setFilters} onClose={() => setSheet(null)} count={result.data?.total ?? 0} /> : null}
      {sheet === 'place' ? (
        <Sheet tall title={t('place.title')} onClose={() => setSheet(null)} footer={<Button wide busy={savePlace.isPending} onClick={() => {
          setElsewhere(null);
          if (visitor) visitor.move(draft);
          if (visitor || (draft.label === profile.homeLabel && draft.at === profile.home)) return setSheet(null);
          savePlace.mutate({ home: draft.at, homeLabel: draft.label }, { onSuccess: () => setSheet(null) });
        }}>{t('place.use')}</Button>}>
          <SpotPicker label={t('place.title')} value={draft} onChange={({ at, label }) => setDraft({ at, label })} />
          <Friends value={friends} onChange={setFriends} />
        </Sheet>
      ) : null}
    </div>
  );
}
