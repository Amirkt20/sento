import { useState } from 'react';
import { addDays, BOOK_DAYS, hoursMakeSense, hoursOn, toLocal, weekdayOf, type Market, type ServiceHours, type SpecialDay, type Venue } from '@sento/core';
import { useAction, useApi } from '../api/context.tsx';
import { toggled } from '../guest/Onboarding.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { useHoursText } from '../ui/hours.ts';
import { Button, Field, IconButton, Segmented, Switch, useRun, useSay } from '../ui/kit.tsx';

const TOUCH = ['admin', 'venue', 'discover', 'floor', 'day'];

/** One meal: whether there is one, when it opens, seats its last guests and closes, and how long a table is for one party. */
export function MealHours({ meal: x, week, onChange }: { meal: ServiceHours; week: boolean; onChange: (patch: Partial<ServiceHours>) => void }) {
  const t = useText();
  const f = useFormats();
  const time = (key: 'opens' | 'lastSeating' | 'closes') => (id: string) => <input id={id} type="time" step={1800} value={x[key]} onChange={(e) => e.target.value && onChange({ [key]: e.target.value })} />;
  return (
    <div className="service-edit">
      <Switch on={x.enabled} onChange={(enabled) => onChange({ enabled })} label={t(`service.${x.key}`)} />
      {x.enabled ? (
        <>
          <div className="three-fields"><Field label={t('set.opens')}>{time('opens')}</Field><Field label={t('set.last')}>{time('lastSeating')}</Field><Field label={t('set.closes')}>{time('closes')}</Field></div>
          {hoursMakeSense(x) ? null : <p className="error" role="alert">{t('set.hours_wrong')}</p>}
          {week ? (
            <>
              <div className="weekdays" role="group" aria-label={t('set.days')}>{[1, 2, 3, 4, 5, 6, 0].map((d) => (
                <button key={d} type="button" aria-pressed={x.days.includes(d)} aria-label={f.weekday(d, 'long')} onClick={() => onChange({ days: toggled(x.days, d).sort() })}>{f.weekday(d, 'short')}</button>
              ))}</div>
              {x.days.length ? null : <p className="hint">{t('set.no_days')}</p>}
            </>
          ) : null}
          <Segmented label={t('set.turn')} value={String(x.turnMinutes)} onChange={(v) => onChange({ turnMinutes: Number(v) })} options={[...new Set([60, 90, 120, 150, x.turnMinutes, 0])].filter((n) => n > 0).sort((a, b) => a - b).concat(0).map((n) => ({ value: String(n), label: n === 0 ? t('set.whole') : t('minutes', { n }) }))} />
        </>
      ) : null}
    </div>
  );
}

/** Whether this can be stored: every meal that there is has times that follow each other. */
export const goodHours = (services: readonly ServiceHours[]): boolean => services.every((s) => !s.enabled || hoursMakeSense(s));

/** What that day would be by the week. The place to start from. */
const asUsual = (venue: Venue, date: string): SpecialDay => ({ date, note: '', services: hoursOn(venue, date).map((s) => ({ ...s, enabled: s.enabled && s.days.includes(weekdayOf(date)) })) });

/** New Year's Eve, Mother's Day, a match on the square: one day that goes differently, without touching the week. */
export function SpecialSection({ venue, market }: { venue: Venue; market: Market }) {
  const t = useText();
  const f = useFormats();
  const api = useApi();
  const say = useSay();
  const text = useHoursText();
  const [busy, run] = useRun();
  const today = toLocal(api.now(), market.timeZone).date;
  const [draft, setDraft] = useState<SpecialDay | null>(null);
  const store = useAction((a, day: SpecialDay) => a.setDay(venue.id, day), TOUCH);
  const clear = useAction((a, date: string) => a.clearDay(venue.id, date), TOUCH);
  const coming = (venue.special ?? []).filter((s) => s.date >= today);
  const none = draft && !draft.services.some((s) => s.enabled);
  return (
    <section><h3>{t('special.title')}</h3><p className="hint">{t('special.text')}</p>
      {coming.length ? <ul className="team">{coming.map((s) => (
        <li key={s.date}><span><b>{f.day(s.date, today)}</b><small dir="auto">{[text(s.services), s.note].filter(Boolean).join('. ')}</small></span>
          <IconButton icon="edit" label={t('special.edit', { day: f.day(s.date, today) })} onClick={() => setDraft(s)} />
          <IconButton icon="undo" label={t('special.clear', { day: f.day(s.date, today) })} onClick={() => run(async () => {
            await clear.mutateAsync(s.date);
            say(t('special.cleared'), 'good');
          })} /></li>
      ))}</ul> : null}
      {draft ? (
        <form className="offer-form" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            const { outside } = await store.mutateAsync({ ...draft, note: draft.note.trim() });
            say(outside ? t('special.outside', { n: outside }) : t('special.done'), outside ? 'plain' : 'good');
            setDraft(null);
          });
        }}>
          <div className="two-fields">
            <Field label={t('special.date')}>{(id) => <input id={id} type="date" required min={today} max={addDays(today, BOOK_DAYS + 275)} value={draft.date} onChange={(e) => e.target.value && setDraft({ ...asUsual(venue, e.target.value), note: draft.note })} />}</Field>
            <Field label={t('closed.note')}>{(id) => <input id={id} maxLength={80} dir="auto" value={draft.note} placeholder={t('special.note_hint')} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />}</Field>
          </div>
          {draft.services.map((x) => <MealHours key={x.key} meal={x} week={false} onChange={(patch) => setDraft({ ...draft, services: draft.services.map((s) => (s.key === x.key ? { ...s, ...patch } : s)) })} />)}
          {none ? <p className="hint">{t('special.none')}</p> : null}
          <div className="two-buttons"><Button kind="line" onClick={() => setDraft(null)}>{t('kit.cancel')}</Button><Button type="submit" busy={busy} disabled={Boolean(none) || !goodHours(draft.services)}>{t('special.save')}</Button></div>
        </form>
      ) : <div><Button kind="soft" icon="clock" onClick={() => setDraft(asUsual(venue, addDays(today, 1)))}>{t('special.add')}</Button></div>}
    </section>
  );
}
