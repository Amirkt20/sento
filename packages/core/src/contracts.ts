import type { AlcoholAccess } from './age.ts';
import type { Claim, Opening } from './availability.ts';
import type { Arrival } from './pace.ts';
import type { PlaceInfo } from './contact.ts';
import type { Reason, SortKey } from './ranking.ts';
import type { Answer } from './invitation.ts';
import type {
  Closure, Contact, DepositPolicy, Diet, Drink, Floor, FloorTable, GuestProfile, LatLng, Market, MenuSection, Minor, Mood, Occasion, Offer, Photo,
  Reservation, ServiceHours, ServiceKey, SpecialDay, TableGuest, Taste, Venue, VenueFeature, VenueKind, VenueLook, VenueState,
} from './types.ts';

// The shape of every request and answer. The browser demo, the HTTP client and
// the server all implement or serve `SentoApi`, so they cannot drift apart.

export interface DiscoverQuery {
  marketId: string;
  /** The middle of the search. */
  near: LatLng;
  /** Where everybody sets off from. Every card says how far it is for each of them. Left out, that is `near`. */
  from?: LatLng[];
  /** In metres along the road. Left out, the list looks as far as it must to find enough places. Null looks everywhere. */
  within?: number | null;
  /** How many places are enough to stop looking further. Somebody who names a town wants that town, even if it has only three. */
  enough?: number;
  kind: VenueKind;
  date: string;
  time: string;
  party: number;
  sort: SortKey;
  tastes?: Taste[];
  drinks?: Drink[];
  moods?: Mood[];
  diets?: Diet[];
  features?: VenueFeature[];
  maxPrice?: Minor;
  offersOnly?: boolean;
  /** Only places with the sun on their terrace at that time. */
  sunny?: boolean;
  /** Only places with a table at the chosen time. */
  openOnly?: boolean;
  /** Only places that this guest has saved, wherever they are. */
  saved?: boolean;
  name?: string;
}

/** A place that a guest wants to find again. */
export interface SavedPlace {
  venueId: string;
  /** Whether they hear about new offers and events there. */
  news: boolean;
}

export interface VenueCard {
  id: string;
  kind: VenueKind;
  name: string;
  area: string;
  town: string;
  location: LatLng;
  tastes: Taste[];
  drinks: Drink[];
  moods: Mood[];
  features: VenueFeature[];
  tier: Venue['tier'];
  averagePerGuest: Minor;
  currency: string;
  rating: number | null;
  ratingCount: number;
  look: VenueLook;
  /** How far it is for each person in `from`, in metres as the crow flies. */
  ways: number[];
  /** Whether the sun reaches a table outside at the chosen time. */
  sunny: boolean;
  deposit: Minor;
  openings: Opening[];
  /** Closed that day. Without it, no openings means that it is full. */
  closed: boolean;
  /** Open that day, but the last hour has passed, or they want to know sooner. */
  late?: true;
  reasons: Reason[];
  offer: Offer | null;
  entryAge: number;
  sample?: boolean;
}

export interface DiscoverResult {
  /** Whether this guest may see bars and drinks in this market. */
  access: AlcoholAccess;
  /** How far the list looked, in metres along the road. Null is the whole country. */
  within: number | null;
  /** How many places fit. `cards` holds the first of them. */
  total: number;
  cards: VenueCard[];
}

/** For the map when the whole country is in view: how many places each town has. */
export interface TownCount {
  town: string;
  at: LatLng;
  places: number;
}

export interface VenuePage extends Omit<Venue, 'floors' | 'ratingSum'> {
  market: Market;
  rating: number | null;
  access: AlcoholAccess;
  entryAge: number;
}

/** One day at a venue: the plan, and who has which table when. No names in this one. */
export interface FloorDay {
  venueId: string;
  date: string;
  floors: Floor[];
  claims: Claim[];
  /** Only at a place that does not want everybody at once. */
  arrivals?: Arrival[];
}

export interface HoldInput {
  venueId: string;
  tableId: string;
  startsAt: string;
  party: number;
}

/** The same place, but another table, time or number of people. */
export type ChangeInput = Omit<HoldInput, 'venueId'>;

