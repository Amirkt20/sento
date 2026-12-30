import { seatsOnPlan, type Seat } from './floor.ts';
import type { Floor, FloorTable } from './types.ts';

// What is where, from a chair on the plan. For the drawing of the view, and for whoever cannot see that drawing.

export interface Chair extends Seat {
  table: FloorTable;
}
export type Direction = 'ahead' | 'left' | 'right' | 'behind';
/** What people like to know about, the nicest first. */
export const NOTABLE = ['window', 'water', 'stage', 'bar', 'kitchen', 'fire', 'door'] as const;
export type Notable = (typeof NOTABLE)[number];

const RAD = Math.PI / 180;
type Spot = { x: number; y: number };

/** The chairs of a table, or of all the tables that a group has. */
export const chairsAt = (tables: readonly FloorTable[]): Chair[] => tables.flatMap((table) => seatsOnPlan(table).map((s) => ({ ...s, table })));

/** The point of something that is closest to them. A bar or a quay is long, so its middle says little. */
function nearest(f: Spot & { w: number; h: number; rot: number }, to: Spot): Spot {
  const [dx, dy, s, k] = [to.x - f.x, to.y - f.y, Math.sin(f.rot * RAD), Math.cos(f.rot * RAD)];
  const a = Math.max(-f.w / 2, Math.min(f.w / 2, dx * k + dy * s));
  const b = Math.max(-f.h / 2, Math.min(f.h / 2, dy * k - dx * s));
  return { x: f.x + a * k - b * s, y: f.y + a * s + b * k };
}

/** The nearest window, bar and so on, and on which side of them it is when they look `turn` degrees away from their table. */
export function aroundChair(floor: Pick<Floor, 'fixtures'>, chair: Seat, turn = 0): { kind: Notable; side: Direction }[] {
  const far = (p: Spot) => Math.hypot(p.x - chair.x, p.y - chair.y);
  return NOTABLE.flatMap((kind) => {
    const p = floor.fixtures.filter((x) => x.kind === kind).map((x) => nearest(x, chair)).sort((a, b) => far(a) - far(b))[0];
    if (!p) return [];
    const angle = (((Math.atan2(p.x - chair.x, chair.y - p.y) / RAD - chair.facing - turn + 180) % 360) + 360) % 360 - 180;
    return [{ kind, side: Math.abs(angle) <= 50 ? 'ahead' as const : Math.abs(angle) >= 130 ? 'behind' as const : angle < 0 ? 'left' as const : 'right' as const }];
  });
}

/** How far they look before there is a wall. */
function roomAhead(floor: Pick<Floor, 'width' | 'height'>, s: Seat): number {
  const [dx, dy] = [Math.sin(s.facing * RAD), -Math.cos(s.facing * RAD)];
  return Math.min(dx > 0.01 ? (floor.width - s.x) / dx : dx < -0.01 ? -s.x / dx : Infinity, dy > 0.01 ? (floor.height - s.y) / dy : dy < -0.01 ? -s.y / dy : Infinity);
}

/** The best chair of a table: the one that looks at the water, or at the stage, or far into the room. */
export function bestChair(floor: Floor, chairs: readonly Chair[]): number {
  const worth = chairs.map((c) => {
    const ahead = aroundChair(floor, c).filter((x) => x.side === 'ahead').map((x) => x.kind);
    return Math.min(900, roomAhead(floor, c)) + (ahead.includes('water') ? 1200 : 0) + (ahead.includes('stage') ? 600 : 0);
  });
  return worth.reduce((best, x, i) => (x > worth[best]! + 20 ? i : best), 0);
}
