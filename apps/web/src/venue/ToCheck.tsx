import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { addressOf, type RealWorld, type ReportedVenue, type ReportVerdict, type VenueToReview } from '@sento/core';
import { useLanguage } from '../i18n/index.tsx';
import { CountryMap } from '../map/CountryMap.tsx';
import { Button, Empty, Failed, Field, Loading, Sheet, useRun, useSay } from '../ui/kit.tsx';

const KEY = ['to-check'];
const REPORTS = ['reported'];

/** Whether somebody finds it there is the quickest way to see that it is real. */
const search = (v: VenueToReview): string => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name}, ${addressOf(v)}`)}`;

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
        {v.contact ? <p>{f.parts(`${v.contact.street}, ${v.contact.postcode}`, v.contact.phone)}{v.contact.website ? <><br /><a href={v.contact.website} target="_blank" rel="noreferrer nofollow">{v.contact.website}</a></> : null}</p> : null}
        <p className="hint">{t('check.owner', { name: v.owner.name, email: v.owner.email })}</p>
        <p><b>{t('check.number', { n: v.registration })}</b> <a href={`https://www.kvk.nl/zoeken/?source=all&q=${v.registration}`} target="_blank" rel="noreferrer">{t('check.lookup')}</a> <a href={search(v)} target="_blank" rel="noreferrer">{t('check.maps')}</a></p></div>
      <div className="map-box"><CountryMap home={v.location} focus={{ at: v.location, zoom: 15 }} /></div>
      <div className="two-buttons"><Button kind="line" busy={busy} onClick={() => decide('decline')}>{t('check.decline')}</Button><Button icon="check" busy={busy} onClick={() => decide('approve')}>{t('check.approve')}</Button></div>
    </li>
  );
}

/** What people say about a place that is open, and what to do about it. Nothing here is lost: a place that goes offline can come back. */
function Reported({ v, real }: { v: ReportedVenue; real: RealWorld }) {
  const { t, f } = useLanguage();
  const client = useQueryClient();
  const say = useSay();
  const [busy, run] = useRun();
  const [asking, setAsking] = useState<'offline' | 'call_off' | null>(null);
  const [reason, setReason] = useState('');
  const act = (work: () => Promise<ReportedVenue[]>, done: string) => run(async () => {
    client.setQueryData(REPORTS, await work());
    say(done, 'good');
    setAsking(null);
  });
  const judge = (verdict: ReportVerdict, why?: string) => act(() => real.judge(v.id, verdict, why), t(`reported.done_${verdict}`, { name: v.name }));
  const offline = v.state === 'offline';
  return (
    <li className="to-check">
      <div><h3>{v.name}</h3><p>{t('card.where', { what: t(v.kind === 'bar' ? 'new.bar' : 'new.restaurant'), area: f.parts(v.area, v.town) })}</p>
        {offline ? <p><b>{t('reported.is_offline')}</b></p> : <p><a href={`/venue/${v.id}`} target="_blank" rel="noreferrer">{t('reported.see')}</a></p>}
        {v.bookings ? <p className="hint">{t('reported.bookings', { n: v.bookings })}</p> : null}</div>
      {v.reports.length ? <ul className="news">{v.reports.map((r, i) => <li key={i}><span><b>{t(`report.${r.reason}`)}</b>{r.text ? <><br /><span dir="auto">{r.text}</span></> : null}<br /><small>{f.parts(f.longDay(r.createdAt.slice(0, 10)), r.from ?? t('reported.nobody'))}</small></span></li>)}</ul> : null}
      <div className="two-buttons">
        {offline ? (
          <>{v.bookings ? <Button kind="danger" busy={busy} onClick={() => setAsking('call_off')}>{t('closed.call_off', { n: v.bookings })}</Button> : null}<Button kind="line" busy={busy} onClick={() => judge('online')}>{t('reported.online')}</Button></>
        ) : <><Button kind="line" busy={busy} onClick={() => judge('fine')}>{t('reported.fine')}</Button><Button kind="danger" icon="lock" busy={busy} onClick={() => setAsking('offline')}>{t('reported.offline')}</Button></>}
      </div>
      {asking === 'offline' ? (
        <Sheet title={t('reported.sure', { name: v.name })} onClose={() => setAsking(null)} footer={<><Button kind="line" onClick={() => setAsking(null)}>{t('kit.cancel')}</Button><Button kind="danger" busy={busy} disabled={!reason.trim()} onClick={() => judge('offline', reason.trim())}>{t('reported.offline')}</Button></>}>
          <p>{t('reported.sure_text')}</p>
          <Field label={t('reported.reason')} hint={t('reported.reason_hint')}>{(id) => <textarea id={id} rows={3} maxLength={500} dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        </Sheet>
      ) : asking === 'call_off' ? (
        <Sheet title={t('reported.call_off', { n: v.bookings })} onClose={() => setAsking(null)} footer={<><Button kind="line" onClick={() => setAsking(null)}>{t('kit.cancel')}</Button><Button kind="danger" busy={busy} onClick={() => act(() => real.callOffAll(v.id), t('reported.called_off'))}>{t('closed.call_off', { n: v.bookings })}</Button></>}>
          <p>{t('reported.call_off_text')}</p>
        </Sheet>
      ) : null}
    </li>
  );
}

/** For whoever runs the site: new places before guests see them, and what people say is wrong. */
export function ToCheck({ real }: { real: RealWorld }) {
  const { t } = useLanguage();
  const list = useQuery({ queryKey: KEY, queryFn: () => real.newVenues(), refetchInterval: 60_000 });
  const reported = useQuery({ queryKey: REPORTS, queryFn: () => real.reported(), refetchInterval: 60_000 });
  if (list.isPending || reported.isPending) return <Loading />;
  if (list.isLoadingError || reported.isLoadingError) return <Failed again={() => Promise.all([list.refetch(), reported.refetch()])} />;
  if (!list.data?.length && !reported.data?.length) return <Empty title={t('check.none')}>{t('check.none_text')}</Empty>;
  return (
    <div className="edit-page">
      {reported.data?.length ? <section><h2>{t('reported.title')}</h2><p className="hint">{t('reported.text')}</p><ul className="to-check-list">{reported.data.map((v) => <Reported key={v.id} v={v} real={real} />)}</ul></section> : null}
      {list.data?.length ? <section><h2>{t('check.title')}</h2><p className="hint">{t('check.text')}</p><ul className="to-check-list">{list.data.map((v) => <Place key={v.id} v={v} real={real} />)}</ul></section> : null}
    </div>
  );
}
