import { averageRating, dialOf, formatMoney, toLocal, type Market, type Venue } from '@sento/core';
import type { Services } from './services.ts';
import type { Preview } from './web.ts';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A search engine shows these next to the link: where it is, when it is open, how many stars. */
const factsOf = (v: Venue, { country, currency }: Market, site: string): object => ({
  '@context': 'https://schema.org', '@type': v.kind === 'bar' ? 'BarOrPub' : 'Restaurant', name: v.name, url: `${site}/venue/${v.id}`, description: v.about || undefined,
  image: v.photos.length ? v.photos.map((p) => `${site}/v1/photos/${p.id}`) : undefined,
  address: { '@type': 'PostalAddress', streetAddress: v.contact?.street, postalCode: v.contact?.postcode, addressLocality: v.town, addressCountry: country },
  geo: { '@type': 'GeoCoordinates', latitude: v.location.lat, longitude: v.location.lng },
  telephone: v.contact && (dialOf(v.contact.phone, country) ?? undefined), sameAs: v.contact?.website || undefined,
  acceptsReservations: true, priceRange: `About ${formatMoney(v.averagePerGuest, currency, 'en')} per person`, servesCuisine: v.tastes.length ? v.tastes : undefined,
  openingHoursSpecification: v.services.filter((s) => s.enabled && s.days.length).map((s) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: s.days.map((d) => DAYS[d]), opens: s.opens, closes: s.closes })),
  aggregateRating: v.ratingCount ? { '@type': 'AggregateRating', ratingValue: averageRating(v)!.toFixed(1), ratingCount: v.ratingCount } : undefined,
});

/**
 * What a chat shows when somebody shares the page of a place, or the invitation
 * to their table. Nothing that whoever opens the link would not see as well.
 */
export async function previewOf(s: Services, path: string, site: string): Promise<Preview | null> {
  const [, what, id] = path.split('/');
  if (what === 'venue' && id) {
    const v = await s.venues.forGuest(id, null);
    return {
      title: v.name, text: `${v.area}, ${v.town}. Choose your own table. ${v.sample ? 'A sample place, to show how it works.' : v.about}`.trim(),
      picture: v.photos[0] && `/v1/photos/${v.photos[0].id}`,
      facts: v.sample ? undefined : factsOf(v, await s.market(v.marketId), site),
    };
  }
  if (what === 'join' && id) {
    const { host, venue, startsAt } = await s.bookings.invitation(id, '');
    const { timeZone } = await s.market(venue.marketId);
    const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(new Date(startsAt));
    return { title: `${host} invites you to ${venue.name}`, text: `${day} at ${toLocal(startsAt, timeZone).time}, ${venue.area}, ${venue.town}. Say whether you are coming, and pick your chair.` };
  }
  return null;
}
