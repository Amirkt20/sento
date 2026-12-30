import { ageOn, alcoholAccess, entryAge, menuFor, type AlcoholAccess } from './age.ts';
import { nearestOpenings, type Opening } from './availability.ts';
import type { DiscoverQuery, DiscoverResult, TownCount, VenueCard, VenuePage } from './contracts.ts';
import { depositFor } from './deposit.ts';
import { asCrowFlies, distanceMetres, middleOf } from './geo.ts';
import { offerOn, offersAhead } from './offers.ts';
import { averageRating, score, sortRanked, type GuestTaste, type Reason } from './ranking.ts';
import { hasSun, terracesOf, type Terrace } from './sun.ts';
import { closedOn, HOUR, toInstant, toLocal, windowsOn } from './time.ts';
import type { GuestProfile, LatLng, Market, Venue } from './types.ts';

export type Viewer = GuestTaste & Pick<GuestProfile, 'birthDate'>;

export const ANYONE: Viewer = { tastes: [], drinks: [], moods: [], diets: [], birthDate: null };

/** What the list is tuned to. Somebody who does not drink gets bars with good alcohol-free drinks. */
export function viewerOf(profile: GuestProfile | null): Viewer {
  if (!profile) return ANYONE;
  return profile.drinksAlcohol === false ? { ...profile, drinks: ['zero'] } : profile;
}

/** What the list needs to know about a venue. The drawing and the menu are most of its weight, and nobody sees them here. */
export type ListedVenue = Omit<Venue, 'floors' | 'menu' | 'about' | 'photos'> & { terraces: Terrace[] };

export function toListed({ floors, menu: _menu, about: _about, photos: _photos, ...rest }: Venue): ListedVenue {
  return { ...rest, terraces: terracesOf(floors) };
}

/** Nobody scrolls past this many, and sending a whole country to a phone takes longer than reading it. */
export const LIST_LIMIT = 80;

/** How far the list looks, in metres along the road, one step after another until it has found enough. Null is the whole country. */
export const RINGS: readonly (number | null)[] = [2_500, 8_000, 25_000, 60_000, null];
export const ENOUGH = 12;

/** Whether to show this venue at all: bars that pour alcohol stay out of sight for anyone too young, or whose age is unknown. */
function mayEnter(venue: Pick<ListedVenue, 'kind' | 'servesAlcohol' | 'minAge'>, market: Market, viewer: Viewer, access: AlcoholAccess, date: string): boolean {
  const from = entryAge(venue, market);
  if (from === 0) return true;
  if (venue.kind === 'bar' && venue.servesAlcohol && access !== 'ok') return false;
  return viewer.birthDate === null ? venue.kind === 'restaurant' : ageOn(viewer.birthDate, date) >= from;
}

const every = <T>(wanted: readonly T[] | undefined, has: readonly T[]) => !wanted?.length || wanted.every((w) => has.includes(w));
const some = <T>(wanted: readonly T[] | undefined, has: readonly T[]) => !wanted?.length || wanted.some((w) => has.includes(w));

export interface Nearby {
  venues: readonly ListedVenue[];
  /** Arrival times that day, with how many tables would fit this party. */
  openings: (venueId: string) => readonly Opening[];
}

/**
 * The guest's list: what they like first, then how near, then how well rated.
 * Venues and openings are the same for everybody nearby and can come from a
 * shared cache. Only this last step is personal, and it never touches the database.
 */
