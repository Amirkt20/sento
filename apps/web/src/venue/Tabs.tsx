import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addDays, currencyDigits, depositFor, DIETS, isAlcoholic, nextDay, offersAhead, PHOTO_LIMIT, SentoError, SERVICE_KEYS, suggestAverage, tablesOf, toLocal, VENUE_FEATURES,
  type Market, type MenuItem, type MenuSection, type Offer, type Photo, type RealWorld, type ServiceHours, type ServiceKey, type Venue, type VenueRole, type VenueSettings,
} from '@sento/core';
import { useAction, useApi, useInsights } from '../api/context.tsx';
import { FloorEditor } from '../floor/FloorEditor.tsx';
import { FloorPlan } from '../floor/FloorPlan.tsx';
import { Receipt } from '../guest/Booking.tsx';
import { toggled } from '../guest/Onboarding.tsx';
import { CopyButton } from '../guest/Party.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { Bars } from '../ui/Bars.tsx';
import { Icon } from '../ui/Icon.tsx';
import { Button, Chip, Empty, Failed, Field, IconButton, Loading, Segmented, Stepper, Switch, useRun, useSay } from '../ui/kit.tsx';
import { useOfferDates, WEEK } from '../ui/hours.ts';
import { Install } from '../ui/Install.tsx';
import { NotifySwitch } from '../ui/Notify.tsx';
import { shrink } from '../ui/picture.ts';
import { QrCode } from '../ui/QrCode.tsx';
import { Books } from './Books.tsx';
import { ContactFields, goodContact, NO_CONTACT } from './Contact.tsx';
import { ClosedSection } from './Closed.tsx';
import { goodHours, MealHours, SpecialSection } from './Hours.tsx';
import { PasteMenu } from './PasteMenu.tsx';
import { parseAmount } from './Tonight.tsx';

interface TabProps {
  venue: Venue;
  market: Market;
}
const TOUCH = ['admin', 'venue', 'discover', 'floor', 'day'];
const id = () => Math.random().toString(36).slice(2, 10);

/** Typed as people type money; stored in cents. */
function MoneyInput({ id: inputId, value, currency, onChange, label }: { id?: string; value: number; currency: string; onChange: (minor: number) => void; label?: string }) {
  const digits = currencyDigits(currency);
  const show = (v: number) => (v / 10 ** digits).toFixed(v % 10 ** digits ? digits : 0);
  const [text, setText] = useState(show(value));
  useEffect(() => setText((now) => (parseAmount(now, currency) === value ? now : show(value))), [value, currency]);
  return <span className="money-input"><i aria-hidden="true">{(0).toLocaleString('en', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).replace('0', '')}</i>
    <input id={inputId} aria-label={label} inputMode="decimal" value={text} onChange={(e) => {
      setText(e.target.value);
      onChange(parseAmount(e.target.value, currency) ?? 0);
    }} /></span>;
}

/** A quarter of the chairs, to begin with. */
const usualPace = (venue: Venue) => Math.max(4, Math.round(tablesOf(venue.floors).reduce((n, x) => n + (x.bookable ? x.seats : 0), 0) / 8) * 2);
/** Until how many minutes before they come guests can book in the app. */
const NOTICE = [0, 30, 60, 120, 180, 240, 360, 720, 1440];
const settingsOf = ({ about, averagePerGuest, minAge, pace = null, notice = 0, features, diets, deposit, services, contact }: Venue): VenueSettings => ({ about, averagePerGuest, minAge, pace, notice, features, diets, deposit, services, ...(contact ? { contact } : {}) });

