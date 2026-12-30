import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  canCallOff, canMarkNoShow, closedOn, currencyDigits, dietsAt, isActive, settleBill, tableOf, toLocal, windowsOn,
  type Market, type FloorTable, type Reservation, type ServiceKey, type Venue,
} from '@sento/core';
import { useAction, useNow, useVenueDay } from '../api/context.tsx';
import { FloorPlan, type Look } from '../floor/FloorPlan.tsx';
import { DayStrip } from '../guest/Explore.tsx';
import type { Viewing } from '../guest/VenueScreen.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chip, Empty, Field, Loading, Segmented, Sheet, useRun, useSay } from '../ui/kit.tsx';
import { NotifyOffer } from '../ui/Notify.tsx';
import { ClosedDay, CloseThisDay } from './Closed.tsx';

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

function BookingCard({ venue, market, r }: { venue: Venue; market: Market; r: Reservation }) {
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
  const diets = own ? [] : dietsAt(r);
  return (
    <article className="host-booking" data-status={r.status} data-source={r.source}>
      <header><b>{own ? t(`source.${r.source as 'block'}`) : r.guestName}</b><span>{f.parts(f.time(r.startsAt, market), r.source === 'walk_in' || r.source === 'app' ? t('people', { n: r.party }) : '')}</span></header>
      {r.arrivedAt && r.status === 'confirmed' ? <p className="good-note"><Icon name="check" size={17} />{t('host.at_door')}</p> : null}
      {r.lateMinutes && r.status === 'confirmed' ? <p className="hint"><Icon name="clock" size={16} /> {t('host.late', { n: r.lateMinutes })}</p> : null}
      {r.occasion || diets.length ? <p className="host-notes">{r.occasion ? <span>{t(`occasion.${r.occasion}`)}</span> : null}{diets.map((d) => <span key={d.diet}>{d.people > 1 ? t('host.diet', { n: d.people, diet: t(`diet.${d.diet}`) }) : t(`diet.${d.diet}`)}</span>)}</p> : null}
      {r.guests.length ? <p className="hint">{f.parts(t('host.answered', { n: tableOf(r).filter((g) => g.coming).length, party: r.party }), f.list(tableOf(r).filter((g) => g.coming).map((g) => g.name)))}</p> : null}
      {r.source === 'app' ? <p className="host-money"><span>{t('booking.code')} <b>{r.code}</b></span>{r.depositAmount ? <span>{t(`deposit.host_${r.depositStatus as 'paid'}`, { price: f.money(r.depositAmount, r.currency) })}</span> : null}</p> : null}
      {r.status === 'confirmed' && r.source === 'app' ? (
        <div className="two-buttons"><Button busy={busy} icon="chair" onClick={() => run(() => checkIn.mutateAsync(r.id))}>{t('host.seat')}</Button>
          {canMarkNoShow(venue, r, now) ? <Button kind="line" busy={busy} onClick={() => run(() => noShow.mutateAsync(r.id))}>{t('host.no_show')}</Button> : null}</div>
      ) : null}
      {canCallOff(r) ? <button type="button" className="text-link" onClick={() => setSure(true)}>{t('host.cannot')}</button> : null}
      {sure ? (
        <Sheet title={t('host.call_off_title', { name: r.guestName })} onClose={() => setSure(false)} footer={<><Button kind="line" onClick={() => setSure(false)}>{t('cancel.stay')}</Button><Button kind="danger" busy={busy} onClick={async () => {
          if (await run(() => callOff.mutateAsync(r.id))) say(t('host.called_off', { name: r.guestName }), 'good');
          setSure(false);
        }}>{t('host.call_off')}</Button></>}>
          <p>{r.depositStatus === 'paid' ? t('host.call_off_paid', { price: f.money(r.depositAmount, r.currency) }) : t('host.call_off_free')}</p><p>{t('host.call_off_table', { table: r.tableLabel })}</p>
        </Sheet>
      ) : null}
      {r.status === 'seated' && r.source === 'app' ? <Bill venue={venue} r={r} market={market} /> : null}
      {own && isActive(r.status) ? <Button wide kind="soft" icon="undo" busy={busy} onClick={() => run(() => free.mutateAsync(r.id))}>{t('host.free')}</Button> : null}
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
  const today = toLocal(now, market.timeZone).date;
  const [date, setDate] = useState(today);
  const [service, setService] = useState<ServiceKey | null>(null);
  const [floorIndex, setFloorIndex] = useState(0);
  const [tableId, setTableId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, run] = useRun();
  const day = useVenueDay(venue.id, date);
  const checkIn = useAction((api, value: string) => api.checkIn(venue.id, value), REFRESH);
  const take = useAction((api, input: { table: string; source: 'walk_in' | 'phone' | 'block' }) => api.takeTable(venue.id, input.table, date, current!, input.source), REFRESH);

  const windows = useMemo(() => windowsOn(venue.services, date, market.timeZone), [venue.services, date, market.timeZone]);
  const running = windows.find((w) => w.closes > now) ?? windows.at(-1);
  const current = windows.some((w) => w.key === service) ? service : running?.key ?? null;
  // Follow the evening: when the date in the demo jumps, so does this screen.
  useEffect(() => setDate(today), [today]);

  // In the demo, show the same day and meal the guest is choosing a table for.
  useEffect(() => {
    if (focus?.date) setDate(focus.date);
    if (focus?.service) setService(focus.service);
  }, [focus?.date, focus?.service]);

  const floors = day.data?.floors ?? venue.floors;
  const floor = floors[floorIndex] ?? floors[0]!;
  const inService = (day.data?.reservations ?? []).filter((r) => r.service === current);
  const live = inService.filter((r) => isActive(r.status));
  const at = (table: FloorTable) => live.filter((r) => r.tableId === table.id).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  /** The booking that decides a table's colour: who is sitting there, then who needs attention, then who comes next. */
  const lead = (table: FloorTable): Reservation | undefined => {
    const urgency = (r: Reservation) => (r.status === 'seated' ? 0 : r.arrivedAt ? 1 : r.status === 'held' ? 2 : 3);
    return at(table).sort((a, b) => urgency(a) - urgency(b) || a.startsAt.localeCompare(b.startsAt))[0];
  };
  const look = (table: FloorTable): Look => {
    const first = lead(table);
    if (!table.bookable && !first) return 'closed';
    if (!first) return 'free';
    if (first.source === 'block') return 'closed';
    return first.status === 'seated' ? 'seated' : first.status === 'held' ? 'held' : first.arrivedAt ? 'due' : 'taken';
  };
  const tables = floors.flatMap((x) => x.tables);
  const table = tables.find((x) => x.id === tableId) ?? null;
  const guests = live.reduce((n, r) => n + (r.source === 'block' ? 0 : r.party), 0);
  const free = tables.filter((x) => x.bookable && at(x).length === 0).length;
  const deposits = inService.filter((r) => ['paid', 'credited', 'kept'].includes(r.depositStatus)).reduce((n, r) => n + r.depositAmount, 0);
  const waiting = day.data?.waiting.filter((w) => w.service === current) ?? [];
  const shut = closedOn(venue.closed, date);
  const left = (day.data?.reservations ?? []).filter(canCallOff).length;
  const pick = (id: string) => {
    setTableId(id === tableId ? null : id);
    const i = floors.findIndex((x) => x.tables.some((y) => y.id === id));
    if (i >= 0) setFloorIndex(i);
  };
  const enter = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await checkIn.mutateAsync(code);
      setCode('');
      setTableId(r.tableId);
      say(t('host.seated', { name: r.guestName, table: r.tableLabel }), 'good');
    });
  };

  return (
    <div className="tonight">
      <div className="tonight-top">
        <DayStrip value={date} today={today} onChange={(d) => (setDate(d), setTableId(null))} />
        {windows.length > 1 && current ? <Segmented<ServiceKey> label={t('picker.service')} value={current} onChange={(s) => (setService(s), setTableId(null))} options={windows.map((w) => ({ value: w.key, label: t(`service.${w.key}`) }))} /> : null}
      </div>
      <NotifyOffer side="venue">{t('push.for_venue')}</NotifyOffer>
      {shut ? <ClosedDay key={date} venue={venue} market={market} date={date} days={shut} left={left} /> : null}
      {shut && !left ? null : !current ? <Empty title={t('picker.closed')} /> : day.isPending ? <Loading /> : (
        <>
          <dl className="figures">
            <div><dd>{f.number(guests)}</dd><dt>{t('host.guests')}</dt></div><div><dd>{f.number(free)}</dd><dt>{t('host.free_tables')}</dt></div><div><dd>{f.money(deposits, market.currency)}</dd><dt>{t('host.deposits')}</dt></div>
          </dl>
          <div className="tonight-body">
            <div className="tonight-plan">
              {floors.length > 1 ? <div className="chips">{floors.map((x, i) => <Chip key={x.id} on={i === floorIndex} onClick={() => setFloorIndex(i)}>{x.name}</Chip>)}</div> : null}
              <div className="plan-box"><FloorPlan floor={floor} title={t('picker.plan', { floor: floor.name })} look={look} selected={tableId} onPick={(x) => pick(x.id)}
                party={(x) => {
                  const r = lead(x);
                  return r?.status === 'seated' ? r.party : 0;
                }}
                badge={(x) => {
                  const r = lead(x);
                  return r && r.status !== 'seated' && r.source !== 'block' ? f.time(r.startsAt, market) : null;
                }}
                describe={(x) => t('table.describe', { label: x.label, n: x.seats, state: t(`look.${look(x) as 'free'}`) })}
                fixtureName={(k) => (k === 'bar' || k === 'kitchen' || k === 'wc' ? t(`fixture.${k}`) : undefined)} /></div>
              <ul className="legend"><li data-look="free">{t('look.free')}</li><li data-look="taken">{t('look.taken')}</li><li data-look="seated">{t('look.seated')}</li><li data-look="closed">{t('look.closed')}</li></ul>
            </div>
            <aside className="tonight-side">
              {table ? (
                <section className="table-panel" aria-live="polite">
                  <h3>{t('table.name', { label: table.label })}<small>{t('table.seats', { n: table.seats })}</small></h3>
                  {at(table).map((r) => <BookingCard key={r.id} venue={venue} market={market} r={r} />)}
                  {at(table).length === 0 ? (
                    <><p className="hint">{t('host.is_free')}</p>
                      <div className="stack">
                        <Button wide icon="chair" busy={busy} onClick={() => run(() => take.mutateAsync({ table: table.id, source: 'walk_in' }))}>{t('host.walk_in')}</Button>
                        <Button wide kind="soft" icon="phone" busy={busy} onClick={() => run(() => take.mutateAsync({ table: table.id, source: 'phone' }))}>{t('host.phone')}</Button>
                        <Button wide kind="line" icon="lock" busy={busy} onClick={() => run(() => take.mutateAsync({ table: table.id, source: 'block' }))}>{t('host.block')}</Button>
                      </div></>
                  ) : null}
                </section>
              ) : null}
              <form className="code-form" onSubmit={enter}>
                <label htmlFor={`code-${venue.id}`}>{t('host.code')}</label>
                <div><input id={`code-${venue.id}`} autoCapitalize="characters" autoComplete="off" maxLength={5} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="K7PQM" /><Button type="submit" busy={busy} disabled={code.length < 5}>{t('host.check')}</Button></div>
              </form>
              <section><h3>{t('host.list')}</h3>
                {live.filter((r) => r.source !== 'block').length === 0 ? <p className="hint">{t('host.no_list')}</p> : (
                  <ul className="arrivals">{live.filter((r) => r.source !== 'block').map((r) => (
                    <li key={r.id}><button type="button" data-status={r.arrivedAt && r.status === 'confirmed' ? 'arrived' : r.status} aria-pressed={r.tableId === tableId} onClick={() => pick(r.tableId)}>
                      <time>{f.time(r.startsAt, market)}</time><span><b>{r.source === 'app' ? r.guestName : t(`source.${r.source as 'block'}`)}</b><small>{r.source === 'phone' ? '' : t('people', { n: r.party })}</small></span><i>{r.tableLabel}</i>
                    </button></li>
                  ))}</ul>
                )}
                {waiting.length ? <p className="hint"><Icon name="bell" size={16} /> {t('host.waiting', { n: waiting.length })}</p> : null}
                {mayClose && !shut ? <CloseThisDay key={date} venue={venue} market={market} date={date} /> : null}
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
