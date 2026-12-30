import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GuestReservation } from '@sento/core';
import { evening, makeWorld, tableFor, type World } from './world.ts';

// More people at once than there are connections to the database.

let w: World;
beforeAll(async () => {
  w = await makeWorld({ env: { POOL_SIZE: '2' } });
});
afterAll(() => w.close());

describe('with two connections', () => {
  it('everybody gets an answer, also when the copy of the venue has just run out', async () => {
    const people = await Promise.all(Array.from({ length: 9 }, () => w.join()));
    const booked: GuestReservation[] = [];
    for (const [i, p] of people.entries()) booked.push(await w.book(p, { tableId: tableFor(w.venue('eu_rookrund'), 2, i % 3), startsAt: evening('19:30', `2027-01-${15 + Math.floor(i / 3)}`) }));
    // Every one of these holds a connection, and then wants to know the rules of the venue.
    await w.s.cache.drop('venue:eu_rookrund');
    const from = performance.now();
    const answers = await Promise.all(people.map((p, i) => p.call('POST', `/reservations/${booked[i]!.id}/${i % 2 ? 'cancel' : 'invite'}`)));
    expect(answers.map((a) => a.status)).toEqual(answers.map(() => 200));
    expect(performance.now() - from).toBeLessThan(3000);
  });
});
