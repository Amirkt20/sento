import Stripe from 'stripe';
import { BRAND, SentoError, type Minor } from '@sento/core';
import { takesMoney, type Config, type Settings } from './config.ts';

export interface ChargeRequest {
  reservationId: string;
  amount: Minor;
  currency: string;
  /** What the payment form produced. */
  method?: string;
  returnUrl: string;
}
export type ChargeResult =
  | { status: 'paid'; ref: string }
  /** The bank wants the guest to approve it first. The webhook finishes the booking. */
  | { status: 'needs_guest'; ref: string; clientSecret: string };

/** How a payment stands that the guest took to the bank. */
export type Outcome = { status: 'paid'; amount: Minor } | { status: 'open' } | { status: 'over' };

export interface PaymentEvent {
  /** `refund_failed`: the guest's bank did not want the money back, so it is with us again. */
  type: 'paid' | 'refund_failed' | 'ignored';
  ref?: string;
  reservationId?: string;
  amount?: Minor;
}

/** A venue as the processor gets to know it. */
export interface Payee {
  id: string;
  name: string;
  country: string;
  email: string;
  /** Where guests find it. */
  page: string;
}

export interface PaymentProvider {
  /** Kept with every payment and every payout account: what was pretended or tested never turns into real money. */
  readonly name: 'fake' | 'stripe_test' | 'stripe';
  charge(request: ChargeRequest): Promise<ChargeResult>;
  look(ref: string): Promise<Outcome>;
  /** From now on nobody can pay it any more. */
  cancel(ref: string): Promise<void>;
  /** `key` makes a retry harmless. */
  refund(of: { ref: string; amount: Minor; reservationId: string }, key: string): Promise<void>;
  /** Send a venue its share of one payment. */
  transfer(to: { account: string; amount: Minor; currency: string; payment: string }, key: string): Promise<void>;
  /** A venue's account exists from the first click. It can receive money once the processor knows who is behind it. */
  canReceive(account: string): Promise<boolean>;
  /** Where the owner enters bank details with the processor, and later sees the payouts. Those details never pass through this system. */
  payoutLink(account: string | null, venue: Payee, returnUrl: string): Promise<{ account: string; url: string }>;
  readEvent(body: Buffer, signature: string | undefined): PaymentEvent;
}

/** The account a venue gets paid on, unless it was made while payments were pretended or tested. Those do not exist in the real thing. */
export function accountFor({ name }: Pick<PaymentProvider, 'name'>, stored: string | null | undefined): string | null {
  return stored?.startsWith(`${name}:`) ? stored.slice(name.length + 1) : null;
}

/** For development. Says yes to everything except the method "declined". */
export class FakePayments implements PaymentProvider {
  readonly name = 'fake';
  readonly refunds: { ref: string; amount: Minor; key: string }[] = [];
  readonly transfers: { account: string; amount: Minor; payment: string; key: string }[] = [];
  readonly cancelled: string[] = [];
  /** How payments ended at the bank, for tests. Whatever is not in here is still open. */
  readonly outcomes = new Map<string, Outcome>();
  /** Venues that started with their bank details and have not finished, for tests. */
  readonly unfinished = new Set<string>();

  async charge(r: ChargeRequest): Promise<ChargeResult> {
    if (r.method === 'declined') throw new SentoError('payment_failed', 'The card was declined');
    if (r.method === 'needs_guest') return { status: 'needs_guest', ref: `fake_${r.reservationId}`, clientSecret: 'fake_secret' };
    return { status: 'paid', ref: `fake_${r.reservationId}` };
  }
  async look(ref: string): Promise<Outcome> {
    return this.outcomes.get(ref) ?? { status: 'open' };
  }
  async cancel(ref: string): Promise<void> {
    this.cancelled.push(ref);
  }
  async refund({ ref, amount }: { ref: string; amount: Minor }, key: string): Promise<void> {
    if (!this.refunds.some((x) => x.key === key)) this.refunds.push({ ref, amount, key });
  }
  async transfer({ account, amount, payment }: { account: string; amount: Minor; payment: string }, key: string): Promise<void> {
    if (!this.transfers.some((x) => x.key === key)) this.transfers.push({ account, amount, payment, key });
  }
  async canReceive(account: string): Promise<boolean> {
    return !this.unfinished.has(account);
  }
  async payoutLink(account: string | null, venue: { id: string }, returnUrl: string): Promise<{ account: string; url: string }> {
    return { account: account ?? `fake_acct_${venue.id}`, url: returnUrl };
  }
  readEvent(body: Buffer): PaymentEvent {
    return JSON.parse(body.toString('utf8')) as PaymentEvent;
  }
}

