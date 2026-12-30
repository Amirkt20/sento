import type { MenuSection, Minor } from './types.ts';
import { isAlcoholic } from './age.ts';

/** How far ahead a table can be booked. Long enough for Christmas, short enough that a place still knows its own plans. */
export const BOOK_DAYS = 90;

/**
 * For how many days things are kept. The server deletes by this list and the
 * privacy page reads it out, so what we promise is what happens. The last two
 * are set in infra/terraform, and a test compares them.
 */
export const KEEP_DAYS = { signedIn: 60, friends: 30, notices: 180, reports: 90, logs: 30, backups: 14 } as const;

export interface ServiceStyle {
  /** Staff bring food or drinks to the table. */
  tableService: boolean;
  /** Guests queue and order at a counter. */
  counterService: boolean;
}

/** Fast food and counter-service chains turn tables by themselves; a reservation would only slow them down. */
export function canJoin(style: ServiceStyle): boolean {
  return style.tableService && !style.counterService;
}

/** How a company number looks, by country. In the Netherlands it is the eight digits of the Chamber of Commerce. */
const REGISTRATION: Record<string, RegExp> = { NL: /^\d{8}$/ };

export function isRegistration(text: string, country: string): boolean {
  return (REGISTRATION[country] ?? /^\S{4,}$/).test(text.replace(/\s/g, ''));
}

const middle = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  return s.length === 0 ? 0 : s[Math.floor((s.length - 1) / 2)]!;
};

/** A starting point for "average per guest": one main, half a starter or dessert, one drink. */
export function suggestAverage(menu: readonly MenuSection[], round: Minor = 100): Minor {
  const food = menu.flatMap((s) => s.items).filter((i) => !isAlcoholic(i)).map((i) => i.price).sort((a, b) => a - b);
  const alcohol = menu.flatMap((s) => s.items).filter(isAlcoholic).map((i) => i.price);
  if (food.length === 0) return Math.round((middle(alcohol) * 2) / round) * round;
  const cheaper = food.slice(0, Math.ceil(food.length / 2));
  const dearer = food.slice(Math.floor(food.length / 2));
  return Math.round((middle(dearer) + middle(cheaper) / 2 + middle(alcohol)) / round) * round;
}
