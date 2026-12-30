import { toUnit, UNIT_ZOOM, type Atlas, type Box, type XY } from './atlas.ts';

export interface View {
  /** The middle of the map, in units. */
  at: XY;
  zoom: number;
}

/** Colours come from the stylesheet, so the map follows the app into its evening clothes. */
export type Theme = Record<'water' | 'land' | 'abroad' | 'town' | 'line' | 'street' | 'road' | 'ink' | 'halo', string>;
export const readTheme = (el: Element): Theme => {
  const css = getComputedStyle(el);
  const get = (n: string) => css.getPropertyValue(`--map-${n}`).trim();
  return { water: get('water'), land: get('land'), abroad: get('abroad'), town: get('town'), line: get('line'), street: get('street'), road: get('road'), ink: get('ink'), halo: get('halo') };
};

export const scaleOf = (zoom: number) => 2 ** (zoom - UNIT_ZOOM);
export const boxOf = (v: View, w: number, h: number): Box => {
  const k = scaleOf(v.zoom);
  return [v.at.x - w / 2 / k, v.at.y - h / 2 / k, v.at.x + w / 2 / k, v.at.y + h / 2 / k];
};

/** Tiles of a street map, for when there is a server that has them. */
export interface Tiles {
  /** The part of the view they cover, 0 to 1, after drawing what has arrived. */
  draw(ctx: CanvasRenderingContext2D, v: View, w: number, h: number): number;
}

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
/** From `a` at one zoom to `b` at another. */
const ramp = (zoom: number, z0: number, a: number, z1: number, b: number) => a + (b - a) * clamp((zoom - z0) / (z1 - z0), 0, 1);

/** Something round that lies on top of the map, and the town it stands for. */
export interface Marker {
  name: string;
  at: XY;
  r: number;
}

/** The neighbours are drawn as far as this. On a wide screen their land goes on, to the east and to the south. */
const [EAST, SOUTH, FAR] = [toUnit({ lat: 54.8, lng: 8.99 }), toUnit({ lat: 49.61, lng: 1.5 }), toUnit({ lat: 30, lng: 60 })];

