import { describe, expect, it } from 'vitest';
import { marketById, sampleVenues } from '@sento/seed';
import {
  addDays, answer, ANYONE, BOOK_DAYS, businessDate, canArrive, canMarkNoShow, canTake, checkPace, canMoveTo, canSayLate, canSayWhen, claimOf, dietsAt, discover, discoverAround, ENOUGH, entryAge, hearsOfMove, HOST, LIST_LIMIT, openings, openVenue,
  owedAfterRebooking, planByHand, planCancel, planChange, planHold, RINGS, SentoError, surprise, tableOf, tablesOf, termsAfterMove, toInstant, toListed, venuePage,
  type Answer, type ChangeInput, type DiscoverQuery, type HoldInput, type NewVenue, type Reservation, type Venue, type Viewer,
} from '../src/index.ts';

const DAY = '2027-01-09'; // a Saturday
const nl = marketById('nl');
const AMSTERDAM = { lat: 52.3683, lng: 4.8903 };
const MAASTRICHT = { lat: 50.8497, lng: 5.688 };
const venues = sampleVenues(() => DAY);
const venue = (id: string) => venues.find((v) => v.id === id)!;
const at = (time: string, date = DAY, zone = nl.timeZone) => toInstant(date, time, zone);
const now = at('12:00');
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return (e as SentoError).code;
  }
  return 'ok';
};

const hold = (over: Partial<HoldInput> = {}, venueId = 'eu_rookrund', birthDate: string | null = '1995-05-05') =>
  () => planHold({
    venue: venue(venueId), market: nl, birthDate, now,
    input: { venueId, tableId: `${venueId}_t4`, startsAt: new Date(at('19:30')).toISOString(), party: 4, ...over },
  });

const booking = (over: Partial<Reservation> = {}): Reservation => ({
  id: 'r', code: 'ABCDE', venueId: 'eu_rookrund', tableId: 'eu_rookrund_t4', tableLabel: '4', guestId: 'g', guestName: 'G', party: 4,
  service: 'dinner', startsAt: new Date(at('19:30')).toISOString(), endsAt: new Date(at('21:30')).toISOString(), source: 'app',
  status: 'confirmed', holdExpiresAt: null, arrivedAt: null, lateMinutes: 0, depositAmount: 6000, depositStatus: 'paid', terms: null, billTotal: null,
  currency: 'EUR', occasion: null, note: '', phone: null, diets: [], guests: [], reviewed: false, createdAt: new Date(now).toISOString(), ...over,
});

describe('a new venue', () => {
  const open = (over: Partial<NewVenue> = {}) => openVenue('eu_new', {
    name: 'Kade', kind: 'restaurant', marketId: nl.id, area: 'Jordaan', town: 'Amsterdam', location: AMSTERDAM, contact: { street: 'Kade 1', postcode: '1015aa', phone: '020 123 4567', website: '' }, tastes: ['pasta'], drinks: [], moods: [],
    tableService: true, counterService: false, registration: '12345678', floors: venue('eu_rookrund').floors, ...over,
  }, nl);

  it('can be booked as soon as it has a plan: lunch and dinner, with a deposit for each guest', () => {
    const v = open();
    expect(v.services.filter((s) => s.enabled).map((s) => s.key)).toEqual(['lunch', 'dinner']);
    expect(v.deposit).toMatchObject({ mode: 'per_guest', amount: 1000, graceMinutes: 15, freeCancelHours: 24 });
    const plan = planHold({
      venue: v, market: nl, birthDate: '1995-05-05', now,
      input: { venueId: v.id, tableId: 'eu_rookrund_t4', startsAt: new Date(at('19:30')).toISOString(), party: 4 },
    });
    expect(plan.deposit).toBe(4000);
  });
  it('is open late and for adults when it is a bar', () => {
    const v = open({ kind: 'bar', tastes: [], drinks: ['negroni'] });
    expect(v.services.map((s) => s.key)).toEqual(['late']);
    expect(entryAge(v, nl)).toBe(18);
  });
  it('needs table service, a company number and a plan that fits together', () => {
    expect(code(() => open({ counterService: true }))).toBe('not_table_service');
    expect(code(() => open({ registration: '1234' }))).toBe('invalid');
    expect(code(() => open({ floors: [] }))).toBe('floor_invalid');
  });
  it('says where it is and who it is', () => {
    expect(open({ registration: '1234 5678' })).toMatchObject({ registration: '12345678', contact: { street: 'Kade 1', postcode: '1015 AA', phone: '020 123 4567', website: '' } });
    expect(code(() => open({ contact: { street: 'Kade 1', postcode: '1015 AA', phone: '', website: '' } }))).toBe('invalid');
  });
});

