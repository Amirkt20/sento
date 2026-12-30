import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  addressOf, BRAND, calendarFile, canArrive, canChange, canSayLate, canSayWhen, dialOf, freeCancelUntil, graceEnds, planCancel, routeTo, settleBill, toLocal,
  type GuestProfile, type GuestReservation, type Market, type Notice, type Occasion, type PayInput,
} from '@sento/core';
import { useAction, useApi, useMarkets, useNotices, useNow, useReservations } from '../api/context.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { useTitle } from '../ui/arrive.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, Failed, IconButton, Loading, Sheet, Switch, useRun, useSay } from '../ui/kit.tsx';
import { Mark } from '../ui/Logo.tsx';
import { NotifyOffer } from '../ui/Notify.tsx';
import { QrCode } from '../ui/QrCode.tsx';
import { CardForm, takesMoney, type CardHandle } from './CardForm.tsx';
import { settings } from '../api/settings.ts';
import { ConfirmEmail, mayConfirm } from './ConfirmEmail.tsx';
import { useNav } from './nav.ts';
import { OnMyWay } from './OnMyWay.tsx';
import { GoDutch, Invite } from './Party.tsx';

/** `wait`: what to show until the bookings are there. Only after that is a booking that is not among them really gone. */
export function useBooking(id: string): { r: GuestReservation | undefined; market: Market | undefined; wait: ReactNode } {
  const list = useReservations();
  const r = list.data?.find((x) => x.id === id);
  const market = useMarkets().data?.find((c) => c.id === r?.venue.marketId);
  return { r, market, wait: list.isPending ? <Loading /> : list.isLoadingError ? <Failed again={list.refetch} /> : null };
}

/** The bill the guest will see, with the deposit already taken off. */
export function Receipt({ bill, deposit, currency, example }: { bill: number; deposit: number; currency: string; example?: boolean }) {
  const t = useText();
  const f = useFormats();
  const s = settleBill(bill, deposit);
  return (
    <div className="receipt">
      <dl>
        <div><dt>{example ? t('receipt.example') : t('receipt.bill')}</dt><dd>{f.money(bill, currency)}</dd></div>
        <div><dt>{example ? t('receipt.deposit_now') : t('receipt.deposit')}</dt><dd>−{f.money(s.credited, currency)}</dd></div>
        <div className="sum"><dt>{t('receipt.due')}</dt><dd>{f.money(s.due, currency)}</dd></div>
        {s.returned ? <div><dt>{t('receipt.returned')}</dt><dd>{f.money(s.returned, currency)}</dd></div> : null}
        <div className="extra"><dt>{t('receipt.extra')}</dt><dd>{f.money(0, currency)}</dd></div>
      </dl>
    </div>
  );
}

export function useWhenText(): (r: GuestReservation, market: Market) => string {
  const f = useFormats();
  const api = useApi();
  return (r, market) => f.parts(f.day(toLocal(r.startsAt, market.timeZone).date, toLocal(api.now(), market.timeZone).date), f.time(r.startsAt, market));
}

const OCCASIONS: Occasion[] = ['birthday', 'anniversary', 'date', 'business'];

