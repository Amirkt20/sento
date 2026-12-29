import type pg from 'pg';
import { SentoError } from '@sento/core';

/**
 * Runs `work` once per key. A phone that lost the answer sends the same request
 * again and gets the first answer back, instead of a second table.
 */
export async function once<T>(pool: pg.Pool, userId: string, key: string | undefined, work: () => Promise<T>): Promise<T> {
  if (!key) return work();
  for (let attempt = 0; attempt < 40; attempt++) {
    const claim = await pool.query(
      // A claim without an answer after a minute belongs to a server that died halfway.
      `INSERT INTO idempotency (user_id, key) VALUES ($1, $2)
       ON CONFLICT (user_id, key) DO UPDATE SET created_at = now() WHERE idempotency.response IS NULL AND idempotency.created_at < now() - interval '1 minute'`,
      [userId, key]);
    if (claim.rowCount === 1) {
      try {
        const result = await work();
        await pool.query('UPDATE idempotency SET response = $3 WHERE user_id = $1 AND key = $2', [userId, key, JSON.stringify(result ?? null)]);
        return result;
      } catch (error) {
        // A refusal is not worth remembering: the guest may fix the problem and press the button again.
        await pool.query('DELETE FROM idempotency WHERE user_id = $1 AND key = $2', [userId, key]);
        throw error;
      }
    }
    const { rows } = await pool.query<{ response: T; done: boolean }>(
      'SELECT response, response IS NOT NULL AS done FROM idempotency WHERE user_id = $1 AND key = $2', [userId, key]);
    if (rows[0]?.done) return rows[0].response;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new SentoError('not_allowed_now', 'The first try is still running');
}
