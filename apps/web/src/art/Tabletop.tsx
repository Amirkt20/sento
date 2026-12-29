import { useId, type ReactNode } from 'react';
import type { Drink, Surface, Taste, VenueLook } from '@sento/core';
import { DISH } from './dishes.tsx';
import { GLASS } from './drinks.tsx';

// The brand's one visual idea: everything is seen from above, the way a table
// is seen by the person about to sit down at it.

export function Dish({ kind, x = 0, y = 0, r = 92, turn = 0 }: { kind: Taste; x?: number; y?: number; r?: number; turn?: number }) {
  const Art = DISH[kind];
  return (
    <g transform={`translate(${x} ${y}) scale(${r / 92})`}>
      <circle r="92" cx="7" cy="10" fill="#1c0a20" opacity=".28" />
      <g transform={`rotate(${turn})`}><Art /></g>
    </g>
  );
}

export function Glass({ kind, x = 0, y = 0, r = 46, turn = 0 }: { kind: Drink; x?: number; y?: number; r?: number; turn?: number }) {
  const Art = GLASS[kind];
  return (
    <g transform={`translate(${x} ${y}) scale(${r / 46})`}>
      <circle r="42" cx="6" cy="9" fill="#1c0a20" opacity=".26" />
      <g transform={`rotate(${turn})`}><Art /></g>
    </g>
  );
}

