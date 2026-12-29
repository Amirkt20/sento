import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { MARKETS } from '@sento/seed';
import type { Config, Settings } from './config.ts';
import { migrate } from './migrate.ts';

// Works both from source (apps/api/src) and from the build (apps/api/dist).
const folder = (name: string) => fileURLToPath(new URL(`../migrations/${name}`, import.meta.url));

/** Brings the databases up to date. Running it again changes nothing, so every start can do it. */
export async function prepare(config: Settings, log: (line: string) => void): Promise<void> {
  await migrate(config.DIRECTORY_URL, folder('directory'), log);
  for (const [region, url] of config.regions) await migrate(url, folder('region'), (l) => log(`${region}: ${l}`));

  // The markets we are open in. Opening the next one is a row in this list and a region to put it in.
  const db = new pg.Client({ connectionString: config.DIRECTORY_URL });
  await db.connect();
  try {
    for (const m of MARKETS) {
      if (!config.regions.has(m.region)) continue;
      await db.query(
        `INSERT INTO markets (id, name, country, time_zone, currency, region, lat, lng, drinking_age) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (id) DO UPDATE SET name = $2, country = $3, time_zone = $4, currency = $5, region = $6, lat = $7, lng = $8, drinking_age = $9`,
        [m.id, m.name, m.country, m.timeZone, m.currency, m.region, m.center.lat, m.center.lng, m.drinkingAge]);
    }
  } finally {
    await db.end();
  }
}

/** Without a JWT_SECRET in the settings, every server uses the one that the first of them put in the directory. */
export async function complete(settings: Settings): Promise<Config> {
  if (settings.JWT_SECRET) return { ...settings, JWT_SECRET: settings.JWT_SECRET };
  const db = new pg.Client({ connectionString: settings.DIRECTORY_URL });
  await db.connect();
  try {
    await db.query(`INSERT INTO secrets (name, value) VALUES ('jwt', $1) ON CONFLICT DO NOTHING`, [randomBytes(48).toString('base64')]);
    const { rows } = await db.query<{ value: string }>(`SELECT value FROM secrets WHERE name = 'jwt'`);
    return { ...settings, JWT_SECRET: rows[0]!.value };
  } finally {
    await db.end();
  }
}
