import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { HOUSE, houseSides, inSun, seatsOf, towardsSun, type Floor, type FloorFixture, type FloorTable, type Sun, type TableState } from '@sento/core';

// The room from above, to scale, in centimetres. Guests pick a table on it,
// hosts run the evening on it, and owners draw it. Same drawing every time.

export type Look = TableState | 'yours' | 'due' | 'seated' | 'plain';

const deterministic = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Someone sitting down, from above: shoulders, then a head. */
function Person({ x, y, facing, seed }: { x: number; y: number; facing: number; seed: number }) {
  const tone = seed % 4;
  return (
    <g transform={`translate(${x} ${y}) rotate(${facing + 180})`} className={`person tone-${tone}`}>
      <rect x="-19" y="-10" width="38" height="20" rx="10" className="shoulders" />
      <circle r="10.5" cy="1" className="head" />
    </g>
  );
}

export function TableArt({ table, look, party = 0, label = true }: { table: FloorTable; look: Look; party?: number; label?: boolean }) {
  const seats = seatsOf(table);
  const seed = deterministic(table.id);
  const { w, h, shape } = table;
  const stool = shape === 'stool';
  return (
    <g transform={`rotate(${table.rot})`} className="table-art" data-look={look}>
      {shape === 'booth' ? (
        <path className="bench" d={`M${-w / 2 - 44} ${h / 2}V${-h / 2 - 22}a22 22 0 0 1 22-22H${w / 2 + 22}a22 22 0 0 1 22 22V${h / 2}H${w / 2 + 10}V${-h / 2 - 10}H${-w / 2 - 10}V${h / 2}Z`} />
      ) : seats.map((s, i) => stool
        ? <circle key={i} className="chair" cx={s.x} cy={s.y} r="21" />
        : <rect key={i} className="chair" x="-18" y="-15" width="36" height="30" rx="10" transform={`translate(${s.x} ${s.y}) rotate(${s.facing})`} />)}
      {!stool && (shape === 'round'
        ? <><circle className="top-shadow" r={w / 2} cx="3" cy="5" /><circle className="top" r={w / 2} /></>
        : <><rect className="top-shadow" x={-w / 2 + 3} y={-h / 2 + 5} width={w} height={h} rx="10" /><rect className="top" x={-w / 2} y={-h / 2} width={w} height={h} rx="10" /></>)}
      {seats.slice(0, party).map((s, i) => <Person key={i} x={s.x} y={s.y} facing={s.facing} seed={seed + i * 7} />)}
      {label ? (
        <text className={stool ? 'table-label loose' : 'table-label'} transform={`rotate(${-table.rot}) translate(0 ${stool ? (table.rot % 180 === 0 ? 40 : 0) : 0}) translate(${stool && table.rot % 180 !== 0 ? 40 : 0} 0)`} dy=".35em">
          {table.label}
        </text>
      ) : null}
    </g>
  );
}

/** Tables that go together: a band underneath that links them. */
export function Band({ tables, look }: { tables: readonly FloorTable[]; look: Look }) {
  const span = (all: number[]) => Math.max(...all) - Math.min(...all);
  const wide = span(tables.map((t) => t.x)) >= span(tables.map((t) => t.y));
  const line = [...tables].sort((a, b) => (wide ? a.x - b.x : a.y - b.y)).map((t) => `${t.x} ${t.y}`);
  return <path className="band" data-look={look} d={`M${line.join('L')}`} />;
}

const Burner = ({ x, y }: { x: number; y: number }) => <g transform={`translate(${x} ${y})`}><circle r="15" className="fx-dark" /><circle r="9" className="fx-ring" /></g>;

