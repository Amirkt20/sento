import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  fromMajor, type DiscoverResult, type Floor, type Offer, type Photo, type Reservation, type Session, type Venue, type VenueInsights, type VenuePage,
  type VenueSettings, type VenueToReview,
} from '@sento/core';
import { makeFloors, sampleVenues } from '@sento/seed';
import { lookAt } from '../src/photos.ts';
import { previewOf } from '../src/preview.ts';
import { hideSamples, keepSamplesFresh, seed } from '../src/seed.ts';
import { DAM, evening, FRIDAY, makeOperator, makeOwner, makeWorld, tableFor, type Person, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld();
});
afterAll(() => w.close());
beforeEach(() => w.clock.to(evening('14:00')));

const url = (path = '') => `/partner/venues/eu_rookrund${path}`;
const settingsOf = ({ about, averagePerGuest, minAge, features, diets, deposit, services }: Venue): VenueSettings => ({ about, averagePerGuest, minAge, features, diets, deposit, services });
const CONTACT = { street: 'Damrak 1', postcode: '1012lg', phone: '020-1234567', website: 'bellini.example' };
const lookFor = (guest: Person, name: string, kind = 'restaurant') => guest.call<DiscoverResult>('POST', '/discover', { marketId: 'nl', near: DAM, kind, date: FRIDAY, time: '19:00', party: 2, sort: 'match', name });

