import type { Minor } from './types.ts';

const digits = new Map<string, number>();

/** 2 for euros and dollars, 0 for yen. */
export function currencyDigits(currency: string): number {
  let d = digits.get(currency);
  if (d === undefined) {
    d = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    digits.set(currency, d);
  }
  return d;
}

export function fromMajor(amount: number, currency: string): Minor {
  return Math.round(amount * 10 ** currencyDigits(currency));
}

export function toMajor(amount: Minor, currency: string): number {
  return amount / 10 ** currencyDigits(currency);
}

/** Splits a bill to the cent. The first few pay the odd cents, so the shares always add up. */
export function splitBill(total: Minor, people: number): Minor[] {
  if (!Number.isInteger(people) || people < 1) throw new RangeError('Nobody to split with');
  const share = Math.floor(total / people);
  return Array.from({ length: people }, (_, i) => share + (i < total - share * people ? 1 : 0));
}

const money = new Map<string, Intl.NumberFormat>();

/** Drops the decimals when they are zero, so a card reads €45 and a bill reads €45.50. */
export function formatMoney(amount: Minor, currency: string, locale = 'en'): string {
  const d = currencyDigits(currency);
  const whole = amount % 10 ** d === 0;
  const key = `${locale}|${currency}|${whole}`;
  let f = money.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, {
      style: 'currency', currency, currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: whole ? 0 : d, maximumFractionDigits: whole ? 0 : d,
    });
    money.set(key, f);
  }
  return f.format(toMajor(amount, currency));
}
