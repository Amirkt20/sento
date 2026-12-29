import { createServer, type Server } from 'node:http';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { GuestReservation, Reservation } from '@sento/core';
import { SentoError } from '@sento/core';
import { readConfig } from '../src/config.ts';
import { StripePayments } from '../src/payments.ts';
import { complete } from '../src/prepare.ts';
import { transaction } from '../src/tx.ts';
import { evening, makeOwner, makeWorld, request, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld({ env: { PLATFORM_FEE_BPS: '250' } });
});
afterAll(() => w.close());
beforeEach(async () => {
  for (const pool of w.s.dbs.regions.values()) await pool.query('TRUNCATE reservations, payments, ledger, waitlist, notices, outbox, jobs, idempotency, reviews');
  w.payments.refunds.length = 0;
  w.payments.transfers.length = 0;
  w.errors.length = 0;
  w.clock.to(evening('14:00'));
});

const webhook = (r: { id: string }, amount = 3000, ref = `fake_${r.id}`) => request(w.app, 'POST', '/webhooks/payments', { type: 'paid', reservationId: r.id, ref, amount });

describe('a payment the bank wants to check first', () => {
  it('is finished by the webhook, however many times that arrives', async () => {
    const guest = await w.join();
    const held = await w.hold(guest);
    const pay = await guest.call<{ reservation: GuestReservation; clientSecret: string }>('POST', `/reservations/${held.body.id}/pay`, { paymentMethod: 'needs_guest', note: 'By the window, please' });
    expect(pay.body).toMatchObject({ clientSecret: 'fake_secret', reservation: { status: 'held' } });
    const answers = await Promise.all(Array.from({ length: 5 }, () => webhook(held.body)));
    expect(answers.map((a) => a.status)).toEqual([204, 204, 204, 204, 204]);
    expect(await w.read(held.body.id)).toMatchObject({ status: 'confirmed', deposit_status: 'paid', note: 'By the window, please' });
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: -3000 });
  });

  it('still counts when it lands after the hold, if the table is free', async () => {
    const guest = await w.join();
    const held = await w.hold(guest);
    w.clock.now += 20 * 60_000;
    await w.tick();
    expect((await w.read(held.body.id)).status).toBe('expired');
    await webhook(held.body);
    expect((await w.read(held.body.id)).status).toBe('confirmed');
  });

  it('is sent back when somebody else has the table by then', async () => {
    const [slow, quick] = [await w.join(), await w.join()];
    const held = await w.hold(slow);
    w.clock.now += 20 * 60_000;
    const winner = await w.book(quick);
    await webhook(held.body);
    await w.tick();
    expect(await w.read(held.body.id)).toMatchObject({ status: 'expired', deposit_status: 'refunded' });
    expect((await w.read(winner.id)).status).toBe('confirmed');
    // The attempt to confirm left nothing behind: no "your table is confirmed" for a table they did not get.
    expect((await slow.call<{ kind: string }[]>('GET', '/notices')).body.map((n) => n.kind)).toEqual(['deposit_returned']);
    expect(w.payments.refunds).toMatchObject([{ ref: `fake_${held.body.id}`, amount: 3000 }]);
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: -3000 });
  });

  it('is sent back when the same booking is paid twice, and cancelling later returns the other one', async () => {
    const guest = await w.join();
    const r = await w.book(guest, { startsAt: evening('19:00', '2027-01-20') });
    await webhook(r, 3000, 'fake_second_card');
    await w.tick();
    expect(w.payments.refunds).toMatchObject([{ ref: 'fake_second_card', amount: 3000 }]);
    expect(await w.read(r.id)).toMatchObject({ status: 'confirmed', deposit_status: 'paid' });

    await guest.call('POST', `/reservations/${r.id}/cancel`);
    await w.tick();
    expect(w.payments.refunds.map((x) => x.ref)).toEqual(['fake_second_card', `fake_${r.id}`]);
    expect(await w.accounts()).toEqual({ processor: 0, deposits: 0 });
  });
});

