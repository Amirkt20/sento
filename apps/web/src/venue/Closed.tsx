import { useState } from 'react';
import { addDays, businessDate, toLocal, type Closure, type Market, type Venue } from '@sento/core';
import { useAction, useApi } from '../api/context.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, Field, IconButton, Sheet, useRun, useSay } from '../ui/kit.tsx';

// Days off, holidays, a private party. Closing never touches a booking by
// itself: the venue made a promise to those guests, so it is asked.

const TOUCH = ['admin', 'venue', 'discover', 'floor', 'day'];

interface Props {
  venue: Venue;
  market: Market;
}

/** "Fri 1 Jan", or "Thu 24 Dec to Sat 26 Dec". */
function useDaysText(): (days: Pick<Closure, 'from' | 'to'>, today: string) => string {
  const t = useText();
  const f = useFormats();
  return ({ from, to }, today) => (from === to ? f.day(from, today) : t('offer.range', { from: f.day(from, today), to: f.day(to, today) }));
}

function useClosing(venue: Venue) {
  const t = useText();
  const say = useSay();
  const close = useAction((a, days: Closure) => a.closeDays(venue.id, days), TOUCH);
  const open = useAction((a, from: string) => a.openDays(venue.id, from), TOUCH);
  const callOff = useAction((a, days: Pick<Closure, 'from' | 'to'>) => a.callOffDays(venue.id, days), TOUCH);
  return {
    close: async (days: Closure) => {
      const { bookings, calls } = await close.mutateAsync({ ...days, note: days.note.trim() });
      say(t('closed.done'), 'good');
      return { bookings, calls };
    },
    open: async (from: string) => {
      await open.mutateAsync(from);
      say(t('closed.opened'), 'good');
    },
    callOff: async ({ from, to }: Pick<Closure, 'from' | 'to'>) => {
      const { calledOff } = await callOff.mutateAsync({ from, to });
      say(t('closed.called_off', { n: calledOff }), 'good');
    },
  };
}

/** Who booked in the app hears it from us. Who booked by phone hears it from nobody but the venue. */
function CallOffAll({ n, calls, onYes, onClose }: { n: number; calls: number; onYes: () => Promise<void>; onClose: () => void }) {
  const t = useText();
  const [busy, run] = useRun();
  return (
    <Sheet title={t('closed.left', { n: n + calls })} onClose={onClose} footer={n ? <><Button kind="line" onClick={onClose}>{t('closed.keep')}</Button><Button busy={busy} onClick={async () => {
      if (await run(onYes)) onClose();
    }}>{t('closed.call_off', { n })}</Button></> : <Button wide onClick={onClose}>{t('closed.understood')}</Button>}>{n ? <p>{t('closed.left_text')}</p> : null}{calls ? <p>{t('closed.calls', { n: calls })} {t('closed.calls_where')}</p> : null}</Sheet>
  );
}

