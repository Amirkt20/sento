import { createTransport } from 'nodemailer';
import { BRAND, calendarFile, formatMoney, toLocal, type GuestReservation, type Market, type Notice, type VenueToReview } from '@sento/core';
import type { Config } from './config.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  /** An .ics file for the evening itself. */
  calendar?: string | undefined;
  /** The same on every try, so that a mail whose answer got lost on the way does not arrive twice. */
  key?: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Something is wrong with this one mail, such as an address that does not exist. Trying again would not help. */
export class Undeliverable extends Error {}

type MailSettings = Pick<Config, 'RESEND_API_KEY' | 'RESEND_URL' | 'SMTP_URL' | 'MAIL_FROM' | 'CONTACT_EMAIL'>;
const FILE = `${BRAND.slug}.ics`;

export function makeMailer(config: MailSettings, log: (line: string) => void): Mailer {
  if (config.RESEND_API_KEY) return { send: (mail) => overHttps(config, mail) };
  if (config.SMTP_URL) return overSmtp(config);
  return { send: async ({ subject }) => log(`mail (not sent, there is no mail service): ${subject}`) };
}

/** Whether mail reaches everybody. Resend's own address is for trying it out: it only writes to the owner of the key. */
export const reachesGuests = (c: MailSettings): boolean => Boolean(c.RESEND_API_KEY ? !c.MAIL_FROM.includes('@resend.dev') : c.SMTP_URL);

function overSmtp({ SMTP_URL, MAIL_FROM: from, CONTACT_EMAIL: replyTo }: MailSettings): Mailer {
  const transport = createTransport(SMTP_URL!);
  return {
    send: ({ to, subject, text, calendar }) => transport.sendMail({ from, ...(replyTo ? { replyTo } : {}), to, subject, text, ...(calendar ? { icalEvent: { method: 'PUBLISH', filename: FILE, content: calendar } } : {}) })
      .then(() => {}, (error: Error & { command?: string; responseCode?: number }) => {
        throw error.command === 'RCPT TO' && (error.responseCode ?? 0) >= 500 ? new Undeliverable(error.message) : error;
      }),
  };
}

/** Resend takes mail as an ordinary web request. Many hosts close the ports that SMTP needs. */
async function overHttps(config: MailSettings, { to, subject, text, calendar, key }: Mail): Promise<void> {
  const response = await fetch(config.RESEND_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.RESEND_API_KEY}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify({
      from: config.MAIL_FROM, ...(config.CONTACT_EMAIL ? { reply_to: config.CONTACT_EMAIL } : {}), to, subject, text,
      ...(calendar ? { attachments: [{ filename: FILE, content: Buffer.from(calendar).toString('base64'), content_type: 'text/calendar; charset=utf-8; method=PUBLISH' }] } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return;
  const { name = '', message = '' } = await response.json().catch(() => ({})) as { name?: string; message?: string };
  // The booking has changed since the last try, and that one did arrive. The change has a mail of its own.
  if (name === 'invalid_idempotent_request') return;
  const reason = `Resend answered ${response.status} ${name}: ${message}`;
  // A wrong key, a full quota or a service that is down says nothing about the mail itself.
  const itself = response.status === 422 || (response.status === 400 && !/api key/i.test(message));
  throw itself ? new Undeliverable(reason) : new Error(reason);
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
    case 'called_off':
      return { subject: `${r.venue.name} cannot have you on ${day}`, text: `${table}\n\n${r.venue.name} had to call this off. We are sorry.${r.depositAmount > 0 ? ` All of your deposit of ${money} is coming back. Your bank may need a few days to show it.` : ''}\n\nFind another table: ${web}\n` };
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

/** For the operator. The guest has a right to this money, and no machine can find out where else to send it. */
export const refundFailedMail = (r: GuestReservation, amount: number, guest: { email: string } | null): { subject: string; text: string } => {
  const money = formatMoney(amount, r.currency, 'en');
  return {
    subject: `A refund of ${money} came back`,
    text: `${r.guestName} was to get ${money} back for a booking at ${r.venue.name}, but their bank did not take it. The money is in your Stripe balance again.\n\n${guest ? `Ask them for another account and send it by hand: ${guest.email}` : 'Their account here has been deleted, so there is no address to write to.'}\n\nBooking ${r.id}\n`,
  };
};

export const newVenueMail = (v: Pick<VenueToReview, 'name' | 'area' | 'town' | 'registration'>, web: string): { subject: string; text: string } => ({
  subject: `New place to check: ${v.name}, ${v.town}`,
  text: `${v.name}, ${v.area}, ${v.town}\nKVK ${v.registration}\n\nCheck it here, under "To check": ${web}/venue-app\n`,
});

export function verdictMail(name: string, verdict: 'approve' | 'decline', reason: string, web: string): { subject: string; text: string } {
  return verdict === 'approve'
    ? { subject: `${name} is open for bookings`, text: `Good news: guests can now find ${name} and book a table.\n\nYour evening is here: ${web}/venue-app\n` }
    : { subject: `We could not list ${name}`, text: `We could not confirm that ${name} exists as it was listed, so guests do not see it.\n\n${reason ? `${reason}\n\n` : ''}Is this a mistake? Answer this email and tell us how we can check it.\n` };
}
