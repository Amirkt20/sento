import autocannon from 'autocannon';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { addDays, businessDate, toInstant, type GuestReservation, type Venue } from '@sento/core';
import { MARKETS, sampleReservations, sampleVenues } from '@sento/seed';
import { readConfig } from '../src/config.ts';
import { complete } from '../src/prepare.ts';
import { makeServices } from '../src/services.ts';
import { transaction } from '../src/tx.ts';
import { startBackEnd } from './back-end.ts';

// How much one server takes. Starts the production build with databases of its
// own, fills a market with venues, then asks for the three things people do most:
// look at the list, look at a floor, take a table. The last columns say how many milliseconds of
// a processor one request takes in each part. That is what docs/COSTS.md reckons with.
//
//   npm run load -- --venues 1500 --seconds 15 --connections 50
//
// With --sizes it also says how much room the bookings take in the database.
// With --url it measures a server that is already running, whose .env is in the
// main folder. That one needs RATE_LIMIT=1000000 and no SMTP_URL.

const option = (name: string, fallback: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1]! : fallback;
};
const wanted = Number(option('venues', '1500'));
const seconds = Number(option('seconds', '15'));
const connections = Number(option('connections', '50'));
/** "list" or "booking" to measure one thing. */
const only = option('only', 'all');

const given = option('url', '');
if (given) process.loadEnvFile('../../.env');
const own = given ? null : await startBackEnd({
  production: true,
  env: { NODE_ENV: 'production', PORT: '4100', WEB_ORIGIN: 'http://localhost', PAYMENTS: 'fake', ALLOW_FAKE_PAYMENTS: 'yes', SMTP_URL: '', RATE_LIMIT: '1000000', AUTH_RATE_LIMIT: '1000000' },
});
const base = given || `http://localhost:${own!.env.PORT}`;

const s = makeServices(await complete(readConfig(own?.env)));
await s.ready();
const market = MARKETS[0]!;
/** One busy city is harder than a whole country: everybody wants the same few streets. */
const city = { lat: 52.3702, lng: 4.8952 };
const pool = s.dbs.region(market.region);
const day = addDays(businessDate(Date.now(), market.timeZone), 3);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

