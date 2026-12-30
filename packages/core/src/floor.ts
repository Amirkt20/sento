import type { Floor, FloorFixture, FloorTable, FixtureKind, JoinedTables, Reservation } from './types.ts';

export interface Point {
  x: number;
  y: number;
}

export interface Seat extends Point {
  /** Direction the guest faces, in degrees. 0 is up the plan. */
  facing: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

function turn(p: Point, deg: number): Point {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

const CHAIR_GAP = 24;

function along(count: number, length: number): number[] {
  return Array.from({ length: count }, (_, i) => ((i + 0.5) / count - 0.5) * length);
}

/** Where people sit, relative to the table's centre and before the table is rotated. */
export function seatsOf(table: Pick<FloorTable, 'shape' | 'w' | 'h' | 'seats'>): Seat[] {
  const { shape, w, h, seats: n } = table;
  const top = (x: number): Seat => ({ x, y: -h / 2 - CHAIR_GAP, facing: 180 });
  const bottom = (x: number): Seat => ({ x, y: h / 2 + CHAIR_GAP, facing: 0 });
  const left = (y: number): Seat => ({ x: -w / 2 - CHAIR_GAP, y, facing: 90 });
  const right = (y: number): Seat => ({ x: w / 2 + CHAIR_GAP, y, facing: 270 });

  if (shape === 'stool') return along(n, n * 62).map((x) => ({ x, y: 0, facing: 0 }));
  if (shape === 'round') {
    const r = w / 2 + CHAIR_GAP;
    return Array.from({ length: n }, (_, i) => {
      const deg = (360 / n) * i + (n === 2 ? 90 : 0);
      return { x: r * Math.sin(rad(deg)), y: -r * Math.cos(rad(deg)), facing: (deg + 180) % 360 };
    });
  }
  if (shape === 'booth') {
    if (n < 4) return along(n, w).map(top);
    return [left(0), ...along(n - 2, w).map(top), right(0)];
  }
  if (shape === 'square') {
    const sides = [bottom, top, left, right];
    if (n <= 2) return [left(0), right(0)].slice(0, n);
    return Array.from({ length: Math.min(n, 4) }, (_, i) => sides[i]!(0));
  }
  const ends = n % 2 === 1 ? 1 : n >= 8 ? 2 : 0;
  const side = (n - ends) / 2;
  return [
    ...along(side, w).map(top),
    ...along(side, w).map(bottom),
    ...[left(0), right(0)].slice(0, ends),
  ];
}

export function seatsOnPlan(table: FloorTable): Seat[] {
  return seatsOf(table).map((s) => {
    const p = turn(s, table.rot);
    return { x: table.x + p.x, y: table.y + p.y, facing: (s.facing + table.rot) % 360 };
  });
}

type Box = Pick<FloorTable, 'x' | 'y' | 'w' | 'h' | 'rot'>;

export function corners(item: Box): Point[] {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const p = turn({ x: (sx! * item.w) / 2, y: (sy! * item.h) / 2 }, item.rot);
    return { x: item.x + p.x, y: item.y + p.y };
  });
}

/** Separating axis test for two rotated rectangles. `slack` lets neighbours touch. */
export function collide(a: Box, b: Box, slack = 4): boolean {
  const [pa, pb] = [corners(a), corners(b)];
  for (const poly of [pa, pb]) {
    for (let i = 0; i < 2; i++) {
      const p = poly[i]!;
      const q = poly[i + 1]!;
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const axis = { x: -(q.y - p.y) / len, y: (q.x - p.x) / len };
      const span = (pts: Point[]) => {
        const d = pts.map((v) => v.x * axis.x + v.y * axis.y);
        return [Math.min(...d), Math.max(...d)] as const;
      };
      const [a0, a1] = span(pa);
      const [b0, b1] = span(pb);
      if (a1 - slack <= b0 || b1 - slack <= a0) return false;
    }
  }
  return true;
}

/** Shortest distance from a point to a rotated rectangle; 0 inside it. */
function distanceTo(item: Box, p: Point): number {
  const local = turn({ x: p.x - item.x, y: p.y - item.y }, -item.rot);
  return Math.hypot(Math.max(0, Math.abs(local.x) - item.w / 2), Math.max(0, Math.abs(local.y) - item.h / 2));
}

// How loud a thing is, and how far (cm) the sound carries before it fades.
const SOUND: Partial<Record<FixtureKind, readonly [level: number, reach: number]>> = {
  stage: [1.7, 420],
  bar: [0.9, 230],
  kitchen: [0.8, 200],
  door: [0.45, 160],
  wc: [0.35, 120],
  stairs: [0.25, 130],
};

export type Ambience = 'quiet' | 'gentle' | 'lively';

export interface TableAmbience {
  /** 0 is a library, 1 is beside the drummer. */
  sound: number;
  ambience: Ambience;
  byWindow: boolean;
}

/** Owners never fill this in: it follows from where the table stands on the plan. */
export function ambienceOf(floor: Floor, table: FloorTable): TableAmbience {
  let total = 0;
  let byWindow = table.features.includes('window');
  for (const f of floor.fixtures) {
    const d = distanceTo(f, table);
    const sound = SOUND[f.kind];
    if (sound) total += sound[0] * Math.exp(-d / sound[1]);
    if (f.kind === 'window' && d < Math.max(table.w, table.h) / 2 + 80) byWindow = true;
  }
  const sound = 1 - Math.exp(-total);
  return { sound, ambience: sound < 0.3 ? 'quiet' : sound < 0.52 ? 'gentle' : 'lively', byWindow };
}

export type FloorIssue =
  | { kind: 'overlap'; a: string; b: string }
  | { kind: 'outside'; label: string }
  | { kind: 'same_label'; label: string }
  | { kind: 'no_seats'; label: string }
  | { kind: 'joined'; label: string }
  | { kind: 'no_tables' };

