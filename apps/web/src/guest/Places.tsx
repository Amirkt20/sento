import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { largestFirst, type LatLng, type Place } from '@sento/core';
import { useApi } from '../api/context.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { doorOf, findAddresses, hasAddresses, type Address, type Door } from '../map/address.ts';
import { atlas, places } from '../map/atlas.ts';
import { CountryMap } from '../map/CountryMap.tsx';
import { glide } from '../ui/calm.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button } from '../ui/kit.tsx';

export interface Spot {
  at: LatLng;
  /** "Wyck, Maastricht" */
  label: string;
}

interface Suggestion extends Spot {
  key: string;
  title: string;
  detail: string;
  zoom: number;
  isTown: boolean;
  door?: Door | null;
}

const ofPlace = (p: Place): Suggestion => ({
  key: `${p.name}${p.town}${p.province}`, title: p.name, detail: p.name === p.town ? p.province : p.town, at: p.at,
  label: p.name === p.town ? p.name : `${p.name}, ${p.town}`, zoom: p.name === p.town ? 12.6 : 14, isTown: p.name === p.town,
});
const ofAddress = (a: Address): Suggestion => ({ key: a.id, title: a.street, detail: a.rest, at: a.at, label: `${a.street}, ${a.rest}`, zoom: 16, isTown: false, door: doorOf(a) });

