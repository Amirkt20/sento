import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DiscoverResult, Floor, FloorDay, GuestReservation, Invitation, Notice, Reservation, Venue, VenueInsights } from '@sento/core';
import { DAM, evening, FRIDAY, makeOwner, makeWorld, request, type Person, type World } from './world.ts';

// Tables next to each other that one group can have. In the sample grill, 11 has four chairs and 12 has six.
let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterAll(() => w.close());
const wipe = () => w.s.dbs.region('eu').query('TRUNCATE claims, reservations, payments, ledger, waitlist, notices, outbox, jobs, idempotency, reviews');
beforeEach(async () => {
  await wipe();
  w.payments.refunds.length = 0;
  w.clock.to(evening('14:00'));
});

const [GRILL, T11, T12, BOTH] = ['eu_rookrund', 'eu_rookrund_t11', 'eu_rookrund_t12', 'eu_rookrund_j11-12'];
const at = `/partner/venues/${GRILL}`;
const claimed = async () => (await w.s.dbs.region('eu').query<{ table_id: string }>('SELECT table_id FROM claims ORDER BY table_id')).rows.map((r) => r.table_id);
const group = (who: Person, party = 9, startsAt = evening('19:00')) => w.book(who, { tableId: BOTH, party, startsAt });
const news = async (p: Person) => (await p.call<Notice[]>('GET', '/notices')).body.map((n) => n.kind);

