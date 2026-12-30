import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GuestReservation, ReportedVenue, Session } from '@sento/core';
import { evening, makeOperator, makeOwner, makeWorld, request, type Person, type World } from './world.ts';

// Anybody can say that something is wrong with a place. Somebody looks at it, and everybody concerned hears about it.

let w: World;
let boss: Person;
beforeAll(async () => {
  w = await makeWorld({ env: { WEB_ORIGIN: 'https://sento.test' } });
  boss = await makeOperator(w);
});
afterAll(() => w.close());

const VENUE = 'eu_rookrund';
const reported = async () => (await boss.call<ReportedVenue[]>('GET', '/operator/reports')).body;
const judge = (verdict: string, reason = '') => boss.call<ReportedVenue[] & { error: { code: string } }>('POST', `/operator/reports/${VENUE}`, { verdict, reason });
const mails = () => w.mails.splice(0).map((m) => `${m.to.replace(/\.[0-9a-f]{6}@/, '@')}: ${m.subject}`);

describe('a report', () => {
  it('comes from anybody, with or without an account, and the operator hears of it once', async () => {
    const [guest, other] = [await w.join('Noor Klaassen'), await w.join('Sam Rivers')];
    expect((await guest.call('POST', `/venues/${VENUE}/report`, { reason: 'untrue', text: 'It has no terrace.' })).status).toBe(204);
    expect((await other.call('POST', `/venues/${VENUE}/report`, { reason: 'gone', text: '' })).status).toBe(204);
    expect((await request(w.app, 'POST', `/venues/${VENUE}/report`, { reason: 'mine', text: 'That is my photo.', email: 'Lena@Example.com' })).status).toBe(204);
    // Somebody who writes again has thought of something better to say.
    expect((await guest.call('POST', `/venues/${VENUE}/report`, { reason: 'untrue', text: 'The terrace is next door.' })).status).toBe(204);
    await w.tick();
    expect(mails()).toEqual(['team@example.com: Somebody reported Rook & Rund']);
    expect(await reported()).toMatchObject([{
      id: VENUE, state: 'open', bookings: 0,
      reports: [{ reason: 'gone', text: '' }, { reason: 'mine', text: 'That is my photo.', from: 'lena@example.com' }, { reason: 'untrue', text: 'The terrace is next door.' }],
    }]);
    // It is in what they can download about themselves.
    expect((await guest.call<{ reports: object[] }>('GET', '/me/export')).body.reports).toMatchObject([{ venue: 'Rook & Rund', reason: 'untrue', text: 'The terrace is next door.' }]);
  });

  it('needs a place that is there, and words when none of the reasons fit', async () => {
    const guest = await w.join('Tom Again');
    expect((await guest.call('POST', '/venues/eu_nowhere/report', { reason: 'gone', text: '' })).body.error.code).toBe('not_found');
    expect((await guest.call('POST', `/venues/${VENUE}/report`, { reason: 'other', text: ' ' })).body.error.code).toBe('invalid');
    // One address cannot go on for ever.
    const more = await Promise.all(Array.from({ length: 10 }, () => guest.call('POST', `/venues/${VENUE}/report`, { reason: 'gone', text: '' })));
    expect(more.some((x) => x.status === 429)).toBe(true);
  });

  it('is only for the operator to read and to answer', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    for (const p of [guest, owner]) {
      expect((await p.call('GET', '/operator/reports')).status).toBe(403);
      expect((await p.call('POST', `/operator/reports/${VENUE}`, { verdict: 'fine' })).status).toBe(403);
      expect((await p.call('POST', `/operator/reports/${VENUE}/call-off`)).status).toBe(403);
    }
  });
});

describe('the operator', () => {
  it('takes a place offline: nobody new gets in, bookings stand until they are called off, and it can come back', async () => {
    const [guest, owner] = [await w.join('Kim Guest'), await makeOwner(w)];
    const [r, stays] = [await w.book(guest, { startsAt: evening('19:00', '2027-01-15') }), await w.book(await w.join(), { startsAt: evening('21:00', '2027-01-15') })];
    await w.tick();
    w.mails.length = 0;
    expect((await boss.call<{ error: { code: string } }>('POST', `/operator/reports/${VENUE}/call-off`)).body.error.code).toBe('not_allowed_now');
    const [after] = (await judge('offline', 'The number belongs to another company.')).body;
    expect(after).toMatchObject({ id: VENUE, state: 'offline', bookings: 2, reports: [] });
    expect((await judge('offline')).body.error.code).toBe('not_allowed_now');
    await w.tick();
    // Both of its owners, and everybody who had said something.
    const answered = ['lena', 'noor.klaassen', 'sam.rivers', 'tom.again'].map((x) => `${x}@example.com: What you told us about Rook & Rund`);
    expect(mails().sort()).toEqual([...answered, ...Array.from({ length: 2 }, () => 'olivia.owner@example.com: Rook & Rund is offline')].sort());

    // Guests do not find it any more, and nobody books. Its own people still see it, and know what is going on.
    expect((await guest.call('GET', `/venues/${VENUE}`)).body.error.code).toBe('not_found');
    expect((await w.hold(await w.join(), { startsAt: evening('19:00', '2027-01-16') })).body.error.code).toBe('not_found');
    expect((await owner.call<Session>('GET', '/me')).body.venues).toMatchObject([{ id: VENUE, state: 'offline' }]);
    expect((await guest.call<GuestReservation[]>('GET', '/reservations')).body).toMatchObject([{ id: r.id, status: 'confirmed' }]);

    // It never existed, so nobody should come for nothing.
    expect((await boss.call<ReportedVenue[]>('POST', `/operator/reports/${VENUE}/call-off`)).body).toMatchObject([{ state: 'offline', bookings: 0 }]);
    await w.tick();
    expect(w.payments.refunds).toHaveLength(2);
    expect(await w.read(stays.id)).toMatchObject({ status: 'cancelled', deposit_status: 'refunded' });
    expect(Object.values(await w.accounts()).reduce((a, b) => a + b, 0)).toBe(0);

    w.mails.length = 0;
    expect((await judge('online')).body).toEqual([]);
    expect((await guest.call('GET', `/venues/${VENUE}`)).status).toBe(200);
    await w.tick();
    expect(new Set(mails())).toEqual(new Set(['olivia.owner@example.com: Rook & Rund is back online']));
    expect(w.errors).toEqual([]);
  });

  it('can also find that nothing is wrong, and says so', async () => {
    const { s } = w;
    await s.reports.add(VENUE, null, { reason: 'untrue', text: 'Too expensive', email: 'jan@example.com' });
    await s.reports.add(VENUE, null, { reason: 'other', text: 'Meh' });
    await w.tick();
    w.mails.length = 0;
    expect((await judge('fine')).body).toEqual([]);
    await w.tick();
    expect(mails()).toEqual(['jan@example.com: What you told us about Rook & Rund']);
    // Whoever leaves takes their address along.
    const guest = await w.join();
    await s.reports.add(VENUE, await s.users.byId(guest.id), { reason: 'gone', text: 'Really' });
    expect((await guest.call('DELETE', '/me')).status).toBe(204);
    expect((await reported())[0]!.reports).toMatchObject([{ text: 'Really', from: null }]);
  });
});
