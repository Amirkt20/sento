import { SentoError, type ReportedVenue, type ReportInput, type ReportVerdict } from '@sento/core';
import { newId, regionOf, type Databases } from './db.ts';
import { channelFor, transaction } from './tx.ts';
import type { User } from './users.ts';
import type { Venues } from './venues.ts';

/** More than this about one place says nothing new, and would only be somebody filling the table. */
const ENOUGH = 50;

/** What people say is wrong with a place, and what whoever runs the site does about it. */
export class Reports {
  constructor(private readonly d: { dbs: Databases; venues: Venues; joinRegion: (userId: string, region: string) => Promise<void>; now: () => number }) {}

  /** From anybody, with or without an account. Somebody who writes again about the same place has thought of something better to say. */
  async add(venueId: string, user: User | null, { reason, text, email }: ReportInput): Promise<void> {
    await this.d.venues.forGuest(venueId, user?.id ?? null);
    const from = user?.email ?? email?.toLowerCase() ?? null;
    await transaction(this.d.dbs.forId(venueId), async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`reports about ${venueId}`]);
      await tx.query('DELETE FROM reports WHERE venue_id = $1 AND email = $2 AND done_at IS NULL', [venueId, from]);
      const { rows } = await tx.query<{ n: number }>('SELECT count(*) AS n FROM reports WHERE venue_id = $1 AND done_at IS NULL', [venueId]);
      if (rows[0]!.n >= ENOUGH) return;
      await tx.query('INSERT INTO reports (id, venue_id, reason, text, user_id, email, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [newId(`${regionOf(venueId)}_c`), venueId, reason, text, user?.id ?? null, from, new Date(this.d.now())]);
      // One mail for a place that has something to look at, and not one for everybody who writes.
      if (rows[0]!.n === 0) tx.enqueue('report', { venueId });
    });
    if (user) await this.d.joinRegion(user.id, regionOf(venueId));
  }

  /** Places that somebody said something about, and places that are offline. */
  async open(): Promise<ReportedVenue[]> {
    const parts = await this.d.dbs.reachable([...this.d.dbs.regions.keys()], (db) => db.query<ReportedVenue>(
      `SELECT v.id, v.name, v.kind, v.doc->>'area' AS area, v.doc->>'town' AS town, v.state,
              (SELECT count(*) FROM reservations r WHERE r.venue_id = v.id AND r.source = 'app' AND r.status = 'confirmed' AND r.starts_at > $1 AND NOT r.sample) AS bookings,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('reason', p.reason, 'text', p.text, 'from', p.email, 'createdAt', p.created_at) ORDER BY p.created_at)
                          FROM reports p WHERE p.venue_id = v.id AND p.done_at IS NULL), '[]') AS reports
         FROM venues v WHERE v.state = 'offline' OR EXISTS (SELECT 1 FROM reports p WHERE p.venue_id = v.id AND p.done_at IS NULL)
        ORDER BY v.name LIMIT 100`, [new Date(this.d.now())]));
    return parts.flatMap((p) => p.rows);
  }

  /** Everybody who said something hears what came of it, and so do its owners when guests do not see their place any more. */
  async judge(venueId: string, verdict: ReportVerdict, reason: string): Promise<void> {
    const venue = await this.d.venues.get(venueId);
    await transaction(this.d.dbs.forId(venueId), async (tx) => {
      const { rows: [before] } = await tx.query<{ state: string }>('SELECT state FROM venues WHERE id = $1 FOR UPDATE', [venueId]);
      if (verdict !== 'fine' && before!.state !== (verdict === 'offline' ? 'open' : 'offline')) throw new SentoError('not_allowed_now', 'Somebody has already decided about this place');
      const { rows } = await tx.query<{ email: string | null }>('UPDATE reports SET done_at = $2 WHERE venue_id = $1 AND done_at IS NULL RETURNING email', [venueId, new Date(this.d.now())]);
      if (verdict !== 'fine') {
        await tx.query('UPDATE venues SET state = $2, updated_at = now() WHERE id = $1', [venueId, verdict === 'offline' ? 'offline' : 'open']);
        const { rows: people } = await tx.query<{ user_id: string }>('SELECT user_id FROM venue_members WHERE venue_id = $1', [venueId]);
        for (const { user_id } of people) tx.emit(channelFor.user(user_id), { type: 'session' });
      }
      tx.enqueue('judged', { venueId, verdict, reason, to: [...new Set(rows.flatMap((r) => (r.email ? [r.email] : [])))] });
    });
    await this.d.venues.forget(venue);
  }

  /** What somebody has told us, for when they ask what we keep about them. */
  async of(user: User): Promise<object[]> {
    const { rows: regions } = await this.d.dbs.directory.query<{ region: string }>('SELECT region FROM user_regions WHERE user_id = $1', [user.id]);
    const parts = await Promise.all(regions.map(({ region }) => this.d.dbs.region(region).query(
      'SELECT v.name AS venue, p.reason, p.text, p.created_at FROM reports p JOIN venues v ON v.id = p.venue_id WHERE p.user_id = $1 OR p.email = $2 ORDER BY p.created_at', [user.id, user.email])));
    return parts.flatMap((p) => p.rows);
  }
}
