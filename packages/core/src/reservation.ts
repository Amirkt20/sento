import type { ReservationStatus } from './types.ts';

/** The only moves a reservation can make. Anything else is a bug or a stale screen. */
const NEXT: Record<ReservationStatus, readonly ReservationStatus[]> = {
  held: ['confirmed', 'expired', 'cancelled'],
  confirmed: ['seated', 'cancelled', 'passed_on', 'no_show'],
  seated: ['completed'],
  // A payment can land just after the hold lapsed. If the table is still free, honour it.
  expired: ['confirmed'],
  completed: [],
  cancelled: [],
  passed_on: [],
  no_show: [],
};

export function canMove(from: ReservationStatus, to: ReservationStatus): boolean {
  return NEXT[from].includes(to);
}

/** Statuses that keep other people off the table. Mirrored by the exclusion constraint in Postgres. */
export const ACTIVE_STATUSES: readonly ReservationStatus[] = ['held', 'confirmed', 'seated'];

export function isActive(status: ReservationStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

// No 0/O, 1/I/L, 5/S or 8/B: this gets read aloud over music.
const ALPHABET = '234679ACDEFGHJKMNPQRTUVWXYZ';

export function bookingCode(random: () => number = Math.random): string {
  let out = '';
  for (let i = 0; i < 5; i++) out += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return out;
}
