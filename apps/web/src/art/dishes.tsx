import type { ReactNode } from 'react';
import type { Taste } from '@sento/core';

// Every dish is seen from straight above, drawn around (0, 0) with a radius of
// about 92, lit from the top left. Shadows under the plate belong to the table,
// so they are drawn in Tabletop.tsx, not here.

type P = [x: number, y: number, turn?: number];

const at = ([x, y, turn = 0]: P) => `translate(${x} ${y}) rotate(${turn})`;

const Leaf = ({ p, s = 1, fill = '#4f8a3c' }: { p: P; s?: number; fill?: string }) => (
  <g transform={`${at(p)} scale(${s})`}>
    <path d="M0-13C8-8 9 5 0 13-9 5-8-8 0-13Z" fill={fill} />
    <path d="M0-11V11" stroke="#fff" strokeOpacity=".35" strokeWidth="1.2" />
  </g>
);

const Lemon = ({ p, s = 1, rind = '#f5c932', flesh = '#fbe58a' }: { p: P; s?: number; rind?: string; flesh?: string }) => (
  <g transform={`${at(p)} scale(${s})`}>
    <circle r="14" fill={rind} />
    <circle r="11.6" fill="#fff8dc" />
    {[0, 60, 120, 180, 240, 300].map((a) => (
      <path key={a} d="M0-1.4 4.6-9.2A10 10 0 0 0-4.6-9.2Z" fill={flesh} transform={`rotate(${a})`} />
    ))}
  </g>
);

function Plate({ rim = '#fff', well = '#f6f1f6', edge = '#e2d7e4', r = 92, children }: {
  rim?: string; well?: string; edge?: string; r?: number; children?: ReactNode;
}) {
  return (
    <>
      <circle r={r} fill={rim} />
      <circle r={r - 0.8} fill="none" stroke={edge} strokeWidth="1.6" />
      <circle r={r * 0.73} fill={edge} />
      <circle r={r * 0.73} cx="1.5" cy="1.5" fill={well} />
      <path d={`M${-r * 0.8} ${-r * 0.42}A${r * 0.9} ${r * 0.9} 0 0 1 ${-r * 0.3} ${-r * 0.85}`} fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="5" strokeLinecap="round" />
      {children}
    </>
  );
}

const Steak = () => (
  <Plate rim="#453a4d" well="#372e3f" edge="#2a2131">
    {/* chips */}
    {([[-46, 26, 20], [-37, 34, -14], [-50, 40, 48], [-30, 45, 8], [-41, 51, -34], [-55, 20, -40]] as P[]).map((p, i) => (
      <rect key={i} transform={at(p)} x="-19" y="-4" width="38" height="8" rx="2.5" fill={i % 2 ? '#f0b94e' : '#e3a233'} />
    ))}
    {/* sliced bavette, fanned out so the pink shows */}
    <path d="M-26-50C2-66 50-48 56-14 60 14 46 34 28 40 8 44-2 30-6 12-12-10-46-30-26-50Z" fill="#2c1511" opacity=".45" transform="translate(3 4)" />
    {([[-16, -36, -38], [0, -29, -28], [15, -19, -18], [28, -6, -8], [37, 10, 4], [40, 27, 16]] as P[]).map((p, i) => (
      <g key={i} transform={at(p)}>
        <rect x="-10" y="-25" width="21" height="50" rx="9" fill="#54261b" />
        <rect x="-6.5" y="-20.5" width="14" height="41" rx="6.5" fill="#b8433f" />
        <rect x="-4" y="-16" width="9" height="32" rx="4.5" fill="#e0706c" />
      </g>
    ))}
    <rect x="-31" y="-24" width="15" height="15" rx="3.5" fill="#ffe79a" transform="rotate(14 -24 -16)" />
    <circle cx="-24" cy="-16" r="1.8" fill="#6f9b3d" />
    <g transform="translate(-12 34) rotate(64)" stroke="#5f8f3f" strokeWidth="3" strokeLinecap="round">
      <path d="M0-30V24" stroke="#6f5a35" strokeWidth="2.2" />
      {[-26, -18, -10, -2, 6, 14].map((y) => <path key={y} d={`M0 ${y}l-8-6M0 ${y + 3}l8-6`} />)}
    </g>
  </Plate>
);