export function Checkout({ id, profile, refused = false }: { id: string; profile: GuestProfile; refused?: boolean }) {
  const { name, email, diets } = profile;
  const t = useText();
  const f = useFormats();
  const nav = useNav();
  const api = useApi();
  const now = useNow();
  const when = useWhenText();
  const { r, market, wait } = useBooking(id);
  const [busy, run] = useRun();
  const [occasion, setOccasion] = useState<Occasion | null>(null);
  const [share, setShare] = useState(diets.length > 0);
  const pay = useAction((a, input: PayInput) => a.pay(id, input), ['reservations', 'floor', 'discover', 'notices']);
  const cancel = useAction((a, input: string) => a.cancel(input), ['reservations', 'floor', 'discover']);
  // Our own mail is down: no reason to keep anybody from their table.
  const [excused, setExcused] = useState(false);
  const total = BRAND.holdMinutes * 60;
  const card = useRef<CardHandle>(null);
  useTitle(r?.venue.name);
  // Paid: from another tab, by the bank, or a moment before our own request came back.
  const done = r?.status === 'confirmed' || r?.status === 'seated';
  useEffect(() => {
    if (done) nav.swap({ name: 'booking', id });
  }, [done, id, nav.swap]);

  if (wait || done) return wait ?? <Loading />;
  const left = r?.holdExpiresAt ? Math.min(total, Math.max(0, Math.ceil((Date.parse(r.holdExpiresAt) - now) / 1000))) : 0;
  if (!r || !market || r.status !== 'held' || left === 0) {
    return <div className="screen"><Empty title={t('checkout.gone')} action={<Button onClick={nav.back}>{t('checkout.pick_again')}</Button>}>{t('checkout.gone_text')}</Empty></div>;
  }
  const deposit = r.depositAmount;
  const deadline = freeCancelUntil(r.venue.deposit, Date.parse(r.startsAt));
  const bill = Math.max(deposit, r.venue.averagePerGuest * r.party);
  const asksCard = api.mode === 'live' && deposit > 0 && takesMoney();
  const asksCode = deposit === 0 && !excused && mayConfirm(api.real, profile);
  const leave = () => {
    cancel.mutate(r.id);
    nav.back();
  };
  return (
    <div className="screen checkout">
      <div className="checkout-top"><IconButton icon="back" label={t('checkout.let_go')} onClick={leave} />
        <div className="countdown" role="timer" aria-label={t('checkout.left', { m: Math.floor(left / 60), s: left % 60 })}>
          <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="27" className="track" /><circle cx="32" cy="32" r="27" className="left" pathLength={total} strokeDasharray={`${left} ${total}`} transform="rotate(-90 32 32)" /></svg>
          <b>{f.number(Math.floor(left / 60))}:{f.number(left % 60).padStart(2, f.number(0))}</b>
        </div>
        <p>{t('checkout.held', { table: r.tableLabel })}</p></div>
      <h1>{r.venue.name}</h1>
      <p className="venue-line">{f.parts(when(r, market), t('people', { n: r.party }), t('table.name', { label: r.tableLabel }))}</p>

      {deposit > 0 ? (
        <>
          <h2>{t('checkout.cost')}</h2>
          <Receipt bill={bill} deposit={deposit} currency={r.currency} example />
          <ul className="rules">
            <li><Icon name="check" size={18} />{t('checkout.rule_credit', { price: f.money(deposit, r.currency) })}</li>
            <li><Icon name="clock" size={18} />{t('checkout.rule_late', { time: f.time(graceEnds(r.venue.deposit, Date.parse(r.startsAt)), market) })}</li>
            <li><Icon name="undo" size={18} />{deadline > now ? t('checkout.rule_cancel', { when: f.parts(f.day(toLocal(deadline, market.timeZone).date, toLocal(now, market.timeZone).date), f.time(deadline, market)) }) : r.venue.deposit.refundIfRebooked ? t('checkout.rule_rebook') : t('deposit.no_free_cancel')}</li>
          </ul>
        </>
      ) : <p>{t('checkout.free')}</p>}

      <h2>{t('checkout.occasion')}</h2>
      <div className="chips">{OCCASIONS.map((o) => <button key={o} type="button" className="chip" aria-pressed={occasion === o} onClick={() => setOccasion(occasion === o ? null : o)}><span>{t(`occasion.${o}`)}</span></button>)}</div>
      {diets.length ? <Switch on={share} onChange={setShare} label={t('checkout.share')} hint={f.list(diets.map((d) => t(`diet.${d}`)))} /> : null}

      {asksCard ? <><h2>{t('checkout.card')}</h2>{refused ? <p className="notice-box" role="alert">{t('checkout.bank_refused')}</p> : null}<CardForm ref={card} amount={deposit} currency={r.currency} guest={{ name, email }} returnUrl={`${location.origin}/booking/${r.id}`} /></> : null}
      {asksCode ? <><h2>{t('email.title')}</h2><p className="hint">{t('email.why')}</p><ConfirmEmail real={api.real!} email={email} onExcused={() => setExcused(true)} /></> : null}
      <div className="checkout-pay">
        <Button wide icon={deposit ? 'card' : 'check'} busy={busy} disabled={asksCode} onClick={() => run(async () => {
          const paymentMethod = asksCard ? await card.current?.token() : undefined;
          if (asksCard && !paymentMethod) return; // the form shows what is missing
          await pay.mutateAsync({ occasion, shareDiets: share, ...(paymentMethod ? { paymentMethod } : {}) });
          nav.swap({ name: 'booking', id: r.id });
        })}>{busy ? t('checkout.paying') : deposit ? t('checkout.pay', { price: f.money(deposit, r.currency) }) : t('checkout.confirm')}</Button>
        {deposit && !settings.realMoney ? <p className="fine">{t(api.mode === 'demo' ? 'checkout.demo' : asksCard ? 'checkout.test_card' : 'checkout.test')}</p> : null}
      </div>
    </div>
  );
}

