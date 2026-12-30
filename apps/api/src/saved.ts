import type pg from 'pg';
import { MINUTE, nextDay, politeTime, SentoError, toLocal, type Market, type Offer, type SavedPlace, type Venue, type VenueState } from '@sento/core';
import { regionOf, type Databases } from './db.ts';
import { transaction, type Tx } from './tx.ts';
import type { User } from './users.ts';
import type { Venues } from './venues.ts';

/** Nobody finds anything again in a longer list. */
const MOST = 300;
/** So many guests hear about an offer in one step. The rest follow in the next one. */
const AT_ONCE = 500;
/** Time to put a slip right, or to take the offer back. */
const SECOND_THOUGHTS = 5 * MINUTE;
/** One message a day from one place is plenty. */
const REST = 20 * 60 * MINUTE;

/** First it waits, and more offers can join it. Then it has a title, and goes from one group of guests to the next. */
type Payload = { venueId: string; offers: string[] } | { venueId: string; name: string; title: string; after: string };

/** Places that guests want to find again, and what they hear from there. */
export class Saved {
  constructor(private readonly d: { dbs: Databases; venues: Venues; market: (id: string) => Promise<Market>; regionsOf: (userId: string) => Promise<string[]>; joinRegion: (userId: string, region: string) => Promise<void>; now: () => number }) {}

  /** The latest first. */
  async list(userId: string): Promise<SavedPlace[]> {
    const parts = await this.d.dbs.reachable(await this.d.regionsOf(userId), (db) => db.query<SavedPlace & { at: Date }>(
      `SELECT s.venue_id AS "venueId", s.news, s.created_at AS at FROM saved s JOIN venues v ON v.id = s.venue_id WHERE s.user_id = $1 AND v.state = 'open'`, [userId]));
    return parts.flatMap((p) => p.rows).sort((a, b) => b.at.getTime() - a.at.getTime()).map(({ venueId, news }) => ({ venueId, news }));
  }

  async save(user: Pick<User, 'id'>, venueId: string, news: boolean): Promise<void> {
    await this.d.venues.forGuest(venueId, user.id);
    const { rowCount } = await this.d.dbs.forId(venueId).query(
      `INSERT INTO saved (user_id, venue_id, news) SELECT $1, $2, $3 WHERE (SELECT count(*) FROM saved WHERE user_id = $1 AND venue_id <> $2) < $4
       ON CONFLICT (user_id, venue_id) DO UPDATE SET news = $3`, [user.id, venueId, news, MOST]);
    if (!rowCount) throw new SentoError('no_room', 'That is more than anybody can remember');
    await this.d.joinRegion(user.id, regionOf(venueId));
  }

  async drop(user: Pick<User, 'id'>, venueId: string): Promise<void> {
    await this.d.dbs.forId(venueId).query('DELETE FROM saved WHERE user_id = $1 AND venue_id = $2', [user.id, venueId]);
  }

  /** There is a new offer or event. Whoever calls this has locked the venue, and so does `tell`: an offer either joins the message that is waiting, or gets one of its own. */
  async announce(tx: Tx, venue: Pick<Venue, 'id' | 'marketId'>, offerId: string): Promise<void> {
    const { rowCount: joined } = await tx.query(
      `UPDATE jobs SET payload = jsonb_set(payload, '{offers}', payload->'offers' || to_jsonb($2::text)) WHERE kind = 'offer' AND done_at IS NULL AND payload->>'venueId' = $1 AND payload ? 'offers'`, [venue.id, offerId]);
    if (joined) return;
    const { timeZone } = await this.d.market(venue.marketId);
    tx.enqueue('offer', { venueId: venue.id, offers: [offerId] } satisfies Payload, new Date(politeTime(this.d.now() + SECOND_THOUGHTS, timeZone)));
  }

  /**
   * Tells the guests who saved this place. Every step marks itself as done together with what it wrote, so nobody hears it twice
   * when a server stops halfway. Answers how long to wait when they have heard from this place today, and otherwise null.
   */
  async tell(pool: pg.Pool, jobId: number | string, venueId: string): Promise<number | null> {
    const { timeZone } = await this.d.market((await this.d.venues.get(venueId)).marketId);
    return transaction(pool, async (tx) => {
      const now = this.d.now();
      const { rows: [v] } = await tx.query<{ name: string; state: VenueState; told_at: Date | null; offers: Offer[] }>(`SELECT name, state, told_at, doc->'offers' AS offers FROM venues WHERE id = $1 FOR UPDATE`, [venueId]);
      const { rows: [job] } = await tx.query<{ payload: Payload }>('SELECT payload FROM jobs WHERE id = $1 AND done_at IS NULL FOR UPDATE', [jobId]);
      if (!v || !job) return null;
      const { payload } = job;
      const first = 'offers' in payload;
      if (first && v.told_at && now < v.told_at.getTime() + REST) return politeTime(v.told_at.getTime() + REST, timeZone) - now;
      await tx.query('UPDATE jobs SET done_at = now(), last_error = NULL WHERE id = $1', [jobId]);
      const today = toLocal(now, timeZone).date;
      // As it reads now, and only what is still to come.
      const title = first ? v.offers.filter((o) => payload.offers.includes(o.id) && nextDay(o, today)).map((o) => o.title).join(' + ') : payload.title;
      if (!title || v.state !== 'open') return null;
      const { rows } = await tx.query<{ user_id: string }>('SELECT user_id FROM saved WHERE venue_id = $1 AND news AND user_id > $2 ORDER BY user_id LIMIT $3', [venueId, first ? '' : payload.after, AT_ONCE]);
      for (const { user_id } of rows) tx.notify(user_id, 'offer', { venueId, venueName: v.name, reservationId: null, title }, now);
      if (rows.length) tx.enqueue('push', { userIds: rows.map((r) => r.user_id), offer: { venueId, name: v.name, title } });
      if (first && rows.length) await tx.query('UPDATE venues SET told_at = $2 WHERE id = $1', [venueId, new Date(now)]);
      if (rows.length === AT_ONCE) tx.enqueue('offer', { venueId, name: v.name, title, after: rows.at(-1)!.user_id } satisfies Payload);
      return null;
    });
  }
}