describe('holding a table', () => {
  it('prices the hold and blocks two hours', () => {
    const plan = hold()();
    expect(plan.deposit).toBe(6000);
    expect(plan.service).toBe('dinner');
    expect(plan.claim).toEqual({ from: at('19:30'), to: at('21:30') });
  });
  it('takes the whole evening at a one-seating restaurant', () => {
    const plan = hold({ tableId: 'eu_stilleuur_t1' }, 'eu_stilleuur')();
    expect(plan.claim).toEqual({ from: at('18:00'), to: at('23:30') });
    expect(plan.startsAt).toBe(at('19:30'));
  });
  it('charges more for the chef’s counter', () => {
    expect(hold({ tableId: 'eu_stilleuur_tC1', party: 2 }, 'eu_stilleuur')().deposit).toBe(15000);
  });
  it('says no when it should', () => {
    expect(code(hold({ startsAt: new Date(at('16:30')).toISOString() }))).toBe('invalid');
    expect(code(hold({ startsAt: new Date(at('19:40')).toISOString() }))).toBe('invalid');
    expect(code(hold({ startsAt: 'soon' }))).toBe('invalid');
    expect(code(hold({ party: 5 }))).toBe('invalid');
    expect(code(hold({ party: 2.5 }))).toBe('invalid');
    expect(code(hold({ tableId: 'eu_korsi_t1' }))).toBe('not_found');
  });
  it('takes nobody on a closed day, but a late bar finishes the night before', () => {
    const late = { key: 'late' as const, enabled: true, opens: '21:00', closes: '03:00', lastSeating: '01:00', turnMinutes: 90, days: [0, 1, 2, 3, 4, 5, 6] };
    const shut = (id: string, from: string, startsAt: number, over: Partial<Venue> = {}) => () => planHold({
      venue: { ...venue(id), ...over, closed: [{ from, to: from, note: 'Private party' }] }, market: nl, birthDate: '1995-05-05', now,
      input: { venueId: id, tableId: `${id}_t1`, startsAt: new Date(startsAt).toISOString(), party: 2 },
    });
    const [tomorrow, midnight] = [addDays(DAY, 1), at('00:30', addDays(DAY, 1))];
    expect(code(shut('eu_rookrund', DAY, at('19:30')))).toBe('closed_that_day');
    expect(code(shut('eu_rookrund', tomorrow, at('19:30')))).toBe('ok');
    expect(code(shut('eu_avondrood', DAY, midnight, { services: [late] }))).toBe('closed_that_day');
    expect(code(shut('eu_avondrood', tomorrow, midnight, { services: [late] }))).toBe('ok');
    // Somebody who had booked before that keeps the table they had.
    const closed: Venue = { ...venue('eu_rookrund'), closed: [{ from: DAY, to: DAY, note: '' }] };
    expect(claimOf(booking(), closed, nl)).toMatchObject({ from: at('19:30'), to: at('21:30') });
  });
  it('looks three months ahead and no further', () => {
    const on = (days: number) => hold({ startsAt: new Date(at('19:30', addDays(DAY, days))).toISOString() });
    expect(code(on(BOOK_DAYS))).toBe('ok');
    expect(code(on(BOOK_DAYS + 2))).toBe('not_allowed_now');
  });
  it('checks age at bars that pour alcohol, and only there', () => {
    const bar = { tableId: 'eu_avondrood_t1' };
    expect(code(hold(bar, 'eu_avondrood', '2010-01-01'))).toBe('age_restricted');
    expect(code(hold(bar, 'eu_avondrood', null))).toBe('age_restricted');
    expect(code(hold(bar, 'eu_avondrood'))).toBe('ok');
    expect(code(hold({ tableId: 'eu_nuchter_t1' }, 'eu_nuchter', '2010-01-01'))).toBe('ok');
    // Nineteen: fine in Amsterdam, too young for the roof with a 21+ house rule.
    expect(code(hold(bar, 'eu_avondrood', '2007-12-01'))).toBe('ok');
    expect(code(hold({ tableId: 'eu_dakzicht_t1' }, 'eu_dakzicht', '2007-12-01'))).toBe('age_restricted');
  });
});

