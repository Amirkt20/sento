import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DiscoverResult, Notice, Offer, SavedPlace, VenueInsights } from '@sento/core';
import { DAM, evening, FRIDAY, makeOwner, makeWorld, type Person, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterAll(() => w.close());
beforeEach(async () => {
  const db = w.s.dbs.region('eu');
  await db.query('TRUNCATE saved, notices, jobs, outbox');
  await db.query(`UPDATE venues SET told_at = NULL, state = 'open', doc = jsonb_set(doc, '{offers}', '[]')`);
  await w.s.cache.drop('venue:eu_rookrund');
  w.mails.length = 0;
  w.errors.length = 0;
  w.clock.to(evening('14:00'));
});

const save = (p: Person, venue: string, news = true) => p.call('PUT', `/saved/${venue}`, { news });
const saved = async (p: Person) => (await p.call<SavedPlace[]>('GET', '/saved')).body;
const search = (p: Person, over: object = {}) => p.call<DiscoverResult>('POST', '/discover', { marketId: 'nl', near: DAM, kind: 'restaurant', date: FRIDAY, time: '19:00', party: 2, sort: 'match', saved: true, ...over });

describe('places to find again', () => {
  it('keeps them for one guest, the latest first, and lets go again', async () => {
    const [guest, other] = [await w.join(), await w.join()];
    expect(await saved(guest)).toEqual([]);
    expect((await save(guest, 'eu_rookrund')).status).toBe(204);
    expect((await save(guest, 'eu_avondrood')).status).toBe(204);
    expect((await save(guest, 'eu_rookrund', false)).status).toBe(204); // the same place, but quiet
    expect(await saved(guest)).toEqual([{ venueId: 'eu_avondrood', news: true }, { venueId: 'eu_rookrund', news: false }]);
    expect(await saved(other)).toEqual([]);
    expect((await guest.call('DELETE', '/saved/eu_avondrood')).status).toBe(204);
    expect((await guest.call('DELETE', '/saved/eu_avondrood')).status).toBe(204);
    expect(await saved(guest)).toEqual([{ venueId: 'eu_rookrund', news: false }]);
    expect((await save(guest, 'eu_nowhere')).body.error.code).toBe('not_found');
    expect((await guest.call('PUT', '/saved/eu_rookrund', {})).body.error.code).toBe('invalid');
  });

  it('finds them wherever they are, and nothing else', async () => {
    const guest = await w.join();
    expect((await search(guest)).body).toMatchObject({ total: 0, cards: [] });
    await save(guest, 'eu_rookrund');
    await save(guest, 'eu_avondrood');
    // From the far north, where the ordinary list would never get to Amsterdam before it had found enough.
    const { cards, within } = (await search(guest, { near: { lat: 53.2194, lng: 6.5665 } })).body;
    expect([cards.map((c) => c.id), within]).toEqual([['eu_rookrund'], null]);
    expect(cards[0]!.openings.length).toBeGreaterThan(0);
    expect((await search(guest, { kind: 'bar' })).body.cards.map((c) => c.id)).toEqual(['eu_avondrood']);
    expect((await search(guest, { tastes: ['sushi'] })).body.cards).toEqual([]);
  });

  it('forgets a place that has gone offline, and has it again when it is back', async () => {
    const guest = await w.join();
    await save(guest, 'eu_rookrund');
    const db = w.s.dbs.region('eu');
    await db.query(`UPDATE venues SET state = 'offline' WHERE id = 'eu_rookrund'`);
    expect(await saved(guest)).toEqual([]);
    await db.query(`UPDATE venues SET state = 'open' WHERE id = 'eu_rookrund'`);
    expect(await saved(guest)).toHaveLength(1);
  });

  it('is in what a guest can download, and gone with their account', async () => {
    const guest = await w.join();
    await save(guest, 'eu_rookrund');
    expect((await guest.call<{ saved: SavedPlace[] }>('GET', '/me/export')).body.saved).toEqual([{ venueId: 'eu_rookrund', news: true }]);
    await guest.call('DELETE', '/me');
    expect((await w.s.dbs.region('eu').query('SELECT 1 FROM saved')).rowCount).toBe(0);
  });
});

describe('a new offer', () => {
  const offer = (title: string, over: Partial<Offer> = {}): Offer => ({ id: `o_${title.replaceAll(' ', '_')}`, kind: 'offer', title, body: 'Tonight only.', from: FRIDAY, to: '2027-01-15', services: ['dinner'], photo: null, ...over });
  const publish = (p: Person, o: Offer) => p.call('PUT', '/partner/venues/eu_rookrund/offers', o);
  const heard = async (p: Person) => (await p.call<Notice[]>('GET', '/notices')).body.map((n) => `${n.kind} ${n.title}`);
  const later = (minutes: number) => (w.clock.now += minutes * 60_000);

  it('reaches whoever saved the place, a few minutes later, and nobody by email', async () => {
    const [fan, quiet, stranger, owner] = [await w.join(), await w.join(), await w.join(), await makeOwner(w)];
    await save(fan, 'eu_rookrund');
    await save(quiet, 'eu_rookrund', false);
    await save(stranger, 'eu_avondrood');
    expect((await owner.call<VenueInsights>('GET', '/partner/venues/eu_rookrund/insights')).body.followers).toBe(1);
    expect((await publish(owner, offer('Free desert'))).status).toBe(200);
    await w.tick();
    expect(await heard(fan)).toEqual([]);
    // Still in time to put that right.
    await publish(owner, { ...offer('Free desert'), title: 'Free dessert' });
    later(6);
    await w.tick();
    await w.tick();
    expect(await heard(fan)).toEqual(['offer Free dessert']);
    expect([await heard(quiet), await heard(stranger), w.mails, w.errors]).toEqual([[], [], [], []]);
    const { rows } = await w.s.dbs.region('eu').query<{ payload: { userIds: string[] } }>(`SELECT payload FROM jobs WHERE kind = 'push'`);
    expect(rows.map((r) => r.payload.userIds)).toEqual([[fan.id]]);
    // Changing it is not news.
    await publish(owner, { ...offer('Free desert'), title: 'Free dessert and coffee' });
    later(60);
    await w.tick();
    expect(await heard(fan)).toEqual(['offer Free dessert']);
  });

  it('says it once a day, with everything that is new', async () => {
    const [fan, owner] = [await w.join(), await makeOwner(w)];
    await save(fan, 'eu_rookrund');
    await publish(owner, offer('Late table'));
    await publish(owner, offer('Wine evening', { kind: 'event' }));
    later(6);
    await w.tick();
    expect(await heard(fan)).toEqual(['offer Wine evening + Late table']);
    await publish(owner, offer('Oysters'));
    await publish(owner, offer('Only today', { to: FRIDAY }));
    await publish(owner, offer('Changed my mind'));
    await owner.call('DELETE', '/partner/venues/eu_rookrund/offers/o_Changed_my_mind');
    later(6);
    await w.tick();
    expect(await heard(fan)).toHaveLength(1);
    w.clock.to(evening('10:15', '2027-01-09'));
    await w.tick();
    expect(await heard(fan)).toEqual(['offer Oysters', 'offer Wine evening + Late table']);
  });

  it('waits until the morning, and keeps quiet when there is nothing left to tell', async () => {
    const [fan, owner] = [await w.join(), await makeOwner(w)];
    await save(fan, 'eu_rookrund');
    w.clock.to(evening('23:30'));
    await publish(owner, offer('Night owls'));
    await publish(owner, offer('Tonight', { to: FRIDAY }));
    later(60);
    await w.tick();
    expect(await heard(fan)).toEqual([]);
    w.clock.to(evening('10:01', '2027-01-09'));
    await w.tick();
    expect(await heard(fan)).toEqual(['offer Night owls']);

    await w.s.dbs.region('eu').query('TRUNCATE notices; UPDATE venues SET told_at = NULL');
    await publish(owner, offer('Never mind'));
    await owner.call('DELETE', '/partner/venues/eu_rookrund/offers/o_Never_mind');
    later(6);
    await w.tick();
    expect(await heard(fan)).toEqual([]);
    await publish(owner, offer('Too late'));
    await w.s.dbs.region('eu').query(`UPDATE venues SET state = 'offline' WHERE id = 'eu_rookrund'`);
    later(6);
    await w.tick();
    expect(await heard(fan)).toEqual([]);
  });

  it('reaches everybody exactly once, also when there are more than fit in one step', async () => {
    const [fan, owner] = [await w.join(), await makeOwner(w)];
    await save(fan, 'eu_rookrund');
    const db = w.s.dbs.region('eu');
    await db.query(`INSERT INTO saved (user_id, venue_id) SELECT 'u_crowd_' || n, 'eu_rookrund' FROM generate_series(1, 1200) n`);
    await publish(owner, offer('For the crowd'));
    later(6);
    await w.tick();
    const { rows: [n] } = await db.query<{ all: number; people: number }>(`SELECT count(*) AS all, count(DISTINCT user_id) AS people FROM notices WHERE kind = 'offer' AND title = 'For the crowd'`);
    expect(n).toEqual({ all: 1201, people: 1201 });
    expect((await db.query(`SELECT 1 FROM jobs WHERE done_at IS NULL`)).rowCount).toBe(0);
    // Their phones are told in groups as well, not one by one.
    const { rows: groups } = await db.query<{ n: number }>(`SELECT jsonb_array_length(payload->'userIds') AS n FROM jobs WHERE kind = 'push' ORDER BY id`);
    expect(groups.map((g) => g.n)).toEqual([500, 500, 201]);
  });
});
