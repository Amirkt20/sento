import { canChange, isFree, tableOf, type GuestProfile, type GuestReservation } from '@sento/core';
import { useNow, useVenue } from '../api/context.tsx';
import { useFormats, useText } from '../i18n/index.tsx';
import { useTitle } from '../ui/arrive.ts';
import { Button, Empty, IconButton, Loading } from '../ui/kit.tsx';
import { useBooking, useWhenText } from './Booking.tsx';
import { useNav } from './nav.ts';
import { TablePicker, type Viewing } from './VenueScreen.tsx';

function Change({ r, profile, onLook }: { r: GuestReservation; profile: GuestProfile; onLook?: (look: Viewing) => void }) {
  const t = useText();
  const f = useFormats();
  const nav = useNav();
  const now = useNow(60_000);
  const when = useWhenText();
  const venue = useVenue(r.venueId);
  const back = () => nav.swap({ name: 'booking', id: r.id });
  useTitle(t('change.title'));
  if (venue.isPending) return <Loading />;
  if (venue.isLoadingError) return <Empty title={t('error.load')} action={<Button onClick={() => venue.refetch()}>{t('kit.again')}</Button>} />;
  const { market } = venue.data;
  const free = isFree(r.venue, r, now);
  return (
    <div className="screen change">
      <div className="booking-top"><IconButton icon="back" label={t('kit.back')} onClick={back} /></div>
      <h1>{t('change.title')}</h1>
      <p className="venue-line">{r.venue.name}. {t('change.now', { what: f.parts(when(r, market), t('people', { n: r.party }), t('table.name', { label: r.tableLabel })) })}</p>
      {canChange(r, now) ? (
        <>
          {free ? null : <p className="hint">{t('change.today_only')}</p>}
          <TablePicker venue={venue.data} onLook={onLook} change={{ r, birthDate: profile.birthDate, anyDay: free, least: tableOf(r).filter((g) => g.coming).length }} />
        </>
      ) : <Empty title={t('change.too_late')} action={<Button onClick={back}>{t('kit.back')}</Button>} />}
    </div>
  );
}

/** The same booking, at another table, another time or with other company. */
export function ChangeScreen({ id, ...more }: { id: string; profile: GuestProfile; onLook?: (look: Viewing) => void }) {
  const t = useText();
  const nav = useNav();
  const { r, pending } = useBooking(id);
  if (pending) return <Loading />;
  if (!r) return <div className="screen"><Empty title={t('booking.missing')} action={<Button onClick={() => nav.go({ name: 'bookings' })}>{t('tabs.bookings')}</Button>} /></div>;
  return <Change r={r} {...more} />;
}