describe('who may do what', () => {
  it('keeps strangers out of every single route', async () => {
    const stranger = await w.join();
    const venue = (await (await makeOwner(w)).call<Venue>('GET', url())).body;
    const r = await w.book(await w.join());
    const offer = { id: 'o1', kind: 'offer', title: 'x', body: '', from: FRIDAY, to: FRIDAY, services: [] };
    const tries: [string, string, object?][] = [
      ['GET', ''], ['GET', `/day?date=${FRIDAY}`], ['POST', '/check-in', { code: r.code }], ['POST', `/reservations/${r.id}/bill`, { total: 1 }],
      ['POST', `/reservations/${r.id}/no-show`], ['POST', `/reservations/${r.id}/call-off`], ['DELETE', `/reservations/${r.id}`], ['POST', `/tables/${r.tableId}/take`, { date: FRIDAY, service: 'dinner', source: 'block' }],
      ['PUT', '/floors', { floors: venue.floors }], ['PUT', '/menu', { menu: [] }], ['PUT', '/offers', offer], ['DELETE', '/offers/o1'], ['GET', '/insights'],
      ['PUT', '/settings', settingsOf(venue)], ['GET', '/members'], ['PUT', '/members', { email: 'a@example.com', role: 'owner' }], ['DELETE', `/members/${stranger.id}`],
      ['POST', '/reservations', { tableId: r.tableId, startsAt: r.startsAt, party: 2 }], ['PUT', `/reservations/${r.id}`, { tableId: r.tableId, startsAt: r.startsAt, party: 2 }], ['POST', `/reservations/${r.id}/move`, { tableId: r.tableId }],
      ['GET', '/statement?month=2027-01'], ['PUT', '/days', { date: FRIDAY, services: venue.services, note: '' }], ['PUT', '/photos', { photos: [] }], ['POST', '/photos', {}],
      ['GET', '/balance'], ['POST', '/payouts'], ['POST', '/closed', { from: FRIDAY, to: FRIDAY }], ['DELETE', `/days/${FRIDAY}`], ['DELETE', `/closed/${FRIDAY}`], ['POST', '/closed/call-off', { from: FRIDAY, to: FRIDAY }],
    ];
    // Somebody who adds a route and forgets it here hears about it.
    const { paths } = (await w.app.inject({ url: '/v1/openapi.json' })).json<{ paths: Record<string, Record<string, unknown>> }>();
    const start = '/v1/partner/venues/{id}';
    const routes = Object.entries(paths).filter(([path]) => path.startsWith(start)).flatMap(([path, methods]) => Object.keys(methods).map((m) => [m.toUpperCase(), path.slice(start.length).replace(/\/$/, '')] as const));
    expect(routes.length).toBeGreaterThan(20);
    const tried = ([method, path]: readonly [string, string]) => tries.some(([m, p]) => m === method && new RegExp(`^${path.replace(/\{\w+\}/g, '[^/?]+')}(\\?.*)?$`).test(p));
    expect(routes.filter((route) => !tried(route))).toEqual([]);
    for (const [method, path, body] of tries) {
      expect([method, path, (await stranger.call(method, url(path), body)).status]).toEqual([method, path, 403]);
      const nobody = await w.app.inject({ method: method as 'GET', url: `/v1${url(path)}`, ...(body ? { payload: body } : {}) });
      expect([method, path, nobody.statusCode]).toEqual([method, path, 401]);
    }
  });

  it('gives hosts the evening, managers the plan, and owners the money', async () => {
    const [host, manager, owner] = [await makeOwner(w, 'eu_rookrund', 'host'), await makeOwner(w, 'eu_rookrund', 'manager'), await makeOwner(w)];
    const statuses = async (method: string, path: string, body?: object) => Promise.all([host, manager, owner].map(async (p) => (await p.call(method, url(path), body)).status));
    expect(await statuses('GET', `/day?date=${FRIDAY}`)).toEqual([200, 200, 200]);
    expect(await statuses('GET', '/insights')).toEqual([403, 200, 200]);
    expect(await statuses('GET', '/balance')).toEqual([403, 403, 200]);
    expect(await statuses('GET', '/statement?month=2027-01')).toEqual([403, 403, 200]);
    expect(await statuses('POST', '/closed', { from: '2027-03-01', to: '2027-03-01' })).toEqual([403, 200, 200]);
    const venue = (await owner.call<Venue>('GET', url())).body;
    expect(await statuses('PUT', '/menu', { menu: venue.menu })).toEqual([403, 200, 200]);
    expect(await statuses('PUT', '/settings', settingsOf(venue))).toEqual([403, 403, 200]);
  });

  it('does not reach across venues, even with a real role somewhere else', async () => {
    const elsewhere = await makeOwner(w, 'eu_stilleuur');
    const r = await w.book(await w.join(), { startsAt: evening('17:30', '2027-01-13') });
    expect((await elsewhere.call('POST', `/partner/venues/eu_stilleuur/reservations/${r.id}/bill`, { total: 1 })).body.error.code).toBe('not_found');
    expect((await elsewhere.call('POST', '/partner/venues/eu_stilleuur/check-in', { code: r.id })).body.error.code).toBe('wrong_code');
    // Naming another venue's table in your own plan does not move it.
    const mine = (await elsewhere.call<Venue>('GET', '/partner/venues/eu_stilleuur')).body.floors;
    const stolen = mine.map((f, i) => (i === 0 ? { ...f, tables: f.tables.map((t, j) => (j === 0 ? { ...t, id: r.tableId } : t)) } : f));
    const saved = await elsewhere.call<Venue>('PUT', '/partner/venues/eu_stilleuur/floors', { floors: stolen });
    expect(saved.status).toBe(200);
    expect(saved.body.floors[0]!.tables.map((t) => t.id)).not.toContain(r.tableId);
    const { rows } = await w.s.dbs.region('eu').query('SELECT venue_id FROM tables WHERE id = $1', [r.tableId]);
    expect(rows[0].venue_id).toBe('eu_rookrund');
  });

  it('does not tell a venue who else a guest visits', async () => {
    const [owner, guest] = [await makeOwner(w), await w.join('Noor')];
    const r = await w.book(guest, { startsAt: evening('17:30', '2027-01-20') });
    const { body } = await owner.call<{ reservations: { id: string; guestId: string | null }[] }>('GET', url('/day?date=2027-01-20'));
    expect(body.reservations.find((x) => x.id === r.id)).toMatchObject({ guestName: 'Noor', guestId: null });
    expect(JSON.stringify(body)).not.toContain(guest.id);
  });

  it('lets an owner bring in colleagues, but never leaves a venue without an owner', async () => {
    const [owner, colleague] = [await makeOwner(w, 'eu_avondrood'), await w.join('Cas')];
    const members = (body: object) => owner.call<{ name: string; role: string }[]>('PUT', '/partner/venues/eu_avondrood/members', body);
    expect((await members({ email: colleague.session.profile.email, role: 'host' })).body.map((m) => [m.name, m.role])).toEqual([['Olivia Owner', 'owner'], ['Cas', 'host']]);
    expect((await colleague.call<Session>('GET', '/me')).body.venues).toEqual([{ id: 'eu_avondrood', name: 'Avondrood', role: 'host', state: 'open' }]);
    expect((await owner.call('DELETE', `/partner/venues/eu_avondrood/members/${owner.id}`)).body.error.code).toBe('not_allowed_now');
    expect((await members({ email: 'nobody@example.com', role: 'host' })).status).toBe(404);
    expect((await owner.call<unknown[]>('DELETE', `/partner/venues/eu_avondrood/members/${colleague.id}`)).body).toHaveLength(1);
    expect((await colleague.call('GET', `/partner/venues/eu_avondrood/day?date=${FRIDAY}`)).status).toBe(403);
  });
});

