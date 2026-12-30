import { useId, useState } from 'react';
import {
  addressOf, DIETS, HOST, routeTo, seatsOf, SentoError, splitBill, tableOf,
  type Answer, type FloorTable, type GuestReservation, type Invitation, type TableGuest,
} from '@sento/core';
import { useAction, useApi, useInvitation, useMarkets } from '../api/context.tsx';
import { VenueTable } from '../art/Tabletop.tsx';
import { TableArt } from '../floor/FloorPlan.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AppFrame, Button, Chip, Empty, Failed, Field, Loading, Stepper, useExplain, useRun, useSay } from '../ui/kit.tsx';
import { LegalLinks, useLinks } from '../ui/links.tsx';
import { toLocalDay } from './plan.tsx';
import { toggled } from './Onboarding.tsx';

type Person = Pick<TableGuest, 'id' | 'name' | 'coming' | 'seat'>;

/** The table with its chairs, and who sits where. A chair that is free can be taken. */
export function Chairs({ table, people, mine, onPick }: { table: FloorTable; people: readonly Person[]; mine: number | null; onPick?: (seat: number) => void }) {
  const t = useText();
  const seats = seatsOf(table);
  const at = (i: number) => people.find((p) => p.coming && p.seat === i);
  const [w, h] = [Math.max(...seats.map((s) => Math.abs(s.x)), table.w / 2) + 52, Math.max(...seats.map((s) => Math.abs(s.y)), table.h / 2) + 52];
  return (
    <svg className="chairs" viewBox={`${-w} ${-h} ${w * 2} ${h * 2}`} style={{ maxWidth: w * 1.7 }} role="group" aria-label={t('join.chair')}>
      <TableArt table={{ ...table, rot: 0 }} look="plain" label={false} />
      {seats.map((s, i) => {
        const who = i === mine ? null : at(i);
        const free = !who && i !== mine;
        const name = who ? t('join.chair_taken', { n: i + 1, name: who.name }) : t('join.chair_name', { n: i + 1 });
        return (
          <g key={i} transform={`translate(${s.x * 1.14} ${s.y * 1.14})`} className="seat" data-state={i === mine ? 'mine' : who ? 'taken' : 'free'}
            role={onPick && !who ? 'button' : 'img'} tabIndex={onPick && !who ? 0 : undefined} aria-label={name} aria-pressed={onPick && !who ? i === mine : undefined}
            onClick={() => (free || i === mine) && onPick?.(i)} onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !who) (e.preventDefault(), onPick?.(i));
            }}>
            <circle r="24" /><text dy=".35em">{who ? who.name.slice(0, 2) : i === mine ? '✓' : ''}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Copies when it may, and otherwise shows the text to copy by hand. */
/** On a phone the link goes straight to a chat. Everywhere else it is copied. */
export function CopyButton({ text, label, done }: { text: string; label: string; done: string }) {
  const say = useSay();
  const t = useText();
  const [byHand, setByHand] = useState(false);
  if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
    return <Button wide kind="soft" icon="link" onClick={() => void navigator.share({ url: text }).catch(() => {})}>{t('invite.share')}</Button>;
  }
  return (
    <>
      <Button wide kind="soft" icon="link" onClick={() => navigator.clipboard?.writeText(text).then(() => say(done, 'good'), () => setByHand(true)) ?? setByHand(true)}>{label}</Button>
      {byHand ? <Field label={t('invite.by_hand')}>{(id) => <input id={id} readOnly value={text} onFocus={(e) => e.target.select()} />}</Field> : null}
    </>
  );
}

/** On the booking: one link for everybody, and who has answered. */
export function Invite({ r }: { r: GuestReservation }) {
  const t = useText();
  const links = useLinks();
  const [busy, run] = useRun();
  const make = useAction((a, id: string) => a.invite(id), ['reservations']);
  if (r.party < 2) return null;
  const people = tableOf(r);
  const url = r.invite ? links.join(r.invite) : null;
  return (
    <section className="invite">
      <h2>{t('invite.title')}</h2><p className="hint">{t('invite.text')}</p>
      {url ? (
        <>
          <ul className="people">{people.map((p) => <li key={p.id} data-no={!p.coming || undefined}><b>{p.name}</b>{p.coming ? null : <small>{t('invite.no')}</small>}</li>)}</ul>
          <p className="strong">{t('invite.coming', { n: people.filter((p) => p.coming).length, party: r.party })}</p>
          {links.shareable ? <CopyButton text={url} label={t('invite.copy')} done={t('invite.copied')} /> : <p className="hint">{t('invite.preview')}</p>}
          <a className={links.shareable ? 'text-link' : 'button line wide'} href={url} {...(links.shareable ? { target: '_blank', rel: 'noreferrer' } : {})}><span>{t('invite.open')}</span></a>
        </>
      ) : <Button wide kind="soft" icon="people" busy={busy} onClick={() => run(() => make.mutateAsync(r.id))}>{t('invite.make')}</Button>}
    </section>
  );
}

/** Splits what was left to pay. The first few carry the odd cents. */
export function GoDutch({ due, currency, party, venue }: { due: number; currency: string; party: number; venue: string }) {
  const t = useText();
  const f = useFormats();
  const [n, setN] = useState(Math.max(2, party));
  const shares = splitBill(due, n);
  const [most, least] = [shares[0]!, shares.at(-1)!];
  const more = shares.filter((x) => x === most).length;
  return (
    <section className="dutch"><h2>{t('dutch.title')}</h2><p className="hint">{t('dutch.text')}</p>
      <Stepper label={t('dutch.title')} value={n} min={2} max={20} onChange={setN} show={(x) => t('people', { n: x })} />
      <p className="dutch-sum" aria-live="polite">{most === least ? t('dutch.each', { price: f.money(most, currency) }) : t('dutch.uneven', { n: more, price: f.money(most, currency), less: f.money(least, currency) })}</p>
      <CopyButton text={t('dutch.message', { venue, price: f.money(most, currency) })} label={t('dutch.copy')} done={t('invite.copied')} />
    </section>
  );
}

/** What a friend sees after opening the link. No account, no app to install. */
export function Join({ token }: { token: string }) {
  const t = useText();
  const links = useLinks();
  const invitation = useInvitation(token);
  if (invitation.isPending) return <AppFrame className="guest center" mode="day"><Loading /></AppFrame>;
  const i = invitation.data;
  return (
    <AppFrame className="guest join" mode={i?.venue.kind === 'bar' ? 'night' : 'day'}>
      <main><div className="scroller">{i ? <JoinTable key={i.mine?.id ?? 'new'} token={token} i={i} /> : !(invitation.error instanceof SentoError && invitation.error.code === 'not_found') ? <Failed again={invitation.refetch} /> : (
        <Empty title={t('join.missing')} action={<a className="button main" href={links.guest}><span>{t('join.own')}</span></a>}>{t('join.missing_text')}</Empty>
      )}</div></main>
    </AppFrame>
  );
}

function JoinTable({ token, i }: { token: string; i: Invitation }) {
  const t = useText();
  const f = useFormats();
  const api = useApi();
  const id = useId();
  const links = useLinks();
  const explain = useExplain();
  const market = useMarkets().data?.find((m) => m.id === i.venue.marketId);
  const [draft, setDraft] = useState<Answer>(i.mine ?? { name: '', coming: true, diets: [], seat: null });
  const [editing, setEditing] = useState(!i.mine);
  const say = useAction((a, input: Answer) => a.answer(token, input), ['invitation']);
  const send = (coming: boolean) => say.mutate({ ...draft, coming }, { onSuccess: () => setEditing(false) });
  const set = (patch: Partial<Answer>) => setDraft((d) => ({ ...d, ...patch }));
  if (!market) return <Loading />;
  const others = i.people.filter((p) => p.id !== i.mine?.id);
  return (
    <div className="screen join-screen">
      <div className="venue-art"><VenueTable look={i.venue.look} variant={i.venue.name.length} /></div>
      <h1>{t('join.title', { host: i.host })}</h1>
      <p className="join-venue"><b>{i.venue.name}</b><span>{addressOf(i.venue)}</span></p>
      <p className="venue-line">{f.parts(f.day(toLocalDay(i.startsAt, market), toLocalDay(api.now(), market)), f.time(i.startsAt, market), t('join.where', { table: i.table.label, room: i.room }))}</p>
      {i.venue.entryAge > 0 ? <p className="hint"><Icon name="lock" size={16} />{t('join.age', { age: i.venue.entryAge })}</p> : null}
      <p className="strong">{t('invite.coming', { n: i.people.filter((p) => p.coming).length, party: i.party })}</p>
      {!i.open ? <p className="hint">{t('join.closed')}</p> : editing ? (
        <form onSubmit={(e) => (e.preventDefault(), send(true))}>
          <Field label={t('join.name')}>{(fid) => <input id={fid} required maxLength={40} autoComplete="given-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
          <h2 id={id}>{t('join.chair')}</h2>
          <Chairs table={i.table} people={others} mine={draft.seat} onPick={(seat) => set({ seat: draft.seat === seat ? null : seat })} />
          <h2>{t('join.diets')}</h2><p className="hint">{t('join.diets_hint')}</p>
          <div className="chips">{DIETS.map((d) => <Chip key={d} on={draft.diets.includes(d)} onClick={() => set({ diets: toggled(draft.diets, d) })}>{t(`diet.${d}`)}</Chip>)}</div>
          {say.error ? <p className="error" role="alert">{explain(say.error)}</p> : null}
          <Button wide type="submit" busy={say.isPending} icon="check">{t('join.yes')}</Button>
          <Button wide kind="line" disabled={!draft.name.trim() || say.isPending} onClick={() => send(false)}>{t('join.no')}</Button>
        </form>
      ) : (
        <>
          <p className="good-note"><Icon name="check" size={18} />{draft.coming || i.mine?.coming ? t('join.saved_yes', { name: i.mine?.name ?? draft.name }) : t('join.saved_no', { host: i.host })}</p>
          <Chairs table={i.table} people={others} mine={i.mine?.seat ?? null} />
          <a className="button line wide" target="_blank" rel="noreferrer" href={routeTo(i.venue)}><Icon name="map" size={18} /><span>{t('booking.route')}</span></a>
          <Button wide kind="line" onClick={() => (setDraft(i.mine ?? draft), setEditing(true))}>{t('join.change')}</Button>
        </>
      )}
      <ul className="people">{i.people.map((p) => <li key={p.id} data-no={!p.coming || undefined} data-host={p.id === HOST || undefined}><b>{p.name}</b>{p.coming ? null : <small>{t('invite.no')}</small>}</li>)}</ul>
      <a className="text-link" href={links.guest}>{t('join.own')}</a>
      <LegalLinks only={['privacy']} />
    </div>
  );
}
