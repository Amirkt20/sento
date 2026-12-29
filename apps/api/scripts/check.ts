import { BRAND, calendarFile, SentoError } from '@sento/core';
import { readConfig, siteOf, takesMoney } from '../src/config.ts';
import { write } from '../src/letter.ts';
import { makeMailer, senderOf } from '../src/mail.ts';
import { connect, makePayments, type ChargeResult } from '../src/payments.ts';
import { complete } from '../src/prepare.ts';

/**
 * Tries what this site asks of Stripe and Resend, for real and with your own keys: npm run check.
 * With Stripe's test keys only, so no money moves. It leaves a few pretend payments behind in the test account.
 */
const config = await complete(readConfig(), (line) => console.log(`note    ${line}`));
const id = `check_${Date.now().toString(36)}`;
const web = siteOf(config);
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

  await step('a venue can enter its bank details, and gets nothing before that is done', async () => {
    const { account, url } = await payments.payoutLink(null, { id, name: 'Check', country: 'NL', email: 'check@example.com', page: `${web}/` }, `${web}/venue-app`);
    expect(url.startsWith('https://connect.stripe.com/'), url);
    expect(!(await payments.canReceive(account)), 'it can receive money already');
    await stripe.v2.core.accounts.close(account, { applied_configurations: ['merchant', 'recipient'] });
  });
  // The last step needs a person, who agrees to Stripe's terms on Stripe's own page.
  console.log('note    to see a venue being paid: list one, open its settings, and enter bank details with the test data that Stripe offers there');
}

if (config.PAYMENTS !== 'stripe') console.log('note    no keys of Stripe, so payments are pretended');
else if (takesMoney(config)) console.log('note    these are the real keys of Stripe. This check only runs with the test keys');
else await checkStripe();

if (config.RESEND_API_KEY || config.SMTP_URL) {
  const startsAt = new Date(Date.now() + 86_400_000).toISOString();
  const mail = write({
    subject: `${BRAND.name}: this is only a check`, peek: 'If you can read this, emails work.', title: 'Emails work',
    ticket: { venue: 'Nowhere Kitchen', place: 'Nowhere', directions: web, day: 'Tomorrow', time: '19:00', table: '7', party: 4, code: 'T3ST' },
    body: ['This is what a booking looks like. Nothing has been booked.'], button: { text: `Open ${BRAND.name}`, link: web }, why: 'You get this because somebody ran the check.',
  }, senderOf(config));
  await step('an email goes out, with the evening for the calendar', () => makeMailer(config, () => {}).send({
    // An address of Resend itself, where nobody reads along.
    to: 'delivered@resend.dev', ...mail, key: id,
    calendar: calendarFile({ id, title: 'Check', place: 'Nowhere', at: { lat: 52.3731, lng: 4.8926 }, startsAt, endsAt: startsAt, text: 'Only a check.', link: web, remindMinutes: 120 }, Date.now()),
  }));
} else console.log('note    no mail service, so nobody gets an email');

console.log(failed ? `${failed} did not work` : 'everything works');
process.exitCode = failed ? 1 : 0;
