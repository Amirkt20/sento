import { useQuery } from '@tanstack/react-query';
import { addDays, type RealWorld } from '@sento/core';
import { useFormats, useText } from '../i18n/index.tsx';
import { Bars } from '../ui/Bars.tsx';
import { Button, Empty, Loading } from '../ui/kit.tsx';

/** How the whole site is doing, for whoever runs it. */
export function Numbers({ real }: { real: RealWorld }) {
  const t = useText();
  const f = useFormats();
  const q = useQuery({ queryKey: ['numbers'], queryFn: () => real.numbers(), refetchInterval: 600_000 });
  if (q.isPending) return <Loading />;
  if (q.isLoadingError) return <Empty title={t('error.load')} action={<Button onClick={() => q.refetch()}>{t('kit.again')}</Button>} />;
  const n = q.data;
  const sum = (weeks: typeof n.weeks) => weeks.reduce((a, w) => a + w.bookings, 0);
  const [recent, all] = [sum(n.weeks.slice(-4)), sum(n.weeks)];
  const week = (from: string) => f.day(from, '');
  return (
    <div className="edit-page insights">
      <h2>{t('numbers.title')}</h2><p className="hint">{t(n.trial ? 'numbers.trial' : 'numbers.text')}</p>
      <dl className="figures">
        <div><dd>{f.number(n.guests.all)}</dd><dt>{t('numbers.guests', { n: n.guests.all, new: f.number(n.guests.fresh) })}</dt></div>
        <div><dd>{f.number(n.places.open)}</dd><dt>{t('numbers.places', { n: n.places.open, waiting: f.number(n.places.waiting) })}</dt></div>
        <div><dd>{f.number(recent)}</dd><dt>{t('numbers.recent', { n: recent })}</dt></div>
      </dl>
      <section><h3>{t('numbers.weeks')}</h3>
        {all === 0 ? <p className="hint">{t('numbers.none')}</p> : <Bars label={t('numbers.weeks_label', { n: all })} bars={n.weeks.map((w, i) => ({ key: w.from, value: w.bookings, label: f.parts(t('offer.range', { from: week(w.from), to: week(addDays(w.from, 6)) })), tick: i % 3 === 0 ? week(w.from) : undefined }))} />}</section>
      <section><h3>{t('numbers.evenings')}</h3>
        <dl className="figures">
          <div><dd>{f.number(n.evenings.people)}</dd><dt>{t('numbers.people', { n: n.evenings.people })}</dt></div>
          <div><dd>{n.evenings.came + n.evenings.missed ? `${f.number(Math.round((n.evenings.came / (n.evenings.came + n.evenings.missed)) * 100))}%` : '–'}</dd><dt>{t('insights.kept')}</dt></div>
          {n.money.map((m) => <div key={m.currency}><dd>{f.money(m.deposits, m.currency)}</dd><dt>{t('numbers.deposits', { price: f.money(m.earned, m.currency) })}</dt></div>)}
        </dl></section>
      {n.top.length ? <section><h3>{t('numbers.top')}</h3><ul className="team">{n.top.map((v) => <li key={v.id}><span><b>{v.name}</b><small>{v.sample ? t('numbers.sample', { town: v.town }) : v.town}</small></span><b>{f.number(v.bookings)}</b></li>)}</ul></section> : null}
    </div>
  );
}
