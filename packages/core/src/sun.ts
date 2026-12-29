import { MINUTE } from './time.ts';
import type { Floor, FloorFixture, LatLng } from './types.ts';

// Which tables get the sun, and until when. It follows from the clock, the
// place on earth and which way the plan faces, so nobody has to keep it up to
// date. It knows nothing about clouds: say "if the sky is clear".

const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface Sun {
  /** Degrees clockwise from north. */
  azimuth: number;
  /** Degrees above the horizon, negative at night. */
  altitude: number;
}

/** The low-precision formula of the Astronomical Almanac: within a hundredth of a degree until 2050. */
export function sunAt(instant: number, at: LatLng): Sun {
  const days = instant / 86_400_000 - 10_957.5; // since noon on 1 January 2000
  const g = rad(357.528 + 0.9856003 * days);
  const longitude = rad(280.46 + 0.9856474 * days + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const tilt = rad(23.439 - 0.0000004 * days);
  const rightAscension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const sidereal = rad((18.697374558 + 24.06570982441908 * days) * 15 + at.lng);
  const hour = sidereal - rightAscension;
  const lat = rad(at.lat);
  const altitude = Math.asin(Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hour));
  const azimuth = Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(lat) - Math.sin(lat) * Math.cos(hour));
  return { azimuth: (deg(azimuth) + 360) % 360, altitude: deg(altitude) };
}

export type Side = 'top' | 'right' | 'bottom' | 'left';
export type SunnyFloor = Pick<Floor, 'width' | 'height' | 'north' | 'outdoor'> & { fixtures: readonly Pick<FloorFixture, 'kind' | 'x' | 'y' | 'w' | 'h' | 'rot'>[] };

const EDGE = 30;

/** Outside, the sides with a door, a window or a wall in them are the house. The others look out over the street. */
export function houseSides(floor: SunnyFloor): Side[] {
  const sides = new Set<Side>();
  for (const f of floor.fixtures) {
    if (f.kind !== 'door' && f.kind !== 'window' && f.kind !== 'wall') continue;
    if (f.y < EDGE) sides.add('top');
    else if (f.y > floor.height - EDGE) sides.add('bottom');
    else if (f.x < EDGE) sides.add('left');
    else if (f.x > floor.width - EDGE) sides.add('right');
  }
  return [...sides];
}

/** All in centimetres. Two storeys and a roof; a table top; the top of a window. */
export const HOUSE = 900;
const TABLE = 75;
const LINTEL = 250;
/** Lower than this and the houses across the street are in the way. On a roof there are none. */
const STREET_ALTITUDE = 8;
const ROOF_ALTITUDE = 2;

/** Points from a table at the sun, along the plan. */
export function towardsSun(floor: Pick<Floor, 'north'>, sun: Sun): { x: number; y: number } {
  const a = rad(sun.azimuth - (floor.north ?? 0));
  return { x: Math.sin(a), y: -Math.cos(a) };
}

export function inSun(floor: SunnyFloor, spot: { x: number; y: number }, sun: Sun): boolean {
  if (floor.north === undefined || sun.altitude < ROOF_ALTITUDE) return false;
  const to = towardsSun(floor, sun);
  // Follow the light back from the table to where it came over the edge of the plan.
  const across = to.x > 0 ? (floor.width - spot.x) / to.x : to.x < 0 ? -spot.x / to.x : Infinity;
  const along = to.y > 0 ? (floor.height - spot.y) / to.y : to.y < 0 ? -spot.y / to.y : Infinity;
  const far = Math.min(across, along);
  const side: Side = across < along ? (to.x > 0 ? 'right' : 'left') : to.y > 0 ? 'bottom' : 'top';
  const rise = far * Math.tan(rad(sun.altitude));
  if (floor.outdoor) {
    const house = houseSides(floor);
    if (house.includes(side)) return rise > HOUSE - TABLE;
    return house.length === 0 || sun.altitude >= STREET_ALTITUDE;
  }
  if (sun.altitude < STREET_ALTITUDE || TABLE + rise > LINTEL) return false;
  const at = { x: spot.x + to.x * far, y: spot.y + to.y * far };
  return floor.fixtures.some((f) => f.kind === 'window'
    && (f.rot % 180 === 0 ? Math.abs(at.x - f.x) <= f.w / 2 && Math.abs(at.y - f.y) < EDGE : Math.abs(at.y - f.y) <= f.w / 2 && Math.abs(at.x - f.x) < EDGE));
}

/** The first stretch of sun a table gets between two moments, to ten minutes. */
export function sunSpell(floor: SunnyFloor, spot: { x: number; y: number }, at: LatLng, during: { from: number; to: number }): { from: number; to: number } | null {
  if (floor.north === undefined) return null;
  let start: number | null = null;
  for (let t = during.from; t <= during.to; t += 10 * MINUTE) {
    const lit = inSun(floor, spot, sunAt(t, at));
    if (lit && start === null) start = t;
    if (!lit && start !== null) return { from: start, to: t };
  }
  return start === null ? null : { from: start, to: during.to };
}

/** What the list keeps of a terrace: enough to know when the sun is on it, and none of the furniture. */
export interface Terrace extends SunnyFloor {
  spots: { x: number; y: number }[];
}

export function terracesOf(floors: readonly Floor[]): Terrace[] {
  return floors.filter((f) => f.outdoor && f.north !== undefined).map((f) => ({
    width: f.width, height: f.height, north: f.north!, outdoor: true,
    fixtures: f.fixtures.filter((x) => x.kind === 'door' || x.kind === 'window' || x.kind === 'wall').map(({ kind, x, y, w, h, rot }) => ({ kind, x, y, w, h, rot })),
    spots: f.tables.filter((t) => t.bookable).map(({ x, y }) => ({ x, y })),
  }));
}

export function hasSun(terraces: readonly Terrace[], at: LatLng, instant: number): boolean {
  if (!terraces.length) return false;
  const sun = sunAt(instant, at);
  return sun.altitude > 0 && terraces.some((t) => t.spots.some((s) => inSun(t, s, sun)));
}
