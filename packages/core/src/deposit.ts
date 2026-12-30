import { HOUR, MINUTE } from './time.ts';
import type { DepositPolicy, FloorTable, Minor, Reservation, ServiceKey, Venue } from './types.ts';

/** What a guest pays now to keep the table. It is a part-payment of the bill, never an extra charge. */
export function depositFor(
  policy: DepositPolicy,
  { party, service, table }: { party: number; service: ServiceKey; table?: Pick<FloorTable, 'depositOverride' | 'parts'> | null },
): Minor {
  if (policy.mode === 'none') return 0;
  const special = table?.depositOverride ?? null;
  if (special !== null && !table?.parts) return special;
  const amount = policy.byService?.[service] ?? policy.amount;
  // A group that has two tables keeps two tables from others.
  return Math.max(special ?? 0, policy.mode === 'per_guest' ? amount * party : amount * (table?.parts?.length ?? 1));
}

/** What holds for this booking: what was agreed then, or for a booking from before we wrote that down, what the venue asks today. */
export const termsOf = (r: Pick<Reservation, 'terms'>, venue: Pick<Venue, 'deposit'>): DepositPolicy => r.terms ?? venue.deposit;

/** The last instant a guest can cancel and get the deposit back. */
export function freeCancelUntil(policy: DepositPolicy, startsAt: number): number {
  return startsAt - policy.freeCancelHours * HOUR;
}

export function cancelOutcome(policy: DepositPolicy, startsAt: number, now: number): 'refund' | 'keep' {
  return now <= freeCancelUntil(policy, startsAt) ? 'refund' : 'keep';
}

/** After this instant a guest who has not arrived can be marked as a no-show. */
export function graceEnds(policy: DepositPolicy, startsAt: number, lateMinutes = 0): number {
  return startsAt + (policy.graceMinutes + lateMinutes) * MINUTE;
}

export interface Settlement {
  /** Taken off the bill. */
  credited: Minor;
  /** Left to pay at the table. */
  due: Minor;
  /** Sent back to the guest when the bill came to less than the deposit. */
  returned: Minor;
}

export function settleBill(total: Minor, deposit: Minor): Settlement {
  if (total < 0 || deposit < 0) throw new RangeError('Amounts cannot be negative');
  const credited = Math.min(total, deposit);
  return { credited, due: total - credited, returned: deposit - credited };
}
