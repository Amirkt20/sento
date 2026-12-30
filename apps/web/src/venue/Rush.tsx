import { useFormats, useText } from '../i18n/index.tsx';

export interface Slot {
  at: number;
  time: string;
  guests: number;
}

/** How high the tallest one gets, in pixels. */
const TALL = 62;

/** How many guests come in when, so that the kitchen sees the rush before it is there. */
export function Rush({ slots, most }: { slots: readonly Slot[]; most: number | null }) {
  const t = useText();
  const f = useFormats();
  const peak = Math.max(...slots.map((s) => s.guests));
  const high = (n: number) => Math.round((n / Math.max(peak, most ?? 0, 1)) * TALL);
  // With a limit it matters where that is reached. Without one, where most of them come.
  const full = (s: Slot) => (most ? s.guests >= most : s.guests === peak && peak > 0);
  return (
    <div className="rush">
      {most ? <p style={{ bottom: high(most) }}><small>{t('host.most', { n: most })}</small></p> : null}
      <ol>
        {slots.map((s, i) => (
          <li key={s.at} title={f.parts(s.time, t('people', { n: s.guests }))}>
            <span data-full={full(s) || undefined}>{s.guests ? <b aria-hidden="true">{f.number(s.guests)}</b> : null}<i style={{ height: high(s.guests) }} /></span>
            <time aria-hidden="true">{slots.length < 8 || i % 2 === 0 ? s.time : null}</time><span className="sr">{f.parts(s.time, t('people', { n: s.guests }))}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
