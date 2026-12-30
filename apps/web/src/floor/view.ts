import { houseSides, seatsOnPlan, towardsSun, type Chair, type Floor, type FloorFixture, type FloorTable, type Seat, type Sun, type Surface } from '@sento/core';

// What somebody sees from a chair. The plan is to scale, so it is also a room that one can sit in. Everything is
// drawn from far to near in flat colours, with nothing but the canvas of the browser. Centimetres again: x and y as on
// the plan, z up from the floor.

type P3 = readonly [x: number, y: number, z: number];
type Ink = string;
type Box = { x: number; y: number; w: number; h: number; rot: number };

export interface Room {
  floor: Floor;
  chair: Chair;
  /** Which way they look, in degrees from straight ahead. */
  turn: number;
  surface: Surface;
  /** Bars are dark inside, whatever the hour. */
  bar: boolean;
  /** On a roof: the houses around it are lower. */
  high: boolean;
  sun: Sun | null;
  /** How many people sit at a table at that hour. */
  people: (table: FloorTable) => number;
}

const RAD = Math.PI / 180;
const CEILING = 280;
const TOP = 75;
const NEAR = 9;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mixed = new Map<string, Ink>();
/** A colour between two others: 0 is the first, 1 the second. */
function mix(a: Ink, b: Ink, part: number): Ink {
  const key = `${a}${b}${part.toFixed(2)}`;
  let out = mixed.get(key);
  if (!out) {
    const [x, y] = [rgb(a), rgb(b)];
    out = `#${x.map((v, i) => Math.round(v + (y[i]! - v) * part).toString(16).padStart(2, '0')).join('')}`;
    mixed.set(key, out);
  }
  return out;
}
const darker = (a: Ink, part: number) => mix(a, '#1d0a24', part);
const lighter = (a: Ink, part: number) => mix(a, '#ffffff', part);
const alpha = (a: Ink, part: number) => `${a}${Math.round(part * 255).toString(16).padStart(2, '0')}`;

function seeded(text: string): () => number {
  let h = [...text].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  return () => {
    h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  };
}
const pick = <T>(list: readonly T[], random: () => number): T => list[Math.floor(random() * list.length)]!;

const WOODS: Record<Surface, Ink> = {
  oak: '#d9a066', walnut: '#8a5a3c', marble: '#e9dfda', slate: '#6a6070', linen: '#f1e4d8', check: '#fff6ee', tile: '#ead7c2', lacquer: '#a3182f', copper: '#c97f4e', velvet: '#7b2e57',
};
interface Light {
  wall: Ink; panel: Ink; floor: Ink; plank: Ink; ceiling: Ink; sky: readonly [high: Ink, low: Ink]; stone: Ink; house: Ink;
  /** 0 by day, 1 when candles are all there is. */
  dark: number;
}
const DAY: Light = { wall: '#fbeedd', panel: '#6f3f79', floor: '#e3bf95', plank: '#d0a677', ceiling: '#fff8f0', sky: ['#fff4dc', '#ffdca6'], stone: '#e6dccb', house: '#cfa9a0', dark: 0 };
const DUSK: Light = { wall: '#ecc9a4', panel: '#54295d', floor: '#c4935f', plank: '#ad7d4d', ceiling: '#d8b18e', sky: ['#7a3f6e', '#ff9e6b'], stone: '#b79f9a', house: '#8a5872', dark: 0.55 };
const EVENING: Light = { wall: '#dcb48f', panel: '#47204f', floor: '#ac7c54', plank: '#976842', ceiling: '#b98f76', sky: ['#1d0a24', '#4b2553'], stone: '#5d4560', house: '#3f1f48', dark: 0.75 };
const NIGHT: Light = { wall: '#54295d', panel: '#331639', floor: '#5b3440', plank: '#492834', ceiling: '#2a1030', sky: ['#1d0a24', '#47204f'], stone: '#4a3250', house: '#38193e', dark: 1 };

/** The eye, and a pencil that knows how far everything is. */
class View {
  private readonly turn: [sin: number, cos: number];
  private readonly tilt: [sin: number, cos: number];

  constructor(readonly c: CanvasRenderingContext2D, readonly w: number, readonly h: number, readonly eye: P3, turn: number, private readonly zoom: number, tilt: number) {
    this.turn = [Math.sin(turn * RAD), Math.cos(turn * RAD)];
    this.tilt = [Math.sin(tilt * RAD), Math.cos(tilt * RAD)];
  }

  /** From the room to the eye: how far right, how far up, how far away. */
  private see([x, y, z]: P3): [number, number, number] {
    const [dx, dy, dz] = [x - this.eye[0], y - this.eye[1], z - this.eye[2]];
    const [s, k] = this.turn;
    const away = dx * s - dy * k;
    const [a, b] = this.tilt;
    return [dx * k + dy * s, dz * b + away * a, away * b - dz * a];
  }
  private flat([r, u, f]: readonly [number, number, number]): [number, number] {
    return [this.w / 2 + (r / f) * this.zoom, this.h / 2 - (u / f) * this.zoom];
  }

  distance(x: number, y: number): number {
    return Math.hypot(x - this.eye[0], y - this.eye[1]);
  }
  /** To the nearest point of something that stands on the floor. */
  distanceTo({ x, y, w, h, rot }: Box): number {
    const [dx, dy, s, k] = [this.eye[0] - x, this.eye[1] - y, Math.sin(-rot * RAD), Math.cos(-rot * RAD)];
    return Math.hypot(Math.max(0, Math.abs(dx * k - dy * s) - w / 2), Math.max(0, Math.abs(dx * s + dy * k) - h / 2));
  }

  /** Where something is on the canvas, and how large a centimetre is there. Null when it is behind them. */
  at(p: P3): { x: number; y: number; k: number } | null {
    const seen = this.see(p);
    if (seen[2] < NEAR) return null;
    const [x, y] = this.flat(seen);
    return { x, y, k: this.zoom / seen[2] };
  }

  /** What is left of a shape in front of the eye. */
  path(points: readonly P3[]): boolean {
    const seen = points.map((p) => this.see(p));
    const kept: [number, number, number][] = [];
    seen.forEach((a, i) => {
      const b = seen[(i + 1) % seen.length]!;
      if (a[2] >= NEAR) kept.push(a);
      if ((a[2] >= NEAR) !== (b[2] >= NEAR)) {
        const t = (NEAR - a[2]) / (b[2] - a[2]);
        kept.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
      }
    });
    if (kept.length < 3) return false;
    this.c.beginPath();
    kept.forEach((p, i) => this.c[i ? 'lineTo' : 'moveTo'](...this.flat(p)));
    this.c.closePath();
    return true;
  }

