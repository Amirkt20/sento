import { describe, expect, it } from 'vitest';
import {
  addressOf, ageOn, alcoholAccess, ambienceOf, aroundChair, arrivals, asOneTable, averageRating, bestChair, bookingCode, calendarFile, canJoin, chairsAt, canMove, cancelOutcome, checkFloors, dialOf, hoursMakeSense, isOn,
  collide, depositFor, distanceMetres, drinkingAge, entryAge, fits, formatMoney, graceEnds, houseSides, inSun, isRegistration, mealFor, menuFor,
  largestFirst, middleOf, minutesTo, nearestOpenings, nextDay, offerOn, offersAhead, openings, overlaps, placeBook, placesOf, politeTime, postcodeOf, readWish, routeTo, score, seatsOf, serviceWindow, settleBill, sortRanked, splitBill,
  splitPlace, statementFile, stay, steadyRating, stillAt, suggestAverage, sunAt, sunSpell, tableState, tidyContact, tidyJoined, toInstant, toLocal, travel, websiteOf, windowAt, windowsOn,
  type Claim, type DepositPolicy, type Floor, type FloorFixture, type FloorTable, type Offer, type ServiceHours, type StatementLine,
} from '../src/index.ts';

const AMS = 'Europe/Amsterdam';
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const dinner: ServiceHours = {
  key: 'dinner', enabled: true, opens: '18:00', closes: '23:00', lastSeating: '21:30', turnMinutes: 120, days: EVERY_DAY,
};
const late: ServiceHours = {
  key: 'late', enabled: true, opens: '20:00', closes: '02:00', lastSeating: '00:30', turnMinutes: 120, days: [5, 6],
};
const table = (over: Partial<FloorTable> = {}): FloorTable => ({
  id: 't1', label: '1', shape: 'round', x: 300, y: 300, w: 90, h: 90, rot: 0, seats: 4, minParty: 2,
  bookable: true, features: [], ...over,
});
const floor = (over: Partial<Floor> = {}): Floor => ({
  id: 'f1', name: 'Main', width: 800, height: 1000, tables: [table()], fixtures: [], ...over,
});
const policy: DepositPolicy = {
  mode: 'per_guest', amount: 1000, byService: { lunch: 500 }, graceMinutes: 15, freeCancelHours: 24, refundIfRebooked: true,
};

