import { addDays, type Offer, type ServiceHours } from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';

/** "Dinner 18:00 to 22:00, last table 18:30" */
export function useHoursText(): (services: readonly ServiceHours[]) => string {
  const t = useText();
  const f = useFormats();
  const clock = (time: string) => f.time(Date.parse(`2026-01-01T${time}:00Z`), { timeZone: 'UTC' });
  return (services) => services.filter((s) => s.enabled).map((s) => t('special.meal', { meal: t(`service.${s.key}`), from: clock(s.opens), to: clock(s.closes), last: clock(s.lastSeating) })).join('. ');
}

/** The days of a week, starting on Monday. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** "Tue to Sun", or the days one by one when they do not follow each other. Nothing when it is all of them. */
export function useDaysText(): (days: readonly number[]) => string {
  const t = useText();
  const f = useFormats();
  return (days) => {
    const week = WEEK.filter((d) => days.includes(d));
    const names = week.map((d) => f.weekday(d, 'short'));
    if (week.length === 7) return '';
    const inARow = week.length > 2 && week.every((d, i) => i === 0 || (d || 7) === (week[i - 1]! || 7) + 1);
    return inARow ? t('offer.range', { from: names[0]!, to: names.at(-1)! }) : f.list(names);
  };
}

/** When an offer or event is on: "Today", "Until Sun 3 Jan", "Every Thursday, until Thu 28 Jan". */
export function useOfferDates(): (offer: Pick<Offer, 'from' | 'to' | 'days'>, today: string) => string {
  const t = useText();
  const f = useFormats();
  const daysText = useDaysText();
  const date = (d: string) => f.day(d, '');
  return ({ from, to, days = [] }, today) => {
    if (from === to || (from < today && to === today)) return f.day(to, today);
    const some = days.length > 0 && days.length < 7;
    if (!some) return from <= today ? t('offer.until', { to: date(to) }) : t('offer.range', { from: f.day(from, today), to: date(to) });
    const which = days.length < 3 ? t('offer.every', { days: f.list(WEEK.filter((d) => days.includes(d)).map((d) => f.weekday(d, 'long'))) }) : daysText(days);
    // Nobody plans further ahead than this, so an end that far away only makes the line longer.
    return f.parts(which, from > today ? t('offer.starting', { from: date(from) }) : '', to <= addDays(today, 90) ? t('offer.ending', { to: date(to) }) : '');
  };
}