describe('changing plans', () => {
  const v = venue('eu_rookrund');
  it('gives the deposit back in time, and passes the table on when it is late', () => {
    expect(planCancel(v, booking(), at('19:30', '2027-01-08'))).toEqual({ status: 'cancelled', deposit: 'refunded' });
    expect(planCancel(v, booking(), at('19:31', '2027-01-08'))).toEqual({ status: 'passed_on', deposit: 'paid' });
    const strict = { deposit: { ...v.deposit, refundIfRebooked: false } };
    expect(planCancel(strict, booking(), now)).toEqual({ status: 'cancelled', deposit: 'kept' });
    expect(code(() => planCancel(v, booking(), at('20:00')))).toBe('not_allowed_now');
    expect(code(() => planCancel(v, booking({ status: 'seated' }), now))).toBe('not_allowed_now');
  });
  it('returns the deposit when somebody else takes the table that was given up', () => {
    const gone = booking({ status: 'passed_on' });
    const taken = { tableId: gone.tableId, from: at('20:00'), to: at('22:00'), state: 'booked' as const };
    expect(owedAfterRebooking([gone], [taken])).toHaveLength(1);
    expect(owedAfterRebooking([gone], [{ ...taken, state: 'held' }])).toHaveLength(0);
    expect(owedAfterRebooking([gone], [{ ...taken, tableId: 'other' }])).toHaveLength(0);
    expect(owedAfterRebooking([gone], [{ ...taken, from: at('21:30') }])).toHaveLength(0);
    // Two tables that went together: half of them is not enough.
    const two = { ...gone, tableId: 'together', parts: [gone.tableId, 'other'] };
    expect(owedAfterRebooking([two], [taken])).toHaveLength(0);
    expect(owedAfterRebooking([two], [taken, { ...taken, tableId: 'other' }])).toHaveLength(1);
  });
  const change = (r: Reservation, over: Partial<ChangeInput> = {}, v = venue('eu_rookrund')) =>
    () => planChange({ venue: v, market: nl, r, birthDate: '1995-05-05', now, input: { tableId: r.tableId, startsAt: r.startsAt, party: r.party, ...over } });
  const iso = (time: string, date = DAY) => new Date(at(time, date)).toISOString();
  const NEXT = addDays(DAY, 7);
  const nextWeek = (over: Partial<Reservation> = {}) => booking({ startsAt: iso('19:30', NEXT), endsAt: iso('21:30', NEXT), ...over });

  it('moves to another day while cancelling is free, and gives back what a smaller party does not need', () => {
    expect(change(nextWeek(), { startsAt: iso('20:30', addDays(NEXT, 1)) })()).toMatchObject({ service: 'dinner', deposit: 6000, back: 0, claim: { from: at('20:30', addDays(NEXT, 1)) } });
    expect(change(nextWeek(), { party: 3 })()).toMatchObject({ deposit: 4500, back: 1500 });
    expect(code(change(nextWeek(), { startsAt: iso('16:00', NEXT) }))).toBe('invalid');
    expect(code(change(nextWeek(), { startsAt: iso('18:00', addDays(DAY, -1)) }))).toBe('not_allowed_now');
  });
  it('asks nothing for a friend who joins, and sends a party of another size to a new booking', () => {
    const two = nextWeek({ party: 2, depositAmount: 3000 });
    const large = { tableId: 'eu_rookrund_t7' };
    expect(change(two, { ...large, party: 4 })()).toMatchObject({ deposit: 3000, back: 0 });
    expect(code(change(two, { ...large, party: 6 }))).toBe('deposit_too_low');
    // Nobody paid anything, because the venue asked for nothing at the time. It cannot ask now either.
    expect(change(nextWeek({ depositAmount: 0, depositStatus: 'none', terms: { ...venue('eu_rookrund').deposit, mode: 'none' } }), { startsAt: iso('20:00', NEXT) })()).toMatchObject({ deposit: 0, back: 0 });
  });
  it('changes only the hour once the deposit is at stake, and that never makes cancelling free again', () => {
    const v = { ...venue('eu_rookrund'), deposit: { ...venue('eu_rookrund').deposit, freeCancelHours: 8, refundIfRebooked: false } };
    const tonight = booking();
    expect(code(change(tonight, { startsAt: iso('19:30', NEXT) }, v))).toBe('too_late_for_another_day');
    const plan = change(tonight, { startsAt: iso('21:00'), party: 3 }, v)();
    expect(plan).toMatchObject({ deposit: 6000, back: 0 });
    // Nine hours ahead would have been early enough for a new booking.
    expect(planCancel(v, { ...tonight, startsAt: iso('21:00') }, now)).toMatchObject({ deposit: 'refunded' });
    expect(planCancel(v, { ...tonight, startsAt: iso('21:00'), terms: plan.terms }, now)).toEqual({ status: 'cancelled', deposit: 'kept' });
  });
  it('keeps room for everybody who has said that they come, and is over once somebody is there', () => {
    const friends = ['a', 'b'].map((id) => ({ id, name: id, coming: true, diets: [], seat: null }));
    expect(code(change(nextWeek({ guests: friends }), { party: 2 }))).toBe('invalid');
    expect(code(change(nextWeek({ guests: friends }), { party: 3 }))).toBe('ok');
    for (const over of [{ arrivedAt: iso('12:00') }, { status: 'seated' }, { status: 'cancelled' }, { source: 'phone' }, { startsAt: iso('11:30') }] as const) expect(code(change(booking(over), { party: 3 }))).toBe('not_allowed_now');
  });
  it('lets the venue write a booking down itself: any table, any size, but only when it is open', () => {
    const v = venue('eu_rookrund');
    const kept: Venue = { ...v, floors: v.floors.map((f) => ({ ...f, tables: f.tables.map((t) => ({ ...t, bookable: t.label !== '4' })) })) };
    const write = (over: Partial<ChangeInput> = {}, v = kept) => () => planByHand({ venue: v, market: nl, now, input: { tableId: 'eu_rookrund_t4', startsAt: iso('19:15'), party: 9, ...over } });
    expect(write()()).toMatchObject({ service: 'dinner', table: { label: '4' }, claim: { from: at('19:15'), to: at('21:15') } });
    expect(code(write({ startsAt: iso('16:00') }))).toBe('invalid');
    expect(code(write({ startsAt: 'soon' }))).toBe('invalid');
    expect(code(write({ tableId: 'eu_rookrund_t99' }))).toBe('not_found');
    expect(code(write({ startsAt: iso('19:15', addDays(DAY, -1)) }))).toBe('not_allowed_now');
    expect(code(write({}, { ...kept, closed: [{ from: DAY, to: DAY, note: '' }] }))).toBe('closed_that_day');
  });
  it('lets the venue give guests another table until they leave, and whoever chose the first one may say no for free', () => {
    const v = venue('eu_rookrund');
    expect([booking(), booking({ status: 'seated' }), booking({ source: 'phone' }), booking({ source: 'walk_in', status: 'seated' })].map(canMoveTo)).toEqual([true, true, true, true]);
    expect([booking({ status: 'held' }), booking({ status: 'cancelled' }), booking({ status: 'completed' }), booking({ source: 'block' })].map(canMoveTo)).toEqual([false, false, false, false]);
    expect([booking(), booking({ arrivedAt: iso('19:25') }), booking({ status: 'seated' }), booking({ source: 'phone' })].map(hearsOfMove)).toEqual([true, false, false, false]);
    const strict = { ...v, deposit: { ...v.deposit, freeCancelHours: 24, refundIfRebooked: false } };
    const last = at('19:29');
    expect(planCancel(strict, booking(), last)).toEqual({ status: 'cancelled', deposit: 'kept' });
    expect(planCancel(strict, booking({ terms: termsAfterMove(booking(), strict) }), last)).toEqual({ status: 'cancelled', deposit: 'refunded' });
  });
  it('holds the venue to what it asked at the time', () => {
    const { deposit } = venue('eu_rookrund');
    const strict = { deposit: { ...deposit, freeCancelHours: 24 * 30, graceMinutes: 5 } };
    expect(planCancel(strict, nextWeek(), now).deposit).not.toBe('refunded');
    expect(planCancel(strict, nextWeek({ terms: deposit }), now).deposit).toBe('refunded');
    expect(canMarkNoShow(strict, booking(), at('19:40'))).toBe(true);
    expect(canMarkNoShow(strict, booking({ terms: deposit }), at('19:40'))).toBe(false);
  });

  it('allows one "running late", then a no-show only after the extra time', () => {
    const r = booking();
    expect(canSayLate(v, r, at('19:20'))).toBe(true);
    expect(canSayLate(v, booking({ lateMinutes: 15 }), at('19:20'))).toBe(false);
    // On the way: from two hours before, as often as they like, and as long as the table is kept for them.
    expect(['17:29', '17:31', '19:45', '19:46'].map((time) => canSayWhen(v, r, at(time)))).toEqual([false, true, true, false]);
    expect(canSayWhen(v, booking({ lateMinutes: 15, eta: r.startsAt }), at('19:59'))).toBe(true);
    expect(canSayWhen(v, booking({ arrivedAt: r.startsAt }), at('19:20'))).toBe(false);
    expect(canMarkNoShow(v, r, at('19:45'))).toBe(false);
    expect(canMarkNoShow(v, r, at('19:46'))).toBe(true);
    expect(canMarkNoShow(v, booking({ lateMinutes: 15 }), at('19:46'))).toBe(false);
  });
  it('never lets a venue mark a guest who checked in at the door as missing', () => {
    expect(canArrive(v, booking(), at('19:05'))).toBe(true);
    expect(canArrive(v, booking(), at('18:30'))).toBe(false);
    expect(canMarkNoShow(v, booking({ arrivedAt: new Date(at('19:28')).toISOString() }), at('22:00'))).toBe(false);
  });
  it('only active bookings keep others off a table', () => {
    expect(claimOf(booking(), v, nl)).toMatchObject({ state: 'booked' });
    expect(claimOf(booking({ status: 'held' }), v, nl)).toMatchObject({ state: 'held' });
    expect(claimOf(booking({ source: 'block' }), v, nl)).toMatchObject({ state: 'blocked' });
    expect(claimOf(booking({ status: 'passed_on' }), v, nl)).toBeNull();
  });
  it('files a table taken after midnight under the night before', () => {
    expect(businessDate(at('00:30', '2027-01-10'), nl.timeZone)).toBe(DAY);
    expect(businessDate(at('08:00'), nl.timeZone)).toBe(DAY);
  });
});