/** Picks a picture from the phone, makes it smaller there, and sends that. Where it was taken stays on the phone. */
function PickPicture({ venueId, label, onPhotos, many }: { venueId: string; label: string; onPhotos: (p: Photo[]) => void; many?: boolean }) {
  const api = useApi();
  const [busy, run] = useRun();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" accept="image/*" multiple={many} hidden aria-label={label} onChange={(e) => {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        void run(async () => {
          const photos: Photo[] = [];
          for (const file of files) photos.push(await api.uploadPhoto(venueId, await shrink(file)));
          if (photos.length) onPhotos(photos);
        });
      }} />
      <Button kind="soft" icon="camera" busy={busy} onClick={() => input.current?.click()}>{label}</Button>
    </>
  );
}

function PhotosSection({ venue }: { venue: Venue }) {
  const t = useText();
  const api = useApi();
  const say = useSay();
  const [busy, run] = useRun();
  const save = useAction((a, photos: Photo[]) => a.savePhotos(venue.id, photos), TOUCH);
  const keep = (photos: Photo[]) => run(async () => {
    await save.mutateAsync(photos);
    say(t('photo.saved'), 'good');
  });
  return (
    <section><h3>{t('photo.title')}</h3><p className="hint">{t('photo.text')}</p>
      {venue.photos.length ? (
        <ul className="photo-edit" aria-busy={busy}>{venue.photos.map((p, i) => (
          <li key={p.id}><img src={api.photoUrl(p)} width={p.width} height={p.height} alt={t('photo.alt', { n: i + 1, name: venue.name })} />
            {i > 0 ? <IconButton icon="star" label={t('photo.first', { n: i + 1 })} disabled={busy} onClick={() => keep([p, ...venue.photos.filter((x) => x.id !== p.id)])} /> : null}
            <IconButton icon="trash" label={t('photo.remove', { n: i + 1 })} disabled={busy} onClick={() => keep(venue.photos.filter((x) => x.id !== p.id))} /></li>
        ))}</ul>
      ) : null}
      {venue.photos.length < PHOTO_LIMIT ? <div><PickPicture many venueId={venue.id} label={t('photo.add')} onPhotos={(p) => void keep([...venue.photos, ...p].slice(0, PHOTO_LIMIT))} /></div> : null}
    </section>
  );
}

export function PlanTab({ venue, market }: TabProps) {
  const t = useText();
  const say = useSay();
  const [busy, run] = useRun();
  const save = useAction((api, floors: Venue['floors']) => api.saveFloors(venue.id, floors), TOUCH);
  const scene = { bar: venue.kind === 'bar', high: venue.moods.includes('rooftop'), surface: venue.look.surface, location: venue.location };
  return (
    <FloorEditor key={venue.id} floors={venue.floors} market={market} idPrefix={venue.id} scene={scene} saving={busy}
      onSave={(floors) => run(async () => {
        await save.mutateAsync(floors);
        say(t('editor.published'), 'good');
      })} />
  );
}

/** One dish on one line, with the rest of what there is to say about it behind the arrow. */
function DishRow({ name, fields, children }: { name: string; fields: ReactNode; children: ReactNode }) {
  const t = useText();
  const [open, setOpen] = useState(false);
  return (
    <div className="dish-edit" data-open={open || undefined}>
      <div className="dish-line">{fields}<button type="button" className="icon-button" aria-expanded={open} aria-label={t('menu.more', { name: name || t('menu.dish') })} onClick={() => setOpen(!open)}><Icon name="down" size={17} /></button></div>
      {open ? children : null}
    </div>
  );
}

export function MenuTab({ venue, market }: TabProps) {
  const t = useText();
  const f = useFormats();
  const say = useSay();
  const [menu, setMenu] = useState<MenuSection[]>(venue.menu);
  const [average, setAverage] = useState(venue.averagePerGuest);
  const [pasting, setPasting] = useState(false);
  const [busy, run] = useRun();
  const save = useAction(async (api, _: void) => {
    await api.saveMenu(venue.id, menu.map((s) => ({ ...s, items: s.items.filter((i) => i.name.trim()) })).filter((s) => s.title.trim() && s.items.length));
    return api.saveSettings(venue.id, { ...settingsOf(venue), averagePerGuest: average });
  }, TOUCH);
  const suggested = useMemo(() => suggestAverage(menu, 10 ** currencyDigits(market.currency)), [menu, market.currency]);
  const dirty = menu !== venue.menu || average !== venue.averagePerGuest;
  const setSection = (sid: string, patch: Partial<MenuSection>) => setMenu(menu.map((s) => (s.id === sid ? { ...s, ...patch } : s)));
  const setItem = (s: MenuSection, iid: string, patch: Partial<MenuItem>) => setSection(s.id, { items: s.items.map((i) => (i.id === iid ? { ...i, ...patch } : i)) });
  const blank = (): MenuItem => ({ id: `${venue.id}_m${id()}`, name: '', price: 0, diets: [] });
  return (
    <div className="edit-page">
      <section className="average">
        <Field label={t('menu.average')} hint={suggested && suggested !== average ? undefined : t('menu.average_hint')}>{(fid) => <MoneyInput id={fid} value={average} currency={market.currency} onChange={setAverage} />}</Field>
        {suggested && suggested !== average ? <Button kind="soft" onClick={() => setAverage(suggested)}>{t('menu.suggest', { price: f.money(suggested, market.currency) })}</Button> : null}
      </section>
      {menu.map((s) => (
        <section key={s.id} className="menu-edit">
          <div className="menu-edit-head"><input className="title-input" value={s.title} maxLength={40} dir="auto" aria-label={t('menu.section')} placeholder={t('menu.section')} onChange={(e) => setSection(s.id, { title: e.target.value })} />
            <IconButton icon="trash" label={t('menu.remove_section')} onClick={() => setMenu(menu.filter((x) => x.id !== s.id))} /></div>
          {s.items.map((i) => (
            <DishRow key={i.id} name={i.name} fields={<><input value={i.name} maxLength={80} dir="auto" aria-label={t('menu.dish')} placeholder={t('menu.dish')} onChange={(e) => setItem(s, i.id, { name: e.target.value })} />
              <MoneyInput value={i.price} currency={market.currency} label={t('menu.price')} onChange={(price) => setItem(s, i.id, { price })} /></>}>
              <input value={i.note ?? ''} maxLength={200} dir="auto" aria-label={t('menu.note')} placeholder={t('menu.note')} onChange={(e) => setItem(s, i.id, { note: e.target.value })} />
              <div className="chips">{DIETS.map((d) => <Chip key={d} on={i.diets.includes(d)} onClick={() => setItem(s, i.id, { diets: toggled(i.diets, d) })}>{t(`diet.${d}`)}</Chip>)}</div>
              <div className="pair"><span>{t('menu.alcohol')}</span><Stepper label={t('menu.alcohol')} step={0.5} min={0} max={70} value={i.abv ?? 0} show={(n) => t('menu.abv', { n: f.number(n) })} onChange={(abv) => setItem(s, i.id, { abv })} /></div>
              {isAlcoholic(i) ? <p className="hint">{t('menu.alcohol_hint')}</p> : null}
              <Button kind="danger" icon="trash" onClick={() => setSection(s.id, { items: s.items.filter((x) => x.id !== i.id) })}>{t('menu.remove_dish')}</Button>
            </DishRow>
          ))}
          <Button kind="text" icon="plus" onClick={() => setSection(s.id, { items: [...s.items, blank()] })}>{t('menu.add_dish')}</Button>
        </section>
      ))}
      <div className="two-buttons"><Button kind="soft" icon="plus" onClick={() => setMenu([...menu, { id: `${venue.id}_s${id()}`, title: '', items: [blank()] }])}>{t('menu.add_section')}</Button>
        <Button kind="soft" icon="copy" onClick={() => setPasting(true)}>{t('menu.paste')}</Button></div>
      {pasting ? <PasteMenu market={market} newId={() => `${venue.id}_m${id()}`} onClose={() => setPasting(false)} onDone={(sections) => {
        setMenu([...menu, ...sections]);
        setPasting(false);
        say(t('menu.pasted'), 'good');
      }} /> : null}
      <div className="save-bar" data-on={dirty || undefined}><Button busy={busy} disabled={!dirty} onClick={() => run(async () => {
        await save.mutateAsync();
        say(t('menu.saved'), 'good');
      })}>{t('menu.save')}</Button></div>
    </div>
  );
}

export function OffersTab({ venue, market }: TabProps) {
  const t = useText();
  const f = useFormats();
  const api = useApi();
  const say = useSay();
  const today = toLocal(api.now(), market.timeZone).date;
  const services = venue.services.filter((s) => s.enabled).map((s) => s.key);
  const empty = (): Offer => ({ id: `${venue.id}_o${id()}`, kind: 'offer', title: '', body: '', from: today, to: today, services, photo: null });
  const [draft, setDraft] = useState<Offer | null>(null);
  const [busy, run] = useRun();
  const save = useAction((a, o: Offer) => a.saveOffer(venue.id, o), TOUCH);
  const remove = useAction((a, oid: string) => a.removeOffer(venue.id, oid), TOUCH);
  const live = offersAhead(venue.offers, today);
  const dates = useOfferDates();
  /** Weekdays only mean something when there is more than one day to choose from. */
  const tidy = ({ days, ...o }: Offer): Offer => (days?.length && days.length < 7 && o.from < o.to ? { ...o, days } : o);
  const never = draft !== null && nextDay(tidy(draft), draft.from) === null;
  const reach = useInsights(venue.id).data?.followers;
  return (
    <div className="edit-page">
      {draft ? (
        <form className="offer-form" onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await save.mutateAsync(tidy(draft));
            setDraft(null);
            say(t('offer.live'), 'good');
          });
        }}>
          <Segmented label={t('offer.kind')} value={draft.kind} onChange={(kind) => setDraft({ ...draft, kind })} options={[{ value: 'offer', label: t('offer.offer'), icon: 'gift' }, { value: 'event', label: t('offer.event'), icon: 'ticket' }]} />
          <Field label={t('offer.title')}>{(fid) => <input id={fid} required maxLength={40} dir="auto" value={draft.title} placeholder={t('offer.title_hint')} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />}</Field>
          <Field label={t('offer.body')}>{(fid) => <textarea id={fid} required maxLength={160} rows={3} dir="auto" value={draft.body} placeholder={t('offer.body_hint')} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />}</Field>
          <div className="two-fields">
            <Field label={t('offer.from')}>{(fid) => <input id={fid} type="date" required min={today} value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value, to: e.target.value > draft.to ? e.target.value : draft.to })} />}</Field>
            <Field label={t('offer.to')}>{(fid) => <input id={fid} type="date" required min={draft.from} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />}</Field>
          </div>
          {draft.from < draft.to ? (
            <div className="field"><b>{t('offer.days')}</b>
              <div className="weekdays" role="group" aria-label={t('offer.days')}>{WEEK.map((d) => (
                <button key={d} type="button" aria-pressed={draft.days?.includes(d) ?? false} aria-label={f.weekday(d, 'long')} onClick={() => setDraft({ ...draft, days: toggled(draft.days ?? [], d) })}>{f.weekday(d, 'short')}</button>
              ))}</div>
              <p className={never ? 'error' : 'hint'} role={never ? 'alert' : undefined}>{never ? t('offer.never') : draft.days?.length ? t('offer.reads', { when: dates(tidy(draft), today) }) : t('offer.days_hint')}</p></div>
          ) : null}
          <div className="field"><b>{t('offer.meals')}</b>
            <div className="chips" role="group" aria-label={t('offer.meals')}>{services.map((s) => <Chip key={s} on={draft.services.includes(s)} onClick={() => setDraft({ ...draft, services: toggled(draft.services, s) })}>{t(`service.${s}`)}</Chip>)}</div></div>
          <div className="offer-photo">{draft.photo ? <><img src={api.photoUrl(draft.photo)} width={draft.photo.width} height={draft.photo.height} alt={t('offer.photo')} /><Button kind="text" icon="trash" onClick={() => setDraft({ ...draft, photo: null })}>{t('offer.photo_remove')}</Button></>
            : <PickPicture venueId={venue.id} label={t('offer.photo_add')} onPhotos={([photo]) => setDraft((d) => d && { ...d, photo: photo ?? null })} />}</div>
          <div className="two-buttons"><Button kind="line" onClick={() => setDraft(null)}>{t('kit.cancel')}</Button><Button type="submit" busy={busy} disabled={!draft.title.trim() || !draft.body.trim() || !draft.services.length || never}>{t('offer.publish')}</Button></div>
        </form>
      ) : <div className="stack"><Button icon="plus" onClick={() => setDraft(empty())}>{t('offer.new')}</Button><p className="hint">{reach === undefined ? null : reach ? t('offer.reach', { n: reach }) : t('offer.reach_none')}</p></div>}
      {live.length === 0 && !draft ? <Empty title={t('offer.none')}>{t('offer.none_text')}</Empty> : null}
      <ul className="offer-list">{live.map((o) => (
        <li key={o.id} className="offer wide" data-kind={o.kind}>
          <small><Icon name={o.kind === 'event' ? 'ticket' : 'gift'} size={15} />{f.parts(dates(o, today), f.list(o.services.map((s) => t(`service.${s}`))))}</small>
          {o.photo ? <img src={api.photoUrl(o.photo)} width={o.photo.width} height={o.photo.height} alt="" /> : null}<b dir="auto">{o.title}</b><span dir="auto">{o.body}</span>
          <div className="offer-tools"><IconButton icon="edit" label={t('offer.edit')} onClick={() => setDraft(o)} /><IconButton icon="trash" label={t('offer.remove')} onClick={() => remove.mutate(o.id)} /></div>
        </li>
      ))}</ul>
    </div>
  );
}

