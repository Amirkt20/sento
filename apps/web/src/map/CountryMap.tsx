import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { LatLng, TownCount } from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';
import { Icon } from '../ui/Icon.tsx';
import { atlas, fromUnit, toUnit, UNIT_ZOOM, unitMetres, type XY } from './atlas.ts';
import { drawMap, makeTiles, readTheme, scaleOf, type View } from './draw.ts';

export interface Pin {
  id: string;
  at: LatLng;
  label: string;
  title: string;
  dim?: boolean;
}

/** Where the map looks: its middle, and how many metres from there to the nearest edge. */
export interface Look {
  at: LatLng;
  metres: number;
}

const NETHERLANDS = { west: 3.35, south: 50.74, east: 7.23, north: 53.56 };
const MAX_ZOOM = 17.5;
/** Further out than this, towns stand in for their places. */
const TOWNS_BELOW = 10.8;
const bubbleSize = (places: number) => Math.min(58, 28 + Math.sqrt(places) * 5);
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Set by the live app when there is a street map to lay under the pins. */
let tileServer: string | null = null;
export const setTileServer = (template: string | null) => { tileServer = template; };

/**
 * A map of the whole country, from the coast down to single streets. Drag to
 * move, pinch, scroll or double-tap to zoom; arrows, plus and minus work too.
 */
