import { arrivals, closedOn, MINUTE, windowsOn, type ServiceWindow } from './time.ts';
import type { Closure, Floor, FloorTable, ServiceHours, ServiceKey, SpecialDay } from './types.ts';

export type ClaimState = 'held' | 'booked' | 'seated' | 'blocked';

/** One party's use of one table. Guests see these without a name attached. */
export interface Claim {
  tableId: string;
  from: number;
  to: number;
  state: ClaimState;
}

/** How long a table is taken by a party arriving at `start`. A turn of 0 means the whole service. */
export function stay(window: ServiceWindow, start: number): { from: number; to: number } {
  if (window.turnMinutes === 0) return { from: window.opens, to: window.closes };
  return { from: start, to: Math.min(start + window.turnMinutes * MINUTE, window.closes) };
}

export function overlaps(a: { from: number; to: number }, b: { from: number; to: number }): boolean {
  return a.from < b.to && b.from < a.to;
}

export function fits(table: Pick<FloorTable, 'seats' | 'minParty'>, party: number): boolean {
  return party <= table.seats && party >= table.minParty;
}

export type TableState = 'free' | 'held' | 'taken' | 'closed' | 'too_small' | 'too_big';

export function tableState(
  table: FloorTable, claims: readonly Claim[], range: { from: number; to: number }, party: number,
): TableState {
  if (!table.bookable) return 'closed';
  const claim = claims.find((c) => c.tableId === table.id && overlaps(c, range));
  if (claim) return claim.state === 'held' ? 'held' : 'taken';
  if (party > table.seats) return 'too_small';
  if (party < table.minParty) return 'too_big';
  return 'free';
}

export function freeTables(
  floors: readonly Floor[], claims: readonly Claim[], range: { from: number; to: number }, party: number,
): FloorTable[] {
  return floors.flatMap((f) => f.tables).filter((t) => tableState(t, claims, range, party) === 'free');
}

export interface Opening {
  at: number;
  service: ServiceKey;
  free: number;
}

/** All that counting free tables needs to know about one. */
export type BookableTable = Pick<FloorTable, 'id' | 'seats' | 'minParty' | 'bookable'>;

export interface OpeningsQuery {
  services: ServiceHours[];
  special: SpecialDay[] | undefined;
  closed: readonly Closure[] | undefined;
  tables: readonly BookableTable[];
  claims: readonly Pick<Claim, 'tableId' | 'from' | 'to'>[];
  timeZone: string;
  date: string;
  party: number;
  now: number;
}

/** Every arrival time that day with the number of tables that would still fit the party. Empty when the place is closed. */
export function openings(q: OpeningsQuery): Opening[] {
  if (closedOn(q.closed, q.date)) return [];
  const fitting = q.tables.filter((t) => t.bookable && fits(t, q.party));
  // The server does this for every venue in town, so look at each claim once, not once per table and time.
  const taken = new Map<string, { from: number; to: number }[]>();
  for (const c of q.claims) {
    const list = taken.get(c.tableId);
    if (list) list.push(c);
    else taken.set(c.tableId, [c]);
  }
  const out: Opening[] = [];
  for (const window of windowsOn({ services: q.services, ...(q.special ? { special: q.special } : {}) }, q.date, q.timeZone)) {
    for (const at of arrivals(window)) {
      if (at < q.now) continue;
      const range = stay(window, at);
      const free = fitting.reduce((n, t) => n + Number(!taken.get(t.id)?.some((c) => overlaps(c, range))), 0);
      out.push({ at, service: window.key, free });
    }
  }
  return out;
}

/** The bookable times closest to the one the guest asked for, back in clock order. */
export function nearestOpenings(all: readonly Opening[], wanted: number, limit = 4): Opening[] {
  return all
    .filter((o) => o.free > 0)
    .sort((a, b) => Math.abs(a.at - wanted) - Math.abs(b.at - wanted) || a.at - b.at)
    .slice(0, limit)
    .sort((a, b) => a.at - b.at);
}
