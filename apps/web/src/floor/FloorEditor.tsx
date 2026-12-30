import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  asOneTable, checkFloors, DEFAULT_SIZE, FIXTURE_SIZE, nextLabel, sunAt, TABLE_FEATURES, tidyJoined,
  toMajor, type Market, type FixtureKind, type Floor, type FloorFixture, type FloorIssue, type FloorTable, type JoinedTables, type LatLng, type Surface, type TableShape,
} from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chip, Field, IconButton, Segmented, Stepper, Switch } from '../ui/kit.tsx';
import { parseAmount } from '../venue/Tonight.tsx';
import { Band, FixtureArt, hitBox, Room, TableArt } from './FloorPlan.tsx';

/** Only loaded by an owner who wants to see it. */
const FromChair = lazy(() => import('./FromChair.tsx'));
const nobody = () => 0;

/** What a room looks like, apart from its plan. */
export interface Scene {
  bar: boolean;
  high: boolean;
  surface: Surface;
  location?: LatLng | undefined;
}

const GRID = 5;
const SHAPES: TableShape[] = ['round', 'square', 'rect', 'booth', 'stool'];
const FIXTURES: FixtureKind[] = ['wall', 'window', 'door', 'bar', 'kitchen', 'stage', 'plant', 'stairs', 'wc', 'fire', 'rail', 'water'];
const COMPASS = [0, 45, 90, 135, 180, 225, 270, 315] as const;
const snap = (n: number) => Math.round(n / GRID) * GRID;
const randomId = () => Math.random().toString(36).slice(2, 9);

type Item = FloorTable | FloorFixture;
const isTable = (i: Item): i is FloorTable => 'seats' in i;

interface History {
  past: Floor[][];
  now: Floor[];
  future: Floor[][];
}
type Act = { type: 'set'; floors: Floor[]; quiet?: boolean } | { type: 'undo' } | { type: 'redo' } | { type: 'load'; floors: Floor[] };

/** Dragging sets `quiet`, so one drag is one step to undo, not two hundred. */
function reduce(h: History, a: Act): History {
  switch (a.type) {
    case 'load': return { past: [], now: a.floors, future: [] };
    case 'set': return a.quiet ? { ...h, now: a.floors } : { past: [...h.past.slice(-60), h.now], now: a.floors, future: [] };
    case 'undo': return h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future] } : h;
    case 'redo': return h.future.length ? { past: [...h.past, h.now], now: h.future[0]!, future: h.future.slice(1) } : h;
  }
}

function issueLabels(issues: FloorIssue[]): Set<string> {
  return new Set(issues.flatMap((i) => (i.kind === 'overlap' ? [i.a, i.b] : 'label' in i ? [i.label] : [])));
}

