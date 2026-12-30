import {
  addDays, answer, bookingCode, BRAND, businessDate, canAnswer, canArrive, canCallOff, canMarkNoShow, canMove, canMoveTo, canRewrite, canSayLate, canSayWhen, canTake, checkFloors, checkPace, checkPromises, claimOf, claimsOf, closedOn, discoverAround,
  entryAge, fits, hearsOfMove, HOST, isActive, LATE_STEP_MINUTES, mayList, MINUTE, openings, openVenue, overlaps, owedAfterRebooking, partsOf, placeInfo, placesOf, planByHand, planCancel, planChange, planHold,
  seatingFor, SentoError, settleBill, soonest, stay, stillAt, tableOf, tablesFor, tablesOf, termsAfterMove, termsOf, tidyContact, tidyJoined, toListed, toLocal, townCounts, venuePage, viewerOf, windowAt, windowsOn, withoutDiets,
  type Answer, type Arrival, type ChangeInput, type Claim, type Closure, type DiscoverQuery, type Floor, type FloorDay, type FloorTable, type GuestProfile, type GuestReservation, type HandBooking, type HoldInput, type Invitation, type LiveEvent,
  type Market, type MenuSection, type Minor, type NewVenue, type Notice, type Offer, type Opening, type PayInput, type Photo, type Reservation, type SavedPlace, type SentoApi, type ServiceKey, type Session, type SpecialDay,
  type Venue, type VenueDay, type VenueInsights, type VenueKind, type VenueSettings, type WaitInput,
} from '@sento/core';
import { MARKETS, marketById, sampleInsights, sampleReservations, sampleVenues, seeded } from '@sento/seed';

// A whole backend that lives in the page. It applies the same rules as the
// server (they come from @sento/core), keeps its data in this browser, and
// gives both sides of the demo one shared world, so a table booked in the guest
// app changes colour in the venue app at once.

const STORE = 'sento.preview.v2';
const PICTURES = 'sento.preview.photos';
const GUEST = 'guest';

interface Waiting extends WaitInput {
  id: string;
  guestName: string;
}

interface Saved {
  offset: number;
  signedIn: boolean;
  profile: GuestProfile | null;
  /** Bookings made or changed here, laid over the sample ones. */
  bookings: Reservation[];
  venues: Venue[];
  notices: Notice[];
  waiting: Waiting[];
  /** Which booking each link for friends belongs to. */
  invites: Record<string, string>;
  /** The latest first. */
  places: SavedPlace[];
}

const newProfile = (name: string, email: string): GuestProfile => ({
  name, email, emailConfirmed: true, birthDate: null, tastes: [], drinks: [], moods: [], diets: [], drinksAlcohol: null, marketId: MARKETS[0]!.id,
  home: MARKETS[0]!.center, homeLabel: '', onboarded: false,
});

const whereOf = (table: FloorTable) => ({ tableId: table.id, tableLabel: table.label, ...(table.parts ? { parts: table.parts } : {}) });

