import { addDays, asOneTable, businessDate, toLocal, type Market, type Offer, type Reservation, type Venue } from '@sento/core';
import { MARKETS, sampleReservations, sampleVenues, seeded } from '@sento/seed';
import type { Db } from './db.ts';
import type { Services } from './services.ts';
import { channelFor, transaction } from './tx.ts';

const COLUMNS = `id, code, venue_id, table_id, table_label, guest_name, party, service, business_date, starts_at, during, source, status,
  deposit_amount, deposit_status, bill_total, currency, occasion, created_at, sample`;

/** Writes many bookings at once, together with their payments and ledger rows. Those that are there already, or that a guest is in the way of, are left out. */
async function insertAll(db: Db, market: Market, list: readonly Reservation[]): Promise<void> {
  if (list.length === 0) return;
  const rows = list.map((r) => ({
    id: r.id, code: r.code, venue_id: r.venueId, table_id: r.tableId, table_label: r.tableLabel, guest_name: r.guestName, party: r.party, service: r.service,
    business_date: businessDate(r.startsAt, market.timeZone), starts_at: r.startsAt, during: `[${r.startsAt},${r.endsAt})`, source: r.source, status: r.status,
    deposit_amount: r.depositAmount, deposit_status: r.depositStatus, bill_total: r.billTotal, currency: r.currency, occasion: r.occasion, created_at: r.createdAt, sample: true,
  }));
  const made = await db.query<{ id: string }>(
    `INSERT INTO reservations (${COLUMNS}) SELECT ${COLUMNS} FROM jsonb_populate_recordset(NULL::reservations, $1) new
      WHERE NOT EXISTS (SELECT 1 FROM claims c WHERE c.table_id = new.table_id AND c.during && new.during) ON CONFLICT DO NOTHING RETURNING id`, [JSON.stringify(rows)]);
  const ids = made.rows.map((r) => r.id);
  await db.query(
    `INSERT INTO payments (id, reservation_id, provider, provider_ref, amount, currency)
     SELECT id || '_p', id, 'fake', 'fake_' || id, deposit_amount, currency FROM reservations WHERE id = ANY($1) AND deposit_amount > 0`, [ids]);
  await db.query(
    `INSERT INTO ledger (entry, account, amount, currency, reservation_id, memo)
     SELECT r.id || '_l1', x.account, x.amount, r.currency, r.id, 'deposit paid'
       FROM reservations r CROSS JOIN LATERAL (VALUES ('processor', r.deposit_amount), ('deposits', -r.deposit_amount)) x(account, amount)
      WHERE r.id = ANY($1) AND r.deposit_amount > 0`, [ids]);
  await payVenues(db, ids);
}

/** The deposit of an evening that is over belongs to the venue. */
async function payVenues(db: Db, ids: readonly string[]): Promise<void> {
  await db.query(
    `INSERT INTO ledger (entry, account, amount, currency, reservation_id, memo)
     SELECT r.id || '_l2', x.account, x.amount, r.currency, r.id, 'deposit to the venue'
       FROM reservations r CROSS JOIN LATERAL (VALUES ('deposits', r.deposit_amount), ('venue:' || r.venue_id, -r.deposit_amount)) x(account, amount)
      WHERE r.id = ANY($1) AND r.deposit_amount > 0 AND r.deposit_status IN ('credited', 'kept')`, [ids]);
}

/** Gives bookings that were still open the ending that `happened` made up. */
async function finish(db: Db, list: readonly Reservation[]): Promise<void> {
  await db.query(
    `UPDATE reservations r SET status = x.status, bill_total = x.bill_total, deposit_status = x.deposit_status, updated_at = now()
       FROM jsonb_to_recordset($1) AS x(id text, status text, bill_total bigint, deposit_status text) WHERE r.id = x.id`,
    [JSON.stringify(list.map((r) => ({ id: r.id, status: r.status, bill_total: r.billTotal, deposit_status: r.depositStatus })))]);
  await payVenues(db, list.map((r) => r.id));
}

/** Invented evenings nobody looks at any more, with their payments and their lines in the books. */
async function forgetOld(db: Db, venueId: string, before: string): Promise<void> {
  const { rows } = await db.query<{ id: string }>('SELECT id FROM reservations WHERE venue_id = $1 AND sample AND business_date < $2', [venueId, before]);
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  await db.query('DELETE FROM ledger WHERE reservation_id = ANY($1)', [ids]);
  await db.query('DELETE FROM payments WHERE reservation_id = ANY($1)', [ids]);
  await db.query('DELETE FROM reservations WHERE id = ANY($1)', [ids]);
}

/** The sample evening has happened: most came, a few did not. */
function happened(r: Reservation, average: number): Reservation {
  const rnd = seeded(`${r.id}|past`);
  if (rnd() < 0.04) return { ...r, status: 'no_show', depositStatus: r.depositStatus === 'paid' ? 'kept' : r.depositStatus };
  const billTotal = Math.max(r.depositAmount, Math.round((r.party * average * (0.75 + rnd() * 0.6)) / 50) * 50);
  return { ...r, status: 'completed', billTotal, depositStatus: r.depositStatus === 'paid' ? 'credited' : r.depositStatus };
}

export interface SeedOptions {
  /** Runs every sample venue. */
  ownerId: string | null;
  daysBack: number;
  daysAhead: number;
}

const marketOf = (id: string) => MARKETS.find((c) => c.id === id)!;
const samplesOf = (s: Services) => sampleVenues((marketId) => toLocal(s.now(), marketOf(marketId).timeZone).date).filter((v) => s.dbs.regions.has(marketOf(v.marketId).region));

