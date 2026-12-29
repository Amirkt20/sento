import { placeBook, type LatLng, type PlaceBook, type PlacesFile } from '@sento/core';

// The built-in map of the Netherlands, drawn from the files in public/map. It
// needs no key and no tile server, and works offline once it has been seen.

/** Every shape is kept in pixels at zoom 14, counted from the north-west corner of the country. */
export const UNIT_ZOOM = 14;
const WORLD = 256 * 2 ** UNIT_ZOOM;
const worldX = (lng: number) => ((lng + 180) / 360) * WORLD;
const worldY = (lat: number) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD;
};
const X0 = worldX(3);
const Y0 = worldY(53.8);

export interface XY {
  x: number;
  y: number;
}
export const toUnit = (p: LatLng): XY => ({ x: worldX(p.lng) - X0, y: worldY(p.lat) - Y0 });
export const fromUnit = (p: XY): LatLng => {
  const n = Math.PI * (1 - (2 * (p.y + Y0)) / WORLD);
  return { lat: (Math.atan(Math.sinh(n)) * 180) / Math.PI, lng: ((p.x + X0) / WORLD) * 360 - 180 };
};
/** Metres in one unit, at the latitude of the Netherlands. */
export const unitMetres = (lat: number) => (40_075_017 / WORLD) * Math.cos((lat * Math.PI) / 180);

export type Box = [left: number, top: number, right: number, bottom: number];

