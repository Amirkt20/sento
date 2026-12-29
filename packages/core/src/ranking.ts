import type { Diet, Drink, Mood, Taste, Venue } from './types.ts';

export type SortKey = 'match' | 'near' | 'rating_desc' | 'rating_asc' | 'price_asc' | 'price_desc';

export interface GuestTaste {
  tastes: readonly Taste[];
  drinks: readonly Drink[];
  moods: readonly Mood[];
  diets: readonly Diet[];
}

export type Reason =
  | { kind: 'taste'; tastes: Taste[] }
  | { kind: 'drink'; drinks: Drink[] }
  | { kind: 'mood'; moods: Mood[] }
  | { kind: 'near'; metres: number }
  | { kind: 'rated'; rating: number };

type Rankable = Pick<
  Venue,
  'kind' | 'tastes' | 'drinks' | 'moods' | 'diets' | 'ratingSum' | 'ratingCount' | 'averagePerGuest' | 'name'
>;

/**
 * An average pulled towards 4.0 until enough guests have voted, so one five-star
 * review does not outrank a 4.8 earned from two thousand.
 */
export function steadyRating(sum: number, count: number, prior = 4, weight = 25): number {
  return (sum + prior * weight) / (count + weight);
}

export function averageRating(v: Pick<Venue, 'ratingSum' | 'ratingCount'>): number | null {
  return v.ratingCount === 0 ? null : v.ratingSum / v.ratingCount;
}

const common = <T>(a: readonly T[], b: readonly T[]): T[] => a.filter((x) => b.includes(x));

/** A first match is most of the score. More matches help, and so does being what the place is known for. */
function overlapScore<T>(wanted: readonly T[], offered: readonly T[]): number {
  if (wanted.length === 0) return 0.5;
  const hits = common(offered, wanted);
  if (hits.length === 0) return 0;
  return Math.min(1, 0.6 + 0.12 * (hits.length - 1) + (wanted.includes(offered[0]!) ? 0.28 : 0));
}

const WEIGHT = { taste: 0.5, distance: 0.3, rating: 0.2 };
/** In a city: at this distance a place gets half the points for being near. */
const HALFWAY_M = 2500;
/** Outside it: this far away the whole score is halved, so the good place in the next town beats the slightly better one two provinces on. */
const FAR_M = 40_000;

export interface Ranked<V> {
  venue: V;
  metres: number;
  score: number;
  reasons: Reason[];
}

export function score<V extends Rankable>(
  venue: V, guest: GuestTaste, metres: number, extra: { hasTable: boolean; offerToday: boolean },
): Ranked<V> {
  const tastes = common(venue.tastes, guest.tastes);
  const drinks = common(venue.drinks, guest.drinks);
  const moods = common(venue.moods, guest.moods);

  const taste = venue.kind === 'bar'
    ? 0.6 * overlapScore(guest.drinks, venue.drinks) + 0.4 * overlapScore(guest.moods, venue.moods)
    : overlapScore(guest.tastes, venue.tastes);
  const rating = steadyRating(venue.ratingSum, venue.ratingCount);

  let total = WEIGHT.taste * taste
    + WEIGHT.distance * (HALFWAY_M / (HALFWAY_M + metres))
    + WEIGHT.rating * Math.min(1, Math.max(0, (rating - 3) / 2));
  if (extra.offerToday) total += 0.03;
  total *= FAR_M / (FAR_M + metres);
  // A place that cannot feed this guest is still findable, just never near the top.
  if (guest.diets.some((d) => !venue.diets.includes(d))) total *= 0.45;
  if (!extra.hasTable) total *= 0.6;

  const reasons: Reason[] = [];
  if (venue.kind === 'restaurant' && tastes.length) reasons.push({ kind: 'taste', tastes });
  if (venue.kind === 'bar' && drinks.length) reasons.push({ kind: 'drink', drinks });
  if (venue.kind === 'bar' && moods.length) reasons.push({ kind: 'mood', moods });
  if (metres < 2000) reasons.push({ kind: 'near', metres });
  if (rating >= 4.5) reasons.push({ kind: 'rated', rating });
  return { venue, metres, score: total, reasons };
}

export function sortRanked<V extends Rankable>(list: readonly Ranked<V>[], by: SortKey): Ranked<V>[] {
  const rating = (r: Ranked<V>) => averageRating(r.venue) ?? 0;
  const compare: Record<SortKey, (a: Ranked<V>, b: Ranked<V>) => number> = {
    match: (a, b) => b.score - a.score,
    near: (a, b) => a.metres - b.metres,
    rating_desc: (a, b) => rating(b) - rating(a),
    rating_asc: (a, b) => rating(a) - rating(b),
    price_asc: (a, b) => a.venue.averagePerGuest - b.venue.averagePerGuest,
    price_desc: (a, b) => b.venue.averagePerGuest - a.venue.averagePerGuest,
  };
  // Equal on the chosen key: best match first, then by name so the order never flickers.
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...list].sort((a, b) => compare[by](a, b) || b.score - a.score || byName(a.venue.name, b.venue.name));
}
