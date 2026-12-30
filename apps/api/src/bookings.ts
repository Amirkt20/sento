import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import {
  addDays, answer, BOOK_DAYS, bookingCode, BRAND, businessDate, canAnswer, canArrive, canCallOff, canMarkNoShow, canMove, canMoveTo, canRewrite, canSayLate, canSayWhen, checkEntryAge, checkPace, checkPromises, claimOf, closedOn, entryAge, hearsOfMove, HOST, LATE_STEP_MINUTES, MINUTE, overlaps, planByHand, planCancel, planChange, planHold,
  partsOf, placeInfo, placesOf, planStay, seatingFor, SentoError, settleBill, stay, tableOf, tablesFor, termsAfterMove, toLocal, windowsOn, withoutDiets,
  type Answer, type ChangeInput, type Closure, type DepositPolicy, type DepositStatus, type Diet, type FloorTable, type GuestReservation, type HandBooking, type HoldInput, type HoldPlan, type Invitation, type Market, type Minor, type Notice, type Occasion, type PayInput, type Reservation,
  type ReservationSource, type ReservationStatus, type ServiceKey, type TableGuest, type Venue, type VenueDay, type VenueInsights, type WaitInput,
} from '@sento/core';
import { siteOf, type Config } from './config.ts';
import { isConflict, newId, regionOf, type Databases } from './db.ts';
import type { Metrics } from './metrics.ts';
import { platformFee, type PaymentProvider } from './payments.ts';
import type { News } from './push.ts';
import { channelFor, transaction, type Tx } from './tx.ts';
import type { User } from './users.ts';
import type { Venues } from './venues.ts';

interface Row {
  id: string; code: string; venue_id: string; table_id: string; table_label: string; parts: string[] | null; guest_id: string | null; guest_name: string;
  party: number; service: ServiceKey; starts_at: Date; ends_at: Date; source: ReservationSource; status: ReservationStatus;
  hold_expires_at: Date | null; arrived_at: Date | null; eta_at: Date | null; late_minutes: number; deposit_amount: number; deposit_status: DepositStatus; terms: DepositPolicy | null;
  bill_total: number | null; currency: string; occasion: Occasion | null; note: string; guest_phone: string | null; diets: Diet[]; guests: TableGuest[]; invite: string | null; reviewed: boolean; created_at: Date;
}

const COLUMNS = `id, code, venue_id, table_id, table_label, parts, guest_id, guest_name, party, service, starts_at, upper(during) AS ends_at, source, status,
  hold_expires_at, arrived_at, eta_at, late_minutes, deposit_amount, deposit_status, terms, bill_total, currency, occasion, note, guest_phone, diets, guests, invite, reviewed, created_at`;

const iso = (d: Date | null) => d?.toISOString() ?? null;
/** How many evenings somebody can wait for at once. Every table that comes free is held for the first in line. */
const WAITING = 10;
/** Another table has other chairs, so friends choose again. */
const otherChairs = (guests: readonly TableGuest[]): TableGuest[] => guests.map((g) => ({ ...g, seat: g.id === HOST ? 0 : null }));

/** Where and when, as the table of bookings has it. */
const whereOf = (table: FloorTable) => ({ table_id: table.id, table_label: table.label, parts: table.parts ?? null });
const whenOf = ({ service, startsAt, claim }: Pick<HoldPlan, 'service' | 'startsAt' | 'claim'>, { timeZone }: Pick<Market, 'timeZone'>) => ({
  service, business_date: businessDate(startsAt, timeZone), starts_at: new Date(startsAt), during: `[${new Date(claim.from).toISOString()},${new Date(claim.to).toISOString()})`,
});

/** A booking as we keep it. The link for friends is for the guest alone. */
type Stored = Reservation & Pick<GuestReservation, 'invite'>;
/** Nor does a venue get the number of somebody's account: two of them together could follow a guest with that. */
const forStaff = ({ invite: _, ...r }: Stored): Reservation => ({ ...r, guestId: null });

function toReservation(r: Row): Stored {
  return {
    id: r.id, code: r.code, venueId: r.venue_id, tableId: r.table_id, tableLabel: r.table_label, ...(r.parts ? { parts: r.parts } : {}), guestId: r.guest_id, guestName: r.guest_name,
    party: r.party, service: r.service, startsAt: r.starts_at.toISOString(), endsAt: r.ends_at.toISOString(), source: r.source, status: r.status,
    holdExpiresAt: iso(r.hold_expires_at), arrivedAt: iso(r.arrived_at), ...(r.eta_at ? { eta: r.eta_at.toISOString() } : {}), lateMinutes: r.late_minutes, depositAmount: r.deposit_amount,
    depositStatus: r.deposit_status, terms: r.terms, billTotal: r.bill_total, currency: r.currency, occasion: r.occasion, note: r.note, phone: r.guest_phone, diets: r.diets, guests: r.guests,
    invite: r.invite, reviewed: r.reviewed, createdAt: r.created_at.toISOString(),
  };
}

export interface BookingDeps {
  dbs: Databases;
  venues: Venues;
  payments: PaymentProvider;
  config: Pick<Config, 'PLATFORM_FEE_BPS' | 'WEB_ORIGIN'>;
  market: (id: string) => Promise<Market>;
  joinRegion: (userId: string, region: string) => Promise<void>;
  metrics: Metrics;
  now: () => number;
}

interface NewRow {
  venue: Venue; market: Market; tableId: string; guest: { id: string | null; name: string } | null; party: number; service: ServiceKey;
  startsAt: number; claim: { from: number; to: number }; source: ReservationSource; status: ReservationStatus; holdMinutes?: number; deposit: Minor;
}

export class Bookings {
  constructor(private readonly d: BookingDeps) {}

  // ── Rows ───────────────────────────────────────────────────────────────────

  /**
   * Lets go of holds that are in the way: other people's on this table that
   * have run out but that the worker has not tidied up yet, and, when a guest
   * takes a new table, the one they had on hold before.
   */
  private async clearWay(tx: Tx, tables: readonly string[], claim: { from: number; to: number }, guestId: string | null): Promise<Stored[]> {
    const { rows } = await tx.query<Row>(
      `UPDATE reservations SET status = CASE WHEN guest_id = $5 THEN 'cancelled' ELSE 'expired' END, deposit_status = 'none', updated_at = $1
        WHERE status = 'held' AND id = ANY(ARRAY(
          SELECT id FROM reservations WHERE status = 'held' AND guest_id = $5
           UNION ALL SELECT h.id FROM claims c JOIN reservations h ON h.id = c.reservation_id
            WHERE c.table_id = ANY($2) AND c.during && tstzrange($3, $4) AND h.status = 'held' AND h.hold_expires_at <= $1)) RETURNING ${COLUMNS}`,
      [new Date(this.d.now()), tables, new Date(claim.from), new Date(claim.to), guestId]);
    const gone = rows.map(toReservation);
    for (const r of gone) this.changed(tx, r);
    return gone.filter((r) => r.status === 'cancelled');
  }

