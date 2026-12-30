import { SentoError } from './contracts.ts';
import { MINUTE, SLOT_MINUTES } from './time.ts';
import type { Venue } from './types.ts';

// What a kitchen can do: not everybody at the same moment, and not at the very last one. Both are for bookings in the
// app. Whoever writes down a booking by phone knows what the kitchen can take, but those guests do count.

/** How many guests come in at one moment. */
export interface Arrival {
  at: number;
  guests: number;
}
type Kitchen = Pick<Venue, 'pace'>;

/** How many come in within the half hour that starts then. */
export const comingAt = (arrivals: readonly Arrival[], at: number): number => arrivals.reduce((n, a) => n + (a.at >= at && a.at < at + SLOT_MINUTES * MINUTE ? a.guests : 0), 0);

/** Whether this party can come in within the same half hour. One that is bigger than that by itself can, as long as it is alone. */
export function canTake({ pace }: Kitchen, arrivals: readonly Arrival[] | undefined, at: number, party: number): boolean {
  if (!pace) return true;
  const coming = comingAt(arrivals ?? [], at);
  return coming === 0 || coming + party <= pace;
}

export function checkPace(venue: Kitchen, arrivals: readonly Arrival[], at: number, party: number): void {
  if (!canTake(venue, arrivals, at, party)) throw new SentoError('kitchen_full', 'The kitchen has all that it can do at that time');
}

/** From when on there are tables for somebody who books now. */
export const soonest = ({ notice }: Pick<Venue, 'notice'>, now: number): number => now + (notice ?? 0) * MINUTE;

/** Guests who have a table are expected already, so the time that they have stays open to them, and so do later ones. */
export const noticeToChange = ({ notice }: Pick<Venue, 'notice'>, startsAt: number, now: number): number => Math.max(0, Math.min(notice ?? 0, (startsAt - now) / MINUTE));
