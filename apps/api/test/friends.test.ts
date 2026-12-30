import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Answer, GuestReservation, Invitation, VenueDay } from '@sento/core';
import { previewOf } from '../src/preview.ts';
import { evening, FRIDAY, makeOwner, makeWorld, request, tableFor, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterAll(() => w.close());
beforeEach(() => w.clock.to(evening('14:00')));

let table = 0;
/** A booked table for four and the link that goes with it. */
const invited = async () => {
  const guest = await w.join('Sam Rivers');
  const r = await w.book(guest, { party: 4, tableId: tableFor(w.venue('eu_rookrund'), 4, table++) });
  const link = (await guest.call<GuestReservation>('POST', `/reservations/${r.id}/invite`)).body.invite!;
  return { guest, r, link };
};
const key = (name: string) => ({ 'x-friend': `the-secret-on-the-phone-of-${name}` });
const look = (link: string, who = 'nobody') => request<Invitation & { error: { code: string } }>(w.app, 'GET', `/join/${link}`, undefined, key(who));
const say = (link: string, who: string, a: Partial<Answer> = {}) =>
  request<Invitation & { error: { code: string } }>(w.app, 'PUT', `/join/${link}`, { name: who, coming: true, diets: [], seat: null, ...a }, key(who));

describe('a link for friends', () => {
  it('shows them the table, and nothing about money or about who else eats what', async () => {
    const { guest, r, link } = await invited();
    expect(link).toMatch(/^eu_.{20}$/);
    expect((await guest.call<GuestReservation>('POST', `/reservations/${r.id}/invite`)).body.invite).toBe(link);
    const seen = await look(link);
    expect(seen.body).toMatchObject({ host: 'Sam', party: 4, open: true, venue: { name: 'Rook & Rund', town: 'Amsterdam' }, table: { id: r.tableId }, people: [{ id: 'host', name: 'Sam', coming: true }], mine: null });
    expect(JSON.stringify(seen.body)).not.toMatch(/deposit|code|email|diets|guestId/);
    // The same in the group chat, before anybody opens it.
    expect(await previewOf(w.s, `/join/${link}`, 'https://sento.example')).toEqual({ title: 'Sam invites you to Rook & Rund', text: 'Friday 8 January at 19:00, Oude Pijp, Amsterdam. Say whether you are coming, and pick your chair.' });
  });

  it('lets them answer without an account, take a chair, and change their mind', async () => {
    const { guest, r, link } = await invited();
    expect((await say(link, 'Noor', { seat: 1, diets: ['vegan'] })).body).toMatchObject({ mine: { name: 'Noor', seat: 1, diets: ['vegan'] } });
    expect((await say(link, 'Daan', { seat: 1 })).body.error.code).toBe('seat_taken');
    expect((await say(link, 'Daan', { seat: 2, diets: ['vegan', 'nut_free'] })).status).toBe(200);
    expect((await say(link, 'Noor', { coming: false })).body.mine).toMatchObject({ coming: false, seat: null });

    // The kitchen hears about diets. The guest who booked does not, and neither do the others.
    const mine = (await guest.call<GuestReservation[]>('GET', '/reservations')).body.find((x) => x.id === r.id)!;
    expect(mine.guests.map((g) => [g.name, g.coming, g.diets])).toEqual([['Sam', true, []], ['Noor', false, []], ['Daan', true, []]]);
    const owner = await makeOwner(w);
    const day = (await owner.call<VenueDay>('GET', `/partner/venues/eu_rookrund/day?date=${FRIDAY}`)).body;
    const theirs = day.reservations.find((x) => x.id === r.id)!;
    expect(theirs.guests.find((g) => g.name === 'Daan')!.diets).toEqual(['vegan', 'nut_free']);
    expect(theirs).not.toHaveProperty('invite');
  });

  it('is full when everybody has a place', async () => {
    const { link } = await invited();
    const answers = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => say(link, n)));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 200, 200, 409, 409]);
    expect((await look(link)).body.people.filter((p) => p.coming)).toHaveLength(4);
  });

  it('gives a chair to one person, however many tap it at once', async () => {
    const { link } = await invited();
    const answers = await Promise.all(['A', 'B', 'C'].map((n) => say(link, n, { seat: 3 })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409]);
  });

  it('leads nowhere once the booking is gone, or when somebody makes one up', async () => {
    const { guest, r, link } = await invited();
    await guest.call('POST', `/reservations/${r.id}/cancel`);
    expect((await look(link)).status).toBe(404);
    expect((await look('eu_aaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
    expect((await look('zz_aaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
    const other = await w.join();
    expect((await other.call('POST', `/reservations/${r.id}/invite`)).status).toBe(404);
  });

  it('takes no more answers when the evening is over', async () => {
    const { link } = await invited();
    w.clock.to(evening('23:59'));
    expect((await look(link)).body.open).toBe(false);
    expect((await say(link, 'Late')).body.error.code).toBe('not_allowed_now');
  });

  it('forgets the friends together with the account', async () => {
    const { guest, r, link } = await invited();
    await say(link, 'Noor', { diets: ['halal'] });
    expect((await guest.call('DELETE', '/me')).status).toBe(204);
    expect(await w.read(r.id)).toMatchObject({ guests: [], invite: null, guest_name: '' });
  });
});
