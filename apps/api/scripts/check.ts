import { BRAND, calendarFile, SentoError } from '@sento/core';
import { readConfig, takesMoney } from '../src/config.ts';
import { makeMailer } from '../src/mail.ts';
import { connect, makePayments, type ChargeResult } from '../src/payments.ts';
import { complete } from '../src/prepare.ts';

/**
 * Tries what this site asks of Stripe and Resend, for real and with your own keys: npm run check.
 * With Stripe's test keys only, so no money moves. It leaves a few pretend payments behind in the test account.
 */
const config = await complete(readConfig(), (line) => console.log(`note    ${line}`));
const id = `check_${Date.now().toString(36)}`;
const web = config.WEB_ORIGIN.split(',')[0]!;
let failed = 0;

async function step<T>(what: string, work: () => Promise<T>): Promise<T | null> {
  try {
    const done = await work();
    console.log(`ok      ${what}`);
    return done;
  } catch (error) {
    failed++;
    console.log(`FAILED  ${what}: ${(error as Error).message}`);
    return null;
  }
}
function expect(right: boolean, otherwise: unknown): asserts right {
  if (!right) throw new Error(`not what we expected: ${JSON.stringify(otherwise)}`);
}

async function checkStripe(): Promise<void> {
  const stripe = connect(config);
  const payments = makePayments(config);
  const { confirmationTokens } = stripe.testHelpers;
  type Method = Parameters<typeof confirmationTokens.create>[0];
  const charge = async (method: Method): Promise<ChargeResult> =>
    payments.charge({ reservationId: id, amount: 1000, currency: 'EUR', method: (await confirmationTokens.create(method)).id, returnUrl: `${web}/` });
  /** The guest leaves for the bank and never comes back. */
  const atTheBank = async (method: Method): Promise<void> => {
    const away = await charge(method);
    expect(away.status === 'needs_guest', away.status);
    const waiting = await payments.look(away.ref);
    expect(waiting.status === 'open', waiting);
    await payments.cancel(away.ref);
    const closed = await payments.look(away.ref);
    expect(closed.status === 'over', closed);
  };

  console.log(`note    ways to pay: ${config.STRIPE_PAYMENT_METHODS ?? 'whatever the account has switched on'}`);
  const paid = await step('a card is charged, and we can see that', async () => {
    const done = await charge({ payment_method: 'pm_card_visa' });
    expect(done.status === 'paid', done.status);
    const seen = await payments.look(done.ref);
    expect(seen.status === 'paid' && seen.amount === 1000, seen);
    return done.ref;
  });
  if (paid) await step('part of it goes back', () => payments.refund({ ref: paid, amount: 400, reservationId: id }, `refund:${id}`));
  await step('a refused card is refused', async () => {
    const answer = await charge({ payment_method: 'pm_card_chargeDeclined' }).catch((error: unknown) => error);
    expect(answer instanceof SentoError && answer.code === 'payment_failed', String(answer));
  });
  await step('a card that the bank wants to check waits for the guest, and can be closed', () => atTheBank({ payment_method: 'pm_card_threeDSecure2Required' }));
  for (const type of ['ideal', 'bancontact'] as const) {
    await step(`${type} sends the guest to the bank, and can be closed`, () => atTheBank({ payment_method_data: { type, billing_details: { name: 'Check' } } }));
  }

  await step('a venue can enter its bank details', async () => {
    const { account, url } = await payments.payoutLink(null, { id, name: 'Check', country: 'NL', email: 'check@example.com' }, `${web}/venue-app`);
    expect(url.startsWith('https://'), url);
    expect(!(await payments.canReceive(account)), 'it can receive money already');
    await stripe.v2.core.accounts.close(account);
  });
  if (paid) await step('a venue is paid out of the guest’s payment', async () => {
    // What a venue tells Stripe on Stripe's own pages, in the values that Stripe gives for tests.
    const venue = await stripe.accounts.create({
      country: 'NL', business_type: 'individual', capabilities: { transfers: { requested: true } },
      controller: { stripe_dashboard: { type: 'none' }, fees: { payer: 'application' }, losses: { payments: 'application' }, requirement_collection: 'application' },
      individual: {
        first_name: 'Jenny', last_name: 'Rosen', email: 'jenny.rosen@example.com', phone: '+31612345678', dob: { day: 1, month: 1, year: 1901 },
        address: { line1: 'address_full_match', city: 'Amsterdam', postal_code: '1012 AB', country: 'NL' },
      },
      business_profile: { name: 'Check', mcc: '5812', product_description: 'A restaurant that does not exist' },
      external_account: { object: 'bank_account', country: 'NL', currency: 'eur', account_number: 'NL39RABO0300065264' },
      tos_acceptance: { date: Math.floor(Date.now() / 1000), ip: '8.8.8.8' },
    });
    try {
      const until = Date.now() + 40_000;
      while (!(await payments.canReceive(venue.id))) {
        if (Date.now() > until) throw new Error(`Stripe still wants: ${(await stripe.accounts.retrieve(venue.id)).requirements?.currently_due?.join(', ') || 'to look at it'}`);
        await new Promise((done) => setTimeout(done, 2000));
      }
      await payments.transfer({ account: venue.id, amount: 500, currency: 'EUR', payment: paid }, `transfer:${id}`);
    } finally {
      await stripe.accounts.del(venue.id);
    }
  });
}

if (config.PAYMENTS !== 'stripe') console.log('note    no keys of Stripe, so payments are pretended');
else if (takesMoney(config)) console.log('note    these are the real keys of Stripe. This check only runs with the test keys');
else await checkStripe();

if (config.RESEND_API_KEY || config.SMTP_URL) {
  const startsAt = new Date(Date.now() + 86_400_000).toISOString();
  await step('an email goes out, with the evening for the calendar', () => makeMailer(config, () => {}).send({
    // An address of Resend itself, where nobody reads along.
    to: 'delivered@resend.dev', subject: `${BRAND.name}: this is only a check`, text: 'If you can read this, emails work.\n', key: id,
    calendar: calendarFile({ id, title: 'Check', place: 'Nowhere', at: { lat: 52.3731, lng: 4.8926 }, startsAt, endsAt: startsAt, text: 'Only a check.', link: web, remindMinutes: 120 }, Date.now()),
  }));
} else console.log('note    no mail service, so nobody gets an email');

console.log(failed ? `${failed} did not work` : 'everything works');
process.exitCode = failed ? 1 : 0;
