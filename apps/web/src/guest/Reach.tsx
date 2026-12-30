import { addressOf, dialOf, routeTo, type Market, type VenuePage } from '@sento/core';
import { useText } from '../i18n/index.tsx';
import { Icon } from '../ui/Icon.tsx';

/** The address of a website the way people say it. */
const spoken = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/** Where a place is and how to reach it. An invented one has none of this. */
export function Reach({ venue: v, market }: { venue: Pick<VenuePage, 'area' | 'town' | 'location' | 'contact' | 'registration' | 'sample'>; market: Market }) {
  const t = useText();
  if (v.sample && !v.contact) return null;
  return (
    <section className="venue-block"><h2>{t('contact.title')}</h2>
      <ul className="reach">
        <li><Icon name="pin" size={18} /><span>{addressOf(v)}</span><a className="text-link" target="_blank" rel="noreferrer" href={routeTo(v)}>{t('booking.route')}</a></li>
        {v.contact ? <li><Icon name="phone" size={18} /><a className="text-link" href={`tel:${dialOf(v.contact.phone, market.country) ?? v.contact.phone}`}>{v.contact.phone}</a></li> : null}
        {v.contact?.website ? <li><Icon name="globe" size={18} /><a className="text-link" target="_blank" rel="noreferrer nofollow" href={v.contact.website}>{spoken(v.contact.website)}</a></li> : null}
      </ul>
      {v.registration ? <p className="hint">{t('contact.company', { n: v.registration })}</p> : null}
    </section>
  );
}
