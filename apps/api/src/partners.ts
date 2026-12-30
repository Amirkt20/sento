import {
  checkFloors, openVenue, PHOTO_LIMIT, placesOf, SentoError, tidyContact, tidyJoined, toLocal, windowAt,
  type Closure, type Market, type Floor, type Member, type MenuSection, type NewVenue, type Offer, type Photo, type ReservationStatus, type SpecialDay, type Statement, type Venue, type VenueBalance, type VenueRole, type VenueSettings, type VenueToReview,
} from '@sento/core';
import { newId, regionOf, type Databases, type Db } from './db.ts';
import { accountFor, type PaymentProvider } from './payments.ts';
import type { Photos } from './photos.ts';
import type { Saved } from './saved.ts';
import { channelFor, transaction, type Tx } from './tx.ts';
import type { User, Users } from './users.ts';
import type { Venues } from './venues.ts';

const RANK: Record<VenueRole, number> = { host: 1, manager: 2, owner: 3 };
/** How many places one person can have that nobody has looked at yet. */
const WAITING = 5;

export interface PartnerDeps {
  dbs: Databases;
  venues: Venues;
  photos: Photos;
  users: Users;
  payments: PaymentProvider;
  saved: Saved;
  market: (id: string) => Promise<Market>;
  now: () => number;
}

export class Partners {
  constructor(private readonly d: PartnerDeps) {}

  /** Hosts run the evening, managers also edit the plan and the menu, owners also decide about money and people. */
  async require(userId: string, venueId: string, role: VenueRole): Promise<void> {
    const { rows } = await this.d.dbs.forId(venueId).query<{ role: VenueRole }>('SELECT role FROM venue_members WHERE venue_id = $1 AND user_id = $2', [venueId, userId]);
    if (!rows[0] || RANK[rows[0].role] < RANK[role]) throw new SentoError('forbidden', 'You cannot do this at this venue');
  }

