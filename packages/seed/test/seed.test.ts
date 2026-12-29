import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkFloors, distanceMetres, entryAge, overlaps, placeBook, seatsOnPlan, tablesOf, type PlacesFile } from '@sento/core';
import { MARKETS, marketById, makeFloors, sampleInsights, sampleReservations, sampleVenues, TEMPLATES } from '../src/index.ts';

const TODAY = '2026-12-29';
const venues = sampleVenues(() => TODAY);

describe('floor templates', () => {
  it.each(TEMPLATES.map((t) => t.name))('%s can be published as it is', (name) => {
    for (const mirror of [false, true]) expect(checkFloors(makeFloors(name, 'x', mirror))).toEqual([]);
  });
  it.each(TEMPLATES.map((t) => t.name))('%s leaves room for every chair', (name) => {
    for (const floor of makeFloors(name, 'x')) {
      const seats = floor.tables.flatMap((t) => seatsOnPlan(t).map((s) => ({ ...s, label: t.label })));
      for (const s of seats) {
        expect(s.x, `${floor.name} ${s.label}`).toBeGreaterThan(14);
        expect(s.x, `${floor.name} ${s.label}`).toBeLessThan(floor.width - 14);
        expect(s.y, `${floor.name} ${s.label}`).toBeGreaterThan(14);
        expect(s.y, `${floor.name} ${s.label}`).toBeLessThan(floor.height - 14);
        for (const o of seats) {
          if (o.label !== s.label) expect(Math.hypot(o.x - s.x, o.y - s.y), `${floor.name} ${s.label}/${o.label}`).toBeGreaterThan(34);
        }
      }
    }
  });
});

describe('sample venues', () => {
  it('have unique ids that start with their region', () => {
    expect(new Set(venues.map((v) => v.id)).size).toBe(venues.length);
    for (const v of venues) expect(v.id.startsWith(`${marketById(v.marketId).region}_`)).toBe(true);
  });
  it('have a menu, a table and a sensible price each', () => {
    for (const v of venues) {
      expect(v.menu.flatMap((s) => s.items).length, v.name).toBeGreaterThan(2);
      expect(tablesOf(v.floors).length, v.name).toBeGreaterThan(8);
      expect(v.averagePerGuest).toBeGreaterThan(1000);
      for (const o of v.offers) expect(o.to >= o.from).toBe(true);
    }
  });
  it('are spread over every province, no two on one doorstep', () => {
    const book = placeBook(JSON.parse(readFileSync(new URL('../../../apps/web/public/map/places.json', import.meta.url), 'utf8')) as PlacesFile);
    for (const v of venues) {
      const town = book.find(v.town);
      expect(town, v.town).not.toBeNull();
      expect(book.townAt(v.location).name, `${v.name} is not in ${v.town}`).toBe(v.town);
      for (const o of venues) if (o !== v) expect(distanceMetres(o.location, v.location), `${v.name} and ${o.name}`).toBeGreaterThan(40);
    }
    expect(new Set(venues.map((v) => book.find(v.town)!.province)).size).toBe(12);
  });
  it('keep alcohol off dry menus and minors out of bars that serve it', () => {
    for (const v of venues) {
      const strong = v.menu.flatMap((s) => s.items).some((i) => (i.abv ?? 0) > 0.5);
      if (!v.servesAlcohol) expect(strong, v.name).toBe(false);
      if (v.kind === 'bar' && v.servesAlcohol) expect(entryAge(v, marketById(v.marketId))).toBeGreaterThanOrEqual(18);
    }
  });
});

describe('sample bookings', () => {
  it('never put two parties on one table', () => {
    for (const v of venues) {
      const all = sampleReservations(v, marketById(v.marketId), TODAY).map((r) => ({ t: r.tableId, from: Date.parse(r.startsAt), to: Date.parse(r.endsAt) }));
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(a.t === b.t && overlaps(a, b), v.name).toBe(false)));
    }
  });
  it('are the same every time and leave tables free', () => {
    const v = venues[0]!;
    const once = sampleReservations(v, MARKETS[0]!, TODAY);
    expect(sampleReservations(v, MARKETS[0]!, TODAY)).toEqual(once);
    expect(new Set(once.map((r) => r.tableId)).size).toBeLessThan(tablesOf(v.floors).length + 1);
    expect(sampleInsights(v, MARKETS[0]!, TODAY).covers).toHaveLength(28);
  });
});
