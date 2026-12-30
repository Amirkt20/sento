import {
  DIETS, DRINKS, hoursMakeSense, MOODS, nextDay, PHOTO_LIMIT, REPORT_REASONS, SERVICE_KEYS, TABLE_FEATURES, TASTES, VENUE_FEATURES, WAY_MAX,
  type Answer, type ChangeInput, type Closure, type DiscoverQuery, type Floor, type GuestProfile, type HandBooking, type HoldInput, type MenuSection, type NewVenue, type Offer, type PayInput,
  type Problem, type PushDevice, type ReportInput, type SpecialDay, type VenueSettings, type WaitInput,
} from '@sento/core';
import { z } from 'zod';
import { isCarrier } from './push.ts';

// What the outside world may send. `satisfies` ties each one to the type the
// apps use: change the contract without changing this and it stops compiling.

const isDate = (s: string) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isDate, 'Not a date');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const text = (max: number) => z.string().trim().max(max);
const name = text(80).min(1);
export const id = z.string().regex(/^[a-z0-9][a-zA-Z0-9_-]{1,79}$/);
/** Ids that the plan editor makes up for things that do not exist yet. */
const anyId = z.string().min(1).max(80);
const money = z.number().int().min(0).max(100_000_000);
const party = z.number().int().min(1).max(40);
const latLng = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const service = z.enum(SERVICE_KEYS);
const list = <T extends z.ZodType>(item: T, max: number) => z.array(item).max(max);
const weekdays = list(z.number().int().min(0).max(6), 7);
const tastes = list(z.enum(TASTES), TASTES.length);
const drinks = list(z.enum(DRINKS), DRINKS.length);
const moods = list(z.enum(MOODS), MOODS.length);
const diets = list(z.enum(DIETS), DIETS.length);

export const email = z.email().max(254);
/** Long beats complicated. The sign-up form says the same number. */
export const password = z.string().min(10).max(200);
export const signUp = z.object({ name, email, password });
export const signIn = z.object({ email, password: z.string().min(1).max(200) });
export const forgot = z.object({ email });
export const reset = z.object({ token: z.string().min(20).max(100), password });
export const google = z.object({ idToken: z.string().min(20).max(4096) });

export const profile = z.object({
  name, birthDate: date.nullable(), tastes, drinks, moods, diets, drinksAlcohol: z.boolean().nullable(),
  marketId: id, home: latLng, homeLabel: text(80), onboarded: z.boolean(),
}).partial() satisfies z.ZodType<Partial<GuestProfile>>;

const kind = z.enum(['restaurant', 'bar']);
export const overview = z.object({ kind });
export const discover = z.object({
  marketId: id, near: latLng, from: z.array(latLng).min(1).max(8).optional(), within: z.number().min(500).max(1_000_000).nullable().optional(),
  enough: z.number().int().min(1).max(40).optional(), kind, date, time, party,
  sort: z.enum(['match', 'near', 'rating_desc', 'rating_asc', 'price_asc', 'price_desc']),
  tastes: tastes.optional(), drinks: drinks.optional(), moods: moods.optional(), diets: diets.optional(),
  features: list(z.enum(VENUE_FEATURES), VENUE_FEATURES.length).optional(),
  maxPrice: money.optional(), offersOnly: z.boolean().optional(), openOnly: z.boolean().optional(), sunny: z.boolean().optional(), saved: z.boolean().optional(), name: text(80).optional(),
}) satisfies z.ZodType<DiscoverQuery>;

export const problem = z.object({ message: z.string().min(1).max(300), stack: z.string().max(3000), path: z.string().max(200) }) satisfies z.ZodType<Problem>;

export const change = z.object({ tableId: id, startsAt: z.iso.datetime({ offset: true }), party }) satisfies z.ZodType<ChangeInput>;
export const hold = change.extend({ venueId: id }) satisfies z.ZodType<HoldInput>;
export const byHand = change.extend({ name: text(80).default(''), phone: text(30).default(''), note: text(300).default('') }) satisfies z.ZodType<HandBooking>;
export const elsewhere = z.object({ tableId: id });
export const save = z.object({ news: z.boolean() });
export const askCode = z.object({ email: email.optional(), again: z.boolean().optional() });
export const code = z.object({ code: z.string().regex(/^\d{6}$/) });
export const month = z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/) });
export const pay = z.object({
  paymentMethod: z.string().max(200).optional(),
  occasion: z.enum(['birthday', 'anniversary', 'business', 'date']).nullable().optional(),
  note: text(300).optional(), shareDiets: z.boolean().optional(),
}) satisfies z.ZodType<PayInput>;
export const wait = z.object({ venueId: id, date, service, party }) satisfies z.ZodType<WaitInput>;
export const token = z.string().regex(/^[a-z]+_[a-zA-Z0-9_-]{10,60}$/);
/** Made up by the friend's own phone, and long enough that nobody guesses it. */
export const friend = z.string().min(20).max(100);
export const answer = z.object({ name: text(40).min(1), coming: z.boolean(), diets, seat: z.number().int().min(0).max(40).nullable() }) satisfies z.ZodType<Answer>;
export const way = z.object({ minutes: z.number().int().min(0).max(WAY_MAX) });
export const stars = z.object({ stars: z.number().int().min(1).max(5) });

// ── Venues ───────────────────────────────────────────────────────────────────

