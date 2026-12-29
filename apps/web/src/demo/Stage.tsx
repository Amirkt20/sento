import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { MINUTE, type GuestReservation, type SentoApi } from '@sento/core';
import { marketById } from '@sento/seed';
import { ApiProvider } from '../api/context.tsx';
import { demoApi, type DemoWorld } from '../api/demo.ts';
import { Candle, Dish, Glass } from '../art/Tabletop.tsx';
import { GuestApp } from '../guest/GuestApp.tsx';
import type { Viewing } from '../guest/VenueScreen.tsx';
import { useLanguage, type TextKey } from '../i18n/index.tsx';
import { Segmented } from '../ui/kit.tsx';
import { LinksProvider, useLinks } from '../ui/links.tsx';
import { Wordmark } from '../ui/Logo.tsx';
import { VenueApp } from '../venue/VenueApp.tsx';

type Side = 'guest' | 'venue';

/** Two devices on one table: the guest's phone and the venue's tablet, sharing one world. */
function Tablecloth() {
  return (
    <svg className="stage-cloth" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <Dish kind="kebab" x={14} y={350} r={150} turn={-14} /><Dish kind="pizza" x={80} y={890} r={170} turn={12} /><Dish kind="sushi" x={1592} y={350} r={150} turn={18} /><Dish kind="garden" x={1545} y={880} r={160} turn={-10} />
      <Candle x={34} y={600} r={34} /><Glass kind="mojito" x={1560} y={610} r={66} turn={20} />
    </svg>
  );
}

interface Guide {
  text: TextKey;
  side: Side;
  jump?: GuestReservation;
  done?: boolean;
}

/** What to try next, read from what has already happened. */
function nextStep(bookings: GuestReservation[], now: number): Guide {
  const seated = bookings.find((r) => r.status === 'seated');
  if (seated) return { text: 'demo.next_bill', side: 'venue' };
  const coming = bookings.filter((r) => r.status === 'confirmed').sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  if (coming) {
    return Date.parse(coming.startsAt) - now > 20 * MINUTE ? { text: 'demo.next_jump', side: 'guest', jump: coming } : { text: 'demo.next_seat', side: 'venue' };
  }
  if (bookings.some((r) => r.status === 'completed')) return { text: 'demo.next_done', side: 'guest', done: true };
  return { text: 'demo.next_book', side: 'guest' };
}

function Bar({ world, side, setSide }: { world: DemoWorld; side: Side; setSide: (s: Side) => void }) {
  const { t, f } = useLanguage();
  const links = useLinks();
  const [, refresh] = useState(0);
  useEffect(() => {
    const again = () => refresh((n) => n + 1);
    const off = world.on(again);
    const timer = setInterval(again, 10_000);
    return () => (off(), clearInterval(timer));
  }, [world]);
  const now = world.now();
  const moved = Math.abs(now - Date.now()) > MINUTE;
  const guide = nextStep(world.guest.reservations(), now);
  const market = guide.jump ? marketById(guide.jump.venue.marketId) : marketById(world.guest.session()?.profile.marketId ?? 'nl');
  return (
    <header className="stage-bar">
      <Wordmark size={28} />
      <Segmented label={t('demo.view')} value={side} onChange={setSide} options={[{ value: 'guest', label: t('demo.guest') }, { value: 'venue', label: t('demo.venue') }]} />
      <p className="guide" aria-live="polite">
        <span>{t(guide.text)}</span>
        {guide.jump ? <button type="button" onClick={() => world.jumpTo(Date.parse(guide.jump!.startsAt) - 5 * MINUTE)}>{t('demo.jump', { time: f.time(guide.jump.startsAt, market) })}</button> : null}
        {!guide.jump && guide.side !== side && !guide.done ? <button type="button" className="narrow-only" onClick={() => setSide(guide.side)}>{t(guide.side === 'venue' ? 'demo.see_venue' : 'demo.see_guest')}</button> : null}
        {guide.done || moved ? <button type="button" onClick={() => world.reset()}>{t('demo.reset')}</button> : null}
      </p>
      <a className="stage-back" href={links.guest}>{t('demo.back')}</a>
    </header>
  );
}

const wide = typeof matchMedia === 'function' ? matchMedia('(min-width: 700px)') : null;
const useWide = () => useSyncExternalStore((fn) => (wide?.addEventListener('change', fn), () => wide?.removeEventListener('change', fn)), () => wide?.matches ?? true);

export function Stage({ world }: { world: DemoWorld }) {
  const [side, setSide] = useState<Side>('guest');
  const [look, setLook] = useState<Viewing | null>(null);
  const [night, setNight] = useState(false);
  const both = useWide();
  const guest: SentoApi = useMemo(() => demoApi(world, 'guest'), [world]);
  const venue: SentoApi = useMemo(() => demoApi(world, 'venue'), [world]);
  const links = useLinks();
  const inside = useMemo(() => ({ ...links, venue: null, tour: null }), [links]);
  return (
    <div className="stage" data-side={side} data-night={night || undefined}>
      <Tablecloth />
      <Bar world={world} side={side} setSide={setSide} />
      <LinksProvider value={inside}>
        <div className="devices">
          <section className="device phone" hidden={!both && side !== 'guest'}><ApiProvider api={guest}><GuestApp onLook={setLook} onNight={setNight} /></ApiProvider></section>
          <section className="device tablet" hidden={!both && side !== 'venue'}><ApiProvider api={venue}><VenueApp follow={look} /></ApiProvider></section>
        </div>
      </LinksProvider>
    </div>
  );
}