/** A booking that somebody made by phone or at the door, as the venue writes it down. The name, the number and the note may be empty. */
export interface HandBooking extends ChangeInput {
  name: string;
  phone: string;
  note: string;
}

/** What the guest adds while paying. */
export interface PayInput {
  /** From the payment form, in live mode. */
  paymentMethod?: string;
  occasion?: Occasion | null;
  note?: string;
  /** Let the kitchen see the guest's diets for this one booking. */
  shareDiets?: boolean;
}

export interface WaitInput {
  venueId: string;
  date: string;
  service: ServiceKey;
  party: number;
}

export interface GuestReservation extends Reservation {
  venue: PlaceInfo & Pick<Venue, 'deposit' | 'averagePerGuest'>;
  /** The end of the link that friends open. Null until the guest first shares it. */
  invite: string | null;
}

/** What somebody with the link sees: where, when, and who else is coming. Never what others cannot eat, and nothing about money. */
export interface Invitation {
  host: string;
  startsAt: string;
  endsAt: string;
  party: number;
  /** Whether it still takes answers. */
  open: boolean;
  venue: PlaceInfo & { id: string; entryAge: number };
  room: string;
  table: FloorTable;
  people: Pick<TableGuest, 'id' | 'name' | 'coming' | 'seat'>[];
  /** The answer this phone gave before. */
  mine: TableGuest | null;
}

export interface Notice {
  id: string;
  kind: 'confirmed' | 'changed' | 'moved' | 'table_opened' | 'deposit_returned' | 'deposit_kept' | 'called_off' | 'offer' | 'reminder';
  at: string;
  venueId: string;
  venueName: string;
  reservationId: string | null;
  /** What is new at a place that they saved: an offer, an event, or a few of them. */
  title: string | null;
}

export interface Session {
  userId: string;
  profile: GuestProfile;
  /** Venues this person runs. Only they can see one that is not open yet. */
  venues: { id: string; name: string; role: VenueRole; state: VenueState }[];
  /** Looks at new venues before they open. */
  operator: boolean;
}

/** The same day as the venue sees it: with names. */
export interface VenueDay {
  date: string;
  floors: Floor[];
  reservations: Reservation[];
  waiting: { id: string; guestName: string; party: number; service: ServiceKey }[];
  /** For guests with an account who are coming or there, by booking: how often they have eaten here before. */
  visits: Record<string, number>;
}

export interface VenueInsights {
  /** Seated parties per table over the last four weeks. */
  byTable: Record<string, number>;
  covers: { date: string; guests: number }[];
  /** Guests who saved this place and want to hear what is new there. */
  followers: number;
  kept: number;
  missed: number;
  depositsCredited: Minor;
  depositsKept: Minor;
}

export interface NewVenue {
  name: string;
  kind: VenueKind;
  marketId: string;
  area: string;
  town: string;
  location: LatLng;
  contact: Contact;
  tastes: Taste[];
  drinks: Drink[];
  moods: Mood[];
  tableService: boolean;
  counterService: boolean;
  /** Its number at the Chamber of Commerce, so somebody can check that the place exists. */
  registration: string;
  floors: Floor[];
}

export interface VenueSettings {
  about: string;
  /** Left out: it stays as it is. */
  contact?: Contact;
  averagePerGuest: Minor;
  minAge: number;
  /** Left out: they stay as they are. */
  pace?: number | null;
  notice?: number;
  features: VenueFeature[];
  diets: Diet[];
  deposit: DepositPolicy;
  services: ServiceHours[];
}

export type LiveEvent =
  | { type: 'floor'; venueId: string }
  | { type: 'venue'; venueId: string }
  | { type: 'bookings' }
  /** Only sent to people who run the venue: it carries a name. */
  | { type: 'booked' | 'moved'; venueId: string; guestName: string; party: number; startsAt: string; tableLabel: string }
  | { type: 'notice'; notice: Notice }
  | { type: 'session' };