  shape(points: readonly P3[], ink: Ink | CanvasGradient): void {
    if (!this.path(points)) return;
    this.c.fillStyle = ink;
    this.c.fill();
    // Without this a hair of the background shows between two neighbours.
    this.c.strokeStyle = ink;
    this.c.lineWidth = 0.7;
    this.c.stroke();
  }

  line(from: P3, to: P3, ink: Ink, thick: number): void {
    let [a, b] = [this.see(from), this.see(to)];
    if (a[2] < NEAR && b[2] < NEAR) return;
    if (a[2] < NEAR || b[2] < NEAR) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      const cut: [number, number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR];
      if (a[2] < NEAR) a = cut;
      else b = cut;
    }
    this.c.beginPath();
    this.c.moveTo(...this.flat(a));
    this.c.lineTo(...this.flat(b));
    this.c.strokeStyle = ink;
    this.c.lineWidth = Math.max(0.6, (thick * this.zoom * 2) / (a[2] + b[2]));
    this.c.stroke();
  }

  /** The four corners of something on the floor. */
  corners({ x, y, w, h, rot }: Box): [number, number][] {
    const [s, k] = [Math.sin(rot * RAD), Math.cos(rot * RAD)];
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => [x + (a * w * k - b * h * s) / 2, y + (a * w * s + b * h * k) / 2]);
  }

  /** Something with straight sides, from one height to another. Only the sides that they can see. */
  solid(outline: readonly (readonly [number, number])[], low: number, high: number, ink: Ink, top: Ink = ink): void {
    outline.forEach(([ax, ay], i) => {
      const [bx, by] = outline[(i + 1) % outline.length]!;
      const [nx, ny] = [by - ay, ax - bx];
      if (nx * (this.eye[0] - ax) + ny * (this.eye[1] - ay) <= 0) return;
      const long = Math.hypot(nx, ny) || 1;
      this.shape([[ax, ay, low], [bx, by, low], [bx, by, high], [ax, ay, high]], darker(ink, 0.1 + 0.16 * Math.abs(nx / long)));
    });
    if (this.eye[2] > high) this.shape(outline.map(([x, y]) => [x, y, high]), top);
  }
  box(b: Box, low: number, high: number, ink: Ink, top?: Ink): void {
    this.solid(this.corners(b), low, high, ink, top);
  }
  round(x: number, y: number, r: number): [number, number][] {
    return Array.from({ length: 28 }, (_, i) => [x + r * Math.cos((i / 14) * Math.PI), y + r * Math.sin((i / 14) * Math.PI)]);
  }
  disc(x: number, y: number, z: number, r: number, ink: Ink): void {
    this.shape(this.round(x, y, r).map(([a, b]) => [a, b, z]), ink);
  }

  /** Light around a lamp or a flame. */
  glow(p: P3, r: number, ink: Ink, strength: number): void {
    const s = this.at(p);
    if (!s || strength <= 0) return;
    const { c } = this;
    const size = Math.min(r * s.k, this.w);
    const g = c.createRadialGradient(s.x, s.y, 0, s.x, s.y, size);
    g.addColorStop(0, alpha(ink, 0.55 * strength));
    g.addColorStop(0.4, alpha(ink, 0.18 * strength));
    g.addColorStop(1, alpha(ink, 0));
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = g;
    c.fillRect(s.x - size, s.y - size, size * 2, size * 2);
    c.restore();
  }
}

const SHIRTS: readonly Ink[] = ['#7b4f83', '#b8475f', '#758f3c', '#c07a3e', '#3f1f48', '#e9c9a0', '#8d2a45'];
const SKINS: readonly Ink[] = ['#f2cba9', '#d9a074', '#a9714a', '#7a4a30', '#f6d8bf'];
const HAIRS: readonly Ink[] = ['#2a1030', '#4a2a22', '#8a5230', '#c98d4f', '#38193e', '#b7a9b8'];

/** Somebody at a table, or standing behind the bar. Flat, and always turned to whoever looks. */
function person(v: View, x: number, y: number, base: number, facing: number, seed: string, light: Light, standing = false): void {
  const random = seeded(seed);
  // Whoever works here wears white.
  const [own, skin, hair, long] = [pick(SHIRTS, random), pick(SKINS, random), pick(HAIRS, random), random() < 0.45];
  const shirt = standing ? '#f6ebe2' : own;
  const dim = light.dark * 0.28 + Math.min(0.22, v.distance(x, y) / 4000);
  const foot = v.at([x, y, base]);
  const head = v.at([x, y, base + (standing ? 158 : 71)]);
  if (!foot || !head) return;
  const { c } = v;
  const { k } = head;
  const [mx, my] = [v.eye[0] - x, v.eye[1] - y];
  const far = Math.hypot(mx, my) || 1;
  const [dx, dy] = [Math.sin(facing * RAD), -Math.cos(facing * RAD)];
  const toMe = (dx * mx + dy * my) / far;
  /** Which way their nose points across the canvas: -1 is left. */
  const side = (dx * -my + dy * mx) / far;
  const shoulder = v.at([x, y, base + (standing ? 138 : 51)])!;
  c.fillStyle = darker(skin, dim + 0.12);
  c.fillRect(head.x - 4 * k, head.y + 6 * k, 8 * k, 13 * k);
  c.fillStyle = darker(shirt, dim);
  c.beginPath();
  c.moveTo(foot.x - 17 * k, foot.y);
  c.lineTo(shoulder.x - 21 * k, shoulder.y + 9 * k);
  c.quadraticCurveTo(shoulder.x - 21 * k, shoulder.y, shoulder.x - 10 * k, shoulder.y - 2 * k);
  c.lineTo(shoulder.x + 10 * k, shoulder.y - 2 * k);
  c.quadraticCurveTo(shoulder.x + 21 * k, shoulder.y, shoulder.x + 21 * k, shoulder.y + 9 * k);
  c.lineTo(foot.x + 17 * k, foot.y);
  c.fill();
  const oval = (px: number, py: number, rx: number, ry: number, ink: Ink) => {
    c.fillStyle = ink;
    c.beginPath();
    c.ellipse(px, py, rx * k, ry * k, 0, 0, Math.PI * 2);
    c.fill();
  };
  const [hairInk, skinInk] = [darker(hair, dim * 0.8), darker(skin, dim)];
  if (long) oval(head.x - side * 2 * k, head.y + 5 * k, 11.5, 15, hairInk);
  oval(head.x, head.y - 1.5 * k, 10.8, 12.4, hairInk);
  if (toMe > -0.35) oval(head.x + side * 4.6 * k, head.y + 2 * k, 8.8 - Math.abs(side) * 1.6, 10, skinInk);
  if (toMe < 0.1 && long) oval(head.x, head.y + 5 * k, 11, 15, hairInk);
}

