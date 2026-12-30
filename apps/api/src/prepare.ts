import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { MARKETS } from '@sento/seed';
import { siteOf, type Config, type Settings } from './config.ts';
import { migrate } from './migrate.ts';
import { askForReports, introduce, REPORTS, waysToPay } from './payments.ts';
import { makePushKey } from './push.ts';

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

/**
 * What nobody filled in. Secrets are made by the first server that needs them, and kept in the directory for all the
 * others. Stripe hears about this site: where to report payments, which ways to pay to offer, and its address.
 */
export async function complete(settings: Settings, warn: (line: string) => void = () => {}): Promise<Config> {
  const stripe = settings.PAYMENTS === 'stripe';
  if (settings.JWT_SECRET && settings.PUSH_KEY && !stripe) return { ...settings, JWT_SECRET: settings.JWT_SECRET, PUSH_KEY: settings.PUSH_KEY };
  const db = new pg.Client({ connectionString: settings.DIRECTORY_URL });
  await db.connect();
  /** Two servers that start together: the second waits here, and then finds what the first one made. */
  const alone = async <T>(work: () => Promise<T>): Promise<T> => {
    await db.query('BEGIN');
    try {
      await db.query('LOCK TABLE secrets IN EXCLUSIVE MODE');
      const done = await work();
      await db.query('COMMIT');
      return done;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    }
  };
  const kept = (name: string, make: () => string | Promise<string>): Promise<string> => alone(async () => {
    const { rows } = await db.query<{ value: string }>('SELECT value FROM secrets WHERE name = $1', [name]);
    const value = rows[0]?.value ?? await make();
    if (!rows[0]) await db.query('INSERT INTO secrets (name, value) VALUES ($1, $2)', [name, value]);
    return value;
  });
  /** Nice to have. The site opens without it. */
  const ifPossible = <T>(work: Promise<T>, without: string): Promise<T | undefined> => work.catch((error: Error) => void warn(`${without}: ${error.message}`));
  try {
    const config: Config = { ...settings, JWT_SECRET: settings.JWT_SECRET ?? await kept('jwt', () => randomBytes(48).toString('base64')), PUSH_KEY: settings.PUSH_KEY ?? await kept('push', makePushKey) };
    if (!stripe) return config;
    const { origin, hostname } = new URL(siteOf(settings));
    // Stripe cannot reach this computer. Cards work without it; for a bank, run "stripe listen" and fill in what it says.
    const here = hostname === 'localhost' || hostname.startsWith('127.');
    const address = `${origin}/v1/webhooks/payments`;
    // Another key, another address or other reports need a webhook of their own.
    const which = createHash('sha256').update([settings.STRIPE_SECRET_KEY, address, ...REPORTS].join(' ')).digest('hex').slice(0, 16);
    config.STRIPE_WEBHOOK_SECRET ??= here ? randomBytes(24).toString('hex') : await kept(`stripe-webhook-${which}`, () => askForReports(settings, address));
    config.STRIPE_PAYMENT_METHODS ??= await ifPossible(alone(() => waysToPay(settings)), 'The payment form offers whatever the Stripe account has switched on');
    if (!here) await ifPossible(introduce(settings, hostname), 'The payment form stays without Apple Pay and Google Pay');
    return config;
  } finally {
    await db.end();
  }
}