export function FixtureArt({ item, name }: { item: FloorFixture; name?: string }) {
  const { kind, w, h } = item;
  const box = <rect x={-w / 2} y={-h / 2} width={w} height={h} rx="6" className="fx" />;
  const text = name ? <text className="fx-name" transform={`rotate(${Math.abs(item.rot % 180) === 90 ? 0 : -item.rot})`} dy=".35em">{name}</text> : null;
  switch (kind) {
    case 'wall': return <rect x={-w / 2} y={-h / 2} width={w} height={h} className="fx-wall" />;
    case 'window': return <><rect x={-w / 2} y={-h / 2 - 3} width={w} height={h + 6} className="fx-pane" /><path d={`M${-w / 2} 0H${w / 2}M0 ${-h / 2 - 3}V${h / 2 + 3}`} className="fx-frame" /></>;
    case 'door': return <><rect x={-w / 2} y={-h / 2 - 4} width={w} height={h + 8} className="fx-gap" /><path d={`M${-w / 2} 0V${w * 0.62}A${w * 0.62} ${w * 0.62} 0 0 0 ${-w / 2 + w * 0.62} 0`} className="fx-swing" /></>;
    case 'rail': return <><rect x={-w / 2} y={-h / 2} width={w} height={h} rx={h / 2} className="fx-rail" />{Array.from({ length: Math.max(2, Math.round(w / 110)) }, (_, i, n = Math.max(2, Math.round(w / 110))) => <circle key={i} cx={-w / 2 + 8 + ((w - 16) * i) / (n - 1)} r={h * 0.9} className="fx-post" />)}</>;
    case 'water': return <><rect x={-w / 2} y={-h / 2} width={w} height={h} className="fx-water" />{[0.3, 0.68].map((y, r) => <path key={y} className="fx-wave" d={`M${-w / 2 + 14 + r * 26} ${-h / 2 + h * y}${'q13 -9 26 0t26 0'.repeat(Math.max(1, Math.floor((w - 60) / 104)))}`} strokeDasharray="52 34" />)}</>;
    case 'plant': return <g className="fx-plant"><circle r={w * 0.44} className="pot" />{[0, 51, 102, 154, 205, 257, 308].map((a) => <path key={a} d={`M0 0C${w * 0.22} ${-w * 0.16} ${w * 0.22} ${-w * 0.5} 0 ${-w * 0.66} ${-w * 0.22} ${-w * 0.5} ${-w * 0.22} ${-w * 0.16} 0 0Z`} transform={`rotate(${a})`} className={a % 2 ? 'leaf' : 'leaf light'} />)}</g>;
    case 'bar': return <>{box}<rect x={-w / 2 + 7} y={-h / 2 + 7} width={w - 14} height={h - 14} rx="4" className="fx-inlay" />{h >= 56 ? Array.from({ length: Math.floor(w / 58) }, (_, i) => <circle key={i} cx={-w / 2 + 32 + i * 58} cy={-h / 2 + 17} r="5" className="fx-bottle" />) : null}{text}</>;
    case 'kitchen': return <>{box}<g transform={`translate(${-w / 2 + 34} 0)`}><Burner x={0} y={-h / 5} /><Burner x={0} y={h / 5} /><Burner x={38} y={-h / 5} /><Burner x={38} y={h / 5} /></g>{text}</>;
    case 'stage': return <>{box}<path className="fx-piano" transform={`translate(${-w / 4} 4) scale(${Math.min(1, h / 150)})`} d="M-46 44V-8C-46-40-10-46 6-28 18-14 24-8 40-6 48-4 50 2 50 10V44Z" /><path className="fx-keys" transform={`translate(${-w / 4} 4) scale(${Math.min(1, h / 150)})`} d="M-46 34H50V44H-46Z" /><circle cx={w / 5} cy="0" r="9" className="fx-dark" /><path d={`M${w / 5} 9v22`} className="fx-frame" /></>;
    case 'stairs': return <>{box}<path d={Array.from({ length: Math.floor(h / 24) }, (_, i) => `M${-w / 2} ${-h / 2 + 24 * (i + 1)}H${w / 2}`).join('')} className="fx-frame" /></>;
    case 'fire': return <>{box}<path d="M-26 10C-30-6-14-8-12-20-2-12 0-8 2-14 12-6 24-2 22 10Z" className="fx-flame" /></>;
    case 'wc': return <>{box}{text}</>;
  }
}

/** Light falling in through each window, so people can see which tables are bright. */
function Daylight({ item }: { item: FloorFixture }) {
  const { w } = item;
  const inward = item.rot % 180 === 0 ? (item.y < 200 ? 1 : -1) : item.x < 200 ? -1 : 1;
  return <path transform={`translate(${item.x} ${item.y}) rotate(${item.rot})`} d={`M${-w / 2} 0H${w / 2}L${w / 2 + 50} ${inward * 190}H${-w / 2 - 50}Z`} className="daylight" />;
}

const poly = (points: [number, number][]) => `M${points.map((p) => p.map((n) => Math.round(n)).join(' ')).join('L')}Z`;

