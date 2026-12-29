import { ageOn, entryAge } from './age.ts';
import { fits, overlaps, stay, type Claim } from './availability.ts';
import { SentoError, type HoldInput } from './contracts.ts';
import { cancelOutcome, depositFor, graceEnds } from './deposit.ts';
import { tablesOf } from './floor.ts';
import { isActive } from './reservation.ts';
import { BOOK_DAYS } from './rules.ts';
import { closedOn, MINUTE, SLOT_MINUTES, toLocal, windowAt } from './time.ts';
import type {
  Market, DepositStatus, FloorTable, Minor, Reservation, ReservationStatus, ServiceKey, Venue,
} from './types.ts';

// The decisions behind each booking action, with no database in sight. The API
// server and the browser demo call these and then store the result their own way.

export interface HoldPlan {
  table: FloorTable;
  service: ServiceKey;
  startsAt: number;
  /** The stretch of time nobody else can have the table. */
  claim: { from: number; to: number };
  deposit: Minor;
}

/** Turns away guests who will be too young on the day. Also used when somebody joins the waiting list. */
export function checkEntryAge(venue: Venue, market: Market, birthDate: string | null, visit: string): void {
  const from = entryAge(venue, market);
  if (from > 0 && (!birthDate || ageOn(birthDate, visit) < from)) throw new SentoError('age_restricted', `Guests from ${from}`, { age: from });
}

/** Whether this party can have this table at this time, leaving aside who else wants it. */
export function planStay(args: { venue: Venue; market: Market; input: HoldInput; now: number }): HoldPlan {
  const { venue, market, input, now } = args;
  const startsAt = Date.parse(input.startsAt);
  const window = Number.isFinite(startsAt) ? windowAt(venue.services, startsAt, market.timeZone) : null;
  if (!window || (startsAt - window.opens) % (SLOT_MINUTES * MINUTE) !== 0) {
    throw new SentoError('invalid', 'The venue does not seat guests at that time');
  }
  if (closedOn(venue.closed, window.date)) throw new SentoError('closed_that_day', 'The venue is closed that day');
  // Five minutes of slack for a guest who was choosing while the clock ticked over.
  if (startsAt < now - 5 * MINUTE) throw new SentoError('not_allowed_now', 'That time has passed');
  if (startsAt > now + (BOOK_DAYS + 1) * 24 * 60 * MINUTE) throw new SentoError('not_allowed_now', 'That is too far ahead');

  const table = tablesOf(venue.floors).find((t) => t.id === input.tableId);
  if (!table) throw new SentoError('not_found', 'No such table');
  if (!table.bookable) throw new SentoError('table_taken', 'This table is not bookable');
  if (!Number.isInteger(input.party) || !fits(table, input.party)) {
    throw new SentoError('invalid', 'The party does not fit this table');
  }
  return {
    table, startsAt, service: window.key, claim: stay(window, startsAt),
    deposit: depositFor(venue.deposit, { party: input.party, service: window.key, table }),
  };
}

export function planHold(args: { venue: Venue; market: Market; input: HoldInput; birthDate: string | null; now: number }): HoldPlan {
  const plan = planStay(args);
  checkEntryAge(args.venue, args.market, args.birthDate, toLocal(plan.startsAt, args.market.timeZone).date);
  return plan;
}

export interface CancelPlan {
  status: Extract<ReservationStatus, 'cancelled' | 'passed_on'>;
  deposit: DepositStatus;
}

/**
 * Before the deadline: money back. After it: the table goes back on the map and
 * the deposit waits, because if somebody else takes the table nobody lost anything.
 */
export function planCancel(venue: Pick<Venue, 'deposit'>, r: Pick<Reservation, 'startsAt' | 'status' | 'depositStatus'>, now: number): CancelPlan {
  if (r.status === 'held') return { status: 'cancelled', deposit: 'none' };
  if (r.status !== 'confirmed') throw new SentoError('not_allowed_now', 'This booking can no longer be cancelled');
  const start = Date.parse(r.startsAt);
  if (now > graceEnds(venue.deposit, start)) throw new SentoError('not_allowed_now', 'The arrival time has passed');
  if (r.depositStatus !== 'paid') return { status: 'cancelled', deposit: r.depositStatus };
  if (cancelOutcome(venue.deposit, start, now) === 'refund') return { status: 'cancelled', deposit: 'refunded' };
  return venue.deposit.refundIfRebooked ? { status: 'passed_on', deposit: 'paid' } : { status: 'cancelled', deposit: 'kept' };
}

/** Guests who gave up this table and now get their deposit back, because it has been taken again. */
export function owedAfterRebooking(all: readonly Reservation[], taken: { tableId: string; from: number; to: number }): Reservation[] {
  return all.filter((r) => r.status === 'passed_on' && r.depositStatus === 'paid' && r.tableId === taken.tableId
    && overlaps({ from: Date.parse(r.startsAt), to: Date.parse(r.endsAt) }, taken));
}

export const LATE_STEP_MINUTES = 15;
export const ARRIVE_EARLY_MINUTES = 30;

export function canSayLate(venue: Pick<Venue, 'deposit'>, r: Pick<Reservation, 'status' | 'startsAt' | 'lateMinutes' | 'arrivedAt'>, now: number): boolean {
  const start = Date.parse(r.startsAt);
  return r.status === 'confirmed' && !r.arrivedAt && r.lateMinutes === 0 && now > start - 120 * MINUTE && now <= graceEnds(venue.deposit, start);
}

export function canArrive(venue: Pick<Venue, 'deposit'>, r: Pick<Reservation, 'status' | 'startsAt' | 'lateMinutes' | 'arrivedAt'>, now: number): boolean {
  const start = Date.parse(r.startsAt);
  return r.status === 'confirmed' && !r.arrivedAt && now >= start - ARRIVE_EARLY_MINUTES * MINUTE && now <= graceEnds(venue.deposit, start, r.lateMinutes);
}

/** A guest who told the app they are at the door is never a no-show. */
export function canMarkNoShow(venue: Pick<Venue, 'deposit'>, r: Pick<Reservation, 'status' | 'startsAt' | 'lateMinutes' | 'arrivedAt'>, now: number): boolean {
  return r.status === 'confirmed' && !r.arrivedAt && now > graceEnds(venue.deposit, Date.parse(r.startsAt), r.lateMinutes);
}

/** The place cannot have this guest after all. Possible until they sit down, and it never costs the guest anything. */
export function canCallOff(r: Pick<Reservation, 'status' | 'source'>): boolean {
  return r.status === 'confirmed' && r.source === 'app';
}

export function claimOf(r: Reservation, venue: Pick<Venue, 'services'>, market: Pick<Market, 'timeZone'>): Claim | null {
  if (!isActive(r.status)) return null;
  const start = Date.parse(r.startsAt);
  const window = windowAt(venue.services, start, market.timeZone);
  const range = window?.turnMinutes === 0 ? stay(window, start) : { from: start, to: Date.parse(r.endsAt) };
  const state = r.source === 'block' ? 'blocked' : r.status === 'held' ? 'held' : r.status === 'seated' ? 'seated' : 'booked';
  return { tableId: r.tableId, ...range, state };
}