describe('the plan', () => {
  it('can be redrawn while guests are booked, except for the tables they booked', async () => {
    const owner = await makeOwner(w);
    const venue = (await owner.call<Venue>('GET', url())).body;
    const r = await w.book(await w.join(), { tableId: tableFor(venue, 2, 2), startsAt: evening('19:00', '2027-01-15') });
    const without = (gone: string): Floor[] => venue.floors.map((f) => ({ ...f, tables: f.tables.filter((t) => t.id !== gone) }));
    const refused = await owner.call('PUT', url('/floors'), { floors: without(r.tableId) });
    expect(refused.body.error).toMatchObject({ code: 'table_has_bookings', data: { labels: [r.tableLabel], count: 1 } });
    const other = tableFor(venue, 2, 1);
    expect((await owner.call('PUT', url('/floors'), { floors: without(other) })).status).toBe(200);
    expect((await w.hold(await w.join(), { tableId: other, startsAt: evening('20:00', '2027-01-15') })).body.error.code).toBe('not_found');
    // Moving and renaming the booked table is fine: the booking follows it.
    const renamed = without(other).map((f) => ({ ...f, tables: f.tables.map((t) => (t.id === r.tableId ? { ...t, label: 'Z9' } : t)) }));
    const saved = await owner.call<Venue>('PUT', url('/floors'), { floors: renamed });
    expect(saved.body.floors.flatMap((f) => f.tables).find((t) => t.id === r.tableId)?.label).toBe('Z9');
    expect((await owner.call('PUT', url('/floors'), { floors: venue.floors })).status).toBe(200);
  });

  it('is refused with overlapping tables', async () => {
    const owner = await makeOwner(w);
    const venue = (await owner.call<Venue>('GET', url())).body;
    const [a, b] = venue.floors[0]!.tables;
    const floors = venue.floors.map((f, i) => (i ? f : { ...f, tables: f.tables.map((t) => (t.id === b!.id ? { ...t, x: a!.x, y: a!.y } : t)) }));
    expect((await owner.call('PUT', url('/floors'), { floors })).body.error).toMatchObject({ code: 'floor_invalid' });
  });

  it('cannot lose a table in the same instant that a guest books it', async () => {
    const owner = await makeOwner(w);
    const venue = (await owner.call<Venue>('GET', url())).body;
    for (let round = 0; round < 8; round++) {
      const tableId = tableFor(venue, 2, 3);
      const startsAt = evening('19:00', `2027-02-0${round + 1}`);
      const guest = await w.join();
      const [held] = await Promise.all([
        w.hold(guest, { tableId, startsAt }),
        owner.call('PUT', url('/floors'), { floors: venue.floors.map((f) => ({ ...f, tables: f.tables.filter((t) => t.id !== tableId) })) }),
      ]);
      const { rows } = await w.s.dbs.region('eu').query('SELECT removed_at IS NULL AS stands FROM tables WHERE id = $1', [tableId]);
      expect(held.status === 200).toBe(rows[0].stands);
      if (held.status === 200) await guest.call('POST', `/reservations/${held.body.id}/cancel`);
      await owner.call('PUT', url('/floors'), { floors: venue.floors });
    }
  });
});

