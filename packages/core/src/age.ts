import type { Market, MenuItem, MenuSection, Venue } from './types.ts';

/** Nobody younger than this sees alcohol here, even in a country where the law would allow it. */
export const PLATFORM_MIN_AGE = 18;

/** Null means alcohol is not sold there, so bars and drinks lists stay hidden for everyone. */
export function drinkingAge(market: Pick<Market, 'drinkingAge'>): number | null {
  return market.drinkingAge === null ? null : Math.max(market.drinkingAge, PLATFORM_MIN_AGE);
}

export function ageOn(birthDate: string, date: string): number {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  const hadBirthday = m! > bm! || (m === bm && d! >= bd!);
  return y! - by! - (hadBirthday ? 0 : 1);
}

export type AlcoholAccess = 'ok' | 'under_age' | 'unknown_age' | 'not_sold';

export function alcoholAccess(birthDate: string | null, market: Pick<Market, 'drinkingAge'>, date: string): AlcoholAccess {
  const from = drinkingAge(market);
  if (from === null) return 'not_sold';
  if (!birthDate) return 'unknown_age';
  return ageOn(birthDate, date) >= from ? 'ok' : 'under_age';
}

/** The age a guest must have reached to book here: the house rule or the law, whichever is higher. */
export function entryAge(venue: Pick<Venue, 'kind' | 'minAge' | 'servesAlcohol'>, market: Pick<Market, 'drinkingAge'>): number {
  const law = venue.kind === 'bar' && venue.servesAlcohol ? drinkingAge(market) ?? Infinity : 0;
  return Math.max(venue.minAge, law);
}

export function isAlcoholic(item: Pick<MenuItem, 'abv'>): boolean {
  return (item.abv ?? 0) > 0.5;
}

/** The menu this guest may see. Sections left empty disappear with their drinks. */
export function menuFor(menu: MenuSection[], access: AlcoholAccess): MenuSection[] {
  if (access === 'ok') return menu;
  return menu
    .map((s) => ({ ...s, items: s.items.filter((i) => !isAlcoholic(i)) }))
    .filter((s) => s.items.length > 0);
}

/** The strictest age in the EU for agreeing to a privacy policy without a parent. Used everywhere, so the rule is one rule. */
export const ACCOUNT_MIN_AGE = 16;