const cm = z.number().min(-100).max(10_000);
const size = z.number().min(5).max(5_000);
const degrees = z.number().min(-360).max(360);
const table = z.object({
  id: anyId, label: text(8).min(1), shape: z.enum(['round', 'square', 'rect', 'booth', 'stool']),
  x: cm, y: cm, w: size, h: size, rot: degrees, seats: party, minParty: party, bookable: z.boolean(),
  features: list(z.enum(TABLE_FEATURES), TABLE_FEATURES.length), depositOverride: money.nullable().optional(),
}).refine((t) => t.minParty <= t.seats, 'The smallest party cannot be larger than the table');
const fixture = z.object({
  id: anyId, kind: z.enum(['wall', 'window', 'door', 'bar', 'kitchen', 'stage', 'plant', 'stairs', 'wc', 'fire', 'rail', 'water']),
  x: cm, y: cm, w: size, h: size, rot: degrees,
});
const floor = z.object({
  id: anyId, name, outdoor: z.boolean().optional(), north: z.number().int().min(0).max(359).optional(), width: z.number().int().min(100).max(10_000), height: z.number().int().min(100).max(10_000),
  tables: list(table, 200), fixtures: list(fixture, 200),
  joined: list(z.object({ id: anyId, tables: z.array(anyId).min(2).max(8), seats: party, minParty: party }), 60).optional(),
});
export const floors = z.object({ floors: z.array(floor).min(1).max(12) }) satisfies z.ZodType<{ floors: Floor[] }>;

export const menu = z.object({
  menu: list(z.object({
    id: anyId, title: name,
    items: list(z.object({ id: anyId, name, note: text(200).optional(), price: money, diets, abv: z.number().min(0).max(96).optional() }), 200),
  }), 40),
}) satisfies z.ZodType<{ menu: MenuSection[] }>;

const photo = z.object({ id, width: z.number().int().positive(), height: z.number().int().positive() });
export const photos = z.object({ photos: list(id, PHOTO_LIMIT) });

export const offer = z.object({
  id: anyId, kind: z.enum(['offer', 'event']), title: name, body: text(500), from: date, to: date, days: weekdays.optional(), services: list(service, SERVICE_KEYS.length),
  photo: photo.nullable().optional(),
}).refine((o) => o.from <= o.to, 'It ends before it starts').refine((o) => nextDay(o, o.from), 'It is on none of these days') satisfies z.ZodType<Offer>;

const hours = z.object({
  key: service, enabled: z.boolean(), opens: time, closes: time, lastSeating: time, turnMinutes: z.number().int().min(0).max(600),
  days: weekdays,
}).refine((h) => !h.enabled || hoursMakeSense(h), 'The times do not follow each other');
const meals = z.array(hours).min(1).max(SERVICE_KEYS.length).refine((all) => new Set(all.map((x) => x.key)).size === all.length, 'The same meal is listed twice');
const contact = z.object({ street: text(100), postcode: text(12), phone: text(30), website: text(200) });
export const settings = z.object({
  about: text(1000), contact: contact.optional(), averagePerGuest: money, minAge: z.number().int().min(0).max(99),
  pace: z.number().int().min(1).max(500).nullable().optional(), notice: z.number().int().min(0).max(7 * 1440).optional(),
  features: list(z.enum(VENUE_FEATURES), VENUE_FEATURES.length), diets,
  deposit: z.object({
    mode: z.enum(['per_guest', 'per_table', 'none']), amount: money,
    byService: z.partialRecord(service, money).optional(),
    graceMinutes: z.number().int().min(5).max(120), freeCancelHours: z.number().int().min(0).max(336), refundIfRebooked: z.boolean(),
  }),
  services: meals,
}) satisfies z.ZodType<VenueSettings>;

const bytes = (n: number) => z.string().regex(/^[\w-]{1,200}$/).refine((s) => Buffer.from(s, 'base64url').length === n, `Not ${n} bytes`);
export const device = z.object({ endpoint: z.string().max(1000).refine(isCarrier, 'Not where a browser gets its messages'), p256dh: bytes(65), auth: bytes(16), guest: z.boolean(), venue: z.boolean() }) satisfies z.ZodType<PushDevice>;

export const specialDay = z.object({ date, note: text(80).default(''), services: meals.refine((all) => all.some((x) => x.enabled), 'A day without any meal is a closed day') }) satisfies z.ZodType<SpecialDay>;

/** A year at a time is enough for anybody. */
export const closure = z.object({ from: date, to: date, note: text(80).default('') })
  .refine((c) => c.from <= c.to && Date.parse(c.to) - Date.parse(c.from) <= 366 * 86_400_000, 'It ends before it starts, or lasts too long') satisfies z.ZodType<Closure>;

export const newVenue = z.object({
  name, kind, marketId: id, area: text(80).min(1), town: text(80).min(1), registration: text(20).min(1), location: latLng, contact, tastes, drinks, moods,
  tableService: z.boolean(), counterService: z.boolean(), floors: z.array(floor).min(1).max(12),
}) satisfies z.ZodType<NewVenue>;

export const report = z.object({ reason: z.enum(REPORT_REASONS), text: text(1000).default(''), email: email.optional() })
  .refine((r) => r.reason !== 'other' || r.text.length > 0, 'Say what it is') satisfies z.ZodType<ReportInput>;
export const judgement = z.object({ verdict: z.enum(['fine', 'offline', 'online']), reason: text(500).default('') });

export const verdict = z.object({ verdict: z.enum(['approve', 'decline']), reason: text(500).default('') });
export const checkIn = z.object({ code: z.string().trim().min(1).max(80) });
export const bill = z.object({ total: money });
export const take = z.object({ date, service, source: z.enum(['walk_in', 'block']) });
export const member = z.object({ email, role: z.enum(['owner', 'manager', 'host']) });