describe('a refused card', () => {
  it('leaves the table on hold for another try', async () => {
    const guest = await w.join();
    const held = await w.hold(guest);
    expect((await guest.call('POST', `/reservations/${held.body.id}/pay`, { paymentMethod: 'declined' })).body.error.code).toBe('payment_failed');
    expect((await w.read(held.body.id)).status).toBe('held');
    expect((await guest.call<{ reservation: GuestReservation }>('POST', `/reservations/${held.body.id}/pay`, {})).body.reservation.status).toBe('confirmed');
  });
});

describe('the venue’s share', () => {
  const visit = async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest);
    w.clock.to(evening('19:00'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: r.id });
    await owner.call<Reservation>('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 9000 });
    return { r, owner };
  };

  it('waits until there is a bank account, then goes out once, less the platform’s fee', async () => {
    const { r, owner } = await visit();
    await w.tick();
    expect(w.payments.transfers).toEqual([]);
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: 0, 'venue:eu_rookrund': -2925, fees: -75 });

    await owner.call('POST', '/partner/venues/eu_rookrund/payouts');
    w.clock.now += 7 * 3_600_000;
    await w.tick();
    await w.tick();
    expect(w.payments.transfers).toEqual([{ account: 'fake_acct_eu_rookrund', amount: 2925, key: `transfer:${r.id}` }]);
    expect(await w.accounts()).toEqual({ processor: 75, deposits: 0, 'venue:eu_rookrund': 0, fees: -75 });
    expect((await owner.call('GET', '/partner/venues/eu_rookrund/balance')).body).toEqual({ currency: 'EUR', earned: 2925, paidOut: 2925 });
  });

  it('is tried again when the processor is down, and never paid twice', async () => {
    await visit();
    await w.s.dbs.region('eu').query(`UPDATE venues SET payout_account = 'fake:acct_1' WHERE id = 'eu_rookrund'`);
    const real = w.payments.transfer.bind(w.payments);
    let calls = 0;
    w.payments.transfer = async (to, key) => {
      calls++;
      await real(to, key); // the money moves, but the answer is lost on the way back
      if (calls < 3) throw new Error('connection reset');
    };
    for (let i = 0; i < 6; i++) {
      await w.tick();
      w.clock.now += 60_000;
    }
    w.payments.transfer = real;
    expect(calls).toBe(3);
    expect(w.payments.transfers).toHaveLength(1);
    expect(await w.accounts()).toMatchObject({ 'venue:eu_rookrund': 0 });
  });
});

describe('the ledger', () => {
  it('refuses an entry that does not add up, and any later change', async () => {
    const r = await w.book(await w.join());
    const pool = w.s.dbs.region('eu');
    await expect(transaction(pool, async (tx) => tx.post(r, 'wrong', [['processor', 100], ['deposits', -99]]))).rejects.toThrow(/does not add up/);
    await expect(pool.query('UPDATE ledger SET amount = 1')).rejects.toThrow(/cannot be changed/);
    await expect(pool.query('DELETE FROM ledger')).rejects.toThrow(/cannot be changed/);
  });
});

