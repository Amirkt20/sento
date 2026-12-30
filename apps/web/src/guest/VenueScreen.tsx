import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ambienceOf, BRAND, businessDate, closedOn, depositFor, dialOf, distanceMetres, fits, freeCancelUntil, HOST, inSun, isAlcoholic, mealFor, minutesOf, nearestOpenings, noticeToChange, openings, overlaps,
  partsOf, placesOf, planChange, SentoError, stay, sunAt, sunSpell, tablesFor, tableState, toInstant, toLocal, windowAt, windowsOn,
  type ChangePlan, type Diet, type Floor, type FloorTable, type GuestProfile, type GuestReservation, type MenuSection, type Offer, type Opening, type ServiceKey, type Sun, type VenuePage,
} from '@sento/core';
import { useAction, useApi, useFloorDay, useNow, useVenue } from '../api/context.tsx';
import { VenueTable } from '../art/Tabletop.tsx';
import { FloorPlan, type Look } from '../floor/FloorPlan.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { useTitle } from '../ui/arrive.ts';
import { glide, reveal } from '../ui/calm.ts';
import { useDaysText, useHoursText, useOfferDates } from '../ui/hours.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chip, Empty, Failed, IconButton, Loading, Segmented, Stepper, useExplain, useRun, useSay } from '../ui/kit.tsx';
import { NotifyOffer } from '../ui/Notify.tsx';
import { Reach } from './Reach.tsx';
import { DayStrip, kindLine, Rating, Way } from './Explore.tsx';
import { ReportLink } from './Report.tsx';
import { useNav } from './nav.ts';
import { PARTY_MAX, usePlan } from './plan.tsx';
import { NewsSwitch, SaveButton } from './Saved.tsx';

/** Only loaded by whoever wants to see it. */
const FromChair = lazy(() => import('../floor/FromChair.tsx'));

const spread = (id: string) => [...id].reduce((h, c) => (h * 33 + c.charCodeAt(0)) % 997, 5);

/** The free table that suits this party best: not oversized, near a window, quiet, and in the sun when there is any. Two that go together only when no other will do. */
function bestTable(floors: readonly Floor[], isFree: (t: FloorTable) => boolean, party: number, sun: Sun | null): FloorTable | null {
  let best: { table: FloorTable; score: number } | null = null;
  for (const floor of floors) {
    for (const table of placesOf([floor])) {
      if (!isFree(table)) continue;
      const a = ambienceOf(floor, table);
      const score = -Math.max(0, table.seats - party) * 0.7 + (a.byWindow ? 0.8 : 0) + (1 - a.sound) + (table.features.includes('view') ? 0.6 : 0) + (floor.outdoor && sun && inSun(floor, table, sun) ? 0.9 : 0) - (table.shape === 'stool' ? 0.4 : 0) - (table.parts ? 20 : 0);
      if (!best || score > best.score) best = { table, score };
    }
  }
  return best?.table ?? null;
}

export function useTableWords(): (floor: Floor, table: FloorTable) => string[] {
  const t = useText();
  return (floor, table) => {
    const a = ambienceOf(floor, table);
    const words: string[] = [];
    if (table.parts) words.push(t('table.together'));
    if (table.features.includes('private')) words.push(t('table.private'));
    if (table.shape === 'stool') words.push(t('table.counter'));
    if (table.shape === 'booth') words.push(t('table.booth'));
    if (floor.outdoor) words.push(t('table.outdoor'));
    if (table.features.includes('view')) words.push(t('table.view'));
    else if (a.byWindow) words.push(t('table.window'));
    words.push(t(`sound.${a.ambience}`));
    if (table.features.includes('step_free')) words.push(t('table.step_free'));
    return words;
  };
}