describe('what guests see', () => {
  it('changes at once when the owner changes it', async () => {
    const [owner, guest] = [await makeOwner(w), await w.join()];
    const offer = { id: 'o-oysters', kind: 'offer', title: 'Oysters at one euro', body: 'Until they are gone.', from: FRIDAY, to: FRIDAY, services: ['dinner'] };
    expect((await lookFor(guest, 'Rook')).body.cards[0]!.offer?.title).not.toBe(offer.title);
    await owner.call('PUT', url('/offers'), offer);
    expect((await lookFor(guest, 'Rook')).body.cards[0]!.offer?.title).toBe(offer.title);
    await owner.call('DELETE', url('/offers/o-oysters'));
    expect(JSON.stringify((await guest.call('GET', '/venues/eu_rookrund')).body)).not.toContain('Oysters');
  });

  it('has an event that comes back every week on its own days, and with its own meal', async () => {
    const [owner, guest] = [await makeOwner(w), await w.join()];
    const strings: Offer = { id: 'o-strings', kind: 'event', title: 'Strings by the grill', body: 'Two violins.', from: FRIDAY, to: '2027-03-31', days: [2], services: ['dinner'] };
    expect((await owner.call('PUT', url('/offers'), { ...strings, to: '2027-01-11' })).status).toBe(400); // there is no Tuesday in it
    await owner.call('PUT', url('/offers'), strings);
    const shown = async (date: string, time: string) =>
      (await guest.call<DiscoverResult>('POST', '/discover', { marketId: 'nl', near: DAM, kind: 'restaurant', date, time, party: 2, sort: 'match', name: 'Rook' })).body.cards[0]!.offer?.title;
    expect(await shown('2027-01-12', '19:30')).toBe(strings.title);
    expect(await shown('2027-01-12', '12:30')).not.toBe(strings.title);
    expect(await shown('2027-01-13', '19:30')).toBeUndefined();
    // On the page of the place it is there every day, after what comes sooner.
    const page = (await guest.call<VenuePage>('GET', '/venues/eu_rookrund')).body.offers;
    expect(page.at(-1)).toMatchObject({ id: strings.id, days: [2] });
    await owner.call('DELETE', url('/offers/o-strings'));
  });

  it('follows the deposit the owner sets, without touching bookings already made', async () => {
    const [owner, guest] = [await makeOwner(w), await w.join()];
    const before = await w.book(guest, { startsAt: evening('19:00', '2027-01-22') });
    const venue = (await owner.call<Venue>('GET', url())).body;
    await owner.call('PUT', url('/settings'), { ...settingsOf(venue), deposit: { ...venue.deposit, mode: 'per_table', amount: 4500, byService: {} } });
    const after = await w.hold(await w.join(), { startsAt: evening('21:00', '2027-01-22') });
    expect([before.depositAmount, after.body.depositAmount]).toEqual([3000, 4500]);
    await owner.call('PUT', url('/settings'), settingsOf(venue));
  });

  it('keeps both changes when two managers save at the same moment', async () => {
    const owner = await makeOwner(w);
    const offer = (id: string) => ({ id, kind: 'event', title: id, body: '', from: FRIDAY, to: FRIDAY, services: [] });
    await Promise.all(Array.from({ length: 8 }, (_, i) => owner.call('PUT', url('/offers'), offer(`e${i}`))));
    const { offers } = (await owner.call<Venue>('GET', url())).body;
    expect(offers.filter((o) => /^e\d$/.test(o.id))).toHaveLength(8);
  });
});