function CancelSheet({ r, market, onClose }: { r: GuestReservation; market: Market; onClose: () => void }) {
  const t = useText();
  const f = useFormats();
  const api = useApi();
  const say = useSay();
  const [busy, run] = useRun();
  const cancel = useAction((a, input: string) => a.cancel(input), ['reservations', 'floor', 'discover']);
  const plan = planCancel(r.venue, r, api.now());
  const price = f.money(r.depositAmount, r.currency);
  const outcome = plan.deposit === 'refunded' ? 'cancel.refund' : plan.status === 'passed_on' ? 'cancel.pass_on' : plan.deposit === 'kept' ? 'cancel.keep' : 'cancel.free';
  return (
    <Sheet title={t('cancel.title')} onClose={onClose} footer={<><Button kind="line" onClick={onClose}>{t('cancel.stay')}</Button><Button kind="danger" busy={busy} onClick={async () => {
      if (await run(() => cancel.mutateAsync(r.id))) {
        say(plan.status === 'passed_on' ? t('cancel.done_pass') : t('cancel.done'), 'good');
        onClose();
      }
    }}>{plan.status === 'passed_on' ? t('cancel.do_pass') : t('cancel.do')}</Button></>}>
      <p>{f.parts(r.venue.name, f.time(r.startsAt, market))}</p><p className="strong">{t(outcome, { price })}</p>
    </Sheet>
  );
}

/** Hands the evening to whatever calendar the phone has. */
function CalendarButton({ r }: { r: GuestReservation }) {
  const t = useText();
  const f = useFormats();
  const save = () => {
    const file = calendarFile({
      id: r.id, title: t('calendar.title', { venue: r.venue.name, table: r.tableLabel }), place: f.parts(r.venue.name, r.venue.area, r.venue.town), at: r.venue.location,
      startsAt: r.startsAt, endsAt: r.endsAt, text: t('calendar.text', { table: r.tableLabel, n: r.party, code: r.code }), link: `${location.origin}/booking/${r.id}`, remindMinutes: 120,
    }, Date.now());
    const href = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href, download: `${BRAND.slug}-${r.code}.ics` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30_000);
  };
  return <Button wide kind="line" icon="calendar" onClick={save}>{t('booking.calendar')}</Button>;
}

/** Some banks send the guest away and back again. `succeeded` means that the money has arrived; the message that says so is a second behind. */
const fromBank = (): string | null => new URLSearchParams(location.search).get('redirect_status');