function Menu({ menu, diets, currency }: { menu: MenuSection[]; diets: readonly Diet[]; currency: string }) {
  const t = useText();
  const f = useFormats();
  const [only, setOnly] = useState(false);
  if (menu.length === 0) return <p className="hint">{t('menu.empty')}</p>;
  const ok = (d: Diet[]) => diets.every((x) => d.includes(x));
  return (
    <div className="menu">
      {diets.length ? <Chip icon="leaf" on={only} onClick={() => setOnly(!only)}>{t('menu.only_mine')}</Chip> : null}
      {menu.map((s) => {
        const items = only ? s.items.filter((i) => ok(i.diets) || isAlcoholic(i)) : s.items;
        return items.length === 0 ? null : (
          <section key={s.id}>
            <h3 dir="auto">{s.title}</h3>
            <ul>{items.map((i) => (
              <li key={i.id}>
                <span dir="auto"><span className="before-tag">{i.name}</span>{i.diets.filter((d) => d === 'vegan' || (d === 'vegetarian' && !i.diets.includes('vegan'))).map((d) => <Fragment key={d}>{' '}<small className="diet">{t(`diet.${d}`)}</small></Fragment>)}{isAlcoholic(i) ? <>{' '}<small className="abv">{t('menu.abv', { n: f.number(i.abv!) })}</small></> : null}{i.note ? <small className="dish-note">{i.note}</small> : null}</span>
                <b>{f.money(i.price, currency)}</b>
              </li>
            ))}</ul>
          </section>
        );
      })}
      <p className="fine">{t('menu.allergy')}</p>
    </div>
  );
}

/** What the guest has in front of them, so the venue side of the demo can show the same evening. */
export interface Viewing {
  venueId: string;
  date?: string;
  service?: ServiceKey;
}

/** What somebody had chosen before they had to sign up. It waits for them in this tab. */
interface Choice { venue: string; date: string; party: number; at: number; table: string }
const CHOICE = 'sento.choice';
const choiceFor = (venue: string): Choice | null => {
  try {
    const kept = JSON.parse(sessionStorage.getItem(CHOICE) ?? 'null') as Choice | null;
    return kept?.venue === venue && kept.at > Date.now() ? kept : null;
  } catch {
    return null;
  }
};

interface Changing {
  /** What they have now. */
  r: GuestReservation;
  birthDate: string | null;
  anyDay: boolean;
  /** How many people have said that they come. */
  least: number;
}

