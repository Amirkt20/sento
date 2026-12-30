export type VenueKind = 'restaurant' | 'bar';

export const SERVICE_KEYS = ['breakfast', 'lunch', 'dinner', 'late'] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const TASTES = [
  'steak', 'pizza', 'pasta', 'sushi', 'ramen', 'seafood',
  'kebab', 'curry', 'tacos', 'mezze', 'garden', 'brunch',
  'rijsttafel', 'dutch',
] as const;
export type Taste = (typeof TASTES)[number];

export const DRINKS = [
  'wine', 'sparkling', 'beer', 'jenever', 'negroni', 'mojito', 'whisky', 'sake', 'zero',
] as const;
export type Drink = (typeof DRINKS)[number];

export const MOODS = [
  'cocktail_lounge', 'wine_bar', 'pub', 'rooftop', 'live_music', 'quiet',
] as const;
export type Mood = (typeof MOODS)[number];

export const DIETS = [
  'vegetarian', 'vegan', 'halal', 'kosher', 'gluten_free', 'dairy_free', 'nut_free',
] as const;
export type Diet = (typeof DIETS)[number];

export const VENUE_FEATURES = [
  'terrace', 'waterside', 'view', 'step_free', 'dogs', 'kids', 'bikes', 'open_kitchen', 'private_room', 'live_music',
] as const;
export type VenueFeature = (typeof VENUE_FEATURES)[number];

export const TABLE_FEATURES = ['window', 'booth', 'outdoor', 'step_free', 'view', 'private', 'counter'] as const;
export type TableFeature = (typeof TABLE_FEATURES)[number];

/** Amounts are integers in the currency's smallest unit, so €12.50 is 1250. */
export type Minor = number;

export interface LatLng {
  lat: number;
  lng: number;
}

// ── Floor plan ───────────────────────────────────────────────────────────────
// Every measurement is in centimetres, so a plan drawn from a tape measure is
// already to scale. (x, y) is the centre of an item; `rot` is in degrees.

export type TableShape = 'round' | 'square' | 'rect' | 'booth' | 'stool';

export interface FloorTable {
  id: string;
  label: string;
  shape: TableShape;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  seats: number;
  minParty: number;
  bookable: boolean;
  features: TableFeature[];
  /** Replaces the venue's usual deposit for this table (a chef's counter, say). */
  depositOverride?: Minor | null;
  /** Only when it stands for tables that go together: which ones. */
  parts?: string[];
}

/** Tables next to each other that one group can have, when it is too big for one of them. It is booked like any other table. */
export interface JoinedTables {
  id: string;
  /** Two or more on the same floor. */
  tables: string[];
  seats: number;
  minParty: number;
}

export type FixtureKind =
  | 'wall' | 'window' | 'door' | 'bar' | 'kitchen' | 'stage' | 'plant' | 'stairs' | 'wc' | 'fire' | 'rail' | 'water';

export interface FloorFixture {
  id: string;
  kind: FixtureKind;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
}

export interface Floor {
  id: string;
  name: string;
  outdoor?: boolean;
  /** Which way the top of the plan looks, in degrees clockwise from north. Without it nobody can say where the sun falls. */
  north?: number;
  width: number;
  height: number;
  tables: FloorTable[];
  /** Missing as long as there are none. */
  joined?: JoinedTables[];
  fixtures: FloorFixture[];
}

// ── Venue ────────────────────────────────────────────────────────────────────

export interface ServiceHours {
  key: ServiceKey;
  enabled: boolean;
  opens: string;
  /** May be earlier than `opens`: a bar that closes at 02:00 closes the next day. */
  closes: string;
  lastSeating: string;
  /** How long a table is kept for one party. */
  turnMinutes: number;
  /** 0 is Sunday. */
  days: number[];
}

/** Days on which a place stays shut, whatever its hours say. Local calendar dates, both included. */
export interface Closure {
  from: string;
  to: string;
  /** Guests read this. May be empty. */
  note: string;
}

/** One day with hours of its own, such as New Year's Eve. What the week says does not count then. Local calendar date. */
export interface SpecialDay {
  date: string;
  /** For each meal that there is. Its `days` do not matter. */
  services: ServiceHours[];
  /** Guests read this. May be empty. */
  note: string;
}

export interface DepositPolicy {
  mode: 'per_guest' | 'per_table' | 'none';
  amount: Minor;
  byService?: Partial<Record<ServiceKey, Minor>>;
  /** How late a guest may be before the table can be given away. */
  graceMinutes: number;
  /** Cancelling earlier than this many hours before arrival refunds the deposit. */
  freeCancelHours: number;
  /** After the free window: refund anyway if another guest takes the table. */
  refundIfRebooked: boolean;
}

export type Surface =
  | 'oak' | 'walnut' | 'marble' | 'slate' | 'linen' | 'check' | 'tile' | 'lacquer' | 'copper' | 'velvet';

export interface VenueLook {
  surface: Surface;
  plates: Taste[];
  glasses: Drink[];
}

export interface MenuItem {
  id: string;
  name: string;
  note?: string;
  price: Minor;
  /** Diets this dish is safe for. */
  diets: Diet[];
  /** Alcohol by volume. Anything above 0.5 is hidden from guests under the drinking age. */
  abv?: number;
}

