import { createTransport } from 'nodemailer';
import { BRAND, calendarFile, formatMoney, toLocal, type GuestReservation, type Market, type Notice, type VenueToReview } from '@sento/core';
import type { Config } from './config.ts';

export interface Mailer {
  /** `calendar` is an .ics file for the evening itself. */
  send(to: string, subject: string, text: string, calendar?: string): Promise<void>;
}

export function makeMailer(config: Pick<Config, 'SMTP_URL' | 'MAIL_FROM'>, log: (line: string) => void): Mailer {
  if (!config.SMTP_URL) return { send: async (_to, subject) => log(`mail (not sent, SMTP_URL is empty): ${subject}`) };
  const transport = createTransport(config.SMTP_URL);
  return {
    send: async (to, subject, text, calendar) => void await transport.sendMail({
      from: config.MAIL_FROM, to, subject, text, ...(calendar ? { icalEvent: { method: 'PUBLISH', filename: `${BRAND.slug}.ics`, content: calendar } } : {}),
    }),
  };
}

/** Every notice in the app also goes out by email, because the app may be closed when it matters. */
export function mailFor(kind: Notice['kind'], r: GuestReservation, market: Market, web: string, now: number): { subject: string; text: string; calendar?: string } | null {
  const { time } = toLocal(r.startsAt, market.timeZone);
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: market.timeZone }).format(new Date(r.startsAt));
  const when = `${day} at ${time}`;
  const money = formatMoney(r.depositAmount, r.currency, 'en');
  const link = `${web}/booking/${r.id}`;
  const table = `Table ${r.tableLabel} at ${r.venue.name}, ${when}, for ${r.party}.`;
  switch (kind) {
    case 'confirmed':
      return {
        subject: `Your table at ${r.venue.name}, ${when}`,
        text: `${table}\n\nYour code is ${r.code}. Show it when you arrive.\n\n${r.depositAmount > 0 ? `You paid ${money} to keep the table. It comes off your bill that evening. If you do not come, the venue keeps it.\n\n` : ''}See or change your booking: ${link}\n`,
        calendar: calendarFile({
          id: r.id, title: `${r.venue.name}, table ${r.tableLabel}`, place: `${r.venue.name}, ${r.venue.area}, ${r.venue.town}`, at: r.venue.location, startsAt: r.startsAt, endsAt: r.endsAt,
          text: `Table ${r.tableLabel} for ${r.party}. Your code is ${r.code}: show it at the door.`, link, remindMinutes: 120,
        }, now),
      };
    case 'reminder':
      return { subject: `Today at ${time}: ${r.venue.name}`, text: `${table}\n\nYour code is ${r.code}. Running late? Tell them here: ${link}\n` };
    case 'table_opened':
      return { subject: `A table came free at ${r.venue.name}`, text: `${table}\n\nWe are holding it for you for ${BRAND.waitlistHoldMinutes} minutes: ${web}/checkout/${r.id}\n` };
    case 'deposit_returned':
      return { subject: `${money} is on its way back to you`, text: `${table}\n\nWe have returned your deposit of ${money}. Your bank may need a few days to show it.\n` };
    case 'deposit_kept':
      return { subject: `Your booking at ${r.venue.name}`, text: `${table}\n\nNobody checked in for this booking, or nobody else took the table, so the deposit of ${money} stays with the venue. If that is wrong, answer this email.\n` };
    default:
      return null;
  }
}

export const resetMail = (link: string, minutes: number): { subject: string; text: string } => ({
  subject: `Choose a new password for ${BRAND.name}`,
  text: `Somebody, hopefully you, asked for a new password.\n\nChoose one here: ${link}\n\nThe link works once, for ${minutes} minutes. If it was not you, do nothing: your password stays as it is.\n`,
});

export const newVenueMail = (v: Pick<VenueToReview, 'name' | 'area' | 'town' | 'registration'>, web: string): { subject: string; text: string } => ({
  subject: `New place to check: ${v.name}, ${v.town}`,
  text: `${v.name}, ${v.area}, ${v.town}\nKVK ${v.registration}\n\nCheck it here, under "To check": ${web}/venue-app\n`,
});

export function verdictMail(name: string, verdict: 'approve' | 'decline', reason: string, web: string): { subject: string; text: string } {
  return verdict === 'approve'
    ? { subject: `${name} is open for bookings`, text: `Good news: guests can now find ${name} and book a table.\n\nYour evening is here: ${web}/venue-app\n` }
    : { subject: `We could not list ${name}`, text: `We could not confirm that ${name} exists as it was listed, so guests do not see it.\n\n${reason ? `${reason}\n\n` : ''}Is this a mistake? Answer this email and tell us how we can check it.\n` };
}
