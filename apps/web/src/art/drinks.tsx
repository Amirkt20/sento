import type { ReactNode } from 'react';
import type { Drink } from '@sento/core';

// Glasses from above, drawn around (0, 0) with a radius of about 48.

const MintLeaf = ({ t, s = 1 }: { t: string; s?: number }) => (
  <g transform={`${t} scale(${s})`}><path d="M0-12C8-7 8 6 0 12-8 6-8-7 0-12Z" fill="#4f9a45" /><path d="M0-10V10" stroke="#fff" strokeOpacity=".4" strokeWidth="1.2" /></g>
);

const Wheel = ({ t, rind, flesh, s = 1 }: { t: string; rind: string; flesh: string; s?: number }) => (
  <g transform={`${t} scale(${s})`}>
    <circle r="17" fill={rind} /><circle r="14.4" fill="#fff6e2" />
    {[0, 60, 120, 180, 240, 300].map((a) => <path key={a} d="M0-1.6 5.6-11A12.4 12.4 0 0 0-5.6-11Z" fill={flesh} transform={`rotate(${a})`} />)}
  </g>
);

/** Glass rim, liquid, and the arc of light every glass has on its top left. */
function Glass({ r, rim = '#ffffff', liquid, deep, children }: { r: number; rim?: string; liquid: string; deep: string; children?: ReactNode }) {
  return (
    <>
      <circle r={r} fill={rim} fillOpacity=".42" />
      <circle r={r - 1.2} fill="none" stroke={rim} strokeOpacity=".9" strokeWidth="2.4" />
      <circle r={r * 0.82} fill={deep} />
      <circle r={r * 0.82} cx="1.6" cy="1.8" fill={liquid} />
      {children}
      <path d={`M${-r * 0.8} ${-r * 0.2}A${r * 0.83} ${r * 0.83} 0 0 1 ${-r * 0.12} ${-r * 0.82}`} fill="none" stroke="#fff" strokeOpacity=".75" strokeWidth="3.6" strokeLinecap="round" />
    </>
  );
}