/** Which tables a group can have together with this one. */
function Together({ floor, table, newId, onChange }: { floor: Floor; table: FloorTable; newId: () => string; onChange: (joined: JoinedTables[]) => void }) {
  const t = useText();
  const [mates, setMates] = useState<string[]>([]);
  const all = floor.joined ?? [];
  const away = (x: FloorTable) => Math.hypot(x.x - table.x, x.y - table.y);
  const near = floor.tables.filter((x) => x.id !== table.id).sort((a, b) => away(a) - away(b)).slice(0, 6);
  const chosen = floor.tables.filter((x) => x.id === table.id || mates.includes(x.id));
  const seats = chosen.reduce((n, x) => n + x.seats, 0);
  const next: JoinedTables = { id: '', tables: chosen.map((x) => x.id), seats, minParty: Math.min(seats, Math.max(...chosen.map((x) => x.seats)) + 1) };
  const label = asOneTable(floor, next)?.label ?? '';
  const known = all.some((j) => j.tables.length === chosen.length && chosen.every((x) => j.tables.includes(x.id)));
  const patch = (id: string, change: Partial<JoinedTables>) => onChange(all.map((j) => (j.id === id ? { ...j, ...change } : j)));
  return (
    <>
      <h4>{t('editor.together')}</h4><p className="hint">{t('editor.together_hint')}</p>
      {all.filter((j) => j.tables.includes(table.id)).map((j) => {
        const name = asOneTable(floor, j)?.label ?? '';
        return (
          <div className="joined" key={j.id} role="group" aria-label={t('table.name', { label: name })}><b>{t('table.name', { label: name })}</b>
            <div className="pair"><span>{t('editor.seats')}</span><Stepper label={t('editor.seats')} value={j.seats} min={2} max={40} onChange={(n) => patch(j.id, { seats: n, minParty: Math.min(j.minParty, n) })} /></div>
            <div className="pair"><span>{t('editor.min')}</span><Stepper label={t('editor.min')} value={j.minParty} max={j.seats} onChange={(minParty) => patch(j.id, { minParty })} /></div>
            <button type="button" className="text-link" onClick={() => onChange(all.filter((x) => x.id !== j.id))}>{t('editor.apart')}</button>
          </div>
        );
      })}
      <div className="chips" role="group" aria-label={t('editor.together')}>{near.sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true })).map((x) => <Chip key={x.id} on={mates.includes(x.id)} onClick={() => setMates(mates.includes(x.id) ? mates.filter((id) => id !== x.id) : [...mates, x.id])}>{x.label}</Chip>)}</div>
      {mates.length && !known ? <Button kind="soft" icon="link" onClick={() => (onChange([...all, { ...next, id: newId() }]), setMates([]))}>{t('editor.put_together', { label })}</Button> : null}
    </>
  );
}

