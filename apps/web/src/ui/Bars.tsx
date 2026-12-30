import { useFormats } from '../i18n/index.tsx';

export interface Bar {
  key: string;
  /** Said when somebody points at it. */
  label: string;
  value: number;
  /** Stands under the bar, for some of them. */
  tick?: string | undefined;
}

const [WIDTH, HEIGHT] = [560, 150];

/** One bar for each day or week. The tallest has its number on top. */
export function Bars({ bars, label }: { bars: Bar[]; label: string }) {
  const f = useFormats();
  const best = bars.reduce((a, b) => (b.value > a.value ? b : a));
  const step = WIDTH / bars.length;
  const tall = (value: number) => (value / Math.max(1, best.value)) * (HEIGHT - 22);
  const gap = Math.min(4, step * 0.12);
  return (
    <svg className="bars" viewBox={`0 0 ${WIDTH} ${HEIGHT + 24}`} role="img" aria-label={label}>
      <path d={`M0 ${HEIGHT}H${WIDTH}`} className="axis" />
      {bars.map((b, i) => (
        <g key={b.key}><title>{`${b.label}: ${f.number(b.value)}`}</title><rect x={i * step} y={0} width={step} height={HEIGHT} fill="transparent" /><rect x={i * step + gap / 2} y={HEIGHT - tall(b.value)} width={step - gap} height={tall(b.value)} rx="3" className={b === best ? 'bar best' : 'bar'} />
          {b.tick ? <text x={i * step + gap / 2} y={HEIGHT + 17}>{b.tick}</text> : null}</g>
      ))}
      {best.value > 0 ? <text x={bars.indexOf(best) * step + step / 2} y={HEIGHT - tall(best.value) - 6} textAnchor="middle" className="peak">{f.number(best.value)}</text> : null}
    </svg>
  );
}