describe('a new venue', () => {
  const input = (over: object = {}) => ({
    name: 'Bar Bellini', kind: 'bar', marketId: 'nl', area: 'Jordaan', town: 'Amsterdam', registration: '12345678', location: DAM, contact: CONTACT, tastes: [], drinks: ['wine'], moods: ['quiet'],
    tableService: true, counterService: false, floors: makeFloors('pub', 'draft'), ...over,
  });

  it('is there for its owner at once, and for guests when somebody has checked it', async () => {
    const boss = await makeOperator(w);
    const owner = await w.join('Bella');
    const made = await owner.call<Venue>('POST', '/partner/venues', input());
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ name: 'Bar Bellini', town: 'Amsterdam', deposit: { amount: fromMajor(10, 'EUR') } });
    expect((await owner.call<Session>('GET', '/me')).body.venues).toEqual([{ id: made.body.id, name: 'Bar Bellini', role: 'owner', state: 'new' }]);
    const guest = await w.join();
    const hold = (who: Person, skip = 0) => who.call<Reservation & { error: { code: string } }>('POST', '/reservations', { venueId: made.body.id, tableId: tableFor(made.body, 2, skip), startsAt: evening('19:00'), party: 2 });
    // Its owner can look around and try a booking. Nobody else knows that it exists.
    expect((await owner.call<VenuePage>('GET', `/venues/${made.body.id}`)).status).toBe(200);
    expect((await hold(owner)).body.status).toBe('held');
    expect((await lookFor(guest, 'Bellini', 'bar')).body.cards).toEqual([]);
    expect((await guest.call('GET', `/venues/${made.body.id}`)).status).toBe(404);
    expect((await guest.call('GET', `/venues/${made.body.id}/floor?date=${FRIDAY}`)).status).toBe(404);
    expect((await hold(guest, 1)).body.error.code).toBe('not_found');

    // Whoever runs the site gets an email, sees who listed it, and lets it in.
    await w.tick();
    expect(w.mails).toContainEqual(expect.objectContaining({ to: 'team@example.com', subject: 'New place to check: Bar Bellini, Amsterdam' }));
    expect((await guest.call('GET', '/operator/venues')).status).toBe(403);
    const waiting = await boss.call<VenueToReview[]>('GET', '/operator/venues');
    expect(waiting.body).toMatchObject([{ id: made.body.id, registration: '12345678', area: 'Jordaan', owner: { name: 'Bella' } }]);
    expect((await boss.call<VenueToReview[]>('POST', `/operator/venues/${made.body.id}`, { verdict: 'approve' })).body).toEqual([]);
    expect((await boss.call('POST', `/operator/venues/${made.body.id}`, { verdict: 'decline' })).body.error.code).toBe('not_allowed_now');
    await w.tick();
    expect(w.mails).toContainEqual(expect.objectContaining({ to: owner.session.profile.email, subject: 'Bar Bellini is open for bookings' }));
    expect((await lookFor(guest, 'Bellini', 'bar')).body.cards.map((c) => c.name)).toEqual(['Bar Bellini']);
    expect((await hold(guest, 1)).body.status).toBe('held');
  });

  it('stays out of sight when it turns out not to exist', async () => {
    const boss = await makeOperator(w);
    const owner = await w.join('Nep');
    const made = await owner.call<Venue>('POST', '/partner/venues', input({ name: 'Nergens' }));
    await boss.call('POST', `/operator/venues/${made.body.id}`, { verdict: 'decline', reason: 'The number belongs to a garage.' });
    await w.tick();
    expect(w.mails.find((m) => m.to === owner.session.profile.email)!.text).toContain('The number belongs to a garage.');
    expect((await owner.call<Session>('GET', '/me')).body.venues).toMatchObject([{ state: 'declined' }]);
    expect((await (await w.join()).call('GET', `/venues/${made.body.id}`)).status).toBe(404);
  });

  it('tells guests how to find and reach it, on its page and with a booking', async () => {
    const boss = await makeOperator(w);
    const [owner, guest] = [await w.join('Vera'), await w.join()];
    const { body: v } = await owner.call<Venue>('POST', '/partner/venues', input({ name: 'Bar Vera' }));
    const contact = { street: 'Damrak 1', postcode: '1012 LG', phone: '020-1234567', website: 'https://bellini.example/' };
    expect((await boss.call<VenueToReview[]>('GET', '/operator/venues')).body.find((x) => x.id === v.id)).toMatchObject({ contact });
    await boss.call('POST', `/operator/venues/${v.id}`, { verdict: 'approve' });
    expect((await guest.call<VenuePage>('GET', `/venues/${v.id}`)).body).toMatchObject({ contact, registration: '12345678' });
    const booked = await w.book(guest, { venueId: v.id, tableId: tableFor(v, 2), startsAt: evening('19:00') });
    expect(booked.venue.contact).toEqual(contact);
    await w.tick();
    const mail = w.mails.find((m) => m.to === guest.session.profile.email && m.subject.startsWith('Your table at Bar Vera'))!;
    expect(mail.text).toContain('Bar Vera, Damrak 1, 1012 LG Amsterdam');
    expect(mail.text).toContain('Phone: 020-1234567');
    expect(mail.html).toContain('href="tel:+31201234567"');
    expect(mail.calendar!.replace(/\r\n /g, '')).toContain('LOCATION:Bar Vera\\, Damrak 1\\, 1012 LG Amsterdam');

    // A search engine reads the same, and gets to know no other place than the real ones.
    const { facts } = (await previewOf(w.s, `/venue/${v.id}`, 'https://sento.example'))!;
    expect(facts).toMatchObject({
      '@type': 'BarOrPub', name: 'Bar Vera', url: `https://sento.example/venue/${v.id}`, telephone: '+31201234567', address: { streetAddress: 'Damrak 1', postalCode: '1012 LG', addressLocality: 'Amsterdam', addressCountry: 'NL' },
    });
    expect((await previewOf(w.s, '/venue/eu_rookrund', 'https://sento.example'))!.facts).toBeUndefined();
    const real = (await w.s.venues.real()).map((x) => x.id);
    expect(real).toContain(v.id);
    expect(real).not.toContain('eu_rookrund');

    // The owner corrects it. What is not sent stays, and what cannot be right is refused.
    const save = (over: object) => owner.call<Venue & { error: { data: object } }>('PUT', `/partner/venues/${v.id}/settings`, { ...settingsOf(v), ...over });
    expect((await save({ contact: { ...contact, phone: '06 12345678' } })).body.contact!.phone).toBe('06 12345678');
    expect((await save({ about: 'Small and loud.' })).body).toMatchObject({ about: 'Small and loud.', contact: { phone: '06 12345678' } });
    expect((await save({ contact: { ...contact, postcode: '12' } })).body.error.data).toEqual({ field: 'postcode' });
  });

  it('needs a real company number', async () => {
    expect((await (await w.join()).call('POST', '/partner/venues', input({ registration: '1234567' }))).body.error).toMatchObject({ code: 'invalid', data: { field: 'registration' } });
  });

  it('tells nobody whose address something is, until somebody has looked at it', async () => {
    const [boss, owner, somebody] = [await makeOperator(w), await w.join('Curious'), await w.join('Private Person')];
    const place = (await owner.call<Venue>('POST', '/partner/venues', input({ name: 'Just To Look' }))).body.id;
    const { email } = somebody.session.profile;
    const add = (who: string) => owner.call<{ name: string; email: string }[]>('PUT', `/partner/venues/${place}/members`, { email: who, role: 'host' });
    expect((await add(email)).body.find((m) => m.email === email)).toMatchObject({ name: '' });
    await boss.call('POST', `/operator/venues/${place}`, { verdict: 'approve' });
    expect((await add(email)).body.find((m) => m.email === email)).toMatchObject({ name: 'Private Person' });
    // Two of the ten in this hour are gone. Nobody goes through a list of addresses like this.
    const tries = [];
    for (let i = 0; i < 10; i++) tries.push((await add(`guess${i}@example.com`)).status);
    expect(tries).toEqual([...Array(8).fill(404), 429, 429]);
  });

  it('waits its turn when somebody sends one after the other', async () => {
    const boss = await makeOperator(w);
    const eager = await w.join('Eager');
    const send = (n: number) => eager.call<Venue & { error: { code: string } }>('POST', '/partner/venues', input({ name: `Place ${n}` }));
    const all = await Promise.all(Array.from({ length: 8 }, (_, n) => send(n)));
    expect(all.map((r) => (r.status === 200 ? 'sent' : r.body.error.code)).sort()).toEqual([...Array(3).fill('one_at_a_time'), ...Array(5).fill('sent')]);
    await boss.call('POST', `/operator/venues/${all.find((r) => r.status === 200)!.body.id}`, { verdict: 'approve' });
    expect((await send(9)).status).toBe(200);
  });

  it('cannot be fast food', async () => {
    const owner = await w.join();
    for (const style of [{ tableService: false, counterService: true }, { tableService: true, counterService: true }]) {
      expect((await owner.call('POST', '/partner/venues', input(style))).body.error.code).toBe('not_table_service');
    }
  });
});