function chair(v: View, s: Seat, ink: Ink, sitting: (() => void) | null): void {
  const [dx, dy] = [Math.sin(s.facing * RAD), -Math.cos(s.facing * RAD)];
  const seat = { x: s.x, y: s.y, w: 38, h: 38, rot: s.facing };
  /** Two posts with three slats between them. */
  const back = () => {
    const p = (across: number, z: number): P3 => [s.x - dx * 18 - dy * across, s.y - dy * 18 + dx * across, z];
    const shade = darker(ink, 0.1 + 0.16 * Math.abs(dx));
    for (const across of [-17, 17]) v.line(p(across, 44), p(across, 90), darker(shade, 0.12), 3.2);
    for (const [low, high] of [[58, 63], [70, 75], [81, 91]] as const) v.shape([p(-18, low), p(18, low), p(18, high), p(-18, high)], shade);
  };
  for (const [x, y] of v.corners({ ...seat, w: 32, h: 32 })) v.line([x, y, 0], [x, y, 44], darker(ink, 0.3), 3);
  const behind = dx * (v.eye[0] - s.x) + dy * (v.eye[1] - s.y) > 0;
  if (behind) back();
  v.box(seat, 43, 47, ink, lighter(ink, 0.16));
  sitting?.();
  if (!behind) back();
}

function stool(v: View, s: Seat, ink: Ink, sitting: (() => void) | null): void {
  v.line([s.x, s.y, 0], [s.x, s.y, 70], darker(ink, 0.35), 4);
  v.disc(s.x, s.y, 1, 17, darker(ink, 0.35));
  v.solid(v.round(s.x, s.y, 17), 70, 75, ink, lighter(ink, 0.18));
  sitting?.();
}

/** Where somebody eats: a plate, and a glass beside it. */
function setting(v: View, s: Seat, z: number, light: Light, eaten: string | null): void {
  const [dx, dy] = [Math.sin(s.facing * RAD), -Math.cos(s.facing * RAD)];
  const [x, y] = [s.x + dx * 45, s.y + dy * 45];
  const white = darker('#ffffff', light.dark * 0.16);
  v.disc(x + 1, y + 1, z + 0.4, 13.4, '#2a103026');
  v.disc(x, y, z + 0.6, 12.5, white);
  v.disc(x, y, z + 0.8, 8.6, darker('#f4ebe4', light.dark * 0.2));
  if (eaten) v.disc(x, y, z + 1.2, 5.5, darker(pick(['#c8193c', '#758f3c', '#c07a3e', '#ffb04f'], seeded(eaten)), light.dark * 0.2));
  glass(v, x + dx * 6 - dy * 17, y + dy * 6 + dx * 17, z, light, eaten !== null);
}