type StripeSettings = Partial<Pick<Settings, 'STRIPE_SECRET_KEY' | 'STRIPE_WEBHOOK_SECRET' | 'STRIPE_PAYMENT_METHODS' | 'STRIPE_API_BASE'>>;

/** With `STRIPE_API_BASE`, a stand-in on this computer. */
export function connect({ STRIPE_SECRET_KEY, STRIPE_API_BASE }: StripeSettings): Stripe {
  const base = STRIPE_API_BASE ? new URL(STRIPE_API_BASE) : null;
  return new Stripe(STRIPE_SECRET_KEY!, {
    maxNetworkRetries: 2, timeout: 15_000, appInfo: { name: BRAND.slug },
    ...(base ? { host: base.hostname, port: Number(base.port), protocol: base.protocol.replace(':', '') as 'http' } : {}),
  });
}

/** What we ask Stripe to report. Another list needs another webhook: see `complete` in prepare.ts. */
export const REPORTS = ['payment_intent.succeeded', 'refund.failed'] as const;

/**
 * Asks Stripe to report payments to this address, and returns the secret that
 * its reports are signed with. Stripe shows that only now, so whoever calls this keeps it.
 */
export async function askForReports(settings: StripeSettings, url: string): Promise<string> {
  const stripe = connect(settings);
  try {
    // What we asked for earlier and then lost the secret of. What somebody made by hand stays.
    for await (const old of stripe.webhookEndpoints.list({ limit: 100 })) {
      if (old.url === url && old.metadata.made_by === BRAND.slug) await stripe.webhookEndpoints.del(old.id);
    }
    return (await stripe.webhookEndpoints.create({ url, enabled_events: [...REPORTS], metadata: { made_by: BRAND.slug } })).secret!;
  } catch (error) {
    throw new Error(`Stripe will not report payments to ${url}: ${(error as Error).message} Make a webhook there by hand, for ${REPORTS.join(' and ')}, and set STRIPE_WEBHOOK_SECRET.`);
  }
}

/** All of these say at once whether they worked, and the table is only on hold for a few minutes. */
const WAYS_TO_PAY = ['ideal', 'card', 'apple_pay', 'google_pay', 'bancontact'];
type Preference = { display_preference: { preference: 'on' | 'off' } };
const all = (ways: string[], preference: 'on' | 'off'): Record<string, Preference> => Object.fromEntries(ways.map((way) => [way, { display_preference: { preference } }]));

/**
 * Which ways to pay the form offers. A new Stripe account has iDEAL switched off, and much switched on that does not
 * suit a deposit, such as paying later. So this site keeps a list of its own there, under its own name.
 * It is made once. Whoever runs the site changes it in Stripe's dashboard, and that stays.
 */
export async function waysToPay(settings: StripeSettings): Promise<string> {
  const { paymentMethodConfigurations: lists } = connect(settings);
  for await (const list of lists.list({ limit: 100 })) if (list.name === BRAND.name && list.active && !list.application) return list.id;
  const made = await lists.create({ name: BRAND.name, ...all(WAYS_TO_PAY, 'on') });
  const extra = Object.entries(made).filter(([way, is]) => !WAYS_TO_PAY.includes(way) && (is as { display_preference?: { value?: string } } | null)?.display_preference?.value === 'on');
  if (extra.length) await lists.update(made.id, all(extra.map(([way]) => way), 'off'));
  return made.id;
}

/** Apple Pay and Google Pay only show themselves on an address that Stripe has been told about. */
export async function introduce(settings: StripeSettings, domain: string): Promise<void> {
  const { paymentMethodDomains: known } = connect(settings);
  if (!(await known.list({ domain_name: domain, limit: 1 })).data.length) await known.create({ domain_name: domain });
}

/**
 * Stripe Connect with separate charges and transfers: the platform takes the
 * deposit, and moves it to the venue only once the guest has sat down or has
 * failed to appear. Until then a refund needs nobody's balance but ours.
 */
export class StripePayments implements PaymentProvider {
  readonly name: 'stripe' | 'stripe_test';
  private readonly stripe: Stripe;

  constructor(private readonly config: StripeSettings) {
    this.name = takesMoney({ PAYMENTS: 'stripe', ...config }) ? 'stripe' : 'stripe_test';
    this.stripe = connect(config);
  }