describe('a kitchen that cannot cook for everybody at once', () => {
  const eight = { pace: 8 };
  const come = (...all: [string, number][]) => all.map(([time, guests]) => ({ at: at(time), guests }));

  it('takes so many guests in each half hour, and one big party when nobody else comes', () => {
    const arrivals = come(['19:00', 4], ['19:15', 2], ['19:30', 8]);
    expect([1, 2, 3].map((party) => canTake(eight, arrivals, at('19:00'), party))).toEqual([true, true, false]);
    expect(canTake(eight, arrivals, at('19:30'), 1)).toBe(false);
    expect(canTake(eight, arrivals, at('20:00'), 12)).toBe(true);
    expect(canTake(eight, come(['20:00', 1]), at('20:00'), 12)).toBe(false);
    expect([undefined, null].map((pace) => canTake({ ...(pace === undefined ? {} : { pace }) }, arrivals, at('19:30'), 20))).toEqual([true, true]);
    expect(code(() => checkPace(eight, arrivals, at('19:30'), 2))).toBe('kitchen_full');
  });

  const day = (over: Partial<Parameters<typeof openings>[0]> = {}) => {
    const { services, special, closed, floors } = venue('eu_rookrund');
    return openings({ services: services.filter((s) => s.key === 'dinner'), special, closed, tables: tablesOf(floors), claims: [], timeZone: nl.timeZone, date: DAY, party: 2, now, ...over });
  };
  it('has no table at a busy time, however many are free, and says why', () => {
    const with19 = day({ ...eight, arrivals: come(['19:00', 7]) });
    expect(with19.filter((o) => o.busy).map((o) => [o.at, o.free])).toEqual([[at('19:00'), 0]]);
    expect(with19.filter((o) => !o.busy)).toEqual(day().filter((o) => o.at !== at('19:00')));
    expect(day({ ...eight, party: 1, arrivals: come(['19:00', 7]) }).some((o) => o.busy)).toBe(false);
  });
  it('shows no times that are too soon, and refuses them too', () => {
    const first = (notice: number, when = now) => day({ notice, now: when })[0]?.at;
    expect([first(0), first(330), first(360), first(24 * 60)]).toEqual([at('17:30'), at('17:30'), at('18:00'), undefined]);
    const book = (notice: number, when: number) => code(() => planHold({ venue: { ...venue('eu_rookrund'), notice }, market: nl, birthDate: '1995-05-05', now: when, input: { venueId: 'eu_rookrund', tableId: 'eu_rookrund_t4', startsAt: new Date(at('19:30')).toISOString(), party: 4 } }));
    // The same few minutes for somebody who is still choosing as with a time that goes by.
    expect([book(120, at('17:30')), book(120, at('17:34')), book(120, at('17:36')), book(0, at('19:34'))]).toEqual(['ok', 'ok', 'too_soon', 'ok']);
  });
  it('lets guests who are expected already come at their own time or later, but not sooner', () => {
    const v = { ...venue('eu_rookrund'), notice: 180, deposit: { ...venue('eu_rookrund').deposit, freeCancelHours: 0 } };
    const move = (time: string, over: Partial<ChangeInput> = {}) => code(() => planChange({ venue: v, market: nl, r: booking(), birthDate: '1995-05-05', now: at('18:00'), input: { tableId: 'eu_rookrund_t4', startsAt: new Date(at(time)).toISOString(), party: 4, ...over } }));
    expect([move('19:30', { tableId: 'eu_rookrund_t5' }), move('20:00'), move('19:00')]).toEqual(['ok', 'ok', 'too_soon']);
  });
});

