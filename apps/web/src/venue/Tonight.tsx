import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  arrivals, businessDate, canCallOff, canMarkNoShow, canMoveTo, canRewrite, claimOf, closedOn, comingAt, currencyDigits, dietsAt, isActive, MINUTE, overlaps, partsOf, placesOf, settleBill, stay, stillAt, sunAt, tableOf, tablesFor, windowsOn,
  type Market, type FloorTable, type Reservation, type ServiceKey, type Venue,
} from '@sento/core';
import { useAction, useApi, useNow, useVenueDay } from '../api/context.tsx';
import { FloorPlan, type Look } from '../floor/FloorPlan.tsx';
import { DayStrip } from '../guest/Explore.tsx';
import type { Viewing } from '../guest/VenueScreen.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { reveal } from '../ui/calm.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chip, Empty, Failed, Field, Loading, Segmented, Sheet, useRun, useSay } from '../ui/kit.tsx';
import { NotifyOffer } from '../ui/Notify.tsx';
import { ByHand, takenAt, timesLeft } from './ByHand.tsx';
import { ClosedDay, CloseThisDay } from './Closed.tsx';
import { Paper } from './Paper.tsx';
import { Rush } from './Rush.tsx';

const REFRESH = ['day', 'floor', 'discover', 'reservations'];

export function parseAmount(text: string, currency: string): number | null {
  const plain = text.replace(/,/g, '.').replace(/[^\d.]/g, '');
  const n = Number(plain);
  return plain === '' || !Number.isFinite(n) ? null : Math.round(n * 10 ** currencyDigits(currency));
}

function Bill({ venue, r, market }: { venue: Venue; r: Reservation; market: Market }) {
  const t = useText();
  const f = useFormats();
  const say = useSay();
  const [text, setText] = useState('');
  const [busy, run] = useRun();
  const close = useAction((api, total: number) => api.closeBill(venue.id, r.id, total), REFRESH);
  const total = parseAmount(text, market.currency);
  const deposit = r.depositStatus === 'paid' ? r.depositAmount : 0;
  const s = total === null ? null : settleBill(total, deposit);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (total === null) return;
    void run(async () => {
      await close.mutateAsync(total);
      say(t('host.closed', { table: r.tableLabel }), 'good');
    });
  };
  return (
    <form className="bill" onSubmit={submit}>
      <Field label={t('host.bill')}>{(id) => <input id={id} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder={f.money(venue.averagePerGuest * Math.max(1, r.party), market.currency)} />}</Field>
      {s && deposit > 0 ? <p className="bill-split"><span>{t('receipt.deposit')} <b>−{f.money(s.credited, market.currency)}</b></span><span>{t('host.collect')} <b>{f.money(s.due, market.currency)}</b></span></p> : null}
      <Button type="submit" wide busy={busy} disabled={total === null}>{t('host.close')}</Button>
    </form>
  );
}

/** They have said when they will be there, and are not there yet. */
const onTheWay = (r: Reservation): boolean => Boolean(r.eta) && r.status === 'confirmed' && !r.arrivedAt;

