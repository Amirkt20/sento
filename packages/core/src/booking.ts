import { ageOn, entryAge } from './age.ts';
import { fits, overlaps, stay, type Claim } from './availability.ts';
import { SentoError, type ChangeInput, type HoldInput } from './contracts.ts';
import { cancelOutcome, depositFor, graceEnds, termsOf } from './deposit.ts';
import { placesOf, tablesFor } from './floor.ts';
import { tableOf } from './invitation.ts';
import { noticeToChange, soonest } from './pace.ts';
import { isActive } from './reservation.ts';
import { BOOK_DAYS } from './rules.ts';
import { businessDate, closedOn, MINUTE, SLOT_MINUTES, toLocal, windowAt, type Hours } from './time.ts';
import type {
  Market, DepositPolicy, DepositStatus, FloorTable, Minor, Reservation, ReservationStatus, ServiceKey, Venue,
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
export function planStay(args: { venue: Venue; market: Market; input: ChangeInput; now: number }): HoldPlan {
  const { venue, market, input, now } = args;
  const startsAt = Date.parse(input.startsAt);
  const window = Number.isFinite(startsAt) ? windowAt(venue, startsAt, market.timeZone) : null;
  if (!window || (startsAt - window.opens) % (SLOT_MINUTES * MINUTE) !== 0) {
    throw new SentoError('invalid', 'The venue does not seat guests at that time');
  }
  if (closedOn(venue.closed, window.date)) throw new SentoError('closed_that_day', 'The venue is closed that day');
  // Five minutes of slack for a guest who was choosing while the clock ticked over.
  if (startsAt < now - 5 * MINUTE) throw new SentoError('not_allowed_now', 'That time has passed');
  if (startsAt < soonest(venue, now) - 5 * MINUTE) throw new SentoError('too_soon', 'The venue wants to know sooner', { minutes: venue.notice });
  if (startsAt > now + (BOOK_DAYS + 1) * 24 * 60 * MINUTE) throw new SentoError('not_allowed_now', 'That is too far ahead');

  const table = placesOf(venue.floors).find((t) => t.id === input.tableId);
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
export function planCancel(venue: Pick<Venue, 'deposit'>, r: Pick<Reservation, 'startsAt' | 'status' | 'depositStatus' | 'terms'>, now: number): CancelPlan {
  if (r.status === 'held') return { status: 'cancelled', deposit: 'none' };
  if (r.status !== 'confirmed') throw new SentoError('not_allowed_now', 'This booking can no longer be cancelled');
  const [start, terms] = [Date.parse(r.startsAt), termsOf(r, venue)];
  if (now > graceEnds(terms, start)) throw new SentoError('not_allowed_now', 'The arrival time has passed');
  if (r.depositStatus !== 'paid') return { status: 'cancelled', deposit: r.depositStatus };
  if (cancelOutcome(terms, start, now) === 'refund') return { status: 'cancelled', deposit: 'refunded' };
  return terms.refundIfRebooked ? { status: 'passed_on', deposit: 'paid' } : { status: 'cancelled', deposit: 'kept' };
}

/** Somebody who has nothing to lose can promise to be everywhere. So without a deposit nobody has more tables ahead of them than this. */
export const FREE_BOOKINGS = 5;

/**
 * Refuses a table without a deposit to a guest who is expected somewhere else at that time, or in many places already.
 * With a deposit they may do as they like: it is their own money. `others` are the bookings that they have besides this one.
 */
export function checkPromises(others: readonly Pick<Reservation, 'status' | 'startsAt' | 'endsAt' | 'depositAmount'>[], wanted: { from: number; to: number }, now: number): void {
  const ahead = others.map((r) => ({ from: Date.parse(r.startsAt), to: Date.parse(r.endsAt), free: r.depositAmount === 0, on: r.status === 'confirmed' || r.status === 'seated' })).filter((r) => r.on && r.to > now);
  if (ahead.some((r) => overlaps(r, wanted))) throw new SentoError('double_booked', 'You have a table at that time already');
  if (ahead.filter((r) => r.free).length >= FREE_BOOKINGS) throw new SentoError('many_booked', 'You have many tables waiting for you already', { count: FREE_BOOKINGS });
}

/** A booking that the venue writes down itself. It knows its own room, so how many people fit is up to them. It only has to be open. */
export function planByHand(args: { venue: Venue; market: Market; input: ChangeInput; now: number }): Omit<HoldPlan, 'deposit'> {
  const { venue, market, input, now } = args;
  const startsAt = Date.parse(input.startsAt);
  const window = Number.isFinite(startsAt) ? windowAt(venue, startsAt, market.timeZone) : null;
  if (!window) throw new SentoError('invalid', 'The venue does not seat guests at that time');
  if (closedOn(venue.closed, window.date)) throw new SentoError('closed_that_day', 'The venue is closed that day');
  const claim = stay(window, startsAt);
  if (claim.to <= now) throw new SentoError('not_allowed_now', 'That time has passed');
  const table = placesOf(venue.floors).find((t) => t.id === input.tableId);
  if (!table) throw new SentoError('not_found', 'No such table');
  return { table, startsAt, service: window.key, claim };
}

/** Whether the venue can write something else down: whoever booked in the app changes it there. */
export function canRewrite(r: Pick<Reservation, 'status' | 'source'>): boolean {
  return r.source === 'phone' && r.status === 'confirmed';
}

/** Whether the venue can give these guests another table: they are coming, or they are there. */
export function canMoveTo(r: Pick<Reservation, 'status' | 'source'>): boolean {
  return r.source !== 'block' && (r.status === 'confirmed' || r.status === 'seated');
}

/** Somebody who booked in the app chose this very table. So when they get another one, they hear about it: the rest are told in person. */
export function hearsOfMove(r: Pick<Reservation, 'status' | 'source' | 'arrivedAt'>): boolean {
  return r.source === 'app' && r.status === 'confirmed' && !r.arrivedAt;
}

/** And then they can still say no, for free and until the end. */
export const termsAfterMove = (r: Pick<Reservation, 'terms'>, venue: Pick<Venue, 'deposit'>): DepositPolicy => ({ ...termsOf(r, venue), freeCancelHours: 0 });

/** So far ahead that it has always passed: this booking cannot be cancelled for free any more. */
const NEVER_FREE_HOURS = 24 * 365 * 100;

export interface ChangePlan extends HoldPlan {
  /** What the guest gets back, because the new table asks for less. `deposit` is what stays. */
  back: Minor;
  terms: DepositPolicy;
}

export function canChange(r: Pick<Reservation, 'status' | 'source' | 'startsAt' | 'arrivedAt'>, now: number): boolean {
  return r.status === 'confirmed' && r.source === 'app' && !r.arrivedAt && now <= Date.parse(r.startsAt);
}

/** Whether they could still cancel for free. Then they may change everything. */
export function isFree(venue: Pick<Venue, 'deposit'>, r: Pick<Reservation, 'startsAt' | 'depositStatus' | 'terms'>, now: number): boolean {
  return r.depositStatus !== 'paid' || cancelOutcome(termsOf(r, venue), Date.parse(r.startsAt), now) === 'refund';
}

/**
 * Another time, table or number of people. The deposit comes along: what the new table asks less, goes back, and nobody
 * pays twice. When cancelling is no longer free, the venue counts on this evening. So then the change stays within
 * the day, the deposit stays whole, and moving to a later hour does not make cancelling free again.
 */
export function planChange(args: { venue: Venue; market: Market; r: Reservation; input: ChangeInput; birthDate: string | null; now: number }): ChangePlan {
  const { venue, market, r, input, birthDate, now } = args;
  if (!canChange(r, now)) throw new SentoError('not_allowed_now', 'This booking can no longer be changed');
  const terms = termsOf(r, venue);
  const free = isFree(venue, r, now);
  if (!free && businessDate(input.startsAt, market.timeZone) !== businessDate(r.startsAt, market.timeZone)) {
    throw new SentoError('too_late_for_another_day', 'Only to another time on the same day');
  }
  const plan = planStay({ venue: { ...venue, deposit: terms, notice: noticeToChange(venue, Date.parse(r.startsAt), now) }, market, input, now });
  checkEntryAge(venue, market, birthDate, toLocal(plan.startsAt, market.timeZone).date);
  const coming = tableOf(r).filter((g) => g.coming).length;
  if (input.party < coming) throw new SentoError('invalid', 'More people than that have said that they come', { coming });
  const paid = r.depositStatus === 'paid' ? r.depositAmount : 0;
  // A friend who joins costs nothing extra. A table for eight on the deposit of two is another booking.
  if (plan.deposit > paid * 2) throw new SentoError('deposit_too_low', 'This asks for a much higher deposit', { deposit: plan.deposit });
  const deposit = free ? Math.min(paid, plan.deposit) : paid;
  return { ...plan, deposit, back: paid - deposit, terms: free ? terms : { ...terms, freeCancelHours: NEVER_FREE_HOURS } };
}

/** Guests who gave up their table and now get the deposit back, because somebody else has it. Each of them, when they had more than one. */
export function owedAfterRebooking(all: readonly Reservation[], claims: readonly Claim[]): Reservation[] {
  const taken = claims.filter((c) => c.state === 'booked' || c.state === 'seated');
  return all.filter((r) => r.status === 'passed_on' && r.depositStatus === 'paid'
    && tablesFor(r).every((id) => taken.some((c) => c.tableId === id && overlaps({ from: Date.parse(r.startsAt), to: Date.parse(r.endsAt) }, c))));
}

export const LATE_STEP_MINUTES = 15;
export const ARRIVE_EARLY_MINUTES = 30;

type Arriving = Pick<Reservation, 'status' | 'startsAt' | 'lateMinutes' | 'arrivedAt' | 'terms'>;

export function canSayLate(venue: Pick<Venue, 'deposit'>, r: Arriving, now: number): boolean {
  const start = Date.parse(r.startsAt);
  return r.status === 'confirmed' && !r.arrivedAt && r.lateMinutes === 0 && now > start - 120 * MINUTE && now <= graceEnds(termsOf(r, venue), start);
}

/** The longest way that somebody can announce, in minutes. */
export const WAY_MAX = 120;

/** On the evening itself, until they are there or the table is no longer kept. They can say it again when it takes longer. */
export function canSayWhen(venue: Pick<Venue, 'deposit'>, r: Arriving, now: number): boolean {
  const start = Date.parse(r.startsAt);
  return r.status === 'confirmed' && !r.arrivedAt && now > start - WAY_MAX * MINUTE && now <= graceEnds(termsOf(r, venue), start, r.lateMinutes);
}

export function canArrive(venue: Pick<Venue, 'deposit'>, r: Arriving, now: number): boolean {
  const start = Date.parse(r.startsAt);
  return r.status === 'confirmed' && !r.arrivedAt && now >= start - ARRIVE_EARLY_MINUTES * MINUTE && now <= graceEnds(termsOf(r, venue), start, r.lateMinutes);
}

/** A guest who told the app they are at the door is never a no-show. */
export function canMarkNoShow(venue: Pick<Venue, 'deposit'>, r: Arriving, now: number): boolean {
  return r.status === 'confirmed' && !r.arrivedAt && now > graceEnds(termsOf(r, venue), Date.parse(r.startsAt), r.lateMinutes);
}

/** The place cannot have this guest after all. Possible until they sit down, and it never costs the guest anything. */
export function canCallOff(r: Pick<Reservation, 'status' | 'source'>): boolean {
  return r.status === 'confirmed' && r.source === 'app';
}

/** When nobody else can have what they booked, and why. Null once that is over. */
export function claimOf(r: Reservation, venue: Hours, market: Pick<Market, 'timeZone'>): Omit<Claim, 'tableId'> | null {
  if (!isActive(r.status)) return null;
  const start = Date.parse(r.startsAt);
  const window = windowAt(venue, start, market.timeZone);
  const range = window?.turnMinutes === 0 ? stay(window, start) : { from: start, to: Date.parse(r.endsAt) };
  const state = r.source === 'block' ? 'blocked' : r.status === 'held' ? 'held' : r.status === 'seated' ? 'seated' : 'booked';
  return { ...range, state };
}

/** The same, for each table that they have. */
export function claimsOf(r: Reservation, venue: Hours, market: Pick<Market, 'timeZone'>): Claim[] {
  const claim = claimOf(r, venue, market);
  return claim ? tablesFor(r).map((tableId) => ({ tableId, ...claim })) : [];
}