export function BookingScreen({ id, profile }: { id: string; profile: GuestProfile }) {
  const t = useText();
  const f = useFormats();
  const nav = useNav();
  const api = useApi();
  const now = useNow();
  const when = useWhenText();
  const { r, market, wait } = useBooking(id);
  const [busy, run] = useRun();
  const [leaving, setLeaving] = useState(false);
  const [setsOff, setSetsOff] = useState(false);
  const late = useAction((a, input: string) => a.runningLate(input), ['reservations', 'day']);
  const arrive = useAction((a, input: string) => a.arrived(input), ['reservations', 'day']);
  const review = useAction((a, stars: number) => a.review(id, stars), ['reservations', 'discover', 'venue']);
  useTitle(r ? f.parts(r.venue.name, t(`status.${r.status}`)) : undefined);
  if (wait) return wait;
  if (r?.status === 'held') return api.mode === 'live' && fromBank() === 'succeeded' ? <div className="screen"><Empty title={t('checkout.bank')} action={<Loading />} /></div> : <Checkout id={id} profile={profile} refused={fromBank() === 'failed'} />;
  if (!r || !market) return <div className="screen"><Empty title={t('booking.missing')} action={<Button onClick={() => nav.go({ name: 'bookings' })}>{t('tabs.bookings')}</Button>} /></div>;
  const start = Date.parse(r.startsAt);
  const { lat, lng } = r.venue.location;
  const key = r.status === 'confirmed' && r.arrivedAt ? 'arrived' : r.status;
  const over = r.status !== 'confirmed' && r.status !== 'seated';
  return (
    <div className="screen booking">
      <div className="booking-top"><IconButton icon="back" label={t('kit.back')} onClick={() => nav.go({ name: 'bookings' })} /></div>
      <article className="ticket" data-status={r.status}>
        <header><span className="ticket-mark"><Mark size={46} /></span>
          <p className="ticket-status">{t(`status.${key as 'confirmed'}`)}</p><h1>{r.venue.name}</h1><p>{addressOf(r.venue)}</p></header>
        <dl>
          <div><dt>{t('booking.when')}</dt><dd>{when(r, market)}</dd></div><div><dt>{t('booking.table')}</dt><dd>{r.tableLabel}</dd></div><div><dt>{t('booking.party')}</dt><dd>{f.number(r.party)}</dd></div>
        </dl>
        {r.status === 'confirmed' ? (
          <div className="ticket-code"><QrCode value={`${BRAND.slug}:${r.code}`} label={t('booking.qr')} /><div><small>{t('booking.code')}</small><b>{r.code}</b><p>{t('booking.show')}</p></div></div>
        ) : null}
        {r.status === 'completed' && r.billTotal !== null ? <Receipt bill={r.billTotal} deposit={r.depositStatus === 'credited' ? r.depositAmount : 0} currency={r.currency} /> : null}
        {r.depositAmount > 0 && r.status !== 'completed' ? <p className="ticket-deposit"><Icon name="wallet" size={18} />{t(`deposit.${r.depositStatus as 'paid'}`, { price: f.money(r.depositAmount, r.currency) })}</p> : null}
      </article>

      {r.status === 'confirmed' ? (
        <div className="booking-actions">
          {canArrive(r.venue, r, now) ? <Button wide icon="check" busy={busy} onClick={() => run(() => arrive.mutateAsync(r.id))}>{t('booking.here')}</Button> : null}
          {r.arrivedAt ? <p className="good-note"><Icon name="check" size={18} />{t('booking.told')}</p> : null}
          {!canSayWhen(r.venue, r, now) ? null : r.eta ? <p className="good-note"><Icon name="bike" size={18} /><span>{t('booking.way_told', { name: r.venue.name, time: f.time(r.eta, market) })} <button type="button" className="inline-link" onClick={() => setSetsOff(true)}>{t('booking.way_change')}</button></span></p>
            : <Button wide kind={canArrive(r.venue, r, now) ? 'soft' : 'main'} icon="bike" onClick={() => setSetsOff(true)}>{t('booking.way')}</Button>}
          {canSayLate(r.venue, r, now) ? <Button wide kind="soft" icon="clock" busy={busy} onClick={() => run(() => late.mutateAsync(r.id))}>{t('booking.late')}</Button> : null}
          {r.lateMinutes ? <p className="good-note"><Icon name="clock" size={18} />{t('booking.late_ok', { time: f.time(graceEnds(r.venue.deposit, start, r.lateMinutes), market) })}</p> : null}
          <a className="button line wide" target="_blank" rel="noreferrer" href={routeTo(r.venue)}><Icon name="map" size={18} /><span>{t('booking.route')}</span></a>
          {r.venue.contact ? <a className="button line wide" href={`tel:${dialOf(r.venue.contact.phone, market.country) ?? r.venue.contact.phone}`}><Icon name="phone" size={18} /><span>{t('booking.call', { name: r.venue.name })}</span></a> : null}
          {canChange(r, now) ? <Button wide kind="line" icon="edit" onClick={() => nav.go({ name: 'change', id: r.id })}>{t('booking.change')}</Button> : null}
          {api.mode === 'live' ? <CalendarButton r={r} /> : null}
          {now <= graceEnds(r.venue.deposit, start) && !r.arrivedAt ? <button type="button" className="text-link" onClick={() => setLeaving(true)}>{t('booking.cancel')}</button> : null}
        </div>
      ) : null}
      {r.status === 'confirmed' && now < start ? <NotifyOffer side="guest">{t('push.for_booking')}</NotifyOffer> : null}
      {r.status === 'confirmed' ? <Invite r={r} /> : null}
      {r.status === 'completed' && r.billTotal !== null && r.party > 1 ? <GoDutch due={settleBill(r.billTotal, r.depositStatus === 'credited' ? r.depositAmount : 0).due} currency={r.currency} party={r.party} venue={r.venue.name} /> : null}
      {r.status === 'seated' ? <p className="good-note"><Icon name="check" size={18} />{t('booking.enjoy')}</p> : null}
      {r.venue.kind === 'bar' && (r.status === 'seated' || r.status === 'completed') ? (
        <a className="button line wide" target="_blank" rel="noreferrer" href={`https://m.uber.com/ul/?action=setPickup&pickup[latitude]=${lat}&pickup[longitude]=${lng}`}><Icon name="car" size={18} /><span>{t('booking.ride')}</span></a>
      ) : null}
      {r.status === 'completed' && !r.reviewed ? (
        <div className="review"><h2>{t('review.title', { name: r.venue.name })}</h2>
          <div className="stars" role="group" aria-label={t('review.stars')}>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-label={t('review.give', { n })} onClick={() => run(() => review.mutateAsync(n))}><Icon name="star" size={34} /></button>)}</div></div>
      ) : r.reviewed ? <p className="good-note"><Icon name="star" size={18} fill />{t('review.thanks')}</p> : null}
      <Button wide kind="line" icon={over ? 'table' : 'list'} onClick={() => nav.go({ name: 'venue', id: r.venueId })}>{t(over ? 'booking.again' : 'booking.menu', { name: r.venue.name })}</Button>
      {leaving ? <CancelSheet r={r} market={market} onClose={() => setLeaving(false)} /> : null}
      {setsOff ? <OnMyWay r={r} market={market} home={profile.home} onClose={() => setSetsOff(false)} /> : null}
    </div>
  );
}