describe('the list', () => {
  const listed = venues.map(toListed);
  const viewer: Viewer = { ...ANYONE, tastes: ['steak'], drinks: ['negroni'], moods: ['quiet'], birthDate: '1995-05-05' };
  const query: DiscoverQuery = { marketId: 'nl', near: AMSTERDAM, kind: 'restaurant', date: DAY, time: '19:30', party: 2, sort: 'match' };
  const free = (q: DiscoverQuery, when: number) => (id: string) =>
    openings({ services: venue(id).services, special: venue(id).special, closed: venue(id).closed, tables: tablesOf(venue(id).floors), claims: [], timeZone: nl.timeZone, date: q.date, party: q.party, now: when });
  const run = (over: Partial<DiscoverQuery> = {}, who = viewer, within: number | null = 8000, when = now) => {
    const q = { ...query, ...over };
    return discover({ venues: listed, market: nl, viewer: who, query: q, now: when, within, openings: free(q, when) });
  };

  it('starts with what the guest likes', () => {
    expect(run().cards[0]!.name).toBe('Rook & Rund');
    expect(run({}, { ...viewer, tastes: ['kebab'] }).cards[0]!.name).toBe('Korsi');
    expect(run().cards.every((c) => c.town === 'Amsterdam')).toBe(true);
  });
  it('knows closed from too late', () => {
    const card = (over: Partial<Venue>, when = now) => {
      const v = { ...venue('eu_rookrund'), ...over };
      const { closed, late, openings: at } = discover({ venues: [toListed(v)], market: nl, viewer, query, now: when, within: null, openings: () => openings({ services: v.services, special: v.special, closed: v.closed, notice: v.notice, tables: tablesOf(v.floors), claims: [], timeZone: nl.timeZone, date: DAY, party: 2, now: when }) }).cards[0]!;
      return at.length ? 'open' : closed ? 'closed' : late ? 'late' : 'full';
    };
    expect([card({}), card({ closed: [{ from: DAY, to: DAY, note: '' }] }), card({ notice: 1440 }), card({}, at('21:45')), card({ services: [] })]).toEqual(['open', 'closed', 'late', 'late', 'closed']);
  });
  it('hides alcohol from the young, but not the alcohol-free bar', () => {
    const young = { ...viewer, birthDate: '2010-01-01' };
    expect(run({ kind: 'bar' }, young)).toMatchObject({ access: 'under_age', cards: [{ name: 'Nuchter' }] });
    expect(run({ kind: 'bar' }).cards.length).toBe(6);
    // Nineteen: every bar but the roof with its own rule of twenty-one.
    expect(run({ kind: 'bar' }, { ...viewer, birthDate: '2007-06-01' }).cards.length).toBe(5);
    expect(run({ kind: 'bar' }, { ...viewer, birthDate: null }).access).toBe('unknown_age');
    expect(venuePage(venue('eu_rookrund'), nl, young, now).menu.flatMap((s) => s.items).some((i) => (i.abv ?? 0) > 0.5)).toBe(false);
  });
  it('filters by price, diet, feature, offer and name', () => {
    expect(run({ maxPrice: 2500 }).cards.every((c) => c.averagePerGuest <= 2500)).toBe(true);
    expect(run({ diets: ['halal'] }).cards.map((c) => c.name).sort()).toEqual(['Kaneelhuis', 'Korsi', 'Rook & Rund']);
    expect(run({ features: ['terrace', 'view'] }).cards.map((c) => c.name).sort()).toEqual(['Osteria Zevenbrug', 'Zoutkade']);
    expect(run({ offersOnly: true }).cards.every((c) => c.offer)).toBe(true);
    expect(run({ name: 'korsi' }).cards).toHaveLength(1);
    expect(run({ name: 'groningen' }, viewer, null).cards.every((c) => c.town === 'Groningen')).toBe(true);
  });
  it('looks further away until it has found enough, so a village gets a list too', async () => {
    const asked: (number | null)[] = [];
    const around = (near: { lat: number; lng: number }, within?: number | null) => {
      const q = { ...query, near, ...(within === undefined ? {} : { within }) };
      asked.length = 0;
      return discoverAround({ market: nl, viewer, query: q, now }, (ring) => (asked.push(ring), { venues: listed, openings: free(q, now) }));
    };
    const city = await around(AMSTERDAM);
    expect([city.within, asked]).toEqual([RINGS[1], RINGS.slice(0, 2)]);
    const field = await around({ lat: 52.14, lng: 5.7 }); // the edge of a forest in Gelderland
    expect([field.within, asked]).toEqual([60_000, RINGS.slice(0, 4)]);
    expect(field.total).toBeGreaterThanOrEqual(ENOUGH);
    expect((await around(MAASTRICHT, null)).total).toBe(venues.filter((v) => v.kind === 'restaurant').length);
    expect(asked).toEqual([null]);
  });
  it('stays close to a town that somebody names', async () => {
    const { town, location } = venues.find((v) => v.town === 'Utrecht' && v.kind === 'restaurant')!;
    const q: DiscoverQuery = { ...query, near: location, enough: 1 };
    const found = await discoverAround({ market: nl, viewer, query: q, now }, () => ({ venues: listed, openings: free(q, now) }));
    expect(found.cards.every((c) => c.town === town)).toBe(true);
  });
  it('sends nobody across the country for a slightly better match', () => {
    const twin = (id: string, lat: number, tastes: Venue['tastes']) => ({ ...toListed(venue('eu_rookrund')), id, tastes, location: { lat, lng: AMSTERDAM.lng } });
    const both = [twin('near', AMSTERDAM.lat - 0.2, ['pasta', 'steak']), twin('far', AMSTERDAM.lat - 0.8, ['steak', 'seafood'])];
    const list = discover({ venues: both, market: nl, viewer: { ...viewer, tastes: ['steak', 'seafood'] }, query, now, within: null, openings: () => [] });
    expect(list.cards.map((c) => c.id)).toEqual(['near', 'far']);
  });
  it('goes by what the guest asks for now, and does not call it a surprise', () => {
    const asked = run({ tastes: ['pasta'] }, { ...viewer, tastes: ['steak'] }, null);
    expect(asked.cards.every((c) => c.tastes.includes('pasta') && c.reasons.every((r) => r.kind !== 'taste'))).toBe(true);
  });
  it('says how far it is for everybody who is coming', () => {
    const [mine, theirs] = run({ from: [AMSTERDAM, MAASTRICHT] }).cards[0]!.ways as [number, number];
    expect(mine).toBeLessThan(3000);
    expect(theirs / 1000).toBeGreaterThan(170);
  });
  it('finds a terrace in the sun at lunch, and none after dark', () => {
    const noon = run({ sunny: true, time: '12:30' }, viewer, null, at('09:00'));
    expect(noon.cards.length).toBeGreaterThan(5);
    expect(noon.cards.every((c) => c.sunny && c.features.includes('terrace'))).toBe(true);
    expect(run({ sunny: true, time: '19:30' }, viewer, null).total).toBe(0);
  });
  it('sends the best of a long list, and says how many there are', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ ...toListed(venue('eu_rookrund')), id: `v${i}`, averagePerGuest: 1000 + i }));
    const big = discover({ venues: many, market: nl, viewer, query: { ...query, sort: 'price_desc' }, now, within: null, openings: () => [] });
    expect([big.total, big.cards.length, big.cards[0]!.averagePerGuest]).toEqual([500, LIST_LIMIT, 1499]);
  });
  it('never offers a time that has gone', () => {
    for (const c of run({}, viewer, null, at('20:10')).cards) for (const o of c.openings) expect(o.at).toBeGreaterThanOrEqual(at('20:10'));
  });
  it('surprises only with places that have a table then, the better ones more often', () => {
    const cards = Array.from({ length: 12 }, (_, i) => ({ i, openings: i === 1 ? [] : [{ at: 100, service: 'dinner' as const, free: 1 }] }));
    const picks = Array.from({ length: 100 }, (_, n) => surprise(cards, 100, () => n / 100)!.i);
    expect(picks).not.toContain(1);
    expect(picks.filter((i) => i === 0).length).toBeGreaterThan(picks.filter((i) => i === 8).length * 3);
    expect(surprise(cards, 200)).toBeNull();
  });
});