/** `next`: nobody else comes to this table before them. `waits`: somebody else is still there. */
function BookingCard({ venue, market, r, next, waits, visits, onMove, onRewrite }: { venue: Venue; market: Market; r: Reservation; next: boolean; waits: boolean; visits: number | undefined; onMove: () => void; onRewrite: () => void }) {
  const t = useText();
  const f = useFormats();
  const now = useNow(5000);
  const say = useSay();
  const [busy, run] = useRun();
  const [sure, setSure] = useState(false);
  const checkIn = useAction((api, id: string) => api.checkIn(venue.id, id), REFRESH);
  const callOff = useAction((api, id: string) => api.callOff(venue.id, id), REFRESH);
  const noShow = useAction((api, id: string) => api.markNoShow(venue.id, id), REFRESH);
  const free = useAction((api, id: string) => api.freeTable(venue.id, id), REFRESH);
  const own = r.source !== 'app';
  const name = r.guestName || t(`source.${r.source as 'block'}`);
  const diets = own ? [] : dietsAt(r);
  const due = r.status === 'confirmed' && r.source !== 'block';
  const missed = due && !own && canMarkNoShow(venue, r, now);
  return (
    <article className="host-booking" data-status={r.status} data-source={r.source}>
      <header><b dir="auto">{name}</b><span>{f.parts(f.time(r.startsAt, market), r.party ? t('people', { n: r.party }) : '')}</span></header>
      {r.parts ? <p className="good-note"><Icon name="link" size={17} />{t('table.name', { label: r.tableLabel })}</p> : null}
      {r.note ? <p className="hint" dir="auto">{r.note}</p> : null}
      {r.phone ? <a className="host-call" href={`tel:${r.phone.replace(/[^\d+]/g, '')}`}><Icon name="phone" size={18} />{r.phone}</a> : null}
      {r.arrivedAt && r.status === 'confirmed' ? <p className="good-note"><Icon name="check" size={17} />{t('host.at_door')}</p> : null}
      {onTheWay(r) ? <p className="hint"><Icon name="bike" size={16} /> {t('host.way', { time: f.time(r.eta!, market) })}</p> : null}
      {r.lateMinutes && r.status === 'confirmed' ? <p className="hint"><Icon name="clock" size={16} /> {t('host.late', { n: r.lateMinutes })}</p> : null}
      {r.occasion || diets.length || visits !== undefined ? <p className="host-notes">{visits !== undefined ? <span>{visits ? t('host.visits', { n: visits }) : t('host.first_time')}</span> : null}{r.occasion ? <span>{t(`occasion.${r.occasion}`)}</span> : null}{diets.map((d) => <span key={d.diet}>{d.people > 1 ? t('host.diet', { n: d.people, diet: t(`diet.${d.diet}`) }) : t(`diet.${d.diet}`)}</span>)}</p> : null}
      {r.guests.length ? <p className="hint">{f.parts(t('host.answered', { n: tableOf(r).filter((g) => g.coming).length, party: r.party }), f.list(tableOf(r).filter((g) => g.coming).map((g) => g.name)))}</p> : null}
      {r.source === 'app' ? <p className="host-money"><span>{t('booking.code')} <b>{r.code}</b></span>{r.depositAmount ? <span>{t(`deposit.host_${r.depositStatus as 'paid'}`, { price: f.money(r.depositAmount, r.currency) })}</span> : null}</p> : null}
      {due && waits && (r.arrivedAt || now > Date.parse(r.startsAt) - 30 * MINUTE) ? <p className="hint">{t('host.still_there')}</p> : null}
      {(due && !waits) || missed ? (
        <div className="two-buttons">
          {waits ? null : <Button kind={next ? 'main' : 'line'} busy={busy} icon="chair" onClick={() => run(() => checkIn.mutateAsync(r.id))}>{t('host.seat')}</Button>}
          {missed ? <Button kind="line" busy={busy} onClick={() => run(() => noShow.mutateAsync(r.id))}>{t('host.no_show')}</Button> : null}
        </div>
      ) : null}
      {canMoveTo(r) ? (
        <div className="host-links">
          {canRewrite(r) ? <button type="button" className="text-link" onClick={onRewrite}>{t('hand.change')}</button> : null}
          <button type="button" className="text-link" onClick={onMove}>{t('host.move')}</button>
          {canCallOff(r) ? <button type="button" className="text-link" onClick={() => setSure(true)}>{t('host.cannot')}</button> : null}
        </div>
      ) : null}
      {sure ? (
        <Sheet title={t('host.call_off_title', { name: r.guestName })} onClose={() => setSure(false)} footer={<><Button kind="line" onClick={() => setSure(false)}>{t('cancel.stay')}</Button><Button kind="danger" busy={busy} onClick={async () => {
          if (await run(() => callOff.mutateAsync(r.id))) say(t('host.called_off', { name: r.guestName }), 'good');
          setSure(false);
        }}>{t('host.call_off')}</Button></>}>
          <p>{r.depositStatus === 'paid' ? t('host.call_off_paid', { price: f.money(r.depositAmount, r.currency) }) : t('host.call_off_free')}</p><p>{t('host.call_off_table', { table: r.tableLabel })}</p>
        </Sheet>
      ) : null}
      {r.status === 'seated' && r.source === 'app' ? <Bill venue={venue} r={r} market={market} /> : null}
      {own && isActive(r.status) ? <Button wide kind="soft" icon="undo" busy={busy} onClick={() => run(() => free.mutateAsync(r.id))}>{t(r.source === 'block' ? 'host.free' : r.status === 'seated' ? 'host.left' : 'host.phone_off')}</Button> : null}
      {r.status === 'held' ? <p className="hint">{t('host.paying')}</p> : null}
    </article>
  );
}