const steel = '#e9e6ee';
export const Fork = ({ t }: { t: string }) => (
  <g transform={t}>
    <g transform="translate(3 4)" opacity=".24" fill="#1c0a20"><rect x="-3.6" y="-20" width="7.2" height="92" rx="3.6" /><rect x="-10" y="-66" width="20" height="50" rx="8" /></g>
    <path d="M-10-66v28c0 9 5 14 6.4 18V68a3.6 3.6 0 0 0 7.2 0V-20C5-24 10-29 10-38v-28h-3v26h-3.2v-26h-2.6v26h-2.6v-26h-2.6v26H-7v-26Z" fill={steel} />
    <path d="M-1.4-14V64" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
  </g>
);
export const Knife = ({ t }: { t: string }) => (
  <g transform={t}>
    <path d="M-4-68C8-60 9-30 7 0H-3V68a3.6 3.6 0 0 1-1 4Z" fill="#1c0a20" opacity=".22" transform="translate(5 6)" />
    <path d="M-5-68C7-60 8-30 6 0H3V68a4 4 0 0 1-8 0Z" fill={steel} /><path d="M-2.6-58V64" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
  </g>
);
export const Chopsticks = ({ t }: { t: string }) => (
  <g transform={t}>
    {[-6, 6].map((x, i) => (
      <g key={x} transform={`translate(${x} 0) rotate(${i ? 3 : -2})`}><rect x="-2" y="-74" width="6" height="150" rx="3" fill="#1c0a20" opacity=".24" /><path d="M-3-78h6l-1 156h-4Z" fill="#b5402a" /><path d="M-3-78h6l-.4 34h-5.2Z" fill="#2a1030" /></g>
    ))}
  </g>
);
export const Candle = ({ x, y, r = 22 }: { x: number; y: number; r?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${r / 22})`}>
    <circle r="62" fill="#ffb45a" opacity=".13" /><circle r="42" fill="#ffb45a" opacity=".2" />
    <circle r="22" cx="4" cy="6" fill="#1c0a20" opacity=".25" /><circle r="22" fill="#fff" fillOpacity=".5" /><circle r="20.8" fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="2" />
    <circle r="16" fill="#ffe9c4" /><circle r="9.6" fill="#ffc262" /><path d="M0-6.6C4.6-1.4 4 5 0 6-4 5-4.6-1.4 0-6.6Z" fill="#fff6dc" />
  </g>
);

const GROUND: Record<Surface, { base: string; pattern: (id: string) => ReactNode }> = {
  oak: { base: '#d8a468', pattern: (id) => <pattern id={id} width="240" height="96" patternUnits="userSpaceOnUse"><rect width="240" height="96" fill="#d8a468" /><rect y="32" width="240" height="32" fill="#cf995c" /><path d="M0 32H240M0 64H240M0 96H240M150 0V32M60 32V64M200 64V96" stroke="#a87440" strokeWidth="1.6" /><path d="M10 12c40-8 70 8 120 0M165 20c20-5 40 4 70 0M75 46c50 6 90-6 150 2M8 50c14-3 30 3 44 0M20 80c50-7 100 8 160 0M208 84h26" stroke="#b98450" strokeWidth="1.2" fill="none" /></pattern> },
  walnut: { base: '#6b412f', pattern: (id) => <pattern id={id} width="260" height="108" patternUnits="userSpaceOnUse"><rect width="260" height="108" fill="#6b412f" /><rect y="36" width="260" height="36" fill="#613a2a" /><path d="M0 36H260M0 72H260M0 108H260M170 0V36M80 36V72M210 72V108" stroke="#482818" strokeWidth="1.8" /><path d="M10 14c50-9 90 9 146 0M184 24c20-5 40 4 70 0M92 52c50 7 100-7 156 2M8 58c18-4 40 3 62 0M20 92c60-8 110 9 178 0" stroke="#7d5140" strokeWidth="1.3" fill="none" /></pattern> },
  marble: { base: '#ece8ee', pattern: (id) => <pattern id={id} width="320" height="260" patternUnits="userSpaceOnUse"><rect width="320" height="260" fill="#ece8ee" /><path d="M-10 60C60 40 90 110 170 90S280 30 330 60M-10 200c80 20 120-40 190-20s90 60 150 30" stroke="#cfc6d4" strokeWidth="5" fill="none" opacity=".7" /><path d="M40-10c10 70 60 80 50 160s40 80 30 120M230-10c-20 60 30 90 10 150s10 90 40 130M170 90c20 30 10 60 40 80" stroke="#b9adc0" strokeWidth="1.6" fill="none" opacity=".7" /></pattern> },
  slate: { base: '#4a4553', pattern: (id) => <pattern id={id} width="130" height="130" patternUnits="userSpaceOnUse"><rect width="130" height="130" fill="#4a4553" /><g fill="#5b5566"><circle cx="20" cy="24" r="1.6" /><circle cx="74" cy="12" r="1.2" /><circle cx="110" cy="50" r="1.8" /><circle cx="44" cy="70" r="1.3" /><circle cx="90" cy="96" r="1.6" /><circle cx="16" cy="108" r="1.4" /></g><path d="M0 40l50-6 30 8 50-4M0 92l36 4 44-8 50 6" stroke="#3d3846" strokeWidth="1.4" fill="none" /></pattern> },
  linen: { base: '#f3ede9', pattern: (id) => <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#f3ede9" /><path d="M0 2H8M0 6H8" stroke="#e8dfdb" strokeWidth="1.4" /><path d="M2 0V8M6 0V8" stroke="#faf6f3" strokeWidth="1.2" /></pattern> },
  check: { base: '#e9b2ad', pattern: (id) => <pattern id={id} width="56" height="56" patternUnits="userSpaceOnUse"><rect width="56" height="56" fill="#fff8f5" /><rect width="28" height="56" fill="#c9202f" fillOpacity=".46" /><rect width="56" height="28" fill="#c9202f" fillOpacity=".46" /></pattern> },
  tile: { base: '#1f6e6a', pattern: (id) => <pattern id={id} width="84" height="84" patternUnits="userSpaceOnUse"><rect width="84" height="84" fill="#17605d" /><g stroke="#0f4a48" strokeWidth="1.6"><rect x="1" y="1" width="40" height="40" rx="2" fill="#1f7a75" /><rect x="43" y="1" width="40" height="40" rx="2" fill="#2a8a83" /><rect x="1" y="43" width="40" height="40" rx="2" fill="#2f938a" /><rect x="43" y="43" width="40" height="40" rx="2" fill="#1b6f6b" /></g><path d="M6 8h14M50 50h18M48 10h8M8 52h20" stroke="#fff" strokeOpacity=".22" strokeWidth="3" strokeLinecap="round" /></pattern> },
  lacquer: { base: '#a51f2d', pattern: (id) => <pattern id={id} width="300" height="200" patternUnits="userSpaceOnUse"><rect width="300" height="200" fill="#a51f2d" /><path d="M-20 160 180-20h70L20 220Z" fill="#c2303e" opacity=".55" /><path d="M150 210 330 40v50L200 220Z" fill="#8c1622" opacity=".6" /></pattern> },
  copper: { base: '#c97b46', pattern: (id) => <pattern id={id} width="64" height="64" patternUnits="userSpaceOnUse"><rect width="64" height="64" fill="#c97b46" /><g fill="#d98d58"><circle cx="16" cy="16" r="13" /><circle cx="48" cy="48" r="13" /><circle cx="48" cy="16" r="13" fill="#be6f3b" /><circle cx="16" cy="48" r="13" fill="#be6f3b" /></g><g fill="none" stroke="#f0b283" strokeOpacity=".55" strokeWidth="2" strokeLinecap="round"><path d="M8 12a10 10 0 0 1 8-6M40 44a10 10 0 0 1 8-6M40 12a10 10 0 0 1 8-6M8 44a10 10 0 0 1 8-6" /></g></pattern> },
  velvet: { base: '#4a1d4f', pattern: (id) => <pattern id={id} width="360" height="240" patternUnits="userSpaceOnUse"><rect width="360" height="240" fill="#4a1d4f" /><path d="M-20 60C60 20 120 100 200 60s120-40 200 0v50C300 70 260 130 180 110S60 80-20 120Z" fill="#5b2861" /><path d="M-20 190c90-40 140 30 220 0s120-30 180 0v40H-20Z" fill="#3d1542" /></pattern> },
};

export function Ground({ surface, width, height }: { surface: Surface; width: number; height: number }) {
  const id = `${surface}${useId().replaceAll(':', '')}`;
  const g = GROUND[surface];
  return (
    <>
      <defs>{g.pattern(id)}</defs>
      <rect width={width} height={height} fill={g.base} /><rect width={width} height={height} fill={`url(#${id})`} />
    </>
  );
}

