import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { dietsAt, type Market, type Reservation, type Venue } from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';
import type { Slot } from './Rush.tsx';

interface Props {
  venue: Venue;
  market: Market;
  /** The day and the meal. */
  when: string;
  bookings: readonly Reservation[];
  slots: readonly Slot[];
  now: number;
  onDone: () => void;
}

/** The evening on paper, for the door and the kitchen. It is only there while somebody prints it, and never on the screen. */
export function Paper({ venue, market, when, bookings, slots, now, onDone }: Props) {
  const t = useText();
  const f = useFormats();
  useEffect(() => {
    window.addEventListener('afterprint', onDone);
    window.print();
    return () => window.removeEventListener('afterprint', onDone);
  }, [onDone]);
  const toKnow = (r: Reservation) => [
    r.note, r.occasion && t(`occasion.${r.occasion}`), ...dietsAt(r).map((d) => (d.people > 1 ? t('host.diet', { n: d.people, diet: t(`diet.${d.diet}`) }) : t(`diet.${d.diet}`))),
    r.lateMinutes && r.status === 'confirmed' ? t('host.late', { n: r.lateMinutes }) : null,
  ].filter(Boolean);
  const guests = bookings.reduce((n, r) => n + r.party, 0);
  return createPortal(
    <div className="paper">
      <h1>{venue.name}</h1>
      <p><b>{f.parts(when, t('people', { n: guests }))}</b></p>
      <p>{t('paper.printed', { time: f.time(now, market) })}</p>
      <table className="paper-rush"><tbody>
        <tr>{slots.map((s) => <th key={s.at} scope="col">{s.time}</th>)}</tr>
        <tr>{slots.map((s) => <td key={s.at}>{s.guests || ''}</td>)}</tr>
      </tbody></table>
      <table>
        <thead><tr>{(['time', 'name', 'guests', 'table', 'know', 'paid', 'code'] as const).map((k) => <th key={k} scope="col">{t(`paper.${k}`)}</th>)}</tr></thead>
        <tbody>{bookings.map((r) => (
          <tr key={r.id}>
            <td>{f.time(r.startsAt, market)}</td><td dir="auto"><b>{r.guestName || t(`source.${r.source as 'phone'}`)}</b></td><td>{r.party}</td><td><b>{r.tableLabel}</b></td>
            <td>{toKnow(r).map((x, i) => <div key={i} dir="auto">{x}</div>)}</td>
            <td>{r.depositStatus === 'paid' ? f.money(r.depositAmount, r.currency) : ''}</td><td>{r.source === 'app' ? r.code : ''}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>,
    document.body,
  );
}