describe('tables that go together', () => {
  it('are one booking for a group, and two tables that nobody else can have', async () => {
    const [host, other] = [await w.join('Gina Group'), await w.join()];
    const r = await group(host);
    expect(r).toMatchObject({ tableId: BOTH, tableLabel: '11+12', parts: [T11, T12], party: 9, depositAmount: 9 * 1500 });
    expect(await claimed()).toEqual([T11, T12]);
    for (const [tableId, party] of [[T11, 2], [T12, 5], [BOTH, 8]] as const) expect((await w.hold(other, { tableId, party, startsAt: evening('20:00') })).body.error.code).toBe('table_taken');
    // Later that evening both are there again, apart.
    expect((await w.hold(other, { tableId: T12, party: 5, startsAt: evening('21:00') })).status).toBe(200);
    // Guests see them taken, and no name.
    const floor = (await other.call<FloorDay>('GET', `/venues/${GRILL}/floor?date=${FRIDAY}`)).body;
    expect(floor.floors[0]!.joined).toContainEqual({ id: BOTH, tables: [T11, T12], seats: 10, minParty: 8 });
    expect(floor.claims.filter((c) => c.state === 'booked').map((c) => c.tableId).sort()).toEqual([T11, T12]);
    expect(JSON.stringify(floor)).not.toContain('Gina');
    // Friends choose from ten chairs.
    const { invite } = (await host.call<GuestReservation>('POST', `/reservations/${r.id}/invite`)).body;
    const friend = { 'x-friend': 'a-key-that-stays-on-this-phone' };
    const answer = await request<Invitation>(w.app, 'PUT', `/join/${invite}`, { name: 'Tenth', coming: true, diets: [], seat: 9 }, friend);
    expect(answer.body).toMatchObject({ table: { label: '11+12', seats: 10 }, mine: { seat: 9 } });
    await host.call('POST', `/reservations/${r.id}/cancel`);
    expect(await claimed()).toEqual([T12]);
  });

  it('are only for a group that is big enough, and only when each of them is free', async () => {
    const [a, b] = [await w.join(), await w.join()];
    expect((await w.hold(a, { tableId: BOTH, party: 7 })).body.error.code).toBe('invalid');
    expect((await w.hold(a, { tableId: BOTH, party: 11 })).body.error.code).toBe('invalid');
    const find = async (party: number) => (await b.call<DiscoverResult>('POST', '/discover', { marketId: 'nl', near: DAM, kind: 'restaurant', date: FRIDAY, time: '19:00', party, sort: 'near', name: 'Rook' })).body.cards.map((v) => v.openings.find((o) => o.at === Date.parse(evening('19:00')))?.free);
    expect(await find(9)).toEqual([1]);
    await w.book(a, { tableId: T11 });
    expect((await w.hold(b, { tableId: BOTH, party: 9 })).body.error.code).toBe('table_taken');
    // The list may be a few seconds old.
    await expect.poll(async () => (await find(9))[0], { timeout: 6000, interval: 500 }).toBeUndefined();
  });

  it('never seat two parties, however many people want one, the other or both', async () => {
    const people = await Promise.all(Array.from({ length: 36 }, () => w.join()));
    await Promise.all(people.map(async (p, i) => {
      for (let round = 0; round < 4; round++) {
        const [tableId, party] = ([[T11, 4], [T12, 6], [BOTH, 9]] as const)[(i + round) % 3]!;
        const held = await w.hold(p, { tableId, party, startsAt: evening(['18:00', '18:30', '19:30', '20:30'][(i * 5 + round) % 4]!) });
        expect([200, 409]).toContain(held.status);
        if (held.status === 200) await p.call('POST', `/reservations/${held.body.id}/${round % 2 ? 'pay' : 'cancel'}`, {});
      }
    }));
    const { rows } = await w.s.dbs.region('eu').query<{ n: number }>(
      `SELECT count(*)::int AS n FROM reservations a JOIN reservations b ON a.id < b.id AND a.during && b.during AND COALESCE(a.parts, ARRAY[a.table_id]) && COALESCE(b.parts, ARRAY[b.table_id])
        WHERE a.status IN ('held', 'confirmed', 'seated') AND b.status IN ('held', 'confirmed', 'seated')`);
    expect(rows[0]!.n).toBe(0);
    // What the database keeps about tables is what the bookings say.
    const { rows: [same] } = await w.s.dbs.region('eu').query<{ ok: boolean }>(
      `SELECT (SELECT COALESCE(array_agg(reservation_id || table_id || during::text ORDER BY reservation_id, table_id), '{}') FROM claims)
            = (SELECT COALESCE(array_agg(id || t || during::text ORDER BY id, t), '{}') FROM reservations, unnest(COALESCE(parts, ARRAY[table_id])) t WHERE status IN ('held', 'confirmed', 'seated')) AS ok`);
    expect(same!.ok).toBe(true);
  });

  it('go to whoever is waiting: the group first, and otherwise people for each table', async () => {
    const [group9, small, big, first] = [await w.join(), await w.join(), await w.join(), await w.join()];
    const wait = (p: Person, party: number) => p.call('POST', '/waitlist', { venueId: GRILL, date: FRIDAY, service: 'dinner', party });
    let r = await group(first);
    await wait(small, 3);
    await wait(group9, 10);
    await first.call('POST', `/reservations/${r.id}/cancel`);
    expect([await news(group9), await news(small)]).toEqual([['table_opened'], []]);
    // The group lets it go. Now there is one table for the three, and the other for six.
    await wait(big, 6);
    const held = (await group9.call<GuestReservation[]>('GET', '/reservations')).body[0]!;
    await group9.call('POST', `/reservations/${held.id}/cancel`);
    expect([await news(small), await news(big)]).toEqual([['table_opened'], ['table_opened']]);
    expect((await small.call<GuestReservation[]>('GET', '/reservations')).body[0]).toMatchObject({ tableId: T11, status: 'held' });
    // And the other way round: two parties leave, and the last one makes room for ten.
    await wipe();
    const [one, two] = [await w.book(small, { tableId: T11, party: 4 }), await w.book(big, { tableId: T12, party: 6 })];
    await wait(group9, 10);
    await small.call('POST', `/reservations/${one.id}/cancel`);
    expect(await news(group9)).toEqual([]);
    await big.call('POST', `/reservations/${two.id}/cancel`);
    expect(await news(group9)).toEqual(['table_opened']);
    r = (await group9.call<GuestReservation[]>('GET', '/reservations')).body[0]!;
    expect(r).toMatchObject({ tableId: BOTH, status: 'held', party: 10 });
  });

  it('give the deposit back only when both have somebody again', async () => {
    const [late, a, b] = [await w.join(), await w.join(), await w.join()];
    const r = await group(late); // tonight, so the day to cancel for free has passed
    expect((await late.call<GuestReservation>('POST', `/reservations/${r.id}/cancel`)).body).toMatchObject({ status: 'passed_on', depositStatus: 'paid' });
    await w.book(a, { tableId: T11 });
    expect(await w.read(r.id)).toMatchObject({ deposit_status: 'paid' });
    await w.book(b, { tableId: T12, party: 5 });
    expect(await w.read(r.id)).toMatchObject({ deposit_status: 'refunded' });
    expect(await news(late)).toContain('deposit_returned');
  });

  it('can be left for one table, and taken from one table, by the guest and by the venue', async () => {
    const [owner, guest] = [await makeOwner(w), await w.join()];
    const [next, start] = [evening('19:00', '2027-01-15'), evening('20:00', '2027-01-15')];
    let r = await w.book(guest, { tableId: T12, party: 6, startsAt: next });
    r = (await guest.call<GuestReservation>('POST', `/reservations/${r.id}/change`, { tableId: BOTH, party: 8, startsAt: start })).body;
    expect(r).toMatchObject({ tableId: BOTH, parts: [T11, T12], party: 8 });
    expect(await claimed()).toEqual([T11, T12]);
    r = (await guest.call<GuestReservation>('POST', `/reservations/${r.id}/change`, { tableId: T12, party: 5, startsAt: start })).body;
    expect(r.parts).toBeUndefined();
    expect(await claimed()).toEqual([T12]);
    // Six people write to the venue that they are ten.
    const moved = await owner.call<Reservation>('POST', `${at}/reservations/${r.id}/move`, { tableId: BOTH });
    expect(moved.body).toMatchObject({ tableLabel: '11+12', parts: [T11, T12] });
    const byPhone = { tableId: BOTH, startsAt: next, party: 10, name: 'Mrs Vink', phone: '', note: '' };
    expect((await owner.call('POST', `${at}/reservations`, byPhone)).body.error.code).toBe('table_taken');
    await owner.call('POST', `${at}/reservations/${r.id}/call-off`);
    // The venue could not have them, so nobody gets those tables that evening.
    expect(await claimed()).toEqual([T11, T12]);
    expect((await owner.call<Reservation>('POST', `${at}/reservations`, { ...byPhone, startsAt: evening('19:00', '2027-01-16') })).body).toMatchObject({ tableLabel: '11+12', source: 'phone' });
  });

  it('are only for the group when everybody has left, and nobody else sits down while the group is there', async () => {
    const [owner, early, late] = [await makeOwner(w), await w.join(), await w.join()];
    const [one, nine, next] = [await w.book(early, { tableId: T11, party: 4, startsAt: evening('17:30') }), await group(await w.join(), 9, evening('19:30')), await w.book(late, { tableId: T12, party: 5, startsAt: evening('21:30') })];
    const seat = async (r: { code: string }) => (await owner.call<Reservation & { error?: object }>('POST', `${at}/check-in`, { code: r.code })).body;
    const leave = (r: { id: string }) => owner.call('POST', `${at}/reservations/${r.id}/bill`, { total: 90_000 });
    w.clock.to(evening('17:30'));
    expect(await seat(one)).toMatchObject({ status: 'seated' });
    w.clock.to(evening('19:35'));
    expect(await seat(nine)).toMatchObject({ error: { code: 'still_taken', data: { labels: ['11'] } } });
    await leave(one);
    expect(await seat(nine)).toMatchObject({ status: 'seated' });
    w.clock.to(evening('21:35'));
    expect(await seat(next)).toMatchObject({ error: { code: 'still_taken', data: { labels: ['11+12'] } } });
    await leave(nine);
    expect(await seat(next)).toMatchObject({ status: 'seated' });
  });

  it('count for each table in what the venue sees afterwards', async () => {
    const [owner, guest] = [await makeOwner(w), await w.join()];
    const r = await group(guest);
    w.clock.to(evening('19:05'));
    await owner.call('POST', `${at}/check-in`, { code: r.code });
    expect((await owner.call<Reservation>('POST', `${at}/reservations/${r.id}/bill`, { total: 42_000 })).body.status).toBe('completed');
    expect(await claimed()).toEqual([]);
    w.clock.to(evening('12:00', '2027-01-10'));
    expect((await owner.call<VenueInsights>('GET', `${at}/insights`)).body.byTable).toEqual({ [T11]: 1, [T12]: 1 });
  });

  it('are drawn by the owner, and fall apart with one of the tables', async () => {
    const owner = await makeOwner(w);
    const { floors } = (await owner.call<Venue>('GET', at)).body;
    const save = async (change: (f: Floor) => Floor) => owner.call<Venue>('PUT', `${at}/floors`, { floors: floors.map((f, i) => (i ? f : change(f))) });
    const three = { id: 'new-one', tables: ['eu_rookrund_t1', 'eu_rookrund_t2', 'a-new-table'], seats: 6, minParty: 5 };
    const added = await save((f) => ({ ...f, joined: [...f.joined!, three], tables: [...f.tables, { ...f.tables[2]!, id: 'a-new-table', label: '13', x: 400, y: 890 }] }));
    const mine = added.body.floors[0]!.joined!.find((j) => j.seats === 6)!;
    const fresh = added.body.floors[0]!.tables.find((t) => t.label === '13')!;
    expect(mine.tables.sort()).toEqual([fresh.id, 'eu_rookrund_t1', 'eu_rookrund_t2'].sort());
    expect(mine.id).toMatch(/^eu_t/);
    const r = await w.book(await w.join(), { tableId: mine.id, party: 6, startsAt: evening('19:00', '2027-01-15') });
    expect(r.tableLabel).toBe('1+2+13');
    // Without the new table there is no group, and somebody has booked it.
    expect((await save((f) => f)).body).toMatchObject({ error: { code: 'table_has_bookings', data: { labels: ['1+2+13'] } } });
    await owner.call('POST', `${at}/reservations/${r.id}/call-off`);
    await wipe();
    expect((await save((f) => f)).body.floors).toEqual(floors);
    // Nobody can have a group of more people than chairs, or of one table.
    expect((await save((f) => ({ ...f, joined: [{ ...f.joined![0]!, minParty: 30 }] }))).body).toMatchObject({ error: { code: 'floor_invalid' } });
    expect((await save((f) => ({ ...f, joined: [{ ...f.joined![0]!, tables: [T11, T11] }] }))).body).toMatchObject({ error: { code: 'floor_invalid' } });
    expect((await save((f) => ({ ...f, joined: [{ ...f.joined![0]!, tables: [T11, 'eu_avondrood_t1'] }] }))).body.floors[0]!.joined).toBeUndefined();
    await save((f) => f);
  });
});
