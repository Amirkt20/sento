import { BRAND } from './brand.ts';
import type { LatLng } from './types.ts';

export interface CalendarEntry {
  id: string;
  title: string;
  place: string;
  at: LatLng;
  startsAt: string;
  endsAt: string;
  text: string;
  link: string;
  /** When the phone should speak up. */
  remindMinutes: number;
}

const stamp = (instant: string | number) => `${new Date(instant).toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
const plain = (text: string) => text.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');

/** Lines longer than 75 bytes go on in the next one, after a space. A letter is never cut in two. */
function fold(line: string): string {
  const out: string[] = [];
  let [now, size] = ['', 0];
  for (const c of line) {
    const bytes = new TextEncoder().encode(c).length;
    if (size + bytes > 74) {
      out.push(now);
      [now, size] = [' ', 1];
    }
    now += c;
    size += bytes;
  }
  return [...out, now].join('\r\n');
}

/**
 * The text of an .ics file (RFC 5545), which every calendar understands. The same id again replaces the entry instead of
 * adding one. SEQUENCE says which of the two is newer, and minutes since some day always go up.
 */
export function calendarFile(e: CalendarEntry, now: number): string {
  return `${[
    'BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${BRAND.name}//Bookings//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${e.id}@${BRAND.slug}`, `DTSTAMP:${stamp(now)}`, `SEQUENCE:${Math.max(0, Math.floor((now - Date.UTC(2026, 0, 1)) / 60_000))}`, `DTSTART:${stamp(e.startsAt)}`, `DTEND:${stamp(e.endsAt)}`,
    `SUMMARY:${plain(e.title)}`, `LOCATION:${plain(e.place)}`, `GEO:${e.at.lat.toFixed(6)};${e.at.lng.toFixed(6)}`, `DESCRIPTION:${plain(e.text)}`, `URL:${e.link}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${plain(e.title)}`, `TRIGGER:-PT${e.remindMinutes}M`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].map(fold).join('\r\n')}\r\n`;
}
