import type { LatLng } from './types.ts';

const EARTH_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export function distanceMetres(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}

/** Streets are about 30% longer than a straight line. */
const DETOUR = 1.3;
/** How far along the road a straight line of this length is, and the other way round. */
export const alongRoads = (metres: number): number => metres * DETOUR;
export const asCrowFlies = (road: number): number => road / DETOUR;
const minutes = (metres: number, perMinute: number) => Math.max(1, Math.round(alongRoads(metres) / perMinute));

export const walkMinutes = (metres: number): number => minutes(metres, 80);
/** 16 km an hour: a normal bike, a normal day, a few red lights. */
export const bikeMinutes = (metres: number): number => minutes(metres, 267);

export type Travel = { by: 'foot' | 'bike'; minutes: number } | { by: 'road'; km: number };

/** How somebody here would say how far it is: on foot, by bike, and past half an hour of cycling simply in kilometres. */
export function travel(metres: number): Travel {
  if (walkMinutes(metres) <= 12) return { by: 'foot', minutes: walkMinutes(metres) };
  if (bikeMinutes(metres) <= 30) return { by: 'bike', minutes: bikeMinutes(metres) };
  return { by: 'road', km: Math.round(alongRoads(metres) / 1000) };
}

/** About how long it takes from there. Whoever comes from further away takes the car or a train, and has to park or walk the last bit. */
export function minutesTo(metres: number): number {
  const way = travel(metres);
  return way.by === 'road' ? Math.round(12 + way.km * 0.8) : way.minutes;
}

/**
 * The fairest place to meet: the centre of the smallest circle around everybody.
 * Whoever has the longest way has it as short as it can be. The earth is flat
 * enough for this at the size of a country.
 */
export function middleOf(points: readonly LatLng[]): LatLng {
  if (points.length === 0) throw new RangeError('Nobody to meet');
  const shrink = Math.cos(rad(points[0]!.lat));
  const flat = points.map((p) => ({ x: p.lng * shrink, y: p.lat }));
  type P = { x: number; y: number };
  const reach = (c: P) => Math.max(...flat.map((p) => Math.hypot(p.x - c.x, p.y - c.y)));
  // The circle is held by two points across it or by three on it. With a handful of people, try them all.
  let best = flat[0]!;
  let size = reach(best);
  const consider = (c: P) => {
    const r = reach(c);
    if (r < size - 1e-12) [best, size] = [c, r];
  };
  flat.forEach((a, i) => flat.slice(i + 1).forEach((b, j) => {
    consider({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    for (const c of flat.slice(i + j + 2)) {
      const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
      if (Math.abs(d) < 1e-12) continue;
      const [aa, bb, cc] = [a, b, c].map((p) => p.x * p.x + p.y * p.y) as [number, number, number];
      consider({ x: (aa * (b.y - c.y) + bb * (c.y - a.y) + cc * (a.y - b.y)) / d, y: (aa * (c.x - b.x) + bb * (a.x - c.x) + cc * (b.x - a.x)) / d });
    }
  }));
  return { lat: best.y, lng: best.x / shrink };
}

/** Compass bearing from one place to another, 0 to 360. */
export function bearing(from: LatLng, to: LatLng): number {
  const dLng = rad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(rad(to.lat));
  const x = Math.cos(rad(from.lat)) * Math.sin(rad(to.lat)) - Math.sin(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.cos(dLng);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}