export function ClosedSection({ venue, market }: Props) {
  const t = useText();
  const api = useApi();
  const say = useDaysText();
  const closing = useClosing(venue);
  const today = toLocal(api.now(), market.timeZone).date;
  const [draft, setDraft] = useState<Closure | null>(null);
  const [left, setLeft] = useState<{ days: Closure; n: number; calls: number } | null>(null);
  const [busy, run] = useRun();
  const coming = (venue.closed ?? []).filter((c) => c.to >= today);
  return (
    <section><h3>{t('closed.title')}</h3><p className="hint">{t('closed.text')}</p>
      {coming.length ? <ul className="team">{coming.map((c) => (
        <li key={c.from}><span><b>{say(c, today)}</b>{c.note ? <small dir="auto">{c.note}</small> : null}</span>
          <IconButton icon="undo" label={t('closed.open_days', { days: say(c, today) })} onClick={() => run(() => closing.open(c.from))} /></li>
      ))}</ul> : null}
      {draft ? (
        <form className="offer-form" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const { bookings: n, calls } = await closing.close(draft);
            setLeft(n || calls ? { days: draft, n, calls } : null);
            setDraft(null);
          });
        }}>
          <div className="two-fields">
            <Field label={t('closed.from')}>{(id) => <input id={id} type="date" required min={today} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value, to: e.target.value > draft.to ? e.target.value : draft.to })} />}</Field>
            <Field label={t('closed.to')}>{(id) => <input id={id} type="date" required min={draft.from} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />}</Field>
          </div>
          <Field label={t('closed.note')}>{(id) => <input id={id} maxLength={80} dir="auto" value={draft.note} placeholder={t('closed.note_hint')} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />}</Field>
          <div className="two-buttons"><Button kind="line" onClick={() => setDraft(null)}>{t('kit.cancel')}</Button><Button type="submit" busy={busy}>{t('closed.close')}</Button></div>
        </form>
      ) : <div><Button kind="soft" icon="calendar" onClick={() => setDraft({ from: addDays(today, 1), to: addDays(today, 1), note: '' })}>{t('closed.add')}</Button></div>}
      {left ? <CallOffAll n={left.n} calls={left.calls} onYes={() => closing.callOff(left.days)} onClose={() => setLeft(null)} /> : null}
    </section>
  );
}

/** On the screen of one evening: it is closed, and these guests still think that they are coming. */
export function ClosedDay({ venue, market, date, days, left, calls }: Props & { date: string; days: Closure; left: number; calls: number }) {
  const t = useText();
  const api = useApi();
  const say = useDaysText();
  const closing = useClosing(venue);
  const today = businessDate(api.now(), market.timeZone);
  const [asking, setAsking] = useState(false);
  const [busy, run] = useRun();
  return (
    <div className="notice-box closed-day" role="status">
      <Icon name="lock" size={22} />
      <p><b>{t('closed.now', { days: say(days, today) })}</b>{days.note ? <span dir="auto"> {days.note}</span> : null}{left ? <><br />{t('closed.still', { n: left })}</> : null}{calls ? <><br />{t('closed.calls', { n: calls })}</> : null}</p>
      <Button kind="line" busy={busy} onClick={() => run(() => closing.open(days.from))}>{t('closed.open')}</Button>
      {left ? <Button kind="soft" onClick={() => setAsking(true)}>{t('closed.call_off', { n: left })}</Button> : null}
      {asking ? <CallOffAll n={left} calls={0} onYes={() => closing.callOff({ from: date, to: date })} onClose={() => setAsking(false)} /> : null}
    </div>
  );
}

/** For a broken oven or a burst pipe: this one day, from the screen of the evening itself. */
export function CloseThisDay({ venue, market, date }: Props & { date: string }) {
  const t = useText();
  const f = useFormats();
  const api = useApi();
  const closing = useClosing(venue);
  const day = f.day(date, businessDate(api.now(), market.timeZone));
  const [note, setNote] = useState<string | null>(null);
  const [busy, run] = useRun();
  return (
    <>
      <Button kind="text" icon="lock" onClick={() => setNote('')}>{t('closed.this_day')}</Button>
      {note === null ? null : (
        <Sheet title={t('closed.sure')} onClose={() => setNote(null)} footer={<><Button kind="line" onClick={() => setNote(null)}>{t('kit.cancel')}</Button><Button busy={busy} onClick={async () => {
          if (await run(() => closing.close({ from: date, to: date, note }).then(() => {}))) setNote(null);
        }}>{t('closed.this_day')}</Button></>}>
          <p><b>{day}</b></p><p>{t('closed.sure_text')}</p>
          <Field label={t('closed.note')}>{(id) => <input id={id} maxLength={80} dir="auto" value={note} placeholder={t('closed.note_hint')} onChange={(e) => setNote(e.target.value)} />}</Field>
        </Sheet>
      )}
    </>
  );
}