/** `mayClose`: hosts run the evening, but whether there is one is up to the manager. */
export function Tonight({ venue, market, mayClose, focus }: { venue: Venue; market: Market; mayClose: boolean; focus?: Viewing | null }) {
  const t = useText();
  const f = useFormats();
  const say = useSay();
  const now = useNow(15_000);
  // At half past midnight a bar is still in the evening of the day before.
  const today = businessDate(now, market.timeZone);
  const [date, setDate] = useState(today);
  const [service, setService] = useState<ServiceKey | null>(null);
  const [floorIndex, setFloorIndex] = useState(0);
  const [tableId, setTableId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [movingId, setMovingId] = useState<string | null>(null);
  const [writing, setWriting] = useState<Reservation | 'new' | null>(null);
  /** Counts, so that a second press prints again where the browser never says that the first one is done. */
  const [printing, setPrinting] = useState(0);
  const printed = useCallback(() => setPrinting(0), []);
  const { real } = useApi();
  const [busy, run] = useRun();
  const day = useVenueDay(venue.id, date);
  const checkIn = useAction((api, value: string) => api.checkIn(venue.id, value), REFRESH);
  const take = useAction((api, input: { table: string; source: 'walk_in' | 'block' }) => api.takeTable(venue.id, input.table, date, current!, input.source), REFRESH);
  const move = useAction((api, to: { id: string; tableId: string }) => api.moveTo(venue.id, to.id, to.tableId), REFRESH);

  const windows = useMemo(() => windowsOn(venue, date, market.timeZone), [venue, date, market.timeZone]);
  const running = windows.find((w) => w.closes > now) ?? windows.at(-1);
  const current = windows.some((w) => w.key === service) ? service : running?.key ?? null;
  // Follow the evening: when the date in the demo jumps, so does this screen.
  useEffect(() => setDate(today), [today]);

  // In the demo, show the same day and meal the guest is choosing a table for.
  useEffect(() => {
    if (focus?.date) setDate(focus.date);
    if (focus?.service) setService(focus.service);
  }, [focus?.date, focus?.service]);

  // Until the new day has loaded this still shows the last one. Dim it, and let nobody think that these guests come then.
  const stale = day.isPlaceholderData;
  const floors = day.data?.floors ?? venue.floors;
  const floor = floors[floorIndex] ?? floors[0]!;
  const bookings = day.data?.reservations ?? [];
  const inService = bookings.filter((r) => r.service === current);
  const live = inService.filter((r) => isActive(r.status));
  const window = windows.find((w) => w.key === current);
  const over = window !== undefined && now >= window.closes;
  /** From an hour before a meal, its plan is also about who is in the room now. */
  const on = window !== undefined && !over && now > window.opens - 60 * MINUTE;
  /** Guests of the meal before who are still there: their table is not free, whatever was planned. */
  const lingering = on ? bookings.filter((r) => r.status === 'seated' && r.service !== current && Date.parse(r.startsAt) < window.opens) : [];
  const at = (table: FloorTable) => [...live, ...lingering].filter((r) => tablesFor(r).includes(table.id)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  /** The booking that decides a table's colour: who is sitting there, then who needs attention, then who comes next. */
  const lead = (table: FloorTable): Reservation | undefined => {
    const urgency = (r: Reservation) => (r.status === 'seated' ? 0 : r.arrivedAt ? 1 : r.status === 'held' ? 2 : 3);
    return at(table).sort((a, b) => urgency(a) - urgency(b) || a.startsAt.localeCompare(b.startsAt))[0];
  };
  /** The guests who are about to get another table. Gone as soon as they cancel or go home. */
  const moving = bookings.find((r) => r.id === movingId && canMoveTo(r)) ?? null;
  const nameOf = (r: Reservation) => r.guestName || t(`source.${r.source as 'phone'}`);
  const mayTake = (table: FloorTable, r: Reservation) => {
    const claim = claimOf(r, venue, market);
    if (r.status === 'seated' && stillAt(bookings, partsOf(table), r.id)) return false;
    return claim !== null && !takenAt(table, bookings, venue, market, r.id).some((c) => overlaps(c, claim));
  };
  /** This table, and then all of those that it goes together with. */
  const placesAt = (table: FloorTable) => [table, ...placesOf(floors).filter((x) => x.parts?.includes(table.id))];
  /** Where these guests sit when somebody presses this table for them. When they are too many for it, that is a group of tables. */
  const placeFor = (table: FloorTable, r: Reservation) => {
    const enough = placesAt(table).filter((x) => x.seats >= r.party);
    return enough.find((x) => mayTake(x, r)) ?? enough[0] ?? table;
  };
  const look = (table: FloorTable): Look => {
    if (moving) return tablesFor(moving).includes(table.id) ? 'yours' : mayTake(placeFor(table, moving), moving) ? 'free' : 'taken';
    const first = lead(table);
    if (!table.bookable && !first) return 'closed';
    if (!first) return 'free';
    if (first.source === 'block') return 'closed';
    return first.status === 'seated' ? 'seated' : first.status === 'held' ? 'held' : first.arrivedAt ? 'due' : 'taken';
  };
  const tables = floors.flatMap((x) => x.tables);
  /** How many of them sit at this table: a group fills its tables one after the other. */
  const sittingAt = (table: FloorTable, r: Reservation) => {
    const before = tablesFor(r).slice(0, tablesFor(r).indexOf(table.id));
    return Math.max(0, r.party - tables.reduce((n, x) => n + (before.includes(x.id) ? x.seats : 0), 0));
  };
  const table = tables.find((x) => x.id === tableId) ?? null;
  const expected = live.filter((r) => r.source !== 'block');
  const guests = expected.reduce((n, r) => n + r.party, 0);
  const free = tables.filter((x) => x.bookable && at(x).length === 0).length;
  const deposits = inService.filter((r) => ['paid', 'credited', 'kept'].includes(r.depositStatus)).reduce((n, r) => n + r.depositAmount, 0);
  const waiting = day.data?.waiting.filter((w) => w.service === current) ?? [];
  const shut = closedOn(venue.closed, date);
  const [booked, calls] = [bookings.filter(canCallOff).length, bookings.filter(canRewrite).length];

  const show = (id: string | null) => {
    setMovingId(null);
    setTableId(id);
    const i = floors.findIndex((x) => x.tables.some((y) => y.id === id));
    if (i >= 0) setFloorIndex(i);
  };
  const pick = (to: FloorTable) => {
    if (!moving) return show(to.id === tableId ? null : to.id);
    if (tablesFor(moving).includes(to.id)) return setMovingId(null);
    const place = placeFor(to, moving);
    if (!mayTake(place, moving)) return say(t('host.move_taken', { table: place.label }));
    void run(async () => {
      await move.mutateAsync({ id: moving.id, tableId: place.id });
      say(t('host.moved_to', { name: nameOf(moving), table: place.label }), 'good');
      show(to.id);
    });
  };
  // On a phone the plan is above the booking, so bring them there, and back when they think better of it.
  const [plan, note] = [useRef<HTMLDivElement>(null), useRef<HTMLDivElement>(null)];
  const noteId = useId();
  const isMoving = moving !== null;
  useEffect(() => {
    if (!isMoving) return;
    const from = document.activeElement as HTMLElement | null;
    reveal(plan.current);
    note.current?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement === document.body) from?.focus({ preventScroll: true });
    };
  }, [isMoving]);

  const here = table ? at(table) : [];
  const taken = table ? takenAt(table, bookings, venue, market) : [];
  const times = table && current ? timesLeft(venue, market, date, current, taken, now) : [];
  // No daylight on the plan of an evening after sunset. By day it only looks friendly: staff do not choose a table by the sun.
  const sun = window ? sunAt(Math.min(window.lastSeating, Math.max(window.opens, now)), venue.location) : null;
  const dark = sun && sun.altitude <= 0 ? sun : null;
  /** How many guests come in from then on, for half an hour. Whoever walks in counts, but not somebody who is ringing right now. */
  const coming = (from: number, but?: string) => comingAt(bookings.filter((r) => isActive(r.status) && r.source !== 'block' && r.id !== but).map((r) => ({ at: Date.parse(r.startsAt), guests: r.party })), from);
  const slots = window ? arrivals(window).map((from) => ({ at: from, time: f.time(from, market), guests: coming(from) })) : [];
  /** Walk-ins sit down for one turn, so a table that is booked for later may still do. */
  const turn = on ? stay(window, Math.max(window.opens, Math.min(now, window.lastSeating))) : null;
  const sits = table ? stillAt(bookings, [table.id]) : undefined;
  const walkIn = turn !== null && !sits && !taken.some((c) => overlaps(c, turn));
  const next = walkIn ? taken.map((c) => c.from).filter((from) => from > now).sort((a, b) => a - b)[0] : undefined;
  const enter = (e: FormEvent) => {
    e.preventDefault();
    const find = (r: Reservation) => {
      if (r.service !== current) setService(r.service);
      show(tablesFor(r)[0]!);
    };
    // Their table first: when they cannot sit down yet, that is where the host sees why.
    const theirs = bookings.find((r) => r.code === code);
    if (theirs) find(theirs);
    void run(async () => {
      const r = await checkIn.mutateAsync(code);
      setCode('');
      find(r);
      say(t('host.seated', { name: r.guestName, table: r.tableLabel }), 'good');
    });
  };

  return (
    <div className="tonight">
      <div className="tonight-top">
        <DayStrip value={date} today={today} onChange={(d) => (setDate(d), show(null))} />
        {windows.length > 1 && current ? <Segmented<ServiceKey> label={t('picker.service')} value={current} onChange={(s) => (setService(s), show(null))} options={windows.map((w) => ({ value: w.key, label: t(`service.${w.key}`) }))} /> : null}
      </div>
      <NotifyOffer side="venue">{t('push.for_venue')}</NotifyOffer>
      {shut && !stale && !day.isLoadingError ? <ClosedDay key={date} venue={venue} market={market} date={date} days={shut} left={booked} calls={calls} /> : null}
      {writing && table && current ? (
        <ByHand venue={venue} market={market} places={placesAt(table)} day={f.day(date, today)} before={writing === 'new' ? undefined : writing} onClose={() => setWriting(null)}
          comingAt={(from) => coming(from, writing === 'new' ? undefined : writing.id)} timesAt={(x) => timesLeft(venue, market, date, current, takenAt(x, bookings, venue, market, writing === 'new' ? undefined : writing.id), now)} />
      ) : null}
      {day.isLoadingError ? <Failed again={day.refetch} /> : shut && stale ? <Loading /> : shut && !booked && !calls ? null : !current ? <Empty title={t('picker.closed')} /> : day.isPending ? <Loading /> : (
        <>
          <dl className="figures" inert={stale}>
            <div><dd>{f.number(guests)}</dd><dt>{t('host.guests')}</dt></div><div><dd>{f.number(free)}</dd><dt>{t('host.free_tables')}</dt></div><div><dd>{f.money(deposits, market.currency)}</dd><dt>{t('host.deposits')}</dt></div>
          </dl>
          <div className="tonight-body" inert={stale}>
            <div className="tonight-plan" ref={plan}>
              {floors.length > 1 ? <div className="chips">{floors.map((x, i) => <Chip key={x.id} on={i === floorIndex} onClick={() => setFloorIndex(i)}>{x.name}</Chip>)}</div> : null}
              {moving ? <div className="notice-box" role="group" aria-labelledby={noteId} tabIndex={-1} ref={note}><p id={noteId}>{t('host.moving', { name: nameOf(moving) })}</p><Button kind="line" onClick={() => setMovingId(null)}>{t('kit.cancel')}</Button></div> : null}
              <div className="plan-box"><FloorPlan floor={floor} sun={dark} title={t('picker.plan', { floor: floor.name })} look={look} selected={moving ? tablesFor(moving) : tableId} onPick={pick}
                bands={live.filter((r) => r.parts && r.source !== 'block' && floor.tables.some((x) => x.id === r.parts![0])).map((r) => ({ tables: r.parts!, look: r.status === 'seated' ? 'seated' : 'taken' }))}
                party={(x) => {
                  const r = lead(x);
                  return r?.status === 'seated' ? sittingAt(x, r) : 0;
                }}
                badge={(x) => {
                  const r = lead(x);
                  if (!r || r.status === 'seated' || r.source === 'block') return null;
                  if (!onTheWay(r)) return f.time(r.startsAt, market);
                  const left = Math.round((Date.parse(r.eta!) - now) / MINUTE);
                  return left > 0 ? t('host.in', { n: left }) : t('host.any_moment');
                }}
                describe={(x) => t('table.describe', { label: x.label, n: x.seats, state: t(`look.${look(x) as 'free'}`) })}
                fixtureName={(k) => (k === 'bar' || k === 'kitchen' || k === 'wc' ? t(`fixture.${k}`) : undefined)} /></div>
              <ul className="legend"><li data-look="free">{t('look.free')}</li><li data-look="taken">{t('look.taken')}</li><li data-look="seated">{t('look.seated')}</li><li data-look="closed">{t('look.closed')}</li></ul>
            </div>
            <aside className="tonight-side">
              {table ? (
                <section className="table-panel" aria-live="polite">
                  <h3>{t('table.name', { label: table.label })}<small>{t('table.seats', { n: table.seats })}</small></h3>
                  {here.map((r, i) => <BookingCard key={r.id} venue={venue} market={market} r={r} next={!i} waits={sits !== undefined && sits !== r} visits={day.data?.visits[r.id]} onMove={() => setMovingId(r.id)} onRewrite={() => setWriting(r)} />)}
                  {here.length && !walkIn && !times.length ? null : (
                    <div className="table-free">
                      {next ? <p className="hint">{t('host.free_until', { time: f.time(next, market) })}</p> : here.length ? null : <p className="hint">{t(over ? 'host.over' : table.bookable ? 'host.is_free' : 'host.not_bookable')}</p>}
                      {walkIn ? <Button wide kind={here.length ? 'soft' : 'main'} icon="chair" busy={busy} onClick={() => run(() => take.mutateAsync({ table: table.id, source: 'walk_in' }))}>{t('host.walk_in')}</Button> : null}
                      {times.length ? <Button wide kind="soft" icon="phone" onClick={() => setWriting('new')}>{t('host.phone')}</Button> : null}
                      {here.length || over || !table.bookable ? null : <Button wide kind="line" icon="lock" busy={busy} onClick={() => run(() => take.mutateAsync({ table: table.id, source: 'block' }))}>{t('host.block')}</Button>}
                    </div>
                  )}
                </section>
              ) : null}
              <form className="code-form" onSubmit={enter}>
                <label htmlFor={`code-${venue.id}`}>{t('host.code')}</label>
                <div><input id={`code-${venue.id}`} autoCapitalize="characters" autoComplete="off" maxLength={5} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="K7PQM" /><Button type="submit" busy={busy} disabled={code.length < 5}>{t('host.check')}</Button></div>
              </form>
              <section>
                <div className="list-head"><h3>{t('host.list')}</h3>{real && guests ? <button type="button" className="text-link" onClick={() => setPrinting((n) => n + 1)}><Icon name="print" size={18} />{t('host.print')}</button> : null}</div>
                {expected.length === 0 ? <p className="hint">{t('host.no_list')}</p> : (
                  <ul className="arrivals">{expected.map((r) => (
                    <li key={r.id}><button type="button" data-status={r.arrivedAt && r.status === 'confirmed' ? 'arrived' : r.status} aria-pressed={here.includes(r)} onClick={() => show(here.includes(r) ? null : tablesFor(r)[0]!)}>
                      <time>{f.time(r.startsAt, market)}</time><span><b dir="auto">{nameOf(r)}</b><small>{t('people', { n: r.party })}</small>{onTheWay(r) ? <small><Icon name="bike" size={15} /> {f.time(r.eta!, market)}</small> : null}</span><i>{r.tableLabel}</i>
                    </button></li>
                  ))}</ul>
                )}
                {waiting.length ? <p className="hint"><Icon name="bell" size={16} /> {t('host.waiting', { n: waiting.length })}</p> : null}
                {mayClose && !shut ? <CloseThisDay key={date} venue={venue} market={market} date={date} /> : null}
              </section>
            </aside>
            {guests ? <section className="tonight-rush"><h3>{t('host.rush')}</h3><Rush slots={slots} most={venue.pace ?? null} /></section> : null}
            {printing ? <Paper key={printing} venue={venue} market={market} when={f.parts(f.day(date, ''), t(`service.${current}`))} bookings={expected} slots={slots} now={now} onDone={printed} /> : null}
          </div>
        </>
      )}
    </div>
  );
}