/** They have just done this themselves, so there is nothing to tell. */
const OWN_DOING: Notice['kind'][] = ['confirmed', 'changed'];
const noticeText = (t: ReturnType<typeof useText>, n: Notice) => t(`notice.${n.kind as 'offer'}`, { venue: n.venueName, what: n.title ?? '' });

export function Bookings() {
  const t = useText();
  const f = useFormats();
  const nav = useNav();
  const api = useApi();
  const list = useReservations();
  const notices = useNotices();
  const markets = useMarkets().data ?? [];
  const when = useWhenText();
  useTitle(t('tabs.bookings'));
  if (list.isPending) return <Loading />;
  if (list.isLoadingError) return <Failed again={list.refetch} />;
  const now = api.now();
  const all = (list.data ?? []).filter((r) => r.status !== 'held' || Date.parse(r.holdExpiresAt!) > now);
  const coming = all.filter((r) => ['held', 'confirmed', 'seated'].includes(r.status)).reverse();
  const past = all.filter((r) => !coming.includes(r));
  const row = (r: GuestReservation) => {
    const market = markets.find((c) => c.id === r.venue.marketId);
    if (!market) return null;
    return (
      <li key={r.id}><button type="button" className="booking-row" data-status={r.status} onClick={() => nav.go(r.status === 'held' ? { name: 'checkout', id: r.id } : { name: 'booking', id: r.id })}>
        <span className="row-mark"><Mark size={30} /></span>
        <span><b>{r.venue.name}</b><small>{f.parts(when(r, market), t('table.name', { label: r.tableLabel }))}</small></span>
        <em>{t(`status.${r.status === 'confirmed' && r.arrivedAt ? 'arrived' : r.status}`)}</em>
      </button></li>
    );
  };
  const news = (notices.data ?? []).filter((n) => !OWN_DOING.includes(n.kind)).slice(0, 3);
  return (
    <div className="screen">
      <h1>{t('tabs.bookings')}</h1>
      {news.length ? <ul className="news">{news.map((n) => <li key={n.id}><Icon name={n.kind === 'offer' ? 'gift' : 'bell'} size={18} />{n.kind === 'offer'
        ? <button type="button" onClick={() => nav.go({ name: 'venue', id: n.venueId })}>{noticeText(t, n)}</button> : <span>{noticeText(t, n)}</span>}</li>)}</ul> : null}
      {coming.length === 0 ? <Empty title={t('bookings.none')} action={<Button onClick={() => nav.go({ name: 'explore' })}>{t('bookings.find')}</Button>}>{t('bookings.none_text')}</Empty> : <ul className="rows">{coming.map(row)}</ul>}
      {past.length ? <><h2>{t('bookings.past')}</h2><ul className="rows past">{past.map(row)}</ul></> : null}
      {past.length ? <p className="hint">{f.number(past.filter((r) => r.status === 'completed').length)} {t('bookings.kept')}</p> : null}
    </div>
  );
}

/** Say out loud what changed for the guest while they were looking elsewhere. */
export function NoticeToasts() {
  const t = useText();
  const say = useSay();
  const notices = useNotices();
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!notices.data) return;
    if (!seen.current) {
      seen.current = new Set(notices.data.map((n) => n.id));
      return;
    }
    for (const n of notices.data) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      if (!OWN_DOING.includes(n.kind)) say(noticeText(t, n), n.kind === 'deposit_kept' ? 'plain' : 'good');
    }
  }, [notices.data, say, t]);
  return null;
}
