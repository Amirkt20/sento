import { createServer, type Server } from 'node:http';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { GuestReservation, Reservation, Statement } from '@sento/core';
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
  for (const pool of w.s.dbs.regions.values()) await pool.query('TRUNCATE claims, reservations, payments, ledger, waitlist, notices, outbox, jobs, idempotency, reviews');
  w.payments.refunds.length = 0;
  w.payments.transfers.length = 0;
  w.payments.cancelled.length = 0;
  w.payments.outcomes.clear();
  w.payments.unfinished.clear();
  w.errors.length = 0;
  w.mails.length = 0;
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

  it('is not our business when it is for something else on the same Stripe account', async () => {
    expect((await webhook({ id: 'shop_order_7' })).status).toBe(204);
    expect((await webhook({ id: 'nothing' })).status).toBe(204);
    // One that looks like ours and is not there has to be looked into.
    expect((await webhook({ id: 'eu_nobody' })).status).toBe(404);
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

describe('a payment nobody reported', () => {
  const atTheBank = async () => {
    const guest = await w.join();
    const held = await w.hold(guest);
    await guest.call('POST', `/reservations/${held.body.id}/pay`, { paymentMethod: 'needs_guest' });
    return { guest, id: held.body.id, ref: `fake_${held.body.id}` };
  };
  const later = async (seconds: number) => {
    w.clock.now += seconds * 1000;
    await w.tick();
  };

  it('is found within half a minute, so that nobody pays and has no table', async () => {
    const { id, ref } = await atTheBank();
    await later(25);
    expect((await w.read(id)).status).toBe('held');
    w.payments.outcomes.set(ref, { status: 'paid', amount: 3000 });
    await later(25);
    expect(await w.read(id)).toMatchObject({ status: 'confirmed', deposit_status: 'paid' });
    // The report comes after all, and changes nothing.
    await webhook({ id });
    await later(60);
    expect(await w.accounts()).toEqual({ processor: 3000, deposits: -3000 });
    expect([w.payments.cancelled, w.errors]).toEqual([[], []]);
  });

  it('is closed once the table is gone, so that nobody pays for nothing', async () => {
    const { id, ref } = await atTheBank();
    for (let i = 0; i < 20; i++) await later(60);
    expect((await w.read(id)).status).toBe('expired');
    expect(w.payments.cancelled).toEqual([ref]);
    await later(3600);
    expect([w.payments.cancelled, w.errors]).toEqual([[ref], []]);
  });

  it('is closed when the guest paid another way in the meantime', async () => {
    const { guest, id, ref } = await atTheBank();
    // The other card is a payment of its own.
    const charge = w.payments.charge;
    w.payments.charge = async () => ({ status: 'paid', ref: 'fake_other_card' });
    await guest.call('POST', `/reservations/${id}/pay`, {});
    w.payments.charge = charge;
    await later(25);
    expect([(await w.read(id)).status, w.payments.cancelled]).toEqual(['confirmed', [ref]]);
  });

  it('is left alone when the bank refused it: the guest can try again', async () => {
    const { id, ref } = await atTheBank();
    w.payments.outcomes.set(ref, { status: 'over' });
    await later(25);
    expect([(await w.read(id)).status, w.payments.cancelled, w.errors]).toEqual(['held', [], []]);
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
    expect(w.payments.transfers).toEqual([{ account: 'fake_acct_eu_rookrund', amount: 2925, payment: `fake_${r.id}`, key: `transfer:${r.id}` }]);
    expect(await w.accounts()).toEqual({ processor: 75, deposits: 0, 'venue:eu_rookrund': 0, fees: -75 });
    expect((await owner.call('GET', '/partner/venues/eu_rookrund/balance')).body).toEqual({ currency: 'EUR', earned: 2925, paidOut: 2925, bank: 'ready' });
  });

  it('is in the books, with what happened and what was kept, by the month of the evening', async () => {
    const { r, owner } = await visit();
    // Too late to cancel for free, and nobody else takes the table.
    const [late, absent, early] = [await w.join(), await w.join(), await w.join()];
    const [a, b, c] = [await w.book(late, { startsAt: evening('18:00', '2027-01-09') }), await w.book(absent, { startsAt: evening('21:00', '2027-01-09') }), await w.book(early, { startsAt: evening('19:00', '2027-02-05') })];
    await late.call('POST', `/reservations/${a.id}/cancel`);
    await early.call('POST', `/reservations/${c.id}/cancel`);
    await owner.call('POST', '/partner/venues/eu_rookrund/payouts');
    w.clock.to(evening('23:59', '2027-01-09'));
    await w.tick();
    const read = async (month: string) => (await owner.call<Statement>('GET', `/partner/venues/eu_rookrund/statement?month=${month}`)).body;
    const january = await read('2027-01');
    expect(january).toMatchObject({ month: '2027-01', currency: 'EUR' });
    expect(january.lines.map(({ code, why, bill, deposit, fee }) => ({ code, why, bill, deposit, fee }))).toEqual([
      { code: r.code, why: 'bill', bill: 9000, deposit: 3000, fee: 75 },
      { code: a.code, why: 'late', bill: null, deposit: 3000, fee: 75 },
    ]);
    // It went out in the meantime. The guest who did not come is only given up two hours after the table should have been free.
    expect(january.lines.map((l) => l.paidOutAt !== null)).toEqual([true, true]);
    w.clock.to(evening('02:00', '2027-01-10'));
    await w.tick();
    expect((await read('2027-01')).lines.at(-1)).toMatchObject({ code: b.code, why: 'missed', bill: null });
    // What went back to a guest never was the venue's.
    expect((await read('2027-02')).lines).toEqual([]);
    expect((await owner.call('GET', '/partner/venues/eu_rookrund/statement?month=2027-13')).body.error.code).toBe('invalid');
  });

  it('waits for an owner who started on the bank details and did not finish', async () => {
    const { owner } = await visit();
    const bank = async () => (await owner.call<{ bank: string }>('GET', '/partner/venues/eu_rookrund/balance')).body.bank;
    await w.s.dbs.region('eu').query(`UPDATE venues SET payout_account = NULL WHERE id = 'eu_rookrund'`);
    expect(await bank()).toBe('missing');
    w.payments.unfinished.add('fake_acct_eu_rookrund');
    await owner.call('POST', '/partner/venues/eu_rookrund/payouts');
    expect(await bank()).toBe('unfinished');
    await w.tick();
    expect([w.payments.transfers, w.errors]).toEqual([[], []]);

    w.payments.unfinished.clear();
    expect(await bank()).toBe('ready');
    w.clock.now += 7 * 3_600_000;
    await w.tick();
    expect(w.payments.transfers).toHaveLength(1);

    // The processor does not answer: then we do not claim anything about the bank account.
    const ask = w.payments.canReceive;
    w.payments.canReceive = async () => { throw new Error('no answer'); };
    expect(await bank()).toBeNull();
    w.payments.canReceive = ask;
  });

  it('comes out of the payment that is still there when a guest paid twice', async () => {
    const [guest, owner] = [await w.join(), await makeOwner(w)];
    const r = await w.book(guest);
    await webhook(r, 3000, 'fake_second_card');
    await owner.call('POST', '/partner/venues/eu_rookrund/payouts');
    w.clock.to(evening('19:00'));
    await owner.call('POST', '/partner/venues/eu_rookrund/check-in', { code: r.id });
    await owner.call('POST', `/partner/venues/eu_rookrund/reservations/${r.id}/bill`, { total: 9000 });
    await w.tick();
    expect(w.payments.refunds.map((x) => x.ref)).toEqual(['fake_second_card']);
    expect(w.payments.transfers).toMatchObject([{ payment: `fake_${r.id}`, amount: 2925 }]);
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

describe('a refund that the guest’s bank sends back', () => {
  it('is a matter for a person', async () => {
    const guest = await w.join('Gerda Gone');
    const r = await w.book(guest, { startsAt: evening('19:00', '2027-01-20') });
    await guest.call('POST', `/reservations/${r.id}/cancel`);
    await w.tick();
    w.mails.length = 0;
    expect((await request(w.app, 'POST', '/webhooks/payments', { type: 'refund_failed', reservationId: r.id, ref: 're_9', amount: 3000 })).status).toBe(204);
    await w.tick();
    expect(w.mails).toMatchObject([{ to: 'team@example.com', subject: 'A refund of €30 came back', key: 're_9' }]);
    expect(w.mails[0]!.text).toMatch(/Gerda Gone was to get €30 back for a booking at Rook & Rund.*Ask them for another account and send it by hand: gerda\.gone\./s);
    expect(w.errors).toEqual([]);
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
  const seen: { method: string; url: string; body: URLSearchParams; json: object | null; key: string | undefined }[] = [];
  let next: { status: number; body: object } | ((method: string, path: string) => { status: number; body: object }) = { status: 200, body: {} };
  let base = '';
  beforeAll(async () => {
    server = createServer((q, r) => {
      let body = '';
      q.on('data', (c) => (body += c)).on('end', () => {
        const json = q.headers['content-type']?.includes('json') && body ? JSON.parse(body) as object : null;
        seen.push({ method: q.method!, url: q.url!, body: new URLSearchParams(json ? '' : body), json, key: q.headers['idempotency-key'] as string | undefined });
        const answer = typeof next === 'function' ? next(q.method!, q.url!.split('?')[0]!) : next;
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

  it('offers the ways to pay of this site, when it has a list of them', async () => {
    next = { status: 200, body: { id: 'pi_1', status: 'succeeded' } };
    const ask = { reservationId: 'eu_r1', amount: 3000, currency: 'EUR', method: 'ctoken_1', returnUrl: 'https://sento.example/booking/eu_r1' };
    await stripe.charge(ask);
    await new StripePayments({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PAYMENT_METHODS: 'pmc_1', STRIPE_API_BASE: base }).charge(ask);
    expect(seen.map((s) => [s.body.get('automatic_payment_methods[enabled]'), s.body.get('payment_method_configuration')])).toEqual([['true', null], ['true', 'pmc_1']]);
  });

  it('sees how a payment at the bank ended, and can close it', async () => {
    const ended = (status: string) => ((next = { status: 200, body: { id: 'pi_1', status, amount_received: status === 'succeeded' ? 3000 : 0 } }), stripe.look('pi_1'));
    expect(await ended('succeeded')).toEqual({ status: 'paid', amount: 3000 });
    expect([await ended('requires_action'), await ended('processing')]).toEqual([{ status: 'open' }, { status: 'open' }]);
    expect([await ended('requires_payment_method'), await ended('canceled')]).toEqual([{ status: 'over' }, { status: 'over' }]);
    seen.length = 0;
    await stripe.cancel('pi_1');
    expect(seen.map((s) => [s.method, s.url])).toEqual([['POST', '/v1/payment_intents/pi_1/cancel']]);
  });

  it('refunds with a key that makes a repeat harmless, and pays a venue from the guest’s own payment', async () => {
    next = (method) => ({ status: 200, body: method === 'GET' ? { id: 'pi_1', latest_charge: 'py_1' } : { id: 'x' } });
    await stripe.refund({ ref: 'pi_1', amount: 1200, reservationId: 'eu_r1' }, 'refund:x');
    await stripe.transfer({ account: 'acct_1', amount: 1800, currency: 'EUR', payment: 'pi_1' }, 'transfer:eu_r1');
    expect(seen.map((s) => [s.method, s.url, s.method === 'POST' ? s.key : undefined])).toEqual([
      ['POST', '/v1/refunds', 'refund:x'], ['GET', '/v1/payment_intents/pi_1', undefined], ['POST', '/v1/transfers', 'transfer:eu_r1'],
    ]);
    expect(Object.fromEntries(seen[0]!.body)).toEqual({ payment_intent: 'pi_1', amount: '1200', 'metadata[reservation_id]': 'eu_r1' });
    expect(Object.fromEntries(seen[2]!.body)).toEqual({ amount: '1800', currency: 'eur', destination: 'acct_1', source_transaction: 'py_1' });
  });

  it('lets a venue enter its bank details, finish them later, and then see its payouts', async () => {
    let status = 'restricted';
    next = (method, path) => ({
      status: 200, body: path.endsWith('/account_links') ? { url: 'https://connect.stripe.example' } : method === 'POST' ? { id: 'acct_1' }
        : { id: 'acct_1', configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status } } } } } },
    });
    const venue = { id: 'eu_v1', name: 'Rook & Rund', country: 'NL', email: 'owner@example.com', page: 'https://sento.example/venue/eu_v1' };
    const back = 'https://sento.example/venue-app/eu_v1';
    const asked = async (account: string | null) => {
      seen.length = 0;
      expect(await stripe.payoutLink(account, venue, back)).toEqual({ account: 'acct_1', url: 'https://connect.stripe.example' });
      return seen.find((s) => s.url === '/v2/core/account_links')!.json;
    };
    const onboarding = { account: 'acct_1', use_case: { type: 'account_onboarding', account_onboarding: { refresh_url: back, return_url: back } } };
    expect(await asked(null)).toEqual(onboarding);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/v2/core/accounts', json: {
      display_name: 'Rook & Rund', contact_email: 'owner@example.com', dashboard: 'express', identity: { country: 'nl' }, metadata: { venue_id: 'eu_v1' },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } }, merchant: {} },
      defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' }, profile: { business_url: 'https://sento.example/venue/eu_v1', doing_business_as: 'Rook & Rund' } },
    } });
    expect([await asked('acct_1'), seen.some((s) => s.method === 'POST' && s.url === '/v2/core/accounts'), await stripe.canReceive('acct_1')]).toEqual([onboarding, false, false]);
    status = 'active';
    expect([await asked('acct_1'), await stripe.canReceive('acct_1')]).toEqual([{ account: 'acct_1', use_case: { type: 'account_dashboard', account_dashboard: { refresh_url: back } } }, true]);
  });

  const list = (...data: object[]) => ({ status: 200, body: { object: 'list', has_more: false, data } });
  const setup = () => {
    const { STRIPE_WEBHOOK_SECRET: _none, ...rest } = w.s.config;
    return { ...rest, PAYMENTS: 'stripe' as const, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_API_BASE: base, WEB_ORIGIN: 'https://sento.example' };
  };
  const [HOOKS, WAYS, DOMAINS] = ['/v1/webhook_endpoints', '/v1/payment_method_configurations', '/v1/payment_method_domains'] as const;

  it('asks for the reports itself, once for each key and address, and keeps the secret', async () => {
    const url = 'https://sento.example/v1/webhooks/payments';
    let made = 0;
    next = (method, path) => {
      if (path === WAYS) return list({ id: 'pmc_1', name: 'Sento', active: true, application: null });
      if (path === DOMAINS) return list({ id: 'pmd_1' });
      return method === 'GET'
        ? list({ id: 'we_lost', url, metadata: { made_by: 'sento' } }, { id: 'we_by_hand', url, metadata: {} }, { id: 'we_elsewhere', url: 'https://other.example', metadata: { made_by: 'sento' } })
        : { status: 200, body: { id: 'we_new', secret: `whsec_${++made}` } };
    };
    const settings = setup();
    // Two servers that start at the same moment.
    const secrets = (await Promise.all([complete(settings), complete(settings)])).map((c) => c.STRIPE_WEBHOOK_SECRET);
    expect(new Set(secrets).size).toBe(1);
    expect(seen.filter((s) => s.method === 'POST')).toHaveLength(1);
    expect(seen.filter((s) => s.method === 'DELETE').map((s) => s.url)).toEqual(['/v1/webhook_endpoints/we_lost']);
    expect(Object.fromEntries(seen.find((s) => s.method === 'POST')!.body)).toEqual({ url, 'enabled_events[0]': 'payment_intent.succeeded', 'enabled_events[1]': 'refund.failed', 'metadata[made_by]': 'sento' });
    expect((await complete({ ...settings, STRIPE_SECRET_KEY: 'sk_test_y' })).STRIPE_WEBHOOK_SECRET).not.toBe(secrets[0]);
    expect((await complete({ ...settings, STRIPE_WEBHOOK_SECRET: 'whsec_by_hand' })).STRIPE_WEBHOOK_SECRET).toBe('whsec_by_hand');

    next = { status: 401, body: { error: { type: 'invalid_request_error', message: 'Invalid API Key provided.' } } };
    await expect(complete({ ...settings, STRIPE_SECRET_KEY: 'sk_test_z' })).rejects.toThrow(/Invalid API Key provided\. Make a webhook there by hand/);
    // Nothing half done stays behind: the next start tries again.
    next = () => ({ status: 200, body: { object: 'list', has_more: false, data: [], id: 'we_new', secret: 'whsec_later' } });
    expect((await complete({ ...settings, STRIPE_SECRET_KEY: 'sk_test_z' })).STRIPE_WEBHOOK_SECRET).toBe('whsec_later');
  });

  it('makes a list of ways to pay that suit a deposit, and tells Stripe its address, once', async () => {
    const settings = { ...setup(), STRIPE_WEBHOOK_SECRET: 'whsec_by_hand' };
    const is = (value: string) => ({ available: value === 'on', display_preference: { preference: value, value } });
    const there: object[] = [{ id: 'pmc_default', name: 'Default', active: true, application: null }, { id: 'pmc_old', name: 'Sento', active: false, application: null }];
    const known: object[] = [];
    next = (method, path) => {
      if (path === DOMAINS) return method === 'GET' ? list(...known) : (known.push({ id: 'pmd_1' }), { status: 200, body: { id: 'pmd_1' } });
      if (method === 'GET') return list(...there);
      const made = { id: 'pmc_new', object: 'payment_method_configuration', name: 'Sento', active: true, application: null, ideal: is('on'), card: is('on'), klarna: is('on'), wero: is('off') };
      if (path === WAYS) there.push(made);
      return { status: 200, body: made };
    };
    const ids = (await Promise.all([complete(settings), complete(settings)])).map((c) => c.STRIPE_PAYMENT_METHODS);
    expect(ids).toEqual(['pmc_new', 'pmc_new']);
    const sent = seen.filter((s) => s.method === 'POST').map((s) => [s.url, Object.fromEntries(s.body)]);
    const on = Object.fromEntries(['ideal', 'card', 'apple_pay', 'google_pay', 'bancontact'].map((way) => [`${way}[display_preference][preference]`, 'on']));
    expect(sent.filter(([url]) => url !== DOMAINS)).toEqual([[WAYS, { name: 'Sento', ...on }], [`${WAYS}/pmc_new`, { 'klarna[display_preference][preference]': 'off' }]]);
    expect(sent.filter(([url]) => url === DOMAINS)[0]).toEqual([DOMAINS, { domain_name: 'sento.example' }]);

    seen.length = 0;
    expect((await complete(settings)).STRIPE_PAYMENT_METHODS).toBe('pmc_new');
    expect(seen.map((s) => [s.method, s.url.split('?')[0]])).toEqual([['GET', WAYS], ['GET', DOMAINS]]);
    // A list that somebody chose by hand is not looked for.
    expect((await complete({ ...settings, STRIPE_PAYMENT_METHODS: 'pmc_mine' })).STRIPE_PAYMENT_METHODS).toBe('pmc_mine');
  });

  it('opens without all that when Stripe does not want it, and says so', async () => {
    const said: string[] = [];
    next = { status: 400, body: { error: { type: 'invalid_request_error', message: 'Not for this account.' } } };
    const config = await complete({ ...setup(), STRIPE_WEBHOOK_SECRET: 'whsec_by_hand' }, (line) => said.push(line));
    expect(config).toMatchObject({ STRIPE_WEBHOOK_SECRET: 'whsec_by_hand', STRIPE_PAYMENT_METHODS: undefined });
    expect(said).toEqual(['The payment form offers whatever the Stripe account has switched on: Not for this account.', 'The payment form stays without Apple Pay and Google Pay: Not for this account.']);
  });

  it('leaves Stripe’s settings alone on somebody’s own computer, apart from the list', async () => {
    next = () => list({ id: 'pmc_1', name: 'Sento', active: true, application: null });
    const config = await complete({ ...setup(), WEB_ORIGIN: 'http://localhost:5173' });
    expect(config.STRIPE_WEBHOOK_SECRET).toMatch(/^[0-9a-f]{48}$/);
    expect(seen.map((s) => s.url.split('?')[0])).toEqual([WAYS]);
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

    const other = (type: string, object: object) => {
      const text = JSON.stringify({ id: 'evt_2', object: 'event', type, data: { object } });
      return stripe.readEvent(Buffer.from(text), Stripe.webhooks.generateTestHeaderString({ payload: text, secret: 'whsec_test' }));
    };
    expect(other('refund.failed', { id: 're_1', amount: 1200, payment_intent: 'pi_1', metadata: { reservation_id: 'eu_r1' } })).toEqual({ type: 'refund_failed', ref: 're_1', reservationId: 'eu_r1', amount: 1200 });
    expect(other('charge.updated', { id: 'ch_1' })).toEqual({ type: 'ignored' });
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
    expect((await owner.call('GET', '/partner/venues/eu_rookrund/balance')).body).toEqual({ currency: 'EUR', earned: 2925, paidOut: 2925, bank: 'missing' });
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

  it('notices keys in the wrong place, before a visitor can see the secret one', () => {
    const [secret, publishable] = ['sk_test_1', 'pk_test_1'];
    expect(() => readConfig({ ...base, STRIPE_SECRET_KEY: publishable, STRIPE_PUBLISHABLE_KEY: secret })).toThrow(/STRIPE_SECRET_KEY: .*starts with sk_\n.*STRIPE_PUBLISHABLE_KEY: .*Never put the secret one here/);
    expect(() => readConfig({ ...base, STRIPE_SECRET_KEY: secret, STRIPE_PUBLISHABLE_KEY: 'pk_live_1' })).toThrow(/One key of Stripe is for tests/);
    expect(() => readConfig({ ...base, RESEND_API_KEY: secret })).toThrow(/RESEND_API_KEY: .*re_/);
    // What comes along when somebody copies a key.
    expect(readConfig({ ...base, STRIPE_SECRET_KEY: ` ${secret}\n`, STRIPE_PUBLISHABLE_KEY: `${publishable} `, RESEND_API_KEY: ' re_1 ', SMTP_URL: '  ' })).toMatchObject({ STRIPE_SECRET_KEY: secret, STRIPE_PUBLISHABLE_KEY: publishable, RESEND_API_KEY: 're_1' });
  });
});