const SOLID: readonly FixtureKind[] = ['wall', 'water', 'bar', 'kitchen', 'stage', 'plant', 'stairs', 'wc', 'fire'];

/** Problems that would confuse guests. A plan with any of these cannot be published. */
export function checkFloors(floors: readonly Floor[]): FloorIssue[] {
  const issues: FloorIssue[] = [];
  const labels = new Set<string>();
  for (const floor of floors) {
    floor.tables.forEach((t, i) => {
      if (labels.has(t.label)) issues.push({ kind: 'same_label', label: t.label });
      labels.add(t.label);
      if (t.seats < 1) issues.push({ kind: 'no_seats', label: t.label });
      if (corners(t).some((c) => c.x < 0 || c.y < 0 || c.x > floor.width || c.y > floor.height)) {
        issues.push({ kind: 'outside', label: t.label });
      }
      for (const other of floor.tables.slice(i + 1)) {
        if (collide(t, other)) issues.push({ kind: 'overlap', a: t.label, b: other.label });
      }
      for (const f of floor.fixtures) {
        if (SOLID.includes(f.kind) && collide(t, f, 8)) issues.push({ kind: 'overlap', a: t.label, b: f.kind });
      }
    });
    for (const j of floor.joined ?? []) {
      const one = asOneTable(floor, j);
      if (!one || j.minParty < 1 || j.minParty > j.seats) issues.push({ kind: 'joined', label: one?.label ?? '' });
    }
  }
  if (labels.size === 0) issues.push({ kind: 'no_tables' });
  return issues;
}

export function tablesOf(floors: readonly Floor[]): FloorTable[] {
  return floors.flatMap((f) => f.tables);
}

/** Which tables are gone when somebody has this one: itself, or the ones it stands for. */
export const partsOf = (table: Pick<FloorTable, 'id' | 'parts'>): readonly string[] => table.parts ?? [table.id];
/** The same for a booking. */
export const tablesFor = (r: Pick<Reservation, 'tableId' | 'parts'>): readonly string[] => r.parts ?? [r.tableId];
/** Who sits at one of these tables now, also when they stay longer than was planned and nothing says any more that it is theirs. */
export const stillAt = <R extends Pick<Reservation, 'id' | 'status' | 'tableId' | 'parts'>>(bookings: readonly R[], tables: readonly string[], but?: string): R | undefined =>
  bookings.find((r) => r.id !== but && r.status === 'seated' && tablesFor(r).some((t) => tables.includes(t)));

/** Tables that go together, as the one long table they are for a group. Null when one of them has left the plan. */
export function asOneTable(floor: Pick<Floor, 'tables'>, { id, tables, seats, minParty }: JoinedTables): FloorTable | null {
  const parts = floor.tables.filter((t) => tables.includes(t.id));
  if (parts.length < 2 || parts.length !== tables.length) return null;
  const middle = (pick: (t: FloorTable) => number) => parts.reduce((a, t) => a + pick(t), 0) / parts.length;
  const own = parts.flatMap((t) => t.depositOverride ?? []);
  return {
    id, parts: tables, label: parts.map((t) => t.label).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join('+'), shape: 'rect',
    x: middle((t) => t.x), y: middle((t) => t.y), w: Math.max(DEFAULT_SIZE.rect.w, Math.ceil(seats / 2) * 60), h: DEFAULT_SIZE.rect.h, rot: 0, seats, minParty,
    bookable: parts.every((t) => t.bookable), features: parts[0]!.features.filter((f) => parts.every((t) => t.features.includes(f))),
    depositOverride: own.length ? own.reduce((a, b) => a + b) : null,
  };
}

/** Tables no longer go together once one of them has left the plan. */
export function tidyJoined({ joined, ...floor }: Floor): Floor {
  const whole = joined?.filter((j) => j.tables.every((id) => floor.tables.some((t) => t.id === id)));
  return whole?.length ? { ...floor, joined: whole } : floor;
}

/** Everything that somebody can book: each table by itself, and the ones that go together. */
export function placesOf(floors: readonly Floor[]): FloorTable[] {
  return floors.flatMap((f) => [...f.tables, ...(f.joined ?? []).flatMap((j) => asOneTable(f, j) ?? [])]);
}

export function nextLabel(floors: readonly Floor[]): string {
  const used = new Set(tablesOf(floors).map((t) => t.label));
  let n = 1;
  while (used.has(String(n))) n++;
  return String(n);
}

export const DEFAULT_SIZE: Record<FloorTable['shape'], Pick<FloorTable, 'w' | 'h' | 'seats' | 'minParty'>> = {
  round: { w: 90, h: 90, seats: 4, minParty: 2 },
  square: { w: 75, h: 75, seats: 2, minParty: 1 },
  rect: { w: 180, h: 85, seats: 6, minParty: 4 },
  booth: { w: 130, h: 75, seats: 4, minParty: 2 },
  stool: { w: 40, h: 40, seats: 1, minParty: 1 },
};

export const FIXTURE_SIZE: Record<FixtureKind, Pick<FloorFixture, 'w' | 'h'>> = {
  wall: { w: 200, h: 14 },
  window: { w: 160, h: 14 },
  door: { w: 100, h: 14 },
  bar: { w: 300, h: 60 },
  kitchen: { w: 260, h: 120 },
  stage: { w: 220, h: 140 },
  plant: { w: 50, h: 50 },
  stairs: { w: 120, h: 200 },
  wc: { w: 130, h: 130 },
  fire: { w: 110, h: 50 },
  rail: { w: 200, h: 10 },
  water: { w: 400, h: 70 },
};