export function FloorEditor({ floors: saved, market, idPrefix, scene, onSave, saving, saveLabel, onChange }: {
  floors: Floor[]; market: Market; idPrefix: string; scene: Scene; saving?: boolean; saveLabel?: string;
  onSave?: (floors: Floor[]) => void; onChange?: (floors: Floor[]) => void;
}) {
  const t = useText();
  const f = useFormats();
  const [h, act] = useReducer(reduce, { past: [], now: saved, future: [] });
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [seated, setSeated] = useState(false);
  const sun = useMemo(() => (scene.location ? sunAt(Date.now(), scene.location) : null), [scene.location, seated]);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; before: Floor[]; moved: boolean } | null>(null);
  const floors = h.now;
  const floor = floors[Math.min(index, floors.length - 1)]!;
  const issues = useMemo(() => checkFloors(floors), [floors]);
  const wrong = useMemo(() => issueLabels(issues), [issues]);
  const item: Item | null = floor.tables.find((x) => x.id === selected) ?? floor.fixtures.find((x) => x.id === selected) ?? null;
  const dirty = floors !== saved;

  useEffect(() => act({ type: 'load', floors: saved }), [saved]);
  useEffect(() => onChange?.(floors), [floors, onChange]);

  const write = useCallback((next: Floor, quiet = false) => act({ type: 'set', quiet, floors: floors.map((x) => (x.id === next.id ? next : x)) }), [floors]);
  const patch = (id: string, change: Partial<FloorTable & FloorFixture>, quiet = false) => write({
    ...floor,
    tables: floor.tables.map((x) => (x.id === id ? { ...x, ...change } as FloorTable : x)),
    fixtures: floor.fixtures.map((x) => (x.id === id ? { ...x, ...change } as FloorFixture : x)),
  }, quiet);
  const remove = (id: string) => {
    write(tidyJoined({ ...floor, tables: floor.tables.filter((x) => x.id !== id), fixtures: floor.fixtures.filter((x) => x.id !== id) }));
    setSelected(null);
  };
  /** The first clear spot, scanning from the middle of the room outwards. */
  const freeSpot = (w: number, hgt: number) => {
    let best = { x: floor.width / 2, y: floor.height / 2, d: Infinity };
    for (let y = 100; y < floor.height - 90; y += 40) {
      for (let x = 100; x < floor.width - 90; x += 40) {
        const clear = [...floor.tables, ...floor.fixtures].every((o) => Math.abs(o.x - x) > (o.w + w) / 2 + 55 || Math.abs(o.y - y) > (o.h + hgt) / 2 + 55);
        const d = Math.hypot(x - floor.width / 2, y - floor.height / 2);
        if (clear && d < best.d) best = { x, y, d };
      }
    }
    return { x: snap(best.x), y: snap(best.y) };
  };
  const addTable = (shape: TableShape) => {
    const size = DEFAULT_SIZE[shape];
    const id = `${idPrefix}_t${randomId()}`;
    write({ ...floor, tables: [...floor.tables, { id, shape, label: nextLabel(floors), ...freeSpot(size.w, size.h), ...size, rot: 0, bookable: true, features: floor.outdoor ? ['outdoor'] : [], depositOverride: null }] });
    setSelected(id);
    setAdding(false);
  };
  const addFixture = (kind: FixtureKind) => {
    const size = FIXTURE_SIZE[kind];
    const id = `${idPrefix}_x${randomId()}`;
    const edge = kind === 'window' || kind === 'door' || kind === 'rail';
    write({ ...floor, fixtures: [...floor.fixtures, { id, kind, ...size, rot: 0, ...(edge ? { x: snap(floor.width / 2), y: 0 } : freeSpot(size.w, size.h)) }] });
    setSelected(id);
    setAdding(false);
  };
  const duplicate = (table: FloorTable) => {
    const id = `${idPrefix}_t${randomId()}`;
    write({ ...floor, tables: [...floor.tables, { ...table, id, label: nextLabel(floors), ...freeSpot(table.w, table.h) }] });
    setSelected(id);
  };

  const point = (e: { clientX: number; clientY: number }) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };
  const start = (it: Item) => (e: ReactPointerEvent) => {
    e.stopPropagation();
    setSelected(it.id);
    setAdding(false);
    const p = point(e);
    drag.current = { id: it.id, dx: it.x - p.x, dy: it.y - p.y, before: floors, moved: false };
    svg.current!.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    let x = snap(p.x + d.dx);
    let y = snap(p.y + d.dy);
    const dragged = floor.tables.find((o) => o.id === d.id) ?? floor.fixtures.find((o) => o.id === d.id);
    if (!dragged || (!d.moved && Math.hypot(x - dragged.x, y - dragged.y) < GRID)) return;
    d.moved = true;
    // Line up with neighbours: most rooms are rows, and a row that is 4 cm off looks like a mistake.
    const others = floor.tables.filter((o) => o.id !== d.id);
    const gx = 'seats' in dragged ? others.find((o) => Math.abs(o.x - x) <= 9)?.x ?? null : null;
    const gy = 'seats' in dragged ? others.find((o) => Math.abs(o.y - y) <= 9)?.y ?? null : null;
    x = Math.min(floor.width, Math.max(0, gx ?? x));
    y = Math.min(floor.height, Math.max(0, gy ?? y));
    setGuides({ x: gx, y: gy });
    patch(d.id, { x, y }, true);
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    setGuides({ x: null, y: null });
    if (d?.moved) {
      const after = floors;
      act({ type: 'set', quiet: true, floors: d.before });
      act({ type: 'set', floors: after });
    }
  };
  const key = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,select,textarea')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return act({ type: e.shiftKey ? 'redo' : 'undo' });
    }
    if (!item) return;
    const step = e.shiftKey ? 25 : GRID;
    const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (by[e.key]) {
      e.preventDefault();
      patch(item.id, { x: Math.min(floor.width, Math.max(0, item.x + by[e.key]![0])), y: Math.min(floor.height, Math.max(0, item.y + by[e.key]![1])) });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(item.id);
    } else if (e.key.toLowerCase() === 'r') patch(item.id, { rot: (item.rot + 45) % 360 });
    else if (e.key === 'Escape') setSelected(null);
  };

  const sentence = (i: FloorIssue) => (i.kind === 'overlap' ? t('issue.overlap', { a: i.a, b: FIXTURES.includes(i.b as FixtureKind) ? t(`fixture.${i.b as FixtureKind}`) : i.b })
    : i.kind === 'no_tables' ? t('issue.no_tables') : t(`issue.${i.kind}`, { label: i.label }));

  return (
    <div className="editor" onKeyDown={key}>
      <div className="editor-bar">
        <div className="chips">{floors.map((x, i) => <Chip key={x.id} on={i === index} onClick={() => (setIndex(i), setSelected(null))}>{x.name}</Chip>)}</div>
        <div className="editor-tools">
          <IconButton icon="undo" label={t('editor.undo')} disabled={!h.past.length} onClick={() => act({ type: 'undo' })} />
          <IconButton icon="redo" label={t('editor.redo')} disabled={!h.future.length} onClick={() => act({ type: 'redo' })} />
          <Button kind={adding ? 'main' : 'soft'} icon="plus" aria-expanded={adding} onClick={() => setAdding(!adding)}>{t('editor.add')}</Button>
          {onSave ? <Button busy={saving} disabled={!dirty || issues.length > 0} onClick={() => onSave(floors)}>{saveLabel ?? t('editor.publish')}</Button> : null}
        </div>
      </div>
      {adding ? (
        <div className="palette">
          <h3>{t('editor.tables')}</h3>
          <div className="palette-row">{SHAPES.map((s) => {
            const size = DEFAULT_SIZE[s];
            return <button key={s} type="button" onClick={() => addTable(s)}><svg viewBox="-125 -105 250 210" aria-hidden="true"><TableArt label={false} look="free" table={{ id: s, label: '', shape: s, x: 0, y: 0, rot: 0, bookable: true, features: [], ...size }} /></svg><span>{t(`shape.${s}`)}</span></button>;
          })}</div>
          <h3>{t('editor.room')}</h3>
          <div className="palette-row">{FIXTURES.map((k) => {
            const size = FIXTURE_SIZE[k];
            const half = Math.max(size.w, size.h) / 2 + 24;
            return <button key={k} type="button" onClick={() => addFixture(k)}><svg viewBox={`${-half} ${-half * 0.84} ${half * 2} ${half * 1.68}`} aria-hidden="true"><FixtureArt item={{ id: k, kind: k, x: 0, y: 0, rot: 0, ...size }} /></svg><span>{t(`fixture.${k}`)}</span></button>;
          })}</div>
        </div>
      ) : null}
      <div className="editor-body">
        <div className="plan-box">
          <svg ref={svg} className="floor-plan editing" viewBox={`-14 -14 ${floor.width + 28} ${floor.height + 28}`} onPointerMove={move} onPointerUp={end} onPointerCancel={end} role="group" aria-label={t('editor.canvas')}>
            <Room floor={{ ...floor, fixtures: [] }} onBackground={() => setSelected(null)}>
              {floor.fixtures.map((x) => (
                <g key={x.id} transform={`translate(${x.x} ${x.y}) rotate(${x.rot})`} className="movable" data-selected={x.id === selected || undefined} tabIndex={0} role="button"
                  aria-label={t(`fixture.${x.kind}`)} onPointerDown={start(x)} onFocus={() => setSelected(x.id)}>
                  <rect x={-Math.max(x.w, 40) / 2} y={-Math.max(x.h, 40) / 2} width={Math.max(x.w, 40)} height={Math.max(x.h, 40)} className="hit" rx="6" />
                  <FixtureArt item={x} name={x.kind === 'bar' || x.kind === 'kitchen' || x.kind === 'wc' ? t(`fixture.${x.kind}`) : undefined} />
                </g>
              ))}
              {floor.joined?.map((j) => <Band key={j.id} look={selected && j.tables.includes(selected) ? 'yours' : 'free'} tables={floor.tables.filter((x) => j.tables.includes(x.id))} />)}
              {floor.tables.map((x) => {
                const b = hitBox(x);
                return (
                  <g key={x.id} transform={`translate(${x.x} ${x.y})`} className="movable table" data-selected={x.id === selected || undefined} data-wrong={wrong.has(x.label) || undefined} tabIndex={0} role="button"
                    aria-label={t('table.describe', { label: x.label, n: x.seats, state: x.bookable ? t('look.free') : t('look.closed') })} onPointerDown={start(x)} onFocus={() => setSelected(x.id)}>
                    <rect {...{ x: b.x, y: b.y, width: b.w, height: b.h }} rx="26" className="hit" transform={`rotate(${x.rot})`} />
                    <TableArt table={x} look={x.bookable ? 'free' : 'closed'} />
                  </g>
                );
              })}
              {guides.x !== null ? <path d={`M${guides.x} 0V${floor.height}`} className="align-line" /> : null}
              {guides.y !== null ? <path d={`M0 ${guides.y}H${floor.width}`} className="align-line" /> : null}
            </Room>
          </svg>
          <p className="fine">{t('editor.scale', { w: f.number(floor.width / 100, 1), h: f.number(floor.height / 100, 1) })}</p>
        </div>
        <aside className="inspector">
          {issues.length ? <ul className="issues" role="alert">{issues.slice(0, 4).map((i, n) => <li key={n}>{sentence(i)}</li>)}</ul> : null}
          {item && isTable(item) ? (
            <>
              <h3>{t('table.name', { label: item.label })}</h3>
              <Button kind="soft" icon="eye" onClick={() => setSeated(true)}>{t('view.open_owner')}</Button>
              {seated ? <Suspense><FromChair owner floor={floor} table={item} surface={scene.surface} bar={scene.bar} high={scene.high} sun={sun} people={nobody} onClose={() => setSeated(false)} /></Suspense> : null}
              <Field label={t('editor.label')}>{(id) => <input id={id} value={item.label} maxLength={4} onChange={(e) => patch(item.id, { label: e.target.value })} />}</Field>
              <div className="pair"><span>{t('editor.seats')}</span><Stepper label={t('editor.seats')} value={item.seats} max={item.shape === 'square' ? 4 : item.shape === 'stool' ? 4 : 14} onChange={(seats) => patch(item.id, { seats, minParty: Math.min(item.minParty, seats) })} /></div>
              <div className="pair"><span>{t('editor.min')}</span><Stepper label={t('editor.min')} value={item.minParty} max={item.seats} onChange={(minParty) => patch(item.id, { minParty })} /></div>
              <Switch on={item.bookable} onChange={(bookable) => patch(item.id, { bookable })} label={t('editor.bookable')} hint={t('editor.bookable_hint')} />
              <Segmented label={t('editor.shape')} value={item.shape} options={SHAPES.map((s) => ({ value: s, label: t(`shape.${s}`) }))} onChange={(shape) => patch(item.id, { shape, w: DEFAULT_SIZE[shape].w, h: DEFAULT_SIZE[shape].h })} />
              {item.shape === 'stool' ? null : <div className="pair"><span>{t('editor.size')}</span><Stepper label={t('editor.size')} step={5} min={50} max={400} value={item.w} show={(n) => t('editor.cm', { n })} onChange={(w) => patch(item.id, { w, ...(item.shape === 'round' || item.shape === 'square' ? { h: w } : {}) })} /></div>}
              <h4>{t('editor.features')}</h4>
              <div className="chips">{TABLE_FEATURES.filter((x) => x !== 'booth' && x !== 'counter').map((x) => <Chip key={x} on={item.features.includes(x)} onClick={() => patch(item.id, { features: item.features.includes(x) ? item.features.filter((y) => y !== x) : [...item.features, x] })}>{t(`tf.${x}`)}</Chip>)}</div>
              <Field label={t('editor.deposit')} hint={t('editor.deposit_hint')}>{(id) => <input key={item.id} id={id} inputMode="decimal" defaultValue={item.depositOverride == null ? '' : toMajor(item.depositOverride, market.currency)} onChange={(e) => patch(item.id, { depositOverride: parseAmount(e.target.value, market.currency) }, true)} />}</Field>
              {floor.tables.length > 1 ? <Together key={item.id} floor={floor} table={item} newId={() => `${idPrefix}_j${randomId()}`} onChange={(joined) => write(tidyJoined({ ...floor, joined }))} /> : null}
              <div className="inspector-actions">
                <Button kind="soft" icon="rotate" onClick={() => patch(item.id, { rot: (item.rot + 45) % 360 })}>{t('editor.turn')}</Button><Button kind="soft" icon="copy" onClick={() => duplicate(item)}>{t('editor.copy')}</Button><Button kind="danger" icon="trash" onClick={() => remove(item.id)}>{t('editor.remove')}</Button>
              </div>
            </>
          ) : item ? (
            <>
              <h3>{t(`fixture.${(item as FloorFixture).kind}`)}</h3>
              <div className="pair"><span>{t('editor.width')}</span><Stepper label={t('editor.width')} step={10} min={20} max={1200} value={item.w} show={(n) => t('editor.cm', { n })} onChange={(w) => patch(item.id, { w })} /></div>
              <div className="pair"><span>{t('editor.depth')}</span><Stepper label={t('editor.depth')} step={10} min={10} max={800} value={item.h} show={(n) => t('editor.cm', { n })} onChange={(x) => patch(item.id, { h: x })} /></div>
              <div className="inspector-actions"><Button kind="soft" icon="rotate" onClick={() => patch(item.id, { rot: (item.rot + 90) % 360 })}>{t('editor.turn')}</Button><Button kind="danger" icon="trash" onClick={() => remove(item.id)}>{t('editor.remove')}</Button></div>
            </>
          ) : (
            <>
              <h3>{floor.name}</h3><p className="hint">{t('editor.help')}</p>
              <Field label={t('editor.floor_name')}>{(id) => <input id={id} value={floor.name} maxLength={24} onChange={(e) => write({ ...floor, name: e.target.value })} />}</Field>
              <div className="pair"><span>{t('editor.width')}</span><Stepper label={t('editor.width')} step={20} min={300} max={2400} value={floor.width} show={(n) => t('editor.cm', { n })} onChange={(width) => write({ ...floor, width })} /></div>
              <div className="pair"><span>{t('editor.depth')}</span><Stepper label={t('editor.depth')} step={20} min={300} max={2400} value={floor.height} show={(n) => t('editor.cm', { n })} onChange={(height) => write({ ...floor, height })} /></div>
              <Field label={t('editor.north')} hint={t('editor.north_hint')}>{(id) => (
                <select id={id} value={floor.north === undefined ? '' : String((Math.round(floor.north / 45) * 45) % 360)} onChange={(e) => {
                  const { north: _old, ...rest } = floor;
                  write(e.target.value === '' ? rest : { ...rest, north: Number(e.target.value) });
                }}><option value="">{t('editor.north_unknown')}</option>{COMPASS.map((d) => <option key={d} value={d}>{t(`compass.${d}`)}</option>)}</select>
              )}</Field>
              <Switch on={floor.outdoor ?? false} onChange={(outdoor) => write({ ...floor, outdoor })} label={t('editor.outdoor')} />
              <div className="inspector-actions">
                <Button kind="soft" icon="plus" onClick={() => {
                  const id = `${idPrefix}_f${randomId()}`;
                  act({ type: 'set', floors: [...floors, { id, name: t('editor.new_floor'), width: 700, height: 600, outdoor: false, tables: [], fixtures: [] }] });
                  setIndex(floors.length);
                }}>{t('editor.add_floor')}</Button>
                {floors.length > 1 ? <Button kind="danger" icon="trash" onClick={() => (act({ type: 'set', floors: floors.filter((x) => x.id !== floor.id) }), setIndex(0))}>{t('editor.remove_floor')}</Button> : null}
              </div>
            </>
          )}
          {dirty && onSave ? <p className="hint"><Icon name="edit" size={16} /> {t('editor.unsaved')}</p> : null}
        </aside>
      </div>
    </div>
  );
}