describe('pictures', () => {
  const png = (width: number, height: number, tail = '') => {
    const b = Buffer.alloc(64 + tail.length);
    b.writeUInt32BE(0x89504e47, 0);
    b.write('IHDR', 12, 'latin1');
    b.writeUInt32BE(width, 16);
    b.writeUInt32BE(height, 20);
    b.write(tail, 64);
    return b;
  };
  const send = async (who: Person, venue: string, bytes: Buffer, type = 'image/png') => {
    const r = await w.app.inject({ method: 'POST', url: `/v1/partner/venues/${venue}/photos`, payload: bytes, headers: { authorization: `Bearer ${who.token}`, 'content-type': type } });
    return { status: r.statusCode, body: r.json<Photo & { error: { code: string } }>() };
  };

  it('are kept, shown to everybody, and put in the order the owner likes', async () => {
    const owner = await makeOwner(w);
    const [a, b] = [(await send(owner, 'eu_rookrund', png(1600, 900, 'a'))).body, (await send(owner, 'eu_rookrund', png(800, 1200, 'b'))).body];
    expect([a.width, a.height, b.width, b.height]).toEqual([1600, 900, 800, 1200]);
    expect((await owner.call<Venue>('PUT', url('/photos'), { photos: [b.id, a.id] })).body.photos).toEqual([b, a]);
    const guest = await w.join();
    expect((await guest.call<VenuePage>('GET', '/venues/eu_rookrund')).body.photos).toEqual([b, a]);
    const seen = await w.app.inject(`/v1/photos/${a.id}`);
    expect([seen.statusCode, seen.headers['content-type'], seen.headers['cache-control'], seen.rawPayload.equals(png(1600, 900, 'a'))]).toEqual([200, 'image/png', 'public, max-age=31536000, immutable', true]);
    const offer: Offer = { id: 'pic', kind: 'offer', title: 'Oysters', body: 'Six for ten', from: FRIDAY, to: FRIDAY, services: ['dinner'], photo: { id: a.id, width: 1, height: 1 } };
    expect((await owner.call<Venue>('PUT', url('/offers'), offer)).body.offers[0]!.photo).toEqual(a);
  });

  it('are only pictures, and only of this venue', async () => {
    const [owner, other] = [await makeOwner(w), await makeOwner(w, 'eu_stilleuur')];
    expect((await send(owner, 'eu_rookrund', Buffer.from('<svg onload=alert(1)>'.padEnd(200)), 'image/png')).body.error.code).toBe('photo_refused');
    expect((await send(owner, 'eu_rookrund', png(20, 20))).body.error.code).toBe('photo_refused');
    expect((await send(owner, 'eu_rookrund', Buffer.alloc(4 * 1024 * 1024))).status).toBe(413);
    expect((await send(await w.join(), 'eu_rookrund', png(800, 800))).status).toBe(403);
    const theirs = (await send(other, 'eu_stilleuur', png(800, 800))).body;
    expect((await owner.call('PUT', url('/photos'), { photos: [theirs.id] })).body.error.code).toBe('invalid');
  });

  it('take little room until somebody has looked at the place', async () => {
    const owner = await w.join('Foto');
    const place = (await owner.call<Venue>('POST', '/partner/venues', { name: 'Kiekje', kind: 'bar', marketId: 'nl', area: 'Jordaan', town: 'Amsterdam', registration: '12345678', location: DAM, contact: CONTACT, tastes: [], drinks: ['wine'], moods: ['quiet'], tableService: true, counterService: false, floors: makeFloors('pub', 'draft') })).body;
    const pool = w.s.dbs.region('eu');
    await pool.query(`INSERT INTO photos (id, venue_id, type, width, height, bytes) SELECT 'eu_iroom' || i, $1, 'image/png', 200, 200, '' FROM generate_series(1, 19) i`, [place.id]);
    expect((await send(owner, place.id, png(300, 200))).status).toBe(200);
    expect((await send(owner, place.id, png(300, 200))).body.error.code).toBe('no_room');
    // All such places together have a limit too.
    await pool.query(`DELETE FROM photos WHERE venue_id = $1`, [place.id]);
    await pool.query(`INSERT INTO photos (id, venue_id, type, width, height, bytes) SELECT 'eu_ihuge' || i, $1, 'image/png', 200, 200, decode(repeat('00', 21 * 1024 * 1024), 'hex') FROM generate_series(1, 10) i`, [place.id]);
    expect((await send(owner, place.id, png(300, 200))).body.error.code).toBe('no_room');
    expect((await send(await makeOwner(w), 'eu_rookrund', png(300, 200))).status).toBe(200);
    await pool.query(`DELETE FROM photos WHERE venue_id = $1`, [place.id]);
  });

  it('that nobody uses are thrown away after a day', async () => {
    const owner = await makeOwner(w, 'eu_stilleuur');
    const [used, forgotten] = [(await send(owner, 'eu_stilleuur', png(900, 900, 'used'))).body, (await send(owner, 'eu_stilleuur', png(900, 900, 'not'))).body];
    await owner.call('PUT', '/partner/venues/eu_stilleuur/photos', { photos: [used.id] });
    const pool = w.s.dbs.region('eu');
    await pool.query(`UPDATE photos SET created_at = created_at - interval '2 days'`);
    await w.s.photos.tidy(pool);
    const left = (await pool.query<{ id: string }>('SELECT id FROM photos')).rows.map((r) => r.id);
    expect(left).toContain(used.id);
    expect(left).not.toContain(forgotten.id);
  });

  it('are measured whatever kind they are', () => {
    const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108038405000301220002110103110100ffda', 'hex');
    expect(lookAt(jpeg)).toEqual({ type: 'image/jpeg', width: 1280, height: 900 });
    const webp = Buffer.alloc(40);
    webp.write('RIFF', 0, 'latin1');
    webp.write('WEBPVP8X', 8, 'latin1');
    webp.writeUIntLE(1599, 24, 3);
    webp.writeUIntLE(1199, 27, 3);
    expect(lookAt(webp)).toEqual({ type: 'image/webp', width: 1600, height: 1200 });
    expect(lookAt(Buffer.from('GIF89a'.padEnd(64)))).toBeNull();
  });
});

