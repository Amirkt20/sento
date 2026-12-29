import type pg from 'pg';
import type { LiveEvent } from '@sento/core';
import type { Cache, Channels } from './cache.ts';

/**
 * Sends the live events that are waiting, oldest first. Safe to run in several
 * workers: each row is locked by one of them. The worker polls for these.
 * NOTIFY would be a little quicker, but it makes every commit in the database
 * queue behind one lock, which is the last thing a busy evening needs.
 */
export async function relayOutbox(pool: pg.Pool, channels: Channels, cache: Cache, batch = 500): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: number; channel: string; event: LiveEvent }>(
      'SELECT id, channel, event FROM outbox ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED', [batch]);
    if (rows.length) {
      // First make the cached floors stale, then tell people to look again. The other way round they could still get the old one.
      const floors = new Set(rows.flatMap((r) => (r.event.type === 'floor' || r.event.type === 'venue' ? [r.event.venueId] : [])));
      await Promise.all([...floors].map((id) => cache.bump(`floor:${id}`)));
      await Promise.all(rows.map((r) => channels.publish(r.channel, r.event)));
      await client.query('DELETE FROM outbox WHERE id = ANY($1)', [rows.map((r) => r.id)]);
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (error) {
    // Nothing was deleted, so the next run sends these again. Hearing an event twice only causes an extra refresh.
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
