import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SiteNumbers } from '@sento/core';
import { Numbers } from '../src/numbers.ts';
import { evening, makeOperator, makeOwner, makeWorld, type Person, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld({ env: { PLATFORM_FEE_BPS: '1000', SAMPLE_VENUES: 'yes' } });
});
afterAll(() => w.close());

describe('the numbers of the whole site', () => {
  it('count what people did, and nothing that we made up', async () => {
    const db = w.s.dbs.region('eu');
    // One of the places is a real one.
    await db.query(`UPDATE venues SET doc = doc - 'sample' WHERE id = 'eu_stilleuur'`);
    const [boss, owner, ann, bob] = [await makeOperator(w), await makeOwner(w), await w.join('Ann'), await w.join('Bob')];
    const book = (guest: Person, day: string, venueId = 'eu_rookrund') => w.book(guest, { startsAt: evening('19:00', day), venueId });
    const came = await book(ann, '2027-01-09');
    const missed = await book(bob, '2027-01-10');
    const coming = await book(ann, '2027-01-23', 'eu_stilleuur');
    const off = await book(bob, '2027-01-24');
    const invented = await book(bob, '2027-01-25');
    await bob.call('POST', `/reservations/${off.id}/cancel`);
    w.clock.to(evening('19:05', '2027-01-09'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: came.code });
    expect((await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${came.id}/bill`, { total: 9000 })).status).toBe(200);

    // The database stamps the real time on a booking. Here two were made in one week, and the others in the next.
    const made = (id: string, when: string, set = '') => db.query(`UPDATE reservations SET created_at = $2 ${set} WHERE id = $1`, [id, when]);
    await made(came.id, '2027-01-06T12:00:00Z');
    await made(missed.id, '2027-01-08T12:00:00Z', `, status = 'no_show', deposit_status = 'kept'`);
    await made(coming.id, '2027-01-12T12:00:00Z');
    await made(off.id, '2027-01-12T12:00:00Z');
    await made(invented.id, '2027-01-12T12:00:00Z', ', sample = true');
    w.clock.to(evening('12:00', '2027-01-18'));

    expect((await ann.call('GET', '/operator/numbers')).status).toBe(403);
    const { status, body } = await boss.call<SiteNumbers>('GET', '/operator/numbers');
    expect(status).toBe(200);
    expect(body.trial).toBe(true);
    expect(body.guests.all).toBe(3);
    expect(body.places).toEqual({ open: 1, waiting: 0 });
    expect(body.weeks).toHaveLength(12);
    expect(body.weeks.slice(-3)).toEqual([{ from: '2027-01-04', bookings: 2 }, { from: '2027-01-11', bookings: 1 }, { from: '2027-01-18', bookings: 0 }]);
    expect(body.evenings).toEqual({ came: 1, missed: 1, people: came.party });
    expect(body.money).toEqual([{ currency: 'EUR', deposits: came.depositAmount + missed.depositAmount + coming.depositAmount, earned: came.depositAmount / 10 }]);
    expect(body.top.map((v) => [v.id, v.bookings, v.sample])).toEqual([['eu_rookrund', 2, true], ['eu_stilleuur', 1, false]]);

    // Once the invented places are closed, what people tried there is not in the numbers any more.
    const real = await new Numbers({ dbs: w.s.dbs, cache: w.s.cache, markets: w.s.markets, now: () => w.clock.now, trial: false }).count();
    expect(real).toMatchObject({ trial: false, evenings: { came: 0, missed: 0, people: 0 }, money: [{ currency: 'EUR', deposits: coming.depositAmount, earned: 0 }], top: [{ id: 'eu_stilleuur', bookings: 1 }] });
    expect(real.weeks.slice(-3).map((x) => x.bookings)).toEqual([0, 1, 0]);
  });
});