describe('the sample data', () => {
  it('has history that adds up', async () => {
    const fresh = await makeWorld({ venues: [] });
    try {
      const owner = await fresh.join('Sample owner');
      const done = await seed(fresh.s, { ownerId: owner.id, daysBack: 28, daysAhead: 7 });
      expect(done.venues).toBe(sampleVenues(() => FRIDAY).length);
      expect(done.reservations).toBeGreaterThan(20_000);
      expect(await seed(fresh.s, { ownerId: owner.id, daysBack: 1, daysAhead: 1 })).toEqual({ venues: 0, reservations: 0 });
      const { body } = await owner.call<VenueInsights>('GET', '/partner/venues/eu_rookrund/insights');
      expect(body.covers).toHaveLength(28);
      expect(body.covers.every((c) => c.guests > 0)).toBe(true);
      expect(body.missed / (body.kept + body.missed)).toBeLessThan(0.1);
      // Out of sight when the real ones come, and back when somebody wants them back.
      const seen = async () => (await fresh.s.dbs.region('eu').query<{ n: number }>(`SELECT count(*)::int AS n FROM venues WHERE state = 'open'`)).rows[0]!.n;
      expect([await hideSamples(fresh.s), await seen()]).toEqual([done.venues, 0]);
      // Another operator in the settings takes over, and the one before is out.
      const next = await fresh.join('Next owner');
      // These samples are from before tables could go together, and somebody has taken the ones in one place apart.
      const eu = fresh.s.dbs.region('eu');
      await eu.query(`DELETE FROM tables WHERE parts IS NOT NULL AND venue_id <> 'eu_meel'`);
      await eu.query(`UPDATE tables SET removed_at = now() WHERE parts IS NOT NULL OR id = 'eu_rookrund_t4'`);
      await seed(fresh.s, { ownerId: next.id, daysBack: 1, daysAhead: 1 });
      const groups = async (id: string) => (await fresh.s.venues.fresh(eu, id)).floors.flatMap((f) => f.joined ?? []).map((j) => j.id);
      expect(await groups('eu_rookrund')).toEqual(['eu_rookrund_j11-12']);
      expect(await groups('eu_meel')).toEqual([]);
      expect([(await next.call('GET', '/partner/venues/eu_rookrund')).status, (await owner.call('GET', '/partner/venues/eu_rookrund')).status]).toEqual([200, 403]);
      expect(await seen()).toBe(done.venues);
      const books = await fresh.accounts('eu');
      expect(Object.values(books).reduce((a, b) => a + b, 0)).toBe(0);

      // A week later: those evenings have had their ending, new ones are filled, and the worker leaves them alone.
      const mine = await fresh.book(await fresh.join(), { startsAt: evening('19:00', '2027-01-20'), tableId: tableFor(await fresh.s.venues.get('eu_rookrund'), 2) });
      // One of them still has an offer from an earlier version of the samples, and one of its own.
      const own = { id: 'eu_rookrund_ok3j9x2ab', kind: 'offer', title: 'Our own', body: 'x', from: FRIDAY, to: FRIDAY, services: ['dinner'] };
      await fresh.s.dbs.region('eu').query(`UPDATE venues SET doc = jsonb_set(doc, '{offers}', $1) WHERE id = 'eu_rookrund'`, [JSON.stringify([own, { ...own, id: 'eu_rookrund_o0', title: 'Older' }])]);
      fresh.clock.to(evening('15:00', '2027-01-17'));
      await fresh.tick();
      await keepSamplesFresh(fresh.s);
      const { rows } = await fresh.s.dbs.region('eu').query<{ open: number; ended: number; last: string }>(
        `SELECT count(*) FILTER (WHERE status = 'confirmed' AND upper(during) < $1)::int AS open, count(*) FILTER (WHERE status = 'completed' AND business_date >= '2027-01-09')::int AS ended,
                max(business_date) AS last FROM reservations WHERE sample`, [new Date(fresh.clock.now)]);
      expect(rows[0]).toMatchObject({ open: 0, last: '2027-01-27' });
      expect(rows[0]!.ended).toBeGreaterThan(1000);
      expect((await fresh.read(mine.id)).status).toBe('confirmed');
      expect(Object.values(await fresh.accounts('eu')).reduce((a, b) => a + b, 0)).toBe(0);
      const { offers } = await fresh.s.venues.get('eu_rookrund');
      expect(offers.map((o) => o.title)).toEqual(['Our own', 'Butcher’s lunch', 'Carving night']);
      expect(offers.slice(1).every((o) => o.days?.length && o.from === '2027-01-17')).toBe(true);
      // What is older than two weeks has made room, and only that.
      const oldest = await fresh.s.dbs.region('eu').query<{ day: string }>('SELECT min(business_date) AS day FROM reservations WHERE sample');
      expect(oldest.rows[0]!.day).toBe('2027-01-03');
      const again = (await fresh.s.dbs.region('eu').query<{ n: number }>('SELECT count(*)::int AS n FROM ledger')).rows[0]!.n;
      await keepSamplesFresh(fresh.s);
      expect((await fresh.s.dbs.region('eu').query<{ n: number }>('SELECT count(*)::int AS n FROM ledger')).rows[0]!.n).toBe(again);
    } finally {
      await fresh.close();
    }
  }, 60_000);
});
