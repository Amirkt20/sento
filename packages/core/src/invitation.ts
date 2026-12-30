import { SentoError } from './contracts.ts';
import { placesOf } from './floor.ts';
import { DIETS, type Diet, type Floor, type FloorTable, type Reservation, type TableGuest } from './types.ts';

// Whoever books shares a link. Friends say whether they come, what they cannot
// eat and which chair is theirs. The kitchen knows before the evening starts.

/** The guest who booked, in the list of people at the table. */
export const HOST = 'host';

export interface Answer {
  name: string;
  coming: boolean;
  diets: Diet[];
  seat: number | null;
}

/** The people at the table, starting with the one who booked. */
export function tableOf(r: Pick<Reservation, 'guests' | 'guestName' | 'diets'>): TableGuest[] {
  return r.guests.some((g) => g.id === HOST) ? r.guests : [{ id: HOST, name: r.guestName.split(' ')[0]!, coming: true, diets: r.diets, seat: 0 }, ...r.guests];
}

/** For everybody but the venue. What somebody cannot eat is between them and the kitchen. */
export const withoutDiets = (guests: readonly TableGuest[], mine?: string): TableGuest[] => guests.map((g) => (g.id === mine ? g : { ...g, diets: [] }));

/** The table and its room, for friends to pick a chair. Null when it has left the plan. What it costs is not their business. */
export function seatingFor(floors: readonly Floor[], tableId: string): { room: string; table: FloorTable } | null {
  for (const floor of floors) {
    const found = placesOf([floor]).find((t) => t.id === tableId);
    if (!found) continue;
    const { depositOverride: _, ...table } = found;
    return { room: floor.name, table };
  }
  return null;
}

export const canAnswer = (r: Pick<Reservation, 'status' | 'endsAt'>, now: number): boolean =>
  (r.status === 'confirmed' || r.status === 'seated') && now < Date.parse(r.endsAt);

/** The table after somebody answers, or changes their answer. */
export function answer(r: Reservation, table: Pick<FloorTable, 'seats'>, id: string, a: Answer, now: number): TableGuest[] {
  if (!canAnswer(r, now)) throw new SentoError('not_allowed_now', 'This table no longer takes answers');
  const name = a.name.trim().slice(0, 40);
  if (!name) throw new SentoError('invalid', 'Say who you are');
  const others = tableOf(r).filter((g) => g.id !== id);
  const coming = a.coming || id === HOST;
  if (coming && others.filter((g) => g.coming).length >= r.party) throw new SentoError('table_full', 'Every place at this table is taken', { party: r.party });
  const seat = coming && a.seat !== null && Number.isInteger(a.seat) && a.seat >= 0 && a.seat < table.seats ? a.seat : null;
  if (seat !== null && others.some((g) => g.coming && g.seat === seat)) throw new SentoError('seat_taken', 'Somebody just took that chair');
  const mine: TableGuest = { id, name, coming, diets: DIETS.filter((d) => a.diets.includes(d)), seat };
  // Everybody keeps their place in the list, so names do not jump about while people answer.
  const list = tableOf(r);
  return list.some((g) => g.id === id) ? list.map((g) => (g.id === id ? mine : g)) : [...list, mine];
}

/** What the kitchen has to know about this table: every diet once, with how many people it is for. */
export function dietsAt(r: Pick<Reservation, 'guests' | 'guestName' | 'diets'>): { diet: Diet; people: number }[] {
  const people = tableOf(r).filter((g) => g.coming);
  return DIETS.map((diet) => ({ diet, people: people.filter((g) => g.diets.includes(diet)).length })).filter((d) => d.people > 0);
}