  async charge(r: ChargeRequest): Promise<ChargeResult> {
    if (!r.method) throw new SentoError('payment_failed', 'No payment method');
    try {
      const intent = await this.stripe.paymentIntents.create({
        amount: r.amount, currency: r.currency.toLowerCase(), confirm: true, confirmation_token: r.method,
        automatic_payment_methods: { enabled: true }, ...(this.config.STRIPE_PAYMENT_METHODS ? { payment_method_configuration: this.config.STRIPE_PAYMENT_METHODS } : {}),
        return_url: r.returnUrl, transfer_group: r.reservationId, metadata: { reservation_id: r.reservationId },
      }, { idempotencyKey: `charge:${r.reservationId}:${r.method}` });
      if (intent.status === 'succeeded') return { status: 'paid', ref: intent.id };
      if (intent.status === 'requires_action' || intent.status === 'processing') return { status: 'needs_guest', ref: intent.id, clientSecret: intent.client_secret! };
      throw new SentoError('payment_failed', `Payment ended as ${intent.status}`);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeCardError) throw new SentoError('payment_failed', error.message);
      throw error;
    }
  }

  async look(ref: string): Promise<Outcome> {
    const { status, amount_received } = await this.stripe.paymentIntents.retrieve(ref);
    if (status === 'succeeded') return { status: 'paid', amount: amount_received };
    // Refused at the bank, it waits for another card. We start a new payment for every try, so that never comes.
    return { status: status === 'requires_action' || status === 'processing' ? 'open' : 'over' };
  }

  async cancel(ref: string): Promise<void> {
    await this.stripe.paymentIntents.cancel(ref);
  }

  async refund({ ref, amount, reservationId }: { ref: string; amount: Minor; reservationId: string }, key: string): Promise<void> {
    await this.stripe.refunds.create({ payment_intent: ref, amount, metadata: { reservation_id: reservationId } }, { idempotencyKey: key });
  }

  async transfer(to: { account: string; amount: Minor; currency: string; payment: string }, key: string): Promise<void> {
    const { latest_charge: charge } = await this.stripe.paymentIntents.retrieve(to.payment);
    await this.stripe.transfers.create({
      amount: to.amount, currency: to.currency.toLowerCase(), destination: to.account,
      // A payment takes days to reach our balance. Taken from the payment itself, a transfer need not wait for that, or fail.
      source_transaction: typeof charge === 'string' ? charge : charge!.id,
    }, { idempotencyKey: key });
  }

  async canReceive(account: string): Promise<boolean> {
    const { configuration } = await this.stripe.v2.core.accounts.retrieve(account, { include: ['configuration.recipient'] }, { timeout: 5000 });
    return configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status === 'active';
  }

  async payoutLink(account: string | null, venue: Payee, returnUrl: string): Promise<{ account: string; url: string }> {
    const { accounts, accountLinks } = this.stripe.v2.core;
    const id = account ?? (await accounts.create({
      display_name: venue.name, contact_email: venue.email, dashboard: 'express', identity: { country: venue.country.toLowerCase() },
      // Stripe deals with the venue itself, and carries the risk of that. It only does so for a merchant, even for one that
      // takes no payments of its own. A platform that wants to carry it has to apply for that.
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } }, merchant: {} },
      defaults: {
        responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
        // Whatever we know already is a question less for the owner.
        profile: { business_url: venue.page, doing_business_as: venue.name, product_description: `Food and drinks. Guests book a table through ${BRAND.name}.` },
      },
      metadata: { venue_id: venue.id },
    }, { idempotencyKey: `account:${venue.id}:${venue.email}` })).id;
    const link = await accountLinks.create({
      account: id,
      use_case: account && await this.canReceive(account)
        ? { type: 'account_dashboard', account_dashboard: { refresh_url: returnUrl } }
        : { type: 'account_onboarding', account_onboarding: { refresh_url: returnUrl, return_url: returnUrl } },
    });
    return { account: id, url: link.url };
  }

  readEvent(body: Buffer, signature: string | undefined): PaymentEvent {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(body, signature ?? '', this.config.STRIPE_WEBHOOK_SECRET!);
    } catch {
      throw new SentoError('unauthorized', 'The signature does not match');
    }
    if (event.type === 'payment_intent.succeeded') {
      const intent = event.data.object;
      return { type: 'paid', ref: intent.id, reservationId: intent.metadata.reservation_id, amount: intent.amount_received };
    }
    if (event.type === 'refund.failed') {
      const refund = event.data.object;
      return { type: 'refund_failed', ref: refund.id, ...(refund.metadata?.reservation_id ? { reservationId: refund.metadata.reservation_id } : {}), amount: refund.amount };
    }
    return { type: 'ignored' };
  }
}

export function makePayments(config: Config): PaymentProvider {
  return config.PAYMENTS === 'stripe' ? new StripePayments(config) : new FakePayments();
}

export function platformFee(amount: Minor, bps: number): Minor {
  return Math.round((amount * bps) / 10_000);
}