function glass(v: View, x: number, y: number, z: number, light: Light, full: boolean): void {
  const s = v.at([x, y, z + 14]);
  if (!s) return;
  // White lines by candlelight, darker ones against a bright room.
  const edge = light.dark ? '#ffffffb0' : '#a58aa8c0';
  v.disc(x, y, z + 0.6, 3.2, light.dark ? '#ffffff88' : '#d9cbdd88');
  v.line([x, y, z], [x, y, z + 9], edge, 0.7);
  const { c } = v;
  const { k } = s;
  c.fillStyle = light.dark ? '#ffffff40' : '#ffffff80';
  c.beginPath();
  c.ellipse(s.x, s.y, 3.9 * k, 5.8 * k, 0, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = edge;
  c.lineWidth = Math.max(0.5, 0.35 * k);
  c.stroke();
  if (!full) return;
  c.fillStyle = darker('#a3182f', light.dark * 0.15);
  c.beginPath();
  c.ellipse(s.x, s.y + 0.8 * k, 3.3 * k, 4.4 * k, 0, 0, Math.PI);
  c.fill();
}

/** By day there is a flower on the table, and a candle as soon as it gets dark. */
function middle(v: View, x: number, y: number, z: number, light: Light, seed: string): void {
  if (light.dark) return candle(v, x, y, z, light);
  v.solid(v.round(x, y, 2.6), z, z + 9, '#d9cbdd', '#f0e6f2');
  v.line([x, y, z + 9], [x, y, z + 20], '#758f3c', 0.8);
  const s = v.at([x, y, z + 21]);
  if (!s) return;
  const { c } = v;
  c.fillStyle = pick(['#c8193c', '#ffb04f', '#a5284a', '#ffffff'], seeded(seed));
  for (let i = 0; i < 6; i++) {
    c.beginPath();
    c.ellipse(s.x + Math.cos(i * 1.047) * 2.3 * s.k, s.y + Math.sin(i * 1.047) * 2.3 * s.k, 1.9 * s.k, 1.9 * s.k, 0, 0, Math.PI * 2);
    c.fill();
  }
  c.fillStyle = '#ffd98a';
  c.beginPath();
  c.arc(s.x, s.y, 1.5 * s.k, 0, Math.PI * 2);
  c.fill();
}

function candle(v: View, x: number, y: number, z: number, light: Light): void {
  v.solid(v.round(x, y, 2.4), z, z + 9, '#fff4e2');
  const s = v.at([x, y, z + 12.5]);
  if (!s) return;
  const { c } = v;
  c.fillStyle = '#ffb04f';
  c.beginPath();
  c.ellipse(s.x, s.y, 1.5 * s.k, 3.4 * s.k, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#fff3cf';
  c.beginPath();
  c.ellipse(s.x, s.y + 1.1 * s.k, 0.8 * s.k, 1.8 * s.k, 0, 0, Math.PI * 2);
  c.fill();
  v.glow([x, y, z + 12], 95, '#ff9f3d', 0.1 + light.dark * 0.42);
}

/** Something with a colour, on a mat. */
function drink(v: View, x: number, y: number, z: number, light: Light, seed: string): void {
  const random = seeded(seed);
  v.disc(x, y, z + 0.4, 5.4, darker('#fbeedd', light.dark * 0.25));
  const [low, high] = [v.at([x, y, z + 1]), v.at([x, y, z + 12])];
  if (!low || !high) return;
  const { c } = v;
  const { k } = low;
  c.fillStyle = darker(pick(['#ffb04f', '#c8193c', '#e08a3c', '#bfd98a', '#f3c6cf'], random), light.dark * 0.1);
  c.fillRect(low.x - 3.1 * k, low.y - (low.y - high.y) * 0.72, 6.2 * k, (low.y - high.y) * 0.72);
  c.fillStyle = '#ffffff4d';
  c.fillRect(low.x - 3.6 * k, high.y, 7.2 * k, low.y - high.y);
  c.strokeStyle = '#ffffffb0';
  c.lineWidth = Math.max(0.5, 0.35 * k);
  c.strokeRect(low.x - 3.6 * k, high.y, 7.2 * k, low.y - high.y);
}

/** Whether a spot on the floor is under something. */
function inBox({ x, y, w, h, rot }: Box, px: number, py: number): boolean {
  const [dx, dy, s, k] = [px - x, py - y, Math.sin(-rot * RAD), Math.cos(-rot * RAD)];
  return Math.abs(dx * k - dy * s) <= w / 2 && Math.abs(dx * s + dy * k) <= h / 2;
}

interface Thing {
  away: number;
  draw: () => void;
}

/** A table with what stands on it, its chairs, and whoever sits there. */
function tableThings(v: View, t: FloorTable, room: Room, light: Light): Thing[] {
  const seats = seatsOnPlan(t);
  const mine = t.id === room.chair.table.id;
  const count = mine ? 0 : room.people(t);
  const wood = darker(WOODS[room.surface], light.dark * 0.26);
  const chairInk = darker(room.bar ? '#8d4a5c' : '#9a5f3c', light.dark * 0.2);
  const things: Thing[] = [];
  const isMe = (s: Seat) => mine && Math.hypot(s.x - room.chair.x, s.y - room.chair.y) < 1;
  seats.forEach((s, i) => {
    if (isMe(s)) return;
    const high = t.shape === 'stool' ? 75 : 47;
    const sitting = i < count ? () => person(v, s.x, s.y, high, s.facing, `${t.id}${i}`, light) : null;
    const away = v.distance(s.x, s.y) - 10;
    if (t.shape === 'booth') {
      if (sitting) things.push({ away, draw: sitting });
    } else things.push({ away, draw: () => (t.shape === 'stool' ? stool : chair)(v, s, chairInk, sitting) });
  });
  if (t.shape === 'stool') {
    for (const [i, s] of seats.entries()) {
      const [x, y] = [s.x + Math.sin(s.facing * RAD) * 62, s.y - Math.cos(s.facing * RAD) * 62];
      const top = room.floor.fixtures.find((f) => f.kind === 'bar' && inBox(f, x, y));
      if (top && (mine || i < count)) things.push({ away: v.distanceTo(top) - 1, draw: () => drink(v, x, y, 112, light, `${t.id}${i}`) });
    }
    return things;
  }

  if (t.shape === 'booth') {
    const velvet = darker('#a5284a', light.dark * 0.3);
    const part = (x: number, y: number, w: number, h: number, low: number, high: number) => {
      const [s, k] = [Math.sin(t.rot * RAD), Math.cos(t.rot * RAD)];
      const b = { x: t.x + x * k - y * s, y: t.y + x * s + y * k, w, h, rot: t.rot };
      things.push({ away: v.distanceTo(b) + (low ? 1 : 2), draw: () => v.box(b, low, high, velvet, lighter(velvet, 0.12)) });
    };
    const [W, H] = [t.w / 2 + 44, t.h / 2];
    part(0, -H - 27, W * 2, 34, 0, 46);
    part(-W + 17, 5, 34, H * 2 - 10, 0, 46);
    part(W - 17, 5, 34, H * 2 - 10, 0, 46);
    part(0, -H - 42, W * 2, 7, 46, 112);
    part(-W + 3.5, -10, 7, H * 2 + 58, 46, 112);
    part(W - 3.5, -10, 7, H * 2 + 58, 46, 112);
  }
  const outline = t.shape === 'round' ? v.round(t.x, t.y, t.w / 2) : v.corners(t);
  things.push({
    away: mine ? 0 : Math.max(1, t.shape === 'round' ? v.distance(t.x, t.y) - t.w / 2 : v.distanceTo(t)),
    draw: () => {
      v.disc(t.x, t.y, 1, 24, darker(wood, 0.5));
      v.line([t.x, t.y, 0], [t.x, t.y, TOP - 4], darker(wood, 0.5), 8);
      v.solid(outline, TOP - 4, TOP, darker(wood, 0.12), wood);
      if (room.surface === 'check' && v.path(outline.map(([x, y]) => [x, y, TOP]))) {
        v.c.save();
        v.c.clip();
        const reach = Math.max(t.w, t.h);
        for (let d = -reach; d <= reach; d += 16) {
          v.line([t.x + d, t.y - reach, TOP], [t.x + d, t.y + reach, TOP], '#c8193c66', 8);
          v.line([t.x - reach, t.y + d, TOP], [t.x + reach, t.y + d, TOP], '#c8193c66', 8);
        }
        v.c.restore();
      }
      const far = [...seats].map((s, i) => ({ s, i })).sort((a, b) => v.distance(b.s.x, b.s.y) - v.distance(a.s.x, a.s.y));
      for (const { s, i } of far.slice(0, -1)) setting(v, s, TOP, light, i < count ? `${t.id}${i}` : null);
      middle(v, t.x, t.y, TOP, light, t.id);
      for (const { s, i } of far.slice(-1)) setting(v, s, TOP, light, i < count ? `${t.id}${i}` : null);
    },
  });
  if (!room.floor.outdoor && !mine) {
    things.push({ away: v.distance(t.x, t.y), draw: () => lamp(v, t.x, t.y, light) });
  }
  return things;
}

function lamp(v: View, x: number, y: number, light: Light): void {
  v.line([x, y, CEILING], [x, y, 196], darker('#6b4774', 0.4), 1);
  const [a, b] = [v.at([x, y, 196]), v.at([x, y, 176])];
  if (!a || !b) return;
  const { c } = v;
  c.fillStyle = darker('#c8193c', 0.1 + light.dark * 0.2);
  c.beginPath();
  c.moveTo(a.x - 4 * a.k, a.y);
  c.lineTo(a.x + 4 * a.k, a.y);
  c.lineTo(b.x + 19 * b.k, b.y);
  c.lineTo(b.x - 19 * b.k, b.y);
  c.fill();
  v.disc(x, y, 176, 17, light.dark ? '#fff0c4' : '#ffe6c0');
  v.glow([x, y, 172], 90, '#ffb04f', light.dark * 0.65);
}

/** Which side of a bar people work on: the one with the nearest wall. And how far that wall is, when it can hold shelves. */
function behindBar(floor: Floor, f: FloorFixture): { side: -1 | 1; free: boolean; wall: number | null } {
  const [s, k] = [Math.sin(f.rot * RAD), Math.cos(f.rot * RAD)];
  const reach = (side: number) => {
    const [dx, dy] = [-side * s, side * k];
    return Math.min(dx > 0.01 ? (floor.width - f.x) / dx : dx < -0.01 ? -f.x / dx : Infinity, dy > 0.01 ? (floor.height - f.y) / dy : dy < -0.01 ? -f.y / dy : Infinity);
  };
  const side = reach(-1) < reach(1) ? -1 : 1;
  const at = f.h / 2 + 24;
  const [x, y] = [f.x - side * at * s, f.y + side * at * k];
  const free = !floor.fixtures.some((o) => o !== f && o.kind !== 'window' && o.kind !== 'door' && inBox(o, x, y));
  const wall = reach(side);
  return { side, free, wall: free && !floor.outdoor && f.rot % 90 === 0 && wall < f.h / 2 + 170 ? wall : null };
}

/** Shelves with bottles on the wall behind a bar, with a light under each. */
function shelves(v: View, floor: Floor, light: Light): void {
  for (const f of floor.fixtures) {
    if (f.kind !== 'bar') continue;
    const { side, wall } = behindBar(floor, f);
    if (wall === null) continue;
    const random = seeded(`${f.id}shelf`);
    const [s, k] = [Math.sin(f.rot * RAD), Math.cos(f.rot * RAD)];
    const p = (a: number, z: number, out = 0): P3 => [f.x + a * k - side * (wall - 1 - out) * s, f.y + a * s + side * (wall - 1 - out) * k, z];
    const half = f.w / 2 - 12;
    v.shape([p(-half, 92), p(half, 92), p(half, 238), p(-half, 238)], darker('#8a4a5c', 0.18 + light.dark * 0.3));
    v.shape([p(-half + 7, 98), p(half - 7, 98), p(half - 7, 231), p(-half + 7, 231)], mix('#ffcf8a', '#7b2e57', light.dark ? 0.35 : 0.2));
    for (const z of [100, 143, 186]) {
      for (let a = -half + 14; a < half - 10; a += 9 + random() * 4) {
        if (random() < 0.12) continue;
        const [ink, tall] = [darker(pick(BOTTLES, random), 0.08 + light.dark * 0.12), 17 + random() * 9];
        v.line(p(a, z + 3, 8), p(a, z + 3 + tall, 8), ink, 6.4);
        v.line(p(a, z + 3 + tall, 8), p(a, z + 11 + tall, 8), ink, 2.4);
      }
      v.shape([p(-half + 4, z), p(half - 4, z), p(half - 4, z + 3.4), p(-half + 4, z + 3.4)], darker('#c98d4f', light.dark * 0.2));
      v.line(p(-half + 8, z + 4), p(half - 8, z + 4), '#ffe6b0', 1);
    }
    v.glow(p(0, 165, 10), Math.min(300, f.w * 0.7), '#ffb04f', 0.12 + light.dark * 0.34);
  }
}

const BOTTLES: readonly Ink[] = ['#758f3c', '#c8193c', '#ffb04f', '#7b4f83', '#fbeedd', '#4a2a22'];

function fixtureThings(v: View, f: FloorFixture, room: Room, light: Light): Thing[] {
  const { floor } = room;
  const away = v.distanceTo(f);
  const dim = (ink: Ink) => darker(ink, light.dark * 0.25);
  const random = seeded(f.id);
  const [s, k] = [Math.sin(f.rot * RAD), Math.cos(f.rot * RAD)];
  /** A spot on this thing, along it and across it. */
  const on = (a: number, b: number): [number, number] => [f.x + a * k - b * s, f.y + a * s + b * k];
  switch (f.kind) {
    case 'wall': return [{ away, draw: () => v.box(f, 0, floor.outdoor ? 200 : CEILING, light.wall) }];
    case 'bar': {
      const steps = Math.floor(f.w / 23);
      const behind = behindBar(floor, f);
      // Whoever works there comes to them when they sit at the bar.
      const [mx, my] = [room.chair.x - f.x, room.chair.y - f.y];
      const across = room.chair.table.shape === 'stool' ? mx * k + my * s + (random() < 0.5 ? -52 : 52) : f.w * (random() - 0.5) * 0.6;
      const staff = on(Math.max(-f.w / 2 + 20, Math.min(f.w / 2 - 20, across)), behind.side * (f.h / 2 + 24));
      return [
        ...(behind.free ? [{ away: v.distance(...staff), draw: () => person(v, staff[0], staff[1], 0, f.rot + (behind.side < 0 ? 180 : 0), f.id, light, true) }] : []),
        { away, draw: () => {
          v.box(f, 0, 106, dim('#5d3266'));
          v.box({ ...f, w: f.w + 14, h: f.h + 14 }, 106, 112, dim('#c98d4f'), dim('#dba468'));
          for (let i = 0; i < steps; i++) {
            // The bottles stand on the shelves when there is a wall for those.
            if (random() < (behind.wall === null ? 0.3 : 0.88)) continue;
            const [x, y] = on(-f.w / 2 + 14 + i * 23, behind.side * f.h * 0.28);
            const [ink, tall] = [dim(pick(BOTTLES, random)), 20 + random() * 12];
            v.line([x, y, 112], [x, y, 112 + tall], ink, 7);
            v.line([x, y, 112 + tall], [x, y, 122 + tall], ink, 2.6);
          }
        } },
      ];
    }
    case 'kitchen': return [{ away, draw: () => {
      v.box(f, 0, 236, dim('#cdbfc4'), dim('#e6dade'));
      const all = v.corners(f);
      all.forEach(([ax, ay], i) => {
        const [bx, by] = all[(i + 1) % 4]!;
        const long = Math.hypot(bx - ax, by - ay);
        if (long < 90 || (by - ay) * (v.eye[0] - ax) + (ax - bx) * (v.eye[1] - ay) <= 0) return;
        const p = (t: number, z: number): P3 => [ax + (bx - ax) * t, ay + (by - ay) * t, z];
        const edge = 24 / long;
        v.shape([p(edge, 104), p(1 - edge, 104), p(1 - edge, 190), p(edge, 190)], '#f7bd76');
        v.shape([p(edge, 104), p(1 - edge, 104), p(1 - edge, 122), p(edge, 122)], '#e08a3c');
        const cooks = Math.max(1, Math.floor(long / 110));
        if (!v.path([p(edge, 107), p(1 - edge, 107), p(1 - edge, 190), p(edge, 190)])) return;
        v.c.save();
        v.c.clip();
        for (let n = 0; n < cooks; n++) {
          // Behind the counter, so half a metre further than the opening.
          const [x, y] = p((n + 0.5) / cooks, 0);
          const deep = 55 / (Math.hypot(f.x - x, f.y - y) || 1);
          const at = v.at([x + (f.x - x) * Math.min(0.9, deep), y + (f.y - y) * Math.min(0.9, deep), 158]);
          if (!at) continue;
          // A cook in a white hat, from the counter up.
          v.c.fillStyle = '#ffffff';
          v.c.beginPath();
          v.c.ellipse(at.x, at.y + 30 * at.k, 17 * at.k, 20 * at.k, 0, Math.PI, 0);
          v.c.fill();
          v.c.fillStyle = pick(SKINS, random);
          v.c.beginPath();
          v.c.ellipse(at.x, at.y, 8.5 * at.k, 10 * at.k, 0, 0, Math.PI * 2);
          v.c.fill();
          v.c.fillStyle = '#ffffff';
          v.c.beginPath();
          v.c.roundRect(at.x - 8.5 * at.k, at.y - 24 * at.k, 17 * at.k, 18 * at.k, 5 * at.k);
          v.c.fill();
        }
        v.c.restore();
        v.shape([p(edge / 2, 100), p(1 - edge / 2, 100), p(1 - edge / 2, 107), p(edge / 2, 107)], dim('#fff8f0'));
      });
      v.glow([f.x, f.y, 150], 240, '#ff9f3d', light.dark * 0.28);
    } }];
    case 'stage': return [{ away, draw: () => {
      v.box(f, 0, 28, dim('#54295d'), dim('#c98d4f'));
      const [px, py] = on(-f.w / 4, 0);
      v.box({ x: px, y: py, w: 120, h: 60, rot: f.rot }, 28, 128, dim('#2a1030'), dim('#47204f'));
      const [mx, my] = on(f.w / 4, 0);
      v.line([mx, my, 28], [mx, my, 172], dim('#6b4774'), 2);
      v.line([mx, my, 172], [mx, my, 184], dim('#2a1030'), 7);
      v.glow([f.x, f.y, 150], 260, '#ff6f8b', light.dark * 0.35);
    } }];
    case 'plant': return [{ away, draw: () => {
      v.solid(v.round(f.x, f.y, 15), 0, 32, dim('#b5654a'));
      const p = v.at([f.x, f.y, 32]);
      if (!p) return;
      const { c } = v;
      for (const [i, a] of [-78, 78, -52, 52, -26, 26, 0].entries()) {
        c.save();
        c.translate(p.x, p.y);
        c.rotate(a * RAD);
        c.fillStyle = dim(i % 2 ? '#6d9a3a' : '#527a2b');
        c.beginPath();
        const long = (a === 0 ? 86 : 78 - Math.abs(a) * 0.2) * p.k;
        c.moveTo(0, 0);
        c.quadraticCurveTo(-15 * p.k, -long * 0.6, 0, -long);
        c.quadraticCurveTo(15 * p.k, -long * 0.6, 0, 0);
        c.fill();
        c.restore();
      }
    } }];
    case 'stairs': return Array.from({ length: 6 }, (_, i): Thing => {
      const [x, y] = on(0, f.h / 2 - ((i + 0.5) * f.h) / 6);
      const step = { x, y, w: f.w, h: f.h / 6, rot: f.rot };
      return { away: v.distanceTo(step), draw: () => v.box(step, 0, (i + 1) * 26, dim('#b98a62'), dim('#dba468')) };
    });
    case 'wc': return [{ away, draw: () => {
      v.box(f, 0, floor.outdoor ? 230 : CEILING, light.panel);
      const all = v.corners({ ...f, w: f.w + 1, h: f.h + 1 });
      all.forEach(([ax, ay], i) => {
        const [bx, by] = all[(i + 1) % 4]!;
        if ((by - ay) * (v.eye[0] - ax) + (ax - bx) * (v.eye[1] - ay) <= 0) return;
        const p = (t: number, z: number): P3 => [ax + (bx - ax) * t, ay + (by - ay) * t, z];
        const half = 38 / Math.hypot(bx - ax, by - ay);
        v.shape([p(0.5 - half, 0), p(0.5 + half, 0), p(0.5 + half, 204), p(0.5 - half, 204)], dim('#c98d4f'));
      });
    } }];
    case 'fire': return [{ away, draw: () => {
      v.box(f, 0, 122, dim('#a5686a'), dim('#c98d8a'));
      const all = v.corners({ ...f, w: f.w + 1, h: f.h + 1 });
      all.forEach(([ax, ay], i) => {
        const [bx, by] = all[(i + 1) % 4]!;
        if (Math.hypot(bx - ax, by - ay) < 60 || (by - ay) * (v.eye[0] - ax) + (ax - bx) * (v.eye[1] - ay) <= 0) return;
        const p = (t: number, z: number): P3 => [ax + (bx - ax) * t, ay + (by - ay) * t, z];
        v.shape([p(0.2, 8), p(0.8, 8), p(0.8, 78), p(0.2, 78)], '#38193e');
        v.shape([p(0.28, 10), p(0.72, 10), p(0.66, 34), p(0.58, 26), p(0.5, 62), p(0.42, 30), p(0.34, 42)], '#ff8a3c');
        v.shape([p(0.38, 10), p(0.62, 10), p(0.56, 24), p(0.5, 40), p(0.44, 24)], '#ffd98a');
      });
      v.glow([f.x, f.y, 35], 200, '#ff8a3c', 0.35 + light.dark * 0.4);
    } }];
    case 'rail': return [{ away: away + 2, draw: () => {
      const n = Math.max(2, Math.round(f.w / 110));
      for (let i = 0; i <= n; i++) {
        const [x, y] = on((i / n - 0.5) * f.w, 0);
        v.line([x, y, 0], [x, y, 92], dim('#54295d'), 4);
      }
      for (const z of [46, 92]) v.line([...on(-f.w / 2, 0), z], [...on(f.w / 2, 0), z], dim('#54295d'), z === 92 ? 5 : 2.5);
    } }];
    case 'window': case 'door': case 'water': return [];
  }
}

/** The windows and doors of a room are in its walls, so they come right after those. */
function openings(v: View, floor: Floor, light: Light): void {
  for (const f of floor.fixtures) {
    if (f.kind !== 'window' && f.kind !== 'door') continue;
    const flat = f.rot % 180 === 0;
    // A finger's breadth into the room.
    const [x, y] = flat ? [f.x, f.y < floor.height / 2 ? 1 : floor.height - 1] : [f.x < floor.width / 2 ? 1 : floor.width - 1, f.y];
    const p = (a: number, z: number): P3 => (flat ? [x + a, y, z] : [x, y + a, z]);
    const half = f.w / 2;
    if (f.kind === 'door') {
      v.shape([p(-half - 6, 0), p(half + 6, 0), p(half + 6, 216), p(-half - 6, 216)], darker(light.panel, 0.25));
      v.shape([p(-half, 0), p(half, 0), p(half, 210), p(-half, 210)], darker('#c98d4f', light.dark * 0.3));
      v.shape([p(-half + 14, 100), p(half - 14, 100), p(half - 14, 196), p(-half + 14, 196)], mix(light.sky[0], light.sky[1], 0.6));
      v.disc(...p(half - 9, 96), 2.4, '#ffb04f');
      continue;
    }
    v.shape([p(-half - 7, 72), p(half + 7, 72), p(half + 7, 238), p(-half - 7, 238)], darker('#fff8f0', light.dark * 0.35));
    const [low, high] = [v.at(p(0, 80)), v.at(p(0, 230))];
    let sky: Ink | CanvasGradient = mix(light.sky[0], light.sky[1], 0.5);
    if (low && high) {
      const g = v.c.createLinearGradient(0, high.y, 0, low.y);
      g.addColorStop(0, light.sky[0]);
      g.addColorStop(1, light.sky[1]);
      sky = g;
    }
    const glassShape = [p(-half, 80), p(half, 80), p(half, 230), p(-half, 230)];
    v.shape(glassShape, sky);
    // The houses across the street, seen through the glass.
    if (v.path(glassShape)) {
      v.c.save();
      v.c.clip();
      const out = flat ? (f.y < floor.height / 2 ? -1 : 1) : f.x < floor.width / 2 ? -1 : 1;
      const street = (a: number, z: number): P3 => (flat ? [x + a, y + out * 900, z] : [x + out * 900, y + a, z]);
      const random = seeded(f.id);
      for (let a = -2400; a < 2400;) {
        const [wide, tall] = [380 + random() * 240, 560 + random() * 420];
        gable(v, (b, z) => street(a + b, z), wide, tall, random, light);
        a += wide;
      }
      v.c.restore();
    }
    const frame = darker('#fff8f0', light.dark * 0.35);
    for (let a = -half; a <= half + 1; a += (half * 2) / Math.max(2, Math.round(f.w / 80))) v.line(p(a, 80), p(a, 230), frame, 4);
    v.line(p(-half, 190), p(half, 190), frame, 4);
    v.shape([p(-half - 10, 68), p(half + 10, 68), p(half + 10, 76), p(-half - 10, 76)], darker('#fff8f0', light.dark * 0.35 + 0.1));
  }
}

/** The front of a Dutch house, with a roof that ends in steps, a bell or a point. */
function gable(v: View, p: (across: number, z: number) => P3, wide: number, tall: number, random: () => number, light: Light, base = 0): void {
  const ink = mix(light.house, pick(['#ffb04f', '#c8193c', '#fbeedd', '#7b4f83', '#54295d'], random), 0.22);
  const kind = random();
  const roof: P3[] = kind < 0.35
    ? [p(wide, tall), p(wide * 0.8, tall), p(wide * 0.8, tall + 70), p(wide * 0.64, tall + 70), p(wide * 0.64, tall + 140), p(wide * 0.36, tall + 140), p(wide * 0.36, tall + 70), p(wide * 0.2, tall + 70), p(wide * 0.2, tall), p(0, tall)]
    : kind < 0.7 ? [p(wide, tall), p(wide * 0.72, tall + 60), p(wide * 0.64, tall + 150), p(wide * 0.36, tall + 150), p(wide * 0.28, tall + 60), p(0, tall)]
      : [p(wide, tall), p(wide / 2, tall + 190), p(0, tall)];
  v.shape([p(0, base), p(wide, base), ...roof], ink);
  const floors = Math.floor((tall - 260) / 190);
  for (let i = 0; i < floors; i++) {
    for (const a of [0.2, 0.5, 0.8]) {
      const z = 270 + i * 190;
      if (z < base) continue;
      const lit = light.dark > 0.3 && random() < 0.55;
      v.shape([p(wide * a - 32, z), p(wide * a + 32, z), p(wide * a + 32, z + 115), p(wide * a - 32, z + 115)], lit ? '#ffc76f' : light.dark > 0.3 ? darker(ink, 0.35) : lighter(ink, 0.5));
    }
  }
}

/** How wide the water is, with houses on the other side. */
const ACROSS = 5200;

/** Outside: the sky, the sun where it stands at that hour, the street and the houses around it. */
function outside(v: View, room: Room, light: Light): void {
  const { floor, sun } = room;
  const { c, w, h } = v;
  const line = v.at([v.eye[0] + Math.sin(0) * 1, v.eye[1] - 1e6, v.eye[2]]);
  const horizon = line?.y ?? h * 0.42;
  const g = c.createLinearGradient(0, horizon - h * 0.75, 0, horizon);
  g.addColorStop(0, light.sky[0]);
  g.addColorStop(1, light.sky[1]);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  if (sun && sun.altitude > -1 && floor.north !== undefined) {
    const to = towardsSun(floor, sun);
    const up = Math.tan(Math.min(80, sun.altitude) * RAD);
    const spot: P3 = [v.eye[0] + to.x * 9000, v.eye[1] + to.y * 9000, v.eye[2] + up * 9000];
    v.glow(spot, 5200, '#ffb04f', 0.9);
    const s = v.at(spot);
    if (s) {
      c.fillStyle = '#fff6df';
      c.beginPath();
      c.arc(s.x, s.y, 300 * s.k, 0, Math.PI * 2);
      c.fill();
    }
  }
  const [W, H, F] = [floor.width, floor.height, 9000];
  const down = room.high ? -1150 : 0;
  v.shape([[-F, -F, down], [W + F, -F, down], [W + F, H + F, down], [-F, H + F, down]], darker(light.stone, 0.12));
  // Water starts where the owner drew it, and goes on to the other side.
  for (const f of floor.fixtures) {
    if (f.kind !== 'water') continue;
    const ink = mix(light.sky[1], '#8e6fae', 0.55);
    const beyond = f.y > H / 2 ? H + ACROSS : -ACROSS;
    const edge = f.y > H / 2 ? f.y - f.h / 2 : f.y + f.h / 2;
    v.shape([[-F, edge, 0], [W + F, edge, 0], [W + F, beyond, 0], [-F, beyond, 0]], ink);
    const random = seeded(f.id);
    for (let i = 0; i < 90; i++) {
      const [x, y] = [-ACROSS + random() * (W + 2 * ACROSS), edge + (beyond - edge) * random()];
      v.line([x, y, 1], [x + 90 + random() * 260, y, 1], lighter(ink, 0.45), 9);
    }
  }
  const sides = houseSides(floor);
  const random = seeded(floor.id);
  const water = floor.fixtures.filter((f) => f.kind === 'water').map((f) => (f.y > H / 2 ? 'bottom' : 'top'));
  const far = 1500;
  const up = water.includes('top') ? ACROSS : far;
  const under = water.includes('bottom') ? ACROSS : far;
  // The houses beside it stop at the quay.
  const [first, last] = [water.includes('top') ? 0 : -far, water.includes('bottom') ? H : H + far];
  const rows: { side: 'top' | 'right' | 'bottom' | 'left'; at: (a: number, z: number) => P3; long: number }[] = [
    { side: 'top', at: (a, z) => [a - up, -up, z], long: W + up * 2 }, { side: 'right', at: (a, z) => [W + far, first + a, z], long: last - first },
    { side: 'bottom', at: (a, z) => [a - under, H + under, z], long: W + under * 2 }, { side: 'left', at: (a, z) => [-far, first + a, z], long: last - first },
  ];
  for (const row of rows) {
    for (let a = 0; a < row.long;) {
      const [wide, tall] = [Math.min(430 + random() * 260, row.long - a), (room.high ? 60 : 850) + random() * (room.high ? 380 : 420)];
      gable(v, (b, z) => row.at(a + b, z), wide, tall, random, light, room.high ? down : 0);
      a += wide;
    }
  }
  v.shape([[0, 0, 0], [W, 0, 0], [W, H, 0], [0, H, 0]], light.stone);
  for (let x = 60; x < W; x += 60) v.line([x, 0, 0], [x, H, 0], darker(light.stone, 0.12), 1.4);
  for (let y = 60; y < H; y += 60) v.line([0, y, 0], [W, y, 0], darker(light.stone, 0.12), 1.4);
  // The place itself, on the side of the terrace where its door is.
  const front = mix(light.house, light.wall, 0.45);
  const EDGE = { top: [[0, 0], [W, 0]], right: [[W, 0], [W, H]], bottom: [[W, H], [0, H]], left: [[0, H], [0, 0]] } as const;
  if (!room.high) for (const s of sides) v.shape([[...EDGE[s][0], 0], [...EDGE[s][1], 0], [...EDGE[s][1], 620], [...EDGE[s][0], 620]], front);
}

function inside(v: View, room: Room, light: Light): void {
  const { width: W, height: H } = room.floor;
  v.shape([[0, 0, CEILING], [W, 0, CEILING], [W, H, CEILING], [0, H, CEILING]], light.ceiling);
  v.shape([[0, 0, 0], [W, 0, 0], [W, H, 0], [0, H, 0]], light.floor);
  for (let y = 24; y < H; y += 24) v.line([0, y, 0], [W, y, 0], light.plank, 1.2);
  const walls: [readonly [number, number], readonly [number, number], number][] = [[[0, 0], [W, 0], 0], [[W, 0], [W, H], 0.07], [[W, H], [0, H], 0], [[0, H], [0, 0], 0.07]];
  for (const [[ax, ay], [bx, by], shade] of walls) {
    v.shape([[ax, ay, 0], [bx, by, 0], [bx, by, CEILING], [ax, ay, CEILING]], darker(light.wall, shade));
    v.shape([[ax, ay, 0], [bx, by, 0], [bx, by, 96], [ax, ay, 96]], darker(light.panel, shade));
    v.line([ax, ay, 96], [bx, by, 96], darker('#c98d4f', light.dark * 0.3), 5);
  }
}

export function lightAt({ floor, sun, bar }: Pick<Room, 'floor' | 'sun' | 'bar'>): 'day' | 'dusk' | 'evening' | 'night' {
  const up = sun?.altitude ?? 20;
  if (up > 4) return bar && !floor.outdoor ? 'night' : 'day';
  if (up > -6) return bar && !floor.outdoor ? 'night' : 'dusk';
  return bar ? 'night' : 'evening';
}

/** Draws the room as it is from that chair. */
export function drawView(c: CanvasRenderingContext2D, w: number, h: number, room: Room): void {
  const light = { day: DAY, dusk: DUSK, evening: EVENING, night: NIGHT }[lightAt(room)];
  const { chair: me, floor } = room;
  // Somebody who sits leans a little over the table.
  const lean = 6;
  const eye: P3 = [me.x + Math.sin(me.facing * RAD) * lean, me.y - Math.cos(me.facing * RAD) * lean, me.table.shape === 'stool' ? 148 : 122];
  const v = new View(c, w, h, eye, me.facing + room.turn, Math.max(w * 0.62, h * 0.78), 9);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (floor.outdoor) outside(v, room, light);
  else inside(v, room, light);
  openings(v, floor, light);
  shelves(v, floor, light);
  const things = [...floor.fixtures.flatMap((f) => fixtureThings(v, f, room, light)), ...floor.tables.flatMap((t) => tableThings(v, t, room, light))];
  for (const thing of things.sort((a, b) => b.away - a.away)) thing.draw();
  if (light.dark) {
    // The light is on the tables, and the corners of a room stay dark.
    const g = c.createRadialGradient(w / 2, h * 0.58, Math.min(w, h) * 0.3, w / 2, h * 0.58, Math.max(w, h) * 0.75);
    g.addColorStop(0, '#1d0a2400');
    g.addColorStop(1, alpha('#1d0a24', 0.5 * light.dark));
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  }
}