  private async insert(tx: Tx, n: NewRow): Promise<Stored> {
    const now = this.d.now();
    // Reads the table's row as it takes it, which also waits for an owner who is removing this table right now.
    const { rows } = await tx.query<Row>(
      `INSERT INTO reservations (id, code, venue_id, table_id, table_label, guest_id, guest_name, party, service, business_date, starts_at, during,
                                 source, status, hold_expires_at, deposit_amount, deposit_status, currency, created_at, updated_at, terms, parts)
       SELECT $1, $2, t.venue_id, t.id, t.label, $4, $5, $6, $7, $8, $9, tstzrange($10, $11), $12, $13, $14, $15, $16, $17, $18, $18, $19, t.parts
         FROM tables t WHERE t.id = $3 AND t.removed_at IS NULL FOR SHARE
       RETURNING ${COLUMNS}`,
      [
        newId(`${regionOf(n.venue.id)}_r`), bookingCode(), n.tableId, n.guest?.id ?? null, n.guest?.name ?? '', n.party, n.service,
        businessDate(n.startsAt, n.market.timeZone), new Date(n.startsAt), new Date(n.claim.from), new Date(n.claim.to), n.source, n.status,
        n.holdMinutes ? new Date(now + n.holdMinutes * MINUTE) : null, n.deposit, n.deposit > 0 ? 'due' : 'none', n.market.currency, new Date(now),
        n.source === 'app' ? JSON.stringify(n.venue.deposit) : null,
      ],
    );
    if (!rows[0]) throw new SentoError('not_found', 'No such table');
    const r = toReservation(rows[0]);
    this.changed(tx, r);
    return r;
  }

  /**
   * Everyone who is about to change bookings at a table goes through here
   * first, and only then locks rows. Always in that order, so two people after
   * the same table wait for each other briefly instead of deadlocking. Tables
   * that go together count one by one. With a booking: also for what it has now.
   */
  private async queueFor(tx: Tx, tableIds: readonly string[], bookingId: string | null = null): Promise<void> {
    await tx.query(
      `SELECT pg_advisory_xact_lock(hashtextextended(t, 0)) FROM (
         SELECT unnest(COALESCE(parts, ARRAY[id])) AS t FROM tables WHERE id = ANY($1)
          UNION SELECT unnest(COALESCE(parts, ARRAY[table_id])) FROM reservations WHERE id = $2 ORDER BY 1) all_of_them`, [tableIds, bookingId]);
  }

