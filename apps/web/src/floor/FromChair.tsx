import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { aroundChair, bestChair, chairsAt, partsOf, type Direction, type Floor, type FloorTable, type Sun, type Surface } from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';
import { calm } from '../ui/calm.ts';
import { Button, IconButton, Sheet } from '../ui/kit.tsx';
import { drawView, type Room } from './view.ts';

const SIDES: readonly Direction[] = ['ahead', 'left', 'right', 'behind'];

interface Props {
  floor: Floor;
  /** A table, or tables that go together. */
  table: FloorTable;
  surface: Surface;
  bar: boolean;
  high: boolean;
  sun: Sun | null;
  people: (table: FloorTable) => number;
  /** An owner who looks at the plan that they draw. */
  owner?: boolean;
  onClose: () => void;
}

/** The room as it is from the chair that they are about to book. Drag to look around. */
export default function FromChair({ floor, table, surface, bar, high, sun, people, owner, onClose }: Props) {
  const t = useText();
  const f = useFormats();
  const canvas = useRef<HTMLCanvasElement>(null);
  const chairs = useMemo(() => chairsAt(floor.tables.filter((x) => partsOf(table).includes(x.id))), [floor, table]);
  const [index, setIndex] = useState(() => bestChair(floor, chairs));
  const [turn, setTurn] = useState(() => (calm() ? 0 : -38));
  const drag = useRef<{ x: number; turn: number } | null>(null);
  const touched = useRef(false);
  const chair = chairs[index]!;
  const by = (degrees: number) => {
    touched.current = true;
    setTurn((now) => now + degrees);
  };

  // The newest view, for whoever draws next: a turn, or a sheet that gets another size.
  const room = useMemo<Room>(() => ({ floor, chair, turn, surface, bar, high, sun, people }), [floor, chair, turn, surface, bar, high, sun, people]);
  const pace = useRef({ room, last: 0, gap: 16, rest: 0 });
  const paint = useCallback(() => {
    const c = canvas.current;
    const pen = c?.getContext('2d');
    if (!c || !pen || !c.clientWidth) return;
    const p = pace.current;
    const now = performance.now();
    const moving = now - p.last < 200;
    if (moving) p.gap = p.gap * 0.8 + (now - p.last) * 0.2;
    p.last = now;
    // A slow phone draws a coarser picture while it moves, and a sharp one as soon as it stands still.
    const coarse = moving && p.gap > 30;
    const sharp = coarse ? 1 : Math.min(2, devicePixelRatio || 1);
    const [w, h] = [c.clientWidth, c.clientHeight];
    if (c.width !== Math.round(w * sharp)) [c.width, c.height] = [Math.round(w * sharp), Math.round(h * sharp)];
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    drawView(pen, w, h, p.room);
    clearTimeout(p.rest);
    if (coarse) p.rest = window.setTimeout(() => ((p.last = 0), paint()), 220);
  }, []);
  useEffect(() => {
    pace.current.room = room;
    const frame = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(frame);
  }, [room, paint]);
  useEffect(() => {
    const watch = new ResizeObserver(paint);
    if (canvas.current) watch.observe(canvas.current);
    return () => (watch.disconnect(), clearTimeout(pace.current.rest));
  }, [paint]);

  // They sit down and look up, until they take over.
  useEffect(() => {
    if (calm()) return;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const done = Math.min(1, (now - start) / 1500);
      if (touched.current) return;
      setTurn(-38 * (1 - done) ** 3);
      if (done < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);

  const seen = aroundChair(floor, chair, touched.current ? turn : 0);
  const words = SIDES.flatMap((side) => {
    const here = seen.filter((x) => x.side === side).map((x) => t(`view.${x.kind}`));
    return here.length ? [t(`view.${side}`, { what: f.list(here) })] : [];
  }).join(' ');
  const press = (e: PointerEvent<HTMLCanvasElement>) => {
    touched.current = true;
    drag.current = { x: e.clientX, turn };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const pull = (e: PointerEvent<HTMLCanvasElement>) => {
    if (drag.current) setTurn(drag.current.turn - ((e.clientX - drag.current.x) / e.currentTarget.clientWidth) * 78);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    by(e.key === 'ArrowLeft' ? -10 : 10);
  };
  return (
    <Sheet title={t(owner ? 'view.title_owner' : 'view.title')} onClose={onClose}>
      <div className="from-chair" onKeyDown={key}>
        <canvas ref={canvas} role="img" aria-label={t('view.label', { label: table.label })} aria-describedby="around-chair" onPointerDown={press} onPointerMove={pull} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)} />
        <IconButton icon="back" label={t('view.turn_left')} onClick={() => by(-35)} /><IconButton icon="next" label={t('view.turn_right')} onClick={() => by(35)} />
      </div>
      <p className="hint">{t(owner ? 'view.hint_owner' : 'view.hint')}</p>
      <p id="around-chair" className="around" aria-live="polite">{words}</p>
      {chairs.length > 1 ? <Button wide kind="soft" icon="chair" onClick={() => (setIndex((index + 1) % chairs.length), setTurn(0), touched.current = true)}>{t('view.chair', { n: index + 1, of: chairs.length })}</Button> : null}
    </Sheet>
  );
}