const PIZZA_BUBBLES: P[] = [[-62, -58], [20, -84], [80, -32], [82, 30], [36, 78], [-30, 82], [-80, 28], [-86, -18]];
const Pizza = () => (
  <>
    <circle r="92" fill="#d6913f" />
    <circle r="88" fill="#e9b161" />
    {PIZZA_BUBBLES.map(([x, y], i) => <ellipse key={i} cx={x} cy={y} rx={i % 2 ? 9 : 7} ry={i % 2 ? 6 : 8} fill="#8a4a1c" opacity=".55" transform={`rotate(${i * 45} ${x} ${y})`} />)}
    <circle r="76" fill="#b52f17" />
    <circle r="73" fill="#d4431f" />
    {([[-34, -30, 20], [22, -44, 70], [42, 2, 10], [-6, 6, 140], [-46, 24, 80], [8, 48, 30], [-14, -58, 0], [38, 40, 50]] as P[]).map((p, i) => (
      <path key={i} transform={at(p)} d="M-19-6C-12-18 8-17 17-8 23 2 14 15 0 15-14 16-24 6-19-6Z" fill={i % 3 ? '#fff1cf' : '#ffe6b0'} />
    ))}
    {([[-22, -14], [30, -20], [10, 24], [-34, 44], [50, 24], [2, -36], [-54, -6]] as P[]).map(([x, y], i) => (
      <g key={i}>
        <circle cx={x} cy={y} r="10.5" fill="#8f1f16" />
        <circle cx={x - 1} cy={y - 1} r="9" fill="#bb3325" />
        <circle cx={x - 3} cy={y - 3} r="1.6" fill="#8f1f16" /><circle cx={x + 3} cy={y + 2} r="1.4" fill="#8f1f16" />
      </g>
    ))}
    <Leaf p={[-4, 2, 40]} s={1.05} /><Leaf p={[18, -58, 100]} s={0.95} /><Leaf p={[-46, -34, -30]} s={1.05} /><Leaf p={[30, 50, 160]} s={0.95} /><Leaf p={[-16, 60, 70]} s={0.9} />
    <g stroke="#7c2412" strokeOpacity=".5" strokeWidth="1.6"><path d="M-65-65 65 65M65-65-65 65M0-92V92M-92 0H92" /></g>
  </>
);