export function CountryMap({ home, people = [], pins = [], towns = [], selected, onPick, onTown, onDrop, onLook, focus, children }: {
  home?: LatLng | undefined;
  /** Where the others set off from. */
  people?: { at: LatLng; name: string }[];
  pins?: Pin[];
  /** How many places each town has, for when the pins would lie on top of each other. */
  towns?: TownCount[];
  selected?: string | null;
  onPick?: (id: string) => void;
  /** Somebody tapped the number of a town. The map flies there by itself. */
  onTown?: (town: TownCount) => void;
  /** When set, a tap moves the marker instead. */
  onDrop?: (at: LatLng) => void;
  /** When the map comes to rest somewhere else. */
  onLook?: (look: Look) => void;
  /** Where to look: one spot, or everything in a list. A new value flies there. Undefined leaves the map alone; it starts with the whole country. */
  focus?: { at: LatLng; zoom: number } | { points: LatLng[] } | null | undefined;
  children?: ReactNode;
}) {
  const t = useText();
  const f = useFormats();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const whole = useCallback((w: number, h: number): View => {
    const [a, b] = [toUnit({ lat: NETHERLANDS.north, lng: NETHERLANDS.west }), toUnit({ lat: NETHERLANDS.south, lng: NETHERLANDS.east })];
    const zoom = 14 + Math.log2(Math.min((w - 16) / (b.x - a.x), (h - 16) / (b.y - a.y)));
    return { at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, zoom };
  }, []);
  const [view, setView] = useState<View | null>(null);
  const now = useRef<View | null>(null);
  now.current = view;
  const flight = useRef(0);
  const looked = useRef(onLook);
  looked.current = onLook;
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const touched = useRef(false);

  // ── Size and the first view ──
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const limits = useMemo(() => {
    const [a, b] = [toUnit({ lat: NETHERLANDS.north, lng: NETHERLANDS.west }), toUnit({ lat: NETHERLANDS.south, lng: NETHERLANDS.east })];
    return { a, b, least: size.w ? whole(size.w, size.h).zoom - 0.4 : 6 };
  }, [size, whole]);
  const keep = useCallback((v: View): View => ({
    zoom: Math.min(MAX_ZOOM, Math.max(limits.least, v.zoom)),
    at: { x: Math.min(limits.b.x, Math.max(limits.a.x, v.at.x)), y: Math.min(limits.b.y, Math.max(limits.a.y, v.at.y)) },
  }), [limits]);

  const fly = useCallback((to: View) => {
    cancelAnimationFrame(flight.current);
    const from = now.current;
    if (!from || calm()) return setView(to);
    const began = performance.now();
    const far = Math.hypot(to.at.x - from.at.x, to.at.y - from.at.y) * scaleOf(Math.min(from.zoom, to.zoom));
    // A long way goes over the top: out first, then in again.
    const lift = Math.max(0, Math.log2(Math.max(1, far / 900)));
    const lasts = 450 + Math.min(700, far / 4 + lift * 120);
    const step = (at: number) => {
      const p = Math.min(1, (at - began) / lasts);
      const e = p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2;
      setView({ at: { x: from.at.x + (to.at.x - from.at.x) * e, y: from.at.y + (to.at.y - from.at.y) * e }, zoom: from.zoom + (to.zoom - from.zoom) * e - Math.sin(Math.PI * e) * lift });
      if (p < 1) flight.current = requestAnimationFrame(step);
    };
    flight.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => cancelAnimationFrame(flight.current), []);

  const fit = useCallback((points: LatLng[]): View => {
    const at = points.map(toUnit);
    const [xs, ys] = [at.map((p) => p.x), at.map((p) => p.y)];
    const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    // Pins stand on their point, so there is more to see above than below.
    const zoom = Math.min(14.4, UNIT_ZOOM + Math.log2(Math.min((size.w - 110) / Math.max(1, right - left), (size.h - 150) / Math.max(1, bottom - top))));
    return { at: { x: (left + right) / 2, y: (top + bottom) / 2 - 14 / scaleOf(zoom) }, zoom };
  }, [size]);
  const aim = JSON.stringify(focus ?? 'all');
  const aimed = useRef('');
  useEffect(() => {
    if (!size.w || aimed.current === aim || (focus === undefined && aimed.current)) return;
    const target = !focus ? whole(size.w, size.h) : keep('points' in focus ? fit(focus.points) : { at: toUnit(focus.at), zoom: focus.zoom });
    if (aimed.current) fly(target);
    else setView(target);
    aimed.current = aim;
  }, [aim, size, focus, fly, keep, whole, fit]);

  // ── Towns instead of pins when the map is far out ──
  const far = (view?.zoom ?? 0) < TOWNS_BELOW && towns.length > 0;
  /** Bubbles that would touch become one, named after the largest. Tapping such a one takes it apart. */
  const bubbles = useMemo(() => {
    if (!view || !far) return [];
    const k = scaleOf(view.zoom);
    const out: { town: string; at: LatLng; places: number; x: number; y: number; all: TownCount[] }[] = [];
    for (const c of [...towns].sort((a, b) => b.places - a.places)) {
      const u = toUnit(c.at);
      const near = out.find((o) => Math.hypot(o.x - u.x * k, o.y - u.y * k) < 44);
      if (near) {
        near.places += c.places;
        near.all.push(c);
      } else out.push({ ...c, x: u.x * k, y: u.y * k, all: [c] });
    }
    return out;
  }, [towns, view, far]);

  // ── Drawing ──
  const [more, setMore] = useState(0);
  useEffect(() => atlas.onMore(() => setMore((n) => n + 1)), []);
  const tiles = useMemo(() => (tileServer ? makeTiles(tileServer, () => setMore((n) => n + 1)) : null), []);
  useLayoutEffect(() => {
    const el = canvas.current!;
    if (!view || !size.w) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (el.width !== Math.round(size.w * dpr) || el.height !== Math.round(size.h * dpr)) {
      el.width = Math.round(size.w * dpr);
      el.height = Math.round(size.h * dpr);
    }
    const theme = readTheme(box.current!);
    const dark = getComputedStyle(box.current!).getPropertyValue('--map-dark').trim() === '1';
    drawMap(el.getContext('2d')!, atlas, view, { ...size, dpr }, theme, dark ? null : tiles, bubbles.map((b) => ({ name: b.town, at: toUnit(b.at), r: bubbleSize(b.places) / 2 })));
  });
  void more;

  // ── Telling the app where we ended up ──
  useEffect(() => {
    if (!view || !size.w || !touched.current) return;
    clearTimeout(rest.current);
    rest.current = setTimeout(() => {
      const at = fromUnit(view.at);
      looked.current?.({ at, metres: (Math.min(size.w, size.h) / 2 / scaleOf(view.zoom)) * unitMetres(at.lat) });
    }, 250);
    return () => clearTimeout(rest.current);
  }, [view, size]);

  // ── Hands ──
  const pointers = useRef(new Map<number, XY>());
  const moved = useRef(false);
  const zoomAt = useCallback((by: number, at?: XY) => {
    touched.current = true;
    cancelAnimationFrame(flight.current);
    setView((v) => {
      if (!v) return v;
      const zoom = Math.min(MAX_ZOOM, Math.max(limits.least, v.zoom + by));
      if (!at) return { ...v, zoom };
      // The spot under the finger stays under the finger.
      const [a, b] = [scaleOf(v.zoom), scaleOf(zoom)];
      const [dx, dy] = [at.x - size.w / 2, at.y - size.h / 2];
      return keep({ zoom, at: { x: v.at.x + dx / a - dx / b, y: v.at.y + dy / a - dy / b } });
    });
  }, [keep, limits.least, size]);
  /** Where on the map a pointer is. A frame around the app may be scaled, so go by the real rectangle. */
  const spot = useCallback((e: { clientX: number; clientY: number }): XY => {
    const r = box.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * size.w, y: ((e.clientY - r.top) / r.height) * size.h };
  }, [size]);

  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0028), spot(e));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt, spot]);

  const down = (e: ReactPointerEvent) => {
    if ((e.target as Element).closest('button, a')) return;
    pointers.current.set(e.pointerId, spot(e));
    if (pointers.current.size === 1) moved.current = false;
  };
  const move = (e: ReactPointerEvent) => {
    const before = pointers.current.get(e.pointerId);
    if (!before || !view) return;
    const at = spot(e);
    const other = [...pointers.current.entries()].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const [was, is] = [Math.hypot(before.x - other.x, before.y - other.y), Math.hypot(at.x - other.x, at.y - other.y)];
      moved.current = true;
      if (is > 10 && was > 10) zoomAt(Math.log2(is / was), { x: (at.x + other.x) / 2, y: (at.y + other.y) / 2 });
    } else {
      if (!moved.current && Math.hypot(at.x - before.x, at.y - before.y) < 5) return;
      moved.current = true;
      touched.current = true;
      cancelAnimationFrame(flight.current);
      box.current!.setPointerCapture?.(e.pointerId);
      setView((v) => v && keep({ ...v, at: { x: v.at.x - (at.x - before.x) / scaleOf(v.zoom), y: v.at.y - (at.y - before.y) / scaleOf(v.zoom) } }));
    }
    pointers.current.set(e.pointerId, at);
  };
  const up = (e: ReactPointerEvent) => pointers.current.delete(e.pointerId);
  const tap = (e: { clientX: number; clientY: number; target: EventTarget }) => {
    if (!onDrop || moved.current || !view || (e.target as Element).closest('button, a')) return;
    const p = spot(e);
    const k = scaleOf(view.zoom);
    onDrop(fromUnit({ x: view.at.x + (p.x - size.w / 2) / k, y: view.at.y + (p.y - size.h / 2) / k }));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || !view) return;
    const step = 80 / scaleOf(view.zoom);
    const go: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (go[e.key]) {
      touched.current = true;
      setView((v) => v && keep({ ...v, at: { x: v.at.x + go[e.key]![0], y: v.at.y + go[e.key]![1] } }));
    } else if (e.key === '+' || e.key === '=') zoomAt(0.7);
    else if (e.key === '-') zoomAt(-0.7);
    else if (e.key === 'Enter' && onDrop) onDrop(fromUnit(view.at));
    else return;
    e.preventDefault();
  };

  // ── What stands on the map ──
  const place = (at: LatLng) => {
    if (!view) return null;
    const u = toUnit(at);
    const k = scaleOf(view.zoom);
    const [x, y] = [(u.x - view.at.x) * k + size.w / 2, (u.y - view.at.y) * k + size.h / 2];
    return x < -30 || y < -10 || x > size.w + 30 || y > size.h + 40 ? null : { left: x, top: y };
  };
  const me = home && place(home);
  return (
    <div className="map" ref={box} tabIndex={0} role="application" aria-label={t('map.label')} data-drop={onDrop ? true : undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClick={tap} onKeyDown={keys}
      onDoubleClick={(e) => !onDrop && zoomAt(1, spot(e))}>
      <canvas ref={canvas} aria-hidden="true" />
      {me ? <span className="map-me" style={me} data-far={far || undefined}><span className="sr">{t('map.you')}</span></span> : null}
      {people.map((p) => {
        const s = place(p.at);
        return s ? <span key={`${p.name}${p.at.lat}`} className="map-friend" style={s} data-far={far || undefined}>{p.name}</span> : null;
      })}
      {far ? bubbles.map((b) => {
        const s = place(b.at);
        return s ? (
          <button key={b.town} type="button" className="map-town" style={{ ...s, width: bubbleSize(b.places), height: bubbleSize(b.places) }} aria-label={t('map.town', { town: b.town, n: b.places })}
            onClick={() => {
              touched.current = true;
              const to = keep(b.all.length > 1 ? fit(b.all.map((c) => c.at)) : { at: toUnit(b.at), zoom: 13 });
              fly(to);
              if (to.zoom >= TOWNS_BELOW) onTown?.(b.all[0]!);
            }}>{f.number(b.places)}</button>
        ) : null;
      }) : pins.map((p) => {
        const s = place(p.at);
        return s ? (
          <button key={p.id} type="button" className="map-pin" data-on={p.id === selected || undefined} data-dim={p.dim || undefined} style={s}
            onClick={() => onPick?.(p.id)} aria-label={p.title}>{p.label}</button>
        ) : null;
      })}
      <div className="map-zoom">
        <button type="button" onClick={() => zoomAt(0.9)} aria-label={t('map.in')}><Icon name="plus" /></button>
        <button type="button" onClick={() => zoomAt(-0.9)} aria-label={t('map.out')}><Icon name="minus" /></button>
      </div>
      <a className="map-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{t('map.credit')}</a>
      {children}
    </div>
  );
}
