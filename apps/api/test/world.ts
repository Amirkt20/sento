import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { inject } from 'vitest';
import { toInstant, type Market, type GuestReservation, type Session, type Venue } from '@sento/core';
import { MARKETS, marketById, sampleVenues } from '@sento/seed';
import { makeApp } from '../src/app.ts';
import { readConfig } from '../src/config.ts';
import type { Mail, Mailer } from '../src/mail.ts';
import { complete } from '../src/prepare.ts';
import { relayOutbox } from '../src/outbox.ts';
import { FakePayments } from '../src/payments.ts';
import { makeServices, type Services } from '../src/services.ts';
import { transaction } from '../src/tx.ts';
import { Worker } from '../src/worker.ts';
import { databaseUrl } from './global-setup.ts';

/** A Friday in January, two in the afternoon in Amsterdam. */
export const FRIDAY = '2027-01-08';
export const nl = marketById('nl');
export const DAM = { lat: 52.3731, lng: 4.8926 };
/** Somewhere else: another region, currency, clock and drinking age. We are not open there, but these tests are. */
export const abroad: Market = {
  id: 'ny', name: 'New York', country: 'US', timeZone: 'America/New_York', currency: 'USD', region: 'us', center: { lat: 40.7246, lng: -73.9966 }, drinkingAge: 21,
};
/** A sample venue as if it stood there. */
const moved = (v: Venue, id: string, name: string): Venue => ({ ...JSON.parse(JSON.stringify(v).replaceAll(v.id, id)) as Venue, name, marketId: abroad.id, town: 'New York', location: abroad.center });
export const evening = (time: string, date = FRIDAY, market: Market = nl) => new Date(toInstant(date, time, market.timeZone)).toISOString();

export interface Answer<T> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
  cookie: string | null;
}

export class Person {
  constructor(private readonly app: FastifyInstance, readonly session: Session, readonly token: string, readonly cookie: string) {}
  get id(): string {
    return this.session.userId;
  }
  call = <T = { error: { code: string; data: Record<string, unknown> } }>(method: string, url: string, payload?: object, headers: Record<string, string> = {}) =>
    request<T>(this.app, method, url, payload, { authorization: `Bearer ${this.token}`, ...headers });
}

export async function request<T>(app: FastifyInstance, method: string, url: string, payload?: object, headers: Record<string, string> = {}): Promise<Answer<T>> {
  const r = await app.inject({ method: method as 'GET', url: `/v1${url}`, headers, ...(payload ? { payload } : {}) });
  const set = r.headers['set-cookie'];
  const cookie = (Array.isArray(set) ? set[0] : set)?.split(';')[0] ?? null;
  return { status: r.statusCode, body: (r.body ? JSON.parse(r.body) : null) as T, headers: r.headers, cookie };
}

export interface World {
  s: Services;
  app: FastifyInstance;
  worker: Worker;
  payments: FakePayments;
  mails: Mail[];
  /** Where real browsers would have been told something. */
  carried: string[];
  errors: unknown[];
  clock: { now: number; to: (iso: string) => void };
  venue: (id: string) => Venue | undefined;
  join: (name?: string, birthDate?: string | null) => Promise<Person>;
  /** Everything the worker does in one second, once. */
  tick: () => Promise<void>;
  hold: (who: Person, input?: Partial<{ venueId: string; tableId: string; startsAt: string; party: number }>) => Promise<Answer<GuestReservation & { error: { code: string } }>>;
  /** Hold and pay in one go. */
  book: (who: Person, input?: Parameters<World['hold']>[1]) => Promise<GuestReservation>;
  read: (id: string) => Promise<Record<string, unknown>>;
  /** The sum of every ledger account; money that leaves one has to arrive in another. */
  accounts: (region?: string) => Promise<Record<string, number>>;
  close: () => Promise<void>;
}

