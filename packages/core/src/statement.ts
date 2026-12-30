import type { Statement, StatementLine } from './contracts.ts';
import { currencyDigits } from './money.ts';
import { toLocal } from './time.ts';
import type { Market } from './types.ts';

/** Somebody who opens this trusts it. A cell that begins like a formula would be run as one. */
const cell = (text: string): string => {
  const plain = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[;"\r\n]/.test(plain) ? `"${plain.replaceAll('"', '""')}"` : plain;
};

/**
 * What a bookkeeper wants to have: one line for every deposit that became the venue's. Semicolons between the cells
 * and a comma in the amounts, because that is how Excel reads a file in most of Europe. The mark in front says that
 * it is UTF-8, or Excel gets the accents wrong.
 */
export function statementFile({ lines, currency }: Statement, { timeZone }: Pick<Market, 'timeZone'>, words: { head: readonly string[]; why: Record<StatementLine['why'], string> }): string {
  const digits = currencyDigits(currency);
  const money = (amount: number | null) => (amount === null ? '' : (amount / 10 ** digits).toFixed(digits).replace('.', ','));
  const rows = lines.map((l) => {
    const { date, time } = toLocal(l.startsAt, timeZone);
    return [
      date, time, l.code, l.table, String(l.party), words.why[l.why], money(l.bill), money(l.deposit), money(l.bill === null ? null : l.bill - l.deposit), money(l.fee), money(l.deposit - l.fee),
      l.paidOutAt ? toLocal(l.paidOutAt, timeZone).date : '',
    ];
  });
  return `\ufeff${[words.head, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;
}
