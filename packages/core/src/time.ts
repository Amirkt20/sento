import type { Closure, ServiceHours, ServiceKey, Venue } from './types.ts';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const SLOT_MINUTES = 30;

export interface LocalTime {
  date: string;
  time: string;
  /** 0 is Sunday. */
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const offsets = new Map<string, number>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Offset from UTC in milliseconds. Cached per quarter hour, the finest step any zone changes on. */
function offsetAt(instant: number, timeZone: string): number {
  const bucket = Math.floor(instant / (15 * MINUTE)) * 15 * MINUTE;
  const key = `${timeZone}|${bucket}`;
  let offset = offsets.get(key);
  if (offset === undefined) {
    const p: Record<string, number> = {};
    for (const part of formatter(timeZone).formatToParts(bucket)) p[part.type] = Number(part.value);
    offset = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) - bucket;
    if (offsets.size > 20_000) offsets.clear();
    offsets.set(key, offset);
  }
  return offset;
}

export function toLocal(instant: number | string | Date, timeZone: string): LocalTime {
  const ms = typeof instant === 'number' ? instant : new Date(instant).getTime();
  const shifted = new Date(ms + offsetAt(ms, timeZone));
  const iso = shifted.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16), weekday: shifted.getUTCDay() };
}

/**
 * The instant a wall clock in `timeZone` shows this date and time. A time that a
 * clock change skips resolves to the same distance after the change.
 */
export function toInstant(date: string, time: string, timeZone: string): number {
  const wall = Date.parse(`${date}T${time}:00Z`);
  if (Number.isNaN(wall)) throw new RangeError(`Not a date and time: ${date} ${time}`);
  const first = wall - offsetAt(wall, timeZone);
  const second = wall - offsetAt(first, timeZone);
  if (first === second) return first;
  const settled = wall - offsetAt(second, timeZone);
  return settled === second ? second : Math.max(first, second);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h! * 60 + m!;
}

export interface ServiceWindow {
  key: ServiceKey;
  date: string;
  opens: number;
  lastSeating: number;
  closes: number;
  turnMinutes: number;
}

/** The real opening and closing instants of a service, or null when it does not run that day. */
export function serviceWindow(hours: ServiceHours, date: string, timeZone: string): ServiceWindow | null {
  if (!hours.enabled || !hours.days.includes(weekdayOf(date))) return null;
  const nextDayIfEarlier = (time: string) => (minutesOf(time) < minutesOf(hours.opens) ? addDays(date, 1) : date);
  return {
    key: hours.key,
    date,
    opens: toInstant(date, hours.opens, timeZone),
    lastSeating: toInstant(nextDayIfEarlier(hours.lastSeating), hours.lastSeating, timeZone),
    closes: toInstant(nextDayIfEarlier(hours.closes), hours.closes, timeZone),
    turnMinutes: hours.turnMinutes,
  };
}

/** Whether the times follow each other: it opens, seats its last guests and closes, all within one long day. */
export function hoursMakeSense(h: Pick<ServiceHours, 'opens' | 'lastSeating' | 'closes'>): boolean {
  const after = (time: string) => (minutesOf(time) - minutesOf(h.opens) + 1440) % 1440;
  return after(h.lastSeating) < after(h.closes) && after(h.closes) <= 18 * 60;
}

/** Whether the place has closed for this day. The day is the one a service begins on: a bar that is shut on Friday is still open at 00:30 that night if it opened on Thursday. */
export const closedOn = (closed: readonly Closure[] | undefined, date: string): Closure | undefined => closed?.find((c) => c.from <= date && date <= c.to);

/** When a place is open: by the week, and on days that are different. */
export type Hours = Pick<Venue, 'services' | 'special'>;

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/** The hours of one date: its own if it has them, and otherwise what the week says. */
export function hoursOn({ services, special }: Hours, date: string): ServiceHours[] {
  return special?.find((s) => s.date === date)?.services.map((s) => ({ ...s, days: EVERY_DAY })) ?? services;
}

/** Every service that runs on this date, in the order the day goes. */
export function windowsOn(hours: Hours, date: string, timeZone: string): ServiceWindow[] {
  return hoursOn(hours, date)
    .map((s) => serviceWindow(s, date, timeZone))
    .filter((w): w is ServiceWindow => w !== null)
    .sort((a, b) => a.opens - b.opens);
}

/** Times a guest can choose to arrive. */
export function arrivals(window: ServiceWindow): number[] {
  const out: number[] = [];
  for (let t = window.opens; t <= window.lastSeating; t += SLOT_MINUTES * MINUTE) out.push(t);
  return out;
}

/** The service a guest would be sitting down in at this instant. */
export function windowAt(hours: Hours, instant: number, timeZone: string): ServiceWindow | null {
  const { date } = toLocal(instant, timeZone);
  // Yesterday matters too: 00:30 belongs to the bar service that opened last night.
  for (const day of [date, addDays(date, -1)]) {
    for (const w of windowsOn(hours, day, timeZone)) {
      if (instant >= w.opens && instant <= w.lastSeating) return w;
    }
  }
  return null;
}

/** When a phone may buzz for something that can wait: by day at once, and otherwise at ten the next morning. */
export function politeTime(instant: number, timeZone: string): number {
  const { date, time } = toLocal(instant, timeZone);
  return time >= '09:00' && time < '21:00' ? instant : toInstant(time < '09:00' ? date : addDays(date, 1), '10:00', timeZone);
}

/** The evening a booking belongs to. A table taken at 00:30 is part of the night before. */
export function businessDate(instant: number | string, timeZone: string): string {
  const ms = typeof instant === 'number' ? instant : Date.parse(instant);
  return toLocal(ms - 5 * HOUR, timeZone).date;
}
