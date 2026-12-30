import type pg from 'pg';
import type { LiveEvent, Minor, Notice } from '@sento/core';
import { newId, regionOf, type Db } from './db.ts';

export type JobKind = 'refund' | 'refund_failed' | 'transfer' | 'chase' | 'notify' | 'push' | 'news' | 'remind' | 'new_venue' | 'verdict' | 'report' | 'judged' | 'offer';
export type Account = 'processor' | 'deposits' | 'fees' | `venue:${string}`;

export const channelFor = {
  /** Anyone looking at the venue. Never put a name in these events. */
  venue: (id: string) => `venue:${id}`,
  /** Only people who work there. */
  staff: (id: string) => `staff:${id}`,
  user: (id: string) => `user:${id}`,
};

/**
 * An open transaction, and everything that has to follow from it: money in the
 * books, live events, notices, work for the worker. Those are collected and
 * written in one statement just before the commit, so they are stored together
 * with the change that caused them or not at all.
 */
export class Tx implements Db {
  readonly query: Db['query'];
  private readonly ledger: object[] = [];
  private readonly events: object[] = [];
  private readonly notices: object[] = [];
  private readonly jobs: object[] = [];

  constructor(client: pg.PoolClient) {
    this.query = client.query.bind(client) as Db['query'];
  }

  /** One movement of money: rows that add up to zero. The database refuses anything else. */
  post(reservation: { id: string; currency: string }, memo: string, rows: readonly (readonly [Account, Minor])[]): void {
    const entry = newId(`${regionOf(reservation.id)}_l`);
    for (const [account, amount] of rows) {
      if (amount !== 0) this.ledger.push({ entry, account, amount, currency: reservation.currency, reservation_id: reservation.id, memo });
    }
  }

  emit(channel: string, event: LiveEvent): void {
    this.events.push({ channel, event });
  }

  /** Without a time it runs as soon as a worker is free. */
  enqueue(kind: JobKind, payload: object, runAt: Date = new Date(0)): void {
    this.jobs.push({ kind, payload, run_at: runAt });
  }

  /** Tell a guest something: in the app at once, and through the job queue by email and on their phone. */
  notify(userId: string, kind: Notice['kind'], about: { venueId: string; venueName: string; reservationId: string | null; title?: string }, now: number): void {
    const notice: Notice = { id: newId(`${regionOf(about.venueId)}_n`), kind, at: new Date(now).toISOString(), title: null, ...about };
    this.notices.push({ id: notice.id, user_id: userId, kind, venue_id: about.venueId, venue_name: about.venueName, reservation_id: about.reservationId, created_at: notice.at, title: notice.title });
    this.emit(channelFor.user(userId), { type: 'notice', notice });
    // Nobody asked for emails about offers, and the phones of everybody who saved a place are told all at once.
    if (kind === 'offer') return;
    this.enqueue('notify', { userId, notice });
    // They are looking at the app when they book or change something, so their phone need not say it as well.
    if (kind !== 'confirmed' && kind !== 'changed') this.enqueue('push', { userId, notice });
  }

  /**
   * Tries something that may turn out to be impossible. If it fails in an
   * `expected` way, it is as if it never happened, and the rest goes on.
   */
  async attempt<T>(work: () => Promise<T>, expected: (error: unknown) => boolean): Promise<T | null> {
    const lists = [this.ledger, this.events, this.notices, this.jobs];
    const before = lists.map((l) => l.length);
    await this.query('SAVEPOINT attempt');
    try {
      return await work();
    } catch (error) {
      if (!expected(error)) throw error;
      await this.query('ROLLBACK TO SAVEPOINT attempt');
      lists.forEach((l, i) => (l.length = before[i]!));
      return null;
    }
  }

  /** Whether there is anything for the worker. */
  get left(): boolean {
    return this.events.length + this.jobs.length > 0;
  }

  async flush(): Promise<void> {
    const lists = [this.ledger, this.events, this.notices, this.jobs];
    if (lists.every((l) => l.length === 0)) return;
    await this.query(
      `WITH money AS (
         INSERT INTO ledger (entry, account, amount, currency, reservation_id, memo)
         SELECT * FROM jsonb_to_recordset($1) AS x(entry text, account text, amount bigint, currency text, reservation_id text, memo text)
       ), live AS (
         INSERT INTO outbox (channel, event) SELECT * FROM jsonb_to_recordset($2) AS x(channel text, event jsonb)
       ), told AS (
         INSERT INTO notices (id, user_id, kind, venue_id, venue_name, reservation_id, created_at, title)
         SELECT * FROM jsonb_to_recordset($3) AS x(id text, user_id text, kind text, venue_id text, venue_name text, reservation_id text, created_at timestamptz, title text)
       )
       INSERT INTO jobs (kind, payload, run_at) SELECT * FROM jsonb_to_recordset($4) AS x(kind text, payload jsonb, run_at timestamptz)`,
      lists.map((l) => JSON.stringify(l)));
  }
}

const RETRY = new Set(['40001', '40P01']);

const waiting = new WeakMap<pg.Pool, () => void>();
/** When the worker runs in this same process it need not go and look: it hears about new work as soon as it is stored. */
export const onWork = (pool: pg.Pool, wake: () => void): void => void waiting.set(pool, wake);

/** Runs `work` in a transaction. Deadlocks and serialization failures are tried again; everything else is not. */
export async function transaction<T>(pool: pg.Pool, work: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    let broken: Error | undefined;
    try {
      await client.query('BEGIN');
      const tx = new Tx(client);
      const result = await work(tx);
      await tx.flush();
      await client.query('COMMIT');
      if (tx.left) waiting.get(pool)?.();
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch((e: Error) => (broken = e));
      if (attempt < 4 && RETRY.has((error as { code?: string }).code ?? '')) continue;
      throw error;
    } finally {
      client.release(broken);
    }
  }
}