/** Where a venue sends its own guests: from its website, from Instagram, from a code on the door. */
function OwnPage({ venue }: { venue: Venue }) {
  const t = useText();
  const box = useRef<HTMLDivElement>(null);
  const url = `${location.origin}/venue/${venue.id}`;
  const save = () => {
    const file = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(box.current!.querySelector('svg')!)], { type: 'image/svg+xml' }));
    Object.assign(document.createElement('a'), { href: file, download: `${venue.name}.svg` }).click();
    setTimeout(() => URL.revokeObjectURL(file), 1000);
  };
  return (
    <section><h3>{t('page.title')}</h3><p className="hint">{t('page.text')}</p>
      <div className="own-page" ref={box}><QrCode value={url} label={t('page.qr')} />
        <div><a className="text-link" href={url} target="_blank" rel="noreferrer">{url.replace(/^https?:\/\//, '')}</a><p className="hint">{t('page.print')}</p><Button kind="text" onClick={save}>{t('page.save')}</Button></div></div>
      <CopyButton text={url} label={t('invite.copy')} done={t('page.copied')} />
    </section>
  );
}

const ROLES: VenueRole[] = ['host', 'manager', 'owner'];

/** Money and people, for owners on a real server. */
function OwnerSections({ venue, market, real }: { venue: Venue; market: Market; real: RealWorld }) {
  const t = useText();
  const f = useFormats();
  const say = useSay();
  const [busy, run] = useRun();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<VenueRole>('host');
  const client = useQueryClient();
  const members = useQuery({ queryKey: ['members', venue.id], queryFn: () => real.members(venue.id) });
  const balance = useQuery({ queryKey: ['balance', venue.id], queryFn: () => real.balance(venue.id) });
  const add = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      try {
        client.setQueryData(['members', venue.id], await real.addMember(venue.id, email.trim(), role));
      } catch (error) {
        if (!(error instanceof SentoError && error.code === 'not_found')) throw error;
        return say(t('team.unknown'), 'bad');
      }
      setEmail('');
      say(t('team.added'), 'good');
    });
  };
  const b = balance.data;
  return (
    <>
      <section><h3>{t('pay.title')}</h3><p className="hint">{t('pay.text')}</p>
        {b ? <dl className="figures"><div><dt>{t('pay.earned')}</dt><dd>{f.money(b.earned, b.currency)}</dd></div><div><dt>{t('pay.out')}</dt><dd>{f.money(b.paidOut, b.currency)}</dd></div><div><dt>{t('pay.waiting')}</dt><dd>{f.money(b.earned - b.paidOut, b.currency)}</dd></div></dl> : null}
        {b?.bank === 'ready' ? <p className="good-note"><Icon name="check" size={18} />{t('pay.ready')}</p> : b?.bank === 'unfinished' ? <p className="notice-box">{t('pay.unfinished')}</p> : null}
        <Button kind="line" icon="wallet" busy={busy} onClick={() => run(async () => location.assign((await real.payoutLink(venue.id)).url))}>{t(b?.bank === 'ready' ? 'pay.see' : b?.bank === 'unfinished' ? 'pay.finish' : 'pay.link')}</Button>
      </section>
      <Books venue={venue} market={market} real={real} />
      <section><h3>{t('team.title')}</h3><p className="hint">{t('team.text')}</p>
        <ul className="team">{members.data?.map((m) => (
          <li key={m.userId}><span><b>{m.name || m.email}</b>{m.name ? <small>{m.email}</small> : null}</span><em>{t(`team.${m.role}`)}</em>
            <IconButton icon="trash" label={t('team.remove', { name: m.name || m.email })} onClick={() => run(async () => client.setQueryData(['members', venue.id], await real.removeMember(venue.id, m.userId)))} /></li>
        ))}</ul>
        <form className="team-add" onSubmit={add}>
          <Field label={t('team.email')}>{(fid) => <input id={fid} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
          <Field label={t('team.role')}>{(fid) => <select id={fid} value={role} onChange={(e) => setRole(e.target.value as VenueRole)}>{ROLES.map((r) => <option key={r} value={r}>{t(`team.${r}`)}</option>)}</select>}</Field>
          <Button kind="soft" type="submit" busy={busy}>{t('team.add')}</Button>
        </form>
      </section>
    </>
  );
}

