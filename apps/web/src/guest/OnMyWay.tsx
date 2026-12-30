import { useState } from 'react';
import { ARRIVE_EARLY_MINUTES, canSayLate, distanceMetres, graceEnds, LATE_STEP_MINUTES, MINUTE, minutesTo, termsOf, WAY_MAX, type GuestReservation, type LatLng, type Market } from '@sento/core';
import { useAction, useApi, useNow } from '../api/context.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { Button, Sheet, Stepper, useRun, useSay } from '../ui/kit.tsx';

const STEP = 5;

/** The guest leaves home. The phone can work out how long that takes, and only the time leaves it. */
export function OnMyWay({ r, market, home, onClose }: { r: GuestReservation; market: Market; home: LatLng | null; onClose: () => void }) {
  const t = useText();
  const f = useFormats();
  const api = useApi();
  const say = useSay();
  const now = useNow(15_000);
  const [busy, run] = useRun();
  const [place, setPlace] = useState<'idle' | 'asking' | 'refused'>('idle');
  const from = (at: LatLng) => Math.min(WAY_MAX, Math.max(STEP, Math.ceil(minutesTo(distanceMetres(at, r.venue.location)) / STEP) * STEP));
  const [minutes, setMinutes] = useState(() => (r.eta ? Math.max(STEP, Math.round((Date.parse(r.eta) - now) / MINUTE / STEP) * STEP) : home ? from(home) : 15));
  const tell = useAction(async (a, input: { minutes: number; longer: boolean }) => {
    if (input.longer) await a.runningLate(r.id);
    return a.onTheWay(r.id, input.minutes);
  }, ['reservations', 'day']);
  // A clock without seconds, so that 20:00 is not later than 20:00.
  const there = Math.floor(now / MINUTE + minutes) * MINUTE;
  const start = Date.parse(r.startsAt);
  const until = graceEnds(termsOf(r, r.venue), start, r.lateMinutes);
  // Whoever comes after that needs the table a little longer, so ask for that in one go.
  const longer = there > until && canSayLate(r.venue, r, now);
  const kept = longer ? until + LATE_STEP_MINUTES * MINUTE : until;
  const locate = () => {
    setPlace('asking');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setPlace('idle');
      setMinutes(from({ lat: coords.latitude, lng: coords.longitude }));
    }, () => setPlace('refused'), { timeout: 10_000, maximumAge: 60_000 });
  };
  return (
    <Sheet title={t('way.title')} onClose={onClose} footer={<Button wide busy={busy} onClick={async () => {
      if (!await run(() => tell.mutateAsync({ minutes, longer }))) return;
      say(t('way.done', { name: r.venue.name, time: f.time(there, market) }), 'good');
      onClose();
    }}>{t('way.tell')}</Button>}>
      <div className="pair"><span>{t('way.from_now')}</span><Stepper label={t('way.from_now')} step={STEP} min={STEP} max={WAY_MAX} value={minutes} show={(n) => t('minutes', { n })} onChange={setMinutes} /></div>
      <p className="strong" role="status">{t('way.at', { time: f.time(there, market) })}</p>
      {there < start - ARRIVE_EARLY_MINUTES * MINUTE ? <p className="hint">{t('way.early', { time: f.time(start, market) })}</p> : null}
      {there > until ? <p className="hint">{there > kept ? t('way.too_late', { time: f.time(kept, market) }) : t('way.late', { time: f.time(until, market), later: f.time(kept, market) })}</p> : null}
      {api.mode === 'live' ? <Button kind="line" icon="pin" busy={place === 'asking'} onClick={locate}>{t('way.locate')}</Button> : null}
      {place === 'refused' ? <p className="hint" role="alert">{t('way.refused')}</p> : null}
      <p className="hint">{t('way.private', { name: r.venue.name })}</p>
    </Sheet>
  );
}