/** A venue's own table: its surface, what it is known for, and what you would drink with it. */
export function VenueTable({ look, label, className, variant = 0 }: { look: VenueLook; label?: string; className?: string; variant?: number }) {
  const W = 360;
  const H = 200;
  const [plate, second] = look.plates;
  const [glass, other] = look.glasses;
  const sticks = plate === 'sushi' || plate === 'ramen';
  const flip = variant % 2 === 1;
  return (
    <svg className={className} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <Ground surface={look.surface} width={W} height={H} />
      <g transform={flip ? `translate(${W} 0) scale(-1 1)` : undefined}>
        {plate && second ? (
          <><Dish kind={plate} x={112} y={118} r={82} turn={flip ? 20 : -8} /><Dish kind={second} x={276} y={64} r={62} turn={14} />{glass ? <Glass kind={glass} x={214} y={160} r={32} /> : null}</>
        ) : plate ? (
          <>
            {sticks ? <Chopsticks t="translate(262 112) rotate(12) scale(.92)" /> : <><Fork t="translate(34 112) rotate(-4) scale(.92)" /><Knife t="translate(244 116) rotate(5) scale(.92)" /></>}
            <Dish kind={plate} x={138} y={108} r={88} turn={flip ? 24 : -6} />
            {glass ? <Glass kind={glass} x={300} y={62} r={36} /> : null}
          </>
        ) : (
          <><Candle x={72} y={58} r={20} />{glass ? <Glass kind={glass} x={170} y={112} r={56} turn={-10} /> : null}{other ? <Glass kind={other} x={292} y={82} r={44} turn={16} /> : null}</>
        )}
      </g>
    </svg>
  );
}