export function SettingsTab({ venue, market }: TabProps) {
  const { real } = useApi();
  const t = useText();
  const f = useFormats();
  const say = useSay();
  // Only when these really changed: closing for a day or adding a photo must not undo what somebody is typing here.
  const stored = JSON.stringify(settingsOf(venue));
  const start = useMemo(() => JSON.parse(stored) as VenueSettings, [stored]);
  const [s, setS] = useState(start);
  const [busy, run] = useRun();
  const save = useAction((a, v: VenueSettings) => a.saveSettings(venue.id, v), TOUCH);
  useEffect(() => setS(start), [start]);
  const set = (patch: Partial<VenueSettings>) => setS({ ...s, ...patch });
  const setDeposit = (patch: Partial<VenueSettings['deposit']>) => set({ deposit: { ...s.deposit, ...patch } });
  const setService = (key: ServiceKey, patch: Partial<ServiceHours>) => set({ services: s.services.map((x) => (x.key === key ? { ...x, ...patch } : x)) });
  const main = s.services.find((x) => x.enabled && x.key === 'dinner')?.key ?? s.services.find((x) => x.enabled)?.key ?? 'dinner';
  const sample = depositFor(s.deposit, { party: 2, service: main });
  const missing = SERVICE_KEYS.filter((k) => !s.services.some((x) => x.key === k));
  /** A place from before we asked for an address can still change the rest. */
  const blank = !start.contact && Object.values<string>({ ...(s.contact ?? NO_CONTACT) }).every((x) => !x.trim());
  const reachable = blank || goodContact(s.contact ?? NO_CONTACT, market);
  return (
    <div className="edit-page settings">
      <section><h3>{t('set.deposit')}</h3><p className="hint">{t('set.deposit_text')}</p>
        <Segmented label={t('set.mode')} value={s.deposit.mode} onChange={(mode) => setDeposit({ mode })} options={[{ value: 'per_guest', label: t('set.per_guest') }, { value: 'per_table', label: t('set.per_table') }, { value: 'none', label: t('set.none') }]} />
        {s.deposit.mode === 'none' ? null : (
          <>
            <div className="two-fields">
              <Field label={t('set.amount')}>{(fid) => <MoneyInput id={fid} value={s.deposit.amount} currency={market.currency} onChange={(amount) => setDeposit({ amount })} />}</Field>
              {s.services.some((x) => x.key === 'lunch' && x.enabled) ? <Field label={t('set.amount_lunch')}>{(fid) => <MoneyInput id={fid} value={s.deposit.byService?.lunch ?? s.deposit.amount} currency={market.currency} onChange={(lunch) => setDeposit({ byService: { ...s.deposit.byService, lunch } })} />}</Field> : null}
            </div>
            <p className="strong">{t('set.preview')}</p>
            <Receipt bill={Math.max(sample, s.averagePerGuest * 2)} deposit={sample} currency={market.currency} example />
          </>
        )}
      </section>
      <section><h3>{t('set.rules')}</h3>
        <div className="pair"><span>{t('set.grace')}</span><Stepper label={t('set.grace')} step={5} min={5} max={60} value={s.deposit.graceMinutes} show={(n) => t('minutes', { n })} onChange={(graceMinutes) => setDeposit({ graceMinutes })} /></div>
        <div className="pair"><span>{t('set.cancel')}</span><Stepper label={t('set.cancel')} step={s.deposit.freeCancelHours >= 24 ? 12 : 2} min={0} max={96} value={s.deposit.freeCancelHours} show={(n) => t('set.hours_before', { n })} onChange={(freeCancelHours) => setDeposit({ freeCancelHours })} /></div>
        <Switch on={s.deposit.refundIfRebooked} onChange={(refundIfRebooked) => setDeposit({ refundIfRebooked })} label={t('set.rebook')} hint={t('set.rebook_hint')} />
        <Switch on={Boolean(s.pace)} onChange={(on) => set({ pace: on ? usualPace(venue) : null })} label={t('set.pace')} hint={t('set.pace_hint')} />
        {s.pace ? <div className="pair"><span>{t('set.pace_most')}</span><Stepper label={t('set.pace_most')} step={2} min={2} max={200} value={s.pace} onChange={(pace) => set({ pace })} /></div> : null}
        <div className="pair"><span>{t('set.notice')}</span><Stepper label={t('set.notice')} min={0} max={NOTICE.length - 1} value={Math.max(0, NOTICE.findLastIndex((n) => n <= (s.notice ?? 0)))} show={(i) => (i === 0 ? t('set.any_time') : NOTICE[i]! < 60 ? t('set.minutes_before', { n: NOTICE[i]! }) : t('set.hours_before', { n: NOTICE[i]! / 60 }))} onChange={(i) => set({ notice: NOTICE[i]! })} /></div>
        <div className="pair"><span>{t('set.age')}</span><Stepper label={t('set.age')} min={0} max={30} value={s.minAge} show={(n) => (n === 0 ? t('set.any_age') : t('set.from_age', { n }))} onChange={(minAge) => set({ minAge })} /></div>
      </section>
      <section><h3>{t('set.hours')}</h3>
        {s.services.map((x) => <MealHours key={x.key} meal={x} week onChange={(patch) => setService(x.key, patch)} />)}
        {missing.length ? <div className="chips">{missing.map((k) => <Chip key={k} icon="plus" onClick={() => set({ services: [...s.services, { key: k, enabled: true, opens: k === 'late' ? '21:00' : k === 'breakfast' ? '08:00' : k === 'lunch' ? '12:00' : '17:30', closes: k === 'late' ? '01:00' : k === 'breakfast' ? '11:30' : k === 'lunch' ? '15:30' : '23:00', lastSeating: k === 'late' ? '23:30' : k === 'breakfast' ? '10:30' : k === 'lunch' ? '14:00' : '21:30', turnMinutes: 90, days: [0, 1, 2, 3, 4, 5, 6] }] })}>{t(`service.${k}`)}</Chip>)}</div> : null}
      </section>
      <SpecialSection venue={venue} market={market} />
      <ClosedSection venue={venue} market={market} />
      {real ? <section><NotifySwitch side="venue" /><Install side="venue" /></section> : null}
      <section><h3>{t('contact.title')}</h3><p className="hint">{t('contact.text', { town: venue.town })}</p>
        <ContactFields value={s.contact ?? NO_CONTACT} market={market} onChange={(contact) => set({ contact })} /></section>
      <section><Field label={t('set.about')}>{(fid) => <textarea id={fid} rows={3} maxLength={300} dir="auto" value={s.about} onChange={(e) => set({ about: e.target.value })} />}</Field>
        <h3>{t('set.features')}</h3><div className="chips">{VENUE_FEATURES.map((x) => <Chip key={x} on={s.features.includes(x)} onClick={() => set({ features: toggled(s.features, x) })}>{t(`feature.${x}`)}</Chip>)}</div>
        <h3>{t('set.diets')}</h3><div className="chips">{DIETS.map((x) => <Chip key={x} on={s.diets.includes(x)} onClick={() => set({ diets: toggled(s.diets, x) })}>{t(`diet.${x}`)}</Chip>)}</div></section>
      <PhotosSection venue={venue} />
      {real ? <OwnPage venue={venue} /> : null}
      {real ? <OwnerSections venue={venue} market={market} real={real} /> : null}
      <div className="save-bar" data-on={s !== start || undefined}><Button busy={busy} disabled={s === start || !goodHours(s.services) || !reachable} onClick={() => run(async () => {
        await save.mutateAsync(blank ? { ...s, contact: undefined } : s);
        say(t('set.saved', { price: f.money(sample, market.currency) }), 'good');
      })}>{t('set.save')}</Button></div>
    </div>
  );
}

