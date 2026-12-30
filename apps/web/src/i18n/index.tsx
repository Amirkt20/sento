import { createContext, useContext, type ReactNode } from 'react';
import { formatMoney, toLocal, travel, type Market, type Minor } from '@sento/core';
import { en } from './en.ts';

// One language for now. To add another: a file like en.ts with the same keys, a
// row in DICTIONARY and in LOCALE, and a way to choose. TypeScript lists every
// text that is still missing.

export type Lang = 'en';
export type TextKey = keyof typeof en;
type Params = Record<string, string | number>;

const DICTIONARY: Record<Lang, Record<TextKey, string>> = { en };
const LOCALE: Record<Lang, string> = { en: 'en-GB' };

export type Translate = (key: TextKey, params?: Params) => string;

export interface Formats {
  number: (n: number, digits?: number) => string;
  money: (amount: Minor, currency: string) => string;
  /** 19:30 */
  time: (instant: number | string, market: Pick<Market, 'timeZone'>) => string;
  /** "Today", "Tomorrow" or "Thu 31 Dec". */
  day: (date: string, today: string) => string;
  shortDay: (date: string) => { weekday: string; day: string; month: string };
  /** 0 is Sunday. */
  weekday: (day: number, style: 'short' | 'long') => string;
  /** 29 December 2026 */
  longDay: (date: string) => string;
  /** December 2026, for "2026-12" */
  longMonth: (month: string) => string;
  list: (items: string[]) => string;
  parts: (...items: string[]) => string;
  /** "12 min by bike" */
  travel: (metres: number) => string;
}

function build(lang: Lang): { t: Translate; f: Formats } {
  const locale = LOCALE[lang];
  const plain = new Intl.NumberFormat(locale);
  const dayFormat = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
  const dayNumber = new Intl.DateTimeFormat(locale, { day: 'numeric', timeZone: 'UTC' });
  const month = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });
  const joiner = new Intl.ListFormat(locale, { type: 'conjunction', style: 'long' });
  const clocks = new Map<string, Intl.DateTimeFormat>();

  const t: Translate = (key, params = {}) => {
    let text = DICTIONARY[lang][key];
    // "1 guest|{n} guests": the first form is for exactly one.
    if (text.includes('|')) {
      const [one, many] = text.split('|') as [string, string];
      text = params.n === 1 ? one : many;
    }
    return text.replace(/\{(\w+)\}/g, (_, name: string) => {
      const v = params[name];
      return typeof v === 'number' ? plain.format(v) : (v ?? '');
    });
  };

  const f: Formats = {
    number: (n, digits) => (digits === undefined
      ? plain.format(n)
      : new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n)),
    money: (amount, currency) => formatMoney(amount, currency, lang),
    time: (instant, market) => {
      let c = clocks.get(market.timeZone);
      if (!c) clocks.set(market.timeZone, (c = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: market.timeZone })));
      return c.format(typeof instant === 'number' ? instant : new Date(instant));
    },
    day: (date, today) => {
      if (date === today) return t('day.today');
      if (Date.parse(date) - Date.parse(today) === 86_400_000) return t('day.tomorrow');
      return dayFormat.format(new Date(`${date}T00:00:00Z`));
    },
    // The fourth of January 2026 was a Sunday.
    weekday: (day, style) => new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(Date.UTC(2026, 0, 4 + day)),
    shortDay: (date) => ({ weekday: weekday.format(new Date(`${date}T00:00:00Z`)), day: dayNumber.format(new Date(`${date}T00:00:00Z`)), month: month.format(new Date(`${date}T00:00:00Z`)) }),
    longDay: (date) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)),
    longMonth: (m) => new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`)),
    list: (items) => joiner.format(items),
    parts: (...items) => items.filter(Boolean).join(', '),
    travel: (metres) => {
      const way = travel(metres);
      return way.by === 'road' ? t('travel.road', { n: way.km }) : t(`travel.${way.by}`, { n: way.minutes });
    },
  };
  return { t, f };
}

const BUILT: Record<Lang, ReturnType<typeof build>> = { en: build('en') };

const Language = createContext<Lang>('en');

export function LanguageProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  return <Language.Provider value={lang}>{children}</Language.Provider>;
}

export const useLanguage = (): { t: Translate; f: Formats } => BUILT[useContext(Language)];
export const useText = (): Translate => useLanguage().t;
export const useFormats = (): Formats => useLanguage().f;

export function localDate(now: number, market: Pick<Market, 'timeZone'>): string {
  return toLocal(now, market.timeZone).date;
}