export interface MenuSection {
  id: string;
  title: string;
  items: MenuItem[];
}

/** A picture somebody uploaded. The bytes live elsewhere, under this id. */
export interface Photo {
  id: string;
  width: number;
  height: number;
}

export interface Offer {
  id: string;
  kind: 'offer' | 'event';
  title: string;
  body: string;
  /** Local calendar dates, inclusive. */
  from: string;
  to: string;
  /** Only on these days of the week between them. 0 is Sunday. Left out or empty: every day. */
  days?: number[];
  services: ServiceKey[];
  photo?: Photo | null;
}

/** How to find and reach a place. */
export interface Contact {
  /** "Vrijthof 47" */
  street: string;
  /** "6211 LD" */
  postcode: string;
  /** The way people there write it. */
  phone: string;
  /** Empty when there is none. */
  website: string;
}

export interface Venue {
  id: string;
  marketId: string;
  kind: VenueKind;
  name: string;
  /** Neighbourhood, as people there call it. */
  area: string;
  town: string;
  about: string;
  location: LatLng;
  /** The invented places have none: what looks like an address or a number could be somebody's. */
  contact?: Contact;
  /** Its number at the Chamber of Commerce, because guests may know who they deal with. */
  registration?: string;
  tastes: Taste[];
  drinks: Drink[];
  moods: Mood[];
  diets: Diet[];
  features: VenueFeature[];
  /** What one guest usually spends. */
  averagePerGuest: Minor;
  tier: 'casual' | 'smart' | 'fine';
  ratingSum: number;
  ratingCount: number;
  /** House rule. The law of the country still applies on top. */
  minAge: number;
  servesAlcohol: boolean;
  /** The most guests that may come in within one half hour. Nothing: as many as there are chairs. */
  pace?: number | null;
  /** How many minutes ahead somebody has to book. Nothing: until the last moment. */
  notice?: number;
  services: ServiceHours[];
  /** Missing as long as there is nothing in it. */
  closed?: Closure[];
  special?: SpecialDay[];
  deposit: DepositPolicy;
  look: VenueLook;
  floors: Floor[];
  menu: MenuSection[];
  offers: Offer[];
  photos: Photo[];
  /** Invented, for trying the app. Guests are told so. */
  sample?: boolean;
}

/** New places are looked at by somebody before guests can see them. */
export type VenueState = 'new' | 'open' | 'declined' | 'offline';

/** A country we are open in: one currency, one clock, one drinking age. */
export interface Market {
  id: string;
  name: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  timeZone: string;
  currency: string;
  /** Which database holds its venues. Every id there starts with this. */
  region: string;
  center: LatLng;
  /** From which age the law lets somebody be served any alcoholic drink. Null where it is not sold. */
  drinkingAge: number | null;
}

// ── People and bookings ──────────────────────────────────────────────────────

export interface GuestProfile {
  name: string;
  email: string;
  /** Whether they have shown that they read the mail of that address. */
  emailConfirmed: boolean;
  /** YYYY-MM-DD */
  birthDate: string | null;
  tastes: Taste[];
  drinks: Drink[];
  moods: Mood[];
  diets: Diet[];
  drinksAlcohol: boolean | null;
  marketId: string;
  /** Where they usually set off from. */
  home: LatLng;
  /** "Wyck, Maastricht" */
  homeLabel: string;
  onboarded: boolean;
}

export type ReservationStatus =
  | 'held' | 'confirmed' | 'seated' | 'completed'
  | 'expired' | 'cancelled' | 'passed_on' | 'no_show';

export type DepositStatus = 'none' | 'due' | 'paid' | 'credited' | 'refunded' | 'kept';

export type ReservationSource = 'app' | 'walk_in' | 'phone' | 'block';

export type Occasion = 'birthday' | 'anniversary' | 'business' | 'date';

/** Somebody the guest invited, as they answered. */
export interface TableGuest {
  id: string;
  name: string;
  coming: boolean;
  diets: Diet[];
  /** Which chair they picked, counted the way `seatsOf` lists them. */
  seat: number | null;
}

export interface Reservation {
  id: string;
  code: string;
  venueId: string;
  tableId: string;
  tableLabel: string;
  /** When they have tables that go together: which ones. `tableId` is then the group of tables, not one of them. */
  parts?: string[];
  guestId: string | null;
  guestName: string;
  party: number;
  service: ServiceKey;
  /** ISO instants. */
  startsAt: string;
  endsAt: string;
  source: ReservationSource;
  status: ReservationStatus;
  holdExpiresAt: string | null;
  arrivedAt: string | null;
  /** They are on their way, and will be there at about this time. */
  eta?: string;
  lateMinutes: number;
  depositAmount: Minor;
  depositStatus: DepositStatus;
  /** The rules that the guest said yes to. What the venue changes later is for later bookings. */
  terms: DepositPolicy | null;
  billTotal: Minor | null;
  currency: string;
  occasion: Occasion | null;
  note: string;
  /** Only for a booking that the venue wrote down itself. */
  phone: string | null;
  /** Diets the guest chose to share with the kitchen. */
  diets: Diet[];
  /** Everybody who answered the invitation. The guest who booked is not in this list. */
  guests: TableGuest[];
  reviewed: boolean;
  createdAt: string;
}
