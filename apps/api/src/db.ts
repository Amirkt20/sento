import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { SentoError } from '@sento/core';
import type { Config } from './config.ts';

// bigint as a number: amounts in cents stay exact up to 90 trillion euros.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);
// Calendar dates stay text. A Date object would shift them by the server's time zone.
pg.types.setTypeParser(pg.types.builtins.DATE, (v) => v);

export type Db = Pick<pg.PoolClient, 'query'>;

/** Every id starts with its region, so finding the right database never needs a lookup. */
export function regionOf(id: string): string {
  const at = id.indexOf('_');
  if (at < 1) throw new SentoError('not_found', 'Not an id');
  return id.slice(0, at);
}

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

/** Sorts by creation time, which keeps index pages warm, and cannot be guessed. */
export function newId(prefix: string): string {
  let time = '';
  for (let n = Date.now(), i = 0; i < 9; i++, n = Math.floor(n / 32)) time = ALPHABET[n % 32] + time;
  return `${prefix}${time}${[...randomBytes(10)].map((b) => ALPHABET[b % 32]).join('')}`;
}

/** The directory that all regions share, and one database per region. */
export class Databases {
  readonly directory: pg.Pool;
  readonly regions = new Map<string, pg.Pool>();
  private readonly asides = new Map<string, pg.Pool>();

  constructor(config: Pick<Config, 'DIRECTORY_URL' | 'regions' | 'POOL_SIZE'>) {
    const pool = (connectionString: string, max = config.POOL_SIZE) => {
      const p = new pg.Pool({
        connectionString, max, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000,
        // A query that runs this long is a bug or an attack; do not let it hold a connection.
        statement_timeout: 10_000, idle_in_transaction_session_timeout: 15_000,
      });
      // An idle connection that the server drops is replaced on next use; without a listener it would end the process.
      p.on('error', () => {});
      return p;
    };
    this.directory = pool(config.DIRECTORY_URL);
    for (const [name, url] of config.regions) {
      this.regions.set(name, pool(url));
      this.asides.set(name, pool(url, 2));
    }
  }

  region(name: string): pg.Pool {
    const p = this.regions.get(name);
    if (!p) throw new SentoError('not_found', 'No such region');
    return p;
  }

  /** Whether this could be an id of ours. */
  owns(id: string): boolean {
    return this.regions.has(id.split('_')[0]!);
  }

  forId(id: string): pg.Pool {
    return this.region(regionOf(id));
  }

  /**
   * For what somebody may have to look up in the middle of a transaction, such as the rules of a venue. They hold a
   * connection while they wait for it. If that came from the same pool, and everybody in there was waiting for the
   * same thing, nobody would ever let go of one.
   */
  aside(id: string): pg.Pool {
    return this.asides.get(regionOf(id)) ?? this.forId(id);
  }

  /**
   * Asks several regions and leaves out the ones that do not answer. For extras
   * like notices; never for a list where a missing row would look like a lost booking.
   */
  async reachable<T>(names: readonly string[], ask: (db: pg.Pool) => Promise<T>): Promise<T[]> {
    const parts = await Promise.allSettled(names.map((n) => ask(this.region(n))));
    return parts.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : []));
  }

  async close(): Promise<void> {
    await Promise.all([this.directory, ...this.regions.values(), ...this.asides.values()].map((p) => p.end()));
  }
}

export const isConflict = (error: unknown, constraint: string): boolean => {
  const e = error as { code?: string; constraint?: string };
  return (e.code === '23P01' || e.code === '23505') && e.constraint === constraint;
};