export function TablePicker({ venue, at: startAt, onLook, onJoin, change }: { venue: VenuePage; at?: number; onLook?: (look: Viewing) => void; onJoin?: () => void; change?: Changing }) {
  const t = useText();
  const f = useFormats();
  const nav = useNav();
  const plan = usePlan();
  const say = useSay();
  const explain = useExplain();
  const words = useTableWords();
  const { market } = venue;
  const [before] = useState((): Omit<Choice, 'venue'> | null => {
    if (!change) return startAt || onJoin ? null : choiceFor(venue.id);
    const { startsAt, party, tableId } = change.r;
    return { date: businessDate(startsAt, market.timeZone), party, at: Date.parse(startsAt), table: tableId };
  });
  const [date, setDate] = useState(() => before?.date ?? (startAt ? businessDate(startAt, market.timeZone) : plan.date));
  const [party, setParty] = useState(before?.party ?? plan.party);
  const [wanted, setWanted] = useState<number | null>(before?.at ?? startAt ?? null);
  const [room, setRoom] = useState<number | null>(null);
  const [tableId, setTableId] = useState<string | null>(before?.table ?? null);
  const [showSound, setShowSound] = useState(false);
  const [seated, setSeated] = useState(false);
  const [busy, run] = useRun();
  const day = useFloorDay(venue.id, date);
  const hold = useAction((api, input: Parameters<typeof api.hold>[0]) => api.hold(input), ['floor', 'discover', 'reservations']);
  const move = useAction((api, input: Parameters<typeof api.change>[1]) => api.change(change!.r.id, input), ['floor', 'discover', 'reservations']);
  const wait = useAction((api, input: Parameters<typeof api.joinWaitlist>[0]) => api.joinWaitlist(input));
  const strip = useRef<HTMLDivElement>(null);
  const planBox = useRef<HTMLDivElement>(null);

  // Until the new day has loaded this still shows the last one. Dim it, and do not let anyone choose from it.
  const stale = day.isPlaceholderData;
  const floors = day.data?.floors ?? [];
  const mine = change?.r;
  // The table that they have now is free for them.
  const claims = useMemo(() => {
    const own = mine && { from: Date.parse(mine.startsAt), to: Date.parse(mine.endsAt) };
    return (day.data?.claims ?? []).filter((c) => !(own && tablesFor(mine).includes(c.tableId) && overlaps(c, own)));
  }, [day.data, mine]);
  // Nor do they themselves keep the kitchen from cooking for them.
  const arrivals = useMemo(() => {
    const all = [...day.data?.arrivals ?? []];
    const own = mine ? all.findIndex((a) => a.at === Date.parse(mine.startsAt) && a.guests === mine.party) : -1;
    if (own >= 0) all.splice(own, 1);
    return all;
  }, [day.data, mine]);
  const now = useNow(60_000);
  const notice = mine ? noticeToChange(venue, Date.parse(mine.startsAt), now) : venue.notice;
  const all = useMemo(
    () => (day.data ? openings({ services: venue.services, special: venue.special, closed: venue.closed, pace: venue.pace, notice, arrivals, tables: placesOf(day.data.floors), claims, timeZone: market.timeZone, date, party, now }) : []),
    [day.data, claims, arrivals, venue.services, venue.special, venue.closed, venue.pace, notice, date, party, market.timeZone, now],
  );
  const why = closedOn(venue.closed, date)?.note;
  // Open that day, but no longer for somebody who books now: the last hour has passed, or they want to know sooner.
  const meals = closedOn(venue.closed, date) ? [] : windowsOn(venue, date, market.timeZone);
  const late = all.length === 0 && meals.length > 0;
  const ring = late && meals.some((w) => w.lastSeating >= now) ? venue.contact : undefined;
  const special = all.length ? venue.special?.find((s) => s.date === date) : undefined;
  const target = wanted ?? toInstant(date, plan.time, market.timeZone);
  const chosen: Opening | null = all.find((o) => o.at === wanted) ?? nearestOpenings(all, target, 1)[0] ?? [...all].sort((a, b) => Math.abs(a.at - target) - Math.abs(b.at - target))[0] ?? null;
  const services = [...new Set(all.map((o) => o.service))];
  const service = chosen?.service ?? services[0];
  const times = all.filter((o) => o.service === service);
  const window = chosen ? windowAt(venue, chosen.at, market.timeZone) : null;
  const range = window && chosen ? stay(window, chosen.at) : null;
  // Another table at the time that they have is no more work for the kitchen.
  const rush = chosen?.busy && !(mine && chosen.at === Date.parse(mine.startsAt) && party <= mine.party);
  const stateOf = (table: FloorTable) => {
    const s = range ? tableState(table, claims, range, party) : 'closed';
    return s === 'free' && rush ? 'closed' : s;
  };
  const table = placesOf(floors).find((x) => x.id === tableId) ?? null;
  const roomWith = (test: (x: FloorTable) => boolean) => floors.findIndex((fl) => placesOf([fl]).some(test));
  const tableFloor = floors[roomWith((x) => x.id === tableId)];
  const state = table ? stateOf(table) : null;
  const sun = useMemo(() => (chosen ? sunAt(chosen.at, venue.location) : null), [chosen?.at, venue.location]);
  const suggestion = range ? bestTable(floors, (x) => stateOf(x) === 'free', party, sun) : null;
  // The first room, unless there is only something for them in the next one.
  /** Nobody hears who it is, or how many: only that somebody sits there. */
  const peopleAt = useCallback((x: FloorTable) => (range && tableState(x, claims, range, x.minParty) === 'taken' ? Math.min(x.seats, Math.max(1, x.seats - (spread(x.id) % 2))) : 0), [claims, range?.from, range?.to]);
  const floorIndex = room ?? Math.max(0, roomWith((x) => (before ? x.id === before.table : stateOf(x) === 'free')));
  const floor = floors[floorIndex] ?? floors[0];
  /** For a group that is too big for one table: the ones here that go together, and are many enough. */
  const groups = floor ? placesOf([floor]).filter((x) => x.parts && x.bookable && fits(x, party)) : [];
  /** What a press on a table can mean: that one, or all of those that it goes together with. A free one first. */
  const choices = (x: FloorTable): FloorTable[] => {
    const wide = party > x.seats ? groups.filter((g) => partsOf(g).includes(x.id)) : [];
    return wide.length ? wide.sort((a, b) => Number(stateOf(b) === 'free') - Number(stateOf(a) === 'free') || a.seats - b.seats) : [x];
  };
  const chosenAt = (x: FloorTable): FloorTable => (table && partsOf(table).includes(x.id) ? table : choices(x)[0]!);
  // A terrace that knows which way it faces can say when the sun is on it.
  const spell = table && tableFloor && range && chosen ? sunSpell(tableFloor, table, venue.location, { from: chosen.at, to: range.to }) : null;
  const deposit = table && service ? depositFor(venue.deposit, { party, service, table }) : 0;
  const deadline = chosen ? freeCancelUntil(venue.deposit, chosen.at) : 0;
  const untilText = (at: number) => (at > now ? t('deposit.cancel_until', { when: f.parts(f.day(toLocal(at, market.timeZone).date, plan.today), f.time(at, market)) }) : t('deposit.no_free_cancel'));
  const same = mine && table?.id === mine.tableId && chosen?.at === Date.parse(mine.startsAt) && party === mine.party;
  const changed = ((): ChangePlan | SentoError | null => {
    if (!change || !table || !chosen || same || state !== 'free') return null;
    try {
      return planChange({ venue: { ...venue, floors, ratingSum: 0 }, market, r: change.r, birthDate: change.birthDate, now, input: { tableId: table.id, startsAt: new Date(chosen.at).toISOString(), party } });
    } catch (error) {
      if (error instanceof SentoError) return error;
      throw error;
    }
  })();

  useEffect(() => {
    if (service) onLook?.({ venueId: venue.id, date, service });
  }, [venue.id, date, service, onLook]);

  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (el && strip.current) strip.current.scrollTo({ left: el.offsetLeft - strip.current.clientWidth / 2 + el.clientWidth / 2, behavior: glide() });
  }, [chosen?.at]);

  const nextFree = table && (state === 'taken' || state === 'held' || (rush && state === 'closed'))
    ? all.find((o) => {
      const w = windowAt(venue, o.at, market.timeZone);
      return w && chosen && !o.busy && o.at > chosen.at && tableState(table, claims, stay(w, o.at), party) === 'free';
    }) ?? null
    : null;

  useEffect(() => {
    if (before && !change) sessionStorage.removeItem(CHOICE);
  }, [before, change]);
  const join = onJoin && (() => {
    try {
      if (table && chosen) sessionStorage.setItem(CHOICE, JSON.stringify({ venue: venue.id, date, party, at: chosen.at, table: table.id } satisfies Choice));
    } catch { /* then they choose it again */ }
    onJoin();
  });
  const book = () => run(async () => {
    const r = await hold.mutateAsync({ venueId: venue.id, tableId: table!.id, startsAt: new Date(chosen!.at).toISOString(), party });
    plan.set({ party, date });
    nav.go({ name: 'checkout', id: r.id });
  });
  const store = () => run(async () => {
    await move.mutateAsync({ tableId: table!.id, startsAt: new Date(chosen!.at).toISOString(), party });
    const back = changed && 'back' in changed ? changed.back : 0;
    const friends = mine!.guests.some((g) => g.coming && g.id !== HOST);
    say([back ? t('change.done_back', { price: f.money(back, market.currency) }) : t('change.done'), ...(friends ? [t('change.friends')] : [])].join(' '), 'good');
    nav.swap({ name: 'booking', id: mine!.id });
  });

  const look = (one: FloorTable): Exclude<Look, 'due' | 'seated' | 'plain'> => {
    const x = chosenAt(one);
    const s = stateOf(x);
    return x.id === tableId && s === 'free' ? 'yours' : s;
  };
  const describe = (one: FloorTable) => {
    const x = chosenAt(one);
    return t(x.parts ? 'table.describe_group' : 'table.describe', { label: x.label, n: x.seats, state: t(`state.${look(one)}`) });
  };

  return (
    <section className="picker" aria-label={t('picker.title')}>
      {change ? null : <h2>{t('picker.title')}</h2>}
      <div className="picker-party"><span>{t('picker.party')}</span><Stepper label={t('picker.party')} value={party} min={change?.least ?? 1} max={PARTY_MAX} onChange={(n) => (setParty(n), change || setTableId(null))} /></div>
      {change && !change.anyDay ? null : <DayStrip value={date} today={plan.today} onChange={(d) => (setDate(d), setWanted(null), setTableId(null))} />}
      {special ? <p className="sun-line"><Icon name="clock" size={18} /><span>{t('special.guest')}{special.note ? <span dir="auto"> {special.note}</span> : null}</span></p> : null}
      {services.length > 1 ? (
        <Segmented<ServiceKey> label={t('picker.service')} value={service!} options={services.map((s) => ({ value: s, label: t(`service.${s}`) }))}
          onChange={(s) => {
            const first = nearestOpenings(all.filter((o) => o.service === s), target, 1)[0] ?? all.find((o) => o.service === s);
            setWanted(first?.at ?? null);
          }} />
      ) : null}
      {day.isPending ? <Loading /> : day.isLoadingError ? <Failed again={day.refetch} /> : all.length === 0 ? <Empty title={t(late ? 'picker.late' : 'picker.closed')} action={ring ? <a className="button line" href={`tel:${dialOf(ring.phone, market.country) ?? ring.phone}`}><Icon name="phone" size={18} /><span>{t('booking.call', { name: venue.name })}</span></a> : null}>{why ? <><span dir="auto">{why}</span><br /></> : null}{t(ring ? 'picker.late_ring' : 'picker.closed_text')}</Empty> : (
        <>
          <div className="time-strip" ref={strip} role="group" aria-label={t('when.time')} inert={stale}>
            {times.map((o) => (
              <button key={o.at} type="button" aria-pressed={o.at === chosen?.at} data-none={o.free === 0 || undefined} onClick={() => setWanted(o.at)}>
                <b>{f.time(o.at, market)}</b><small>{o.free ? t('card.free', { n: o.free }) : t('picker.none')}</small>
              </button>
            ))}
          </div>
          <div className="plan-tools">
            {floors.length > 1 ? <div className="chips">{floors.map((fl, i) => <Chip key={fl.id} on={i === floorIndex} onClick={() => setRoom(i)}>{fl.name}</Chip>)}</div> : <span />}
            <Chip icon="sound" on={showSound} onClick={() => setShowSound(!showSound)}>{t('picker.sound')}</Chip>
          </div>
          {floor ? (
            <div className="plan-box" ref={planBox} inert={stale}>
              <FloorPlan floor={floor} title={t('picker.plan', { floor: floor.name })} selected={table && partsOf(table)} look={look} describe={describe}
                bands={groups.map((g) => ({ tables: partsOf(g), look: g.id === tableId && stateOf(g) === 'free' ? 'yours' : stateOf(g) }))}
                onPick={(x) => {
                  // Once more: the next group that this table can be in, and after the last one nothing.
                  const all = choices(x);
                  setTableId(all[all.findIndex((c) => c.id === tableId) + 1]?.id ?? null);
                  reveal(planBox.current?.querySelector(`[data-table="${CSS.escape(x.label)}"]`));
                }}
                party={peopleAt}
                sun={showSound ? null : sun}
                heat={showSound ? (x) => ambienceOf(floor, x).sound : undefined}
                badge={(x) => (!tableId && suggestion && partsOf(suggestion)[0] === x.id ? t('picker.good_fit') : null)}
                fixtureName={(k) => (k === 'bar' || k === 'kitchen' || k === 'wc' ? t(`fixture.${k}`) : undefined)} />
            </div>
          ) : null}
          {floor?.outdoor && floor.north !== undefined && sun && chosen && !showSound ? (
            <p className="sun-line" data-up={sun.altitude > 2 || undefined}><Icon name="sun" size={18} />{t(sun.altitude <= 0 ? 'sun.down' : floor.tables.some((x) => inSun(floor, x, sun)) ? 'sun.hint' : 'sun.behind', { time: f.time(chosen.at, market) })}</p>
          ) : null}
          {!table && suggestion ? <p className="pick-hint"><Icon name="table" size={20} />{t('picker.tap')}</p> : null}
          {showSound ? <p className="hint">{t('picker.sound_hint')}</p> : (
            <ul className="legend">
              <li data-look="free">{t('state.free')}</li><li data-look="held">{t('state.held')}</li><li data-look="taken">{t('state.taken')}</li><li data-look="too_small">{t('state.wrong_size')}</li>
            </ul>
          )}
          {suggestion === null && service ? (
            <div className="notice-box"><p>{rush ? t('picker.busy', { time: f.time(chosen!.at, market) }) : t('picker.full', { n: party })}</p>
              {change ? null : <Button kind="soft" icon="bell" busy={wait.isPending} onClick={join ?? (() => wait.mutate({ venueId: venue.id, date, service, party }, { onSuccess: () => say(t('picker.waiting', { n: BRAND.waitlistHoldMinutes }), 'good') }))}>{t('picker.wait')}</Button>}
            </div>
          ) : null}
          {suggestion === null && wait.isSuccess ? <NotifyOffer side="guest">{t('push.for_wait')}</NotifyOffer> : null}
        </>
      )}

      {table && tableFloor && chosen ? (
        <div className="pick-bar" aria-live="polite">
          <div>
            <b>{t('table.name', { label: table.label })}</b><span>{t('table.seats', { n: table.seats })}</span>
            {state === 'free' ? <p>{f.list(words(tableFloor, table))}{spell ? <span className="spell"><Icon name="sun" size={15} />{t(spell.from > chosen.at ? 'sun.from' : 'sun.until', { from: f.time(spell.from, market), to: f.time(spell.to, market) })}</span> : null}</p>
              : state === 'too_small' ? <p>{t('table.too_small', { n: table.seats })}</p>
                : state === 'too_big' ? <p>{t('table.too_big', { n: table.minParty })}</p>
                  : <p>{t(state === 'held' ? 'table.held' : rush && state === 'closed' ? 'table.busy' : 'table.taken')} {nextFree ? t('table.free_at', { time: f.time(nextFree.at, market) }) : ''}</p>}
            <button type="button" className="look" onClick={() => setSeated(true)}><Icon name="eye" size={18} />{t('view.open')}</button>
          </div>
          {state === 'free' && change ? <Button busy={busy} disabled={same || changed instanceof SentoError} onClick={store}>{t(same ? 'change.same' : 'change.do')}</Button>
            : state === 'free' ? <Button busy={busy} onClick={join ?? book}>{join ? t('table.join') : deposit ? t('table.hold', { price: f.money(deposit, market.currency) }) : t('table.book')}</Button>
            : nextFree ? <Button kind="soft" onClick={() => setWanted(nextFree.at)}>{t('table.go_to', { time: f.time(nextFree.at, market) })}</Button> : null}
        </div>
      ) : null}
      {seated && table && tableFloor ? <Suspense><FromChair key={table.id} floor={tableFloor} table={table} surface={venue.look.surface} bar={venue.kind === 'bar'} high={venue.moods.includes('rooftop')} sun={sun} people={peopleAt} onClose={() => setSeated(false)} /></Suspense> : null}
      {changed ? (
        <p className="deposit-line" role="status"><Icon name="wallet" size={18} /><span>{changed instanceof SentoError
          ? changed.code === 'deposit_too_low' ? t('change.too_low', { price: f.money(Number(changed.data.deposit), market.currency) }) : explain(changed)
          : changed.deposit ? `${changed.back ? t('change.back', { price: f.money(changed.back, market.currency) }) : t('change.along', { price: f.money(changed.deposit, market.currency) })} ${untilText(freeCancelUntil(changed.terms, changed.startsAt))}`
            : t('change.free')}</span></p>
      ) : null}
      {chosen && !change && venue.deposit.mode !== 'none' ? (
        <p className="deposit-line"><Icon name="wallet" size={18} />{t('deposit.promise')} {untilText(deadline)}</p>
      ) : null}
    </section>
  );
}

