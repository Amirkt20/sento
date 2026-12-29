import type { CSSProperties } from 'react';
import type { Drink, Taste } from '@sento/core';
import { DISH } from '../art/dishes.tsx';
import { GLASS } from '../art/drinks.tsx';

/** Where n plates go on a round table of radius 170, and how big they can be. */
export function places(n: number): { x: number; y: number; r: number }[] {
  const ring = (count: number, radius: number, r: number, turn = 0) =>
    Array.from({ length: count }, (_, i) => {
      const a = (2 * Math.PI * i) / count - Math.PI / 2 + turn;
      return { x: Math.cos(a) * radius, y: Math.sin(a) * radius, r };
    });
  if (n === 0) return [];
  if (n === 1) return [{ x: 0, y: 0, r: 84 }];
  if (n <= 5) return ring(n, [0, 0, 74, 84, 92, 100][n]!, [0, 0, 66, 62, 56, 50][n]!, n === 2 ? Math.PI / 2 : 0);
  if (n <= 8) return [{ x: 0, y: 0, r: 46 }, ...ring(n - 1, 106, 44)];
  return [...ring(3, 44, 35), ...ring(n - 3, 122, 35, 0.2)];
}

const place = (x: number, y: number, scale: number) => ({ transform: `translate(${x}px, ${y}px) scale(${scale})` }) as CSSProperties;

/** The guest's own table, laid with what they like. It is also their taste profile. */
export function MyTable({ tastes, drinks = [], label, className = '' }: { tastes: readonly Taste[]; drinks?: readonly Drink[]; label: string; className?: string }) {
  const spots = places(tastes.length);
  return (
    <svg className={`my-table ${className}`} viewBox="-200 -200 400 400" role="img" aria-label={label}>
      <circle r="178" cx="8" cy="12" className="my-table-shadow" /><circle r="178" className="my-table-top" /><circle r="168" className="my-table-rim" />
      {tastes.map((kind, i) => {
        const Art = DISH[kind];
        const s = spots[i]!;
        return <g key={kind} className="placed" style={place(s.x, s.y, s.r / 92)}><circle r="92" cx="7" cy="10" fill="#1c0a20" opacity=".24" /><Art /></g>;
      })}
      {drinks.map((kind, i) => {
        const Art = GLASS[kind];
        const a = -0.62 + (i * 2 * Math.PI) / Math.max(5, drinks.length);
        return <g key={kind} className="placed" style={place(Math.cos(a) * 158, Math.sin(a) * 158, 0.56)}><circle r="42" cx="6" cy="9" fill="#1c0a20" opacity=".24" /><Art /></g>;
      })}
    </svg>
  );
}

/** The tray: tap a plate to put it on the table, tap again to take it off. */
export function Tray<T extends string>({ options, chosen, onToggle, name, art }: {
  options: readonly T[]; chosen: readonly T[]; onToggle: (v: T) => void; name: (v: T) => string; art: 'dish' | 'glass';
}) {
  return (
    <ul className="tray">
      {options.map((o) => {
        const Art = art === 'dish' ? DISH[o as unknown as Taste] : GLASS[o as unknown as Drink];
        return (
          <li key={o}>
            <button type="button" aria-pressed={chosen.includes(o)} onClick={() => onToggle(o)}>
              <svg viewBox={art === 'dish' ? '-100 -100 200 200' : '-56 -56 112 112'} aria-hidden="true"><Art /></svg>
              <span>{name(o)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
