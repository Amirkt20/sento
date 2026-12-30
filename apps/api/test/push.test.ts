import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify, type ECDH } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SiteSettings } from '@sento/core';
import { isCarrier, makePushKey, publicPushKey, seal } from '../src/push.ts';
import { evening, makeOwner, makeWorld, type Person, type World } from './world.ts';

const raw = (text: string) => Buffer.from(text, 'base64url');

/** What a browser does with a message: the other half of RFC 8291, written down separately so that it proves something. */
function unseal(body: Buffer, browser: ECDH, auth: Buffer): string {
  const [salt, length] = [body.subarray(0, 16), body[20]!];
  const [theirs, sealed] = [body.subarray(21, 21 + length), body.subarray(21 + length)];
  const derive = (secret: Uint8Array, seasoning: Uint8Array, info: Uint8Array, n: number) => Buffer.from(hkdfSync('sha256', secret, seasoning, info, n));
  const secret = derive(browser.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), browser.getPublicKey(), theirs]), 32);
  const open = createDecipheriv('aes-128-gcm', derive(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), derive(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  open.setAuthTag(sealed.subarray(-16));
  const text = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
  expect(text.at(-1)).toBe(2);
  return text.subarray(0, -1).toString();
}

describe('a sealed message', () => {
  it('is byte for byte the example in RFC 8291', () => {
    const pair = createECDH('prime256v1');
    pair.setPrivateKey(raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
    const sealed = seal('When I grow up, I want to be a watermelon', {
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg',
    }, { pair, salt: raw('DGv6ra1nlYgDCS1FRnbzlw') });
    expect(sealed.toString('base64url')).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('is different every time, and only the browser it is for can open it', () => {
    const [browser, stranger, auth] = [createECDH('prime256v1'), createECDH('prime256v1'), randomBytes(16)];
    const to = { p256dh: browser.generateKeys().toString('base64url'), auth: auth.toString('base64url') };
    stranger.generateKeys();
    const [first, second] = [seal('Table 7 is free ✓', to), seal('Table 7 is free ✓', to)];
    expect(first.equals(second)).toBe(false);
    expect(unseal(first, browser, auth)).toBe('Table 7 is free ✓');
    expect(() => unseal(first, stranger, auth)).toThrow();
  });
});

describe('where notifications may go', () => {
  it('is to the services of the browsers, and nowhere else', () => {
    for (const yes of [
      'https://fcm.googleapis.com/fcm/send/abc:123', 'https://updates.push.services.mozilla.com/wpush/v2/gAAA', 'https://web.push.apple.com/QGqX', 'https://wns2-par02p.notify.windows.com/w/?token=BQY',
    ]) expect([yes, isCarrier(yes)]).toEqual([yes, true]);
    for (const no of [
      'http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/latest/meta-data', 'https://fcm.googleapis.com.example.com/x', 'https://example.com/fcm.googleapis.com', 'https://fcm.googleapis.com:8443/x',
      'https://me@fcm.googleapis.com/x', 'https://evilpush.apple.com/x', 'https://notify.windows.com.example.com/', 'not an address',
    ]) expect([no, isCarrier(no)]).toEqual([no, false]);
  });
});

describe('a phone in a pocket', () => {
  let w: World;
  let carrier: Server;
  let answer = 201;
  let carried: { path: string; headers: IncomingHttpHeaders; body: Buffer }[] = [];
  const at = (path: string) => `http://127.0.0.1:${(carrier.address() as AddressInfo).port}${path}`;
  beforeAll(async () => {
    carrier = createServer((request, response) => {
      const pieces: Buffer[] = [];
      request.on('data', (x: Buffer) => pieces.push(x)).on('end', () => {
        carried.push({ path: request.url!, headers: request.headers, body: Buffer.concat(pieces) });
        response.writeHead(answer).end();
      });
    });
    await new Promise<void>((done) => carrier.listen(0, '127.0.0.1', done));
    w = await makeWorld({ venues: ['eu_rookrund'] });
  });
  beforeEach(() => {
    answer = 201;
    carried = [];
    w.clock.to(evening('14:00'));
  });
  afterAll(async () => {
    carrier.close();
    await w.close();
  });

  let devices = 0;
  /** A browser that said yes. The address of our pretend carrier would not get past the front door, so it goes in through the back. */
  const phone = async (who: Person, side: 'guest' | 'venue') => {
    const [browser, auth, path] = [createECDH('prime256v1'), randomBytes(16), `/device/${++devices}`];
    await w.s.push.save(who.id, { endpoint: at(path), p256dh: browser.generateKeys().toString('base64url'), auth: auth.toString('base64url'), guest: side === 'guest', venue: side === 'venue' });
    return { path, read: () => carried.filter((c) => c.path === path).map((c) => ({ ...JSON.parse(unseal(c.body, browser, auth)) as { title: string; body: string; path: string; tag: string }, urgency: c.headers.urgency, ttl: Number(c.headers.ttl) })) };
  };

  it('tells the venue who is coming, who is late, who is at the door, and who is not coming', async () => {
    const [owner, host, guest] = [await makeOwner(w), await makeOwner(w, 'eu_rookrund', 'host'), await w.join('Noor')];
    const [tablet, own] = [await phone(host, 'venue'), await phone(guest, 'guest')];
    await phone(owner, 'guest'); // the owner only wants to hear about their own evenings
    const r = await w.book(guest);
    await w.tick();
    expect(tablet.read()).toEqual([{ title: 'Noor, 2 people', body: `Friday 8 January at 19:00. Table ${r.tableLabel} at Rook & Rund.`, path: '/venue-app', tag: `${r.id}-booked`, urgency: 'normal', ttl: 86_400 }]);
    expect(own.read()).toEqual([]); // they have just seen it on their screen
    expect(carried).toHaveLength(1);
    w.clock.to(evening('18:40'));
    await guest.call('POST', `/reservations/${r.id}/late`);
    await guest.call('POST', `/reservations/${r.id}/arrived`);
    const other = await w.book(await w.join('Bram'), { startsAt: evening('19:00', '2027-01-15') });
    await w.tick();
    carried = carried.slice(1);
    expect(tablet.read().map((m) => [m.title, m.urgency]).sort()).toEqual([['Bram, 2 people', 'normal'], ['Noor is at the door', 'high'], ['Noor is running late', 'high']]);
    expect(tablet.read().find((m) => /late/.test(m.title))!.body).toBe(`Table ${r.tableLabel}, 19:00. Keep it 15 minutes longer.`);
    carried = [];
    await w.s.bookings.cancel(await w.s.users.byId(other.guestId!), other.id);
    await w.tick();
    expect(tablet.read()).toMatchObject([{ title: 'Bram is not coming', body: `Friday 15 January at 19:00, 2 people. Table ${other.tableLabel} is free again.` }]);
  });

  it('tells a guest that a table opened, for as long as it is held', async () => {
    const [first, next] = [await w.join('Eva'), await w.join('Tim')];
    const SATURDAY = '2027-01-09';
    const r = await w.book(first, { startsAt: evening('19:00', SATURDAY) });
    await next.call('POST', '/waitlist', { venueId: 'eu_rookrund', date: SATURDAY, service: 'dinner', party: 2 });
    const pocket = await phone(next, 'guest');
    await first.call('POST', `/reservations/${r.id}/cancel`);
    await w.tick();
    const [message] = pocket.read();
    expect(message).toMatchObject({ title: 'A table came free at Rook & Rund', body: 'We are holding it for you until 14:10.', urgency: 'high', ttl: 600 });
    expect(message!.path).toMatch(/^\/checkout\/eu_/);
  });

  it('tells a guest about a new offer and about another table, and opens the right page', async () => {
    const [guest, owner] = [await w.join('Isa'), await makeOwner(w)];
    const pocket = await phone(guest, 'guest');
    await guest.call('PUT', '/saved/eu_rookrund', { news: true });
    const r = await w.book(guest, { tableId: 'eu_rookrund_t4', party: 4, startsAt: evening('19:00', '2027-01-16') });
    await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/move`, { tableId: 'eu_rookrund_t5' });
    await w.tick();
    expect(pocket.read()).toMatchObject([{ title: 'Rook & Rund: you have table 5', body: 'Saturday 16 January at 19:00. Everything else stays the same.', path: `/booking/${r.id}`, urgency: 'high' }]);
    carried = [];
    await owner.call('PUT', '/partner/venues/eu_rookrund/offers', { id: 'o_1', kind: 'event', title: 'Wine evening', body: 'Six glasses.', from: '2027-01-22', to: '2027-01-22', services: ['dinner'], photo: null });
    w.clock.now += 6 * 60_000;
    await w.tick();
    await w.tick();
    expect(pocket.read()).toMatchObject([{ title: 'New at Rook & Rund', body: 'Wine evening', path: '/venue/eu_rookrund', tag: 'eu_rookrund-offer', urgency: 'normal', ttl: 43_200 }]);
  });

  it('says nothing when it is too late to matter', async () => {
    const guest = await w.join('Lou');
    const pocket = await phone(guest, 'guest');
    const r = await w.book(guest, { startsAt: evening('20:00', '2027-01-18') });
    // The worker was down all evening.
    w.clock.to(evening('23:00', '2027-01-18'));
    await w.s.dbs.region('eu').query(`INSERT INTO jobs (kind, payload) VALUES ('push', $1)`, [{ userId: guest.id, notice: { id: 'eu_n1', kind: 'reminder', at: evening('17:00'), reservationId: r.id, venueId: r.venueId, venueName: '' } }]);
    await w.tick();
    expect(pocket.read()).toEqual([]);
  });

  it('is signed, so that the carrier knows who writes', async () => {
    const [host, guest] = [await makeOwner(w, 'eu_rookrund', 'host'), await w.join()];
    await phone(host, 'venue');
    await w.book(guest, { startsAt: evening('17:30', '2027-01-20') });
    await w.tick();
    const { headers } = carried.at(-1)!;
    const [, token, key] = /^vapid t=(\S+), k=(\S+)$/.exec(headers.authorization!)!;
    const settings = (await w.app.inject({ url: '/v1/settings' })).json<SiteSettings>();
    expect(key).toBe(settings.push);
    const [head, claims, signature] = token!.split('.') as [string, string, string];
    const point = raw(key!);
    const signer = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } });
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: signer, dsaEncoding: 'ieee-p1363' }, raw(signature))).toBe(true);
    const said = JSON.parse(raw(claims).toString()) as { aud: string; exp: number; sub: string };
    expect(said.aud).toBe(at(''));
    expect(said.exp - Date.now() / 1000).toBeLessThan(24 * 3600);
    expect(said.sub).toMatch(/^(https?:|mailto:)/);
    expect(headers).toMatchObject({ 'content-encoding': 'aes128gcm', ttl: '86400' });
  });

  it('tries again when the carrier is down, and forgets a phone that is gone', async () => {
    const [host, guest] = [await makeOwner(w, 'eu_rookrund', 'host'), await w.join('Kim')];
    const tablet = await phone(host, 'venue');
    const known = async () => (await w.s.dbs.directory.query('SELECT 1 FROM devices WHERE endpoint = $1', [at(tablet.path)])).rowCount;
    answer = 503;
    await w.book(guest, { startsAt: evening('17:30', '2027-01-21') });
    await w.tick();
    expect([tablet.read().length, await known()]).toEqual([1, 1]);
    answer = 201;
    w.clock.now += 60_000;
    await w.tick();
    expect(tablet.read().map((m) => m.tag)).toEqual([expect.any(String), tablet.read()[0]!.tag]); // the same tag, so the second takes the place of the first
    answer = 410;
    await w.book(guest, { startsAt: evening('17:30', '2027-01-22') });
    await w.tick();
    expect(await known()).toBe(0);
    w.errors.length = 0;
  });

  it('is only written down as a real browser introduces itself, and belongs to whoever signed in last', async () => {
    const [one, two] = [await w.join(), await w.join()];
    const pair = createECDH('prime256v1');
    const device = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: pair.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url'), guest: true, venue: false };
    const save = async (who: Person, over: object = {}) => (await who.call('PUT', '/me/device', { ...device, ...over })).status;
    expect(await save(one, { endpoint: 'https://example.com/' })).toBe(400);
    expect(await save(one, { endpoint: at('/x') })).toBe(400);
    expect(await save(one, { p256dh: 'short' })).toBe(400);
    expect((await w.app.inject({ method: 'PUT', url: '/v1/me/device', payload: device })).statusCode).toBe(401);
    const owners = async () => (await w.s.dbs.directory.query<{ user_id: string; guest: boolean; venue: boolean }>('SELECT user_id, guest, venue FROM devices WHERE endpoint = $1', [device.endpoint])).rows;
    expect(await save(one)).toBe(204);
    expect(await save(two, { venue: true })).toBe(204);
    // A new browser hears at once that it works, and one that we knew already does not.
    expect(w.carried).toEqual([device.endpoint]);
    expect(await owners()).toEqual([{ user_id: two.id, guest: true, venue: true }]);
    // Somebody who has moved on cannot switch it off for the next person.
    expect(await save(one, { guest: false })).toBe(204);
    expect(await owners()).toHaveLength(1);
    expect((await two.call<{ devices: object[] }>('GET', '/me/export')).body.devices).toEqual([{ through: 'fcm.googleapis.com', guest: true, venue: true, since: expect.any(String) }]);
    for (let i = 0; i < 12; i++) await save(two, { endpoint: `${device.endpoint}${i}` });
    expect((await w.s.push.of(two.id)).length).toBe(10);
    expect(await save(two, { endpoint: `${device.endpoint}11`, guest: false })).toBe(204);
    expect((await w.s.push.of(two.id)).length).toBe(9);
    expect((await two.call('DELETE', '/me')).status).toBe(204);
    expect(await w.s.push.of(two.id)).toEqual([]);
  });

  it('keeps its key, because every browser is tied to it', () => {
    const key = makePushKey();
    expect(raw(key)).toHaveLength(32);
    expect(raw(publicPushKey(key))).toHaveLength(65);
    expect(publicPushKey(key)).toBe(publicPushKey(key));
  });
});