/** An offer or event, when it is on, and a way to the tables of that evening. */
function OfferBlock({ offer: o, venue: v, onTables }: { offer: Offer; venue: VenuePage; onTables: (at: number) => void }) {
  const t = useText();
  const f = useFormats();
  const api = useApi();
  const dates = useOfferDates();
  const { timeZone } = v.market;
  const first = mealFor(o, v, timeZone, api.now());
  return (
    <div className="offer wide" data-kind={o.kind}><small><Icon name={o.kind === 'event' ? 'ticket' : 'gift'} size={15} />{f.parts(t(o.kind === 'event' ? 'offer.event' : 'offer.offer'), f.list(o.services.map((s) => t(`service.${s}`))))}</small>
      {o.photo ? <img src={api.photoUrl(o.photo)} width={o.photo.width} height={o.photo.height} alt="" /> : null}<b dir="auto">{o.title}</b><span dir="auto">{o.body}</span>
      <p className="offer-when"><span><Icon name="calendar" size={17} />{dates(o, toLocal(api.now(), timeZone).date)}</span>
        {first === null ? null : <button type="button" className="text-link" aria-label={t('offer.table_for', { title: o.title })} onClick={() => onTables(first)}>{t('offer.table')}</button>}</p></div>
  );
}

/** Without a profile it is for somebody who has a link and no account yet. They see all of it, and `onJoin` is for when they want a table. */
export function VenueScreen({ id, at, profile, onLook, onJoin }: { id: string; at?: number; profile: GuestProfile | null; onLook?: (look: Viewing) => void; onJoin?: () => void }) {
  const t = useText();
  const f = useFormats();
  const nav = useNav();
  const api = useApi();
  const hoursText = useHoursText();
  const daysText = useDaysText();
  const venue = useVenue(id);
  const screen = useRef<HTMLDivElement>(null);
  /** The evening that somebody chose by pressing an event, and how many times they did that. */
  const [evening, setEvening] = useState({ at, n: 0 });
  useEffect(() => {
    const heading = evening.n ? screen.current?.querySelector<HTMLElement>('.picker h2') : null;
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ behavior: glide() });
  }, [evening]);
  useTitle(venue.data?.name);
  if (venue.isPending) return <Loading />;
  if (venue.isLoadingError) {
    const gone = venue.error instanceof SentoError && venue.error.code === 'not_found';
    return <Empty title={t(gone ? 'venue.gone' : 'error.load')} action={<Button onClick={gone ? () => nav.swap({ name: 'explore' }) : nav.back}>{t(gone ? 'venue.others' : 'kit.back')}</Button>} />;
  }
  const v = venue.data;
  const hours = v.services.filter((s) => s.enabled && s.days.length);
  const today = toLocal(api.now(), v.market.timeZone).date;
  const shut = (v.closed ?? []).filter((c) => c.to >= today).slice(0, 4);
  const special = (v.special ?? []).filter((s) => s.date >= today && !closedOn(v.closed, s.date)).slice(0, 4);
  const clock = (time: string) => f.time(Date.UTC(2026, 0, 1, 0, minutesOf(time)), { timeZone: 'UTC' });
  return (
    <div className="screen venue-screen" ref={screen}>
      <div className="venue-art"><VenueTable look={v.look} variant={v.name.length} /><IconButton icon="back" label={t('kit.back')} onClick={nav.back} />{profile ? <SaveButton id={v.id} name={v.name} /> : null}</div>
      <div className="venue-intro"><div className="venue-head">
        <h1>{v.name}</h1>
        <p className="venue-line">{t('card.where', { what: kindLine(v, t, f), area: f.parts(v.area, v.town) })}</p>
        {v.sample ? <p className="sample-note"><Icon name="bell" size={17} />{t('venue.sample')}</p> : null}
        <div className="card-facts"><Rating value={v.rating} count={v.ratingCount} />{profile ? <Way metres={distanceMetres(profile.home, v.location)} /> : null}<span><Icon name="wallet" size={17} />{t('card.each', { price: f.money(v.averagePerGuest, v.market.currency) })}</span>
          {v.entryAge > 0 ? <span><Icon name="lock" size={16} />{t('card.from_age', { age: v.entryAge })}</span> : null}</div>
        {profile ? <NewsSwitch id={v.id} /> : null}
        {v.about ? <p className="about" dir="auto">{v.about}</p> : null}
      </div>
      {v.offers.map((o) => <OfferBlock key={o.id} offer={o} venue={v} onTables={(first) => setEvening({ at: first, n: evening.n + 1 })} />)}</div>
      {v.photos.length ? <ul className="photos" aria-label={t('venue.photos')}>{v.photos.map((p, i) => <li key={p.id}><img src={api.photoUrl(p)} width={p.width} height={p.height} alt={t('photo.alt', { n: i + 1, name: v.name })} loading="lazy" /></li>)}</ul> : null}
      <TablePicker key={evening.n} venue={v} at={evening.at} onLook={onLook} onJoin={onJoin} />
      <div className="venue-rest"><section className="venue-block"><h2>{t('menu.title')}</h2>
        {v.access !== 'ok' && v.servesAlcohol && v.access !== 'not_sold' ? <p className="hint">{t('menu.no_alcohol_shown')}</p> : null}
        <Menu menu={v.menu} diets={profile?.diets ?? []} currency={v.market.currency} /></section>
      {v.features.length + v.diets.length ? <section className="venue-block"><h2>{t('venue.good')}</h2>
        <ul className="ticks">{v.features.map((x) => <li key={x}><Icon name="check" size={17} />{t(`feature.${x}`)}</li>)}{v.diets.map((x) => <li key={x}><Icon name="check" size={17} />{t(`diet.${x}`)}</li>)}</ul></section> : null}
      <section className="venue-block"><h2>{t('venue.hours')}</h2>
        <dl className="hours">{hours.map((s) => <div key={s.key}><dt>{t(`service.${s.key}`)}</dt><dd>{clock(s.opens)}–{clock(s.closes)}<small>{f.parts(daysText(s.days), t('venue.last', { time: clock(s.lastSeating) }))}</small></dd></div>)}</dl>
        {special.map((s) => <p key={s.date} className="hint"><b>{f.day(s.date, today)}</b>: <span dir="auto">{[hoursText(s.services), s.note].filter(Boolean).join('. ')}</span></p>)}
        {shut.map((c) => <p key={c.from} className="hint">{t('venue.closed', { days: c.from === c.to ? f.day(c.from, today) : t('offer.range', { from: f.day(c.from, today), to: f.day(c.to, today) }) })} <span dir="auto">{c.note}</span></p>)}</section>
        <Reach venue={v} market={v.market} />
        <ReportLink venueId={v.id} />
      </div>
    </div>
  );
}