describe('inviting friends', () => {
  const four = { seats: 4 };
  const say = (over: Partial<Answer> = {}): Answer => ({ name: 'Noor', coming: true, diets: [], seat: null, ...over });

  it('starts with whoever booked, and adds friends as they answer', () => {
    const r = booking({ guestName: 'Sam Rivers', diets: ['vegan'] });
    expect(tableOf(r)).toEqual([{ id: HOST, name: 'Sam', coming: true, diets: ['vegan'], seat: 0 }]);
    const one = { ...r, guests: answer(r, four, 'a', say({ diets: ['nut_free', 'vegan'], seat: 2 }), now) };
    const two = { ...one, guests: answer(one, four, 'b', say({ name: 'Daan', coming: false, seat: 1 }), now) };
    expect(two.guests.map((g) => [g.name, g.coming, g.seat])).toEqual([['Sam', true, 0], ['Noor', true, 2], ['Daan', false, null]]);
    // Whoever stays at home does not count for the kitchen.
    expect(dietsAt(two)).toEqual([{ diet: 'vegan', people: 2 }, { diet: 'nut_free', people: 1 }]);
    const again = answer(two, four, 'a', say({ seat: 3 }), now);
    expect(again.map((g) => g.seat)).toEqual([0, 3, null]);
  });
  it('gives a chair to one person, and no more places than were booked', () => {
    let r = booking({ party: 3 });
    r = { ...r, guests: answer(r, four, 'a', say({ seat: 1 }), now) };
    expect(code(() => answer(r, four, 'b', say({ seat: 1 }), now))).toBe('seat_taken');
    expect(code(() => answer(r, four, 'b', say({ seat: 0 }), now))).toBe('seat_taken');
    r = { ...r, guests: answer(r, four, 'b', say({ seat: 9 }), now) };
    expect(r.guests.at(-1)!.seat).toBeNull();
    expect(code(() => answer(r, four, 'c', say(), now))).toBe('table_full');
    expect(answer(r, four, 'c', say({ coming: false }), now)).toHaveLength(4);
  });
  it('closes with the evening', () => {
    expect(code(() => answer(booking(), four, 'a', say(), at('21:30')))).toBe('not_allowed_now');
    expect(code(() => answer(booking({ status: 'cancelled' }), four, 'a', say(), now))).toBe('not_allowed_now');
    expect(code(() => answer(booking(), four, 'a', say({ name: '  ' }), now))).toBe('invalid');
  });
});
