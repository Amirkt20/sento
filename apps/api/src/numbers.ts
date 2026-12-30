import { addDays, toLocal, weekdayOf, type Market, type SiteNumbers } from '@sento/core';
import type { Cache } from './cache.ts';
import type { Databases } from './db.ts';

const WEEKS = 12;
const SAMPLE = `doc @> '{"sample": true}'`;

/** How the site is doing, for whoever runs it. Only what people did: invented bookings do not count. */
export class Numbers {
  /** `trial`: the invented places are open, and people try the site with them. */
  constructor(private readonly d: { dbs: Databases; cache: Cache; markets: () => Promise<Market[]>; now: () => number; trial: boolean }) {}

  /** Counting everything takes a moment on a big site, so an answer lasts ten minutes. */
  read(): Promise<SiteNumbers> {
    return this.d.cache.get('numbers', { shared: 600, local: 60, grace: 600 }, () => this.count());
  }

  async count(): Promise<SiteNumbers> {
    // Once the site is real, what people tried before that is not in its numbers any more.
    const real = this.d.trial ? '' : `AND r.venue_id NOT IN (SELECT id FROM venues WHERE ${SAMPLE})`;
    // Bookings that stand, or stood until the evening was over. One that was called off is in none of these.
    const stands = `r.source = 'app' AND NOT r.sample AND r.status IN ('confirmed', 'seated', 'completed', 'no_show') ${real}`;
    const markets = await this.d.markets();
    const today = toLocal(this.d.now(), markets[0]!.timeZone).date;
    const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
    const weeks = Array.from({ length: WEEKS }, (_, i) => ({ from: addDays(monday, (i + 1 - WEEKS) * 7), bookings: 0 }));
    const [first, last] = [addDays(today, -28), addDays(today, -1)];
    const regions = [...this.d.dbs.regions.keys()].map((region) => ({ region, timeZone: markets.find((m) => m.region === region)?.timeZone ?? 'UTC' }));
    const zone = new Map(regions.map((r) => [this.d.dbs.region(r.region), r.timeZone]));
    const parts = await this.d.dbs.reachable(regions.map((r) => r.region), async (db) => {
      const timeZone = zone.get(db)!;
      const [made, evenings, money, fees, places, top] = await Promise.all([
        db.query<{ from: string; bookings: number }>(
          `SELECT to_char(date_trunc('week', created_at AT TIME ZONE $1), 'YYYY-MM-DD') AS "from", count(*)::int AS bookings FROM reservations r
            WHERE created_at >= ($2::date)::timestamp AT TIME ZONE $1 AND ${stands} GROUP BY 1`, [timeZone, weeks[0]!.from]),
        // Nobody books further ahead than ninety days, and only by when it was made is an old booking quickly passed over.
        db.query<{ came: number; missed: number; people: number }>(
          `SELECT count(*) FILTER (WHERE status = 'completed')::int AS came, count(*) FILTER (WHERE status = 'no_show')::int AS missed,
                  COALESCE(sum(party) FILTER (WHERE status = 'completed'), 0)::int AS people
             FROM reservations r WHERE created_at >= $1::date - 92 AND business_date BETWEEN $1 AND $2 AND ${stands}`, [first, last]),
        db.query<{ currency: string; deposits: number }>(
          `SELECT currency, sum(deposit_amount)::bigint AS deposits FROM reservations r
            WHERE created_at >= $1::date AND ${stands} AND deposit_status IN ('paid', 'credited', 'kept') GROUP BY currency`, [first]),
        db.query<{ currency: string; earned: number }>(
          `SELECT l.currency, -sum(l.amount)::bigint AS earned FROM ledger l JOIN reservations r ON r.id = l.reservation_id
            WHERE l.account = 'fees' AND l.created_at >= $1::date AND NOT r.sample ${real} GROUP BY l.currency`, [first]),
        db.query<{ open: number; waiting: number }>(
          `SELECT count(*) FILTER (WHERE state = 'open')::int - (SELECT count(*)::int FROM venues WHERE state = 'open' AND ${SAMPLE}) AS open,
                  count(*) FILTER (WHERE state = 'new')::int AS waiting FROM venues`),
        db.query<SiteNumbers['top'][number]>(
          `SELECT v.id, v.name, v.doc->>'town' AS town, b.bookings, v.${SAMPLE} AS sample FROM (
             SELECT venue_id, count(*)::int AS bookings FROM reservations r WHERE created_at >= $1::date AND ${stands} GROUP BY venue_id ORDER BY 2 DESC, 1 LIMIT 10) b
             JOIN venues v ON v.id = b.venue_id`, [first]),
      ]);
      return { made: made.rows, evenings: evenings.rows[0]!, money: money.rows, fees: fees.rows, places: places.rows[0]!, top: top.rows };
    });
    const { rows: [guests] } = await this.d.dbs.directory.query<SiteNumbers['guests']>(
      `SELECT count(*)::int AS all, count(*) FILTER (WHERE created_at >= $1::date)::int AS fresh FROM users WHERE NOT operator`, [first]);
    const sum = (pick: (p: (typeof parts)[number]) => number) => parts.reduce((a, p) => a + pick(p), 0);
    const inMoney = (currency: string, rows: { currency: string; amount: number }[]) => rows.reduce((a, r) => (r.currency === currency ? a + r.amount : a), 0);
    const [deposits, earned] = [parts.flatMap((p) => p.money.map((m) => ({ currency: m.currency, amount: m.deposits }))), parts.flatMap((p) => p.fees.map((m) => ({ currency: m.currency, amount: m.earned })))];
    return {
      trial: this.d.trial, guests: guests!, places: { open: sum((p) => p.places.open), waiting: sum((p) => p.places.waiting) },
      weeks: weeks.map((w) => ({ ...w, bookings: sum((p) => p.made.find((m) => m.from === w.from)?.bookings ?? 0) })),
      evenings: { came: sum((p) => p.evenings.came), missed: sum((p) => p.evenings.missed), people: sum((p) => p.evenings.people) },
      money: [...new Set(markets.map((m) => m.currency))].map((currency) => ({ currency, deposits: inMoney(currency, deposits), earned: inMoney(currency, earned) })).filter((m, i) => i === 0 || m.deposits > 0),
      top: parts.flatMap((p) => p.top).sort((a, b) => b.bookings - a.bookings || a.name.localeCompare(b.name)).slice(0, 10),
    };
  }
}
