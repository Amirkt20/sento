import { z } from 'zod';
import { BRAND } from '@sento/core';

/** The address nobody reads, until there is an operator with a real one. */
export const NOBODY = 'operator@example.com';

const yes = z.enum(['yes', 'no']).transform((v) => v === 'yes');

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  /** 0 leaves the numbers for Prometheus out. */
  METRICS_PORT: z.coerce.number().default(9464),
  LOG_LEVEL: z.string().default('info'),
  /** Where people open the app. Used for links in emails, for CORS and for checking who may use the refresh cookie. */
  WEB_ORIGIN: z.string(),
  /** The folder with the built web app. When set, the API serves it too, and one process is the whole site. */
  WEB_DIR: z.string().optional(),
  DIRECTORY_URL: z.string(),
  /** "eu=postgres://...,us=postgres://..." */
  REGION_URLS: z.string(),
  POOL_SIZE: z.coerce.number().default(12),
  /** Needed as soon as there is more than one process. */
  REDIS_URL: z.string().optional(),
  /** Signs the tokens of everybody who is signed in. Left empty, the server makes one at its first start and keeps it in the directory. */
  JWT_SECRET: z.string().min(32, 'JWT_SECRET needs at least 32 characters').optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_JWKS_URL: z.string().default('https://www.googleapis.com/oauth2/v3/certs'),
  /** Pretend payments, until there is a key of Stripe. */
  PAYMENTS: z.enum(['fake', 'stripe']).default('fake'),
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_/, 'the secret key of Stripe starts with sk_').optional(),
  /** Every visitor gets to see this one. So it had better not be the other. */
  STRIPE_PUBLISHABLE_KEY: z.string().regex(/^pk_/, 'the publishable key of Stripe starts with pk_. Never put the secret one here').optional(),
  /** Proves that a report about a payment comes from Stripe. Left empty, the server asks Stripe for the reports itself and keeps the secret in the directory. */
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /** The ways to pay that the form offers: a payment method configuration (pmc_...). Left empty, the server makes one called Sento, and you change it in Stripe's dashboard. */
  STRIPE_PAYMENT_METHODS: z.string().optional(),
  /** Only for tests against a local stand-in for Stripe. */
  STRIPE_API_BASE: z.string().optional(),
  /** The platform's share of a deposit that reaches a venue, in hundredths of a percent. 250 is 2.5%. */
  PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(5000).default(0),
  /** Requests a minute for one signed-in person. An address gets four times as many: a mobile network can hide thousands of people behind one. */
  RATE_LIMIT: z.coerce.number().default(300),
  /** Sign-ups and sign-ins a minute from one address. Guessing at a single account is limited separately. */
  AUTH_RATE_LIMIT: z.coerce.number().default(60),
  /** How many proxies of our own stand in front. Too high a number lets visitors fake their address. */
  PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  /** A header with the visitor's address that the host always writes itself. Goes before PROXY_HOPS. */
  CLIENT_IP_HEADER: z.string().toLowerCase().optional(),
  /** A key of resend.com, which sends mail over HTTPS: many hosts close the ports for SMTP. Goes before SMTP_URL. */
  RESEND_API_KEY: z.string().startsWith('re_', 'a key of Resend starts with re_').optional(),
  RESEND_URL: z.string().default('https://api.resend.com/emails'),
  /** smtp://user:password@host:587. Without this and without Resend, emails are only written to the log. */
  SMTP_URL: z.string().optional(),
  /** Needs an address of your own domain. Until there is one, Resend lends an address that only writes to the owner of the key. */
  MAIL_FROM: z.string().default(`${BRAND.name} <hello@localhost>`),
  /** Signs notifications to phones. Left out, the server makes one and keeps it. With another key everybody has to say yes again. */
  PUSH_KEY: z.string().regex(/^[\w-]{43}$/, 'PUSH_KEY is not one of ours: leave it empty, and the server makes one').optional(),
  /** Who runs this site: name, address and company number. On the privacy page and in the terms. Real payments need it. */
  COMPANY: z.string().optional(),
  /** Where guests and venues can write to, and where the answers to our mails go. */
  CONTACT_EMAIL: z.email().optional(),
  /** The account that looks at new venues. It exists as soon as there is a password for it here, and that password always wins. */
  OPERATOR_EMAIL: z.email().default(NOBODY),
  OPERATOR_PASSWORD: z.string().min(12, 'OPERATOR_PASSWORD needs at least 12 characters').optional(),
  /** Fills the site with invented venues, marked as samples. Switched off again, guests no longer see them. */
  SAMPLE_VENUES: yes.default(false),
  /** Street map under the pins, with {z}, {x} and {y}: by default the one of the Dutch land registry, free and without a key. "none" leaves the drawn map. */
  MAP_TILES: z.string().default('https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/grijs/EPSG:3857/{z}/{x}/{y}.png'),
  /** Whether phones may look up addresses at the land registry. */
  ADDRESS_SEARCH: yes.default(true),
});

