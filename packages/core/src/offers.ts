import { BOOK_DAYS } from './rules.ts';
import { addDays, closedOn, toLocal, weekdayOf, windowsOn, type Hours } from './time.ts';
import type { Offer, ServiceKey, Venue } from './types.ts';

type Days = Pick<Offer, 'from' | 'to' | 'days'>;

/** Whether an offer or event is on that day. */
export const isOn = ({ from, to, days }: Days, date: string): boolean => from <= date && date <= to && (!days?.length || days.includes(weekdayOf(date)));

/** The first day it is on, counting from `date`. Null when there is none any more. */
export function nextDay(offer: Days, date: string): string | null {
  const start = offer.from > date ? offer.from : date;
  for (let i = 0; i < 7; i++) if (isOn(offer, addDays(start, i))) return addDays(start, i);
  return null;
}

/** On about how many days it is on. */
const howOften = ({ from, to, days }: Days): number => (Date.parse(to) - Date.parse(from)) / 86_400_000 * ((days?.length || 7) / 7);

/**
 * The one to show for a day, and with `meal` only what goes with that meal. What is on least often goes first: one
 * evening before every Thursday, and that before every day. Among equals it is the newest, which comes first in the list.
 */
export function offerOn(offers: readonly Offer[], date: string, meal?: ServiceKey): Offer | null {
  const on = offers.filter((o) => isOn(o, date) && (!meal || !o.services.length || o.services.includes(meal)));
  return on.sort((a, b) => howOften(a) - howOften(b))[0] ?? null;
}

/** What is still to come, the nearest first. */
export function offersAhead(offers: readonly Offer[], today: string): Offer[] {
  const when = new Map(offers.map((o) => [o, nextDay(o, today)]));
  return offers.filter((o) => when.get(o)).sort((a, b) => when.get(a)!.localeCompare(when.get(b)!));
}

/** When the first meal starts that somebody can still book it with. Null when that is too far ahead, or never. */
export function mealFor(offer: Pick<Offer, 'from' | 'to' | 'days' | 'services'>, venue: Hours & Pick<Venue, 'closed'>, timeZone: string, now: number): number | null {
  const today = toLocal(now, timeZone).date;
  const last = addDays(today, BOOK_DAYS);
  for (let day = nextDay(offer, today); day && day <= last; day = nextDay(offer, addDays(day, 1))) {
    if (closedOn(venue.closed, day)) continue;
    const meal = windowsOn(venue, day, timeZone).find((w) => w.lastSeating > now && (!offer.services.length || offer.services.includes(w.key)));
    if (meal) return meal.opens;
  }
  return null;
}