export function discover(args: Nearby & { market: Market; viewer: Viewer; query: DiscoverQuery; within: number | null; now: number }): DiscoverResult {
  const { venues, openings, market, viewer, query, within, now } = args;
  const today = toLocal(now, market.timeZone).date;
  const access = alcoholAccess(viewer.birthDate, market, today);
  const wanted = toInstant(query.date, query.time, market.timeZone);
  const name = query.name?.trim().toLowerCase();
  const from = query.from?.length ? query.from : [query.near];
  const sunny = (v: ListedVenue) => hasSun(v.terraces, v.location, wanted);
  // A lunch deal says nothing to somebody who comes for dinner.
  const special = (v: ListedVenue) => (v.offers.length ? offerOn(v.offers, query.date, nearestOpenings(openings(v.id), wanted, 1)[0]?.service) : null);
  const reach = within === null ? Infinity : asCrowFlies(within);
  // Somebody who asks for sushi tonight wants sushi, whatever they told us they like.
  const asked = <T>(now: readonly T[] | undefined, always: readonly T[]) => (now?.length ? now : always);
  const taste: Viewer = { ...viewer, tastes: asked(query.tastes, viewer.tastes), drinks: asked(query.drinks, viewer.drinks), moods: asked(query.moods, viewer.moods) };
  const news = (r: Reason) => !(r.kind === 'taste' && query.tastes?.length) && !(r.kind === 'drink' && query.drinks?.length) && !(r.kind === 'mood' && query.moods?.length);

  const ranked = venues
    .filter((v) => v.marketId === market.id && v.kind === query.kind && mayEnter(v, market, viewer, access, query.date))
    .filter((v) => some(query.tastes, v.tastes) && some(query.drinks, v.drinks) && some(query.moods, v.moods))
    .filter((v) => every(query.diets, v.diets) && every(query.features, v.features))
    .filter((v) => query.maxPrice === undefined || v.averagePerGuest <= query.maxPrice)
    .filter((v) => !name || [v.name, v.area, v.town].some((s) => s.toLowerCase().includes(name)))
    .filter((v) => !query.offersOnly || special(v))
    .filter((v) => distanceMetres(query.near, v.location) <= reach)
    .filter((v) => !query.sunny || sunny(v))
    .filter((v) => !query.openOnly || openings(v.id).some((o) => o.at === wanted && o.free > 0))
    .map((v) => score(v, taste, distanceMetres(query.near, v.location), {
      hasTable: openings(v.id).some((o) => o.free > 0 && Math.abs(o.at - wanted) <= HOUR),
      offerToday: special(v) !== null,
    }));

  const cards = sortRanked(ranked, query.sort).slice(0, LIST_LIMIT).map(({ venue: v, reasons }): VenueCard => {
    const at = nearestOpenings(openings(v.id), wanted);
    const none = openings(v.id).length === 0;
    const late = none && !closedOn(v.closed, query.date) && windowsOn(v, query.date, market.timeZone).length > 0;
    return {
      id: v.id, kind: v.kind, name: v.name, area: v.area, town: v.town, location: v.location, tastes: v.tastes, drinks: v.drinks, moods: v.moods,
      features: v.features, tier: v.tier, averagePerGuest: v.averagePerGuest, currency: market.currency,
      rating: averageRating(v), ratingCount: v.ratingCount, look: v.look, ways: from.map((p) => distanceMetres(p, v.location)), sunny: sunny(v),
      deposit: depositFor(v.deposit, { party: query.party, service: at[0]?.service ?? 'dinner' }),
      openings: at, closed: none && !late, ...(late ? { late } : {}), reasons: reasons.filter(news), offer: special(v), entryAge: entryAge(v, market), ...(v.sample ? { sample: true } : {}),
    };
  });
  return { access, within, total: ranked.length, cards };
}

/** Looks close by first and further away only when that is not enough, so a village gets a list too. Places that somebody saved count wherever they are. */
export async function discoverAround(
  args: { market: Market; viewer: Viewer; query: DiscoverQuery; now: number }, load: (within: number | null) => Promise<Nearby> | Nearby,
): Promise<DiscoverResult> {
  const rings = args.query.saved ? [null] : args.query.within === undefined ? RINGS : [args.query.within];
  let found: DiscoverResult | null = null;
  for (const within of rings) {
    found = discover({ ...args, ...await load(within), within });
    if (found.total >= (args.query.enough ?? ENOUGH)) break;
  }
  return found!;
}

/** The same check for the map that shows how many places each town has. */
export function mayList(venue: Pick<ListedVenue, 'kind' | 'servesAlcohol' | 'minAge'>, market: Market, viewer: Viewer, today: string): boolean {
  return mayEnter(venue, market, viewer, alcoholAccess(viewer.birthDate, market, today), today);
}

/** How many places each town has, and the middle of them. */
export function townCounts(venues: readonly Pick<Venue, 'town' | 'location'>[]): TownCount[] {
  const towns = new Map<string, LatLng[]>();
  for (const v of venues) towns.set(v.town, [...(towns.get(v.town) ?? []), v.location]);
  return [...towns].map(([town, at]) => ({ town, at: middleOf(at), places: at.length })).sort((a, b) => b.places - a.places);
}

/** One of the best places with a table at that time, picked by luck. Better matches win more often. */
export function surprise<C extends Pick<VenueCard, 'openings'>>(cards: readonly C[], wanted: number, random: () => number = Math.random): C | null {
  const open = cards.filter((c) => c.openings.some((o) => o.at === wanted && o.free > 0)).slice(0, 8);
  const weights = open.map((_, i) => open.length - i);
  let left = random() * weights.reduce((a, b) => a + b, 0);
  return open.find((_, i) => (left -= weights[i]!) < 0) ?? null;
}

export function venuePage(venue: Venue, market: Market, viewer: Viewer, now: number): VenuePage {
  const today = toLocal(now, market.timeZone).date;
  const access = alcoholAccess(viewer.birthDate, market, today);
  const { floors: _floors, ratingSum: _sum, ...rest } = venue;
  return {
    ...rest, market, access, rating: averageRating(venue), entryAge: entryAge(venue, market),
    menu: menuFor(venue.menu, access), offers: offersAhead(venue.offers, today),
  };
}