/** Invented bookings from one day to another, as they stand now. */
function bookingsOf(venue: Venue, market: Market, from: string, days: number, now: number): Reservation[] {
  const all = Array.from({ length: days }, (_, i) => sampleReservations(venue, market, addDays(from, i))).flat();
  return all.map((r) => (Date.parse(r.endsAt) < now ? happened(r, venue.averagePerGuest) : r));
}

/** Invented venues with some history and some bookings to come, in whichever regions this server has. */
export async function seed(s: Services, options: SeedOptions): Promise<{ venues: number; reservations: number }> {
  const count = { venues: 0, reservations: 0 };
  for (const venue of samplesOf(s)) {
    const market = marketOf(venue.marketId);
    await transaction(s.dbs.region(market.region), async (db) => {
      const exists = await db.query(`UPDATE venues SET state = 'open' WHERE id = $1`, [venue.id]);
      if (exists.rowCount) {
        // The operator can come later, or become somebody else.
        if (options.ownerId) await db.query('DELETE FROM venue_members WHERE venue_id = $1 AND user_id <> $2', [venue.id, options.ownerId]);
        if (options.ownerId) await db.query(`INSERT INTO venue_members (venue_id, user_id, role) VALUES ($1, $2, 'owner') ON CONFLICT DO NOTHING`, [venue.id, options.ownerId]);
        // Samples from before tables could go together. Who takes such a group apart, does not get it back.
        if ((await db.query('SELECT 1 FROM tables WHERE venue_id = $1 AND parts IS NOT NULL LIMIT 1', [venue.id])).rowCount) return;
        for (const floor of (await s.venues.fresh(db, venue.id)).floors) {
          const joined = venue.floors.find((f) => f.id === floor.id)?.joined?.filter((j) => asOneTable(floor, j));
          if (joined?.length) await s.venues.writeJoined(db, venue.id, { ...floor, joined });
        }
        db.emit(channelFor.venue(venue.id), { type: 'venue', venueId: venue.id });
        return;
      }
      await s.venues.insert(db, venue, options.ownerId);
      count.venues++;
      const list = bookingsOf(venue, market, addDays(businessDate(s.now(), market.timeZone), -options.daysBack), options.daysBack + options.daysAhead + 1, s.now());
      await insertAll(db, market, list);
      count.reservations += list.length;
      db.emit(channelFor.venue(venue.id), { type: 'venue', venueId: venue.id });
    });
    await s.venues.forget(venue);
    if (options.ownerId) await s.users.joinRegion(options.ownerId, market.region);
  }
  return count;
}

export const SAMPLE_DAYS = { daysBack: 14, daysAhead: 10 } as const;

/** For the day the first real venues come: guests no longer see the invented ones. Bookings and books stay as they are. */
export async function hideSamples(s: Services): Promise<number> {
  let hidden = 0;
  for (const pool of s.dbs.regions.values()) hidden += (await pool.query(`UPDATE venues SET state = 'declined' WHERE state = 'open' AND doc @> '{"sample": true}'`)).rowCount ?? 0;
  return hidden;
}

/**
 * Keeps the samples alive on a site that stays up: evenings that are over get
 * their ending, new days get their bookings, old ones make room, and offers that
 * have run out start again. Real guests' bookings at a sample venue are left alone.
 */
export async function keepSamplesFresh(s: Services): Promise<void> {
  for (const venue of samplesOf(s)) {
    const market = marketOf(venue.marketId);
    const today = businessDate(s.now(), market.timeZone);
    await transaction(s.dbs.region(market.region), async (db) => {
      const { rows } = await db.query<{ offers: Offer[] }>(`SELECT doc->'offers' AS offers FROM venues WHERE id = $1 FOR UPDATE`, [venue.id]);
      if (!rows[0]) return;
      const over = await db.query<{ id: string; day: string }>(
        `SELECT id, business_date AS day FROM reservations WHERE venue_id = $1 AND sample AND status IN ('confirmed', 'seated') AND upper(during) < $2 ORDER BY business_date`, [venue.id, new Date(s.now())]);
      if (over.rows[0]) {
        const ended = new Set(over.rows.map((r) => r.id));
        const days = 1 + Math.round((Date.parse(today) - Date.parse(over.rows[0].day)) / 86_400_000);
        await finish(db, bookingsOf(venue, market, over.rows[0].day, days, s.now()).filter((r) => ended.has(r.id)));
      }
      await insertAll(db, market, bookingsOf(venue, market, today, SAMPLE_DAYS.daysAhead + 1, s.now()));
      await forgetOld(db, venue.id, addDays(today, -SAMPLE_DAYS.daysBack));
      // What somebody published here themselves stays as it is.
      const fresh = new Map(venue.offers.map((o) => [o.id, o]));
      const before = (o: Offer) => /_o\d$/.test(o.id); // from when no offer could come back every week
      const offers = rows[0].offers.some(before)
        ? [...rows[0].offers.filter((o) => !before(o)), ...venue.offers]
        : rows[0].offers.map((o) => (o.to < today && fresh.has(o.id) ? { ...fresh.get(o.id)!, photo: o.photo ?? null } : o));
      if (JSON.stringify(offers) !== JSON.stringify(rows[0].offers)) await db.query(`UPDATE venues SET doc = jsonb_set(doc, '{offers}', $2) WHERE id = $1`, [venue.id, JSON.stringify(offers)]);
      db.emit(channelFor.venue(venue.id), { type: 'venue', venueId: venue.id });
    });
    await s.venues.forget(venue);
  }
}
