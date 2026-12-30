import { useState } from 'react';
import { arrivals, claimOf, MINUTE, overlaps, SLOT_MINUTES, stay, windowsOn, type FloorTable, type HandBooking, type Market, type Reservation, type ServiceKey, type Venue } from '@sento/core';
import { useAction } from '../api/context.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { Button, Chip, Field, Sheet, Stepper, useRun, useSay } from '../ui/kit.tsx';

export interface Range {
  from: number;
  to: number;
}

/** When others have this table, on the whole day: a long lunch can still be in the way of an early dinner. */
export const takenAt = (tableId: string, bookings: readonly Reservation[], venue: Venue, market: Market, but?: string): Range[] =>
  bookings.flatMap((r) => (r.tableId === tableId && r.id !== but ? claimOf(r, venue, market) ?? [] : []));

/** The times at which somebody could still have this table in this meal. The half hour that has begun counts too: they may be on their way. */
export function timesLeft(venue: Venue, market: Market, date: string, service: ServiceKey, taken: readonly Range[], now: number): number[] {
  const window = windowsOn(venue, date, market.timeZone).find((w) => w.key === service);
  return window ? arrivals(window).filter((at) => at + SLOT_MINUTES * MINUTE > now && !taken.some((c) => overlaps(c, stay(window, at)))) : [];
}

interface Props {
  venue: Venue;
  market: Market;
  table: FloorTable;
  day: string;
  times: readonly number[];
  /** They have booked already, and rang again. */
  before?: Reservation | undefined;
  onClose: () => void;
}

/** Somebody calls. The host has one hand free, so everything has a good guess and nothing has to be filled in. */
export function ByHand({ venue, market, table, day, times, before, onClose }: Props) {
  const t = useText();
  const f = useFormats();
  const say = useSay();
  const [busy, run] = useRun();
  const save = useAction((api, booking: HandBooking) => api.writeDown(venue.id, booking, before?.id), ['day', 'floor', 'discover']);
  const booked = before ? Date.parse(before.startsAt) : null;
  const choices = booked === null || times.includes(booked) ? times : [...times, booked].sort((a, b) => a - b);
  const [chosen, setAt] = useState(() => booked ?? choices[Math.floor((choices.length - 1) / 2)] ?? 0);
  const [party, setParty] = useState(before?.party ?? Math.min(table.seats, Math.max(2, table.minParty)));
  const [words, setWords] = useState({ name: before?.guestName ?? '', phone: before?.phone ?? '', note: before?.note ?? '' });
  const at = choices.includes(chosen) ? chosen : null;
  const field = (key: keyof typeof words) => ({ value: words[key], autoComplete: 'off', onChange: (e: { target: { value: string } }) => setWords({ ...words, [key]: e.target.value }) });
  return (
    <Sheet title={t('hand.title')} onClose={onClose} footer={<Button wide busy={busy} disabled={at === null} onClick={async () => {
      if (at === null || !await run(() => save.mutateAsync({ tableId: table.id, startsAt: new Date(at).toISOString(), party, name: words.name.trim(), phone: words.phone.trim(), note: words.note.trim() }))) return;
      say(t('hand.done', { table: table.label, time: f.time(at, market) }), 'good');
      onClose();
    }}>{t(before ? 'kit.save' : 'hand.save')}</Button>}>
      <p className="strong">{f.parts(t('table.name', { label: table.label }), day)}</p>
      <div className="time-grid" role="group" aria-label={t('when.time')}>{choices.map((x) => <Chip key={x} on={x === at} onClick={() => setAt(x)}>{f.time(x, market)}</Chip>)}</div>
      {choices.length ? null : <p className="hint">{t('hand.none')}</p>}
      <div className="pair"><span>{t('picker.party')}</span><Stepper label={t('picker.party')} value={party} max={40} onChange={setParty} /></div>
      {party > table.seats ? <p className="hint">{t('hand.small', { n: table.seats })}</p> : null}
      <Field label={t('hand.name')}>{(id) => <input id={id} maxLength={80} dir="auto" {...field('name')} />}</Field>
      <Field label={t('hand.phone')}>{(id) => <input id={id} type="tel" maxLength={30} {...field('phone')} />}</Field>
      <Field label={t('hand.note')}>{(id) => <input id={id} maxLength={300} dir="auto" placeholder={t('hand.note_hint')} {...field('note')} />}</Field>
    </Sheet>
  );
}