/** The real light at one moment: beams through the windows inside, the shadow of the house outside. */
function Sunlight({ floor, sun }: { floor: Floor; sun: Sun }) {
  const to = towardsSun(floor, sun);
  const slope = Math.tan((Math.max(1, sun.altitude) * Math.PI) / 180);
  const { width: W, height: H } = floor;
  if (floor.outdoor) {
    const sides = houseSides(floor);
    const long = Math.min(6000, HOUSE / slope);
    const [dx, dy] = [-to.x * long, -to.y * long];
    const EDGES = { top: [[0, 0], [W, 0]], right: [[W, 0], [W, H]], bottom: [[W, H], [0, H]], left: [[0, H], [0, 0]] } as const;
    const facing = { top: -to.y, right: to.x, bottom: to.y, left: -to.x };
    return <>{sides.filter((s) => facing[s] > 0).map((s) => {
      const [a, b] = EDGES[s];
      return <path key={s} className="shade" d={poly([[a[0], a[1]], [b[0], b[1]], [b[0] + dx, b[1] + dy], [a[0] + dx, a[1] + dy]])} />;
    })}</>;
  }
  const reach = Math.min(1400, 175 / slope);
  return <>{floor.fixtures.filter((f) => f.kind === 'window').map((f) => {
    const flat = f.rot % 180 === 0;
    const inward = flat ? (f.y < H / 2 ? 1 : -1) : f.x < W / 2 ? 1 : -1;
    if ((flat ? -to.y : -to.x) * inward <= 0.08) return null;
    const [a, b]: [[number, number], [number, number]] = flat ? [[f.x - f.w / 2, f.y], [f.x + f.w / 2, f.y]] : [[f.x, f.y - f.w / 2], [f.x, f.y + f.w / 2]];
    return <path key={f.id} className="sunbeam" d={poly([a, b, [b[0] - to.x * reach, b[1] - to.y * reach], [a[0] - to.x * reach, a[1] - to.y * reach]])} />;
  })}</>;
}

export function Room({ floor, children, fixtureName, onBackground, sun }: {
  floor: Floor; children?: ReactNode; fixtureName?: (kind: FloorFixture['kind']) => string | undefined; onBackground?: () => void;
  /** Where the sun stands. Without it the windows just look friendly, and after sunset nothing falls in. */
  sun?: Sun | null | undefined;
}) {
  const id = useId().replaceAll(':', '');
  const { width: W, height: H } = floor;
  return (
    <>
      <defs>
        <pattern id={`p${id}`} width="240" height="60" patternUnits="userSpaceOnUse">
          {floor.outdoor
            ? <path d="M0 30H240M0 60H240M60 0V30M180 0V30M0 30V60M120 30V60" className="floor-line" />
            : <path d="M0 20H240M0 40H240M0 60H240M70 0V20M190 20V40M30 40V60M150 40V60" className="floor-line" />}
        </pattern>
        <clipPath id={`c${id}`}><rect width={W} height={H} rx="10" /></clipPath>
      </defs>
      <rect width={W} height={H} rx="10" className={floor.outdoor ? 'floor-base outdoor' : 'floor-base'} onPointerDown={onBackground} />
      <rect width={W} height={H} rx="10" fill={`url(#p${id})`} pointerEvents="none" />
      <g clipPath={`url(#c${id})`} pointerEvents="none">{sun && sun.altitude <= 0 ? null : sun && floor.north !== undefined ? <Sunlight floor={floor} sun={sun} /> : floor.fixtures.filter((f) => f.kind === 'window').map((f) => <Daylight key={f.id} item={f} />)}</g>
      {floor.outdoor ? null : <rect width={W} height={H} rx="10" className="outer-wall" />}
      {floor.fixtures.map((f) => (
        <g key={f.id} transform={`translate(${f.x} ${f.y}) rotate(${f.rot})`} pointerEvents="none"><FixtureArt item={f} name={fixtureName?.(f.kind)} /></g>
      ))}
      {children}
    </>
  );
}

/** The area a finger can hit: the table and its chairs, never smaller than 44 px on a phone. */
export function hitBox(t: FloorTable): { x: number; y: number; w: number; h: number } {
  const seats = seatsOf(t);
  const xs = [-t.w / 2, t.w / 2, ...seats.map((s) => s.x - 20), ...seats.map((s) => s.x + 20)];
  const ys = [-t.h / 2, t.h / 2, ...seats.map((s) => s.y - 20), ...seats.map((s) => s.y + 20)];
  const x = Math.min(...xs, -55);
  const y = Math.min(...ys, -55);
  return { x, y, w: Math.max(...xs, 55) - x, h: Math.max(...ys, 55) - y };
}

