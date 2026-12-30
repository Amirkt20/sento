import {
  addDays, arrivals, bookingCode, depositFor, overlaps, stay, windowsOn,
  type Market, type Reservation, type Venue, type VenueInsights,
} from '@sento/core';

/** Small seeded generator, so the sample market looks the same on every load of the same day. */
export function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  'Noor', 'Daan', 'Yuki', 'Amara', 'Leila', 'Mateo', 'Sanne', 'Arash', 'Priya', 'Tom', 'Ines', 'Kofi', 'Mei', 'Luca', 'Zahra',
  'Jonas', 'Fatima', 'Elif', 'Omar', 'Sofie', 'Diego', 'Hana', 'Bram', 'Nadia', 'Viktor', 'Aisha', 'Pim', 'Clara', 'Reza', 'Joon',
];
const LAST = 'ABCDEFGHJKLMNOPRSTVWZ';

/** How full a sample venue is, by weekday (0 is Sunday). */
const BUSY = [0.42, 0.28, 0.36, 0.44, 0.5, 0.66, 0.7];

/** Invented bookings for one venue on one day. */
export function sampleReservations(venue: Venue, market: Market, date: string): Reservation[] {
  const rnd = seeded(`${venue.id}|${date}`);
  const out: Reservation[] = [];
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  for (const window of windowsOn(venue, date, market.timeZone)) {
    const slots = arrivals(window);
    const fill = BUSY[weekday]! * (window.key === 'dinner' || window.key === 'late' ? 1 : 0.6) * (venue.ratingSum / venue.ratingCount / 4.6);
    for (const table of venue.floors.flatMap((f) => f.tables)) {
      for (const half of [0, 1]) {
        if (rnd() > fill) continue;
        const at = slots[Math.floor((half + rnd()) * (slots.length / 2))] ?? slots[0]!;
        const range = stay(window, at);
        if (out.some((r) => r.tableId === table.id && overlaps({ from: Date.parse(r.startsAt), to: Date.parse(r.endsAt) }, range))) continue;
        const party = Math.min(table.seats, table.minParty + Math.floor(rnd() * (table.seats - table.minParty + 1)));
        const deposit = depositFor(venue.deposit, { party, service: window.key, table });
        out.push({
          id: `${venue.id}_r${date.replaceAll('-', '')}${out.length}`,
          code: bookingCode(rnd), venueId: venue.id, tableId: table.id, tableLabel: table.label,
          guestId: null, guestName: `${FIRST[Math.floor(rnd() * FIRST.length)]} ${LAST[Math.floor(rnd() * LAST.length)]}.`,
          party, service: window.key,
          startsAt: new Date(range.from === window.opens && window.turnMinutes === 0 ? at : range.from).toISOString(),
          endsAt: new Date(range.to).toISOString(),
          source: 'app', status: 'confirmed', holdExpiresAt: null, arrivedAt: null, lateMinutes: 0,
          depositAmount: deposit, terms: null, depositStatus: deposit > 0 ? 'paid' : 'none', billTotal: null, currency: market.currency,
          occasion: rnd() < 0.08 ? 'birthday' : rnd() < 0.05 ? 'anniversary' : null, note: '', phone: null, diets: [], guests: [], reviewed: false,
          createdAt: new Date(at - (2 + rnd() * 90) * 3_600_000).toISOString(),
        });
      }
    }
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

/** Four weeks of invented history, summed up the way the Insights screen shows it. */
export function sampleInsights(venue: Venue, market: Market, today: string): VenueInsights {
  const rnd = seeded(`${venue.id}|history`);
  const byTable: Record<string, number> = {};
  const covers: VenueInsights['covers'] = [];
  let kept = 0;
  let missed = 0;
  let depositsCredited = 0;
  let depositsKept = 0;
  for (let back = 28; back >= 1; back--) {
    const date = addDays(today, -back);
    let guests = 0;
    for (const r of sampleReservations(venue, market, date)) {
      if (rnd() < 0.04) {
        missed++;
        depositsKept += r.depositAmount;
        continue;
      }
      kept++;
      guests += r.party;
      depositsCredited += r.depositAmount;
      byTable[r.tableId] = (byTable[r.tableId] ?? 0) + 1;
    }
    covers.push({ date, guests });
  }
  return { byTable, covers, kept, missed, depositsCredited, depositsKept, followers: 20 + Math.floor(venue.ratingCount * (0.1 + rnd() * 0.2)) };
}