/** What somebody filled in. */
export type Settings = Omit<z.infer<typeof Env>, 'REGION_URLS'> & { regions: Map<string, string> };
/** The same with nothing missing: see `complete` in prepare.ts. */
export type Config = Settings & { JWT_SECRET: string; PUSH_KEY: string };

/** Where people open the app. There can be more addresses that may use the API; the first is the one we send them to. */
export const siteOf = (c: Pick<Settings, 'WEB_ORIGIN'>): string => c.WEB_ORIGIN.split(',')[0]!;

/** Stripe's test keys do everything the real ones do, except move money. */
export const takesMoney = (c: Pick<Settings, 'PAYMENTS' | 'STRIPE_SECRET_KEY'>): boolean => c.PAYMENTS === 'stripe' && !c.STRIPE_SECRET_KEY?.includes('_test_');

/** The README has it, for trying things on your own computer. So it opens nothing that others can reach. */
const EVERYBODY_KNOWS = 'only-for-this-machine';
const onlyHere = (site: string): boolean => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(site);

/** What follows from a setting, unless somebody says otherwise. */
const implied = (env: Record<string, string>): Record<string, string> => ({
  ...(env.RESEND_API_KEY ? { MAIL_FROM: `${BRAND.name} <onboarding@resend.dev>` } : {}),
  ...(env.STRIPE_SECRET_KEY ? { PAYMENTS: 'stripe' } : {}),
});

/** What the hosts we know already tell a program about where it runs. Your own settings go before these. */
function fromHost(env: Record<string, string>): Record<string, string> {
  const database: Record<string, string> = env.DATABASE_URL ? { DIRECTORY_URL: env.DATABASE_URL, REGION_URLS: `eu=${env.DATABASE_URL}`, POOL_SIZE: '6' } : {};
  if (env.RENDER_EXTERNAL_URL) return { ...database, WEB_ORIGIN: env.RENDER_EXTERNAL_URL, CLIENT_IP_HEADER: 'cf-connecting-ip', METRICS_PORT: '0' };
  if (env.RAILWAY_PUBLIC_DOMAIN) return { ...database, WEB_ORIGIN: `https://${env.RAILWAY_PUBLIC_DOMAIN}`, CLIENT_IP_HEADER: 'x-real-ip', METRICS_PORT: '0' };
  return { ...database, WEB_ORIGIN: 'http://localhost:5173' };
}

export function readConfig(env: Record<string, string | undefined> = process.env): Settings {
  // Docker and most hosts pass on an empty line for a setting nobody filled in, and a copied key often brings a space along.
  const given = Object.fromEntries(Object.entries(env).map(([name, value]) => [name, value?.trim() ?? ''] as const).filter(([, value]) => value));
  const parsed = Env.safeParse({ ...fromHost(given), ...implied(given), ...given });
  if (!parsed.success) {
    throw new Error(`Configuration is incomplete:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);
  }
  const { REGION_URLS, ...rest } = parsed.data;
  const regions = new Map(REGION_URLS.split(',').map((pair) => {
    const at = pair.indexOf('=');
    if (at < 1) throw new Error('REGION_URLS must look like "eu=postgres://...,us=postgres://..."');
    return [pair.slice(0, at).trim(), pair.slice(at + 1).trim()] as const;
  }));
  if (rest.PAYMENTS === 'stripe') {
    if (!(rest.STRIPE_SECRET_KEY && rest.STRIPE_PUBLISHABLE_KEY)) throw new Error('Stripe needs both STRIPE_SECRET_KEY and STRIPE_PUBLISHABLE_KEY');
    if (rest.STRIPE_SECRET_KEY.includes('_test_') !== rest.STRIPE_PUBLISHABLE_KEY.includes('_test_')) throw new Error('One key of Stripe is for tests and the other is not');
  }
  if (takesMoney(rest)) {
    if (!(rest.COMPANY && rest.CONTACT_EMAIL)) throw new Error('Real payments need COMPANY and CONTACT_EMAIL: people must be able to see whom they pay');
    if (rest.SAMPLE_VENUES) throw new Error('Real payments and invented venues do not go together. Set SAMPLE_VENUES=no');
  }
  if (rest.NODE_ENV === 'production') {
    if (rest.PAYMENTS === 'fake' && env.ALLOW_FAKE_PAYMENTS !== 'yes') {
      throw new Error('PAYMENTS=fake hands out tables without charging anyone. Set ALLOW_FAKE_PAYMENTS=yes if this really is a test site.');
    }
    if (rest.JWT_SECRET?.includes('change-me')) throw new Error('JWT_SECRET is still the example value');
    if (rest.OPERATOR_PASSWORD === EVERYBODY_KNOWS && !onlyHere(siteOf(rest))) throw new Error('OPERATOR_PASSWORD is the example from the README, and everybody can read that. Choose one of your own');
  }
  return { ...rest, regions };
}