describe('Stripe', () => {
  let server: Server;
  let stripe: StripePayments;
  const seen: { method: string; url: string; body: URLSearchParams; key: string | undefined }[] = [];
  let next: { status: number; body: object } | ((method: string) => { status: number; body: object }) = { status: 200, body: {} };
  let base = '';
  beforeAll(async () => {
    server = createServer((q, r) => {
      let body = '';
      q.on('data', (c) => (body += c)).on('end', () => {
        seen.push({ method: q.method!, url: q.url!, body: new URLSearchParams(body), key: q.headers['idempotency-key'] as string | undefined });
        const answer = typeof next === 'function' ? next(q.method!) : next;
        r.writeHead(answer.status, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    stripe = new StripePayments({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_API_BASE: base });
  });
  afterAll(() => server.close());
  beforeEach(() => void (seen.length = 0));

  it('asks for the right amount and names the booking', async () => {
    next = { status: 200, body: { id: 'pi_1', status: 'succeeded' } };
    const done = await stripe.charge({ reservationId: 'eu_r1', amount: 3000, currency: 'EUR', method: 'ctoken_1', returnUrl: 'https://sento.example/booking/eu_r1' });
    expect(done).toEqual({ status: 'paid', ref: 'pi_1' });
    expect(seen[0]!.url).toBe('/v1/payment_intents');
    expect(Object.fromEntries(seen[0]!.body)).toMatchObject({ amount: '3000', currency: 'eur', confirm: 'true', confirmation_token: 'ctoken_1', 'metadata[reservation_id]': 'eu_r1', transfer_group: 'eu_r1' });
    expect(seen[0]!.key).toBe('charge:eu_r1:ctoken_1');
  });

  it('passes on what the bank says', async () => {
    next = { status: 200, body: { id: 'pi_2', status: 'requires_action', client_secret: 'pi_2_secret' } };
    expect(await stripe.charge({ reservationId: 'eu_r2', amount: 1, currency: 'EUR', method: 'm', returnUrl: 'https://x.example' })).toEqual({ status: 'needs_guest', ref: 'pi_2', clientSecret: 'pi_2_secret' });
    next = { status: 402, body: { error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } } };
    await expect(stripe.charge({ reservationId: 'eu_r3', amount: 1, currency: 'EUR', method: 'm', returnUrl: 'https://x.example' })).rejects.toMatchObject({ code: 'payment_failed' });
  });

  it('refunds and transfers with a key that makes a repeat harmless', async () => {
    next = { status: 200, body: { id: 're_1' } };
    await stripe.refund('pi_1', 1200, 'refund:x');
    await stripe.transfer({ account: 'acct_1', amount: 1800, currency: 'EUR', reservationId: 'eu_r1' }, 'transfer:eu_r1');
    expect(seen.map((s) => [s.url, s.key])).toEqual([['/v1/refunds', 'refund:x'], ['/v1/transfers', 'transfer:eu_r1']]);
    expect(Object.fromEntries(seen[0]!.body)).toEqual({ payment_intent: 'pi_1', amount: '1200' });
  });

  it('asks for the reports itself, once for each key and address, and keeps the secret', async () => {
    const url = 'https://sento.example/v1/webhooks/payments';
    let made = 0;
    next = (method) => (method === 'GET' ? {
      status: 200, body: { object: 'list', has_more: false, data: [{ id: 'we_lost', url, metadata: { made_by: 'sento' } }, { id: 'we_by_hand', url, metadata: {} }, { id: 'we_elsewhere', url: 'https://other.example', metadata: { made_by: 'sento' } }] },
    } : { status: 200, body: { id: 'we_new', secret: `whsec_${++made}` } });
    const { STRIPE_WEBHOOK_SECRET: _none, ...rest } = w.s.config;
    const settings = { ...rest, PAYMENTS: 'stripe' as const, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_API_BASE: base, WEB_ORIGIN: 'https://sento.example' };
    // Two servers that start at the same moment.
    const secrets = (await Promise.all([complete(settings), complete(settings)])).map((c) => c.STRIPE_WEBHOOK_SECRET);
    expect(new Set(secrets).size).toBe(1);
    expect(seen.filter((s) => s.method === 'POST')).toHaveLength(1);
    expect(seen.filter((s) => s.method === 'DELETE').map((s) => s.url)).toEqual(['/v1/webhook_endpoints/we_lost']);
    expect(Object.fromEntries(seen.find((s) => s.method === 'POST')!.body)).toEqual({ url, 'enabled_events[0]': 'payment_intent.succeeded', 'metadata[made_by]': 'sento' });
    expect((await complete({ ...settings, STRIPE_SECRET_KEY: 'sk_test_y' })).STRIPE_WEBHOOK_SECRET).not.toBe(secrets[0]);
    expect((await complete({ ...settings, STRIPE_WEBHOOK_SECRET: 'whsec_by_hand' })).STRIPE_WEBHOOK_SECRET).toBe('whsec_by_hand');

    next = { status: 401, body: { error: { type: 'invalid_request_error', message: 'Invalid API Key provided.' } } };
    await expect(complete({ ...settings, STRIPE_SECRET_KEY: 'sk_test_z' })).rejects.toThrow(/Invalid API Key provided\. Make a webhook there by hand/);
    // Nothing half done stays behind: the next start tries again.
    next = () => ({ status: 200, body: { object: 'list', has_more: false, data: [], id: 'we_new', secret: 'whsec_later' } });
    expect((await complete({ ...settings, STRIPE_SECRET_KEY: 'sk_test_z' })).STRIPE_WEBHOOK_SECRET).toBe('whsec_later');
  });

  it('believes a webhook only when it is signed with our secret', () => {
    const body = JSON.stringify({ id: 'evt_1', object: 'event', type: 'payment_intent.succeeded', data: { object: { id: 'pi_1', amount_received: 3000, metadata: { reservation_id: 'eu_r1' } } } });
    const signed = (secret: string, timestamp = Math.floor(Date.now() / 1000)) => Stripe.webhooks.generateTestHeaderString({ payload: body, secret, timestamp });
    expect(stripe.readEvent(Buffer.from(body), signed('whsec_test'))).toEqual({ type: 'paid', ref: 'pi_1', reservationId: 'eu_r1', amount: 3000 });
    const refused = (fn: () => unknown) => expect(fn).toThrow(SentoError);
    refused(() => stripe.readEvent(Buffer.from(body), signed('whsec_other')));
    refused(() => stripe.readEvent(Buffer.from(body.replace('3000', '1')), signed('whsec_test')));
    refused(() => stripe.readEvent(Buffer.from(body), signed('whsec_test', 1_600_000_000)));
    refused(() => stripe.readEvent(Buffer.from(body), undefined));
  });
});

describe('from pretend payments to Stripe', () => {
  const become = (name: 'fake' | 'stripe_test') => void Object.assign(w.payments, { name });
  afterEach(() => become('fake'));

  it('sends nobody money that never came in, and still closes the books', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    await owner.call('POST', '/partner/venues/eu_rookrund/payouts');
    const [cancelled, visited] = [await w.book(guest, { startsAt: evening('19:00', '2027-01-20') }), await w.book(guest)];

    become('stripe_test');
    await guest.call('POST', `/reservations/${cancelled.id}/cancel`);
    w.clock.to(evening('19:00'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: visited.id });
    await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${visited.id}/bill`, { total: 9000 });
    await w.tick();
    expect([w.payments.refunds, w.payments.transfers, w.errors]).toEqual([[], [], []]);
    expect((await owner.call('GET', '/partner/venues/eu_rookrund/balance')).body).toEqual({ currency: 'EUR', earned: 2925, paidOut: 2925 });
  });

  it('asks a venue for its bank details again', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    await owner.call('POST', '/partner/venues/eu_rookrund/payouts');
    become('stripe_test');
    const r = await w.book(guest);
    w.clock.to(evening('19:00'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: r.id });
    await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 9000 });
    await w.tick();
    expect(w.payments.transfers).toEqual([]);
    await owner.call('POST', '/partner/venues/eu_rookrund/payouts');
    w.clock.now += 7 * 3_600_000;
    await w.tick();
    expect(w.payments.transfers).toMatchObject([{ account: 'fake_acct_eu_rookrund', amount: 2925 }]);
  });
});

describe('the configuration', () => {
  const base = { DIRECTORY_URL: 'postgres://x', REGION_URLS: 'eu=postgres://x', JWT_SECRET: 'x'.repeat(40) };
  it('will not start a real server that hands out tables for free', () => {
    expect(() => readConfig({ ...base, NODE_ENV: 'production' })).toThrow(/PAYMENTS=fake/);
    expect(() => readConfig({ ...base, PAYMENTS: 'stripe' })).toThrow(/STRIPE_SECRET_KEY/);
    // The keys alone are enough to switch it on.
    expect(readConfig({ ...base, NODE_ENV: 'production', STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1' }).PAYMENTS).toBe('stripe');
    expect(() => readConfig({ ...base, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
  });
});
