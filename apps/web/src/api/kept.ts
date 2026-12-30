import { HOUR, KEEP_DAYS } from '@sento/core';

// What still opens without internet: somebody's own bookings, and the evening of a venue. Nothing that others can
// change meanwhile, such as the free tables of a place. It is gone as soon as they sign out.

const STORE = 'sento.kept.';
/** Somebody's own things last as long as they stay signed in. The guests of a venue leave its tablet the next day. */
const OWN = KEEP_DAYS.signedIn * 24 * HOUR;
const GUESTS = 36 * HOUR;
const lasts = (name: string) => (name.startsWith('day.') ? GUESTS : OWN);

interface Kept<T> {
  at: number;
  what: T;
}

export function keep(name: string, what: unknown): void {
  if (what === null) return dropKept((x) => x === name);
  try {
    localStorage.setItem(STORE + name, JSON.stringify({ at: Date.now(), what }));
  } catch { /* full, or switched off: then it takes internet, as before */ }
}

export function kept<T>(name: string): Kept<T> | null {
  try {
    const found = JSON.parse(localStorage.getItem(STORE + name) ?? 'null') as Kept<T> | null;
    return found && Date.now() - found.at < lasts(name) ? found : null;
  } catch {
    return null;
  }
}

/** Forgets one thing, or all of it. */
export function dropKept(which: (name: string) => boolean = () => true): void {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(STORE) && which(key.slice(STORE.length))) localStorage.removeItem(key);
  } catch { /* nothing was kept */ }
}

/** Every time the app opens, so that yesterday's guests do not stay on a tablet that was in a drawer. */
export const tidyKept = (): void => dropKept((name) => kept(name) === null);
