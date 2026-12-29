import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DiscoverResult, GuestReservation, Session } from '@sento/core';
import { freePort, startRedis } from '../scripts/databases.ts';
import { makeApp } from '../src/app.ts';
import { makeServices, type Services } from '../src/services.ts';
import { abroad, DAM, evening, FRIDAY, makeWorld, Person, request, tableFor, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterAll(() => w.close());

const NO_MAIL = { send: async () => {} };
const until = async (done: () => boolean | Promise<boolean>) => {
  for (let i = 0; !(await done()); i++) {
    if (i > 200) throw new Error('Waited ten seconds for nothing');
    await new Promise((r) => setTimeout(r, 50));
  }
};
const nine = '2027-01-09T01:00:00Z'; // eight in the evening in New York
const discover = (marketId: string, near: { lat: number; lng: number }) => ({ marketId, near, kind: 'restaurant', date: FRIDAY, time: '20:00', party: 2, sort: 'match' });

describe('regions', () => {
  it('keeps every booking in the region of its venue, and shows a traveller all of theirs', async () => {
    const traveller = await w.join();
    const here = await w.book(traveller);
    const there = await w.book(traveller, { venueId: 'us_cinderhall', startsAt: nine });
    const count = async (region: string) => (await w.s.dbs.region(region).query('SELECT id FROM reservations')).rows.map((r) => r.id);
    expect(await count('eu')).toEqual([here.id]);
    expect(await count('us')).toEqual([there.id]);
    expect([here.currency, there.currency]).toEqual(['EUR', 'USD']);
    const mine = await traveller.call<GuestReservation[]>('GET', '/reservations');
    expect(mine.body.map((r) => r.id)).toEqual([there.id, here.id]);
  });

  it('carries on in one region while the database of another is gone', async () => {
    const guest = await w.join();
    const venue = w.venue('us_cinderhall');
    const broken = makeServices({ ...w.s.config, regions: new Map([['eu', 'postgres://sento@127.0.0.1:1/gone'], ['us', w.s.config.regions.get('us')!]]) }, { now: () => w.clock.now });
    await broken.ready();
    await broken.shared.clear();
    const app = await makeApp(broken, NO_MAIL);
    try {
      const person = new Person(app, guest.session, guest.token, guest.cookie);
      await broken.users.joinRegion(guest.id, 'eu');
      expect((await person.call('POST', '/discover', discover('nl', DAM))).status).toBe(503);
      expect((await person.call<DiscoverResult>('POST', '/discover', discover('ny', abroad.center))).body.cards.map((c) => c.id)).toEqual(['us_cinderhall']);
      expect((await person.call<GuestReservation>('POST', '/reservations', { venueId: 'us_cinderhall', tableId: tableFor(venue, 2, 1), startsAt: nine, party: 2 })).body.status).toBe('held');
      expect((await person.call<Session>('GET', '/me')).body.userId).toBe(guest.id);
      // A list with holes would look like a lost booking, so this one says it failed.
      expect((await person.call('GET', '/reservations')).status).toBe(503);
      const ready = await app.inject('/readyz');
      expect([ready.statusCode, ready.json()]).toEqual([200, { ready: true, directory: true, shared: true, regions: { eu: false, us: true } }]);
    } finally {
      await app.close();
      await broken.close();
    }
  });

  it('works without Redis, only slower', async () => {
    const guest = await w.join();
    const alone = makeServices({ ...w.s.config, REDIS_URL: 'redis://127.0.0.1:1' }, { now: () => w.clock.now });
    const app = await makeApp(alone, NO_MAIL);
    try {
      const person = new Person(app, guest.session, guest.token, guest.cookie);
      expect((await person.call<DiscoverResult>('POST', '/discover', discover('nl', DAM))).body.cards.length).toBeGreaterThan(0);
      expect((await person.call('GET', `/venues/eu_rookrund/floor?date=${FRIDAY}`)).status).toBe(200);
      expect((await person.call('POST', '/reservations', { venueId: 'eu_rookrund', tableId: tableFor(w.venue('eu_rookrund'), 2, 1), startsAt: evening('20:00'), party: 2 })).status).toBe(200);
    } finally {
      await app.close();
      await alone.close();
    }
  });
});

describe('Redis', () => {
  it('may start last: live updates and shared caches begin as soon as it is there', async () => {
    const port = await freePort();
    const [a, b] = [0, 1].map(() => makeServices({ ...w.s.config, REDIS_URL: `redis://127.0.0.1:${port}` }, { now: () => w.clock.now })) as [Services, Services];
    await Promise.all([a.ready(), b.ready()]);
    const heard: string[] = [];
    await a.channels.subscribe(['news'], (m) => void heard.push(m));
    expect(a.channels.connected).toBe(false);
    const redis = startRedis(port);
    try {
      await until(() => a.channels.connected && b.channels.connected && a.shared.redis!.status === 'ready' && b.shared.redis!.status === 'ready');
      await until(async () => {
        await b.channels.publish('news', 'hello');
        return heard.length > 0;
      });
      // What one server changes, the other forgets.
      let version = 1;
      const read = (s: Services) => s.cache.get('thing', { shared: 60, local: 60 }, async () => version);
      expect([await read(a), await read(b)]).toEqual([1, 1]);
      version = 2;
      expect(await read(a)).toBe(1);
      await b.cache.drop('thing');
      await until(async () => (await read(a)) === 2);
    } finally {
      await Promise.all([a.close(), b.close()]);
      redis.kill();
    }
  });
});

describe('the front door', () => {
  it('explains itself, hides its insides and turns nonsense away', async () => {
    const spec = await w.app.inject('/v1/openapi.json');
    expect(Object.keys(spec.json().paths).length).toBeGreaterThan(30);
    const bad = await request<{ error: { code: string } }>(w.app, 'POST', '/discover', { marketId: 'nl', near: { lat: 999, lng: 0 } });
    expect([bad.status, bad.body.error.code]).toEqual([400, 'invalid']);
    expect((await request(w.app, 'GET', `/venues/eu_rookrund/floor?date=2027-02-31`)).status).toBe(400);
    expect((await request(w.app, 'GET', '/nothing')).status).toBe(404);
    expect((await request(w.app, 'GET', `/venues/${encodeURIComponent("eu_x' OR 1=1 --")}`)).status).toBe(400);
  });

  it('lets anyone look, and hides bars from people whose age it does not know', async () => {
    const look = (kind: string) => request<DiscoverResult>(w.app, 'POST', '/discover', { ...discover('nl', DAM), kind });
    expect((await look('restaurant')).body.cards.length).toBeGreaterThan(0);
    expect((await look('bar')).body).toMatchObject({ access: 'unknown_age', cards: [] });
  });

  it('packs long answers small', async () => {
    const ask = (encoding: string) => w.app.inject({ method: 'POST', url: '/v1/discover', payload: discover('nl', DAM), headers: { 'accept-encoding': encoding } });
    const [plain, packed] = [await ask('identity'), await ask('br, gzip')];
    expect([plain.headers['content-encoding'], packed.headers['content-encoding']]).toEqual([undefined, 'br']);
    expect(packed.rawPayload.length).toBeLessThan(plain.rawPayload.length / 2);
  });

  it('slows down somebody who asks too much, and only them', async () => {
    const strict = makeServices({ ...w.s.config, RATE_LIMIT: 20 }, { now: () => w.clock.now });
    await strict.ready();
    const app = await makeApp(strict, NO_MAIL);
    try {
      const [busy, calm] = [await w.join(), await w.join()].map((p) => new Person(app, p.session, p.token, p.cookie));
      const answers = [];
      for (let i = 0; i < 25; i++) answers.push(await busy!.call('GET', '/markets'));
      expect(answers.filter((a) => a.status === 429).map((a) => a.body.error.code)).toEqual(Array(5).fill('rate_limited'));
      expect((await calm!.call('GET', '/markets')).status).toBe(200);
    } finally {
      await app.close();
      await strict.close();
    }
  });
});
