import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import pg from 'pg';

/**
 * Applies the numbered .sql files a database has not seen yet, each in its own
 * transaction. The folder is part of the name, so on a small site the directory
 * and a region can share one database.
 */
export async function migrate(url: string, folder: string, log: (line: string) => void = () => {}): Promise<number> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    // Several copies may start at once during a deploy. One works, the others wait.
    await client.query(`SELECT pg_advisory_lock(hashtext('sento-migrations'))`);
    await client.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM migrations')).rows.map((r) => r.name));
    const files = (await readdir(folder)).filter((f) => f.endsWith('.sql')).sort().map((file) => ({ file, name: `${basename(folder)}/${file}` }));
    const waiting = files.filter((f) => !done.has(f.name));
    for (const { file, name } of waiting) {
      try {
        await client.query('BEGIN');
        await client.query(await readFile(join(folder, file), 'utf8'));
        await client.query('INSERT INTO migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
        log(`applied ${name}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`${name}: ${(error as Error).message}`, { cause: error });
      }
    }
    return waiting.length;
  } finally {
    await client.end();
  }
}
