import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DiscoverQuery, DiscoverResult, TownCount, Venue } from '@sento/core';
import { sampleVenues } from '@sento/seed';
import { DAM, FRIDAY, makeWorld, type Person, type World } from './world.ts';

const samples = sampleVenues(() => FRIDAY);
let w: World;
let guest: Person;
beforeAll(async () => {
  w = await makeWorld({ venues: samples.map((v) => v.id) });
  guest = await w.join();
});
afterAll(() => w.close());

const find = async (over: Partial<DiscoverQuery> = {}, who = guest) =>
  (await who.call<DiscoverResult>('POST', '/discover', { marketId: 'nl', near: DAM, kind: 'restaurant', date: FRIDAY, time: '19:30', party: 2, sort: 'match', ...over })).body;
const at = (town: string) => samples.find((v) => v.town === town)!.location;

describe('looking for a place', () => {
  it('stays in town where there is enough, and says how far it looked', async () => {
    const here = await find();
    expect(here.within).toBe(8000);
    expect(new Set(here.cards.map((c) => c.town))).toEqual(new Set(['Amsterdam']));
  });

  it('goes further from a small town, nearest first when asked', async () => {
    const far = await find({ near: at('Middelburg'), sort: 'near' });
    expect(far.total).toBeGreaterThanOrEqual(12);
    expect(far.cards[0]!.town).toBe('Middelburg');
    expect(far.cards.map((c) => c.ways[0]!)).toEqual([...far.cards.map((c) => c.ways[0]!)].sort((a, b) => a - b));
  });

  it('finds the same places through the cells near by as through the whole country', async () => {
    const ids = (r: DiscoverResult) => r.cards.map((c) => c.id).sort();
    const near = await find({ within: 9000 });
    const wide = await find({ within: 11_000 });
    expect(near.cards.length).toBeGreaterThan(5);
    expect(ids(wide)).toEqual(expect.arrayContaining(ids(near)));
    expect((await find({ within: null })).total).toBe(samples.filter((v) => v.kind === 'restaurant').length);
  });

  it('asks the database only for places that can fit', async () => {
    const wishes: Partial<DiscoverQuery>[] = [
      { tastes: ['sushi'] }, { diets: ['halal', 'nut_free'] }, { features: ['waterside', 'terrace'] }, { maxPrice: 3000 }, { offersOnly: true }, { tastes: ['dutch', 'seafood'], maxPrice: 6000 },
    ];
    const dines = (v: Venue) => v.services.some((s) => s.key === 'dinner' && s.enabled && s.days.includes(5));
    for (const { tastes, diets = [], features = [], maxPrice = Infinity, offersOnly = false } of wishes) {
      const { cards } = await find({ within: null, ...(tastes ? { tastes } : {}), diets, features, ...(maxPrice < Infinity ? { maxPrice } : {}), offersOnly });
      const should = samples.filter((v) => v.kind === 'restaurant' && (!tastes || tastes.some((t) => v.tastes.includes(t))) && diets.every((d) => v.diets.includes(d))
        && features.every((f) => v.features.includes(f)) && v.averagePerGuest <= maxPrice && (!offersOnly || v.offers.some((o) => o.from <= FRIDAY && FRIDAY <= o.to && (o.days ?? [5]).includes(5) && o.services.includes(dines(v) ? 'dinner' : 'lunch'))));
      expect(cards.map((c) => c.id).sort()).toEqual(should.map((v) => v.id).sort());
      expect(cards.length).toBeGreaterThan(0);
    }
  });

  it('finds a name anywhere, and takes nothing in it for a pattern', async () => {
    expect((await find({ within: null, name: 'zeeuws zilt' })).cards.map((c) => c.town)).toEqual(['Middelburg']);
    expect((await find({ within: null, name: 'maastricht' })).cards.every((c) => c.town === 'Maastricht')).toBe(true);
    expect((await find({ within: null, name: '%' })).cards).toEqual([]);
  });

  it('keeps to the town somebody names', async () => {
    const there = await find({ near: at('Groningen'), from: [at('Groningen')], enough: 1 });
    expect(there.cards.every((c) => c.town === 'Groningen')).toBe(true);
  });

  it('says how far it is for each friend', async () => {
    const [first] = (await find({ from: [DAM, at('Maastricht')] })).cards;
    expect(first!.ways).toHaveLength(2);
    expect(first!.ways[1]! / 1000).toBeGreaterThan(150);
  });

  it('knows which terraces have sun', async () => {
    const lunch = await find({ sunny: true, time: '12:30', within: null, date: '2027-06-21' });
    expect(lunch.cards.length).toBeGreaterThan(10);
    expect(lunch.cards.every((c) => c.sunny)).toBe(true);
    expect((await find({ sunny: true, time: '21:00', within: null })).total).toBe(0);
  });
});

describe('the map of the whole country', () => {
  it('counts the places in every town', async () => {
    const towns = (await guest.call<TownCount[]>('GET', '/markets/nl/overview?kind=restaurant')).body;
    expect(towns.reduce((n, t) => n + t.places, 0)).toBe(samples.filter((v) => v.kind === 'restaurant').length);
    expect(towns[0]!.town).toBe('Amsterdam');
    expect(new Set(towns.map((t) => t.town)).size).toBe(towns.length);
  });

  it('shows somebody of sixteen only the bars they may enter', async () => {
    const young = await w.join('Jong', '2010-05-05');
    const count = async (who: Person) => (await who.call<TownCount[]>('GET', '/markets/nl/overview?kind=bar')).body.reduce((n, t) => n + t.places, 0);
    const dry = samples.filter((v) => v.kind === 'bar' && !v.servesAlcohol).length;
    expect(await count(young)).toBe(dry);
    expect(await count(guest)).toBeGreaterThan(dry);
    expect((await find({ kind: 'bar', within: null }, young)).cards.every((c) => !samples.find((v) => v.id === c.id)!.servesAlcohol)).toBe(true);
  });
});
