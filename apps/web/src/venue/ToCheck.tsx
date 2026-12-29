import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { RealWorld, VenueToReview } from '@sento/core';
import { useLanguage } from '../i18n/index.tsx';
import { CountryMap } from '../map/CountryMap.tsx';
import { Button, Empty, Loading, useRun, useSay } from '../ui/kit.tsx';

const KEY = ['to-check'];

function Place({ v, real }: { v: VenueToReview; real: RealWorld }) {
  const { t, f } = useLanguage();
  const client = useQueryClient();
  const say = useSay();
  const [busy, run] = useRun();
  const decide = (verdict: 'approve' | 'decline') => run(async () => {
    client.setQueryData(KEY, await real.review(v.id, verdict));
    say(t(verdict === 'approve' ? 'check.approved' : 'check.declined', { name: v.name }), 'good');
  });
  return (
    <li className="to-check">
      <div><h3>{v.name}</h3>
        <p>{t('card.where', { what: t(v.kind === 'bar' ? 'new.bar' : 'new.restaurant'), area: f.parts(v.area, v.town) })}</p>
        <p className="hint">{t('check.owner', { name: v.owner.name, email: v.owner.email })}</p>
        <p><b>{t('check.number', { n: v.registration })}</b> <a href={`https://www.kvk.nl/zoeken/?source=all&q=${v.registration}`} target="_blank" rel="noreferrer">{t('check.lookup')}</a></p></div>
      <div className="map-box"><CountryMap home={v.location} focus={{ at: v.location, zoom: 15 }} /></div>
      <div className="two-buttons"><Button kind="line" busy={busy} onClick={() => decide('decline')}>{t('check.decline')}</Button><Button icon="check" busy={busy} onClick={() => decide('approve')}>{t('check.approve')}</Button></div>
    </li>
  );
}

/** For whoever runs the site: new places, before guests see them. */
export function ToCheck({ real }: { real: RealWorld }) {
  const { t } = useLanguage();
  const list = useQuery({ queryKey: KEY, queryFn: () => real.newVenues(), refetchInterval: 60_000 });
  if (list.isPending) return <Loading />;
  if (!list.data?.length) return <Empty title={t('check.none')}>{t('check.none_text')}</Empty>;
  return <div className="edit-page"><h2>{t('check.title')}</h2><p className="hint">{t('check.text')}</p><ul className="to-check-list">{list.data.map((v) => <Place key={v.id} v={v} real={real} />)}</ul></div>;
}
