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

export interface PaymentEvent {
  type: 'paid' | 'ignored';
  ref?: string;
  reservationId?: string;
  amount?: Minor;
}

export interface PaymentProvider {
  /** Kept with every payment and every payout account: what was pretended or tested never turns into real money. */
  readonly name: 'fake' | 'stripe_test' | 'stripe';
  charge(request: ChargeRequest): Promise<ChargeResult>;
  /** `key` makes a retry harmless. */
  refund(ref: string, amount: Minor, key: string): Promise<void>;
  /** Send a venue its share. */
  transfer(to: { account: string; amount: Minor; currency: string; reservationId: string }, key: string): Promise<void>;
  /** A link where the venue owner enters bank details with the processor. They never pass through this system. */
  payoutLink(account: string | null, venue: { id: string; name: string; country: string }, returnUrl: string): Promise<{ account: string; url: string }>;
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
  readonly transfers: { account: string; amount: Minor; key: string }[] = [];

  async charge(r: ChargeRequest): Promise<ChargeResult> {
    if (r.method === 'declined') throw new SentoError('payment_failed', 'The card was declined');
    if (r.method === 'needs_guest') return { status: 'needs_guest', ref: `fake_${r.reservationId}`, clientSecret: 'fake_secret' };
    return { status: 'paid', ref: `fake_${r.reservationId}` };
  }
  async refund(ref: string, amount: Minor, key: string): Promise<void> {
    if (!this.refunds.some((x) => x.key === key)) this.refunds.push({ ref, amount, key });
  }
  async transfer(to: { account: string; amount: Minor }, key: string): Promise<void> {
    if (!this.transfers.some((x) => x.key === key)) this.transfers.push({ account: to.account, amount: to.amount, key });
  }
  async payoutLink(account: string | null, venue: { id: string }, returnUrl: string): Promise<{ account: string; url: string }> {
    return { account: account ?? `fake_acct_${venue.id}`, url: returnUrl };
  }
  readEvent(body: Buffer): PaymentEvent {
    return JSON.parse(body.toString('utf8')) as PaymentEvent;
  }
}

type StripeSettings = Pick<Settings, 'STRIPE_SECRET_KEY' | 'STRIPE_WEBHOOK_SECRET' | 'STRIPE_API_BASE'>;

function connect({ STRIPE_SECRET_KEY, STRIPE_API_BASE }: StripeSettings): Stripe {
  const base = STRIPE_API_BASE ? new URL(STRIPE_API_BASE) : null;
  return new Stripe(STRIPE_SECRET_KEY!, {
    maxNetworkRetries: 2, timeout: 15_000, appInfo: { name: BRAND.slug },
    ...(base ? { host: base.hostname, port: Number(base.port), protocol: base.protocol.replace(':', '') as 'http' } : {}),
  });
}

const PAID = 'payment_intent.succeeded';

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
    return (await stripe.webhookEndpoints.create({ url, enabled_events: [PAID], metadata: { made_by: BRAND.slug } })).secret!;
  } catch (error) {
    throw new Error(`Stripe will not report payments to ${url}: ${(error as Error).message} Make a webhook there by hand, for ${PAID}, and set STRIPE_WEBHOOK_SECRET.`);
  }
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
        automatic_payment_methods: { enabled: true }, return_url: r.returnUrl, transfer_group: r.reservationId,
        metadata: { reservation_id: r.reservationId },
      }, { idempotencyKey: `charge:${r.reservationId}:${r.method}` });
      if (intent.status === 'succeeded') return { status: 'paid', ref: intent.id };
      if (intent.status === 'requires_action' || intent.status === 'processing') return { status: 'needs_guest', ref: intent.id, clientSecret: intent.client_secret! };
      throw new SentoError('payment_failed', `Payment ended as ${intent.status}`);
    } catch (error) {
      if (error instanceof Stripe.errors.StripeCardError) throw new SentoError('payment_failed', error.message);
      throw error;
    }
  }

  async refund(ref: string, amount: Minor, key: string): Promise<void> {
    await this.stripe.refunds.create({ payment_intent: ref, amount }, { idempotencyKey: key });
  }

  async transfer(to: { account: string; amount: Minor; currency: string; reservationId: string }, key: string): Promise<void> {
    await this.stripe.transfers.create({
      amount: to.amount, currency: to.currency.toLowerCase(), destination: to.account, transfer_group: to.reservationId,
    }, { idempotencyKey: key });
  }

  async payoutLink(account: string | null, venue: { id: string; name: string; country: string }, returnUrl: string): Promise<{ account: string; url: string }> {
    const id = account ?? (await this.stripe.accounts.create({
      type: 'express', country: venue.country.slice(0, 2), business_profile: { name: venue.name, mcc: '5812' },
      capabilities: { transfers: { requested: true } }, metadata: { venue_id: venue.id },
    }, { idempotencyKey: `account:${venue.id}` })).id;
    const link = await this.stripe.accountLinks.create({ account: id, type: 'account_onboarding', return_url: returnUrl, refresh_url: returnUrl });
    return { account: id, url: link.url };
  }

  readEvent(body: Buffer, signature: string | undefined): PaymentEvent {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(body, signature ?? '', this.config.STRIPE_WEBHOOK_SECRET!);
    } catch {
      throw new SentoError('unauthorized', 'The signature does not match');
    }
    if (event.type !== PAID) return { type: 'ignored' };
    const intent = event.data.object;
    return { type: 'paid', ref: intent.id, reservationId: intent.metadata.reservation_id, amount: intent.amount_received };
  }
}

export function makePayments(config: Config): PaymentProvider {
  return config.PAYMENTS === 'stripe' ? new StripePayments(config) : new FakePayments();
}

export function platformFee(amount: Minor, bps: number): Minor {
  return Math.round((amount * bps) / 10_000);
}