/** Copies of the sample venues, scattered over the city the way restaurants are: dense in the middle, thin at the edge. */
async function crowd(): Promise<Venue[]> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*) AS n FROM venues WHERE id LIKE 'eu_load%'`);
  const originals = sampleVenues(() => day).filter((v) => v.marketId === market.id);
  const all: Venue[] = [];
  for (let i = 0; i < wanted; i++) {
    const v = originals[i % originals.length]!;
    const [distance, angle] = [Math.abs(gaussian()) * 0.022, Math.random() * 2 * Math.PI];
    const id = `eu_load${i}`;
    all.push({
      ...v, id, name: `${v.name} ${i}`, location: { lat: city.lat + Math.sin(angle) * distance, lng: city.lng + (Math.cos(angle) * distance) / 0.61 },
      floors: v.floors.map(({ joined: _, ...f }, k) => ({ ...f, id: `${id}_f${k}`, tables: f.tables.map((t, j) => ({ ...t, id: `${id}_t${k}_${j}` })) })),
    });
  }
  for (let i = rows[0]!.n; i < all.length; i += 50) {
    await transaction(pool, async (db) => {
      for (const v of all.slice(i, i + 50)) {
        await s.venues.insert(db, v, null);
        const list = sampleReservations(v, market, day);
        await db.query(
          `INSERT INTO reservations (id, code, venue_id, table_id, table_label, guest_name, party, service, business_date, starts_at, during, source, status, currency)
           SELECT x.id, x.code, $1, x."tableId", x."tableLabel", x."guestName", x.party, x.service, $2, x."startsAt", tstzrange(x."startsAt", x."endsAt"), 'app', 'confirmed', 'EUR'
             FROM jsonb_to_recordset($3) AS x(id text, code text, "tableId" text, "tableLabel" text, "guestName" text, party smallint, service text, "startsAt" timestamptz, "endsAt" timestamptz)
           ON CONFLICT DO NOTHING`, [v.id, day, JSON.stringify(list)]);
      }
    });
  }
  await pool.query('ANALYZE');
  await s.shared.clear();
  console.log(`venues: ${all.length}, bookings on the day: ${(await pool.query<{ n: number }>('SELECT count(*) AS n FROM reservations WHERE business_date = $1', [day])).rows[0]!.n}`);
  return (await pool.query<{ id: string }>(`SELECT id FROM venues WHERE id LIKE 'eu_load%'`)).rows.map((r) => all.find((v) => v.id === r.id)!).filter(Boolean);
}

function gaussian(): number {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}

async function people(count: number): Promise<{ id: string; token: string }[]> {
  const tag = randomBytes(4).toString('hex');
  const profile = { name: 'Load Test', tastes: ['steak', 'sushi'], drinks: ['wine'], moods: [], diets: [], drinksAlcohol: true, marketId: market.id, home: city, homeLabel: 'Centrum, Amsterdam', onboarded: true };
  await s.dbs.directory.query(
    `INSERT INTO users (id, email, password_hash, birth_date, profile) SELECT 'u_' || $1 || i, 'load.' || $1 || '.' || i || '@example.com', 'none', '1990-01-01', $2 FROM generate_series(1, $3) i`, [tag, profile, count]);
  return Promise.all(Array.from({ length: count }, async (_, i) => {
    const id = `u_${tag}${i + 1}`;
    return { id, token: (await s.users.start(await s.users.byId(id))).accessToken };
  }));
}

const PARTS = { api: 'main.mjs api', worker: 'main.mjs worker', database: 'postgres', redis: 'redis' };
type Work = Record<keyof typeof PARTS, number>;
/** How long each part has kept a processor busy until now, in milliseconds. Linux keeps count of that. */
function work(): Work | null {
  if (!own || !existsSync('/proc/self/stat')) return null;
  const sum: Work = { api: 0, worker: 0, database: 0, redis: 0 };
  for (const pid of readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    try {
      const command = readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ');
      const part = (Object.keys(PARTS) as (keyof Work)[]).find((k) => command.includes(PARTS[k]));
      // Its own time, and that of what it started and has ended since: Postgres has a process for each connection.
      const ticks = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1]!.split(' ').slice(11, 15).map(Number);
      if (part) sum[part] += ticks.reduce((a, b) => a + b, 0) * 10;
    } catch { /* it has just ended */ }
  }
  return sum;
}
/** The work behind one request, or behind one table. */
const each = (before: Work | null, count: number): Partial<Work> => {
  const now = work();
  return before && now ? Object.fromEntries((Object.keys(PARTS) as (keyof Work)[]).map((k) => [k, Math.round(((now[k] - before[k]) / count) * 100) / 100])) : {};
};

type Line = { what: string; perSecond: number; p50: number; p97: number; p99: number; failed: number } & Partial<Work>;
const lines: Line[] = [];

async function shoot(what: string, requests: autocannon.Request[]): Promise<void> {
  await autocannon({ url: base, connections: 10, duration: 3, requests }); // warm up
  const before = work();
  const r = await autocannon({ url: base, connections, duration: seconds, requests });
  lines.push({ what, perSecond: Math.round(r.requests.average), p50: r.latency.p50, p97: r.latency.p97_5, p99: r.latency.p99, failed: r.non2xx + r.errors, ...each(before, r.requests.total) });
}

const venues = await crowd();
const guests = await people(400);
const auth = (g: { token: string }) => ({ authorization: `Bearer ${g.token}`, 'content-type': 'application/json', 'accept-encoding': 'br, gzip' });

if (only !== 'booking') await shoot('list of places near me', Array.from({ length: 300 }, () => ({
  method: 'POST' as const, path: '/v1/discover', headers: auth(pick(guests)),
  body: JSON.stringify({
    marketId: market.id, near: { lat: city.lat + gaussian() * 0.012, lng: city.lng + gaussian() * 0.018 }, kind: Math.random() < 0.75 ? 'restaurant' : 'bar',
    date: day, time: pick(['18:00', '18:30', '19:00', '19:30', '20:00', '20:30']), party: pick([2, 2, 2, 3, 4, 4, 5, 6]), sort: 'match',
  }),
})));
if (only === 'all') await shoot('floor plan, any venue', Array.from({ length: 300 }, () => ({ method: 'GET' as const, path: `/v1/venues/${pick(venues).id}/floor?date=${day}`, headers: auth(pick(guests)) })));
if (only === 'all') await shoot('floor plan, one venue everybody wants', [{ method: 'GET', path: `/v1/venues/${venues[0]!.id}/floor?date=${day}`, headers: auth(guests[0]!) }]);

// Booking: everybody holds a table and pays. A quarter of them cancel again.
const took: number[] = [];
const outcome = { booked: 0, taken: 0, other: 0 };
const surprises = new Map<string, number>();
const surprise = (what: string, r: { status: number; body: unknown }) => {
  outcome.other++;
  const key = `${what}: ${r.status} ${JSON.stringify((r.body as { error?: unknown }).error)}`;
  surprises.set(key, (surprises.get(key) ?? 0) + 1);
};
const until = Date.now() + seconds * 1000;
const began = Date.now();
const idle = work();
await Promise.all(Array.from({ length: connections }, async (_, connection) => {
  // Each connection has guests of its own, and takes them in turn: nobody may hold more than thirty tables a minute.
  const own = guests.filter((_g, i) => i % connections === connection);
  let turn = 0;
  let g = own[0]!;
  const send = async <T>(path: string, body: object) => {
    const at = performance.now();
    const r = await fetch(`${base}/v1${path}`, { method: 'POST', headers: auth(g), body: JSON.stringify(body) });
    took.push(performance.now() - at);
    return { status: r.status, body: await r.json() as T };
  };
  while (Date.now() < until) {
    g = own[turn++ % own.length]!;
    const venue = pick(venues);
    const service = venue.services.find((x) => x.enabled && x.key !== 'breakfast' && x.key !== 'lunch') ?? venue.services[0]!;
    const table = pick(venue.floors.flatMap((f) => f.tables).filter((t) => t.bookable));
    const startsAt = toInstant(addDays(day, Math.floor(Math.random() * 20)), service.opens, market.timeZone) + Math.floor(Math.random() * 8) * 1_800_000;
    const held = await send<GuestReservation>('/reservations', { venueId: venue.id, tableId: table.id, startsAt: new Date(startsAt).toISOString(), party: table.minParty });
    if (held.status !== 200) {
      if (held.status === 409 || held.status === 400) outcome.taken++;
      else surprise('hold', held);
      continue;
    }
    const paid = await send(`/reservations/${held.body.id}/pay`, {});
    if (paid.status === 200) outcome.booked++;
    else surprise('pay', paid);
    if (Math.random() < 0.25) await send(`/reservations/${held.body.id}/cancel`, {});
  }
}));
const elapsed = (Date.now() - began) / 1000;
const perTable = each(idle, outcome.booked);
took.sort((a, b) => a - b);
const at = (q: number) => Math.round(took[Math.floor(took.length * q)]!);
lines.push({ what: 'hold, pay, cancel (requests)', perSecond: Math.round(took.length / elapsed), p50: at(0.5), p97: at(0.975), p99: at(0.99), failed: outcome.other });

const overlaps = await pool.query<{ n: number }>(
  `SELECT count(*) AS n FROM reservations a JOIN reservations b ON a.table_id = b.table_id AND a.id < b.id AND a.during && b.during
    WHERE a.status IN ('held', 'confirmed', 'seated') AND b.status IN ('held', 'confirmed', 'seated')`);
const books = await pool.query<{ total: number }>('SELECT COALESCE(sum(amount), 0)::bigint AS total FROM ledger');

console.table(lines);
if (perTable.api) console.log(`one table, from hold to paid: ${Object.entries(perTable).map(([part, ms]) => `${part} ${ms}`).join(', ')} ms of a processor`);
for (const [what, n] of surprises) console.log(`${n} times ${what}`);
console.log(`tables booked: ${outcome.booked} (${Math.round(outcome.booked / elapsed)} a second), lost to somebody faster or a time without service: ${outcome.taken}`);
console.log(`tables with two parties: ${overlaps.rows[0]!.n}   ledger adds up to: ${books.rows[0]!.total}`);
if (process.argv.includes('--sizes')) {
  const { rows } = await pool.query<{ name: string; kb: number; rows: number }>(`SELECT relname AS name, round(pg_total_relation_size(c.oid) / 1024.0)::int AS kb, reltuples::int AS rows FROM pg_class c WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace ORDER BY 2 DESC LIMIT 14`);
  console.table(rows);
}
await s.close();
await own?.stop();