const Pasta = () => (
  <Plate rim="#fffdfb" well="#f3eae6" edge="#dfd0cf">
    <g fill="none" strokeLinecap="round">
      <circle r="54" fill="#e2ad4c" />
      {[50, 43, 36, 29, 22, 15, 8].map((r, i) => (
        <g key={r}>
          <ellipse rx={r} ry={r * 0.92} transform={`rotate(${i * 27})`} stroke="#c98d30" strokeWidth="6.6" />
          <ellipse rx={r} ry={r * 0.92} transform={`rotate(${i * 27})`} stroke={i % 2 ? '#f6d27e' : '#fbdf98'} strokeWidth="4.6" />
        </g>
      ))}
      <path d="M-52 16c-10 8-16 4-22 12M46 30c12 2 14 12 22 8M-18-52c-4-10 4-12 0-20" stroke="#c98d30" strokeWidth="6.4" />
      <path d="M-52 16c-10 8-16 4-22 12M46 30c12 2 14 12 22 8M-18-52c-4-10 4-12 0-20" stroke="#fbdf98" strokeWidth="4.4" />
    </g>
    <path d="M-28-18C-20-34 6-36 20-26 36-16 34 8 22 20 8 32-18 30-28 16-36 4-34-8-28-18Z" fill="#a82a17" />
    <path d="M-22-14C-14-27 6-28 17-20 28-12 27 6 17 15 5 24-14 22-22 11-28 3-27-7-22-14Z" fill="#cc4224" />
    {([[-10, -8], [8, -12], [4, 6], [-12, 8], [16, 4]] as P[]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4.6" fill="#8a2413" />)}
    <g fill="#fff8e3">{([[-16, -20, 20], [12, -2, 70], [-4, 14, 120], [20, -16, 10], [-24, 2, 50], [6, 22, 160]] as P[]).map((p, i) => <rect key={i} transform={at(p)} x="-5" y="-1.4" width="10" height="2.8" rx="1" />)}</g>
    <Leaf p={[2, -2, 24]} s={1.15} /><Leaf p={[-9, 5, -70]} s={0.95} />
  </Plate>
);

const Nigiri = ({ p, fish, line }: { p: P; fish: string; line: string }) => (
  <g transform={at(p)}>
    <rect x="-24" y="-11" width="48" height="22" rx="10" fill="#1d1420" opacity=".4" transform="translate(2 3)" />
    <rect x="-23" y="-10" width="46" height="20" rx="9" fill="#fffaf2" />
    <path d="M-26-9C-14-15 14-15 26-9 29-2 29 4 25 10 12 14-12 14-25 10-29 4-29-2-26-9Z" fill={fish} />
    <g stroke={line} strokeWidth="2.2" strokeLinecap="round" fill="none"><path d="M-17-9l-5 17M-7-11l-5 21M3-11l-5 22M13-10l-5 20M22-7l-4 14" /></g>
  </g>
);
const Maki = ({ p, core }: { p: P; core: string }) => (
  <g transform={at(p)}>
    <circle r="14.5" fill="#1d1420" opacity=".4" cx="2" cy="3" />
    <circle r="14.5" fill="#20302a" /><circle r="12" fill="#fffaf2" /><circle r="6" fill={core} /><circle r="2.6" cx="-1" cy="-1" fill="#fff" opacity=".35" />
  </g>
);
const Sushi = () => (
  <Plate rim="#3a2433" well="#2d1a28" edge="#59394e">
    <Nigiri p={[-26, -36, -14]} fish="#f58a5c" line="#ffd9c2" />
    <Nigiri p={[30, -34, -14]} fish="#d9405a" line="#f59aa6" />
    <Nigiri p={[-30, -4, -14]} fish="#f8d9c9" line="#ffffff" />
    <Maki p={[14, 4]} core="#f58a5c" /><Maki p={[45, 0]} core="#8fbf4d" /><Maki p={[1, 34]} core="#f3c43c" /><Maki p={[33, 32]} core="#d9405a" />
    <path d="M-52 26c2-8 14-10 18-3 3 7-1 14-9 14s-12-4-9-11Z" fill="#9cc35a" />
    <path d="M-30 40c6-8 20-6 22 0-4-1-6 3-3 7-8 4-20 1-19-7Z" fill="#f6b3b0" />
  </Plate>
);

const Ramen = () => (
  <>
    <circle r="92" fill="#251a2b" /><circle r="86" fill="#3a2b42" /><circle r="78" fill="#a95a1c" /><circle r="76" fill="#dd8f3c" />
    <g fill="none" stroke="#c98a35" strokeWidth="6.4" strokeLinecap="round">
      {[-34, -22, -10, 2, 14, 26].map((y) => <path key={y} d={`M-60 ${y + 14}c14-14 26 12 40-2s26 12 40 0 22 8 32 0`} />)}
    </g>
    <g fill="none" stroke="#fbe6ad" strokeWidth="4.4" strokeLinecap="round">
      {[-34, -22, -10, 2, 14, 26].map((y) => <path key={y} d={`M-60 ${y + 14}c14-14 26 12 40-2s26 12 40 0 22 8 32 0`} />)}
    </g>
    <path d="M20-74 66-50 46-6 4-28Z" fill="#17261f" /><path d="M24-68 60-49 44-14 10-30Z" fill="#223a2e" />
    <g transform="translate(-30 -34)"><ellipse rx="27" ry="24" fill="#8a4a2c" /><ellipse rx="22" ry="19" fill="#eab58f" /><path d="M0-12C12-12 14 6 2 8S-14 0-8-6 6-4 3 2" fill="none" stroke="#9c5736" strokeWidth="5" strokeLinecap="round" /></g>
    <g transform="translate(34 28)"><ellipse rx="20" ry="24" fill="#fff" transform="rotate(20)" /><circle cx="1" cy="1" r="12" fill="#f08a1d" /><circle cx="-2" cy="-3" r="4.4" fill="#ffc163" /></g>
    <g transform="translate(-8 36)"><ellipse rx="19" ry="23" fill="#fff" transform="rotate(-16)" /><circle r="11.5" fill="#f08a1d" /><circle cx="-3" cy="-4" r="4" fill="#ffc163" /></g>
    <g transform="translate(-52 16)"><circle r="15" fill="#fff" /><path d="M0 0C7-3 6-9-1-9S-10 1-4 6 11 5 10-3" fill="none" stroke="#ee7f9c" strokeWidth="3.4" strokeLinecap="round" /></g>
    <g fill="none" stroke="#6da544" strokeWidth="3">{([[4, 0], [16, 6], [-6, -8], [-30, 44], [12, 58], [52, 0], [-18, 4], [60, 10]] as P[]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4" />)}</g>
  </>
);

const Seafood = () => (
  <Plate rim="#fff" well="#dfe9ea" edge="#c3d2d4">
    <g fill="#f5fbfb">{([[-40, -20, 20], [-20, 44, 60], [44, -30, 10], [30, 44, 40], [-48, 22, 75], [6, -52, 30], [52, 14, 15], [0, 14, 50], [18, -10, 80]] as P[]).map((p, i) => <rect key={i} transform={at(p)} x="-9" y="-9" width="18" height="18" rx="5" />)}</g>
    {[0, 60, 120, 180, 240, 300].map((a, i) => (
      <g key={a} transform={`rotate(${a + 12}) translate(0 -43)`}>
        <path d="M-17 14C-24-4-12-26 2-25 18-25 22-4 15 14 8 24-10 24-17 14Z" fill="#7a6d73" />
        <path d="M-13 11C-19-4-9-21 2-20 14-20 17-3 11 11 6 19-8 19-13 11Z" fill="#efe6e4" />
        <path d="M-8 9C-12-2-5-13 2-12 10-11 11 0 7 8 3 14-5 14-8 9Z" fill={i % 2 ? '#cfc3c0' : '#d9cfc9'} />
        <path d="M-5 6C-7-1-3-8 2-7" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      </g>
    ))}
    <Lemon p={[0, 0, 12]} s={1.1} />
  </Plate>
);

const RICE: P[] = Array.from({ length: 58 }, (_, i) => {
  const a = i * 2.39996;
  const r = 4.6 * Math.sqrt(i);
  return [Math.cos(a) * r * 1.12, Math.sin(a) * r * 0.86, (i * 67) % 180];
});
const Kebab = () => (
  <Plate rim="#fffdf8" well="#f5ece4" edge="#e4d2c4">
    <g transform="translate(8 -22)">
      <ellipse rx="47" ry="35" fill="#efe5d6" /><ellipse rx="44" ry="32" fill="#fffaf0" />
      {RICE.map((p, i) => <ellipse key={i} transform={at(p)} rx="4.6" ry="1.6" fill={i < 22 ? '#f6b21f' : '#f1e6d2'} />)}
    </g>
    {([[-6, 25, -8], [2, 46, -8]] as P[]).map((p, i) => (
      <g key={i} transform={at(p)}>
        <rect x="-52" y="-9" width="104" height="19" rx="9.5" fill="#3c1c11" opacity=".35" transform="translate(2 3)" />
        <rect x="-52" y="-10" width="104" height="20" rx="10" fill="#6b3520" />
        {[-42, -29, -16, -3, 10, 23, 36].map((x) => <rect key={x} x={x} y="-10" width="9" height="20" rx="4.5" fill="#87492c" />)}
        <path d="M-46-5H46" stroke="#b8744d" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="7 9" />
      </g>
    ))}
    <g transform="translate(-50 -10)"><circle r="16" fill="#a82a17" /><circle r="13" cx="-1" cy="-1" fill="#d94a2b" /><path d="M-8-3 8 3M-3-8 3 8" stroke="#4b1a10" strokeWidth="3" strokeLinecap="round" /></g>
    <Leaf p={[50, 12, 60]} s={0.85} /><Leaf p={[42, 20, 110]} s={0.75} />
    <g fill="#9c2742">{([[4, -28], [-10, -18], [22, -16], [14, -36], [-2, -8], [30, -30]] as P[]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.7" />)}</g>
  </Plate>
);

const Curry = () => (
  <>
    <circle r="92" fill="#8a4421" /><circle r="90" fill="#cf7c43" /><circle r="80" fill="#e8a066" /><circle r="78" fill="#7a3a1c" />
    <circle r="73" fill="#d9681d" /><path d="M-70-14C-50-60 20-76 58-44-10-54-50-30-70-14Z" fill="#ee8a35" />
    {([[-28, -20, 20], [22, -26, 60], [34, 18, 10], [-10, 26, 40], [-46, 14, 80], [6, -2, 25]] as P[]).map((p, i) => (
      <g key={i} transform={at(p)}><rect x="-13" y="-11" width="26" height="22" rx="8" fill="#a9430f" /><rect x="-11" y="-10" width="21" height="16" rx="6" fill="#f19b45" /></g>
    ))}
    <path d="M-44-34c26-14 58-2 60 20s-24 34-44 24-16-32 2-34 26 12 14 18" fill="none" stroke="#fff3df" strokeWidth="5.4" strokeLinecap="round" />
    <Leaf p={[30, -46, 30]} s={0.9} /><Leaf p={[40, -40, 90]} s={0.8} /><Leaf p={[-34, 40, 10]} s={0.85} /><Leaf p={[16, 46, -50]} s={0.8} />
    <path d="M-20 52c14 8 32 4 40-8" fill="none" stroke="#c4201f" strokeWidth="6" strokeLinecap="round" /><path d="M20 44l6-6" stroke="#5f8f3f" strokeWidth="5" strokeLinecap="round" />
    <path d="M-66-40A78 78 0 0 1-30-72" stroke="#ffd9b0" strokeOpacity=".7" strokeWidth="5" fill="none" strokeLinecap="round" />
  </>
);

const Taco = ({ p, top }: { p: P; top: string }) => (
  <g transform={at(p)}>
    <path d="M-42 12C-40-22 40-22 42 12Z" fill="#5a3410" opacity=".3" transform="translate(3 5)" />
    <path d="M-42 6C-40-30 40-30 42 6Z" fill="#e2a93b" />
    <g>{[-32, -22, -12, -2, 8, 18, 28].map((x, i) => <circle key={x} cx={x} cy={i % 2 ? -1 : 3} r="7.5" fill={i % 3 === 0 ? '#79ad47' : i % 3 === 1 ? top : '#a9502c'} />)}</g>
    <path d="M-42 6C-38 20 38 20 42 6 30 10-30 10-42 6Z" fill="#f6c95c" />
    <path d="M-34 8c20 5 48 5 68 0" stroke="#d99c30" strokeWidth="1.6" fill="none" />
    <g stroke="#e46a96" strokeWidth="2.6" strokeLinecap="round" fill="none"><path d="M-20-4c4-6 10-6 13-1M4-5c4-5 11-4 13 1" /></g>
  </g>
);
const Tacos = () => (
  <Plate rim="#f4e4d8" well="#ead2c1" edge="#d3b19a">
    <Taco p={[-6, -36, -10]} top="#e8482e" /><Taco p={[4, 2, -10]} top="#f2c53d" /><Taco p={[-2, 40, -10]} top="#e8482e" />
    <Lemon p={[60, 24, 20]} s={0.85} rind="#6ea53b" flesh="#c9e08a" />
    <Leaf p={[-56, 14, 20]} s={0.75} /><Leaf p={[50, -34, 100]} s={0.75} />
  </Plate>
);

const Dip = ({ p, bowl, fill, swirl, dots }: { p: P; bowl: string; fill: string; swirl: string; dots?: string }) => (
  <g transform={at(p)}>
    <circle r="27" fill="#2a1030" opacity=".22" cx="2" cy="4" /><circle r="27" fill={bowl} /><circle r="22.5" fill={fill} />
    <path d="M-12 2C-12-10 10-12 12 0S-4 12-5 3 5-2 4 3" fill="none" stroke={swirl} strokeWidth="4" strokeLinecap="round" />
    {dots ? <g fill={dots}><circle cx="-8" cy="12" r="2.6" /><circle cx="10" cy="-11" r="2.4" /><circle cx="13" cy="8" r="2.2" /><circle cx="-13" cy="-9" r="2" /></g> : null}
  </g>
);
const Mezze = () => (
  <>
    <circle r="92" fill="#7d4a27" /><circle r="89" fill="#b87a47" /><circle r="80" fill="#c78a55" />
    <g stroke="#a86c3c" strokeWidth="2" fill="none" opacity=".6"><path d="M-74-30C-30-20 30-40 76-24M-78 12C-20 2 20 24 78 8M-66 44C-20 36 20 52 62 46" /></g>
    <Dip p={[-34, -42]} bowl="#fff" fill="#ecd3a0" swirl="#f9e9c6" dots="#c4431f" />
    <Dip p={[32, -44]} bowl="#2f5d62" fill="#c22762" swirl="#e77aa2" dots="#fff" />
    <Dip p={[57, 14]} bowl="#fff" fill="#fbfaf4" swirl="#dfe9cd" dots="#6da544" />
    <Dip p={[-56, 16]} bowl="#8f2f1f" fill="#7b4a2f" swirl="#b07a52" dots="#e9c15b" />
    <g transform="translate(2 8)">
      <circle r="24" fill="#2a1030" opacity=".2" cx="2" cy="4" /><circle r="24" fill="#fff" />
      {([[-9, -8], [6, -11], [12, 3], [0, 3], [-12, 6], [3, 14], [-5, 15]] as P[]).map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="6.4" fill={i % 2 ? '#4a3158' : '#8aa03a'} /><circle cx={x - 2} cy={y - 2} r="1.5" fill="#fff" opacity=".6" /></g>)}
    </g>
    {([[4, 60, 10], [-26, 60, -30], [32, 56, 40]] as P[]).map((p, i) => <path key={i} transform={at(p)} d="M-17 13C-14-12 14-12 17 13Z" fill="#efc987" stroke="#c98f4a" strokeWidth="1.6" />)}
  </>
);

const Garden = () => (
  <Plate rim="#eef0e2" well="#dfe5cd" edge="#c5cfa9">
    {([[-30, -28, -40], [-4, -46, 10], [28, -32, 50], [46, -4, 90], [30, 32, 130], [0, 46, 180], [-32, 30, 220], [-48, -2, 270]] as P[]).map((p, i) => (
      <g key={i} transform={at(p)}><path d="M0-27C20-18 20 12 0 25-20 12-20-18 0-27Z" fill={i % 2 ? '#7fae4b' : '#4f8a3c'} /><path d="M0-22V20M0-8l9-8M0-8l-9-8M0 5l10-8M0 5-10-3" stroke="#fff" strokeOpacity=".32" strokeWidth="1.8" fill="none" /></g>
    ))}
    {([[-14, -12], [16, 14], [-20, 20]] as P[]).map(([x, y], i) => <g key={i} transform={`translate(${x} ${y})`}><circle r="13" fill="#d42a63" /><circle r="11" fill="#fff" /><circle r="5" fill="#fbe3ec" /></g>)}
    {([[20, -18], [-2, 30], [36, 8]] as P[]).map(([x, y], i) => <g key={i} transform={`translate(${x} ${y}) rotate(${i * 40})`}><circle r="12" fill="#c5301c" /><circle r="9.4" fill="#ea5a3c" /><path d="M-6 0H6M0-6V6" stroke="#f8b39c" strokeWidth="3" strokeLinecap="round" /></g>)}
    <g fill="#e9bd62">{([[4, -4], [10, 4], [-6, 6], [2, 10], [-34, 4], [26, 26]] as P[]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="5" />)}</g>
    <g transform="translate(-30 -16)">{[0, 72, 144, 216, 288].map((a) => <ellipse key={a} transform={`rotate(${a}) translate(0 -7)`} rx="4.6" ry="7" fill="#8b5bb5" />)}<circle r="3.6" fill="#f6c43c" /></g>
  </Plate>
);

const Brunch = () => (
  <Plate rim="#fff" well="#f8f1ee" edge="#ead9d6">
    <g transform="translate(-34 -30) rotate(-18)"><path d="M-25-22C-14-30 14-30 25-22 28-10 24-4 24 6 24 18 26 24 18 27H-18C-26 24-24 18-24 6-24-4-28-10-25-22Z" fill="#a8622a" /><path d="M-20-18C-10-25 10-25 20-18 22-8 19-3 19 6V20H-19V6C-19-3-22-8-20-18Z" fill="#f1cb8a" /></g>
    <path d="M-20-8C-8-24 14-26 24-16 40-18 58-4 52 12 58 28 38 42 22 36 8 44-14 38-18 26-34 20-32 0-20-8Z" fill="#fff" stroke="#efe4e4" strokeWidth="2" />
    <circle cx="8" cy="8" r="13.5" fill="#f29a1c" /><circle cx="8" cy="8" r="12" fill="#ffb52e" /><circle cx="4" cy="3" r="4" fill="#ffe08c" />
    <circle cx="36" cy="10" r="12" fill="#f29a1c" /><circle cx="36" cy="10" r="10.6" fill="#ffb52e" /><circle cx="32.6" cy="6" r="3.4" fill="#ffe08c" />
    {([[-44, 22, 60], [-38, 32, 48], [-30, 41, 36], [-20, 48, 24]] as P[]).map((p, i) => <g key={i} transform={at(p)}><path d="M-6-19C8-16 8 16-6 19 0 8 0-8-6-19Z" fill="#5f8f3f" /><path d="M-5-15C4-12 4 12-5 15 0 7 0-7-5-15Z" fill="#cfe08a" /></g>)}
    {([[26, -42], [42, -32], [14, -50]] as P[]).map(([x, y], i) => <g key={i}><circle cx={x} cy={y} r="8.6" fill="#c5301c" /><circle cx={x - 2} cy={y - 2} r="2.8" fill="#f59a86" /></g>)}
    <g fill="#3a2433">{([[4, 14], [14, 2], [32, 16], [41, 6], [20, 22], [-6, 6]] as P[]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1" />)}</g>
  </Plate>
);

/** Many small bowls around the rice, which is the whole point of it. */
const BOWLS: [x: number, y: number, r: number, fill: string, light: string][] = [
  [0, -57, 21, '#7a3417', '#a8512a'], [45, -36, 20, '#d9a62b', '#f0c95a'], [56, 12, 20, '#4e7f34', '#7eab52'], [27, 52, 21, '#b3301c', '#d9553a'],
  [-27, 52, 21, '#c98b4a', '#e8b678'], [-56, 12, 20, '#e8dfae', '#fbf6d8'], [-45, -36, 20, '#5b2a14', '#8a4a26'],
];
const Rijsttafel = () => (
  <>
    <circle r="92" fill="#8a4f24" /><circle r="88" fill="#a9662f" />
    <g fill="none" stroke="#8a4f24" strokeOpacity=".5" strokeWidth="2">{[-60, -36, -12, 12, 36, 60].map((y) => <path key={y} d={`M${-Math.sqrt(7600 - y * y)} ${y}C-30 ${y - 5} 30 ${y + 5} ${Math.sqrt(7600 - y * y)} ${y}`} />)}</g>
    {BOWLS.map(([x, y, r, fill, light], i) => (
      <g key={i} transform={`translate(${x} ${y})`}>
        <circle r={r} cx="2" cy="3" fill="#2a1030" opacity=".3" /><circle r={r} fill="#fff" /><circle r={r - 1} fill="none" stroke="#e2d7e4" strokeWidth="1.4" /><circle r={r - 4} fill={fill} />
        <path d={`M${-r * 0.55} ${r * 0.1}C${-r * 0.3} ${-r * 0.6} ${r * 0.4} ${-r * 0.55} ${r * 0.52} ${-r * 0.05} ${r * 0.4} ${r * 0.45} ${-r * 0.35} ${r * 0.6} ${-r * 0.55} ${r * 0.1}Z`} fill={light} />
      </g>
    ))}
    <g transform="translate(0 -57)" stroke="#f3d9a4" strokeWidth="2.4" strokeLinecap="round"><path d="M-11-13 9 12M-3-15 14 5" /></g>
    <Leaf p={[56, 10, 30]} s={0.62} /><Leaf p={[-29, 49, -40]} s={0.55} fill="#6d9c3c" />
    <g fill="#fff" fillOpacity=".8">{([[24, 48], [31, 56], [22, 57]] as P[]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.8" />)}</g>
    <circle r="31" cx="2" cy="4" fill="#2a1030" opacity=".3" /><circle r="31" fill="#fff" /><circle r="30" fill="none" stroke="#e2d7e4" strokeWidth="1.4" />
    <circle r="23" fill="#e9d9b2" /><circle r="21" cx="-1" cy="-1" fill="#fffaf0" />
    <g fill="#e6d8bd">{([[-9, -7, 20], [3, -11, 70], [10, -2, 120], [-4, 3, 40], [6, 9, 10], [-11, 7, 100], [1, -2, 160]] as P[]).map((p, i) => <rect key={i} transform={at(p)} x="-4" y="-1.3" width="8" height="2.6" rx="1.3" />)}</g>
    <path d="M-8-3C-3-9 7-8 9-1M-5 5C1 1 6 2 9 6" fill="none" stroke="#c9862f" strokeWidth="2.6" strokeLinecap="round" />
  </>
);

/** Bitterballen, bread and mustard. */
const Ball = ({ p, open }: { p: P; open?: boolean }) => (
  <g transform={at(p)}>
    <circle r="16" cx="2" cy="3" fill="#2a1030" opacity=".28" /><circle r="16" fill="#8f4a17" /><circle r="14.6" cx="-.8" cy="-.8" fill="#c0762c" />
    {open ? <><circle r="11.4" fill="#7a3f1a" /><circle r="10" fill="#c99a63" /><path d="M-5-2C-2-6 4-5 5-1 5 4-3 6-5-2Z" fill="#9b6537" /></>
      : <g fill="#e2a552">{([[-6, -5], [3, -8], [7, 1], [-2, 2], [-8, 4], [3, 8], [0, -3]] as P[]).map(([x, y], i) => <circle key={i} cx={x} cy={y} r={i % 2 ? 1.7 : 2.3} />)}</g>}
  </g>
);
const Dutch = () => (
  <Plate rim="#fff" well="#f4eee6" edge="#dcd3e0">
    <g fill="none" stroke="#9a86b8" strokeWidth="2.2">{Array.from({ length: 16 }, (_, i) => <path key={i} transform={`rotate(${i * 22.5})`} d="M-6-79C-3-86 3-86 6-79M0-79V-75" />)}</g>
    <Ball p={[-28, -30]} /><Ball p={[4, -38]} /><Ball p={[-40, 2]} /><Ball p={[-9, -7]} open /><Ball p={[24, -14]} />
    <g transform="translate(-16 36)"><circle r="19" cx="2" cy="3" fill="#2a1030" opacity=".25" /><circle r="19" fill="#fff" /><circle r="18" fill="none" stroke="#dcd3e0" strokeWidth="1.5" /><circle r="14" fill="#b07d12" /><circle r="13" cx="-.6" cy="-.6" fill="#e2b02c" /><path d="M-7-1C-4-7 5-7 7-1 6 4-1 5-2 1" fill="none" stroke="#b98a14" strokeWidth="2.6" strokeLinecap="round" /></g>
    <g transform="translate(37 26) rotate(28)"><rect x="-22" y="-15" width="44" height="30" rx="7" fill="#6d3d1e" /><rect x="-19" y="-12" width="38" height="24" rx="5" fill="#a9713f" /><path d="M-15-8H15V8H-15Z" fill="#f3c53d" /><path d="M-15-8H15V8H-15Z" fill="none" stroke="#d9a31f" strokeWidth="1.6" /><circle cx="-6" cy="-1" r="2.2" fill="#d9a31f" /><circle cx="6" cy="3" r="2.8" fill="#d9a31f" /><circle cx="5" cy="-5" r="1.6" fill="#d9a31f" /></g>
    <Leaf p={[12, 48, 70]} s={0.8} /><Leaf p={[47, -12, 10]} s={0.7} />
  </Plate>
);

export const DISH: Record<Taste, () => ReactNode> = {
  steak: Steak, pizza: Pizza, pasta: Pasta, sushi: Sushi, ramen: Ramen, seafood: Seafood,
  kebab: Kebab, curry: Curry, tacos: Tacos, mezze: Mezze, garden: Garden, brunch: Brunch,
  rijsttafel: Rijsttafel, dutch: Dutch,
};