  async create(user: User, input: NewVenue): Promise<Venue> {
    const market = await this.d.market(input.marketId);
    const id = newId(`${market.region}_v`);
    const draft = openVenue(id, input, market);
    const venue: Venue = { ...draft, floors: this.ownIds(id, draft.floors) };
    await transaction(this.d.dbs.forId(id), async (db) => {
      // One after the other, so that sending many at once does not help.
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`new places of ${user.id}`]);
      const { rows } = await db.query<{ n: number }>(
        `SELECT count(*) AS n FROM venue_members m JOIN venues v ON v.id = m.venue_id WHERE m.user_id = $1 AND m.role = 'owner' AND v.state = 'new'`, [user.id]);
      if (rows[0]!.n >= WAITING) throw new SentoError('one_at_a_time', 'We look at the places you have already sent first');
      await this.d.venues.insert(db, venue, user.id, { state: 'new', registration: venue.registration! });
      db.enqueue('new_venue', { venueId: id });
    });
    await this.d.users.joinRegion(user.id, market.region);
    await this.d.venues.forget(venue);
    return venue;
  }

  /** The editor makes up ids for new rooms and tables. Give each a real one, so no two venues can share an id. */
  private ownIds(venueId: string, floors: readonly Floor[], keep: ReadonlySet<string> = new Set()): Floor[] {
    const region = regionOf(venueId);
    const own = (id: string, kind: string) => (keep.has(id) ? id : newId(`${region}_${kind}`));
    return floors.map((f) => {
      const now = new Map(f.tables.map((t) => [t.id, own(t.id, 't')]));
      const joined = f.joined?.map((j) => ({ ...j, id: own(j.id, 't'), tables: j.tables.map((t) => now.get(t)!) }));
      return { ...f, id: own(f.id, 'f'), tables: f.tables.map((t) => ({ ...t, id: now.get(t.id)! })), ...(joined ? { joined } : {}) };
    });
  }

  /** Changes the parts of a venue that live in one document, then tells everyone who has it open. */
  private async edit(venueId: string, change: (venue: Venue, db: Tx) => Promise<Partial<Venue>> | Partial<Venue>): Promise<Venue> {
    const venue = await transaction(this.d.dbs.forId(venueId), async (db) => {
      // Two managers saving at once: the second waits, then builds on the first one's version.
      await db.query('SELECT 1 FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
      const before = await this.d.venues.fresh(db, venueId);
      const after = { ...before, ...await change(before, db) };
      const { floors: _floors, ratingSum: _sum, ratingCount: _count, ...doc } = after;
      await db.query('UPDATE venues SET doc = $2, name = $3, updated_at = now() WHERE id = $1', [venueId, doc, after.name]);
      db.emit(channelFor.venue(venueId), { type: 'venue', venueId });
      return after;
    });
    await this.d.venues.forget(venue);
    return venue;
  }

  saveMenu(venueId: string, menu: MenuSection[]): Promise<Venue> {
    return this.edit(venueId, () => ({ menu }));
  }

  /** Whoever saved this place hears about a new one. */
  saveOffer(venueId: string, sent: Offer): Promise<Venue> {
    return this.edit(venueId, async (venue, db) => {
      const { offers } = venue;
      const [photo] = sent.photo ? await this.d.photos.of(db, venueId, [sent.photo.id]) : [];
      const offer: Offer = { ...sent, photo: photo ?? null };
      if (!offers.some((o) => o.id === offer.id)) await this.d.saved.announce(db, venue, offer.id);
      return { offers: offers.some((o) => o.id === offer.id) ? offers.map((o) => (o.id === offer.id ? offer : o)) : [offer, ...offers].slice(0, 50) };
    });
  }

  addPhoto(venueId: string, bytes: Buffer): Promise<Photo> {
    return this.d.photos.add(venueId, bytes);
  }

  savePhotos(venueId: string, ids: string[]): Promise<Venue> {
    return this.edit(venueId, async (_venue, db) => ({ photos: await this.d.photos.of(db, venueId, ids.slice(0, PHOTO_LIMIT)) }));
  }

  removeOffer(venueId: string, offerId: string): Promise<Venue> {
    return this.edit(venueId, ({ offers }) => ({ offers: offers.filter((o) => o.id !== offerId) }));
  }

  /** New hours and deposits apply to new bookings. Whoever has already booked keeps the terms they agreed to. */
  saveSettings(venueId: string, { contact, ...settings }: VenueSettings): Promise<Venue> {
    return this.edit(venueId, async ({ marketId }) => ({ ...settings, ...(contact ? { contact: tidyContact(contact, (await this.d.market(marketId)).country) } : {}) }));
  }

  /** Bookings that are there already still stand: only the venue can say what should happen to them. */
  async closeDays(venueId: string, days: Closure): Promise<{ venue: Venue; bookings: number; calls: number }> {
    const venue = await this.edit(venueId, async (v) => {
      const today = toLocal(this.d.now(), (await this.d.market(v.marketId)).timeZone).date;
      if (days.to < today) throw new SentoError('invalid', 'These days have passed');
      const others = (v.closed ?? []).filter((c) => c.to >= today && c.from !== days.from);
      if (others.length >= 50) throw new SentoError('no_room', 'Too many closed days');
      return { closed: [...others, days].sort((a, b) => a.from.localeCompare(b.from)) };
    });
    const { rows } = await this.d.dbs.forId(venueId).query<{ bookings: number; calls: number }>(
      `SELECT count(*) FILTER (WHERE source = 'app') AS bookings, count(*) FILTER (WHERE source = 'phone') AS calls
         FROM reservations WHERE venue_id = $1 AND business_date BETWEEN $2 AND $3 AND status = 'confirmed'`, [venueId, days.from, days.to]);
    return { venue, ...rows[0]! };
  }

  openDays(venueId: string, from: string): Promise<Venue> {
    return this.edit(venueId, ({ closed = [] }) => ({ closed: closed.filter((c) => c.from !== from) }));
  }

  /** Whoever has booked at a time that is no longer in the hours still comes. The venue hears how many that are. */
  async setDay(venueId: string, day: SpecialDay): Promise<{ venue: Venue; outside: number }> {
    const { timeZone } = await this.d.market((await this.d.venues.get(venueId)).marketId);
    const today = toLocal(this.d.now(), timeZone).date;
    if (day.date < today) throw new SentoError('invalid', 'This day has passed');
    const venue = await this.edit(venueId, ({ special = [] }) => {
      const others = special.filter((s) => s.date >= today && s.date !== day.date);
      if (others.length >= 50) throw new SentoError('no_room', 'Too many days with other hours');
      return { special: [...others, day].sort((a, b) => a.date.localeCompare(b.date)) };
    });
    const { rows } = await this.d.dbs.forId(venueId).query<{ starts_at: Date }>(
      `SELECT starts_at FROM reservations WHERE venue_id = $1 AND business_date = $2 AND source IN ('app', 'phone') AND status = 'confirmed'`, [venueId, day.date]);
    return { venue, outside: rows.filter((r) => !windowAt(venue, r.starts_at.getTime(), timeZone)).length };
  }

  clearDay(venueId: string, date: string): Promise<Venue> {
    return this.edit(venueId, ({ special = [] }) => ({ special: special.filter((s) => s.date !== date) }));
  }

  saveFloors(venueId: string, sent: Floor[]): Promise<Venue> {
    const floors = sent.map(tidyJoined);
    const issues = checkFloors(floors);
    if (issues.length) throw new SentoError('floor_invalid', 'Fix the plan first', { issues });
    return this.edit(venueId, async (venue, db) => {
      const known = new Set([...venue.floors, ...placesOf(venue.floors)].map((x) => x.id));
      const next = this.ownIds(venueId, floors, known);
      const kept = new Set(placesOf(next).map((t) => t.id));
      const gone = placesOf(venue.floors).filter((t) => !kept.has(t.id)).map((t) => t.id);
      if (gone.length) {
        // Nobody can take one of these tables between the check and the removal.
        await db.query('SELECT 1 FROM tables WHERE id = ANY($1) ORDER BY id FOR UPDATE', [gone]);
        const { rows } = await db.query<{ table_label: string; n: number }>(
          `SELECT table_label, count(*) AS n FROM reservations
            WHERE table_id = ANY($1) AND status IN ('held', 'confirmed', 'seated') AND upper(during) > $2 GROUP BY table_label ORDER BY table_label`,
          [gone, new Date(this.d.now())]);
        if (rows.length) {
          throw new SentoError('table_has_bookings', 'Guests are booked at a table you removed', {
            labels: rows.map((r) => r.table_label), count: rows.reduce((n, r) => n + r.n, 0),
          });
        }
      }
      await this.d.venues.writeFloors(db, venueId, next);
      return { floors: next };
    });
  }

  // ── People and money ───────────────────────────────────────────────────────

  async members(venueId: string): Promise<Member[]> {
    const { rows } = await this.d.dbs.forId(venueId).query<{ user_id: string; role: VenueRole; open: boolean }>(
      `SELECT user_id, role, state = 'open' AS open FROM venue_members m JOIN venues v ON v.id = m.venue_id WHERE venue_id = $1`, [venueId]);
    const people = await this.d.dbs.directory.query<{ id: string; name: string; email: string }>(
      `SELECT id, profile->>'name' AS name, email FROM users WHERE id = ANY($1)`, [rows.map((r) => r.user_id)]);
    // Anybody can send in a place. Until somebody has looked at it, it does not tell them whose address something is.
    return people.rows.map((p) => ({ userId: p.id, name: rows[0]!.open ? p.name : '', email: p.email, role: rows.find((r) => r.user_id === p.id)!.role }))
      .sort((a, b) => RANK[b.role] - RANK[a.role] || a.name.localeCompare(b.name));
  }

  // ── For whoever runs the site ──────────────────────────────────────────────

  async waiting(): Promise<VenueToReview[]> {
    const parts = await this.d.dbs.reachable([...this.d.dbs.regions.keys()], (db) => db.query<Omit<VenueToReview, 'owner' | 'createdAt'> & { owner_id: string; created_at: Date }>(
      `SELECT v.id, v.name, v.kind, v.doc->>'area' AS area, v.doc->>'town' AS town, v.doc->'location' AS location, v.doc->'contact' AS contact, COALESCE(v.registration, '') AS registration, v.created_at,
              (SELECT user_id FROM venue_members m WHERE m.venue_id = v.id AND role = 'owner' ORDER BY user_id LIMIT 1) AS owner_id
         FROM venues v WHERE state = 'new' ORDER BY created_at LIMIT 100`));
    const rows = parts.flatMap((p) => p.rows);
    const people = await this.d.dbs.directory.query<{ id: string; name: string; email: string }>(`SELECT id, profile->>'name' AS name, email FROM users WHERE id = ANY($1)`, [rows.map((r) => r.owner_id)]);
    const by = new Map(people.rows.map((p) => [p.id, p]));
    return rows.map(({ owner_id, created_at, ...v }) => ({ ...v, owner: { name: by.get(owner_id)?.name ?? '', email: by.get(owner_id)?.email ?? '' }, createdAt: created_at.toISOString() }));
  }

  /** Lets a new place in, or not. Either way its people hear about it. */
  async decide(venueId: string, verdict: 'approve' | 'decline', reason: string): Promise<void> {
    const venue = await this.d.venues.get(venueId);
    await transaction(this.d.dbs.forId(venueId), async (db) => {
      const { rowCount } = await db.query(`UPDATE venues SET state = $2, updated_at = now() WHERE id = $1 AND state = 'new'`, [venueId, verdict === 'approve' ? 'open' : 'declined']);
      if (!rowCount) throw new SentoError('not_allowed_now', 'Somebody has already decided about this place');
      const { rows } = await db.query<{ user_id: string }>('SELECT user_id FROM venue_members WHERE venue_id = $1', [venueId]);
      for (const { user_id } of rows) db.emit(channelFor.user(user_id), { type: 'session' });
      db.enqueue('verdict', { venueId, verdict, reason });
    });
    await this.d.venues.forget(venue);
  }

  async staffOf(venueId: string): Promise<string[]> {
    const { rows } = await this.d.dbs.forId(venueId).query<{ user_id: string }>('SELECT user_id FROM venue_members WHERE venue_id = $1', [venueId]);
    return rows.map((r) => r.user_id);
  }

  /** Who to write to about a venue. */
  async ownersOf(venueId: string): Promise<{ email: string; name: string }[]> {
    const { rows } = await this.d.dbs.forId(venueId).query<{ user_id: string }>(`SELECT user_id FROM venue_members WHERE venue_id = $1 AND role = 'owner'`, [venueId]);
    return (await this.d.dbs.directory.query<{ email: string; name: string }>(`SELECT email, profile->>'name' AS name FROM users WHERE id = ANY($1)`, [rows.map((r) => r.user_id)])).rows;
  }

  // ── People ─────────────────────────────────────────────────────────────────

  /** Gives somebody who already has an account access to this venue. */
  async addMember(venueId: string, email: string, role: VenueRole): Promise<void> {
    const { rows } = await this.d.dbs.directory.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
    if (!rows[0]) throw new SentoError('not_found', 'Nobody has an account with that address yet');
    await transaction(this.d.dbs.forId(venueId), async (db) => {
      await db.query(
        'INSERT INTO venue_members (venue_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (venue_id, user_id) DO UPDATE SET role = $3', [venueId, rows[0]!.id, role]);
      await this.keepAnOwner(db, venueId);
      db.emit(channelFor.user(rows[0]!.id), { type: 'session' });
    });
    await this.d.users.joinRegion(rows[0].id, regionOf(venueId));
  }

  async removeMember(venueId: string, userId: string): Promise<void> {
    await transaction(this.d.dbs.forId(venueId), async (db) => {
      await db.query('DELETE FROM venue_members WHERE venue_id = $1 AND user_id = $2', [venueId, userId]);
      await this.keepAnOwner(db, venueId);
      db.emit(channelFor.user(userId), { type: 'session' });
    });
  }

  private async keepAnOwner(db: Db, venueId: string): Promise<void> {
    await db.query('SELECT 1 FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
    const { rowCount } = await db.query(`SELECT 1 FROM venue_members WHERE venue_id = $1 AND role = 'owner'`, [venueId]);
    if (rowCount === 0) throw new SentoError('not_allowed_now', 'A venue needs at least one owner');
  }

  async payoutLink(venueId: string, owner: { email: string }, web: string): Promise<{ url: string }> {
    const db = this.d.dbs.forId(venueId);
    const venue = await this.d.venues.get(venueId);
    const market = await this.d.market(venue.marketId);
    const { rows } = await db.query<{ payout_account: string | null }>('SELECT payout_account FROM venues WHERE id = $1', [venueId]);
    const link = await this.d.payments.payoutLink(accountFor(this.d.payments, rows[0]!.payout_account), {
      id: venueId, name: venue.name, country: market.country, email: owner.email, page: `${web}/venue/${venueId}`,
    }, `${web}/venue-app/${venueId}`);
    await db.query('UPDATE venues SET payout_account = $2 WHERE id = $1', [venueId, `${this.d.payments.name}:${link.account}`]);
    return { url: link.url };
  }

  /** What the ledger says a venue has earned, how much of it is still on its way, and whether it can arrive. */
  async balance(venueId: string): Promise<VenueBalance> {
    const market = await this.d.market((await this.d.venues.get(venueId)).marketId);
    const { rows } = await this.d.dbs.forId(venueId).query<{ earned: number; paid_out: number; payout_account: string | null }>(
      `SELECT COALESCE(-sum(amount) FILTER (WHERE amount < 0), 0)::bigint AS earned, COALESCE(sum(amount) FILTER (WHERE amount > 0), 0)::bigint AS paid_out,
              (SELECT payout_account FROM venues WHERE id = $2) AS payout_account
         FROM ledger WHERE account = $1`, [`venue:${venueId}`, venueId]);
    const { earned, paid_out: paidOut, payout_account } = rows[0]!;
    const account = accountFor(this.d.payments, payout_account);
    const bank = account ? await this.d.payments.canReceive(account).then((yes) => (yes ? 'ready' : 'unfinished'), () => null) : 'missing';
    return { currency: market.currency, earned, paidOut, bank };
  }

  /** For the bookkeeper: every deposit that became the venue's, by the month of the evening that it was about. */
  async statement(venueId: string, month: string): Promise<Statement> {
    const { currency } = await this.d.market((await this.d.venues.get(venueId)).marketId);
    const { rows } = await this.d.dbs.forId(venueId).query<{ starts_at: Date; code: string; table_label: string; party: number; status: ReservationStatus; bill_total: number | null; earned: number; fee: number; paid_out_at: Date | null }>(
      `SELECT r.starts_at, r.code, r.table_label, r.party, r.status, r.bill_total,
              COALESCE(-sum(l.amount) FILTER (WHERE l.account = $2 AND l.amount < 0), 0)::bigint AS earned, COALESCE(-sum(l.amount) FILTER (WHERE l.account = 'fees'), 0)::bigint AS fee,
              max(l.created_at) FILTER (WHERE l.account = $2 AND l.amount > 0) AS paid_out_at
         FROM reservations r JOIN ledger l ON l.reservation_id = r.id
        WHERE r.venue_id = $1 AND r.business_date >= $3::date AND r.business_date < $3::date + interval '1 month'
        GROUP BY r.id HAVING count(*) FILTER (WHERE l.account = $2) > 0 ORDER BY r.starts_at, r.id`, [venueId, `venue:${venueId}`, `${month}-01`]);
    return {
      month, currency,
      lines: rows.map((r) => ({
        startsAt: r.starts_at.toISOString(), code: r.code, table: r.table_label, party: r.party, why: r.status === 'completed' ? 'bill' : r.status === 'no_show' ? 'missed' : 'late',
        bill: r.bill_total, deposit: r.earned + r.fee, fee: r.fee, paidOutAt: r.paid_out_at?.toISOString() ?? null,
      })),
    };
  }
}