  /**
   * Not more guests at once than the kitchen can take. Whoever comes second waits here, and then counts the first. Goes
   * after `queueFor`, and once in a transaction at most, so nobody gets stuck. A table from the waiting list does without:
   * one party too many in a blue moon is no disaster for a kitchen.
   */
  private async queueForKitchen(tx: Tx, venue: Venue, at: number): Promise<void> {
    if (venue.pace) await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [`${venue.id} ${at}`]);
  }

  private async mustBeCooked(tx: Tx, venue: Venue, { timeZone }: Market, at: number, party: number, but = ''): Promise<void> {
    if (!venue.pace) return;
    const { rows } = await tx.query<{ at: Date; guests: number }>(
      `SELECT starts_at AS at, party AS guests FROM reservations
        WHERE venue_id = $1 AND business_date = $2 AND id <> $3 AND source <> 'block' AND (status IN ('confirmed', 'seated') OR (status = 'held' AND hold_expires_at > $4))`,
      [venue.id, businessDate(at, timeZone), but, new Date(this.d.now())]);
    checkPace(venue, rows.map((r) => ({ at: r.at.getTime(), guests: r.guests })), at, party);
  }

  /** Also waits for an owner who is removing this table right now. */
  private async mustBeThere(tx: Tx, tableId: string): Promise<void> {
    const { rowCount } = await tx.query('SELECT 1 FROM tables WHERE id = $1 AND removed_at IS NULL FOR SHARE', [tableId]);
    if (!rowCount) throw new SentoError('not_found', 'No such table');
  }

  /** One table, one party: also when the first one stays longer than planned. After `queueFor`, so that two hosts cannot both look first. */
  private async mustHaveLeft(tx: Tx, venueId: string, date: string, tables: readonly string[], but: string | null = null): Promise<void> {
    const { rows } = await tx.query<{ label: string }>(
      `SELECT table_label AS label FROM reservations WHERE venue_id = $1 AND business_date = $2 AND status = 'seated' AND id IS DISTINCT FROM $3 AND COALESCE(parts, ARRAY[table_id]) && $4 LIMIT 1`, [venueId, date, but, tables]);
    if (rows[0]) throw new SentoError('still_taken', 'Somebody still sits at this table', { labels: [rows[0].label] });
  }

  private async lock(tx: Tx, id: string): Promise<Stored> {
    await this.queueFor(tx, [], id);
    const { rows } = await tx.query<Row>(`SELECT ${COLUMNS} FROM reservations WHERE id = $1 FOR UPDATE`, [id]);
    if (!rows[0]) throw new SentoError('not_found', 'No such booking');
    return toReservation(rows[0]);
  }

  private async update(tx: Tx, id: string, set: Record<string, unknown>): Promise<Stored> {
    const names = Object.keys(set);
    const { rows } = await tx.query<Row>(
      `UPDATE reservations SET ${names.map((n, i) => `${n} = $${i + 3}`).join(', ')}, updated_at = $2 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, new Date(this.d.now()), ...Object.values(set)],
    );
    return toReservation(rows[0]!);
  }

  /** A guest who has deleted their account no longer has an id here, and hears nothing. */
  private async tell(tx: Tx, r: Reservation, kind: Notice['kind']): Promise<void> {
    if (!r.guestId) return;
    const { name } = await this.d.venues.get(r.venueId);
    tx.notify(r.guestId, kind, { venueId: r.venueId, venueName: name, reservationId: r.id }, this.d.now());
  }

  /** The people of the venue, on whatever they carry with them. */
  private news(tx: Tx, r: Reservation, what: News): void {
    tx.enqueue('news', { reservationId: r.id, what });
  }

  private changed(tx: Tx, r: Pick<Reservation, 'venueId' | 'guestId'>): void {
    tx.emit(channelFor.venue(r.venueId), { type: 'floor', venueId: r.venueId });
    if (r.guestId) tx.emit(channelFor.user(r.guestId), { type: 'bookings' });
  }

  private async forGuest(r: Stored): Promise<GuestReservation> {
    const v = await this.d.venues.get(r.venueId);
    return { ...r, guests: withoutDiets(r.guests), venue: { ...placeInfo(v), deposit: r.terms ?? v.deposit, averagePerGuest: v.averagePerGuest } };
  }

  /** Locks the guest's booking, lets `work` change it, and tells everyone who is watching. */
  private async asGuest(user: User, id: string, work: (tx: Tx, r: Stored, venue: Venue) => Promise<Stored>): Promise<GuestReservation> {
    const done = await transaction(this.d.dbs.forId(id), async (tx) => {
      const r = await this.lock(tx, id);
      // The same answer as for an id that does not exist, so ids cannot be probed.
      if (r.guestId !== user.id) throw new SentoError('not_found', 'No such booking');
      const after = await work(tx, r, await this.d.venues.get(r.venueId));
      this.changed(tx, after);
      return after;
    });
    return this.forGuest(done);
  }

  private async asStaff(venueId: string, id: string, work: (tx: Tx, r: Stored, venue: Venue) => Promise<Stored>): Promise<Reservation> {
    const venue = await this.d.venues.get(venueId);
    return forStaff(await transaction(this.d.dbs.forId(venueId), async (tx) => {
      const r = await this.lock(tx, id);
      if (r.venueId !== venueId) throw new SentoError('not_found', 'No such booking');
      const after = await work(tx, r, venue);
      this.changed(tx, after);
      return after;
    }));
  }

  // ── Money ──────────────────────────────────────────────────────────────────

  private async refund(tx: Tx, r: Reservation, amount: Minor, memo: string): Promise<void> {
    const { rows } = await tx.query<{ id: string; provider: string; provider_ref: string; refunded: number }>(
      // Newest first: when somebody managed to pay twice, the second payment is the one that goes back.
      'SELECT id, provider, provider_ref, refunded FROM payments WHERE reservation_id = $1 AND amount - refunded >= $2 ORDER BY created_at DESC LIMIT 1 FOR UPDATE', [r.id, amount]);
    const p = rows[0];
    if (!p) throw new Error(`Nothing to refund for ${r.id}`);
    await tx.query('UPDATE payments SET refunded = refunded + $2 WHERE id = $1', [p.id, amount]);
    tx.post(r, memo, [['deposits', amount], ['processor', -amount]]);
    // The key names this exact refund, so however often the job runs, the money moves once.
    tx.enqueue('refund', { provider: p.provider, ref: p.provider_ref, amount, reservationId: r.id, key: `refund:${p.id}:${p.refunded}` });
  }

  private payVenue(tx: Tx, r: Reservation, amount: Minor, memo: string): void {
    if (amount === 0) return;
    const fee = platformFee(amount, this.d.config.PLATFORM_FEE_BPS);
    tx.post(r, memo, [['deposits', amount], [`venue:${r.venueId}`, -(amount - fee)], ['fees', -fee]]);
    tx.enqueue('transfer', { venueId: r.venueId, amount: amount - fee, currency: r.currency, reservationId: r.id, key: `transfer:${r.id}` });
  }

  // ── Guests ─────────────────────────────────────────────────────────────────

  async hold(user: User, input: HoldInput): Promise<GuestReservation> {
    const venue = await this.d.venues.forGuest(input.venueId, user.id);
    const market = await this.d.market(venue.marketId);
    const plan = planHold({ venue, market, input, birthDate: user.birthDate, now: this.d.now() });
    try {
      const r = await transaction(this.d.dbs.forId(venue.id), async (tx) => {
        await this.queueFor(tx, [plan.table.id]);
        await this.queueForKitchen(tx, venue, plan.startsAt);
        // One table on hold at a time, or a single phone could freeze a whole room.
        const before = await this.clearWay(tx, partsOf(plan.table), plan.claim, user.id);
        await this.mustBeCooked(tx, venue, market, plan.startsAt, input.party);
        if (plan.deposit === 0) await this.keepsPromises(tx, user.id, plan.claim);
        const held = await this.insert(tx, {
          venue, market, tableId: plan.table.id, guest: user, party: input.party, service: plan.service,
          startsAt: plan.startsAt, claim: plan.claim, source: 'app', status: 'held', holdMinutes: BRAND.holdMinutes, deposit: plan.deposit,
        });
        for (const old of before) await this.offerFreed(tx, old);
        return held;
      });
      await this.d.joinRegion(user.id, regionOf(venue.id));
      this.d.metrics.holds.inc({ result: 'held' });
      return await this.forGuest(r);
    } catch (error) {
      if (isConflict(error, 'one_party_per_table')) {
        this.d.metrics.holds.inc({ result: 'taken' });
        throw new SentoError('table_taken', 'Somebody just took this table');
      }
      // The same person asked for two tables in the same instant. The first one stands.
      if (isConflict(error, 'one_hold_per_guest')) throw new SentoError('not_allowed_now', 'You already have a table on hold');
      throw error;
    }
  }

  /** Charges the deposit. When the bank needs the guest's approval first, the answer carries a secret for the payment form. */
  async pay(user: User, id: string, input: PayInput, { mustConfirm = false } = {}): Promise<{ reservation: GuestReservation; clientSecret?: string }> {
    const db = this.d.dbs.forId(id);
    const { rows } = await db.query<Row>(
      // With iDEAL the guest goes to their bank and back, which takes a few minutes. The table waits, but not for ever, however often somebody presses Pay.
      `UPDATE reservations SET occasion = $4, note = $5, diets = $6, updated_at = $3,
              hold_expires_at = GREATEST(hold_expires_at, LEAST($3::timestamptz + interval '6 minutes', created_at + interval '20 minutes'))
        WHERE id = $1 AND guest_id = $2 AND status = 'held' AND hold_expires_at > $3 RETURNING ${COLUMNS}`,
      [id, user.id, new Date(this.d.now()), input.occasion ?? null, (input.note ?? '').slice(0, 300), input.shareDiets ? user.profile.diets : []]);
    const r = rows[0] ? toReservation(rows[0]) : await this.whyNotHeld(db, user, id);
    if (r.status === 'confirmed') return { reservation: await this.forGuest(r) };
    if (r.depositAmount === 0) {
      if (mustConfirm) throw new SentoError('confirm_email', 'First show that this is your email address');
      return { reservation: await this.forGuest(await this.confirmFree(id)) };
    }
    const charge = await this.d.payments.charge({
      reservationId: id, amount: r.depositAmount, currency: r.currency, returnUrl: `${siteOf(this.d.config)}/booking/${id}`, ...(input.paymentMethod ? { method: input.paymentMethod } : {}),
    });
    if (charge.status === 'needs_guest') {
      await transaction(db, async (tx) => tx.enqueue('chase', { provider: this.d.payments.name, ref: charge.ref, reservationId: id }, new Date(this.d.now() + 20_000)));
      return { reservation: await this.forGuest(r), clientSecret: charge.clientSecret };
    }
    return { reservation: await this.forGuest(await this.paid(id, charge.ref, r.depositAmount)) };
  }

  /** Paying failed to find a running hold. A second tap on Pay is fine; everything else is a refusal. */
  private async whyNotHeld(db: pg.Pool, user: User, id: string): Promise<Stored> {
    const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM reservations WHERE id = $1 AND guest_id = $2`, [id, user.id]);
    if (!rows[0]) throw new SentoError('not_found', 'No such booking');
    const r = toReservation(rows[0]);
    if (r.status === 'confirmed') return r;
    throw new SentoError(r.status === 'held' || r.status === 'expired' ? 'hold_expired' : 'not_allowed_now');
  }

  private async confirmFree(id: string): Promise<Stored> {
    return transaction(this.d.dbs.forId(id), async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'held') throw new SentoError('not_allowed_now');
      // Again: they may have confirmed another one while this one was being held.
      await this.keepsPromises(tx, r.guestId!, { from: Date.parse(r.startsAt), to: Date.parse(r.endsAt) }, id);
      return this.confirm(tx, r, 'none');
    });
  }

  private async keepsPromises(tx: Tx, guestId: string, wanted: { from: number; to: number }, but = ''): Promise<void> {
    const now = this.d.now();
    const { rows } = await tx.query<Row>(`SELECT ${COLUMNS} FROM reservations WHERE guest_id = $1 AND id <> $2 AND status IN ('confirmed', 'seated') AND upper(during) > $3 LIMIT 100`, [guestId, but, new Date(now)]);
    checkPromises(rows.map(toReservation), wanted, now);
  }

  private async confirm(tx: Tx, r: Reservation, deposit: DepositStatus): Promise<Stored> {
    const done = await this.update(tx, r.id, { status: 'confirmed', hold_expires_at: null, deposit_status: deposit });
    await this.refundRebooked(tx, done);
    await this.tell(tx, r, 'confirmed');
    this.remindLater(tx, r);
    this.changed(tx, done);
    tx.emit(channelFor.staff(r.venueId), { type: 'booked', venueId: r.venueId, guestName: r.guestName, party: r.party, startsAt: r.startsAt, tableLabel: r.tableLabel });
    this.news(tx, r, 'booked');
    this.d.metrics.confirmed.inc();
    return done;
  }

  /**
   * The money arrived. Called straight after a charge and again by the webhook,
   * in either order, any number of times: the payment row makes it happen once.
   */
  async paid(id: string, ref: string, amount: Minor): Promise<Stored> {
    return transaction(this.d.dbs.forId(id), async (tx) => {
      const r = await this.lock(tx, id);
      const { rowCount } = await tx.query(
        'INSERT INTO payments (id, reservation_id, provider, provider_ref, amount, currency) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (provider, provider_ref) DO NOTHING',
        [newId(`${regionOf(id)}_p`), id, this.d.payments.name, ref, amount, r.currency]);
      if (rowCount === 0) return r;
      tx.post(r, 'deposit paid', [['processor', amount], ['deposits', -amount]]);
      if (r.status === 'held') return this.confirm(tx, r, 'paid');
      if (r.status === 'expired') {
        // Paid a moment too late. If nobody has taken the table since, it is still theirs.
        const theirs = await tx.attempt(() => this.confirm(tx, r, 'paid'), (e) => isConflict(e, 'one_party_per_table'));
        if (theirs) return theirs;
      }
      await this.refund(tx, r, amount, 'paid too late');
      await this.tell(tx, r, 'deposit_returned');
      this.changed(tx, r);
      return r.depositStatus === 'paid' ? r : this.update(tx, id, { deposit_status: 'refunded' });
    });
  }

  /**
   * How a payment ended that the guest took to the bank. The webhook usually says so first. This is for when that got
   * lost, because nobody may pay and then have no table. And it closes the payment once the table is gone, so that
   * nobody pays for nothing. False while the guest may still be busy.
   */
  async chase(id: string, ref: string): Promise<boolean> {
    const seen = await this.d.payments.look(ref);
    if (seen.status === 'paid') await this.paid(id, ref, seen.amount);
    if (seen.status !== 'open') return true;
    const { rowCount: waiting } = await this.d.dbs.forId(id).query(`SELECT 1 FROM reservations WHERE id = $1 AND status = 'held'`, [id]);
    if (waiting) return false;
    await this.d.payments.cancel(ref);
    return true;
  }

  /** The guest's bank did not take the money back. A person has to look at that. */
  async refundFailed(id: string, ref: string, amount: Minor): Promise<void> {
    await transaction(this.d.dbs.forId(id), async (tx) => tx.enqueue('refund_failed', { reservationId: id, ref, amount }));
  }

  /** Someone took a table that another guest had passed on after the deadline: that guest gets the deposit back. When they had more than one, each of them has to be taken. */
  private async refundRebooked(tx: Tx, taken: Pick<Reservation, 'venueId' | 'startsAt' | 'endsAt'>): Promise<void> {
    const { rows } = await tx.query<Row>(
      `UPDATE reservations gone SET deposit_status = 'refunded', updated_at = $4
        WHERE venue_id = $1 AND status = 'passed_on' AND deposit_status = 'paid' AND during && tstzrange($2, $3)
          AND NOT EXISTS (SELECT 1 FROM unnest(COALESCE(gone.parts, ARRAY[gone.table_id])) t WHERE NOT EXISTS (
            SELECT 1 FROM claims c JOIN reservations r ON r.id = c.reservation_id
             WHERE c.table_id = t AND c.during && gone.during AND r.status <> 'held' AND r.source <> 'block')) RETURNING ${COLUMNS}`,
      [taken.venueId, taken.startsAt, taken.endsAt, new Date(this.d.now())]);
    for (const row of rows) {
      const r = toReservation(row);
      await this.refund(tx, r, r.depositAmount, 'table taken by another guest');
      await this.tell(tx, r, 'deposit_returned');
      this.changed(tx, r);
    }
  }

  async cancel(user: User, id: string): Promise<GuestReservation> {
    return this.asGuest(user, id, async (tx, r, venue) => {
      const plan = planCancel(venue, r, this.d.now());
      const done = await this.update(tx, id, { status: plan.status, deposit_status: plan.deposit, hold_expires_at: null });
      if (plan.deposit === 'refunded') await this.refund(tx, r, r.depositAmount, 'cancelled in time');
      if (plan.deposit === 'kept') this.payVenue(tx, r, r.depositAmount, 'cancelled late');
      await this.offerFreed(tx, done);
      if (r.status === 'confirmed') this.news(tx, r, 'cancelled');
      return done;
    });
  }

  /** The same booking at another table, another time or with other company. The code and the deposit come along. */
  async change(user: User, id: string, input: ChangeInput): Promise<GuestReservation> {
    try {
      return await this.forGuest(await transaction(this.d.dbs.forId(id), async (tx) => {
        // For both tables at once, so that two guests who swap wait for each other and do not get stuck.
        await this.queueFor(tx, [input.tableId], id);
        const r = await this.lock(tx, id);
        if (r.guestId !== user.id) throw new SentoError('not_found', 'No such booking');
        // Asked twice, or nothing changed after all.
        if (r.tableId === input.tableId && r.party === input.party && Date.parse(r.startsAt) === Date.parse(input.startsAt)) return r;
        const venue = await this.d.venues.get(r.venueId);
        const market = await this.d.market(venue.marketId);
        const plan = planChange({ venue, market, r, input, birthDate: user.birthDate, now: this.d.now() });
        await this.queueForKitchen(tx, venue, plan.startsAt);
        if (plan.deposit === 0) await this.keepsPromises(tx, user.id, plan.claim, id);
        await this.clearWay(tx, partsOf(plan.table), plan.claim, null);
        // Another table at the same time is no more work for the kitchen.
        if (plan.startsAt !== Date.parse(r.startsAt) || input.party > r.party) await this.mustBeCooked(tx, venue, market, plan.startsAt, input.party, id);
        // Perhaps they had this very table on hold, for a second booking that they did not need after all.
        await tx.query(`UPDATE reservations SET status = 'cancelled', deposit_status = 'none', updated_at = $5 WHERE status = 'held' AND guest_id = $1 AND COALESCE(parts, ARRAY[table_id]) && $2 AND during && tstzrange($3, $4)`,
          [user.id, partsOf(plan.table), new Date(plan.claim.from), new Date(plan.claim.to), new Date(this.d.now())]);
        await this.mustBeThere(tx, plan.table.id);
        const when = whenOf(plan, market);
        const { rowCount: same } = await tx.query('SELECT 1 FROM reservations WHERE venue_id = $1 AND business_date = $2 AND code = $3 AND id <> $4', [venue.id, when.business_date, r.code, id]);
        const done = await this.update(tx, id, {
          ...whereOf(plan.table), ...when, party: input.party, late_minutes: 0, eta_at: null, deposit_amount: plan.deposit, terms: JSON.stringify(plan.terms),
          // Somebody else has this code on the new day. As good as never, but then two guests would show the same one at the door.
          ...(same ? { code: bookingCode() } : {}),
          ...(plan.table.id === r.tableId ? {} : { guests: JSON.stringify(otherChairs(r.guests)) }),
        });
        if (plan.back > 0) await this.refund(tx, r, plan.back, 'the new table asks for less');
        await this.refundRebooked(tx, done);
        await this.offerFreed(tx, r);
        this.remindLater(tx, done);
        this.changed(tx, done);
        await this.tell(tx, done, 'changed');
        tx.emit(channelFor.staff(r.venueId), { type: 'moved', venueId: r.venueId, guestName: r.guestName, party: done.party, startsAt: done.startsAt, tableLabel: done.tableLabel });
        this.news(tx, done, 'changed');
        return done;
      }));
    } catch (error) {
      if (isConflict(error, 'one_party_per_table')) throw new SentoError('table_taken', 'Somebody just took this table');
      throw error;
    }
  }

  runningLate(user: User, id: string): Promise<GuestReservation> {
    return this.asGuest(user, id, async (tx, r, venue) => {
      if (!canSayLate(venue, r, this.d.now())) throw new SentoError('not_allowed_now');
      this.news(tx, r, 'late');
      return this.update(tx, id, { late_minutes: LATE_STEP_MINUTES });
    });
  }

  /** Only the time comes here. Where they are stays on their phone. */
  onTheWay(user: User, id: string, minutes: number): Promise<GuestReservation> {
    return this.asGuest(user, id, async (tx, r, venue) => {
      if (!canSayWhen(venue, r, this.d.now())) throw new SentoError('not_allowed_now');
      return this.update(tx, id, { eta_at: new Date(this.d.now() + minutes * MINUTE) });
    });
  }

  arrived(user: User, id: string): Promise<GuestReservation> {
    return this.asGuest(user, id, async (tx, r, venue) => {
      if (!canArrive(venue, r, this.d.now())) throw new SentoError('not_allowed_now');
      this.news(tx, r, 'arrived');
      return this.update(tx, id, { arrived_at: new Date(this.d.now()) });
    });
  }

  async review(user: User, id: string, stars: number): Promise<GuestReservation> {
    const done = await this.asGuest(user, id, async (tx, r) => {
      if (r.status !== 'completed' || r.reviewed) throw new SentoError('not_allowed_now');
      await tx.query('INSERT INTO reviews (reservation_id, venue_id, stars) VALUES ($1, $2, $3)', [id, r.venueId, stars]);
      await tx.query('UPDATE venues SET rating_sum = rating_sum + $2, rating_count = rating_count + 1 WHERE id = $1', [r.venueId, stars]);
      return this.update(tx, id, { reviewed: true });
    });
    await this.d.venues.rated(done.venueId);
    return done;
  }

  async list(user: User): Promise<GuestReservation[]> {
    const { rows: regions } = await this.d.dbs.directory.query<{ region: string }>('SELECT region FROM user_regions WHERE user_id = $1', [user.id]);
    const parts = await Promise.all(regions.map(({ region }) => this.d.dbs.region(region).query<Row>(
      `SELECT ${COLUMNS} FROM reservations
        WHERE guest_id = $1 AND status <> 'expired' AND NOT (status = 'cancelled' AND deposit_status = 'none' AND deposit_amount > 0)
        ORDER BY starts_at DESC LIMIT 100`, [user.id])));
    const all = parts.flatMap((p) => p.rows.map(toReservation)).sort((a, b) => b.startsAt.localeCompare(a.startsAt));
    return Promise.all(all.map((r) => this.forGuest(r)));
  }

  async wait(user: User, input: WaitInput): Promise<void> {
    const venue = await this.d.venues.forGuest(input.venueId, user.id);
    const market = await this.d.market(venue.marketId);
    const window = windowsOn(venue, input.date, market.timeZone).find((w) => w.key === input.service);
    if (!window || window.lastSeating < this.d.now() || window.opens > this.d.now() + (BOOK_DAYS + 1) * 1440 * MINUTE) throw new SentoError('not_allowed_now');
    if (closedOn(venue.closed, input.date)) throw new SentoError('closed_that_day', 'The venue is closed that day');
    checkEntryAge(venue, market, user.birthDate, input.date);
    await transaction(this.d.dbs.forId(venue.id), async (tx) => {
      const { rowCount } = await tx.query(
        `INSERT INTO waitlist (id, venue_id, guest_id, guest_name, business_date, service, party) SELECT $1, $2, $3, $4, $5, $6, $7
          WHERE (SELECT count(*) FROM waitlist WHERE guest_id = $3 AND business_date >= $8 AND (venue_id, business_date, service) <> ($2, $5::date, $6)) < $9
         ON CONFLICT (venue_id, guest_id, business_date, service) DO UPDATE SET party = $7`,
        [newId(`${regionOf(venue.id)}_w`), venue.id, user.id, user.name, input.date, input.service, input.party, businessDate(this.d.now(), market.timeZone), WAITING]);
      if (!rowCount) throw new SentoError('many_waits', 'Already on enough lists');
      tx.emit(channelFor.venue(venue.id), { type: 'floor', venueId: venue.id });
    });
    await this.d.joinRegion(user.id, regionOf(venue.id));
  }

  // ── Friends ────────────────────────────────────────────────────────────────

  /** Makes the link for friends, or gives the one there is. */
  async invite(user: User, id: string): Promise<GuestReservation> {
    return this.asGuest(user, id, async (tx, r) => {
      if (!canAnswer(r, this.d.now())) throw new SentoError('not_allowed_now');
      return r.invite ? r : this.update(tx, id, { invite: `${regionOf(id)}_${randomBytes(15).toString('base64url')}` });
    });
  }

  /** The key stays on the friend's phone. What others see of it says nothing about it. */
  private friend(key: string): string {
    return `g_${createHash('sha256').update(key).digest('hex').slice(0, 20)}`;
  }

  async invitation(token: string, key: string): Promise<Invitation> {
    const { rows } = await this.d.dbs.forId(token).query<Row>(`SELECT ${COLUMNS} FROM reservations WHERE invite = $1 AND status IN ('confirmed', 'seated', 'completed')`, [token]);
    if (!rows[0]) throw new SentoError('not_found', 'This link leads nowhere any more');
    const r = toReservation(rows[0]);
    const v = await this.d.venues.get(r.venueId);
    const seating = seatingFor(v.floors, r.tableId);
    if (!seating) throw new SentoError('not_found', 'This table is no longer on the plan');
    const people = tableOf(r);
    const mine = people.find((p) => p.id === this.friend(key)) ?? null;
    return {
      host: people[0]!.name, startsAt: r.startsAt, endsAt: r.endsAt, party: r.party, open: canAnswer(r, this.d.now()),
      venue: { ...placeInfo(v), id: v.id, entryAge: entryAge(v, await this.d.market(v.marketId)) },
      ...seating,
      people: people.map(({ id, name, coming, seat }) => ({ id, name, coming, seat })), mine,
    };
  }

  async answer(token: string, key: string, a: Answer): Promise<Invitation> {
    await transaction(this.d.dbs.forId(token), async (tx) => {
      const { rows } = await tx.query<{ id: string }>('SELECT id FROM reservations WHERE invite = $1', [token]);
      if (!rows[0]) throw new SentoError('not_found', 'This link leads nowhere any more');
      const r = await this.lock(tx, rows[0].id);
      const table = placesOf((await this.d.venues.get(r.venueId)).floors).find((t) => t.id === r.tableId);
      if (!table) throw new SentoError('not_found', 'This table is no longer on the plan');
      this.changed(tx, await this.update(tx, r.id, { guests: JSON.stringify(answer(r, table, this.friend(key), a, this.d.now())) }));
    });
    return this.invitation(token, key);
  }

  /**
   * The guest is deleting their account. Coming bookings are cancelled on the
   * usual terms. What the venue's books need stays, with nobody's name on it.
   */
  async forgetGuest(user: User): Promise<void> {
    const { rows: regions } = await this.d.dbs.directory.query<{ region: string }>('SELECT region FROM user_regions WHERE user_id = $1', [user.id]);
    for (const { region } of regions) {
      const pool = this.d.dbs.region(region);
      const { rows } = await pool.query<{ id: string }>(`SELECT id FROM reservations WHERE guest_id = $1 AND status IN ('held', 'confirmed')`, [user.id]);
      for (const { id } of rows) {
        await this.cancel(user, id).catch((e: unknown) => {
          // Too late to cancel: they may be on their way in. The booking stands without a name.
          if (!(e instanceof SentoError)) throw e;
        });
      }
      await transaction(pool, async (tx) => {
        await tx.query(`UPDATE reservations SET guest_id = NULL, guest_name = '', note = '', diets = '{}', occasion = NULL, guests = '[]', invite = NULL WHERE guest_id = $1`, [user.id]);
        await tx.query('DELETE FROM notices WHERE user_id = $1', [user.id]);
        await tx.query('DELETE FROM saved WHERE user_id = $1', [user.id]);
        await tx.query('DELETE FROM waitlist WHERE guest_id = $1', [user.id]);
        await tx.query('UPDATE reports SET user_id = NULL, email = NULL WHERE user_id = $1 OR email = $2', [user.id, user.email]);
        await tx.query('DELETE FROM venue_members WHERE user_id = $1', [user.id]);
        await tx.query('DELETE FROM idempotency WHERE user_id = $1', [user.id]);
      });
    }
  }

  /**
   * A table came free: hold it for the first person on the waiting list it fits. Together with the one beside it, it may
   * fit somebody else. And where it was the kitchen that was full, any other free table will do as well.
   */
  private async offerFreed(tx: Tx, r: Reservation): Promise<void> {
    if (Date.parse(r.startsAt) <= this.d.now()) return;
    const venue = await this.d.venues.get(r.venueId);
    const market = await this.d.market(venue.marketId);
    const freed = tablesFor(r);
    const date = businessDate(r.startsAt, market.timeZone);
    const taken = venue.pace ? (await this.d.venues.claims(tx, [venue.id], date, this.d.now())).get(venue.id)!.claims : [];
    const empty = (id: string) => !taken.some((c) => c.tableId === id && overlaps(c, { from: Date.parse(r.startsAt), to: Date.parse(r.endsAt) }));
    const places = placesOf(venue.floors).filter((t) => t.bookable && (partsOf(t).some((id) => freed.includes(id)) || (venue.pace && partsOf(t).every(empty))));
    for (const table of places.sort((a, b) => Number(b.id === r.tableId) - Number(a.id === r.tableId))) await this.offer(tx, r, venue, market, table);
  }

  private async offer(tx: Tx, r: Reservation, venue: Venue, market: Market, table: FloorTable): Promise<void> {
    const { rows } = await tx.query<{ id: string; guest_id: string; guest_name: string; party: number }>(
      `SELECT id, guest_id, guest_name, party FROM waitlist w
        WHERE venue_id = $1 AND business_date = $2 AND service = $3 AND party BETWEEN $4 AND $5 AND guest_id <> COALESCE($6, '')
          AND NOT EXISTS (SELECT 1 FROM reservations h WHERE h.guest_id = w.guest_id AND h.status = 'held')
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`,
      [r.venueId, businessDate(r.startsAt, market.timeZone), r.service, table.minParty, table.seats, r.guestId]);
    const next = rows[0];
    if (!next) return;
    await tx.attempt(async () => {
      // Their age was checked when they joined the list.
      const plan = planStay({ venue, market, input: { tableId: table.id, startsAt: r.startsAt, party: next.party }, now: this.d.now() });
      await this.clearWay(tx, partsOf(table), plan.claim, null);
      await this.mustBeCooked(tx, venue, market, plan.startsAt, next.party);
      const held = await this.insert(tx, {
        venue, market, tableId: table.id, guest: { id: next.guest_id, name: next.guest_name }, party: next.party, service: r.service,
        startsAt: plan.startsAt, claim: plan.claim, source: 'app', status: 'held', holdMinutes: BRAND.waitlistHoldMinutes, deposit: plan.deposit,
      });
      await tx.query('DELETE FROM waitlist WHERE id = $1', [next.id]);
      await this.tell(tx, held, 'table_opened');
      // The slot was only partly free, or it is not a normal arrival time. They keep their place in the queue.
    }, (e) => isConflict(e, 'one_party_per_table') || isConflict(e, 'one_hold_per_guest') || e instanceof SentoError);
  }

  // ── Staff ──────────────────────────────────────────────────────────────────

  async day(venueId: string, date: string): Promise<VenueDay> {
    const pool = this.d.dbs.forId(venueId);
    const venue = await this.d.venues.get(venueId);
    const [{ rows }, waiting] = await Promise.all([
      pool.query<Row & { visits: number | null }>(
        `SELECT ${COLUMNS}, CASE WHEN guest_id IS NOT NULL AND status IN ('confirmed', 'seated')
                THEN (SELECT count(*) FROM reservations b WHERE b.guest_id = r.guest_id AND b.venue_id = $1 AND b.status = 'completed' AND b.starts_at < r.starts_at) END AS visits
           FROM reservations r WHERE venue_id = $1 AND business_date = $2 AND status <> 'expired'
            AND NOT (status = 'cancelled' AND source = 'app' AND deposit_status = 'none') ORDER BY starts_at, table_label`, [venueId, date]),
      pool.query<{ id: string; guestName: string; party: number; service: ServiceKey }>(
        'SELECT id, guest_name AS "guestName", party, service FROM waitlist WHERE venue_id = $1 AND business_date = $2 ORDER BY created_at', [venueId, date]),
    ]);
    return {
      date, floors: venue.floors, reservations: rows.map((r) => forStaff(toReservation(r))), waiting: waiting.rows,
      visits: Object.fromEntries(rows.flatMap((r) => (r.visits === null ? [] : [[r.id, r.visits]]))),
    };
  }

  async checkIn(venueId: string, codeOrId: string): Promise<Reservation> {
    const venue = await this.d.venues.get(venueId);
    const market = await this.d.market(venue.marketId);
    const today = businessDate(this.d.now(), market.timeZone);
    const { rows } = await this.d.dbs.forId(venueId).query<{ id: string }>(
      'SELECT id FROM reservations WHERE venue_id = $1 AND business_date = $2 AND (id = $3 OR code = $4) LIMIT 1',
      [venueId, today, codeOrId, codeOrId.trim().toUpperCase()]);
    if (!rows[0]) throw new SentoError('wrong_code', 'No booking with that code today');
    return this.asStaff(venueId, rows[0].id, async (tx, r) => {
      if (!canMove(r.status, 'seated')) throw new SentoError('not_allowed_now');
      await this.mustHaveLeft(tx, venueId, today, tablesFor(r), r.id);
      return this.update(tx, r.id, { status: 'seated', arrived_at: r.arrivedAt ?? new Date(this.d.now()) });
    });
  }

  /** The end of the evening: the deposit comes off the bill, the venue gets it, and the table is free again. */
  closeBill(venueId: string, id: string, total: Minor): Promise<Reservation> {
    return this.asStaff(venueId, id, async (tx, r) => {
      if (!canMove(r.status, 'completed')) throw new SentoError('not_allowed_now');
      const deposit = r.depositStatus === 'paid' ? r.depositAmount : 0;
      const s = settleBill(total, deposit);
      this.payVenue(tx, r, s.credited, 'deposit off the bill');
      if (s.returned > 0) await this.refund(tx, r, s.returned, 'bill was less than the deposit');
      await this.release(tx, r.id);
      return this.update(tx, id, { status: 'completed', bill_total: total, deposit_status: deposit > 0 ? 'credited' : r.depositStatus });
    });
  }

  /** Give back the part of the claim that has not passed yet. */
  private async release(tx: Tx, id: string): Promise<void> {
    await tx.query(
      `UPDATE reservations SET during = tstzrange(lower(during), LEAST(upper(during), GREATEST($2::timestamptz, lower(during) + interval '1 minute'))) WHERE id = $1`,
      [id, new Date(this.d.now())]);
  }

  callOff(venueId: string, id: string): Promise<Reservation> {
    return this.asStaff(venueId, id, async (tx, r, venue) => {
      if (!canCallOff(r)) throw new SentoError('not_allowed_now');
      const market = await this.d.market(venue.marketId);
      const claim = claimOf(r, venue, market)!;
      const paid = r.depositStatus === 'paid';
      const done = await this.update(tx, id, { status: 'cancelled', deposit_status: paid ? 'refunded' : r.depositStatus });
      if (paid) await this.refund(tx, r, r.depositAmount, 'called off by the venue');
      await this.tell(tx, done, 'called_off');
      // Whatever is wrong with this table, it would be just as wrong for the next guest. When the whole place is shut there is no next guest.
      if (!closedOn(venue.closed, businessDate(r.startsAt, market.timeZone))) await this.insert(tx, { venue, market, tableId: r.tableId, guest: null, party: 0, service: r.service, startsAt: Date.parse(r.startsAt), claim, source: 'block', status: 'confirmed', deposit: 0 });
      return done;
    });
  }

  /** Every booking on days that are closed. Each in its own transaction, so one guest who is just cancelling does not stop the rest. */
  async callOffDays(venueId: string, { from, to }: Pick<Closure, 'from' | 'to'>): Promise<number> {
    const { closed } = await this.d.venues.fresh(this.d.dbs.forId(venueId), venueId);
    for (let day = from; day <= to; day = addDays(day, 1)) if (!closedOn(closed, day)) throw new SentoError('not_allowed_now', `The venue is open on ${day}`);
    const { rows } = await this.d.dbs.forId(venueId).query<{ id: string }>(
      `SELECT id FROM reservations WHERE venue_id = $1 AND business_date BETWEEN $2 AND $3 AND source = 'app' AND status = 'confirmed' ORDER BY starts_at`, [venueId, from, to]);
    return this.callOffEach(venueId, rows);
  }

  /** Everybody who is still coming to a place that turned out not to be what it said. */
  async callOffAll(venueId: string): Promise<number> {
    const { rows } = await this.d.dbs.forId(venueId).query<{ id: string }>(
      `SELECT id FROM reservations WHERE venue_id = $1 AND source = 'app' AND status = 'confirmed' AND starts_at > $2 AND NOT sample ORDER BY starts_at`, [venueId, new Date(this.d.now())]);
    return this.callOffEach(venueId, rows);
  }

  private async callOffEach(venueId: string, rows: readonly { id: string }[]): Promise<number> {
    let done = 0;
    for (const { id } of rows) {
      done += await this.callOff(venueId, id).then(() => 1, (error: unknown) => {
        if (error instanceof SentoError) return 0;
        throw error;
      });
    }
    return done;
  }

  noShow(venueId: string, id: string): Promise<Reservation> {
    return this.asStaff(venueId, id, (tx, r, venue) => {
      if (!canMarkNoShow(venue, r, this.d.now())) throw new SentoError('not_allowed_now');
      return this.missed(tx, r);
    });
  }

  private async missed(tx: Tx, r: Reservation): Promise<Stored> {
    if (r.depositStatus === 'paid') this.payVenue(tx, r, r.depositAmount, 'guest did not come');
    const done = await this.update(tx, r.id, { status: 'no_show', deposit_status: r.depositStatus === 'paid' ? 'kept' : r.depositStatus });
    if (r.depositStatus === 'paid') await this.tell(tx, r, 'deposit_kept');
    this.d.metrics.missed.inc();
    return done;
  }

  async take(venueId: string, tableId: string, date: string, service: ServiceKey, source: 'walk_in' | 'block'): Promise<Reservation> {
    const venue = await this.d.venues.get(venueId);
    const market = await this.d.market(venue.marketId);
    const table = placesOf(venue.floors).find((t) => t.id === tableId);
    const window = windowsOn(venue, date, market.timeZone).find((w) => w.key === service);
    if (!table || !window) throw new SentoError('not_found', 'No such table or meal');
    const now = this.d.now();
    if (now >= window.closes) throw new SentoError('not_allowed_now', 'That time has passed');
    // Walk-ins sit down for one turn. A block takes the rest of the service.
    const claim = source === 'walk_in' ? stay(window, Math.max(window.opens, Math.min(now, window.lastSeating))) : { from: Math.max(window.opens, now), to: window.closes };
    return this.unlessTaken(transaction(this.d.dbs.forId(venueId), async (tx) => {
      await this.queueFor(tx, [tableId]);
      await this.clearWay(tx, partsOf(table), claim, null);
      const sitsDown = source === 'walk_in' && now >= window.opens;
      if (sitsDown) await this.mustHaveLeft(tx, venueId, date, partsOf(table));
      const r = await this.insert(tx, {
        venue, market, tableId, guest: null, party: source === 'block' ? 0 : table.seats > 2 ? table.minParty + 1 : table.seats,
        service, startsAt: claim.from, claim, source, status: sitsDown ? 'seated' : 'confirmed', deposit: 0,
      });
      if (source !== 'block') await this.refundRebooked(tx, r);
      return r;
    }));
  }

  /** By phone, or by somebody who walks in to book. */
  async writeDown(venueId: string, input: HandBooking): Promise<Reservation> {
    const venue = await this.d.venues.get(venueId);
    const market = await this.d.market(venue.marketId);
    const { table, service, startsAt, claim } = planByHand({ venue, market, input, now: this.d.now() });
    return this.unlessTaken(transaction(this.d.dbs.forId(venueId), async (tx) => {
      await this.queueFor(tx, [table.id]);
      await this.clearWay(tx, partsOf(table), claim, null);
      const r = await this.insert(tx, { venue, market, tableId: table.id, guest: { id: null, name: input.name }, party: input.party, service, startsAt, claim, source: 'phone', status: 'confirmed', deposit: 0 });
      await this.refundRebooked(tx, r);
      return this.update(tx, r.id, { guest_phone: input.phone || null, note: input.note });
    }));
  }

  /** They rang again: one more person, or half an hour later. */
  async rewrite(venueId: string, id: string, input: HandBooking): Promise<Reservation> {
    const venue = await this.d.venues.get(venueId);
    const market = await this.d.market(venue.marketId);
    const plan = planByHand({ venue, market, input, now: this.d.now() });
    return this.elsewhere(venueId, id, plan.table.id, async (tx, r) => {
      if (!canRewrite(r)) throw new SentoError('not_allowed_now');
      await this.clearWay(tx, partsOf(plan.table), plan.claim, null);
      return this.update(tx, id, { ...whereOf(plan.table), ...whenOf(plan, market), party: input.party, guest_name: input.name, guest_phone: input.phone || null, note: input.note });
    });
  }

  /** Another table for the same guests, at the same time. */
  async moveTo(venueId: string, id: string, tableId: string): Promise<Reservation> {
    const venue = await this.d.venues.get(venueId);
    const market = await this.d.market(venue.marketId);
    const table = placesOf(venue.floors).find((t) => t.id === tableId);
    if (!table) throw new SentoError('not_found', 'No such table');
    return this.elsewhere(venueId, id, tableId, async (tx, r) => {
      if (!canMoveTo(r)) throw new SentoError('not_allowed_now');
      if (r.tableId === tableId) return r;
      await this.clearWay(tx, partsOf(table), claimOf(r, venue, market)!, null);
      if (r.status === 'seated') await this.mustHaveLeft(tx, venueId, businessDate(r.startsAt, market.timeZone), partsOf(table), id);
      const told = hearsOfMove(r);
      const done = await this.update(tx, id, { ...whereOf(table), guests: JSON.stringify(otherChairs(r.guests)), ...(told ? { terms: JSON.stringify(termsAfterMove(r, venue)) } : {}) });
      if (told) await this.tell(tx, done, 'moved');
      return done;
    });
  }

  /** The venue gives a booking another place in the evening. What it leaves behind goes to whoever is waiting for it. */
  private async elsewhere(venueId: string, id: string, tableId: string, work: (tx: Tx, r: Stored) => Promise<Stored>): Promise<Reservation> {
    return this.unlessTaken(transaction(this.d.dbs.forId(venueId), async (tx) => {
      // For both tables at once, as when a guest changes a booking.
      await this.queueFor(tx, [tableId], id);
      const r = await this.lock(tx, id);
      if (r.venueId !== venueId) throw new SentoError('not_found', 'No such booking');
      await this.mustBeThere(tx, tableId);
      const done = await work(tx, r);
      await this.refundRebooked(tx, done);
      await this.offerFreed(tx, r);
      this.changed(tx, done);
      return done;
    }));
  }

  private async unlessTaken(work: Promise<Stored>): Promise<Reservation> {
    try {
      return forStaff(await work);
    } catch (error) {
      if (isConflict(error, 'one_party_per_table')) throw new SentoError('table_taken', 'Somebody has this table');
      throw error;
    }
  }

  async free(venueId: string, id: string): Promise<void> {
    await this.asStaff(venueId, id, async (tx, r) => {
      // Only the venue's own marks can be lifted. A guest who paid keeps the table.
      if (r.source === 'app') throw new SentoError('forbidden', 'This table belongs to a guest');
      if (r.status !== 'confirmed' && r.status !== 'seated') throw new SentoError('not_allowed_now');
      await this.release(tx, id);
      const done = await this.update(tx, id, { status: r.status === 'seated' ? 'completed' : 'cancelled' });
      await this.offerFreed(tx, r);
      return done;
    });
  }

  async insights(venueId: string): Promise<VenueInsights> {
    const venue = await this.d.venues.get(venueId);
    const market = await this.d.market(venue.marketId);
    const today = toLocal(this.d.now(), market.timeZone).date;
    const span = [venueId, addDays(today, -28), addDays(today, -1)];
    const pool = this.d.dbs.forId(venueId);
    const [tables, days, totals, followers] = await Promise.all([
      pool.query<{ table_id: string; n: number }>(
        `SELECT t AS table_id, count(*) AS n FROM reservations, unnest(COALESCE(parts, ARRAY[table_id])) t WHERE venue_id = $1 AND business_date BETWEEN $2 AND $3 AND source = 'app' AND status = 'completed' GROUP BY t`, span),
      pool.query<{ date: string; guests: number }>(
        `SELECT business_date AS date, sum(party) AS guests FROM reservations WHERE venue_id = $1 AND business_date BETWEEN $2 AND $3 AND status = 'completed' GROUP BY 1`, span),
      pool.query<{ kept: number; missed: number; credited: number; lost: number }>(
        `SELECT count(*) FILTER (WHERE status = 'completed') AS kept, count(*) FILTER (WHERE status = 'no_show') AS missed,
                COALESCE(sum(deposit_amount) FILTER (WHERE deposit_status = 'credited'), 0)::bigint AS credited,
                COALESCE(sum(deposit_amount) FILTER (WHERE deposit_status = 'kept'), 0)::bigint AS lost
           FROM reservations WHERE venue_id = $1 AND business_date BETWEEN $2 AND $3 AND source = 'app'`, span),
      pool.query<{ n: number }>('SELECT count(*) AS n FROM saved WHERE venue_id = $1 AND news', [venueId]),
    ]);
    const guests = new Map(days.rows.map((d) => [d.date, Number(d.guests)]));
    const t = totals.rows[0]!;
    return {
      byTable: Object.fromEntries(tables.rows.map((r) => [r.table_id, r.n])),
      covers: Array.from({ length: 28 }, (_, i) => addDays(today, i - 28)).map((date) => ({ date, guests: guests.get(date) ?? 0 })),
      kept: t.kept, missed: t.missed, depositsCredited: t.credited, depositsKept: t.lost, followers: followers.rows[0]!.n,
    };
  }

  // ── The worker's rounds ────────────────────────────────────────────────────
  // Each booking gets its own short transaction: one that fails, or that a guest
  // is busy with, holds nobody else up. Two workers picking the same one is
  // harmless, because the second finds it already done.

  async expireHolds(pool: pg.Pool): Promise<number> {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM reservations WHERE status = 'held' AND hold_expires_at <= $1 ORDER BY hold_expires_at LIMIT 200`, [new Date(this.d.now())]);
    let done = 0;
    for (const { id } of rows) {
      done += await transaction(pool, async (tx) => {
        const r = await this.lock(tx, id);
        if (r.status !== 'held' || Date.parse(r.holdExpiresAt!) > this.d.now()) return 0;
        const gone = await this.update(tx, id, { status: 'expired', deposit_status: 'none' });
        this.changed(tx, gone);
        await this.offerFreed(tx, gone);
        return 1;
      });
    }
    if (done) this.d.metrics.holds.inc({ result: 'expired' }, done);
    return done;
  }

  /**
   * Bookings nobody closed. Two hours after the table should have been free:
   * a seated guest has gone home, a guest who never checked in did not come,
   * and a deposit whose table nobody else took stays with the venue.
   */
  async closeForgotten(pool: pg.Pool): Promise<number> {
    const now = this.d.now();
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM reservations
        WHERE (status IN ('confirmed', 'seated') AND upper(during) < $1 AND NOT sample) OR (status = 'passed_on' AND deposit_status = 'paid' AND starts_at <= $2)
        LIMIT 200`, [new Date(now - 120 * MINUTE), new Date(now)]);
    for (const { id } of rows) {
      await transaction(pool, async (tx) => {
        const r = await this.lock(tx, id);
        const paid = r.depositStatus === 'paid';
        if (r.status === 'passed_on') {
          if (!paid) return;
          this.payVenue(tx, r, r.depositAmount, 'nobody else took the table');
          this.changed(tx, await this.update(tx, id, { deposit_status: 'kept' }));
          await this.tell(tx, r, 'deposit_kept');
        } else if (r.status !== 'confirmed' && r.status !== 'seated') {
          return;
        } else if (r.source !== 'app' || r.status === 'seated' || r.arrivedAt) {
          if (paid) this.payVenue(tx, r, r.depositAmount, 'deposit off the bill');
          this.changed(tx, await this.update(tx, id, { status: 'completed', deposit_status: paid ? 'credited' : r.depositStatus }));
        } else {
          this.changed(tx, await this.missed(tx, r));
        }
      });
    }
    return rows.length;
  }

  /** Three hours before. */
  private remindLater(tx: Tx, { id, startsAt }: Reservation): void {
    const at = Date.parse(startsAt) - 3 * 60 * MINUTE;
    if (at > this.d.now()) tx.enqueue('remind', { reservationId: id, startsAt }, new Date(at));
  }

  /** Says nothing if the booking has been cancelled in the meantime, or is at another time now, or if they have just been told. */
  async remind(id: string, startsAt?: string): Promise<void> {
    await transaction(this.d.dbs.forId(id), async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'confirmed' || (startsAt && startsAt !== r.startsAt)) return;
      const { rowCount: told } = await tx.query(`SELECT 1 FROM notices WHERE reservation_id = $1 AND kind = 'reminder' AND user_id = $2 AND created_at > $3`,
        [id, r.guestId, new Date(this.d.now() - 12 * 60 * MINUTE)]);
      if (!told) await this.tell(tx, r, 'reminder');
    });
  }

  /** The one read outside a transaction that emails need. */
  async byId(id: string): Promise<GuestReservation> {
    const { rows } = await this.d.dbs.forId(id).query<Row>(`SELECT ${COLUMNS} FROM reservations WHERE id = $1`, [id]);
    if (!rows[0]) throw new SentoError('not_found', 'No such booking');
    return this.forGuest(toReservation(rows[0]));
  }
}