export type ErrorCode =
  | 'invalid' | 'unauthorized' | 'forbidden' | 'not_found' | 'rate_limited' | 'offline'
  | 'email_taken' | 'wrong_password' | 'age_restricted' | 'table_taken' | 'hold_expired' | 'payment_failed'
  | 'not_allowed_now' | 'too_late_for_another_day' | 'deposit_too_low' | 'wrong_code' | 'table_has_bookings' | 'floor_invalid' | 'not_table_service'
  | 'closed_that_day' | 'table_full' | 'seat_taken' | 'link_expired' | 'photo_refused' | 'no_room' | 'one_at_a_time' | 'double_booked' | 'many_booked' | 'many_waits' | 'kitchen_full' | 'too_soon' | 'still_taken' | 'confirm_email' | 'wrong_digits' | 'server';

export class SentoError extends Error {
  constructor(readonly code: ErrorCode, message: string = code, readonly data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'SentoError';
  }
}

export type VenueRole = 'owner' | 'manager' | 'host';

export interface Member {
  userId: string;
  name: string;
  email: string;
  role: VenueRole;
}

/** What only makes sense with real people and real money behind it. The browser demo leaves it out. */
export interface RealWorld {
  members(venueId: string): Promise<Member[]>;
  addMember(venueId: string, email: string, role: VenueRole): Promise<Member[]>;
  removeMember(venueId: string, userId: string): Promise<Member[]>;
  balance(venueId: string): Promise<VenueBalance>;
  statement(venueId: string, month: string): Promise<Statement>;
  /** Where the owner enters bank details, at the payment processor, and later sees the payouts. */
  payoutLink(venueId: string): Promise<{ url: string }>;
  /** Where to reach this browser while the app is closed, and about what. With neither of the two it is forgotten. */
  saveDevice(device: PushDevice): Promise<void>;
  /**
   * Mails a code of six digits, to another address if they made a mistake when they signed up. A code that is still good is not sent
   * twice, unless they ask for it `again`. Says no when our own mail does not work: then nobody has to confirm anything.
   */
  sendCode(input: { email?: string; again?: boolean }): Promise<{ sent: boolean }>;
  confirmEmail(code: string): Promise<Session>;
  /** Everything stored about the person asking, as a file. */
  exportData(): Promise<Blob>;
  /** Sends a link to choose a new password, if there is an account with this address. Never says whether there is. */
  forgotPassword(email: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<Session>;
  /** New venues waiting for somebody at the company to look at them. Only for operators. */
  newVenues(): Promise<VenueToReview[]>;
  /** How the site is doing. Only for operators as well. */
  numbers(): Promise<SiteNumbers>;
  review(venueId: string, verdict: 'approve' | 'decline', reason?: string): Promise<VenueToReview[]>;
  /** Anybody may say that something is wrong with a place, also without an account. */
  report(venueId: string, input: ReportInput): Promise<void>;
  /** What is waiting for an answer, and what is offline. Only for operators, like the next two. */
  reported(): Promise<ReportedVenue[]>;
  judge(venueId: string, verdict: ReportVerdict, reason?: string): Promise<ReportedVenue[]>;
  /** Every guest who is still coming gets everything back. */
  callOffAll(venueId: string): Promise<ReportedVenue[]>;
}

/** It is not there, something is not true, it should not be shown to anybody, it belongs to somebody else, or none of these. */
export const REPORT_REASONS = ['gone', 'untrue', 'unfit', 'mine', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/** What somebody says is wrong with a place. */
export interface ReportInput {
  reason: ReportReason;
  text: string;
  /** For somebody without an account who wants to hear what came of it. */
  email?: string;
}

/** A place that people said something about, or that is offline. For whoever runs the site. */
export interface ReportedVenue {
  id: string;
  name: string;
  kind: VenueKind;
  area: string;
  town: string;
  state: VenueState;
  /** Guests who are still coming. */
  bookings: number;
  reports: { reason: ReportReason; text: string; from: string | null; createdAt: string }[];
}

/** Leave it as it is, hide it from guests, or show it to them again. */
export type ReportVerdict = 'fine' | 'offline' | 'online';

/** What broke in somebody's browser. */
export interface Problem {
  message: string;
  stack: string;
  /** Where in the app, without the secret that some addresses hold. */
  path: string;
}

/** A browser that wants to hear from us, as it introduces itself. */
export interface PushDevice {
  endpoint: string;
  p256dh: string;
  auth: string;
  /** About their own bookings. */
  guest: boolean;
  /** About bookings at the venues they work for. */
  venue: boolean;
}

export interface VenueToReview {
  id: string;
  name: string;
  kind: VenueKind;
  area: string;
  town: string;
  location: LatLng;
  contact: Contact | null;
  registration: string;
  owner: { name: string; email: string };
  createdAt: string;
}

/** How the whole site is doing. Invented places and invented bookings are not in it. */
export interface SiteNumbers {
  /** The invented places are open. Then what people book there counts as well, and all money is test money. */
  trial: boolean;
  /** People with an account. `fresh`: how many of them came in the last four weeks. */
  guests: { all: number; fresh: number };
  places: { open: number; waiting: number };
  /** Bookings by the week they were made in, without those that were called off. Weeks begin on Monday, and the last one is still going on. */
  weeks: { from: string; bookings: number }[];
  /** The last twenty-eight evenings: parties that came, parties that did not, and how many people sat down. */
  evenings: { came: number; missed: number; people: number };
  /** Deposits paid in the last four weeks, and what we earned with them. */
  money: { currency: string; deposits: Minor; earned: Minor }[];
  /** Where people booked most in the last four weeks. */
  top: { id: string; name: string; town: string; bookings: number; sample: boolean }[];
}

/** What a page has to know about the site it runs on. The server says it, so one build runs anywhere. */
/** What a venue has earned from deposits, and how much of it has been paid out. */
export interface VenueBalance {
  currency: string;
  earned: Minor;
  paidOut: Minor;
  /** Whether there is a bank account to pay it to, or one that the owner started on and did not finish. Null when the processor does not say. */
  bank: 'missing' | 'unfinished' | 'ready' | null;
}

/** One deposit that became the venue's. */
export interface StatementLine {
  startsAt: string;
  code: string;
  table: string;
  party: number;
  /** It came off a bill, nobody came, or they cancelled when that was no longer free. */
  why: 'bill' | 'missed' | 'late';
  /** The whole bill of that evening. */
  bill: Minor | null;
  deposit: Minor;
  /** What the site keeps of it. */
  fee: Minor;
  /** When the rest left for the bank. Null while it is on its way. */
  paidOutAt: string | null;
}

/** For the books: one month, by the evening that it was about. */
export interface Statement {
  /** 2027-01 */
  month: string;
  currency: string;
  lines: StatementLine[];
}

export interface SiteSettings {
  /** Client id for the Google button. Null leaves the button out. */
  google: string | null;
  /** Publishable key for the payment form, and the list of ways to pay that it offers. */
  stripe: string | null;
  waysToPay: string | null;
  /** False while payments are pretended, or go to Stripe's test mode. */
  realMoney: boolean;
  /** Whether the site can send mail, and with that a new password. */
  mail: boolean;
  /** The key that notifications are signed with. Null leaves them out. */
  push: string | null;
  /** Address pattern of the map pictures, with {z}, {x} and {y}. Null leaves the drawn map. */
  mapTiles: string | null;
  /** Whether to look up street addresses. */
  addresses: boolean;
  /** Who runs the site and where to write to: for the privacy page and the terms. */
  company: string | null;
  contact: string | null;
}

export interface SentoApi {
  readonly mode: 'demo' | 'live';
  readonly real?: RealWorld;
  /** The server's clock. Countdown and grace period must not trust the phone's. */
  now(): number;
  markets(): Promise<Market[]>;
  /** Where to find an uploaded picture. */
  photoUrl(photo: Photo): string;

  session(): Promise<Session | null>;
  signInWithGoogle(idToken?: string): Promise<Session>;
  signUp(input: { name: string; email: string; password: string }): Promise<Session>;
  signIn(input: { email: string; password: string }): Promise<Session>;
  signOut(): Promise<void>;
  saveProfile(patch: Partial<GuestProfile>): Promise<Session>;
  deleteAccount(): Promise<void>;

  discover(query: DiscoverQuery): Promise<DiscoverResult>;
  overview(marketId: string, kind: VenueKind): Promise<TownCount[]>;
  venue(id: string): Promise<VenuePage>;
  floorDay(venueId: string, date: string): Promise<FloorDay>;

  hold(input: HoldInput): Promise<GuestReservation>;
  pay(reservationId: string, input?: PayInput): Promise<GuestReservation>;
  cancel(reservationId: string): Promise<GuestReservation>;
  change(reservationId: string, input: ChangeInput): Promise<GuestReservation>;
  runningLate(reservationId: string): Promise<GuestReservation>;
  /** They leave now, and are there in so many minutes. */
  onTheWay(reservationId: string, minutes: number): Promise<GuestReservation>;
  arrived(reservationId: string): Promise<GuestReservation>;
  review(reservationId: string, stars: number): Promise<GuestReservation>;
  reservations(): Promise<GuestReservation[]>;
  joinWaitlist(input: WaitInput): Promise<void>;
  notices(): Promise<Notice[]>;
  /** The places that this guest wants to find again, the latest first. */
  saved(): Promise<SavedPlace[]>;
  /** With `news` they hear about new offers and events there. */
  savePlace(venueId: string, news: boolean): Promise<void>;
  dropPlace(venueId: string): Promise<void>;

  /** Makes the link for friends, or gives the one there is. */
  invite(reservationId: string): Promise<GuestReservation>;
  invitation(token: string): Promise<Invitation>;
  /** No account needed. The phone remembers which answer is its own. */
  answer(token: string, answer: Answer): Promise<Invitation>;

  createVenue(input: NewVenue): Promise<Venue>;
  venueAdmin(venueId: string): Promise<Venue>;
  venueDay(venueId: string, date: string): Promise<VenueDay>;
  checkIn(venueId: string, codeOrId: string): Promise<Reservation>;
  closeBill(venueId: string, reservationId: string, total: Minor): Promise<Reservation>;
  markNoShow(venueId: string, reservationId: string): Promise<Reservation>;
  /** The guest gets everything back, and the table leaves the app for as long as they had it. */
  callOff(venueId: string, reservationId: string): Promise<Reservation>;
  /** Writes down a booking by phone. With `reservationId`: the same guests rang again, and this is how it stands now. */
  writeDown(venueId: string, booking: HandBooking, reservationId?: string): Promise<Reservation>;
  /** The same guests at the same time, at another table. A guest from the app hears about it. */
  moveTo(venueId: string, reservationId: string, tableId: string): Promise<Reservation>;
  /** Take a table out of the app: for a walk-in, who sits down for one turn, or because of a broken chair, for the whole service. */
  takeTable(venueId: string, tableId: string, date: string, service: ServiceKey, source: 'walk_in' | 'block'): Promise<Reservation>;
  /** Put it back. Guests see it as free at once. */
  freeTable(venueId: string, reservationId: string): Promise<void>;
  saveFloors(venueId: string, floors: Floor[]): Promise<Venue>;
  saveMenu(venueId: string, menu: MenuSection[]): Promise<Venue>;
  saveOffer(venueId: string, offer: Offer): Promise<Venue>;
  removeOffer(venueId: string, offerId: string): Promise<Venue>;
  saveSettings(venueId: string, settings: VenueSettings): Promise<Venue>;
  /** Shut for a run of days. What is booked already still stands. `bookings`: how many in the app. `calls`: how many by phone, who only the venue can tell. */
  closeDays(venueId: string, days: Closure): Promise<{ venue: Venue; bookings: number; calls: number }>;
  /** Open again on the days that began on this date. */
  openDays(venueId: string, from: string): Promise<Venue>;
  /** Gives one day hours of its own. Says how many guests have booked at a time that is not in them: they still come. */
  setDay(venueId: string, day: SpecialDay): Promise<{ venue: Venue; outside: number }>;
  /** That day goes by the week again. */
  clearDay(venueId: string, date: string): Promise<Venue>;
  /** Call off every booking between two days, both included, that are closed. Says how many. */
  callOffDays(venueId: string, days: Pick<Closure, 'from' | 'to'>): Promise<{ calledOff: number }>;
  /** Stores a picture. It shows up once it is in the venue's photos or in an offer. */
  uploadPhoto(venueId: string, picture: Blob): Promise<Photo>;
  savePhotos(venueId: string, photos: Photo[]): Promise<Venue>;
  insights(venueId: string): Promise<VenueInsights>;

  /** Live changes for these venues and for the signed-in guest. Returns the unsubscribe function. */
  subscribe(venueIds: string[], listener: (event: LiveEvent) => void): () => void;
}