const Wine = () => (
  <Glass r={44} liquid="#8c1735" deep="#5c0c22"><path d="M-24 16C-6 30 20 26 30 6 26 34-8 42-24 16Z" fill="#b8304f" /></Glass>
);
const Sparkling = () => (
  <Glass r={46} liquid="#f6dc8b" deep="#dfb551">
    <g fill="#fff" fillOpacity=".9">{([[-12, 6, 2.6], [4, -8, 2], [14, 10, 3], [-2, 18, 2.2], [20, -10, 1.8], [-20, -6, 1.8], [6, 26, 2], [-8, -20, 2.4], [26, 4, 1.6]] as const).map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}</g>
  </Glass>
);
const Beer = () => (
  <>
    <path d="M34-13h14a13 13 0 0 1 0 26H34" fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="8" />
    <circle r="45" fill="#fff" fillOpacity=".5" /><circle r="43.8" fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="2.4" />
    <circle r="38" fill="#e39a1f" /><circle r="35" fill="#fff4d8" />
    <g fill="#f6dfae">{([[-14, -10, 7], [10, -16, 5], [16, 6, 8], [-6, 14, 6], [-20, 8, 4], [2, 0, 4], [6, 24, 4], [24, -8, 3]] as const).map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}</g>
    <g fill="#fffdf6">{([[-15, -12, 4.6], [9, -17.4, 3], [14.6, 4, 5], [-7, 12.6, 3.8]] as const).map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}</g>
  </>
);
const Negroni = () => (
  <Glass r={42} liquid="#e5411d" deep="#a82410">
    <g transform="rotate(18)"><rect x="-17" y="-17" width="34" height="34" rx="6" fill="#ff8f66" /><rect x="-14" y="-14" width="28" height="28" rx="4.5" fill="#ffb497" fillOpacity=".75" /><path d="M-10-10 8-10-10 8Z" fill="#fff" fillOpacity=".5" /></g>
    <path d="M14 26C30 20 34 4 27-10" fill="none" stroke="#f7941d" strokeWidth="8" strokeLinecap="round" /><path d="M15 23C27 18 31 4 25-8" fill="none" stroke="#ffc878" strokeWidth="2.6" strokeLinecap="round" />
  </Glass>
);
const Mojito = () => (
  <Glass r={42} liquid="#dcecb6" deep="#a9c96e">
    <g fill="#f7fdeb">{([[-14, -14, 14], [8, -20, 40], [16, 4, 70], [-18, 10, 20], [2, 18, 55], [-2, -2, 30]] as const).map(([x, y, a], i) => <rect key={i} x="-8" y="-8" width="16" height="16" rx="4" transform={`translate(${x} ${y}) rotate(${a})`} fillOpacity=".85" />)}</g>
    <Wheel t="translate(14 12)" s={0.86} rind="#5f9c37" flesh="#b9dc72" />
    <MintLeaf t="translate(-12 -10) rotate(-36)" s={1.15} /><MintLeaf t="translate(-2 -18) rotate(24)" s={1.05} /><MintLeaf t="translate(-20 4) rotate(-84)" s={0.95} />
  </Glass>
);
const Whisky = () => (
  <Glass r={42} liquid="#d98324" deep="#9a4f0e">
    <circle r="20" cx="2" cy="1" fill="#f4bd72" /><circle r="17" cx="1" cy="0" fill="#fbd9a6" fillOpacity=".85" /><path d="M-9-7A14 14 0 0 1 3-13" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
  </Glass>
);
const Sake = () => (
  <g transform="rotate(12)">
    <rect x="-41" y="-41" width="82" height="82" rx="4" fill="#b9793e" /><rect x="-38.5" y="-38.5" width="77" height="77" rx="3" fill="#e2ab6b" />
    <path d="M-38-12H-30M-38 8H-30M30-14H38M30 14H38M-14-38V-30M12-38V-30M-10 30V38M16 30V38" stroke="#c48a4b" strokeWidth="2" />
    <rect x="-29" y="-29" width="58" height="58" rx="2" fill="#8d5526" /><rect x="-26" y="-26" width="55" height="55" rx="2" fill="#c98f50" />
    <circle r="21" fill="#fff" /><circle r="16.5" fill="#dbe7e2" /><circle r="16.5" cx="1" cy="1.4" fill="#eef5f1" /><path d="M-11-6A13 13 0 0 1-1-12.6" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" />
  </g>
);
/** A tulip glass, filled so full that you bend down for the first sip. */
const Jenever = () => (
  <>
    <circle r="40" fill="#fff" fillOpacity=".36" /><circle r="38.8" fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="2.4" />
    <circle r="29" fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="2.6" /><circle r="26.5" fill="#c9b26a" /><circle r="26.5" cx="1" cy="1.2" fill="#f1e3ae" />
    <path d="M-12 12C2 20 17 13 19 0 18 18-3 25-12 12Z" fill="#fff8dc" />
    <g fill="#6a4c86">{([[-7, -4, 3.8], [3, -9, 3.2], [6, 2, 3.6]] as const).map(([x, y, r], i) => <g key={i}><circle cx={x} cy={y} r={r} /><circle cx={x - 1} cy={y - 1} r="1" fill="#c3a9da" /></g>)}</g>
    <path d="M-22-6A23 23 0 0 1-3-23" fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="3.4" strokeLinecap="round" /><path d="M-33-10A35 35 0 0 1-12-33" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="3" strokeLinecap="round" />
  </>
);
const Zero = () => (
  <Glass r={42} liquid="#f58a7c" deep="#d2564d">
    <g fill="#fff" fillOpacity=".5">{([[-14, 10, 20], [10, -16, 50], [-8, -14, 75]] as const).map(([x, y, a], i) => <rect key={i} x="-8" y="-8" width="16" height="16" rx="4" transform={`translate(${x} ${y}) rotate(${a})`} />)}</g>
    <Wheel t="translate(10 9)" rind="#f2a03d" flesh="#f4663f" s={0.98} />
    <path d="M-34-40-6 0" stroke="#fff" strokeWidth="7" strokeLinecap="round" /><path d="M-34-40-6 0" stroke="#2a1030" strokeWidth="7" strokeLinecap="butt" strokeDasharray="6 7" />
  </Glass>
);

export const GLASS: Record<Drink, () => ReactNode> = {
  wine: Wine, sparkling: Sparkling, beer: Beer, negroni: Negroni, mojito: Mojito, whisky: Whisky, sake: Sake, zero: Zero, jenever: Jenever,
};