export function InsightsTab({ venue, market }: TabProps) {
  const t = useText();
  const f = useFormats();
  const { mode } = useApi();
  const q = useInsights(venue.id);
  if (q.isPending) return <Loading />;
  if (q.isLoadingError) return <Failed again={q.refetch} />;
  const d = q.data;
  if (!d || d.kept + d.missed === 0) return <Empty title={t('insights.none')}>{t('insights.none_text')}</Empty>;
  const most = Math.max(1, ...Object.values(d.byTable));
  // A place that opened last week has no empty bars for the weeks before.
  const covers = d.covers.slice(Math.min(Math.max(0, d.covers.findIndex((c) => c.guests > 0)), Math.max(0, d.covers.length - 7)));
  const best = covers.reduce((a, b) => (b.guests > a.guests ? b : a));
  const label = (tid: string) => venue.floors.flatMap((x) => x.tables).find((x) => x.id === tid)?.label;
  // A table that has left the plan since still has its history, but no number to call it by.
  const favourite = Object.entries(d.byTable).filter(([tid]) => label(tid)).sort((a, b) => b[1] - a[1])[0];
  const floor = venue.floors[0]!;
  return (
    <div className="edit-page insights">
      <p className="fine">{mode === 'demo' ? t('insights.range_sample') : covers.length < d.covers.length ? t('insights.since', { day: f.day(covers[0]!.date, addDays(covers[0]!.date, 5)) }) : t('insights.range')}</p>
      <dl className="figures">
        <div><dd>{f.number(Math.round((d.kept / (d.kept + d.missed)) * 100))}%</dd><dt>{t('insights.kept')}</dt></div>
        <div><dd>{f.money(d.depositsCredited, market.currency)}</dd><dt>{t('insights.credited')}</dt></div>
        <div><dd>{f.money(d.depositsKept, market.currency)}</dd><dt>{t('insights.lost')}</dt></div>
      </dl>
      <section><h3>{t('insights.covers')}</h3><p className="hint">{t('insights.best', { day: f.day(best.date, addDays(best.date, 5)), n: best.guests })}</p>
        <Bars label={t('insights.covers_label', { n: covers.reduce((a, c) => a + c.guests, 0) })} bars={covers.map((c, i) => ({ key: c.date, value: c.guests, label: f.day(c.date, addDays(c.date, 5)), tick: i % 7 === 0 ? f.day(c.date, addDays(c.date, 5)) : undefined }))} /></section>
      <section><h3>{t('insights.tables')}</h3>{favourite ? <p className="hint">{t('insights.favourite', { table: label(favourite[0]) ?? '', n: favourite[1] })}</p> : null}
        <div className="plan-box"><FloorPlan floor={floor} title={t('insights.tables')} look={() => 'plain'} heat={(x) => (d.byTable[x.id] ?? 0) / most} badge={(x) => (d.byTable[x.id] ? f.number(d.byTable[x.id]!) : null)} describe={(x) => t('insights.table_label', { label: x.label, n: d.byTable[x.id] ?? 0 })} /></div></section>
    </div>
  );
}