/** A small sun beside a table that catches it. */
const SunMark = ({ x, y }: { x: number; y: number }) => (
  <g className="sun-mark" transform={`translate(${x} ${y})`} aria-hidden="true"><circle r="19" className="disc" /><circle r="7" /><path d="M0-13V-10M0 13V10M-13 0H-10M13 0H10M-9.2-9.2-7-7M9.2 9.2 7 7M-9.2 9.2-7 7M9.2-9.2 7-7" /></g>
);

/** A pill above a table, nudged sideways where the wall would cut it off. */
function Badge({ text, x, y, up, floor }: { text: string; x: number; y: number; up: number; floor: Floor }) {
  const half = text.length * 7.2 + 15;
  const dx = Math.min(floor.width - half - 12, Math.max(half + 12, x)) - x;
  const dy = Math.max(24, y - up) - y;
  return <g className="badge" transform={`translate(${dx} ${dy})`}><rect x={-half} y="-19" width={half * 2} height="38" rx="19" /><text dy=".35em">{text}</text></g>;
}

export interface FloorPlanProps {
  floor: Floor;
  look: (table: FloorTable) => Look;
  party?: (table: FloorTable) => number;
  selected?: string | readonly string[] | null | undefined;
  /** Tables that go together, and that somebody has or can have now. */
  bands?: readonly { tables: readonly string[]; look: Look }[] | undefined;
  onPick?: (table: FloorTable) => void;
  /** What a screen reader says for a table: number, seats, state. */
  describe: (table: FloorTable) => string;
  title: string;
  fixtureName?: (kind: FloorFixture['kind']) => string | undefined;
  /** 0 to 1 per table; draws a soft disc under it. */
  heat?: (table: FloorTable) => number | null;
  badge?: (table: FloorTable) => string | null;
  /** Draws the light as it falls at one moment, and marks the tables that catch it. */
  sun?: Sun | null | undefined;
}

export function FloorPlan({ floor, look, party, selected, bands, onPick, describe, title, fixtureName, heat, badge, sun }: FloorPlanProps) {
  const isOn = (t: FloorTable) => (typeof selected === 'string' ? selected === t.id : selected?.includes(t.id) ?? false);
  const pick = (t: FloorTable) => () => onPick?.(t);
  const key = (t: FloorTable) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPick?.(t);
    }
  };
  return (
    <svg className="floor-plan" viewBox={`-14 -14 ${floor.width + 28} ${floor.height + 28}`} role="group" aria-label={title}>
      <Room floor={floor} fixtureName={fixtureName} sun={sun}>
        {heat ? floor.tables.map((t) => {
          const v = heat(t);
          return v === null ? null : <circle key={t.id} cx={t.x} cy={t.y} r={56 + v * 72} className="heat" style={{ opacity: 0.06 + v ** 1.7 * 0.6 }} pointerEvents="none" />;
        }) : null}
        {bands?.map((b, i) => <Band key={i} look={b.look} tables={floor.tables.filter((t) => b.tables.includes(t.id))} />)}
        {/* From 1 up, for whoever goes through them one by one. */}
        {[...floor.tables].sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true })).map((t) => {
          const l = look(t);
          const b = hitBox(t);
          const note = badge?.(t);
          return (
            <g key={t.id} transform={`translate(${t.x} ${t.y})`} className="table" data-look={l} data-table={t.label} data-selected={isOn(t) || undefined}
              role={onPick ? 'button' : 'img'} tabIndex={onPick ? 0 : undefined} aria-pressed={onPick ? isOn(t) : undefined} aria-label={note ? `${describe(t)}, ${note}` : describe(t)}
              onClick={pick(t)} onKeyDown={key(t)}>
              <rect {...{ x: b.x, y: b.y, width: b.w, height: b.h }} rx="26" className="hit" transform={`rotate(${t.rot})`} />
              <TableArt table={t} look={l} party={party?.(t) ?? 0} />
              {sun && t.bookable && inSun(floor, t, sun) ? <SunMark x={t.w / 2 + 12} y={-t.h / 2 - 12} /> : null}
            </g>
          );
        })}
        {/* Above all tables, so that no neighbour covers them. What they say is part of the name of their table. */}
        <g aria-hidden="true">{badge ? floor.tables.map((t) => {
          const note = badge(t);
          return note ? <g key={t.id} transform={`translate(${t.x} ${t.y})`}><Badge text={note} x={t.x} y={t.y} up={(t.rot % 180 === 0 ? t.h : t.w) / 2 + 34} floor={floor} /></g> : null;
        }) : null}</g>
      </Room>
    </svg>
  );
}