/** Towns and postcodes come with the app, so they answer at once. On the live site full addresses join them. */
export function PlaceSearch({ label, onPick, keep = false }: { label: string; onPick: (s: Suggestion) => void; keep?: boolean }) {
  const t = useText();
  const id = useId();
  const [text, setText] = useState('');
  const [list, setList] = useState<Suggestion[] | null>(null);
  const [at, setAt] = useState(0);
  const quiet = useRef(false);

  useEffect(() => {
    if (quiet.current) return void (quiet.current = false);
    if (!text.trim()) return setList(null);
    const stop = new AbortController();
    void places().then((book) => {
      if (stop.signal.aborted) return;
      const near = book.suggest(text, 6).map(ofPlace);
      setList(near);
      setAt(0);
      // "Utrecht" is the town and 35 the start of a postcode. The land registry would add whatever street is there.
      const whole = book.find(text);
      if (!hasAddresses() || /^\d+$/.test(text.trim()) || (whole && whole.name === whole.town)) return;
      const timer = setTimeout(() => void findAddresses(text, stop.signal).then((more) => {
        if (!stop.signal.aborted && more.length) setList([...near.slice(0, 3), ...largestFirst(more, book).slice(0, 5).map(ofAddress)]);
      }), 220);
      stop.signal.addEventListener('abort', () => clearTimeout(timer));
    }, () => setList([]));
    return () => stop.abort();
  }, [text]);

  const pick = (s: Suggestion) => {
    quiet.current = true;
    setText(keep ? s.label : '');
    setList(null);
    onPick(s);
  };
  const keys = (e: KeyboardEvent) => {
    if (!list?.length) return;
    if (e.key === 'ArrowDown') setAt((at + 1) % list.length);
    else if (e.key === 'ArrowUp') setAt((at + list.length - 1) % list.length);
    else if (e.key === 'Enter') pick(list[at]!);
    else if (e.key === 'Escape') setList(null);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  /** The list opens below the box, so make sure there is a below. */
  const makeRoom = (box: HTMLElement) => {
    const list = box.closest('.sheet-body, .onboarding-body, .scroller');
    if (!list) return;
    const [a, b] = [box.getBoundingClientRect(), list.getBoundingClientRect()];
    if (b.bottom - a.bottom < 250) list.scrollBy({ top: a.top - b.top - 12, behavior: glide() });
  };
  const hint = t(hasAddresses() ? 'place.search_address' : 'place.search');
  return (
    <div className="place-search">
      <Icon name="search" size={19} />
      <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keys} onFocus={(e) => makeRoom(e.currentTarget)} placeholder={hint} aria-label={label} autoComplete="off" spellCheck={false} enterKeyHint="search"
        role="combobox" aria-expanded={!!list} aria-controls={id} aria-autocomplete="list" aria-activedescendant={list?.length ? `${id}${at}` : undefined} />
      {text ? <button type="button" aria-label={t('kit.clear')} onClick={() => setText('')}><Icon name="close" size={16} /></button> : null}
      {list ? (
        <ul id={id} role="listbox" aria-label={t('place.results')}>
          {list.length ? list.map((s, i) => (
            <li key={s.key} id={`${id}${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => e.preventDefault()} onClick={() => pick(s)}><b>{s.title}</b><small>{s.detail}</small></li>
          )) : <li className="none">{t('place.none')}</li>}
        </ul>
      ) : null}
    </div>
  );
}

/** Says where a point is in words people there would use. Null outside the country. */
export async function nameSpot(at: LatLng): Promise<{ area: string; town: string; label: string } | null> {
  const n = await atlas.nameOf(at);
  return n && { ...n, label: n.area ? `${n.area}, ${n.town}` : n.town };
}

/** Pick a spot by name, by tapping the map, or by standing on it. */
export function SpotPicker({ value, onChange, label, say = 'place.now' }: {
  /** `door` when they searched for an address. */
  value: Spot | null; onChange: (s: Spot & { area: string; town: string; door?: Door | null }) => void; label: string;
  /** The sentence that repeats what was picked. */
  say?: 'place.now' | 'new.door';
}) {
  const t = useText();
  const api = useApi();
  const [state, setState] = useState<'idle' | 'asking' | 'refused' | 'far'>('idle');
  const [focus, setFocus] = useState(value ? { at: value.at, zoom: 13.2 } : null);
  const latest = useRef(0);
  const choose = async (at: LatLng, zoom?: number, { town, door }: { town?: string | undefined; door?: Door | null | undefined } = {}) => {
    const turn = ++latest.current;
    if (zoom) setFocus({ at, zoom });
    const name = await nameSpot(at).catch(() => null);
    if (turn !== latest.current) return;
    if (!name) return setState('far');
    setState('idle');
    // Somebody who searched for a town means the town, not the neighbourhood its middle happens to be in.
    onChange({ at, ...name, ...(town ? { label: town } : {}), ...(door ? { door } : {}) });
  };
  const locate = () => {
    setState('asking');
    navigator.geolocation.getCurrentPosition(({ coords }) => void choose({ lat: coords.latitude, lng: coords.longitude }, 14), () => setState('refused'), { timeout: 10_000 });
  };
  return (
    <div className="place-picker">
      <PlaceSearch label={label} onPick={(s) => void choose(s.at, s.zoom, { town: s.isTown ? s.title : undefined, door: s.door })} />
      <div className="map-box"><CountryMap home={value?.at} focus={focus} onDrop={(at) => void choose(at)} /></div>
      <p className="place-now" aria-live="polite">{value ? <><b>{t(say, { place: value.label })}</b> {t('place.tap')}</> : t('place.unset')}</p>
      {api.mode === 'live' ? <Button kind="line" icon="pin" busy={state === 'asking'} onClick={locate}>{t('place.locate')}</Button> : null}
      {state === 'refused' ? <p className="hint" role="alert">{t('place.refused')}</p> : state === 'far' ? <p className="hint" role="alert">{t('place.far')}</p> : null}
    </div>
  );
}

/** Friends who come from somewhere else. The list then looks between everybody. */
export function Friends({ value, onChange }: { value: Spot[]; onChange: (v: Spot[]) => void }) {
  const t = useText();
  const f = useFormats();
  return (
    <section className="friends">
      <h3>{t('place.meet')}</h3><p className="hint">{t('place.meet_text')}</p>
      {value.length ? (
        <div className="tags">{value.map((s, i) => (
          <button key={`${s.label}${i}`} type="button" onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={t('place.remove', { name: s.label })}><span>{s.label}</span><Icon name="close" size={13} /></button>
        ))}</div>
      ) : null}
      {value.length < 5 ? <PlaceSearch label={t('place.friend_from')} onPick={({ at, label }) => onChange([...value, { at, label }])} /> : null}
      <span className="sr" aria-live="polite">{value.length ? t('place.middle', { names: f.list(value.map((s) => s.label)) }) : ''}</span>
    </section>
  );
}