export function drawMap(ctx: CanvasRenderingContext2D, atlas: Atlas, v: View, size: { w: number; h: number; dpr: number }, c: Theme, tiles: Tiles | null, markers: Marker[]): void {
  const { w, h, dpr } = size;
  const k = scaleOf(v.zoom);
  const box = boxOf(v, w, h);
  const z = v.zoom;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = c.water;
  ctx.fillRect(0, 0, w * dpr, h * dpr);
  const inUnits = () => ctx.setTransform(k * dpr, 0, 0, k * dpr, (w / 2 - v.at.x * k) * dpr, (h / 2 - v.at.y * k) * dpr);
  inUnits();
  ctx.lineJoin = ctx.lineCap = 'round';
  const stroke = (color: string, px: number, alpha = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = px / k;
    ctx.globalAlpha = alpha;
  };
  const country = atlas.country;
  if (country) {
    ctx.fillStyle = c.abroad;
    country.neighbours.each(box, (p) => ctx.fill(p));
    for (const from of [EAST, SOUTH]) ctx.fillRect(from.x, from.y, FAR.x - from.x, FAR.y - from.y);
    ctx.fillStyle = c.land;
    country.land.each(box, (p) => ctx.fill(p));
    if (z < 13) {
      ctx.fillStyle = c.town;
      ctx.globalAlpha = ramp(z, 11.5, 1, 13, 0);
      country.urban.each(box, (p) => ctx.fill(p));
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = c.water;
    country.lakes.each(box, (p) => ctx.fill(p));
    // Beyond this the source is too coarse: a river would run through people's kitchens.
    if (z < 12) {
      stroke(c.water, ramp(z, 7, 1.6, 12, 7), ramp(z, 11.2, 1, 12, 0));
      country.rivers.each(box, (p) => ctx.stroke(p));
    }
    if (z > 8.6 && z < 13.5) {
      stroke(c.line, 1, ramp(z, 8.6, 0.25, 10, 0.8));
      country.municipalities.each(box, (p) => ctx.stroke(p));
    }
    stroke(c.line, ramp(z, 7, 1, 11, 2.2));
    country.provinces.each(box, (p) => ctx.stroke(p));
    if (z < 12.2) {
      // Only ours: roads that stop in the middle of Germany look like a mistake.
      ctx.save();
      ctx.clip(country.shape);
      stroke(c.road, ramp(z, 7, 0.9, 12, 2.6), ramp(z, 11.4, 1, 12.2, 0));
      country.motorways.each(box, (p) => ctx.stroke(p));
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  atlas.want(box, { areas: z > 10.6, streets: z > 11.4 });

  const covered = tiles && z >= 12.4 ? tiles.draw(ctx, v, w, h) : 0;
  inUnits();
  if (covered < 0.98) {
    if (z > 10.6) {
      stroke(c.line, 1, ramp(z, 10.6, 0.3, 12, 1));
      for (const p of atlas.areas.values()) if (p.box[0] < box[2] && p.box[2] > box[0]) p.outlines.each(box, (path) => ctx.stroke(path));
    }
    for (const s of atlas.streets.values()) {
      if (z > 13.6) {
        stroke(c.street, ramp(z, 13.6, 0.5, 17, 5), ramp(z, 13.6, 0.25, 14.6, 0.75));
        s.small.each(box, (p) => ctx.stroke(p));
      }
      if (z > 12.2) {
        stroke(c.street, ramp(z, 12.2, 0.6, 17, 8), ramp(z, 12.2, 0.4, 13.4, 0.9));
        s.side.each(box, (p) => ctx.stroke(p));
      }
      if (z > 11.4) {
        stroke(c.street, ramp(z, 11.4, 0.8, 17, 11), ramp(z, 11.4, 0.4, 12.4, 1));
        s.main.each(box, (p) => ctx.stroke(p));
      }
    }
  }
  ctx.globalAlpha = 1;

  // ── Names, largest first, and none on top of another ──
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const used: Box[] = [];
  const write = (text: string, at: XY, px: number, weight: number, color: string, alpha = 1, below = 0) => {
    const x = (at.x - v.at.x) * k + w / 2;
    const y = (at.y - v.at.y) * k + h / 2 + below;
    if (x < -40 || x > w + 40 || y < -10 || y > h + 10) return;
    ctx.font = `${weight} ${px}px 'Hanken Grotesk Variable', system-ui, sans-serif`;
    const half = ctx.measureText(text).width / 2 + 5;
    const b: Box = [x - half, y - px * 0.75, x + half, y + px * 0.75];
    if (used.some((u) => u[0] < b[2] && u[2] > b[0] && u[1] < b[3] && u[3] > b[1])) return;
    used.push(b);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = c.halo;
    ctx.lineWidth = 3.5;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  for (const m of markers) {
    const [x, y] = [(m.at.x - v.at.x) * k + w / 2, (m.at.y - v.at.y) * k + h / 2];
    used.push([x - m.r, y - m.r, x + m.r, y + m.r]);
  }
  for (const m of markers) write(m.name, m.at, 13, 680, c.ink, 1, m.r + 11);
  const named = new Set(markers.map((m) => m.name));
  if (z < 12.6) {
    const show = z < 7.4 ? 12 : z < 8.2 ? 30 : z < 9 ? 70 : z < 9.8 ? 170 : z < 10.6 ? 420 : 2200;
    for (const [i, t] of atlas.towns.slice(0, show).entries()) if (!named.has(t.name)) write(t.name, t.at, i < 12 ? 14 : i < 45 ? 13 : 12, i < 45 ? 680 : 560, c.ink);
  }
  if (z > 11.8 && covered < 0.5) {
    for (const p of atlas.areas.values()) {
      if (p.box[0] > box[2] || p.box[2] < box[0]) continue;
      for (const a of p.list) if (a.name && a.width * k > a.name.length * 5 && a.at.x > box[0] && a.at.x < box[2] && a.at.y > box[1] && a.at.y < box[3]) write(a.name, a.at, 12, 560, c.ink, 0.8);
    }
  }
  ctx.globalAlpha = 1;
}

/** Any tile server that speaks z/x/y. It fetches what is in view, keeps the last few hundred, and falls silent when it cannot be reached. */
export function makeTiles(template: string, redraw: () => void): Tiles {
  const cache = new Map<string, HTMLImageElement | 'failed'>();
  let failures = 0;
  // The unit system starts at a corner of the country; tiles count from the corner of the world.
  const world = 256 * 2 ** UNIT_ZOOM;
  const corner = { x: ((3 + 180) / 360) * world, y: 0 };
  const s = Math.sin((53.8 * Math.PI) / 180);
  corner.y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world;
  return {
    draw(ctx, v, w, h) {
      if (failures > 6) return 0;
      const z = clamp(Math.round(v.zoom + (devicePixelRatio > 1.4 ? 0.5 : 0)), 7, 18);
      const side = 256 * 2 ** (UNIT_ZOOM - z);
      const b = boxOf(v, w, h);
      const [x0, x1, y0, y1] = [(b[0] + corner.x) / side, (b[2] + corner.x) / side, (b[1] + corner.y) / side, (b[3] + corner.y) / side].map(Math.floor) as [number, number, number, number];
      let [wanted, there] = [0, 0];
      const before = ctx.globalCompositeOperation;
      ctx.globalCompositeOperation = 'multiply';
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        wanted++;
        const key = `${z}/${x}/${y}`;
        let image = cache.get(key);
        if (!image) {
          image = new Image();
          const img = image;
          img.onload = () => ((failures = 0), redraw());
          img.onerror = () => (cache.set(key, 'failed'), failures++);
          img.src = template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
          cache.set(key, img);
          if (cache.size > 400) cache.delete(cache.keys().next().value!);
        }
        if (image === 'failed' || !image.complete || !image.naturalWidth) continue;
        there++;
        ctx.drawImage(image, x * side - corner.x, y * side - corner.y, side, side);
      }
      ctx.globalCompositeOperation = before;
      return wanted ? there / wanted : 0;
    },
  };
}