export async function makeWorld(options: { env?: Record<string, string>; venues?: string[]; owner?: Person | null } = {}): Promise<World> {
  const server = inject('postgres');
  const tag = randomBytes(5).toString('hex');
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  const names = { directory: `t_${tag}_directory`, eu: `t_${tag}_eu`, us: `t_${tag}_us` };
  await admin.query(`CREATE DATABASE ${names.directory} TEMPLATE template_directory`);
  await admin.query(`CREATE DATABASE ${names.eu} TEMPLATE template_region`);
  await admin.query(`CREATE DATABASE ${names.us} TEMPLATE template_region`);

  const config = await complete(readConfig({
    NODE_ENV: 'test', DIRECTORY_URL: databaseUrl(server, names.directory), REGION_URLS: `eu=${databaseUrl(server, names.eu)},us=${databaseUrl(server, names.us)}`,
    REDIS_URL: `${inject('redis')}/${parseInt(tag.slice(0, 2), 16) % 16}`, JWT_SECRET: 'test-secret-test-secret-test-secret', RATE_LIMIT: '100000', POOL_SIZE: '10', OPERATOR_EMAIL: 'team@example.com', OPERATOR_PASSWORD: 'a password for tests',
    ...options.env,
  }));
  const clock = { now: Date.parse(evening('14:00')), to: (iso: string) => void (clock.now = Date.parse(iso)) };
  const payments = new FakePayments();
  const carried: string[] = [];
  // Notifications go to the pretend carrier of a test. The real ones are not bothered.
  const carrier: typeof fetch = async (to, init) => (String(to).startsWith('http://127.0.0.1') ? fetch(to, init) : (carried.push(String(to)), new Response(null, { status: 201 })));
  const s = makeServices(config, { payments, now: () => clock.now, carrier });
  await s.ready();
  await s.shared.clear();
  for (const m of [...MARKETS, abroad]) {
    await s.dbs.directory.query('INSERT INTO markets (id, name, country, time_zone, currency, region, lat, lng, drinking_age) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [m.id, m.name, m.country, m.timeZone, m.currency, m.region, m.center.lat, m.center.lng, m.drinkingAge]);
  }
  const samples = sampleVenues(() => FRIDAY);
  const [grill, bar] = ['eu_rookrund', 'eu_avondrood'].map((id) => samples.find((v) => v.id === id)!) as [Venue, Venue];
  const all = [...samples, moved(grill, 'us_cinderhall', 'Cinder Hall'), moved(bar, 'us_copperrye', 'Copper & Rye')];
  const venues = all.filter((v) => (options.venues ?? ['eu_rookrund', 'eu_stilleuur', 'eu_avondrood', 'us_cinderhall', 'us_copperrye']).includes(v.id));
  for (const v of venues) await transaction(s.dbs.forId(v.id), (db) => s.venues.insert(db, v, null));

  const mails: World['mails'] = [];
  const mailer: Mailer = { send: async (mail) => void mails.push(mail) };
  const app = await makeApp(s, mailer);
  const errors: unknown[] = [];
  const worker = new Worker(s, mailer, { info: () => {}, error: (e) => void errors.push(e) });

  let guests = 0;
  const world: World = {
    s, app, worker, payments, mails, carried, errors, clock,
    venue: (id) => venues.find((v) => v.id === id),
    join: async (name = `Guest ${++guests}`, birthDate = '1990-05-05') => {
      // Straight into the database: hashing a password on purpose takes a while.
      const { rows } = await s.dbs.directory.query<{ id: string }>(
        `INSERT INTO users (id, email, google_sub, birth_date, profile) VALUES ('u_' || substr(md5(random()::text), 1, 20), $1::text, md5($1::text), $2, $3) RETURNING id`,
        [`${name.toLowerCase().replaceAll(' ', '.')}.${randomBytes(3).toString('hex')}@example.com`, birthDate,
          { name, tastes: ['steak'], drinks: [], moods: [], diets: ['nut_free'], drinksAlcohol: true, marketId: 'nl', home: DAM, homeLabel: 'Centrum, Amsterdam', onboarded: true }]);
      const signedIn = await s.users.start(await s.users.byId(rows[0]!.id));
      return new Person(app, signedIn.session, signedIn.accessToken, `sento_session=${signedIn.refreshToken}`);
    },
    tick: async () => {
      for (const pool of s.dbs.regions.values()) {
        await s.bookings.expireHolds(pool);
        await s.bookings.closeForgotten(pool);
        while (await worker.runJobs(pool)) { /* until nothing is waiting */ }
        await relayOutbox(pool, s.channels, s.cache);
      }
    },
    hold: (who, { venueId = 'eu_rookrund', party = 2, startsAt = evening('19:00'), tableId } = {}) =>
      who.call('POST', '/reservations', { venueId, party, startsAt, tableId: tableId ?? tableFor(world.venue(venueId), party) }),
    book: async (who, input) => {
      const held = await world.hold(who, input);
      if (held.status !== 200) throw new Error(`Hold failed: ${JSON.stringify(held.body)}`);
      const paid = await who.call<{ reservation: GuestReservation }>('POST', `/reservations/${held.body.id}/pay`, {});
      if (paid.status !== 200) throw new Error(`Pay failed: ${JSON.stringify(paid.body)}`);
      return paid.body.reservation;
    },
    read: async (id) => (await s.dbs.forId(id).query('SELECT * FROM reservations WHERE id = $1', [id])).rows[0] as Record<string, unknown>,
    accounts: async (region = 'eu') => {
      const { rows } = await s.dbs.region(region).query<{ account: string; total: number }>('SELECT account, sum(amount)::bigint AS total FROM ledger GROUP BY account');
      return Object.fromEntries(rows.map((r) => [r.account, r.total]));
    },
    close: async () => {
      await app.close();
      await s.close();
      for (const name of Object.values(names)) await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    },
  };
  return world;
}

/** The first bookable table that takes this many. */
export function tableFor(venue: Venue | undefined, party: number, skip = 0): string {
  const fitting = venue?.floors.flatMap((f) => f.tables).filter((t) => t.bookable && t.seats >= party && t.minParty <= party);
  return fitting?.[skip]?.id ?? 'eu_no_table';
}

/** Whoever runs the site. */
export async function makeOperator(world: World): Promise<Person> {
  const { config, users } = world.s;
  const signedIn = await users.start(await users.makeOperator(config.OPERATOR_EMAIL!, config.OPERATOR_PASSWORD!));
  return new Person(world.app, signedIn.session, signedIn.accessToken, `sento_session=${signedIn.refreshToken}`);
}

export async function makeOwner(world: World, venueId = 'eu_rookrund', role: 'owner' | 'manager' | 'host' = 'owner'): Promise<Person> {
  const person = await world.join(role === 'owner' ? 'Olivia Owner' : role === 'manager' ? 'Max Manager' : 'Hana Host');
  await world.s.dbs.forId(venueId).query('INSERT INTO venue_members (venue_id, user_id, role) VALUES ($1, $2, $3)', [venueId, person.id, role]);
  await world.s.users.joinRegion(person.id, venueId.split('_')[0]!);
  return person;
}