let counter = 0;
const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}`;

export class DemoWorld {
  private offset = 0;
  private signedIn = false;
  private profile: GuestProfile | null = null;
  private bookings = new Map<string, Reservation>();
  private venues = new Map<string, Venue>();
  private edited = new Set<string>();
  private notices: Notice[] = [];
  private waiting: Waiting[] = [];
  private invites: Record<string, string> = {};
  private places: SavedPlace[] = [];
  private pictures = new Map<string, string>();
  private samples = new Map<string, Reservation[]>();
  private listeners = new Set<(e: LiveEvent) => void>();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
    this.load();
    setInterval(() => this.expireHolds(), 1000);
  }

  // ── Clock and storage ──────────────────────────────────────────────────────

  now = (): number => Date.now() + this.offset;

  /** Move the demo's clock, so nobody has to wait until tonight to see check-in. */
  jumpTo(instant: number): void {
    this.offset = instant - Date.now();
    this.save();
    this.emit({ type: 'session' });
  }

  reset(): void {
    try {
      this.storage?.removeItem(STORE);
    } catch { /* nothing was stored */ }
    this.offset = 0;
    this.signedIn = false;
    this.profile = null;
    this.bookings.clear();
    this.edited.clear();
    this.notices = [];
    this.waiting = [];
    this.invites = {};
    this.samples.clear();
    this.fillVenues([]);
    this.emit({ type: 'session' });
  }

  private fillVenues(edited: Venue[]): void {
    const today = (marketId: string) => toLocal(this.now(), marketById(marketId).timeZone).date;
    this.venues = new Map(sampleVenues(today).map((v) => [v.id, v]));
    for (const v of edited) {
      this.venues.set(v.id, v);
      this.edited.add(v.id);
    }
  }

  private load(): void {
    let saved: Partial<Saved> = {};
    try {
      saved = JSON.parse(this.storage?.getItem(STORE) ?? '{}') as Partial<Saved>;
    } catch { /* unreadable or blocked: start fresh */ }
    // A clock that was moved yesterday would leave today's visitor in the past.
    this.offset = saved.offset && saved.offset > 0 && saved.offset < 40 * 86_400_000 ? saved.offset : 0;
    this.signedIn = saved.signedIn ?? false;
    this.profile = saved.profile ?? null;
    this.bookings = new Map((saved.bookings ?? []).map((b) => [b.id, b]));
    this.notices = saved.notices ?? [];
    this.waiting = saved.waiting ?? [];
    this.invites = saved.invites ?? {};
    this.places = saved.places ?? [];
    try {
      this.pictures = new Map(JSON.parse(this.storage?.getItem(PICTURES) ?? '[]') as [string, string][]);
    } catch { /* no pictures then */ }
    this.fillVenues(saved.venues ?? []);
  }

  private save(): void {
    const data: Saved = {
      offset: this.offset, signedIn: this.signedIn, profile: this.profile, bookings: [...this.bookings.values()],
      venues: [...this.edited].map((id) => this.venues.get(id)!), notices: this.notices.slice(0, 30), waiting: this.waiting,
      invites: this.invites, places: this.places,
    };
    try {
      this.storage?.setItem(STORE, JSON.stringify(data));
    } catch { /* full or blocked: the demo keeps working, it just forgets on reload */ }
  }

  on(listener: (e: LiveEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(...events: LiveEvent[]): void {
    for (const e of events) for (const l of [...this.listeners]) l(e);
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  private venue(id: string): Venue {
    const v = this.venues.get(id);
    if (!v) throw new SentoError('not_found', 'No such venue');
    return v;
  }

  /** Sample guests sit down and leave by themselves as the clock moves. */
  private onDay(venueId: string, date: string): Reservation[] {
    const venue = this.venue(venueId);
    const market = marketById(venue.marketId);
    const key = `${venueId}|${date}`;
    let sample = this.samples.get(key);
    if (!sample) {
      const known = new Set(tablesOf(venue.floors).map((t) => t.id));
      sample = venue.id.includes('_new') ? [] : sampleReservations(sampleVenues(() => date).find((v) => v.id === venueId) ?? venue, market, date)
        .filter((r) => known.has(r.tableId));
      this.samples.set(key, sample);
    }
    const now = this.now();
    const live = sample.filter((r) => !this.bookings.has(r.id)).map((r): Reservation => {
      // They leave a little before the next party comes.
      if (now >= Date.parse(r.endsAt) - 10 * MINUTE) return { ...r, status: 'completed' };
      const chance = seeded(r.id);
      const settled = Date.parse(r.startsAt) + (chance() * 9 - 2) * MINUTE;
      if (now >= settled) return { ...r, status: 'seated', arrivedAt: new Date(settled).toISOString() };
      // One in two says so when they leave.
      return chance() < 0.5 && now >= settled - (8 + chance() * 14) * MINUTE ? { ...r, eta: new Date(settled).toISOString() } : r;
    });
    const own = [...this.bookings.values()].filter((r) => r.venueId === venueId && businessDate(r.startsAt, market.timeZone) === date);
    return [...live, ...own].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  private mustHaveLeft({ id, venueId, startsAt }: Pick<Reservation, 'id' | 'venueId' | 'startsAt'>, tables: readonly string[]): void {
    const date = businessDate(startsAt, marketById(this.venue(venueId).marketId).timeZone);
    const there = stillAt(this.onDay(venueId, date), tables, id);
    if (there) throw new SentoError('still_taken', 'Somebody still sits at this table', { labels: [there.tableLabel] });
  }

  private arrivals(venueId: string, date: string, but?: string): Arrival[] {
    const now = this.now();
    return this.onDay(venueId, date).filter((r) => r.id !== but && r.source !== 'block' && (isActive(r.status) && (r.status !== 'held' || Date.parse(r.holdExpiresAt!) > now)))
      .map((r) => ({ at: Date.parse(r.startsAt), guests: r.party }));
  }

  private claims(venueId: string, date: string): Claim[] {
    const venue = this.venue(venueId);
    const market = marketById(venue.marketId);
    return this.claimsOf(this.onDay(venueId, date), venue, market);
  }

  private claimsOf(bookings: readonly Reservation[], venue: Venue, market: Market): Claim[] {
    const now = this.now();
    return bookings
      .filter((r) => r.status !== 'held' || Date.parse(r.holdExpiresAt!) > now)
      .flatMap((r) => claimsOf(r, venue, market));
  }

  private find(id: string): Reservation {
    const own = this.bookings.get(id);
    if (own) return own;
    for (const list of this.samples.values()) {
      const r = list.find((x) => x.id === id);
      if (r) return this.onDay(r.venueId, businessDate(r.startsAt, marketById(this.venue(r.venueId).marketId).timeZone)).find((x) => x.id === id)!;
    }
    throw new SentoError('not_found', 'No such booking');
  }

  private mine(id: string): Reservation {
    const r = this.find(id);
    if (r.guestId !== GUEST) throw new SentoError('forbidden', 'Not your booking');
    return r;
  }

  private put(r: Reservation, ...extra: LiveEvent[]): Reservation {
    this.bookings.set(r.id, r);
    this.save();
    this.emit({ type: 'floor', venueId: r.venueId }, ...(r.guestId === GUEST ? [{ type: 'bookings' } as const] : []), ...extra);
    return r;
  }

  private forGuest(r: Reservation): GuestReservation {
    const v = this.venue(r.venueId);
    return {
      ...r, guests: withoutDiets(r.guests),
      invite: Object.entries(this.invites).find(([, id]) => id === r.id)?.[0] ?? null,
      venue: { ...placeInfo(v), deposit: termsOf(r, v), averagePerGuest: v.averagePerGuest },
    };
  }

  private tell(kind: Notice['kind'], r: Reservation): void {
    if (r.guestId === GUEST) this.notify(kind, r.venueId, r.id, null);
  }

  private notify(kind: Notice['kind'], venueId: string, reservationId: string | null, title: string | null): void {
    const notice: Notice = { id: newId('n'), kind, at: new Date(this.now()).toISOString(), venueId, venueName: this.venue(venueId).name, reservationId, title };
    // A new array each time: the screens compare by reference to know something changed.
    this.notices = [notice, ...this.notices];
    this.save();
    this.emit({ type: 'notice', notice });
  }

  // ── What happens around a booking ──────────────────────────────────────────

  private expireHolds(): void {
    const now = this.now();
    for (const r of this.bookings.values()) {
      if (r.status === 'held' && Date.parse(r.holdExpiresAt!) <= now) {
        this.put({ ...r, status: 'expired', depositStatus: 'none' });
        this.offerFreed(r);
      }
      // Nobody took the table that was passed on: the deposit stays with the venue.
      if (r.status === 'passed_on' && r.depositStatus === 'paid' && Date.parse(r.startsAt) <= now) {
        this.tell('deposit_kept', this.put({ ...r, depositStatus: 'kept' }));
      }
    }
  }

  private refundRebooked(taken: Reservation): void {
    const claims = this.claims(taken.venueId, businessDate(taken.startsAt, marketById(this.venue(taken.venueId).marketId).timeZone));
    for (const r of owedAfterRebooking([...this.bookings.values()], claims)) {
      this.tell('deposit_returned', this.put({ ...r, depositStatus: 'refunded' }));
    }
  }

  private isFree(venue: Venue, table: FloorTable, range: { from: number; to: number }, but?: string): boolean {
    const market = marketById(venue.marketId);
    const others = this.onDay(venue.id, businessDate(range.from, market.timeZone)).filter((r) => r.id !== but);
    return !this.claimsOf(others, venue, market).some((c) => partsOf(table).includes(c.tableId) && overlaps(c, range));
  }

  private mustBeFree(venueId: string, table: FloorTable, range: { from: number; to: number }, but?: string): void {
    if (!this.isFree(this.venue(venueId), table, range, but)) throw new SentoError('table_taken', 'Somebody has this table');
  }

  /** A table came free: hold it for the first guest on the waiting list it fits. Together with the one beside it, it may fit somebody else. */
  private offerFreed(r: Reservation): void {
    const venue = this.venue(r.venueId);
    const date = businessDate(r.startsAt, marketById(venue.marketId).timeZone);
    const range = { from: Date.parse(r.startsAt), to: Date.parse(r.endsAt) };
    if (range.from <= this.now()) return;
    // Where it was the kitchen that was full, any other free table will do as well.
    const places = placesOf(venue.floors).filter((t) => t.bookable && (venue.pace || partsOf(t).some((id) => tablesFor(r).includes(id))));
    for (const table of places.sort((a, b) => Number(b.id === r.tableId) - Number(a.id === r.tableId))) {
      const index = this.waiting.findIndex((w) => w.venueId === venue.id && w.date === date && w.service === r.service && fits(table, w.party));
      if (index < 0 || !this.isFree(venue, table, range) || !canTake(venue, this.arrivals(venue.id, date), range.from, this.waiting[index]!.party) || soonest(venue, this.now()) > range.from) continue;
      const [w] = this.waiting.splice(index, 1);
      this.tell('table_opened', this.create({ venueId: venue.id, tableId: table.id, startsAt: r.startsAt, party: w!.party }, BRAND.waitlistHoldMinutes));
    }
  }

  private create(input: HoldInput, minutes: number): Reservation {
    const venue = this.venue(input.venueId);
    const market = marketById(venue.marketId);
    const now = this.now();
    const plan = planHold({ venue, market, input, birthDate: this.profile?.birthDate ?? null, now });
    this.mustBeFree(venue.id, plan.table, plan.claim);
    checkPace(venue, this.arrivals(venue.id, businessDate(plan.startsAt, market.timeZone)), plan.startsAt, input.party);
    if (plan.deposit === 0) this.keepsPromises(plan.claim);
    return this.put({
      id: newId('r'), code: bookingCode(), venueId: venue.id, ...whereOf(plan.table),
      guestId: GUEST, guestName: this.profile?.name ?? 'Guest', party: input.party, service: plan.service,
      startsAt: new Date(plan.startsAt).toISOString(), endsAt: new Date(plan.claim.to).toISOString(), source: 'app',
      status: 'held', holdExpiresAt: new Date(now + minutes * MINUTE).toISOString(), arrivedAt: null, lateMinutes: 0,
      depositAmount: plan.deposit, depositStatus: plan.deposit > 0 ? 'due' : 'none', terms: venue.deposit, billTotal: null, currency: market.currency,
      occasion: null, note: '', phone: null, diets: [], guests: [], reviewed: false,
      createdAt: new Date(now).toISOString(),
    });
  }

  private keepsPromises(wanted: { from: number; to: number }, but?: string): void {
    checkPromises([...this.bookings.values()].filter((r) => r.guestId === GUEST && r.id !== but), wanted, this.now());
  }

  // ── The guest's API ────────────────────────────────────────────────────────

  guest = {
    session: (): Session | null => (this.signedIn && this.profile ? { userId: GUEST, profile: this.profile, venues: [], operator: false } : null),
    signIn: (name: string, email: string): Session => {
      this.profile ??= newProfile(name, email);
      this.signedIn = true;
      this.save();
      return this.guest.session()!;
    },
    signOut: (): void => {
      this.signedIn = false;
      this.save();
      this.emit({ type: 'session' });
    },
    forget: (): void => {
      this.signedIn = false;
      this.profile = null;
      for (const r of [...this.bookings.values()]) if (r.guestId === GUEST) this.bookings.delete(r.id);
      this.notices = [];
      this.places = [];
      this.save();
      this.emit({ type: 'session' });
    },
    savePlace: (venueId: string, news: boolean): void => {
      const known = this.places.some((p) => p.venueId === venueId);
      this.places = known ? this.places.map((p) => (p.venueId === venueId ? { venueId, news } : p)) : [{ venueId, news }, ...this.places];
      this.save();
    },
    dropPlace: (venueId: string): void => {
      this.places = this.places.filter((p) => p.venueId !== venueId);
      this.save();
    },
    saveProfile: (patch: Partial<GuestProfile>): Session => {
      this.profile = { ...(this.profile ?? newProfile('Guest', '')), ...patch };
      this.save();
      return this.guest.session()!;
    },
    discover: (query: DiscoverQuery) => {
      const [market, now] = [marketById(query.marketId), this.now()];
      const known = new Map<string, Opening[]>();
      const day = (id: string) => {
        const { services, special, closed, pace, notice, floors } = this.venue(id);
        return openings({ services, special, closed, pace, notice, arrivals: pace ? this.arrivals(id, query.date) : undefined, tables: placesOf(floors), claims: this.claims(id, query.date), timeZone: market.timeZone, date: query.date, party: query.party, now });
      };
      const mine = query.saved ? new Set(this.places.map((p) => p.venueId)) : null;
      const nearby = { venues: [...this.venues.values()].filter((v) => !mine || mine.has(v.id)).map(toListed), openings: (id: string) => known.get(id) ?? known.set(id, day(id)).get(id)! };
      return discoverAround({ market, viewer: viewerOf(this.profile), query, now }, () => nearby);
    },
    overview: (marketId: string, kind: VenueKind) => {
      const market = marketById(marketId);
      const today = toLocal(this.now(), market.timeZone).date;
      return townCounts([...this.venues.values()].filter((v) => v.marketId === marketId && v.kind === kind && mayList(v, market, viewerOf(this.profile), today)));
    },
    venue: (id: string) => venuePage(this.venue(id), marketById(this.venue(id).marketId), viewerOf(this.profile), this.now()),
    floorDay: (venueId: string, date: string): FloorDay => ({ venueId, date, floors: this.venue(venueId).floors, claims: this.claims(venueId, date), ...(this.venue(venueId).pace ? { arrivals: this.arrivals(venueId, date) } : {}) }),
    hold: (input: HoldInput): GuestReservation => {
      // One table on hold at a time, or a single phone could freeze a whole room.
      for (const r of [...this.bookings.values()]) {
        if (r.guestId === GUEST && r.status === 'held') this.put({ ...r, status: 'cancelled', depositStatus: 'none' });
      }
      return this.forGuest(this.create(input, BRAND.holdMinutes));
    },
    pay: (id: string, input: PayInput = {}): GuestReservation => {
      const r = this.mine(id);
      if (r.status === 'expired' || (r.status === 'held' && Date.parse(r.holdExpiresAt!) <= this.now())) throw new SentoError('hold_expired');
      if (r.status !== 'held') throw new SentoError('not_allowed_now');
      const done = this.put({
        ...r, status: 'confirmed', holdExpiresAt: null, depositStatus: r.depositAmount > 0 ? 'paid' : 'none',
        occasion: input.occasion ?? null, note: input.note ?? '', diets: input.shareDiets ? (this.profile?.diets ?? []) : [],
      });
      this.refundRebooked(done);
      this.tell('confirmed', done);
      this.emit({ type: 'booked', venueId: r.venueId, guestName: r.guestName, party: r.party, startsAt: r.startsAt, tableLabel: r.tableLabel });
      return this.forGuest(done);
    },
    cancel: (id: string): GuestReservation => {
      const r = this.mine(id);
      const plan = planCancel(this.venue(r.venueId), r, this.now());
      const done = this.put({ ...r, status: plan.status, depositStatus: plan.deposit });
      this.offerFreed(done);
      return this.forGuest(done);
    },
    change: (id: string, input: ChangeInput): GuestReservation => {
      const r = this.mine(id);
      const venue = this.venue(r.venueId);
      const market = marketById(venue.marketId);
      if (r.tableId === input.tableId && r.party === input.party && Date.parse(r.startsAt) === Date.parse(input.startsAt)) return this.forGuest(r);
      const plan = planChange({ venue, market, r, input, birthDate: this.profile?.birthDate ?? null, now: this.now() });
      if (plan.deposit === 0) this.keepsPromises(plan.claim, id);
      // Their own booking is no reason why the table would be taken.
      this.mustBeFree(venue.id, plan.table, plan.claim, id);
      if (plan.startsAt !== Date.parse(r.startsAt) || input.party > r.party) checkPace(venue, this.arrivals(venue.id, businessDate(plan.startsAt, market.timeZone), id), plan.startsAt, input.party);
      const { parts: _, eta: _eta, ...rest } = r;
      const done = this.put({
        ...rest, ...whereOf(plan.table), party: input.party, service: plan.service, startsAt: new Date(plan.startsAt).toISOString(), endsAt: new Date(plan.claim.to).toISOString(),
        lateMinutes: 0, depositAmount: plan.deposit, terms: plan.terms, guests: plan.table.id === r.tableId ? r.guests : r.guests.map((g) => ({ ...g, seat: g.id === HOST ? 0 : null })),
      });
      this.refundRebooked(done);
      this.offerFreed(r);
      this.tell('changed', done);
      this.emit({ type: 'moved', venueId: r.venueId, guestName: r.guestName, party: done.party, startsAt: done.startsAt, tableLabel: done.tableLabel });
      return this.forGuest(done);
    },
    late: (id: string): GuestReservation => {
      const r = this.mine(id);
      if (!canSayLate(this.venue(r.venueId), r, this.now())) throw new SentoError('not_allowed_now');
      return this.forGuest(this.put({ ...r, lateMinutes: LATE_STEP_MINUTES }));
    },
    way: (id: string, minutes: number): GuestReservation => {
      const r = this.mine(id);
      if (!canSayWhen(this.venue(r.venueId), r, this.now())) throw new SentoError('not_allowed_now');
      return this.forGuest(this.put({ ...r, eta: new Date(this.now() + minutes * MINUTE).toISOString() }));
    },
    arrived: (id: string): GuestReservation => {
      const r = this.mine(id);
      if (!canArrive(this.venue(r.venueId), r, this.now())) throw new SentoError('not_allowed_now');
      return this.forGuest(this.put({ ...r, arrivedAt: new Date(this.now()).toISOString() }));
    },
    review: (id: string, stars: number): GuestReservation => {
      const r = this.mine(id);
      if (r.status !== 'completed' || r.reviewed) throw new SentoError('not_allowed_now');
      const v = this.venue(r.venueId);
      this.change(v.id, { ratingSum: v.ratingSum + stars, ratingCount: v.ratingCount + 1 });
      return this.forGuest(this.put({ ...r, reviewed: true }));
    },
    reservations: (): GuestReservation[] => [...this.bookings.values()]
      .filter((r) => r.guestId === GUEST && r.status !== 'expired' && !(r.status === 'cancelled' && r.depositStatus === 'none' && r.depositAmount > 0))
      .sort((a, b) => b.startsAt.localeCompare(a.startsAt)).map((r) => this.forGuest(r)),
    wait: (input: WaitInput): void => {
      const same = this.waiting.some((w) => w.venueId === input.venueId && w.date === input.date && w.service === input.service);
      if (!same) this.waiting.push({ ...input, id: newId('w'), guestName: this.profile?.name ?? 'Guest' });
      this.save();
      this.emit({ type: 'floor', venueId: input.venueId });
    },
    notices: (): Notice[] => this.notices,
    saved: (): SavedPlace[] => this.places,
    invite: (id: string): GuestReservation => {
      const r = this.mine(id);
      if (!canAnswer(r, this.now())) throw new SentoError('not_allowed_now');
      if (!Object.values(this.invites).includes(id)) this.invites[newId('join')] = id;
      this.save();
      this.emit({ type: 'bookings' });
      return this.forGuest(r);
    },
    invitation: (token: string, friend: string): Invitation => {
      const id = this.invites[token];
      if (!id) throw new SentoError('not_found');
      const r = this.find(id);
      const v = this.venue(r.venueId);
      const seating = seatingFor(v.floors, r.tableId);
      if (!seating || !['confirmed', 'seated', 'completed'].includes(r.status)) throw new SentoError('not_found');
      const people = tableOf(r);
      return {
        host: people[0]!.name, startsAt: r.startsAt, endsAt: r.endsAt, party: r.party, open: canAnswer(r, this.now()),
        venue: { ...placeInfo(v), id: v.id, entryAge: entryAge(v, marketById(v.marketId)) },
        ...seating,
        people: people.map(({ id: who, name, coming, seat }) => ({ id: who, name, coming, seat })), mine: people.find((p) => p.id === friend) ?? null,
      };
    },
    answer: (token: string, friend: string, a: Answer): Invitation => {
      const r = this.find(this.invites[token] ?? '');
      const table = placesOf(this.venue(r.venueId).floors).find((t) => t.id === r.tableId);
      if (!table) throw new SentoError('not_found');
      this.put({ ...r, guests: answer(r, table, friend, a, this.now()) });
      return this.guest.invitation(token, friend);
    },
  };

  // ── The venue's API ────────────────────────────────────────────────────────

  private change(id: string, patch: Partial<Venue>): Venue {
    const v = { ...this.venue(id), ...patch };
    this.venues.set(id, v);
    this.edited.add(id);
    this.save();
    this.emit({ type: 'venue', venueId: id });
    return v;
  }

  host = {
    session: (): Session => ({
      userId: 'host', profile: { ...newProfile('Demo owner', 'owner@example.com'), onboarded: true },
      venues: [...this.venues.values()].map((v) => ({ id: v.id, name: v.name, role: 'owner' as const, state: 'open' as const })), operator: false,
    }),
    admin: (id: string): Venue => this.venue(id),
    day: (venueId: string, date: string): VenueDay => {
      const reservations = this.onDay(venueId, date).filter((r) => r.status !== 'expired' && !(r.status === 'cancelled' && r.guestId === GUEST && r.depositStatus === 'none'));
      const before = [...this.bookings.values()].filter((r) => r.venueId === venueId && r.guestId === GUEST && r.status === 'completed');
      return {
        date, floors: this.venue(venueId).floors, reservations, waiting: this.waiting.filter((w) => w.venueId === venueId && w.date === date),
        // The invented guests have been here as often as their name says.
        visits: Object.fromEntries(reservations.filter((r) => r.source === 'app' && isActive(r.status) && r.status !== 'held').map((r) => [r.id, r.guestId === GUEST
          ? before.filter((b) => b.startsAt < r.startsAt).length : Math.max(0, Math.floor(seeded(`${venueId}|${r.guestName}`)() * 8) - 3)])),
      };
    },
    checkIn: (venueId: string, codeOrId: string): Reservation => {
      const wanted = codeOrId.trim().toUpperCase();
      const today = businessDate(this.now(), marketById(this.venue(venueId).marketId).timeZone);
      const r = [today, addDays(today, 1)].flatMap((d) => this.onDay(venueId, d)).find((x) => x.id === codeOrId || x.code === wanted);
      if (!r) throw new SentoError('wrong_code', 'No booking with that code tonight');
      if (!canMove(r.status, 'seated')) throw new SentoError('not_allowed_now');
      this.mustHaveLeft(r, tablesFor(r));
      return this.put({ ...r, status: 'seated', arrivedAt: r.arrivedAt ?? new Date(this.now()).toISOString() });
    },
    closeBill: (id: string, total: Minor): Reservation => {
      const r = this.find(id);
      if (!canMove(r.status, 'completed')) throw new SentoError('not_allowed_now');
      const paid = r.depositStatus === 'paid' ? r.depositAmount : 0;
      settleBill(total, paid);
      // The table is free again the moment the bill is closed.
      const endsAt = new Date(Math.min(Date.parse(r.endsAt), Math.max(this.now(), Date.parse(r.startsAt) + MINUTE))).toISOString();
      return this.put({ ...r, status: 'completed', billTotal: total, endsAt, depositStatus: paid > 0 ? 'credited' : r.depositStatus });
    },
    callOff: (id: string): Reservation => {
      const r = this.find(id);
      if (!canCallOff(r)) throw new SentoError('not_allowed_now');
      const done = this.put({ ...r, status: 'cancelled', depositStatus: r.depositStatus === 'paid' ? 'refunded' : r.depositStatus });
      this.tell('called_off', done);
      if (!closedOn(this.venue(r.venueId).closed, businessDate(r.startsAt, marketById(this.venue(r.venueId).marketId).timeZone))) this.put({ ...r, id: newId('r'), code: bookingCode(), guestId: null, guestName: '', party: 0, source: 'block', arrivedAt: null, lateMinutes: 0, depositAmount: 0, depositStatus: 'none', occasion: null, note: '', phone: null, diets: [], guests: [] });
      return done;
    },
    noShow: (id: string): Reservation => {
      const r = this.find(id);
      if (!canMarkNoShow(this.venue(r.venueId), r, this.now())) throw new SentoError('not_allowed_now');
      const done = this.put({ ...r, status: 'no_show', depositStatus: r.depositStatus === 'paid' ? 'kept' : r.depositStatus });
      this.tell('deposit_kept', done);
      return done;
    },
    take: (venueId: string, tableId: string, date: string, service: ServiceKey, source: 'walk_in' | 'block'): Reservation => {
      const venue = this.venue(venueId);
      const market = marketById(venue.marketId);
      const table = placesOf(venue.floors).find((t) => t.id === tableId);
      const window = windowsOn(venue, date, market.timeZone).find((w) => w.key === service);
      if (!table || !window) throw new SentoError('not_found');
      const now = this.now();
      if (now >= window.closes) throw new SentoError('not_allowed_now');
      // Walk-ins sit down for one turn. A block takes the rest of the service.
      const range = source === 'walk_in' ? stay(window, Math.max(window.opens, Math.min(now, window.lastSeating))) : { from: Math.max(window.opens, now), to: window.closes };
      this.mustBeFree(venueId, table, range);
      const sitsDown = source === 'walk_in' && now >= window.opens;
      if (sitsDown) this.mustHaveLeft({ id: '', venueId, startsAt: new Date(range.from).toISOString() }, partsOf(table));
      const r = this.put({
        id: newId('r'), code: bookingCode(), venueId, ...whereOf(table), guestId: null, guestName: '',
        party: source === 'block' ? 0 : table.seats > 2 ? table.minParty + 1 : table.seats, service,
        startsAt: new Date(range.from).toISOString(), endsAt: new Date(range.to).toISOString(), source,
        status: sitsDown ? 'seated' : 'confirmed', holdExpiresAt: null, arrivedAt: null, lateMinutes: 0,
        depositAmount: 0, depositStatus: 'none', terms: null, billTotal: null, currency: market.currency, occasion: null, note: '', phone: null, diets: [], guests: [], reviewed: false,
        createdAt: new Date(now).toISOString(),
      });
      if (source !== 'block') this.refundRebooked(r);
      return r;
    },
    writeDown: (venueId: string, input: HandBooking, id?: string): Reservation => {
      const venue = this.venue(venueId);
      const market = marketById(venue.marketId);
      const { table, service, startsAt, claim } = planByHand({ venue, market, input, now: this.now() });
      const before = id ? this.find(id) : null;
      if (before && !canRewrite(before)) throw new SentoError('not_allowed_now');
      this.mustBeFree(venueId, table, claim, id);
      const { parts: _, ...rest } = before ?? {};
      const done = this.put({
        id: newId('r'), code: bookingCode(), venueId, guestId: null, source: 'phone', status: 'confirmed', holdExpiresAt: null, arrivedAt: null, lateMinutes: 0, depositAmount: 0, depositStatus: 'none', terms: null,
        billTotal: null, currency: market.currency, occasion: null, diets: [], guests: [], reviewed: false, createdAt: new Date(this.now()).toISOString(), ...rest,
        ...whereOf(table), party: input.party, service, startsAt: new Date(startsAt).toISOString(), endsAt: new Date(claim.to).toISOString(),
        guestName: input.name, phone: input.phone || null, note: input.note,
      });
      this.refundRebooked(done);
      if (before) this.offerFreed(before);
      return done;
    },
    moveTo: (id: string, tableId: string): Reservation => {
      const r = this.find(id);
      if (!canMoveTo(r)) throw new SentoError('not_allowed_now');
      const venue = this.venue(r.venueId);
      const table = placesOf(venue.floors).find((t) => t.id === tableId);
      if (!table) throw new SentoError('not_found');
      if (r.tableId === tableId) return r;
      this.mustBeFree(r.venueId, table, claimOf(r, venue, marketById(venue.marketId))!, id);
      if (r.status === 'seated') this.mustHaveLeft(r, partsOf(table));
      const told = hearsOfMove(r);
      const { parts: _, ...rest } = r;
      const done = this.put({ ...rest, ...whereOf(table), guests: r.guests.map((g) => ({ ...g, seat: g.id === HOST ? 0 : null })), ...(told ? { terms: termsAfterMove(r, venue) } : {}) });
      this.refundRebooked(done);
      this.offerFreed(r);
      if (told) this.tell('moved', done);
      return done;
    },
    free: (reservationId: string): void => {
      const r = this.find(reservationId);
      if (!isActive(r.status)) throw new SentoError('not_allowed_now');
      // Only the venue's own marks can be lifted. A guest who paid keeps the table.
      if (r.source === 'app') throw new SentoError('forbidden');
      this.offerFreed(this.put({ ...r, status: r.status === 'seated' ? 'completed' : 'cancelled', endsAt: r.status === 'seated' ? new Date(Math.max(this.now(), Date.parse(r.startsAt) + MINUTE)).toISOString() : r.endsAt }));
    },
    saveFloors: (id: string, sent: Floor[]): Venue => {
      const floors = sent.map(tidyJoined);
      const issues = checkFloors(floors);
      if (issues.length) throw new SentoError('floor_invalid', 'Fix the plan first', { issues });
      const venue = this.venue(id);
      const market = marketById(venue.marketId);
      const keep = new Set(placesOf(floors).map((t) => t.id));
      const gone = placesOf(venue.floors).filter((t) => !keep.has(t.id));
      const today = toLocal(this.now(), market.timeZone).date;
      const upcoming = Array.from({ length: 14 }, (_, i) => this.onDay(id, addDays(today, i))).flat()
        .filter((r) => isActive(r.status) && Date.parse(r.endsAt) > this.now() && gone.some((t) => t.id === r.tableId));
      if (upcoming.length) {
        throw new SentoError('table_has_bookings', 'Guests are booked at a table you removed', { labels: [...new Set(upcoming.map((r) => r.tableLabel))], count: upcoming.length });
      }
      return this.change(id, { floors });
    },
    saveMenu: (id: string, menu: MenuSection[]): Venue => this.change(id, { menu }),
    saveOffer: (id: string, offer: Offer): Venue => {
      const { offers } = this.venue(id);
      const known = offers.some((o) => o.id === offer.id);
      const venue = this.change(id, { offers: known ? offers.map((o) => (o.id === offer.id ? offer : o)) : [offer, ...offers] });
      // The real server waits a few minutes, and never tells more than once a day.
      if (!known && this.places.some((p) => p.venueId === id && p.news)) this.notify('offer', id, null, offer.title);
      return venue;
    },
    removeOffer: (id: string, offerId: string): Venue => this.change(id, { offers: this.venue(id).offers.filter((o) => o.id !== offerId) }),
    saveSettings: (id: string, { contact, ...settings }: VenueSettings): Venue => this.change(id, { ...settings, ...(contact ? { contact: tidyContact(contact, marketById(this.venue(id).marketId).country) } : {}) }),
    booked: (id: string, { from, to }: Pick<Closure, 'from' | 'to'>): Reservation[] => {
      const days = Array.from({ length: Math.min(60, (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1) }, (_, i) => addDays(from, i));
      return days.flatMap((d) => this.onDay(id, d));
    },
    closeDays: (id: string, days: Closure): { venue: Venue; bookings: number; calls: number } => {
      const venue = this.change(id, { closed: [...(this.venue(id).closed ?? []).filter((c) => c.from !== days.from), days].sort((a, b) => a.from.localeCompare(b.from)) });
      const coming = this.host.booked(id, days);
      return { venue, bookings: coming.filter(canCallOff).length, calls: coming.filter(canRewrite).length };
    },
    setDay: (id: string, day: SpecialDay): { venue: Venue; outside: number } => {
      const venue = this.change(id, { special: [...(this.venue(id).special ?? []).filter((s) => s.date !== day.date), day].sort((a, b) => a.date.localeCompare(b.date)) });
      const { timeZone } = marketById(venue.marketId);
      const booked = [...this.bookings.values()].filter((r) => r.venueId === id && (canCallOff(r) || canRewrite(r)) && businessDate(r.startsAt, timeZone) === day.date);
      return { venue, outside: booked.filter((r) => !windowAt(venue, Date.parse(r.startsAt), timeZone)).length };
    },
    clearDay: (id: string, date: string): Venue => this.change(id, { special: (this.venue(id).special ?? []).filter((s) => s.date !== date) }),
    openDays: (id: string, from: string): Venue => this.change(id, { closed: (this.venue(id).closed ?? []).filter((c) => c.from !== from) }),
    callOffDays: (id: string, days: Pick<Closure, 'from' | 'to'>): { calledOff: number } => {
      const all = this.host.booked(id, days).filter(canCallOff);
      for (const r of all) this.host.callOff(r.id);
      return { calledOff: all.length };
    },
    keepPicture: (url: string, width: number, height: number): Photo => {
      const photo = { id: newId('p'), width, height };
      this.pictures.set(photo.id, url);
      try {
        this.storage?.setItem(PICTURES, JSON.stringify([...this.pictures]));
      } catch { /* full: the picture stays until the page closes */ }
      return photo;
    },
    picture: (id: string): string => this.pictures.get(id) ?? '',
    savePhotos: (id: string, photos: Photo[]): Venue => this.change(id, { photos }),
    create: (input: NewVenue): Venue => {
      const market = marketById(input.marketId);
      const id = newId(`${market.region}_new`);
      const venue = openVenue(id, input, market);
      this.venues.set(id, venue);
      this.edited.add(id);
      this.save();
      this.emit({ type: 'session' });
      return venue;
    },
    insights: (id: string): VenueInsights => {
      const venue = this.venue(id);
      const market = marketById(venue.marketId);
      const own = this.places.filter((p) => p.venueId === id && p.news).length;
      if (venue.id.includes('_new')) return { byTable: {}, covers: [], kept: 0, missed: 0, depositsCredited: 0, depositsKept: 0, followers: own };
      const sample = sampleInsights(venue, market, toLocal(this.now(), market.timeZone).date);
      return { ...sample, followers: sample.followers + own };
    },
  };
}

const readable = (picture: Blob) => new Promise<string>((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => fail(new SentoError('photo_refused'));
  reader.readAsDataURL(picture);
});

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** One side's view of the shared world. The guest side and the venue side each get their own. */
export function demoApi(world: DemoWorld, side: 'guest' | 'venue'): SentoApi {
  const { guest, host } = world;
  // Every visit to a friend's link is another friend.
  const friend = newId('friend');
  const signedIn = async (session: Session) => session;
  return {
    mode: 'demo',
    now: world.now,
    markets: async () => MARKETS,
    photoUrl: (photo) => host.picture(photo.id),
    session: async () => (side === 'guest' ? guest.session() : host.session()),
    signInWithGoogle: async () => signedIn(guest.signIn('Sam Rivers', 'sam@example.com')),
    signUp: async ({ name, email }) => signedIn(guest.signIn(name, email)),
    signIn: async ({ email }) => signedIn(guest.signIn(email.split('@')[0] || 'Guest', email)),
    signOut: async () => guest.signOut(),
    saveProfile: async (patch) => guest.saveProfile(patch),
    deleteAccount: async () => guest.forget(),
    discover: async (q) => guest.discover(q),
    overview: async (marketId, kind) => guest.overview(marketId, kind),
    venue: async (id) => guest.venue(id),
    floorDay: async (id, date) => guest.floorDay(id, date),
    hold: async (input) => guest.hold(input),
    pay: async (id, input) => {
      await pause(900);
      return guest.pay(id, input);
    },
    cancel: async (id) => guest.cancel(id),
    change: async (id, input) => guest.change(id, input),
    runningLate: async (id) => guest.late(id),
    onTheWay: async (id, minutes) => guest.way(id, minutes),
    arrived: async (id) => guest.arrived(id),
    review: async (id, stars) => guest.review(id, stars),
    reservations: async () => guest.reservations(),
    joinWaitlist: async (input) => guest.wait(input),
    notices: async () => guest.notices(),
    saved: async () => guest.saved(),
    savePlace: async (id, news) => guest.savePlace(id, news),
    dropPlace: async (id) => guest.dropPlace(id),
    invite: async (id) => guest.invite(id),
    invitation: async (token) => guest.invitation(token, friend),
    answer: async (token, a) => guest.answer(token, friend, a),
    createVenue: async (input) => host.create(input),
    venueAdmin: async (id) => host.admin(id),
    venueDay: async (id, date) => host.day(id, date),
    checkIn: async (id, code) => host.checkIn(id, code),
    closeBill: async (_venue, id, total) => host.closeBill(id, total),
    callOff: async (_venue, id) => host.callOff(id),
    markNoShow: async (_venue, id) => host.noShow(id),
    takeTable: async (id, table, date, service, source) => host.take(id, table, date, service, source),
    writeDown: async (id, booking, reservation) => host.writeDown(id, booking, reservation),
    moveTo: async (_venue, id, tableId) => host.moveTo(id, tableId),
    freeTable: async (_venue, id) => host.free(id),
    saveFloors: async (id, floors) => host.saveFloors(id, floors),
    saveMenu: async (id, menu) => host.saveMenu(id, menu),
    saveOffer: async (id, offer) => host.saveOffer(id, offer),
    removeOffer: async (id, offerId) => host.removeOffer(id, offerId),
    saveSettings: async (id, settings) => host.saveSettings(id, settings),
    closeDays: async (id, days) => host.closeDays(id, days),
    openDays: async (id, from) => host.openDays(id, from),
    setDay: async (id, day) => host.setDay(id, day),
    clearDay: async (id, date) => host.clearDay(id, date),
    callOffDays: async (id, days) => host.callOffDays(id, days),
    uploadPhoto: async (_venue, picture) => {
      const image = await createImageBitmap(picture);
      return host.keepPicture(await readable(picture), image.width, image.height);
    },
    savePhotos: async (id, photos) => host.savePhotos(id, photos),
    insights: async (id) => host.insights(id),
    subscribe: (_ids, listener) => world.on((e) => {
      if ((e.type !== 'booked' && e.type !== 'moved') || side === 'venue') listener(e);
    }),
  };
}