/** Google's encoded polyline, straight into map units. */
function decode(text: string): Float64Array {
  const out: number[] = [];
  let [lat, lng, i] = [0, 0, 0];
  const next = () => {
    let [shift, value, byte] = [0, 0, 0];
    do {
      byte = text.charCodeAt(i++) - 63;
      value |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  while (i < text.length) {
    lat += next();
    lng += next();
    out.push(worldX(lng / 1e5) - X0, worldY(lat / 1e5) - Y0);
  }
  return Float64Array.from(out);
}

const CELL = 1024;

/** Shapes of one kind, sorted into squares so that only what is in view gets drawn. */
export class Layer {
  private readonly cells = new Map<string, { path: Path2D; box: Box }>();

  constructor(shapes: readonly string[], closed: boolean) {
    for (const s of shapes) this.add(decode(s), closed);
  }

  add(p: Float64Array, closed: boolean): void {
    if (p.length < 4) return;
    const key = `${Math.floor(p[0]! / CELL)}|${Math.floor(p[1]! / CELL)}`;
    let cell = this.cells.get(key);
    if (!cell) this.cells.set(key, (cell = { path: new Path2D(), box: [Infinity, Infinity, -Infinity, -Infinity] }));
    const { path, box } = cell;
    path.moveTo(p[0]!, p[1]!);
    for (let i = 0; i < p.length; i += 2) {
      const [x, y] = [p[i]!, p[i + 1]!];
      if (i) path.lineTo(x, y);
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    }
    if (closed) path.closePath();
  }

  each(view: Box, draw: (path: Path2D) => void): void {
    for (const { path, box } of this.cells.values()) {
      if (box[0] < view[2] && box[2] > view[0] && box[1] < view[3] && box[3] > view[1]) draw(path);
    }
  }
}

interface CountryFile {
  provinces: { name: string; at: [number, number]; rings: string[] }[];
  municipalities: { name: string; province: string; rings: string[] }[];
  neighbours: string[];
  urban: string[];
  lakes: string[];
  rivers: string[];
  motorways: string[];
  streets: [town: string, south: number, west: number, north: number, east: number][];
}

export interface Area {
  name: string;
  /** Where its name goes, and how wide it is there. */
  at: XY;
  width: number;
  rings: Float64Array[];
}

export interface Streets {
  main: Layer;
  side: Layer;
  small: Layer;
}

/** The names in the source that say what a place is not. A town is a better answer. */
const NAMELESS = /^(verspreide huizen|buitengebied|bedrijven|industrie|ind\.|overig|sportpark|landelijk)/i;
const tidy = (name: string) => (NAMELESS.test(name) ? '' : name.replace(/\s*-\s*buurt [\d ]+$/i, '').replace(/\s+(e\.o\.?|en omgeving.*)$/i, ''));

function inside(ring: Float64Array, p: XY): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const [ax, ay, bx, by] = [ring[j]!, ring[j + 1]!, ring[i]!, ring[i + 1]!];
    if (ay > p.y !== by > p.y && p.x < ((bx - ax) * (p.y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

function areaOf(name: string, rings: string[]): Area {
  const all = rings.map(decode);
  const big = all.reduce((a, b) => (b.length > a.length ? b : a));
  let [a, cx, cy, left, right] = [0, 0, 0, Infinity, -Infinity];
  for (let i = 0, j = big.length - 2; i < big.length; j = i, i += 2) {
    const c = big[j]! * big[i + 1]! - big[i]! * big[j + 1]!;
    a += c;
    cx += (big[j]! + big[i]!) * c;
    cy += (big[j + 1]! + big[i + 1]!) * c;
    left = Math.min(left, big[i]!);
    right = Math.max(right, big[i]!);
  }
  return { name: tidy(name), at: a ? { x: cx / (3 * a), y: cy / (3 * a) } : { x: big[0]!, y: big[1]! }, width: right - left, rings: all };
}

const files = new Map<string, Promise<unknown>>();
/** Each file once. One that failed is asked for again the next time. */
function file<T>(name: string): Promise<T> {
  let f = files.get(name);
  if (!f) {
    f = fetch(`${import.meta.env.BASE_URL}map/${name}.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`map/${name}: ${r.status}`))));
    f.catch(() => files.delete(name));
    files.set(name, f);
  }
  return f as Promise<T>;
}

let book: Promise<PlaceBook> | null = null;
/** Towns and postcodes. */
export const places = (): Promise<PlaceBook> => (book ??= file<PlacesFile>('places').then(placeBook, (e) => {
  book = null;
  throw e;
}));

export class Atlas {
  country: { land: Layer; provinces: Layer; municipalities: Layer; neighbours: Layer; urban: Layer; lakes: Layer; rivers: Layer; motorways: Layer; /** All of the land as one path. */ shape: Path2D } | null = null;
  towns: { name: string; at: XY; size: number }[] = [];
  readonly areas = new Map<string, { outlines: Layer; list: Area[]; box: Box }>();
  readonly streets = new Map<string, Streets>();
  private index: { town: string; box: Box }[] = [];
  private provinces: { code: string; box: Box; rings: Float64Array[] }[] = [];
  private readonly listeners = new Set<() => void>();
  private started = false;

  /** Calls back whenever there is more to draw. */
  onMore(fn: () => void): () => void {
    this.listeners.add(fn);
    if (!this.started) {
      this.started = true;
      void this.open();
    }
    return () => this.listeners.delete(fn);
  }

  private more(): void {
    for (const fn of this.listeners) fn();
  }

  private async open(): Promise<void> {
    try {
      const c = await file<CountryFile>('country');
      const all = c.provinces.flatMap((p) => p.rings);
      this.country = {
        land: new Layer(all, true), provinces: new Layer(all, true), municipalities: new Layer(c.municipalities.flatMap((m) => m.rings), true),
        neighbours: new Layer(c.neighbours, true), urban: new Layer(c.urban, true), lakes: new Layer(c.lakes, true),
        rivers: new Layer(c.rivers, false), motorways: new Layer(c.motorways, false), shape: new Path2D(),
      };
      this.country.land.each([-Infinity, -Infinity, Infinity, Infinity], (p) => this.country!.shape.addPath(p));
      const codes = new Map(c.municipalities.map((m) => [m.name, m.province]));
      this.provinces = c.provinces.map((p) => {
        const rings = p.rings.map(decode);
        const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
        for (const r of rings) for (let i = 0; i < r.length; i += 2) {
          box[0] = Math.min(box[0], r[i]!); box[1] = Math.min(box[1], r[i + 1]!); box[2] = Math.max(box[2], r[i]!); box[3] = Math.max(box[3], r[i + 1]!);
        }
        return { code: PROVINCE_CODES[p.name] ?? codes.get(p.name) ?? '', box, rings };
      });
      this.index = c.streets.map(([town, south, west, north, east]) => {
        const [a, b] = [toUnit({ lat: north, lng: west }), toUnit({ lat: south, lng: east })];
        return { town, box: [a.x, a.y, b.x, b.y] };
      });
      this.more();
      const p = await places();
      this.towns = p.largest(2200).map((t) => ({ name: t.name, at: toUnit(t.at), size: t.size }));
      this.more();
    } catch {
      this.started = false; // the next map tries again
    }
  }

  /** Fetches what this view needs and does not have yet. */
  want(view: Box, need: { areas: boolean; streets: boolean }): void {
    const seen = (b: Box) => b[0] < view[2] && b[2] > view[0] && b[1] < view[3] && b[3] > view[1];
    if (need.areas) for (const p of this.provinces) if (!this.areas.has(p.code) && seen(p.box)) void this.loadAreas(p.code).then(() => this.more(), () => {});
    if (need.streets) {
      for (const s of this.index) {
        if (this.streets.has(s.town) || !seen(s.box)) continue;
        file<Record<keyof Streets, string[]>>(`streets-${s.town}`).then((f) => {
          if (this.streets.has(s.town)) return;
          this.streets.set(s.town, { main: new Layer(f.main, false), side: new Layer(f.side, false), small: new Layer(f.small, false) });
          this.more();
        }, () => {});
      }
    }
  }

  private async loadAreas(code: string): Promise<Area[]> {
    const have = this.areas.get(code);
    if (have) return have.list;
    const list = (await file<[string, string[]][]>(`areas-${code}`)).filter(([, rings]) => rings.length).map(([name, rings]) => areaOf(name, rings));
    const again = this.areas.get(code);
    if (again) return again.list;
    const outlines = new Layer([], true);
    for (const a of list) for (const r of a.rings) outlines.add(r, true);
    this.areas.set(code, { outlines, list, box: this.provinces.find((p) => p.code === code)?.box ?? [0, 0, 0, 0] });
    return list;
  }

  /** "Wyck", "Maastricht". Null when it is not in the country. */
  async nameOf(at: LatLng): Promise<{ area: string; town: string } | null> {
    if (!this.started) {
      this.started = true;
      await this.open();
    }
    const [p, u] = [await places(), toUnit(at)];
    while (!this.provinces.length) await new Promise((done) => setTimeout(done, 60));
    const province = this.provinces.find((x) => x.rings.some((r) => inside(r, u)));
    if (!province) return null;
    const town = p.townAt(at).name;
    const area = (await this.loadAreas(province.code)).find((x) => x.rings.some((r) => inside(r, u)))?.name ?? '';
    return { area: area === town ? '' : area, town };
  }
}

const PROVINCE_CODES: Record<string, string> = {
  Groningen: 'GR', Friesland: 'FR', Drenthe: 'DR', Overijssel: 'OV', Flevoland: 'FL', Gelderland: 'GE', Utrecht: 'UT',
  'North Holland': 'NH', 'South Holland': 'ZH', Zeeland: 'ZE', 'North Brabant': 'NB', Limburg: 'LI',
};

/** One for the whole app: two maps on a page share what they have loaded. */
export const atlas = new Atlas();
