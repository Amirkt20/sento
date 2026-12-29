import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { MARKETS } from '@sento/seed';
import type { Config, Settings } from './config.ts';
import { migrate } from './migrate.ts';
import { askForReports } from './payments.ts';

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

/** Secrets that nobody filled in are made by the first server that needs them, and kept in the directory for all the others. */
export async function complete(settings: Settings): Promise<Config> {
  const reports = settings.PAYMENTS === 'stripe' && !settings.STRIPE_WEBHOOK_SECRET;
  if (settings.JWT_SECRET && !reports) return { ...settings, JWT_SECRET: settings.JWT_SECRET };
  const db = new pg.Client({ connectionString: settings.DIRECTORY_URL });
  await db.connect();
  const kept = async (name: string, make: () => string | Promise<string>): Promise<string> => {
    // Two servers that start together: the second waits here, and then finds what the first one made.
    await db.query('BEGIN');
    await db.query('LOCK TABLE secrets IN EXCLUSIVE MODE');
    const { rows } = await db.query<{ value: string }>('SELECT value FROM secrets WHERE name = $1', [name]);
    const value = rows[0]?.value ?? await make();
    if (!rows[0]) await db.query('INSERT INTO secrets (name, value) VALUES ($1, $2)', [name, value]);
    await db.query('COMMIT');
    return value;
  };
  try {
    const JWT_SECRET = settings.JWT_SECRET ?? await kept('jwt', () => randomBytes(48).toString('base64'));
    if (!reports) return { ...settings, JWT_SECRET };
    const address = `${settings.WEB_ORIGIN.split(',')[0]}/v1/webhooks/payments`;
    // Stripe cannot reach this computer. Cards work without it; for a bank, run "stripe listen" and fill in what it says.
    if (/^http:\/\/(localhost|127\.)/.test(address)) return { ...settings, JWT_SECRET, STRIPE_WEBHOOK_SECRET: randomBytes(24).toString('hex') };
    // Another key or another address needs a webhook of its own.
    const which = createHash('sha256').update(`${settings.STRIPE_SECRET_KEY} ${address}`).digest('hex').slice(0, 16);
    return { ...settings, JWT_SECRET, STRIPE_WEBHOOK_SECRET: await kept(`stripe-webhook-${which}`, () => askForReports(settings, address)) };
  } finally {
    await db.end();
  }
}