describe('tables that go together', () => {
  const [one, two, far] = [table({ features: ['window', 'step_free'] }), table({ id: 't2', label: '10', x: 500, seats: 6, minParty: 4, features: ['step_free'] }), table({ id: 't3', label: '3', y: 800 })];
  const group = { id: 'j1', tables: ['t2', 't1'], seats: 9, minParty: 7 };
  const room = floor({ tables: [one, two, far], joined: [group] });
  const both = asOneTable(room, group)!;
  const range = { from: 1000, to: 2000 };
  const claim = (tableId: string, over: Partial<Claim> = {}): Claim => ({ tableId, from: 0, to: 1500, state: 'booked', ...over });

  it('are one table for whoever books them', () => {
    expect(both).toMatchObject({ id: 'j1', label: '1+10', x: 400, y: 300, seats: 9, minParty: 7, bookable: true, features: ['step_free'], parts: ['t2', 't1'] });
    expect(placesOf([room]).map((t) => t.label)).toEqual(['1', '10', '3', '1+10']);
    expect(seatsOf(both)).toHaveLength(9);
    expect(asOneTable({ tables: [one, { ...two, bookable: false }] }, group)!.bookable).toBe(false);
  });
  it('are free when each of them is', () => {
    expect(tableState(both, [], range, 8)).toBe('free');
    expect(tableState(both, [claim('t3')], range, 8)).toBe('free');
    expect(tableState(both, [claim('t1')], range, 8)).toBe('taken');
    expect(tableState(both, [claim('t2', { state: 'held' })], range, 8)).toBe('held');
    expect(tableState(both, [claim('t2', { state: 'held' }), claim('t1')], range, 8)).toBe('taken');
    expect(tableState(both, [claim('t1', { to: 900 })], range, 8)).toBe('free');
    expect(tableState(both, [], range, 6)).toBe('too_big');
    expect(tableState(both, [], range, 10)).toBe('too_small');
  });
  it('count as one more place for a group, and for nobody else', () => {
    const day = (party: number, claims: Claim[] = []) => openings({ services: [dinner], special: undefined, closed: undefined, tables: placesOf([room]), claims, timeZone: AMS, date: '2027-01-08', party, now: 0 });
    expect(day(2)[0]!.free).toBe(2);
    expect(day(8)[0]!.free).toBe(1);
    const [from, to] = [toInstant('2027-01-08', '18:00', AMS), toInstant('2027-01-08', '20:00', AMS)];
    expect(day(8, [claim('t2', { from, to })]).map((o) => o.free)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
  });
  it('ask for the deposit of each of them', () => {
    const [guest, perTable] = [{ party: 8, service: 'dinner' as const }, { ...policy, mode: 'per_table' as const }];
    expect(depositFor(policy, { ...guest, table: both })).toBe(8000);
    expect(depositFor(perTable, { ...guest, table: both })).toBe(2000);
    // The own deposit of a table counts as well, and never makes a group cheaper.
    const special = asOneTable({ tables: [{ ...one, depositOverride: 5000 }, two] }, group)!;
    expect(depositFor(perTable, { ...guest, table: special })).toBe(5000);
    expect(depositFor(policy, { ...guest, table: special })).toBe(8000);
  });
  it('fall apart when one of them leaves', () => {
    const without = { ...room, tables: [one, far] };
    expect(asOneTable(without, group)).toBeNull();
    expect(placesOf([without]).map((t) => t.label)).toEqual(['1', '3']);
    expect(tidyJoined(without)).not.toHaveProperty('joined');
    expect(tidyJoined(room)).toEqual(room);
    expect(checkFloors([room])).toEqual([]);
    expect(checkFloors([{ ...room, joined: [{ ...group, minParty: 10 }] }])).toEqual([{ kind: 'joined', label: '1+10' }]);
    expect(checkFloors([{ ...room, joined: [{ ...group, tables: ['t1', 't1'] }] }])).toEqual([{ kind: 'joined', label: '' }]);
  });
});

describe('what somebody sees from a chair', () => {
  const thing = (kind: FloorFixture['kind'], x: number, y: number, w = 100, h = 20, rot = 0): FloorFixture => ({ id: `${kind}${x}`, kind, x, y, w, h, rot });
  const room = floor({ fixtures: [thing('window', 300, 0), thing('bar', 780, 300, 300, 40, 90), thing('kitchen', 20, 300, 100, 40, 90), thing('door', 300, 1000)] });
  const chairs = chairsAt(room.tables);
  const up = chairs.findIndex((c) => Math.abs(c.facing % 360) < 1);
  const sides = (f: Floor, chair = chairs[up]!, turn = 0) => Object.fromEntries(aroundChair(f, chair, turn).map((x) => [x.kind, x.side]));

  it('is told from where they sit', () => {
    expect(chairs).toHaveLength(4);
    expect(chairs[up]!.y).toBeGreaterThan(300);
    expect(sides(room)).toEqual({ window: 'ahead', bar: 'right', kitchen: 'left', door: 'behind' });
  });

  it('changes when they look around, all the way round', () => {
    expect(sides(room, chairs[up], 90)).toEqual({ window: 'left', bar: 'ahead', kitchen: 'behind', door: 'right' });
    expect(sides(room, chairs[up], -450)).toEqual({ window: 'right', bar: 'behind', kitchen: 'ahead', door: 'left' });
    expect(sides(room, chairs[up], 720)).toEqual(sides(room));
  });

  it('takes the nearest of a kind, and the nearest end of something long', () => {
    expect(sides(floor({ fixtures: [thing('window', 300, 0), thing('window', 800, 360, 100, 20, 90)] }))).toEqual({ window: 'ahead' });
    expect(sides(floor({ fixtures: [thing('window', 300, 0), thing('window', 420, 360, 100, 20, 90)] }))).toEqual({ window: 'right' });
    // The middle of this quay is far to the right, and yet it runs along behind them.
    expect(sides(floor({ fixtures: [thing('water', 700, 950, 1200, 80)] }))).toEqual({ water: 'behind' });
  });

  it('starts at the chair with the best view', () => {
    const look = (f: Floor) => Math.round(chairs[bestChair(f, chairs)]!.facing) % 360;
    expect(look(floor())).toBe(180);
    expect(look(floor({ fixtures: [thing('water', 400, 10, 800, 60)] }))).toBe(0);
    expect(look(floor({ fixtures: [thing('stage', 760, 300, 200, 100, 90)] }))).toBe(90);
  });
});

describe('time', () => {
  it('converts wall-clock time in winter and in summer', () => {
    expect(new Date(toInstant('2026-12-29', '19:30', AMS)).toISOString()).toBe('2026-12-29T18:30:00.000Z');
    expect(new Date(toInstant('2027-07-01', '19:30', AMS)).toISOString()).toBe('2027-07-01T17:30:00.000Z');
    expect(new Date(toInstant('2026-12-29', '19:30', 'America/New_York')).toISOString()).toBe('2026-12-30T00:30:00.000Z');
  });

  it('round-trips every half hour across both clock changes', () => {
    for (const day of ['2027-03-27', '2027-03-28', '2027-10-30', '2027-10-31', '2027-11-07']) {
      for (const zone of [AMS, 'America/New_York', 'Asia/Tokyo', 'Asia/Tehran', 'Asia/Kathmandu']) {
        for (let m = 0; m < 1440; m += 30) {
          const at = Date.parse(`${day}T00:00:00Z`) + m * 60_000;
          const local = toLocal(at, zone);
          const back = toInstant(local.date, local.time, zone);
          // The repeated hour in autumn has two instants for one reading; both read the same.
          expect(toLocal(back, zone)).toEqual(local);
        }
      }
    }
  });

  it('moves a time the clocks skip to just after the change', () => {
    expect(toLocal(toInstant('2027-03-28', '02:30', AMS), AMS).time).toBe('03:30');
  });

  it('closes a late bar on the next day', () => {
    const w = serviceWindow(late, '2027-01-01', AMS)!; // a Friday
    expect(toLocal(w.closes, AMS)).toMatchObject({ date: '2027-01-02', time: '02:00' });
    expect(arrivals(w)).toHaveLength(10);
    expect(serviceWindow(late, '2027-01-03', AMS)).toBeNull();
  });

  it('knows that half past midnight belongs to last night', () => {
    const at = toInstant('2027-01-02', '00:30', AMS);
    expect(windowAt({ services: [dinner, late] }, at, AMS)?.date).toBe('2027-01-01');
  });
  it('lets a phone buzz by day, and otherwise the next morning', () => {
    const polite = (time: string, date = '2027-01-08') => (({ date: on, time: at }) => `${on} ${at}`)(toLocal(politeTime(toInstant(date, time, AMS), AMS), AMS));
    expect(polite('09:00')).toBe('2027-01-08 09:00');
    expect(polite('20:59')).toBe('2027-01-08 20:59');
    expect(polite('21:00')).toBe('2027-01-09 10:00');
    expect(polite('00:30')).toBe('2027-01-08 10:00');
    // The night in which the clocks change.
    expect(polite('23:00', '2027-03-27')).toBe('2027-03-28 10:00');
  });
});

describe('deposit', () => {
  it('charges per guest, with a different price at lunch', () => {
    expect(depositFor(policy, { party: 4, service: 'dinner' })).toBe(4000);
    expect(depositFor(policy, { party: 4, service: 'lunch' })).toBe(2000);
    expect(depositFor({ ...policy, mode: 'per_table' }, { party: 4, service: 'dinner' })).toBe(1000);
    expect(depositFor({ ...policy, mode: 'none' }, { party: 4, service: 'dinner' })).toBe(0);
    expect(depositFor(policy, { party: 2, service: 'dinner', table: { depositOverride: 9900 } })).toBe(9900);
  });

  it('comes off the bill, so showing up costs nothing extra', () => {
    expect(settleBill(9200, 2000)).toEqual({ credited: 2000, due: 7200, returned: 0 });
    const { due } = settleBill(9200, 2000);
    expect(due + 2000).toBe(9200);
  });

  it('returns the difference when the bill is smaller than the deposit', () => {
    expect(settleBill(1500, 2000)).toEqual({ credited: 1500, due: 0, returned: 500 });
    expect(() => settleBill(-1, 0)).toThrow();
  });

  it('refunds up to the deadline and keeps it after', () => {
    const at = toInstant('2027-01-10', '19:00', AMS);
    const deadline = toInstant('2027-01-09', '19:00', AMS);
    expect(cancelOutcome(policy, at, deadline)).toBe('refund');
    expect(cancelOutcome(policy, at, deadline + 1)).toBe('keep');
    expect(graceEnds(policy, at, 10) - at).toBe(25 * 60_000);
  });
});

describe('reservation moves', () => {
  it('never brings back a finished booking', () => {
    expect(canMove('held', 'confirmed')).toBe(true);
    expect(canMove('confirmed', 'seated')).toBe(true);
    expect(canMove('no_show', 'seated')).toBe(false);
    expect(canMove('completed', 'cancelled')).toBe(false);
  });
  it('knows who still sits at a table, also when it is part of a long one', () => {
    const evening: Parameters<typeof stillAt>[0] = [
      { id: 'gone', status: 'completed', tableId: 't1' }, { id: 'later', status: 'confirmed', tableId: 't4' },
      { id: 'one', status: 'seated', tableId: 't3' }, { id: 'group', status: 'seated', tableId: 'j1', parts: ['t2', 't1'] },
    ];
    expect([['t1'], ['t3', 't4'], ['t4'], ['j1']].map((tables) => stillAt(evening, tables)?.id)).toEqual(['group', 'one', undefined, undefined]);
    expect(stillAt(evening, ['t3'], 'one')).toBeUndefined();
  });
  it('makes codes that can be read aloud', () => {
    for (let i = 0; i < 200; i++) expect(bookingCode()).toMatch(/^[234679ACDEFGHJKMNPQRTUVWXYZ]{5}$/);
  });
});

describe('availability', () => {
  const w = serviceWindow(dinner, '2027-01-10', AMS)!;
  const at = (t: string) => toInstant('2027-01-10', t, AMS);
  const claim = (from: string, to: string, state: Claim['state'] = 'booked'): Claim => ({ tableId: 't1', from: at(from), to: at(to), state });

  it('lets one party leave and the next arrive at the same minute', () => {
    expect(overlaps({ from: 0, to: 10 }, { from: 10, to: 20 })).toBe(false);
    const claims = [claim('18:00', '20:00')];
    expect(tableState(table(), claims, stay(w, at('20:00')), 2)).toBe('free');
    expect(tableState(table(), claims, stay(w, at('19:30')), 2)).toBe('taken');
    expect(tableState(table(), [claim('19:00', '21:00', 'held')], stay(w, at('20:00')), 2)).toBe('held');
  });

  it('keeps two people off a table for six, and six off a table for four', () => {
    expect(fits({ seats: 6, minParty: 4 }, 2)).toBe(false);
    expect(tableState(table(), [], stay(w, at('19:00')), 6)).toBe('too_small');
    expect(tableState(table({ bookable: false }), [], stay(w, at('19:00')), 2)).toBe('closed');
  });

  it('gives the table for the whole service when the owner wants one seating', () => {
    const whole = serviceWindow({ ...dinner, turnMinutes: 0 }, '2027-01-10', AMS)!;
    expect(stay(whole, at('19:00'))).toEqual({ from: at('18:00'), to: at('23:00') });
  });

  it('stays shut on the days it has closed, the first and the last one too', () => {
    const closed = [{ from: '2027-01-10', to: '2027-01-12', note: '' }];
    const on = (date: string) => openings({ services: [dinner], special: undefined, closed, tables: floor().tables, claims: [], timeZone: AMS, date, party: 2, now: at('12:00') - 5 * 86_400_000 }).length;
    expect(['2027-01-09', '2027-01-10', '2027-01-11', '2027-01-12', '2027-01-13'].map(on)).toEqual([8, 0, 0, 0, 8]);
  });

  it('has one day with other hours, and the week stays as it is', () => {
    const special = [{ date: '2027-01-11', note: 'One sitting', services: [{ ...dinner, opens: '17:00', lastSeating: '17:30', closes: '22:00', days: [] }, { ...late, enabled: false }] }];
    const on = (date: string) => windowsOn({ services: [dinner, late], special }, date, AMS).map((w) => `${w.key} ${toLocal(w.opens, AMS).time} ${toLocal(w.lastSeating, AMS).time}`);
    expect(['2027-01-08', '2027-01-11', '2027-01-15'].map(on)).toEqual([['dinner 18:00 21:30', 'late 20:00 00:30'], ['dinner 17:00 17:30'], ['dinner 18:00 21:30', 'late 20:00 00:30']]);
    // The night before still ends when it always does.
    expect(windowAt({ services: [late], special: [{ date: '2027-01-02', note: '', services: [{ ...late, opens: '23:00' }] }] }, toInstant('2027-01-02', '00:30', AMS), AMS)?.date).toBe('2027-01-01');
  });
  it('knows times that do not follow each other', () => {
    const ok = (opens: string, lastSeating: string, closes: string) => hoursMakeSense({ opens, lastSeating, closes });
    expect([ok('17:30', '21:30', '23:30'), ok('21:00', '01:30', '02:00'), ok('18:00', '18:00', '22:00')]).toEqual([true, true, true]);
    expect([ok('17:30', '16:00', '23:30'), ok('17:30', '23:30', '23:00'), ok('12:00', '12:00', '12:00'), ok('12:00', '08:00', '11:00')]).toEqual([false, false, false, false]);
  });

  it('offers the free times nearest to the one asked for', () => {
    const all = openings({
      services: [dinner], special: undefined, closed: undefined, tables: floor().tables, claims: [claim('18:00', '20:00')], timeZone: AMS,
      date: '2027-01-10', party: 2, now: at('12:00'),
    });
    expect(all).toHaveLength(8);
    const near = nearestOpenings(all, at('19:00'), 3).map((o) => toLocal(o.at, AMS).time);
    expect(near).toEqual(['20:00', '20:30', '21:00']);
  });
});

describe('drinking age', () => {
  const nl = { drinkingAge: 18 };
  it('follows the market, and never drops below 18', () => {
    expect(drinkingAge(nl)).toBe(18);
    expect(drinkingAge({ drinkingAge: 21 })).toBe(21);
    expect(drinkingAge({ drinkingAge: 16 })).toBe(18);
    expect(drinkingAge({ drinkingAge: null })).toBeNull();
  });
  it('counts the birthday itself', () => {
    expect(ageOn('2008-12-29', '2026-12-29')).toBe(18);
    expect(ageOn('2008-12-30', '2026-12-29')).toBe(17);
    expect(alcoholAccess('2008-12-30', nl, '2026-12-29')).toBe('under_age');
    expect(alcoholAccess('2008-12-29', nl, '2026-12-29')).toBe('ok');
    expect(alcoholAccess(null, nl, '2026-12-29')).toBe('unknown_age');
    expect(alcoholAccess('1990-01-01', { drinkingAge: null }, '2026-12-29')).toBe('not_sold');
  });
  it('uses the stricter of the house rule and the law', () => {
    expect(entryAge({ kind: 'bar', minAge: 21, servesAlcohol: true }, nl)).toBe(21);
    expect(entryAge({ kind: 'bar', minAge: 0, servesAlcohol: true }, nl)).toBe(18);
    expect(entryAge({ kind: 'bar', minAge: 0, servesAlcohol: false }, nl)).toBe(0);
    expect(entryAge({ kind: 'restaurant', minAge: 0, servesAlcohol: true }, nl)).toBe(0);
  });
  it('takes alcohol off the menu for everyone who may not order it', () => {
    const menu = [
      { id: 'a', title: 'Wine', items: [{ id: '1', name: 'Red', price: 700, diets: [], abv: 13 }] },
      { id: 'b', title: 'Mains', items: [{ id: '2', name: 'Steak', price: 2900, diets: [] }] },
    ];
    expect(menuFor(menu, 'under_age').map((s) => s.title)).toEqual(['Mains']);
    expect(menuFor(menu, 'ok')).toHaveLength(2);
  });
});

describe('floor plan', () => {
  it('seats everyone the table says it seats', () => {
    for (const shape of ['round', 'rect', 'booth', 'stool'] as const) {
      for (let seats = 1; seats <= 10; seats++) expect(seatsOf({ shape, w: 200, h: 80, seats })).toHaveLength(seats);
    }
  });
  it('notices overlapping tables, also when one is turned', () => {
    expect(collide(table(), table({ x: 380 }))).toBe(true);
    expect(collide(table(), table({ x: 395 }))).toBe(false);
    const long = { x: 300, y: 300, w: 200, h: 60, rot: 0 };
    expect(collide(long, { ...long, y: 390 })).toBe(false);
    expect(collide(long, { ...long, y: 390, rot: 90 })).toBe(true);
  });
  it('refuses a plan that would confuse guests', () => {
    const bad = floor({ tables: [table(), table({ id: 't2', x: 340 }), table({ id: 't3', label: '3', x: 10 })] });
    expect(checkFloors([bad]).map((i) => i.kind).sort()).toEqual(['outside', 'overlap', 'same_label']);
    expect(checkFloors([floor()])).toEqual([]);
    expect(checkFloors([floor({ tables: [] })])).toEqual([{ kind: 'no_tables' }]);
  });
  it('works out which tables are loud from where they stand', () => {
    const room = floor({ fixtures: [{ id: 's', kind: 'stage', x: 400, y: 80, w: 240, h: 140, rot: 0 }] });
    const near = ambienceOf(room, table({ x: 400, y: 240 }));
    const far = ambienceOf(room, table({ x: 400, y: 940 }));
    expect(near.ambience).toBe('lively');
    expect(far.ambience).toBe('quiet');
    expect(near.sound).toBeGreaterThan(far.sound);
  });
});

describe('ranking', () => {
  const venue = (over: object = {}) => ({
    name: 'A', kind: 'restaurant' as const, tastes: ['steak' as const], drinks: [], moods: [], diets: [],
    ratingSum: 460, ratingCount: 100, averagePerGuest: 4000, ...over,
  });
  const guest = { tastes: ['steak' as const], drinks: [], moods: [], diets: [] };
  const open = { hasTable: true, offerToday: false };

  it('does not let one perfect review beat hundreds of good ones', () => {
    expect(steadyRating(5, 1)).toBeLessThan(steadyRating(4.8 * 2000, 2000));
    expect(averageRating({ ratingSum: 0, ratingCount: 0 })).toBeNull();
  });
  it('puts taste first, then distance, then stars', () => {
    const match = score(venue(), guest, 1500, open).score;
    const nearer = score(venue({ tastes: ['sushi'] }), guest, 100, open).score;
    expect(match).toBeGreaterThan(nearer);
    expect(score(venue(), guest, 300, open).score).toBeGreaterThan(match);
    expect(score(venue({ ratingSum: 490 }), guest, 1500, open).score).toBeGreaterThan(match);
  });
  it('sinks places that cannot feed the guest or have no table', () => {
    const base = score(venue(), guest, 500, open).score;
    expect(score(venue(), { ...guest, diets: ['halal'] }, 500, open).score).toBeLessThan(base / 2);
    expect(score(venue(), guest, 500, { hasTable: false, offerToday: false }).score).toBeLessThan(base);
  });
  it('sorts by every key the guest can pick', () => {
    const list = [
      score(venue({ name: 'cheap', averagePerGuest: 2000, ratingSum: 380 }), guest, 900, open),
      score(venue({ name: 'dear', averagePerGuest: 9000, ratingSum: 490 }), guest, 1200, open),
      score(venue({ name: 'near', averagePerGuest: 5000 }), guest, 100, open),
    ];
    const names = (k: Parameters<typeof sortRanked>[1]) => sortRanked(list, k).map((r) => r.venue.name);
    expect(names('price_asc')).toEqual(['cheap', 'near', 'dear']);
    expect(names('price_desc')).toEqual(['dear', 'near', 'cheap']);
    expect(names('rating_desc')).toEqual(['dear', 'near', 'cheap']);
    expect(names('rating_asc')).toEqual(['cheap', 'near', 'dear']);
    expect(names('near')).toEqual(['near', 'cheap', 'dear']);
  });
});

describe('reading a wish', () => {
  it('turns a sentence into filters', () => {
    expect(readWish('quiet steak dinner for 4 under €60 with a terrace at 8')).toMatchObject({
      kind: 'restaurant', party: 4, maxPrice: 60, time: '20:00', quiet: true, tastes: ['steak'], features: ['terrace'],
      service: 'dinner', rest: '',
    });
    expect(readWish('rooftop cocktails tomorrow 9:30 pm')).toMatchObject({
      kind: 'bar', day: 1, time: '21:30', moods: ['cocktail_lounge', 'rooftop'],
    });
    expect(readWish('cheap vegan breakfast at 9')).toMatchObject({ sort: 'price_asc', diets: ['vegan'], time: '09:00' });
  });
  it('knows what people here ask for', () => {
    expect(readWish('Indonesian by the water in the sun, lunch tomorrow')).toMatchObject({ tastes: ['rijsttafel'], features: ['waterside'], sunny: true, service: 'lunch', day: 1, rest: '' });
    expect(readWish('brown café with jenever')).toMatchObject({ kind: 'bar', moods: ['pub'], drinks: ['jenever'], rest: '' });
  });
  it('leaves a town over, and takes it apart from a name', () => {
    expect(readWish('sushi in Den Bosch for two').rest).toBe('den bosch');
    const towns = ['den bosch', 'bosch en duin', 'utrecht'];
    const find = (w: string) => (towns.includes(w) ? w : null);
    expect(splitPlace('den bosch', find)).toEqual({ place: 'den bosch', name: '' });
    expect(splitPlace('korsi utrecht', find)).toEqual({ place: 'utrecht', name: 'korsi' });
    expect(splitPlace('korsi', find)).toEqual({ place: null, name: 'korsi' });
  });
  it('leaves a venue name alone', () => {
    expect(readWish('Korsi').rest).toBe('korsi');
  });
});

describe('small rules', () => {
  it('turns counter-service places away', () => {
    expect(canJoin({ tableService: true, counterService: false })).toBe(true);
    expect(canJoin({ tableService: false, counterService: true })).toBe(false);
    expect(canJoin({ tableService: true, counterService: true })).toBe(false);
  });
  it('suggests an average from the menu', () => {
    const item = (price: number, abv?: number) => ({ id: String(price), name: 'x', price, diets: [], abv });
    const menu = [{ id: 'm', title: 'm', items: [item(1000), item(1200), item(2400), item(2800), item(700, 12)] }];
    expect(suggestAverage(menu)).toBe(3600);
    expect(suggestAverage([])).toBe(0);
  });
  it('formats money the way people write it', () => {
    expect(formatMoney(4500, 'EUR')).toBe('€45');
    expect(formatMoney(4550, 'EUR')).toBe('€45.50');
    expect(formatMoney(3000, 'JPY')).toBe('¥3,000');
  });
  it('knows a company number when it sees one', () => {
    expect(isRegistration('12 34 56 78', 'NL')).toBe(true);
    expect(isRegistration('1234567', 'NL')).toBe(false);
    expect(isRegistration('HRB 86891', 'DE')).toBe(true);
  });
  it('splits a bill to the cent', () => {
    expect(splitBill(10_000, 3)).toEqual([3334, 3333, 3333]);
    for (const total of [0, 1, 9_999, 12_345]) for (const n of [1, 2, 3, 7]) expect(splitBill(total, n).reduce((a, b) => a + b, 0)).toBe(total);
    expect(() => splitBill(100, 0)).toThrow();
  });
});

describe('offers and events', () => {
  // The eighth of January 2027 is a Friday.
  const offer = (id: string, over: Partial<Offer> = {}): Offer => ({ id, kind: 'offer', title: id, body: '', from: '2027-01-04', to: '2027-02-28', services: ['dinner'], ...over });
  const jazz = offer('jazz', { kind: 'event', days: [5, 6] });

  it('come back on their own days of the week', () => {
    expect(['2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'].map((d) => isOn(jazz, d))).toEqual([false, true, true, false]);
    expect(isOn(offer('daily', { days: [] }), '2027-01-05')).toBe(true);
    expect(nextDay(jazz, '2027-01-10')).toBe('2027-01-15');
    expect(nextDay(jazz, '2026-12-01')).toBe('2027-01-08'); // the first Friday after it starts
    expect(nextDay(jazz, '2027-02-28')).toBeNull(); // the last Saturday has gone
    expect(nextDay(offer('never', { from: '2027-01-04', to: '2027-01-06', days: [5] }), '2027-01-04')).toBeNull();
  });
  it('let the rarest go first, and only with their own meal', () => {
    const [daily, lunch, once] = [offer('daily'), offer('lunch', { services: ['lunch'], from: '2027-01-08', to: '2027-01-08' }), offer('once', { from: '2027-01-09', to: '2027-01-09' })];
    const all = [daily, lunch, jazz, once];
    expect(['2027-01-07', '2027-01-08', '2027-01-09'].map((d) => offerOn(all, d, 'dinner')?.id)).toEqual(['daily', 'jazz', 'once']);
    expect(offerOn(all, '2027-01-08', 'lunch')?.id).toBe('lunch');
    expect(offerOn(all, '2027-01-08')?.id).toBe('lunch');
    expect(offerOn(all, '2027-03-05', 'dinner')).toBeNull();
    expect(offerOn([offer('new'), offer('old')], '2027-01-08', 'dinner')?.id).toBe('new');
  });
  it('are listed by the day they come next, without what is over', () => {
    const list = [offer('march', { from: '2027-03-01', to: '2027-03-01' }), jazz, offer('daily'), offer('gone', { from: '2027-01-01', to: '2027-01-04' })];
    expect(offersAhead(list, '2027-01-05').map((o) => o.id)).toEqual(['daily', 'jazz', 'march']);
  });
  it('lead to the first meal that somebody can still book', () => {
    const place = { services: [{ ...dinner, days: [4, 5, 6] }] };
    const at = (day: string, time: string) => toInstant(day, time, AMS);
    expect(mealFor(jazz, place, AMS, at('2027-01-05', '12:00'))).toBe(at('2027-01-08', '18:00'));
    expect(mealFor(jazz, place, AMS, at('2027-01-08', '20:00'))).toBe(at('2027-01-08', '18:00')); // still open tonight
    expect(mealFor(jazz, place, AMS, at('2027-01-09', '22:00'))).toBe(at('2027-01-15', '18:00')); // the kitchen has closed
    expect(mealFor(jazz, { ...place, closed: [{ from: '2027-01-08', to: '2027-01-15', note: '' }] }, AMS, at('2027-01-05', '12:00'))).toBe(at('2027-01-16', '18:00'));
    expect(mealFor(offer('sunday', { days: [0] }), place, AMS, at('2027-01-05', '12:00'))).toBeNull(); // they are shut on Sundays
    expect(mealFor(offer('summer', { from: '2027-07-01', to: '2027-07-31' }), place, AMS, at('2027-01-05', '12:00'))).toBeNull(); // nobody can book that far ahead
  });
});

describe('how to reach a place', () => {
  it('reads a postcode in any of the ways people write it', () => {
    expect(['6211LD', '6211 ld', ' 6211  ld '].map((x) => postcodeOf(x, 'NL'))).toEqual(['6211 LD', '6211 LD', '6211 LD']);
    expect(['0211 LD', '6211', '6211 L', '6211 LDX', ''].map((x) => postcodeOf(x, 'NL'))).toEqual([null, null, null, null, null]);
  });
  it('dials a number from anywhere, however it is written', () => {
    for (const x of ['043 321 1234', '043-3211234', '+31 43 321 1234', '+31 (0)43 321 12 34', '0031433211234', '(043) 321.12.34']) expect(dialOf(x, 'NL')).toBe('+31433211234');
    expect(dialOf('+32 2 555 12 12', 'NL')).toBe('+3225551212'); // across the border
    expect(['321 1234', '043 321 123', '+31 43 321 123', '000 000 0000', 'ring the bell', ''].map((x) => dialOf(x, 'NL'))).toEqual([null, null, null, null, null, null]);
  });
  it('takes a website with or without its beginning, and nothing that only looks like one', () => {
    expect([websiteOf('dekade.nl'), websiteOf('http://www.dekade.nl/menu')]).toEqual(['https://dekade.nl/', 'http://www.dekade.nl/menu']);
    expect(['dekade', 'de kade.nl', 'javascript:alert(1)', 'https://me:secret@dekade.nl', 'ftp://dekade.nl', ''].map(websiteOf)).toEqual([null, null, null, null, null, null]);
  });
  it('says which field cannot be right', () => {
    const c = { street: ' Vrijthof  47 ', postcode: '6211ld', phone: ' 043  321 1234', website: 'dekade.nl' };
    expect(tidyContact(c, 'NL')).toEqual({ street: 'Vrijthof 47', postcode: '6211 LD', phone: '043 321 1234', website: 'https://dekade.nl/' });
    const wrong = (over: object) => {
      try {
        return tidyContact({ ...c, ...over }, 'NL');
      } catch (e) {
        return (e as { data: { field: string } }).data.field;
      }
    };
    expect([wrong({ street: '' }), wrong({ postcode: '12' }), wrong({ phone: '1' }), wrong({ website: 'x y' })]).toEqual(['street', 'postcode', 'phone', 'website']);
  });
  it('leads to the door, or to the point on the map when there is no address', () => {
    const v = { area: 'Binnenstad', town: 'Maastricht', location: { lat: 50.8489, lng: 5.6888 } };
    const contact = { street: 'Vrijthof 47', postcode: '6211 LD', phone: '043 321 1234', website: '' };
    expect([addressOf(v), addressOf({ ...v, contact })]).toEqual(['Binnenstad, Maastricht', 'Vrijthof 47, 6211 LD Maastricht']);
    expect(routeTo(v)).toMatch(/destination=50\.8489,5\.6888$/);
    expect(routeTo({ ...v, contact })).toMatch(/destination=Vrijthof%2047%2C%206211%20LD%20Maastricht$/);
  });
});

describe('getting there', () => {
  const amsterdam = { lat: 52.3731, lng: 4.8926 };
  const maastricht = { lat: 50.8497, lng: 5.688 };
  const groningen = { lat: 53.2194, lng: 6.5665 };
  it('walks, cycles, and after half an hour of that counts kilometres', () => {
    expect(travel(500)).toEqual({ by: 'foot', minutes: 8 });
    expect(travel(3000)).toEqual({ by: 'bike', minutes: 15 });
    expect(travel(20_000)).toEqual({ by: 'road', km: 26 });
    expect([500, 3000, 20_000, 100_000].map(minutesTo)).toEqual([8, 15, 33, 116]);
  });
  it('meets in the middle: nobody could have a shorter longest way', () => {
    const longest = (at: { lat: number; lng: number }, all: { lat: number; lng: number }[]) => Math.max(...all.map((p) => distanceMetres(at, p)));
    const two = middleOf([amsterdam, maastricht]);
    expect(Math.abs(distanceMetres(two, amsterdam) - distanceMetres(two, maastricht))).toBeLessThan(1500);
    const all = [amsterdam, maastricht, groningen];
    const three = middleOf(all);
    for (const [a, b] of [[0.05, 0], [-0.05, 0], [0, 0.08], [0, -0.08]] as const) {
      expect(longest({ lat: three.lat + a, lng: three.lng + b }, all)).toBeGreaterThan(longest(three, all));
    }
    expect(middleOf([amsterdam])).toEqual(amsterdam);
    expect(() => middleOf([])).toThrow();
  });
  it('finds towns, their other names and postcodes', () => {
    const book = placeBook({
      provinces: { ZH: 'South Holland', LI: 'Limburg' }, also: { 'The Hague': 'Den Haag' },
      towns: [['The Hague', 'ZH', 52.0786, 4.3125, 90], ['Maastricht', 'LI', 50.8497, 5.688, 40], ['Sint Geertruid', 'LI', 50.79, 5.76, 1]],
      postcodes: [[2511, 0, 52.079, 4.319], [6211, 1, 50.849, 5.689], [6221, 1, 50.85, 5.703], [6265, 2, 50.79, 5.76]],
    });
    expect(book.find('den haag')?.name).toBe('The Hague');
    expect(book.find('6221 BK')).toMatchObject({ name: '6221', town: 'Maastricht', at: { lng: 5.703 } });
    expect(book.find('9999')).toBeNull();
    expect(book.suggest('62').map((p) => p.name)).toEqual(['6211', '6221', '6265']);
    expect(book.suggest('geer').map((p) => p.name)).toEqual(['Sint Geertruid']);
    expect(book.townAt({ lat: 50.852, lng: 5.7 })).toMatchObject({ name: 'Maastricht', size: 40 });
    // The same street in three towns, and one that is nowhere else.
    const [village, city, capital] = [{ lat: 50.79, lng: 5.76 }, { lat: 50.85, lng: 5.69 }, { lat: 52.08, lng: 4.31 }];
    const found = [{ street: 'Markt', at: village }, { street: 'Markt', at: city }, { street: 'Marktweg', at: village }, { street: 'Markt', at: capital }];
    expect(largestFirst(found, book).map((f) => [f.street, f.at])).toEqual([['Markt', capital], ['Markt', city], ['Marktweg', village], ['Markt', village]]);
  });
});

describe('the sun', () => {
  const amsterdam = { lat: 52.3731, lng: 4.8926 };
  const at = (date: string, time: string) => toInstant(date, time, AMS);
  // North up, the house along the top: a terrace that faces south.
  const terrace: Floor = { ...floor(), outdoor: true, north: 0, width: 760, height: 560, fixtures: [{ id: 'd', kind: 'door', x: 380, y: 0, w: 140, h: 14, rot: 0 }] };
  const near = { x: 380, y: 100 };
  const far = { x: 380, y: 500 };

  it('stands where the almanac says', () => {
    // Highest on the longest day: 90 - latitude + 23.44 degrees, due south at 13:42 summer time.
    const june = sunAt(at('2027-06-21', '13:42'), amsterdam);
    expect(june.altitude).toBeCloseTo(61.07, 1);
    expect(june.azimuth).toBeCloseTo(180, 0);
    const december = sunAt(at('2026-12-21', '12:39'), amsterdam);
    expect(december.altitude).toBeCloseTo(14.2, 1);
    // Sunset is when the centre is 0.83 degrees down: 16:29 on that day, 22:06 in June.
    expect(sunAt(at('2026-12-21', '16:29'), amsterdam).altitude).toBeCloseTo(-0.83, 0);
    expect(sunAt(at('2027-06-21', '22:06'), amsterdam).altitude).toBeCloseTo(-0.83, 0);
    expect(sunAt(at('2027-06-21', '19:30'), amsterdam).azimuth).toBeGreaterThan(270);
  });
  it('shines on a terrace that faces it, and not through the house', () => {
    const noon = sunAt(at('2027-04-10', '13:40'), amsterdam);
    expect(houseSides(terrace)).toEqual(['top']);
    expect(inSun(terrace, near, noon)).toBe(true);
    // Turned round, the house stands between the tables and the sun.
    expect(inSun({ ...terrace, north: 180 }, near, noon)).toBe(false);
    expect(inSun({ ...terrace, north: 180 }, far, noon)).toBe(false);
    // In June the shadow of the house is short enough for the tables by the street.
    expect(inSun({ ...terrace, north: 180 }, far, { azimuth: 180, altitude: 61 })).toBe(true);
    expect(inSun({ ...terrace, north: undefined }, near, noon)).toBe(false);
  });
  it('comes in through a window as far as it can reach', () => {
    const room = { ...floor(), north: 180, fixtures: [{ id: 'w', kind: 'window' as const, x: 300, y: 0, w: 200, h: 14, rot: 0 }] };
    const low = { azimuth: 180, altitude: 20 };
    expect(inSun(room, { x: 300, y: 150 }, low)).toBe(true);
    expect(inSun(room, { x: 300, y: 700 }, low)).toBe(false);
    expect(inSun(room, { x: 600, y: 150 }, low)).toBe(false);
  });
  it('tells until when', () => {
    const evening = { from: at('2027-06-21', '19:00'), to: at('2027-06-21', '21:00') };
    const west: Floor = { ...terrace, north: 90 };
    expect(sunSpell(west, far, amsterdam, evening)).toEqual(evening);
    const spell = sunSpell(west, far, amsterdam, { from: evening.from, to: at('2027-06-21', '23:00') })!;
    expect(toLocal(spell.to, AMS).time >= '20:40' && toLocal(spell.to, AMS).time <= '21:20').toBe(true);
    expect(sunSpell(west, far, amsterdam, { from: at('2027-01-08', '19:00'), to: at('2027-01-08', '21:00') })).toBeNull();
  });
});

describe('a file for the bookkeeper', () => {
  const line: StatementLine = { startsAt: '2027-01-08T18:00:00Z', code: 'K7PQM', table: '4', party: 4, why: 'bill', bill: 12_350, deposit: 6000, fee: 0, paidOutAt: '2027-01-08T23:30:00Z' };
  const words = { head: ['Day', 'Time', 'Booking'], why: { bill: 'Came off the bill', missed: 'Did not come', late: 'Cancelled too late' } };
  const file = (...lines: Partial<StatementLine>[]) => statementFile({ month: '2027-01', currency: 'EUR', lines: lines.map((l) => ({ ...line, ...l })) }, { timeZone: AMS }, words);

  it('has a line for every deposit, with the days and amounts of the place itself', () => {
    expect(file({}, { why: 'missed', bill: null, fee: 150, paidOutAt: null }).split('\r\n')).toEqual([
      '\ufeffDay;Time;Booking',
      '2027-01-08;19:00;K7PQM;4;4;Came off the bill;123,50;60,00;63,50;0,00;60,00;2027-01-09',
      '2027-01-08;19:00;K7PQM;4;4;Did not come;;60,00;;1,50;58,50;',
      '',
    ]);
  });
  it('is only text, whatever somebody called their table', () => {
    expect(file({ table: '=1+1' })).toContain(";'=1+1;");
    expect(file({ table: 'Bar; "left"' })).toContain(';"Bar; ""left""";');
  });
});

describe('a booking in somebody’s calendar', () => {
  const entry = {
    id: 'eu_r1', title: 'Café ’t Hoekje; table 4', place: 'Café ’t Hoekje, Jordaan, Amsterdam', at: { lat: 52.3702, lng: 4.8952 },
    startsAt: '2027-01-08T18:00:00.000Z', endsAt: '2027-01-08T20:00:00.000Z', text: 'Table 4 for 2.\nYour code is ABC234.', link: 'https://sento.example/booking/eu_r1', remindMinutes: 120,
  };
  const file = calendarFile(entry, Date.parse('2026-12-29T10:00:00Z'));
  it('says when and where, in a way every calendar reads', () => {
    expect(file.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(file.endsWith('END:VEVENT\r\nEND:VCALENDAR\r\n')).toBe(true);
    const lines = file.replaceAll('\r\n ', '').split('\r\n');
    expect(lines).toEqual(expect.arrayContaining([
      'DTSTART:20270108T180000Z', 'DTEND:20270108T200000Z', 'DTSTAMP:20261229T100000Z', 'UID:eu_r1@sento', 'TRIGGER:-PT120M',
      'SUMMARY:Café ’t Hoekje\\; table 4', 'LOCATION:Café ’t Hoekje\\, Jordaan\\, Amsterdam', 'DESCRIPTION:Table 4 for 2.\\nYour code is ABC234.',
    ]));
  });
  it('keeps every line short, and whole letters whole', () => {
    const long = calendarFile({ ...entry, text: 'é’'.repeat(200) }, 0);
    for (const line of long.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(long.replaceAll('\r\n ', '')).toContain('é’'.repeat(200));
  });
});
