import { toLocal } from '@sento/core';
import type { Services } from './services.ts';
import type { Preview } from './web.ts';

/**
 * What a chat shows when somebody shares the page of a place, or the invitation
 * to their table. Nothing that whoever opens the link would not see as well.
 */
export async function previewOf(s: Services, path: string): Promise<Preview | null> {
  const [, what, id] = path.split('/');
  if (what === 'venue' && id) {
    const v = await s.venues.forGuest(id, null);
    return {
      title: v.name, text: `${v.area}, ${v.town}. Choose your own table. ${v.sample ? 'A sample place, to show how it works.' : v.about}`.trim(),
      picture: v.photos[0] && `/v1/photos/${v.photos[0].id}`,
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
