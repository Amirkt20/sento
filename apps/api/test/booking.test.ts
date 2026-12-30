import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DiscoverResult, GuestReservation, Notice, Reservation, Venue, VenueDay, VenuePage } from '@sento/core';
import { DAM, evening, FRIDAY, makeOwner, makeWorld, request, tableFor, type Person, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterAll(() => w.close());

const wipe = async () => {
  for (const pool of w.s.dbs.regions.values()) {
    await pool.query('TRUNCATE claims, reservations, payments, ledger, waitlist, notices, outbox, jobs, idempotency, reviews');
  }
  w.payments.refunds.length = 0;
  w.payments.transfers.length = 0;
  w.mails.length = 0;
  w.errors.length = 0;
  w.clock.to(evening('14:00'));
};
beforeEach(wipe);

const notices = async (p: Person) => (await p.call<Notice[]>('GET', '/notices')).body.map((n) => n.kind);

describe('two guests, one table', () => {
  it('gives a table to exactly one of sixty people who ask at the same moment', async () => {
    const people = await Promise.all(Array.from({ length: 60 }, () => w.join()));
    const answers = await Promise.all(people.map((p) => w.hold(p)));
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
    const losers = answers.filter((a) => a.status !== 200);
    expect(new Set(losers.map((a) => `${a.status} ${a.body.error.code}`))).toEqual(new Set(['409 table_taken']));
    const { rows } = await w.s.dbs.region('eu').query(`SELECT count(*) AS n FROM reservations WHERE status = 'held'`);
    expect(rows[0].n).toBe(1);
  });

  it('never leaves two overlapping bookings when forty people scramble over one room', async () => {
    const venue = w.venue('eu_rookrund');
    const people = await Promise.all(Array.from({ length: 40 }, () => w.join()));
    const times = ['17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30', '21:00', '21:30'];
    await Promise.all(people.map(async (p, i) => {
      for (let round = 0; round < 6; round++) {
        const held = await w.hold(p, { tableId: tableFor(venue, 2, (i + round) % 3), startsAt: evening(times[(i * 7 + round * 3) % times.length]!) });
        if (held.status === 200 && round % 2) await p.call('POST', `/reservations/${held.body.id}/pay`, {});
        else if (held.status === 200) await p.call('POST', `/reservations/${held.body.id}/cancel`);
      }
    }));
    const { rows } = await w.s.dbs.region('eu').query(
      `SELECT count(*) AS n FROM reservations a JOIN reservations b ON a.table_id = b.table_id AND a.id < b.id AND a.during && b.during
        WHERE a.status IN ('held', 'confirmed', 'seated') AND b.status IN ('held', 'confirmed', 'seated')`);
    expect(rows[0].n).toBe(0);
    const confirmed = await w.s.dbs.region('eu').query(`SELECT count(*) AS n FROM reservations WHERE status = 'confirmed'`);
    expect(confirmed.rows[0].n).toBeGreaterThan(3);
  });

  it('is refused by the database itself, whatever the code does', async () => {
    const r = await w.book(await w.join());
    await expect(w.s.dbs.region('eu').query(
      `INSERT INTO reservations (id, code, venue_id, table_id, table_label, party, service, business_date, starts_at, during, source, status, currency)
       SELECT id || 'x', 'ZZZZZ', venue_id, table_id, table_label, party, service, business_date, starts_at, during, source, status, currency FROM reservations WHERE id = $1`, [r.id],
    )).rejects.toMatchObject({ constraint: 'one_party_per_table' });
  });

  it('lets the next party in the moment the first one is due to leave', async () => {
    await w.book(await w.join(), { startsAt: evening('17:30') });
    expect((await w.hold(await w.join(), { startsAt: evening('19:00') })).status).toBe(409);
    expect((await w.hold(await w.join(), { startsAt: evening('19:30') })).status).toBe(200);
  });
});

describe('a hold', () => {
  it('ends after seven minutes, and the table is free without waiting for the worker', async () => {
    const [first, second] = [await w.join(), await w.join()];
    const held = await w.hold(first);
    expect(held.body.status).toBe('held');
    w.clock.now += 6.9 * 60_000;
    expect((await w.hold(second)).status).toBe(409);
    w.clock.now += 0.2 * 60_000;
    expect((await w.hold(second)).status).toBe(200);
    const pay = await first.call('POST', `/reservations/${held.body.id}/pay`, {});
    expect([pay.status, pay.body.error.code]).toEqual([410, 'hold_expired']);
  });

  it('is one at a time per guest: choosing another table lets the first one go', async () => {
    const [guest, other] = [await w.join(), await w.join()];
    const venue = w.venue('eu_rookrund');
    await w.hold(guest, { tableId: tableFor(venue, 2, 0) });
    await w.hold(guest, { tableId: tableFor(venue, 2, 1) });
    expect((await w.hold(other, { tableId: tableFor(venue, 2, 0) })).status).toBe(200);
  });

  it('cannot be stretched for ever by pressing Pay', async () => {
    const guest = await w.join();
    const held = await w.hold(guest);
    for (let i = 0; i < 20; i++) {
      w.clock.now += 60_000;
      await guest.call('POST', `/reservations/${held.body.id}/pay`, { paymentMethod: 'declined' });
    }
    expect((await w.hold(await w.join())).status).toBe(200);
  });

  it('answers a repeated request with the first answer', async () => {
    const guest = await w.join();
    const body = { venueId: 'eu_rookrund', tableId: tableFor(w.venue('eu_rookrund'), 2), startsAt: evening('19:00'), party: 2 };
    const send = () => guest.call<GuestReservation>('POST', '/reservations', body, { 'idempotency-key': 'k-1' });
    const [a, b, c] = await Promise.all([send(), send(), send()]);
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect(new Set([a, b, c].map((x) => x.body.id)).size).toBe(1);
    expect((await send()).body.id).toBe(a.body.id);
  });

  it('refuses times, tables and parties that make no sense', async () => {
    const guest = await w.join();
    const code = async (input: Parameters<World['hold']>[1]) => (await w.hold(guest, input)).body.error.code;
    expect(await code({ startsAt: evening('19:10') })).toBe('invalid');
    expect(await code({ startsAt: evening('16:00') })).toBe('invalid');
    expect(await code({ startsAt: evening('19:00', '2027-01-07') })).toBe('not_allowed_now');
    expect(await code({ tableId: 'eu_rookrund_nope' })).toBe('not_found');
    expect(await code({ tableId: tableFor(w.venue('eu_rookrund'), 2), party: 9 })).toBe('invalid');
    expect(await code({ venueId: 'eu_nothere' })).toBe('not_found');
    expect((await w.hold(guest, { party: 0 })).status).toBe(400);
  });
});

describe('age', () => {
  it('keeps people under the limit out of bars, wherever they try', async () => {
    const at = { venueId: 'eu_avondrood', startsAt: evening('20:00') };
    const [adult, teen, unknown] = [await w.join('Ada', '1999-01-01'), await w.join('Tim', '2010-01-01'), await w.join('Una', null)];
    expect((await w.hold(teen, at)).body.error.code).toBe('age_restricted');
    expect((await w.hold(unknown, at)).body.error.code).toBe('age_restricted');
    expect((await teen.call('POST', '/waitlist', { venueId: 'eu_avondrood', date: FRIDAY, service: 'late', party: 2 })).body.error.code).toBe('age_restricted');
    expect((await w.hold(adult, at)).status).toBe(200);
  });

  it('uses the law of the country: twenty is old enough in Amsterdam and too young in New York', async () => {
    const twenty = await w.join('Tess', '2006-06-06');
    expect((await w.hold(twenty, { venueId: 'eu_avondrood', startsAt: evening('20:00') })).status).toBe(200);
    expect((await w.hold(twenty, { venueId: 'us_copperrye', startsAt: '2027-01-09T01:00:00Z' })).body.error).toMatchObject({ code: 'age_restricted', data: { age: 21 } });
  });
});

describe('the deposit', () => {
  it('is paid, comes off the bill, and reaches the venue', async () => {
    const [guest, owner] = [await w.join('Noor'), await makeOwner(w)];
    const r = await w.book(guest);
    expect(r).toMatchObject({ status: 'confirmed', depositAmount: 3000, depositStatus: 'paid' });
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: -3000 });

    w.clock.to(evening('19:05'));
    const seated = await owner.call<Reservation>('POST', '/partner/venues/eu_rookrund/check-in', { code: r.code.toLowerCase() });
    expect(seated.body).toMatchObject({ id: r.id, status: 'seated' });
    w.clock.to(evening('20:20'));
    const closed = await owner.call<Reservation>('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 8450 });
    expect(closed.body).toMatchObject({ status: 'completed', billTotal: 8450, depositStatus: 'credited', endsAt: evening('20:20') });
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: 0, 'venue:eu_rookrund': -3000 });
    // The table is free again at once, forty minutes early.
    expect((await w.hold(await w.join(), { startsAt: evening('20:30') })).status).toBe(200);
  });

  it('gives back what is left when the bill was smaller', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest);
    w.clock.to(evening('19:00'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: r.id });
    await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 1800 });
    await w.tick();
    expect(w.payments.refunds).toMatchObject([{ amount: 1200 }]);
    expect(await w.accounts()).toEqual({ processor: 1800, deposits: 0, 'venue:eu_rookrund': -1800 });
  });

  it('comes back in full when the guest cancels in time', async () => {
    w.clock.to(evening('14:00', '2027-01-06'));
    const guest = await w.join();
    const r = await w.book(guest);
    const done = await guest.call<GuestReservation>('POST', `/reservations/${r.id}/cancel`);
    expect(done.body).toMatchObject({ status: 'cancelled', depositStatus: 'refunded' });
    await w.tick();
    expect(w.payments.refunds).toHaveLength(1);
    expect(await w.accounts()).toEqual({ processor: 0, deposits: 0 });
    expect((await w.hold(await w.join())).status).toBe(200);
  });

  it('waits after a late cancellation, and comes back if somebody else takes the table', async () => {
    const [guest, next] = [await w.join(), await w.join()];
    const r = await w.book(guest);
    const passed = await guest.call<GuestReservation>('POST', `/reservations/${r.id}/cancel`);
    expect(passed.body).toMatchObject({ status: 'passed_on', depositStatus: 'paid' });
    await w.tick();
    expect(w.payments.refunds).toHaveLength(0);

    await w.book(next, { startsAt: evening('19:30') });
    await w.tick();
    expect((await w.read(r.id)).deposit_status).toBe('refunded');
    expect(w.payments.refunds).toMatchObject([{ ref: `fake_${r.id}`, amount: 3000 }]);
    expect(await notices(guest)).toContain('deposit_returned');
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: -3000 });
  });

  it('stays with the venue when nobody takes the table that was passed on', async () => {
    const guest = await w.join();
    const r = await w.book(guest);
    await guest.call('POST', `/reservations/${r.id}/cancel`);
    w.clock.to(evening('19:01'));
    await w.tick();
    await w.tick();
    expect((await w.read(r.id)).deposit_status).toBe('kept');
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: 0, 'venue:eu_rookrund': -3000 });
    expect(await notices(guest)).toEqual(['deposit_kept', 'confirmed']);
  });

  it('is kept after a no-show, but not one minute before the grace period is over', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest);
    const miss = () => owner.call<Reservation & { error: { code: string } }>('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/no-show`);
    w.clock.to(evening('19:14'));
    expect((await miss()).body.error.code).toBe('not_allowed_now');
    // The guest says they are running late, which buys them one more quarter of an hour.
    expect((await guest.call<GuestReservation>('POST', `/reservations/${r.id}/late`)).body.lateMinutes).toBe(15);
    w.clock.to(evening('19:20'));
    expect((await miss()).body.error.code).toBe('not_allowed_now');
    w.clock.to(evening('19:31'));
    expect((await miss()).body).toMatchObject({ status: 'no_show', depositStatus: 'kept' });
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: 0, 'venue:eu_rookrund': -3000 });
  });

  it('waits for a guest who is on the way: the venue hears when, and never from where', async () => {
    const [guest, owner, other] = [await w.join('Sam'), await makeOwner(w), await w.join()];
    const r = await w.book(guest);
    const way = (minutes: unknown, who = guest) => who.call<GuestReservation & { error?: { code: string } }>('POST', `/reservations/${r.id}/way`, { minutes });
    expect((await way(20)).body.error?.code).toBe('not_allowed_now'); // two in the afternoon
    w.clock.to(evening('18:40'));
    expect((await way(20)).body.eta).toBe(evening('19:00'));
    expect((await way(25)).body.eta).toBe(evening('19:05'));
    expect([(await way(-1)).status, (await way(500)).status, (await way(20, other)).status]).toEqual([400, 400, 404]);
    const seen = async () => (await owner.call<VenueDay>('GET', `/partner/venues/eu_rookrund/day?date=${FRIDAY}`)).body.reservations.find((x) => x.id === r.id)!.eta;
    expect(await seen()).toBe(evening('19:05'));
    expect(JSON.stringify((await other.call('GET', `/venues/eu_rookrund/floor?date=${FRIDAY}`)).body)).not.toContain(evening('19:05'));
    // Another time, and they set off again.
    await guest.call('POST', `/reservations/${r.id}/change`, { tableId: r.tableId, party: 2, startsAt: evening('19:30') });
    expect(await seen()).toBeUndefined();
    w.clock.to(evening('19:20'));
    expect((await guest.call('POST', `/reservations/${r.id}/arrived`)).status).toBe(200);
    expect((await way(5)).body.error?.code).toBe('not_allowed_now');
  });

  it('cannot be kept from a guest who said they are at the door', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest);
    w.clock.to(evening('19:10'));
    await guest.call('POST', `/reservations/${r.id}/arrived`);
    w.clock.to(evening('19:40'));
    const answer = await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/no-show`);
    expect(answer.body.error.code).toBe('not_allowed_now');
    // Nobody closed the bill either. Hours later the booking closes itself, as a visit.
    w.clock.to(evening('23:59'));
    await w.tick();
    expect(await w.read(r.id)).toMatchObject({ status: 'completed', deposit_status: 'credited' });
  });
});

describe('a venue that cannot have its guest after all', () => {
  const callOff = (owner: Awaited<ReturnType<typeof makeOwner>>, id: string, venue = 'eu_rookrund') =>
    owner.call<Reservation & { error: { code: string } }>('POST', `/partner/venues/${venue}/reservations/${id}/call-off`);

  it('gives everything back however late it is, says so, and keeps the table out of the app', async () => {
    const [guest, next, owner] = [await w.join(), await w.join(), await makeOwner(w)];
    const r = await w.book(guest);
    await next.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: FRIDAY, service: 'dinner', party: 2 });
    w.clock.to(evening('18:55'));
    await guest.call('POST', `/reservations/${r.id}/arrived`);
    const done = await callOff(owner, r.id);
    expect(done.body).toMatchObject({ status: 'cancelled', depositStatus: 'refunded' });
    await w.tick();
    expect(w.payments.refunds).toMatchObject([{ ref: `fake_${r.id}`, amount: r.depositAmount }]);
    expect(await w.accounts()).toEqual({ processor: 0, deposits: 0 });
    expect((await guest.call<{ kind: string }[]>('GET', '/notices')).body[0]!.kind).toBe('called_off');
    const mail = w.mails.find((m) => m.subject === 'Rook & Rund cannot have you on Friday 8 January');
    expect(mail?.to).toBe(guest.session.profile.email);
    expect(mail?.text).toContain('All of your deposit of €30 is coming back.');
    // Not for the next guest either, waiting or not, until the venue says that it is fine again.
    expect((await next.call<GuestReservation[]>('GET', '/reservations')).body).toEqual([]);
    expect((await w.hold(next, { tableId: r.tableId })).body.error.code).toBe('table_taken');
    const day = (await owner.call<VenueDay>('GET', `/partner/venues/eu_rookrund/day?date=${FRIDAY}`)).body;
    const block = day.reservations.find((x) => x.tableId === r.tableId && x.source === 'block')!;
    expect(block).toMatchObject({ startsAt: r.startsAt, endsAt: r.endsAt, guestName: '' });
    expect((await owner.call('DELETE', `/partner/venues/eu_rookrund/reservations/${block.id}`)).status).toBe(204);
    expect((await w.hold(next, { tableId: r.tableId })).status).toBe(200);
  });

  it('can shut for some days: nobody new gets in, and it decides what happens to those who had booked', async () => {
    const base = '/partner/venues/eu_rookrund';
    const [SATURDAY, SUNDAY, MONDAY] = ['2027-01-09', '2027-01-10', '2027-01-11'];
    const [paid, other, later, owner] = [await w.join(), await w.join(), await w.join(), await makeOwner(w)];
    const [a, b, c] = [await w.book(paid, { startsAt: evening('19:00', SATURDAY) }), await w.book(other, { startsAt: evening('18:00', SUNDAY) }), await w.book(later, { startsAt: evening('19:00', MONDAY) })];
    const shut = await owner.call<{ venue: Venue; bookings: number }>('POST', `${base}/closed`, { from: SATURDAY, to: SUNDAY, note: ' Staff party ' });
    expect([shut.status, shut.body.bookings, shut.body.venue.closed]).toEqual([200, 2, [{ from: SATURDAY, to: SUNDAY, note: 'Staff party' }]]);

    const late = await w.join();
    expect((await w.hold(late, { startsAt: evening('20:00', SATURDAY) })).body.error.code).toBe('closed_that_day');
    expect((await late.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: SUNDAY, service: 'dinner', party: 2 })).body.error.code).toBe('closed_that_day');
    const card = async (date: string) => (await late.call<DiscoverResult>('POST', '/discover', { marketId: 'nl', near: DAM, kind: 'restaurant', date, time: '19:00', party: 2, sort: 'match', name: 'rook & rund' })).body.cards[0]!;
    expect(await card(SUNDAY)).toMatchObject({ closed: true, openings: [] });
    expect(await card(MONDAY)).toMatchObject({ closed: false });
    expect((await late.call<VenuePage>('GET', '/venues/eu_rookrund')).body.closed).toEqual([{ from: SATURDAY, to: SUNDAY, note: 'Staff party' }]);
    // What they had booked still stands, and they can still give it back themselves.
    expect(await w.read(a.id)).toMatchObject({ status: 'confirmed', deposit_status: 'paid' });

    const callOffAll = (from: string, to: string) => owner.call<{ calledOff: number; error: { code: string } }>('POST', `${base}/closed/call-off`, { from, to });
    expect((await callOffAll(SATURDAY, MONDAY)).body.error.code).toBe('not_allowed_now'); // it is open on Monday
    expect((await callOffAll(SATURDAY, SUNDAY)).body).toEqual({ calledOff: 2 });
    await w.tick();
    expect([await w.read(a.id), await w.read(b.id), await w.read(c.id)].map((r) => [r.status, r.deposit_status])).toEqual([['cancelled', 'refunded'], ['cancelled', 'refunded'], ['confirmed', 'paid']]);
    expect(w.payments.refunds.map((r) => r.ref).sort()).toEqual([`fake_${a.id}`, `fake_${b.id}`].sort());
    expect(w.mails.filter((m) => /cannot have you/.test(m.subject)).map((m) => m.to).sort()).toEqual([paid, other].map((p) => p.session.profile.email).sort());
    expect((await callOffAll(SATURDAY, SUNDAY)).body).toEqual({ calledOff: 0 });

    // Open again, and every table is there: nothing was blocked on the way.
    expect((await owner.call<Venue>('DELETE', `${base}/closed/${SATURDAY}`)).body.closed).toEqual([]);
    expect((await w.hold(late, { startsAt: evening('19:00', SATURDAY), tableId: a.tableId })).status).toBe(200);
    expect((await callOffAll(SATURDAY, SATURDAY)).body.error.code).toBe('not_allowed_now');
  });

  it('can have other hours for one day: that evening goes by them, and it hears who had booked at another time', async () => {
    const [guest, late, owner] = [await w.join(), await w.join(), await makeOwner(w)];
    const SATURDAY = '2027-01-09';
    const base = '/partner/venues/eu_rookrund';
    const venue = (await owner.call<Venue>('GET', base)).body;
    const services = venue.services.map((s) => (s.key === 'dinner' ? { ...s, opens: '18:00', lastSeating: '18:00', closes: '22:00' } : { ...s, enabled: false }));
    await w.book(guest, { startsAt: evening('18:00', SATURDAY) });
    await w.book(late, { startsAt: evening('20:00', SATURDAY) });
    const put = (day: object) => owner.call<{ venue: Venue; outside: number; error: { code: string } }>('PUT', `${base}/days`, day);
    const done = await put({ date: SATURDAY, note: 'One sitting', services });
    expect([done.status, done.body.outside, done.body.venue.special]).toEqual([200, 1, [{ date: SATURDAY, note: 'One sitting', services }]]);
    // Guests see it, and can only come when it is open.
    expect((await guest.call<VenuePage>('GET', '/venues/eu_rookrund')).body.special).toMatchObject([{ date: SATURDAY, note: 'One sitting' }]);
    const third = tableFor(w.venue('eu_rookrund'), 2, 1);
    const other = await w.join();
    expect((await w.hold(other, { tableId: third, startsAt: evening('19:00', SATURDAY) })).body.error.code).toBe('invalid');
    expect((await other.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: SATURDAY, service: 'lunch', party: 2 })).body.error.code).toBe('not_allowed_now');
    expect((await w.hold(other, { tableId: third, startsAt: evening('18:00', SATURDAY) })).status).toBe(200);
    // Whoever had booked at eight still has their table.
    expect((await owner.call<VenueDay>('GET', `${base}/day?date=${SATURDAY}`)).body.reservations.filter((r) => r.status === 'confirmed').map((r) => r.startsAt)).toEqual([evening('18:00', SATURDAY), evening('20:00', SATURDAY)]);
    // A day without a meal is a closed day, times have to follow each other, and yesterday is over.
    expect((await put({ date: SATURDAY, services: services.map((s) => ({ ...s, enabled: false })) })).body.error.code).toBe('invalid');
    expect((await put({ date: SATURDAY, services: [{ ...services[0]!, enabled: true, opens: '18:00', lastSeating: '17:00', closes: '22:00' }] })).body.error.code).toBe('invalid');
    expect((await put({ date: '2027-01-07', services })).body.error.code).toBe('invalid');
    expect((await owner.call<Venue>('DELETE', `${base}/days/${SATURDAY}`)).body.special).toEqual([]);
    expect((await w.hold(other, { tableId: third, startsAt: evening('19:00', SATURDAY) })).status).toBe(200);
  });

  it('cannot shut in the past or back to front, and forgets days that are over', async () => {
    const owner = await makeOwner(w, 'eu_stilleuur');
    const shut = (from: string, to = from, note = '') => owner.call<{ venue: Venue; error: { code: string } }>('POST', '/partner/venues/eu_stilleuur/closed', { from, to, note });
    expect((await shut('2027-01-07')).body.error.code).toBe('invalid');
    expect((await shut('2027-01-12', '2027-01-11')).body.error.code).toBe('invalid');
    expect((await shut('2027-02-30')).body.error.code).toBe('invalid');
    expect((await shut(FRIDAY)).status).toBe(200);
    // The same first day again changes what was there.
    expect((await shut('2027-02-01', '2027-02-14')).status).toBe(200);
    expect((await shut('2027-02-01', '2027-02-07', 'Holidays')).body.venue.closed).toEqual([{ from: FRIDAY, to: FRIDAY, note: '' }, { from: '2027-02-01', to: '2027-02-07', note: 'Holidays' }]);
    w.clock.to(evening('12:00', '2027-01-20'));
    expect((await shut('2027-03-01')).body.venue.closed!.map((c) => c.from)).toEqual(['2027-02-01', '2027-03-01']);
  });

  it('can do that once, before they sit down, and only with its own guests', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const [first, second] = [await w.book(guest), await w.book(guest, { startsAt: evening('19:00', '2027-01-09') })];
    expect((await callOff(owner, first.id, 'eu_avondrood')).status).toBe(403);
    expect((await guest.call('POST', `/partner/venues/eu_rookrund/reservations/${first.id}/call-off`)).status).toBe(403);
    const both = await Promise.all([callOff(owner, first.id), callOff(owner, first.id)]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    await w.tick();
    expect(w.payments.refunds).toHaveLength(1);
    w.clock.to(evening('19:00', '2027-01-09'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: second.id });
    expect((await callOff(owner, second.id)).body.error.code).toBe('not_allowed_now');
  });
});

describe('the waiting list', () => {
  it('holds a freed table for the first guest it fits, and tells them', async () => {
    const [guest, tooMany, first, second] = [await w.join(), await w.join(), await w.join('First'), await w.join('Second')];
    const r = await w.book(guest);
    const wait = (p: Person, party: number) => p.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: FRIDAY, service: 'dinner', party });
    expect((await wait(tooMany, 12)).status).toBe(204);
    await wait(first, 2);
    await wait(second, 2);
    await guest.call('POST', `/reservations/${r.id}/cancel`);

    const [offered] = (await first.call<GuestReservation[]>('GET', '/reservations')).body;
    expect(offered).toMatchObject({ status: 'held', tableId: r.tableId, startsAt: r.startsAt });
    expect(await notices(first)).toEqual(['table_opened']);
    expect(await notices(second)).toEqual([]);
    expect((await w.hold(await w.join())).status).toBe(409);

    // They let it lapse, so it goes to the next in line.
    w.clock.now += 11 * 60_000;
    await w.tick();
    expect(await notices(second)).toEqual(['table_opened']);
    const [mine] = (await second.call<GuestReservation[]>('GET', '/reservations')).body;
    await second.call('POST', `/reservations/${mine!.id}/pay`, {});
    await w.tick();
    expect(w.payments.refunds).toMatchObject([{ ref: `fake_${r.id}` }]);
  });

  it('does not snatch a table from a guest who only changes their mind about the time', async () => {
    const [guest, waiting] = [await w.join(), await w.join()];
    await w.hold(guest, { startsAt: evening('19:00') });
    await waiting.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: FRIDAY, service: 'dinner', party: 2 });
    expect((await w.hold(guest, { startsAt: evening('19:30') })).body.status).toBe('held');
    expect(await notices(waiting)).toEqual([]);
    // Two hours later the same table is a different matter: now their first choice really is free.
    expect((await w.hold(guest, { startsAt: evening('21:30') })).body.status).toBe('held');
    expect(await notices(waiting)).toEqual(['table_opened']);
  });
});

describe('changing a booking', () => {
  const NEXT = '2027-01-15'; // the Friday after, so cancelling is still free
  const change = (p: Person, r: Pick<GuestReservation, 'id'>, input: { tableId: string; startsAt: string; party: number }) =>
    p.call<GuestReservation & { error: { code: string; data: Record<string, unknown> } }>('POST', `/reservations/${r.id}/change`, input);
  const table = (n: number) => `eu_rookrund_t${n}`;

  it('takes everything along: the code, the deposit and the reminder, and tells the venue', async () => {
    const [guest, owner] = [await w.join('Sam Rivers'), await makeOwner(w)];
    const r = await w.book(guest, { tableId: table(4), startsAt: evening('19:00', NEXT), party: 4 });
    expect(r.depositAmount).toBe(6000);
    await w.tick();
    w.mails.length = 0;
    const changed = (await change(guest, r, { tableId: table(5), startsAt: evening('20:30', '2027-01-16'), party: 3 })).body;
    expect(changed).toMatchObject({ id: r.id, code: r.code, tableLabel: '5', party: 3, startsAt: evening('20:30', '2027-01-16'), status: 'confirmed', depositStatus: 'paid', depositAmount: 4500 });
    // One of the four is not coming, so their part goes back. The books still add up.
    await w.tick();
    expect(w.payments.refunds).toMatchObject([{ amount: 1500 }]);
    expect(Object.values(await w.accounts()).reduce((a, b) => a + b, 0)).toBe(0);
    expect(w.mails.map((m) => m.subject)).toEqual(['Changed: Rook & Rund, Saturday 16 January at 20:30']);
    expect(w.mails[0]!.calendar).toContain('DTSTART:20270116T193000Z');
    expect(w.mails[0]!.text).toContain(r.code);
    // The old table is free, the new one is not.
    const claims = async (date: string) => (await guest.call<{ claims: { tableId: string }[] }>('GET', `/venues/eu_rookrund/floor?date=${date}`)).body.claims.map((c) => c.tableId);
    expect(await claims(NEXT)).toEqual([]);
    expect(await claims('2027-01-16')).toEqual([table(5)]);
    expect((await owner.call<VenueDay>('GET', '/partner/venues/eu_rookrund/day?date=2027-01-16')).body.reservations).toMatchObject([{ guestName: 'Sam Rivers', party: 3, tableLabel: '5' }]);

    // Nothing at the old time, one reminder at the new one, even after a second thought.
    await change(guest, r, { tableId: table(5), startsAt: evening('21:00', '2027-01-16'), party: 3 });
    await change(guest, r, { tableId: table(5), startsAt: evening('20:30', '2027-01-16'), party: 3 });
    await w.tick();
    w.mails.length = 0;
    w.clock.to(evening('16:30', NEXT));
    await w.tick();
    expect(w.mails).toEqual([]);
    w.clock.to(evening('18:30', '2027-01-16'));
    await w.tick();
    expect(w.mails.map((m) => m.subject)).toEqual(['Today at 20:30: Rook & Rund']);

    // What is left of the deposit comes off the bill, and the venue gets that and no more.
    w.clock.to(evening('20:30', '2027-01-16'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: r.code });
    expect((await owner.call<Reservation>('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 12_000 })).body).toMatchObject({ depositStatus: 'credited', depositAmount: 4500 });
    expect(Object.values(await w.accounts()).reduce((a, b) => a + b, 0)).toBe(0);
    expect(w.errors).toEqual([]);
  });

  it('gives a table to one of them when everybody moves at once, and loses nobody’s booking', async () => {
    const people = await Promise.all(Array.from({ length: 24 }, () => w.join()));
    const places = people.map((_, i) => ({ tableId: tableFor(w.venue('eu_rookrund'), 2, i % 3), startsAt: evening(['17:30', '19:30', '21:30'][Math.floor(i / 3) % 3]!, `2027-01-${15 + Math.floor(i / 9)}`), party: 2 }));
    const booked = await Promise.all(people.map((p, i) => w.book(p, places[i])));
    // Everybody wants the place of somebody else, and some of them each other's.
    const answers = await Promise.all(people.flatMap((p, i) => [1, 5, 23].map((step) => change(p, booked[i]!, places[(i + step) % 24]!))));
    expect(new Set(answers.map((a) => (a.status === 200 ? 'ok' : a.body.error.code)))).toEqual(new Set(['table_taken']));
    // Now with room to move into.
    const free = (i: number) => ({ tableId: tableFor(w.venue('eu_rookrund'), 2, i % 3), startsAt: evening('19:30', '2027-01-20'), party: 2 });
    const moves = await Promise.all(people.map((p, i) => change(p, booked[i]!, free(i))));
    expect(moves.filter((a) => a.status === 200)).toHaveLength(3);
    expect(new Set(moves.filter((a) => a.status !== 200).map((a) => a.body.error.code))).toEqual(new Set(['table_taken']));
    const { rows } = await w.s.dbs.region('eu').query(`SELECT count(*) AS n FROM reservations WHERE status = 'confirmed'`);
    expect(rows[0].n).toBe(24);
  });

  it('stays within the evening once it is too late to cancel, and does not make that free again', async () => {
    const guest = await w.join();
    const r = await w.book(guest, { tableId: table(4), party: 4 });
    expect((await change(guest, r, { tableId: table(4), startsAt: evening('19:00', NEXT), party: 4 })).body.error.code).toBe('too_late_for_another_day');
    const later = (await change(guest, r, { tableId: table(4), startsAt: evening('21:00'), party: 3 })).body;
    expect(later).toMatchObject({ startsAt: evening('21:00'), party: 3, depositAmount: 6000 });
    expect((await guest.call<GuestReservation>('POST', `/reservations/${r.id}/cancel`)).body).toMatchObject({ status: 'passed_on', depositStatus: 'paid' });
    await w.tick();
    expect(w.payments.refunds).toEqual([]);
  });

  it('gives the old table to whoever was waiting for it, and pays back who had given up the new one', async () => {
    const [guest, waiting, gone] = [await w.join(), await w.join(), await w.join()];
    const r = await w.book(guest);
    await waiting.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: FRIDAY, service: 'dinner', party: 2 });
    const other = await w.book(gone, { tableId: tableFor(w.venue('eu_rookrund'), 2, 1) });
    expect((await change(guest, r, { tableId: tableFor(w.venue('eu_rookrund'), 2, 2), startsAt: evening('19:00'), party: 2 })).status).toBe(200);
    expect((await waiting.call<GuestReservation[]>('GET', '/reservations')).body).toMatchObject([{ status: 'held', tableId: r.tableId }]);
    await gone.call('POST', `/reservations/${other.id}/cancel`);
    expect((await change(guest, r, { tableId: other.tableId, startsAt: evening('19:30'), party: 2 })).status).toBe(200);
    expect((await notices(gone)).sort()).toEqual(['confirmed', 'deposit_returned']);
  });

  it('is not in its own way, nor is a table that the same guest has on hold', async () => {
    const guest = await w.join();
    const r = await w.book(guest);
    expect((await change(guest, r, { tableId: r.tableId, startsAt: evening('19:30'), party: 2 })).body.startsAt).toBe(evening('19:30'));
    const other = tableFor(w.venue('eu_rookrund'), 2, 1);
    expect((await w.hold(guest, { tableId: other, startsAt: evening('19:30') })).status).toBe(200);
    expect((await change(guest, r, { tableId: other, startsAt: evening('19:30'), party: 2 })).status).toBe(200);
    expect((await guest.call<GuestReservation[]>('GET', '/reservations')).body).toMatchObject([{ id: r.id, tableId: other, status: 'confirmed' }]);
    // Asking for what it already is tells nobody anything.
    await w.tick();
    w.mails.length = 0;
    expect((await change(guest, r, { tableId: other, startsAt: evening('19:30'), party: 2 })).status).toBe(200);
    await w.tick();
    expect(w.mails).toEqual([]);
  });

  it('is for the guest alone, needs a real table, and friends pick their chairs again', async () => {
    const [guest, stranger] = [await w.join(), await w.join()];
    const r = await w.book(guest, { tableId: table(4), startsAt: evening('19:00', NEXT), party: 4 });
    const { invite } = (await guest.call<GuestReservation>('POST', `/reservations/${r.id}/invite`)).body;
    expect((await stranger.call('PUT', `/join/${invite}`, { name: 'Noor', coming: true, diets: [], seat: 2 }, { 'x-friend': 'the-secret-on-the-phone-of-noor' })).status).toBe(200);
    const there = { tableId: table(5), startsAt: evening('19:00', NEXT), party: 4 };
    expect((await change(stranger, r, there)).body.error.code).toBe('not_found');
    expect((await change(guest, r, { ...there, tableId: 'eu_rookrund_t99' })).body.error.code).toBe('not_found');
    expect((await change(guest, r, { ...there, party: 1 })).body.error.code).toBe('invalid');
    expect((await change(guest, r, { ...there, startsAt: 'tomorrow' })).body.error.code).toBe('invalid');
    expect((await change(guest, r, there)).body.guests).toMatchObject([{ id: 'host', seat: 0 }, { name: 'Noor', coming: true, seat: null }]);
  });

  it('goes by the rules that the guest said yes to, also after the venue has changed them', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest, { tableId: table(4), startsAt: evening('19:00', NEXT), party: 4 });
    const venue = (await owner.call<Venue>('GET', '/partner/venues/eu_rookrund')).body;
    const { about, averagePerGuest, minAge, features, diets, deposit, services } = venue;
    const strict = { about, averagePerGuest, minAge, features, diets, services, deposit: { ...deposit, amount: 9900, freeCancelHours: 168 } };
    expect((await owner.call('PUT', '/partner/venues/eu_rookrund/settings', strict)).status).toBe(200);
    w.clock.to(evening('14:00', '2027-01-13'));
    expect((await guest.call<GuestReservation[]>('GET', '/reservations')).body[0]!.venue.deposit).toEqual(deposit);
    expect((await change(guest, r, { tableId: table(4), startsAt: evening('20:00', NEXT), party: 4 })).body.depositAmount).toBe(6000);
    expect((await guest.call<GuestReservation>('POST', `/reservations/${r.id}/cancel`)).body.depositStatus).toBe('refunded');
    // Whoever books now, books on the new ones.
    expect((await w.book(await w.join(), { tableId: table(4), startsAt: evening('19:00', NEXT), party: 4 })).depositAmount).toBe(39_600);
    await owner.call('PUT', '/partner/venues/eu_rookrund/settings', { ...strict, deposit });
  });
});

describe('the evening, from the other side of the bar', () => {
  it('takes a table out of the app and puts it back', async () => {
    const owner = await makeOwner(w);
    const tableId = tableFor(w.venue('eu_rookrund'), 2);
    const taken = await owner.call<Reservation>('POST', `/partner/venues/eu_rookrund/tables/${tableId}/take`, { date: FRIDAY, service: 'dinner', source: 'block' });
    expect(taken.body).toMatchObject({ status: 'confirmed', source: 'block', guestId: null, party: 0 });
    expect((await w.hold(await w.join())).body.error.code).toBe('table_taken');
    expect((await owner.call('DELETE', `/partner/venues/eu_rookrund/reservations/${taken.body.id}`)).status).toBe(204);
    expect((await w.hold(await w.join())).status).toBe(200);
  });

  it('cannot take or free a table that a guest has paid for', async () => {
    const owner = await makeOwner(w);
    const r = await w.book(await w.join());
    const take = await owner.call('POST', `/partner/venues/eu_rookrund/tables/${r.tableId}/take`, { date: FRIDAY, service: 'dinner', source: 'block' });
    expect(take.body.error.code).toBe('table_taken');
    expect((await owner.call('DELETE', `/partner/venues/eu_rookrund/reservations/${r.id}`)).body.error.code).toBe('forbidden');
  });

  it('seats a walk-in for one turn, so the late tables stay open', async () => {
    const owner = await makeOwner(w);
    w.clock.to(evening('18:00'));
    const tableId = tableFor(w.venue('eu_rookrund'), 2);
    const walkIn = await owner.call<Reservation>('POST', `/partner/venues/eu_rookrund/tables/${tableId}/take`, { date: FRIDAY, service: 'dinner', source: 'walk_in' });
    expect(walkIn.body).toMatchObject({ status: 'seated', endsAt: evening('20:00') });
    expect((await w.hold(await w.join(), { startsAt: evening('19:30') })).status).toBe(409);
    expect((await w.hold(await w.join(), { startsAt: evening('20:00') })).status).toBe(200);
  });

  it('seats a walk-in at a table that is booked for later, as long as they have a whole turn', async () => {
    const owner = await makeOwner(w);
    await w.book(await w.join(), { startsAt: evening('20:00') });
    const seat = () => owner.call<Reservation & { error: { code: string } }>('POST', `/partner/venues/eu_rookrund/tables/${tableFor(w.venue('eu_rookrund'), 2)}/take`, { date: FRIDAY, service: 'dinner', source: 'walk_in' });
    w.clock.to(evening('18:10'));
    expect((await seat()).body.error.code).toBe('table_taken');
    w.clock.to(evening('17:55'));
    expect((await seat()).body).toMatchObject({ status: 'seated', startsAt: evening('17:55'), endsAt: evening('19:55') });
    w.clock.to(evening('23:59'));
    expect((await seat()).body.error.code).toBe('not_allowed_now');
  });

  it('never has two parties at one table, also when the first one stays longer than planned', async () => {
    const owner = await makeOwner(w);
    const t = (n: number) => `eu_rookrund_t${n}`;
    const book = async (table: number, from: string) => w.book(await w.join(), { tableId: t(table), party: 4, startsAt: evening(from) });
    const post = async (path: string, body: object) => (await owner.call<Reservation & { error?: { code: string } }>('POST', `/partner/venues/eu_rookrund${path}`, body)).body;
    const seat = async (r: { code: string }) => (({ status, error }) => error?.code ?? status)(await post('/check-in', { code: r.code }));
    const walkIn = (table: number) => post(`/tables/${t(table)}/take`, { date: FRIDAY, service: 'dinner', source: 'walk_in' });
    const [early, late, alone] = [await book(4, '17:30'), await book(4, '19:30'), await book(6, '17:30')];
    w.clock.to(evening('17:30'));
    expect([await seat(early), await seat(alone)]).toEqual(['seated', 'seated']);
    // They are at their dessert when the next ones are at the door.
    w.clock.to(evening('19:40'));
    expect(await seat(late)).toBe('still_taken');
    // Nobody has booked table 6 for later. Even so, nobody else sits down there, whether they walk in or come from another table.
    expect((await walkIn(6)).error?.code).toBe('still_taken');
    const others = await walkIn(5);
    expect((await post(`/reservations/${others.id}/move`, { tableId: t(6) })).error?.code).toBe('still_taken');
    // The bill is what frees a table.
    await post(`/reservations/${early.id}/bill`, { total: 20000 });
    await post(`/reservations/${alone.id}/bill`, { total: 20000 });
    expect([await seat(late), (await walkIn(6)).status]).toEqual(['seated', 'seated']);
  });

  it('seats one of two parties when two hosts are quick', async () => {
    const [one, other] = [await makeOwner(w), await makeOwner(w)];
    const [a, b] = [await w.book(await w.join(), { startsAt: evening('17:30') }), await w.book(await w.join(), { startsAt: evening('19:30') })];
    w.clock.to(evening('19:25'));
    const both = await Promise.all([one.call('POST', '/partner/venues/eu_rookrund/check-in', { code: a.code }), other.call('POST', '/partner/venues/eu_rookrund/check-in', { code: b.code })]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
  });

  it('shows names to the venue and never to other guests', async () => {
    const [guest, owner] = [await w.join('Noor Secret'), await makeOwner(w)];
    await w.book(guest);
    const day = await owner.call<VenueDay>('GET', `/partner/venues/eu_rookrund/day?date=${FRIDAY}`);
    expect(day.body.reservations.map((r) => r.guestName)).toEqual(['Noor Secret']);
    const floor = await (await w.join()).call<{ claims: unknown[] }>('GET', `/venues/eu_rookrund/floor?date=${FRIDAY}`);
    expect(floor.body.claims).toHaveLength(1);
    expect(JSON.stringify(floor.body)).not.toContain('Noor');
  });

  it('knows who has eaten here before, and how often', async () => {
    const [regular, fresh, owner] = [await w.join(), await w.join(), await makeOwner(w)];
    for (const date of ['2027-01-08', '2027-01-09']) {
      const r = await w.book(regular, { startsAt: evening('18:00', date) });
      w.clock.to(evening('18:00', date));
      await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: r.code });
      expect((await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 9000 })).status).toBe(200);
    }
    // One that they cancelled does not count.
    const gone = await w.book(regular, { startsAt: evening('19:00', '2027-01-14') });
    await regular.call('POST', `/reservations/${gone.id}/cancel`);
    const [third, first] = [await w.book(regular, { startsAt: evening('19:00', '2027-01-15') }), await w.book(fresh, { startsAt: evening('21:00', '2027-01-15') })];
    const day = (await owner.call<VenueDay>('GET', '/partner/venues/eu_rookrund/day?date=2027-01-15')).body;
    expect(day.visits).toEqual({ [third.id]: 2, [first.id]: 0 });
  });

  it('only checks in bookings for today, with the right code', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const tomorrow = await w.book(guest, { startsAt: evening('19:00', '2027-01-09') });
    const check = (code: string) => owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code });
    expect((await check(tomorrow.code)).body.error.code).toBe('wrong_code');
    expect((await check('AAAAA')).body.error.code).toBe('wrong_code');
  });
});

describe('a booking by phone', () => {
  const base = '/partner/venues/eu_rookrund';
  const t = (n: number) => `eu_rookrund_t${n}`;
  const call = { tableId: t(4), startsAt: evening('19:00'), party: 5, name: ' Familie de Groot ', phone: '06 1234 5678', note: 'High chair' };
  type Result = Reservation & { error: { code: string } };
  const write = (who: Person, input: object = call) => who.call<Result>('POST', `${base}/reservations`, input);
  const rewrite = (who: Person, id: string, input: object) => who.call<Result>('PUT', `${base}/reservations/${id}`, input);

  it('is written down with a name, a number and a time, and only that time is gone', async () => {
    const [host, guest] = [await makeOwner(w, 'eu_rookrund', 'host'), await w.join()];
    const { status, body: r } = await write(host);
    // Five people at a table for four: the venue knows its own chairs.
    expect([status, r]).toMatchObject([200, { source: 'phone', status: 'confirmed', guestName: 'Familie de Groot', phone: '06 1234 5678', note: 'High chair', party: 5, tableLabel: '4', endsAt: evening('21:00'), depositAmount: 0, guestId: null }]);
    expect((await w.hold(guest, { tableId: t(4), party: 4, startsAt: evening('20:30') })).body.error.code).toBe('table_taken');
    expect((await w.hold(guest, { tableId: t(4), party: 4, startsAt: evening('21:00') })).status).toBe(200);
    // Whoever looks for a table sees that it is taken, and by whom is nobody's business.
    const floor = JSON.stringify((await guest.call('GET', `/venues/eu_rookrund/floor?date=${FRIDAY}`)).body);
    expect(floor).not.toMatch(/Groot|1234|High chair/);
    w.clock.to(evening('19:05'));
    expect((await host.call<Result>('POST', `${base}/check-in`, { code: r.id })).body.status).toBe('seated');
    expect((await host.call('DELETE', `${base}/reservations/${r.id}`)).status).toBe(204);
    expect(await w.read(r.id)).toMatchObject({ status: 'completed' });
    await w.tick();
    expect(w.mails).toEqual([]);
  });

  it('needs nothing but a table, a time and how many', async () => {
    const owner = await makeOwner(w);
    expect((await write(owner, { tableId: t(4), startsAt: evening('19:00'), party: 2 })).body).toMatchObject({ guestName: '', phone: null, note: '' });
    const code = async (input: object) => (await write(owner, { ...call, tableId: t(5), ...input })).body.error?.code;
    expect(await code({ tableId: t(4) })).toBe('table_taken');
    expect(await code({ tableId: 'eu_rookrund_t99' })).toBe('not_found');
    expect(await code({ startsAt: evening('16:00') })).toBe('invalid'); // between lunch and dinner
    expect(await code({ party: 0 })).toBe('invalid');
    expect(await code({ startsAt: evening('12:00', '2027-01-07') })).toBe('not_allowed_now'); // yesterday
    await owner.call('POST', `${base}/closed`, { from: '2027-01-09', to: '2027-01-09', note: '' });
    expect(await code({ startsAt: evening('19:00', '2027-01-09') })).toBe('closed_that_day');
    await owner.call('DELETE', `${base}/closed/2027-01-09`);
    expect((await write(await w.join())).body.error.code).toBe('forbidden');
  });

  it('can change when they ring again, and what they leave behind is free at once', async () => {
    const [owner, waiting, guest] = [await makeOwner(w), await w.join(), await w.join()];
    const { body: r } = await write(owner);
    await waiting.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: FRIDAY, service: 'dinner', party: 4 });
    const later = await rewrite(owner, r.id, { ...call, tableId: t(5), startsAt: evening('21:30'), party: 3, name: 'De Groot', phone: '', note: '' });
    expect(later.body).toMatchObject({ id: r.id, code: r.code, tableLabel: '5', party: 3, startsAt: evening('21:30'), guestName: 'De Groot', phone: null, note: '' });
    // The table they had goes to whoever was waiting for one.
    expect((await waiting.call<GuestReservation[]>('GET', '/reservations')).body).toMatchObject([{ tableId: t(4), startsAt: evening('19:00'), status: 'held' }]);
    // One more person, and everything else as it was.
    expect((await rewrite(owner, r.id, { ...call, tableId: t(5), startsAt: evening('21:30'), party: 4 })).body).toMatchObject({ party: 4, guestName: 'Familie de Groot' });

    const theirs = await w.book(guest, { tableId: t(6), party: 4 });
    expect((await rewrite(owner, r.id, { ...call, tableId: t(6), startsAt: evening('18:00') })).body.error.code).toBe('table_taken');
    expect((await rewrite(owner, theirs.id, call)).body.error.code).toBe('not_allowed_now');
    expect((await rewrite(await makeOwner(w, 'eu_stilleuur'), r.id, call)).body.error.code).toBe('forbidden');
    const other = await makeOwner(w, 'eu_stilleuur');
    expect((await other.call<Result>('PUT', `/partner/venues/eu_stilleuur/reservations/${r.id}`, { ...call, tableId: tableFor(w.venue('eu_stilleuur'), 2) })).body.error.code).toBe('not_found');
  });

  it('counts when the place shuts, because only the venue can tell these guests', async () => {
    const owner = await makeOwner(w);
    await write(owner, { ...call, startsAt: evening('19:00', '2027-01-15') });
    await w.book(await w.join(), { startsAt: evening('19:00', '2027-01-15') });
    const day = { date: '2027-01-15', services: [], note: '' };
    const shut = await owner.call<{ bookings: number; calls: number }>('POST', `${base}/closed`, { from: day.date, to: day.date, note: '' });
    expect(shut.body).toMatchObject({ bookings: 1, calls: 1 });
    expect((await owner.call<{ calledOff: number }>('POST', `${base}/closed/call-off`, { from: day.date, to: day.date })).body.calledOff).toBe(1);
    await owner.call('DELETE', `${base}/closed/${day.date}`);
  });

  it('is forgotten a month later, except that somebody was there', async () => {
    const owner = await makeOwner(w);
    const [old, recent] = [(await write(owner)).body, (await write(owner, { ...call, tableId: t(5) })).body];
    const db = w.s.dbs.region('eu');
    for (const [id, days] of [[old.id, 31], [recent.id, 29]] as const) await db.query(`UPDATE reservations SET starts_at = now() - make_interval(days => $2) WHERE id = $1`, [id, days]);
    await w.worker.tidy(db);
    expect(await w.read(old.id)).toMatchObject({ guest_name: '', guest_phone: null, note: '', party: 5 });
    expect(await w.read(recent.id)).toMatchObject({ guest_name: 'Familie de Groot', guest_phone: '06 1234 5678', note: 'High chair' });
  });
});

describe('another table, because the venue needs this one', () => {
  const base = '/partner/venues/eu_rookrund';
  const t = (n: number) => `eu_rookrund_t${n}`;
  type Result = Reservation & { error: { code: string } };
  const move = (who: Person, id: string, tableId: string) => who.call<Result>('POST', `${base}/reservations/${id}/move`, { tableId });

  it('keeps the time, the code and the deposit, and the guest hears of it and may say no', async () => {
    const [guest, next, host] = [await w.join(), await w.join(), await makeOwner(w, 'eu_rookrund', 'host')];
    const r = await w.book(guest, { tableId: t(4), party: 4 });
    const { invite } = (await guest.call<GuestReservation>('POST', `/reservations/${r.id}/invite`)).body;
    expect((await request(w.app, 'PUT', `/join/${invite}`, { name: 'Noor', coming: true, seat: 2, diets: [] }, { 'x-friend': 'noor-0123456789abcdef' })).status).toBe(200);
    w.clock.to(evening('14:01'));
    const { body } = await move(host, r.id, t(5));
    expect(body).toMatchObject({ id: r.id, code: r.code, tableId: t(5), tableLabel: '5', startsAt: r.startsAt, endsAt: r.endsAt, depositStatus: 'paid', depositAmount: 6000, status: 'confirmed' });
    expect((await w.hold(next, { tableId: t(4), party: 4 })).status).toBe(200);
    await w.tick();
    expect(await notices(guest)).toEqual(['moved', 'confirmed']);
    const mail = w.mails.find((m) => m.subject.includes('you have table 5'))!;
    expect(mail.text).toContain('you get all of your €60 back');
    expect(mail.calendar).toContain('table 5');
    // An hour before, with rules that say a day. But this is not the table that they chose.
    w.clock.to(evening('18:00'));
    const [mine] = (await guest.call<GuestReservation[]>('GET', '/reservations')).body;
    expect([mine!.venue.deposit.freeCancelHours, mine!.guests.find((g) => g.name === 'Noor')]).toEqual([0, expect.objectContaining({ coming: true, seat: null })]);
    expect((await guest.call<GuestReservation>('POST', `/reservations/${r.id}/cancel`)).body).toMatchObject({ status: 'cancelled', depositStatus: 'refunded' });
    await w.tick();
    expect(w.payments.refunds).toEqual([expect.objectContaining({ ref: `fake_${r.id}`, amount: 6000 })]);
  });

  it('says nothing to guests who are there: somebody walks them over', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest, { tableId: t(4), party: 4 });
    w.clock.to(evening('19:00'));
    await owner.call('POST', `${base}/check-in`, { code: r.code });
    expect((await move(owner, r.id, t(5))).body).toMatchObject({ status: 'seated', tableLabel: '5', terms: r.terms });
    await w.tick();
    expect(await notices(guest)).toEqual(['confirmed']);
    // And the bill goes to where they are now.
    expect((await owner.call<Result>('POST', `${base}/reservations/${r.id}/bill`, { total: 9000 })).body).toMatchObject({ status: 'completed', tableLabel: '5', depositStatus: 'credited' });
  });

  it('works for a booking by phone and a walk-in, but not onto somebody else, for a block, or elsewhere', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const theirs = await w.book(guest, { tableId: t(6), party: 4 });
    const phone = (await owner.call<Result>('POST', `${base}/reservations`, { tableId: t(4), startsAt: evening('19:00'), party: 3, name: 'De Wit' })).body;
    expect((await move(owner, phone.id, t(6))).body.error.code).toBe('table_taken');
    expect((await move(owner, phone.id, 'eu_rookrund_t99')).body.error.code).toBe('not_found');
    expect((await move(owner, 'eu_r_nobody', t(5))).body.error.code).toBe('not_found');
    expect((await move(owner, phone.id, t(5))).body).toMatchObject({ tableLabel: '5', guestName: 'De Wit' });
    expect((await move(owner, phone.id, t(5))).status).toBe(200); // pressed twice
    const block = (await owner.call<Result>('POST', `${base}/tables/${t(4)}/take`, { date: FRIDAY, service: 'dinner', source: 'block' })).body;
    expect((await move(owner, block.id, t(7))).body.error.code).toBe('not_allowed_now');
    expect((await move(guest, theirs.id, t(7))).body.error.code).toBe('forbidden');
    w.clock.to(evening('18:00'));
    const walkIn = (await owner.call<Result>('POST', `${base}/tables/${t(1)}/take`, { date: FRIDAY, service: 'dinner', source: 'walk_in' })).body;
    expect((await move(owner, walkIn.id, t(2))).body).toMatchObject({ status: 'seated', tableLabel: '2' });
  });

  it('gives a table to one of them when two hosts move at once, and lets two parties swap by way of a free one', async () => {
    const owner = await makeOwner(w);
    const [a, b] = await Promise.all([4, 5].map(async (n) => w.book(await w.join(), { tableId: t(n), party: 4 })));
    const both = await Promise.all([move(owner, a!.id, t(6)), move(owner, b!.id, t(6))]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
    const [first, second] = both[0]!.status === 200 ? [a!, b!] : [b!, a!];
    expect((await move(owner, second.id, first.tableId)).status).toBe(200);
    expect((await move(owner, first.id, second.tableId)).status).toBe(200);
    expect([(await w.read(a!.id))['table_id'], (await w.read(b!.id))['table_id']]).toEqual([b!.tableId, a!.tableId]);
  });

  it('gives the old table to whoever is waiting for one', async () => {
    const [guest, waiting, owner] = [await w.join(), await w.join(), await makeOwner(w)];
    const r = await w.book(guest, { tableId: t(4), party: 4 });
    await waiting.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: FRIDAY, service: 'dinner', party: 4 });
    await move(owner, r.id, t(5));
    expect((await waiting.call<GuestReservation[]>('GET', '/reservations')).body).toMatchObject([{ tableId: t(4), status: 'held' }]);
  });
});

describe('a kitchen that does not want everybody at once', () => {
  const base = '/partner/venues/eu_rookrund';
  const t = (n: number) => `eu_rookrund_t${n}`;
  const code = async (answer: Promise<{ body: { error?: { code: string } } }>) => (await answer).body.error?.code ?? 'ok';
  /** Other rules for a while. */
  const ruled = async (rules: { pace?: number | null; notice?: number }, work: (owner: Person) => Promise<void>) => {
    const owner = await makeOwner(w);
    const { about, averagePerGuest, minAge, features, diets, deposit, services } = (await owner.call<Venue>('GET', base)).body;
    const save = async (more: typeof rules) => {
      const saved = await owner.call<Venue>('PUT', `${base}/settings`, { about, averagePerGuest, minAge, features, diets, deposit, services, ...more });
      expect(saved.status).toBe(200);
      await w.tick();
      return saved.body;
    };
    expect(await save(rules)).toMatchObject(rules);
    // Whoever saves something else leaves them alone.
    expect(await save({})).toMatchObject(rules);
    await work(owner).finally(() => save({ pace: null, notice: 0 }));
  };

  it('never takes more than that in one half hour, however many ask at the same moment', () => ruled({ pace: 6 }, async () => {
    const people = await Promise.all(Array.from({ length: 24 }, () => w.join()));
    const tables = w.venue('eu_rookrund')!.floors[0]!.tables.filter((x) => x.bookable && x.minParty <= 2 && x.seats >= 2).map((x) => x.id);
    expect(tables.length).toBeGreaterThan(5);
    const answers = await Promise.all(people.map(async (p, i) => [await code(w.hold(p, { tableId: tables[i % tables.length]! })), tables[i % tables.length]!] as const));
    const got = answers.filter(([a]) => a === 'ok').map(([, table]) => table);
    expect(got).toHaveLength(3);
    expect(answers.filter(([a]) => !['ok', 'kitchen_full', 'table_taken'].includes(a))).toEqual([]);
    // The next half hour is another matter.
    expect(await code(w.hold(await w.join(), { startsAt: evening('19:30'), tableId: tables.find((x) => !got.includes(x))! }))).toBe('ok');
  }));

  it('counts who rings and who walks in, but leaves it to the venue whether they may', () => ruled({ pace: 6 }, async (owner) => {
    const ring = (n: number, party: number) => code(owner.call('POST', `${base}/reservations`, { tableId: t(n), startsAt: evening('19:00'), party, name: '', phone: '', note: '' }));
    const [guest, other] = [await w.join(), await w.join()];
    await w.book(guest, { tableId: t(4), party: 4 });
    expect(await ring(5, 2)).toBe('ok');
    expect(await code(w.hold(other, { tableId: t(1) }))).toBe('kitchen_full');
    expect(await ring(6, 4)).toBe('ok');
    // They can have another table, or come with fewer. Not with more, and not at a time that is full.
    const mine = (await guest.call<GuestReservation[]>('GET', '/reservations')).body[0]!;
    const change = (tableId: string, party: number, time = '19:00') => code(guest.call('POST', `/reservations/${mine.id}/change`, { tableId, party, startsAt: evening(time) }));
    expect([await change(t(11), 4), await change(t(11), 3), await change(t(11), 4)]).toEqual(['ok', 'ok', 'kitchen_full']);
    expect(await code(w.hold(other, { tableId: t(1), startsAt: evening('19:30') }))).toBe('ok');
    expect([await change(t(4), 3, '19:30'), await change(t(4), 3, '20:00')]).toEqual(['ok', 'ok']);
  }));

  it('shows it in the list and on the page, with how many come but never who', () => ruled({ pace: 4 }, async () => {
    const [guest, other] = [await w.join('Noor'), await w.join()];
    const date = '2027-01-15';
    await w.book(guest, { tableId: t(4), party: 4, startsAt: evening('19:00', date) });
    await w.tick();
    const day = (await other.call<{ arrivals: unknown }>('GET', `/venues/eu_rookrund/floor?date=${date}`)).body;
    expect(day.arrivals).toEqual([{ at: Date.parse(evening('19:00', date)), guests: 4 }]);
    expect(JSON.stringify(day)).not.toContain('Noor');
    const [card] = (await other.call<DiscoverResult>('POST', '/discover', { marketId: 'nl', near: DAM, kind: 'restaurant', date, time: '19:00', party: 2, sort: 'match', name: 'rook & rund' })).body.cards;
    const times = card!.openings.map((o) => o.at);
    expect(times).not.toContain(Date.parse(evening('19:00', date)));
    expect(times).toContain(Date.parse(evening('19:30', date)));
  }));

  it('tells whoever waits when the kitchen can take them, at any table that is free', () => ruled({ pace: 4 }, async () => {
    const [guest, waiting] = [await w.join(), await w.join()];
    const r = await w.book(guest, { tableId: t(4), party: 4 });
    await waiting.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: FRIDAY, service: 'dinner', party: 2 });
    // Too few people for the table of those who cancel, but there is another one.
    await w.s.dbs.region('eu').query('UPDATE tables SET min_party = 3 WHERE id = $1', [t(4)]);
    await w.s.venues.forget({ ...w.venue('eu_rookrund')! });
    await w.s.shared.clear();
    await guest.call('POST', `/reservations/${r.id}/cancel`);
    const [offered] = (await waiting.call<GuestReservation[]>('GET', '/reservations')).body;
    expect(offered).toMatchObject({ status: 'held', startsAt: r.startsAt, party: 2 });
    expect(offered!.tableId).not.toBe(t(4));
    expect(await notices(waiting)).toEqual(['table_opened']);
    await w.s.dbs.region('eu').query('UPDATE tables SET min_party = 2 WHERE id = $1', [t(4)]);
    await w.s.shared.clear();
  }));

  it('hears about guests in time, except from those it expects already', () => ruled({ notice: 180 }, async (owner) => {
    const guest = await w.join();
    const mine = await w.book(guest, { tableId: t(4), party: 4, startsAt: evening('19:00') });
    w.clock.to(evening('17:00'));
    expect(await code(w.hold(await w.join(), { startsAt: evening('19:30') }))).toBe('too_soon');
    expect(await code(w.hold(await w.join(), { startsAt: evening('20:00') }))).toBe('ok');
    const change = (time: string) => code(guest.call('POST', `/reservations/${mine.id}/change`, { tableId: t(4), party: 4, startsAt: evening(time) }));
    expect([await change('18:30'), await change('19:30')]).toEqual(['too_soon', 'ok']);
    // The phone is there for the rest.
    expect(await code(owner.call('POST', `${base}/reservations`, { tableId: t(5), startsAt: evening('18:00'), party: 2, name: '', phone: '', note: '' }))).toBe('ok');
    expect((await owner.call('PUT', `${base}/settings`, { notice: -5 })).status).toBe(400);
  }));
});

describe('a table without a deposit', () => {
  const at = 'eu_stilleuur';
  const free = (n: number) => tableFor(w.venue(at), 2, n);
  /** Nothing to pay there for a while. */
  const withoutDeposit = async (work: () => Promise<void>) => {
    const owner = await makeOwner(w, at);
    const { about, averagePerGuest, minAge, features, diets, deposit, services } = (await owner.call<Venue>('GET', `/partner/venues/${at}`)).body;
    const settings = { about, averagePerGuest, minAge, features, diets, services };
    expect((await owner.call('PUT', `/partner/venues/${at}/settings`, { ...settings, deposit: { ...deposit, mode: 'none' } })).status).toBe(200);
    await work().finally(() => owner.call('PUT', `/partner/venues/${at}/settings`, { ...settings, deposit }));
  };
  const code = async (answer: Promise<{ body: { error?: { code: string } } }>) => (await answer).body.error?.code ?? 'ok';

  it('is for one evening at a time: nobody is in two places at once', () => withoutDeposit(async () => {
    const guest = await w.join();
    const first = await w.book(guest, { venueId: at, tableId: free(0), startsAt: evening('19:00', '2027-01-15') });
    expect(first).toMatchObject({ status: 'confirmed', depositAmount: 0 });
    expect(await code(w.hold(guest, { venueId: at, tableId: free(1), startsAt: evening('19:30', '2027-01-15') }))).toBe('double_booked');
    // Where they pay, it is their own money.
    const paid = await w.book(guest, { startsAt: evening('19:00', '2027-01-16') });
    expect(await code(w.hold(guest, { venueId: at, tableId: free(1), startsAt: evening('19:30', '2027-01-16') }))).toBe('double_booked');
    expect(await code(w.hold(guest, { startsAt: evening('19:00', '2027-01-15') }))).toBe('ok');
    await guest.call('POST', `/reservations/${paid.id}/cancel`);
    const second = await w.book(guest, { venueId: at, tableId: free(1), startsAt: evening('19:30', '2027-01-16') });
    expect(await code(guest.call('POST', `/reservations/${second.id}/change`, { tableId: free(1), startsAt: evening('19:30', '2027-01-15'), party: 2 }))).toBe('double_booked');
    expect(await code(guest.call('POST', `/reservations/${second.id}/change`, { tableId: free(1), startsAt: evening('20:00', '2027-01-16'), party: 2 }))).toBe('ok');
  }));

  it('is not something to collect', () => withoutDeposit(async () => {
    const guest = await w.join();
    const days = ['2027-01-12', '2027-01-13', '2027-01-14', '2027-01-15', '2027-01-16', '2027-01-19'];
    const mine = [];
    for (const day of days.slice(0, 5)) mine.push(await w.book(guest, { venueId: at, tableId: free(0), startsAt: evening('19:00', day) }));
    const more = () => w.hold(guest, { venueId: at, tableId: free(0), startsAt: evening('19:00', days[5]) });
    expect((await more()).body.error).toMatchObject({ code: 'many_booked', data: { count: 5 } });
    await guest.call('POST', `/reservations/${mine[2]!.id}/cancel`);
    expect(await code(more())).toBe('ok');
  }));

  it('goes for waiting lists too, or one person would be first in line everywhere', async () => {
    const guest = await w.join();
    const wait = (day: number, party = 2) => guest.call<{ error?: { code: string } }>('POST', '/waitlist', { venueId: 'eu_rookrund', date: `2027-01-${day}`, service: 'dinner', party });
    const all = await Promise.all([12, 13, 14, 15, 16, 19, 20, 21, 22, 23].map((day) => wait(day)));
    expect(all.map((r) => r.status)).toEqual(Array(10).fill(204));
    expect((await wait(26)).body.error?.code).toBe('many_waits');
    // For how many, on a list that they are on, is another matter.
    expect((await wait(23, 4)).status).toBe(204);
  });

  it('stays one, also for somebody who asks for two in the same instant', () => withoutDeposit(async () => {
    for (let round = 0; round < 8; round++) {
      const guest = await w.join();
      const startsAt = evening('19:00', '2027-01-15');
      const tries = await Promise.all([0, 1, 2].map(async (n) => {
        const held = await w.hold(guest, { venueId: at, tableId: free(n), startsAt });
        return held.status === 200 ? (await guest.call('POST', `/reservations/${held.body.id}/pay`, {})).status : held.status;
      }));
      const { rows } = await w.s.dbs.region('eu').query<{ n: number }>(`SELECT count(*) AS n FROM reservations WHERE guest_id = $1 AND status = 'confirmed'`, [guest.id]);
      expect([tries, rows[0]!.n <= 1]).toEqual([tries, true]);
      await wipe();
    }
  }));
});

describe('a guest', () => {
  it('sees and changes only their own bookings', async () => {
    const [guest, stranger] = [await w.join(), await w.join()];
    const r = await w.book(guest);
    for (const action of ['cancel', 'late', 'arrived']) {
      expect((await stranger.call('POST', `/reservations/${r.id}/${action}`)).body.error.code).toBe('not_found');
    }
    expect((await stranger.call('POST', `/reservations/${r.id}/pay`, {})).body.error.code).toBe('not_found');
    expect((await stranger.call<unknown[]>('GET', '/reservations')).body).toEqual([]);
    expect((await guest.call<unknown[]>('GET', '/reservations')).body).toHaveLength(1);
  });

  it('can rate a visit once, and the venue’s average moves', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest);
    expect((await guest.call('POST', `/reservations/${r.id}/review`, { stars: 5 })).body.error.code).toBe('not_allowed_now');
    w.clock.to(evening('19:00'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: r.code });
    await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 9000 });
    const before = (await guest.call<{ ratingCount: number }>('GET', '/venues/eu_rookrund')).body.ratingCount;
    expect((await guest.call<GuestReservation>('POST', `/reservations/${r.id}/review`, { stars: 1 })).body.reviewed).toBe(true);
    expect((await guest.call('POST', `/reservations/${r.id}/review`, { stars: 5 })).body.error.code).toBe('not_allowed_now');
    expect((await guest.call<{ ratingCount: number }>('GET', '/venues/eu_rookrund')).body.ratingCount).toBe(before + 1);
  });

  it('gets an email for everything that matters, once', async () => {
    const guest = await w.join();
    const r = await w.book(guest);
    await w.tick();
    expect(w.mails.map((m) => m.subject)).toEqual(['Your table at Rook & Rund, Friday 8 January at 19:00']);
    // The evening itself comes along, for their calendar.
    expect(w.mails[0]!.calendar).toContain('DTSTART:20270108T180000Z');
    expect(w.mails[0]!.text).toContain(r.code);
    w.clock.to(evening('16:01'));
    await w.tick();
    await w.tick();
    expect(w.mails.map((m) => m.subject)).toEqual([expect.any(String), 'Today at 19:00: Rook & Rund']);
    expect(w.errors).toEqual([]);
  });
});
