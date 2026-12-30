import { createTransport } from 'nodemailer';
import { addressOf, BRAND, calendarFile, dialOf, formatMoney, freeCancelUntil, routeTo, toLocal, type GuestReservation, type Market, type Notice, type ReportedVenue, type ReportReason, type ReportVerdict, type VenueToReview } from '@sento/core';
import { siteOf, type Config } from './config.ts';
import { write, type Letter, type Sender } from './letter.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  /** The same words as a page. */
  html?: string;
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

export const senderOf = (c: Pick<Config, 'WEB_ORIGIN' | 'COMPANY'>): Sender => ({ web: siteOf(c), company: c.COMPANY });

function overSmtp({ SMTP_URL, MAIL_FROM: from, CONTACT_EMAIL: replyTo }: MailSettings): Mailer {
  const transport = createTransport(SMTP_URL!);
  return {
    send: ({ to, subject, text, html, calendar }) => transport.sendMail({ from, ...(replyTo ? { replyTo } : {}), to, subject, text, ...(html ? { html } : {}), ...(calendar ? { icalEvent: { method: 'PUBLISH', filename: FILE, content: calendar } } : {}) })
      .then(() => {}, (error: Error & { command?: string; responseCode?: number }) => {
        throw error.command === 'RCPT TO' && (error.responseCode ?? 0) >= 500 ? new Undeliverable(error.message) : error;
      }),
  };
}

/** Resend takes mail as an ordinary web request. Many hosts close the ports that SMTP needs. */
async function overHttps(config: MailSettings, { to, subject, text, html, calendar, key }: Mail): Promise<void> {
  const response = await fetch(config.RESEND_URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${config.RESEND_API_KEY}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify({
      from: config.MAIL_FROM, ...(config.CONTACT_EMAIL ? { reply_to: config.CONTACT_EMAIL } : {}), to, subject, text, ...(html ? { html } : {}),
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

type Written = Omit<Mail, 'to' | 'key'>;
const BOOKED = 'You get this because you booked a table with this address.';

/** Every notice in the app also goes out by email, because the app may be closed when it matters. */
export function mailFor(kind: Notice['kind'], r: GuestReservation, market: Market, sender: Sender, now: number): Written | null {
  const letter = letterFor(kind, r, market, sender, now);
  if (!letter || (kind !== 'confirmed' && kind !== 'changed' && kind !== 'moved')) return letter && write(letter, sender);
  const { name, location } = r.venue;
  return {
    ...write(letter, sender),
    calendar: calendarFile({
      id: r.id, title: `${name}, table ${r.tableLabel}`, place: `${name}, ${addressOf(r.venue)}`, at: location, startsAt: r.startsAt, endsAt: r.endsAt,
      text: `Table ${r.tableLabel} for ${r.party}. Your code is ${r.code}: show it at the door.`, link: `${sender.web}/booking/${r.id}`, remindMinutes: 120,
    }, now),
  };
}

/** What there is to tell. A notification on a phone uses its subject and the line beside it. */
export function letterFor(kind: Notice['kind'], r: GuestReservation, market: Market, sender: Sender, now: number): Letter | null {
  const dayOf = (at: number | string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: market.timeZone }).format(new Date(at));
  const timeOf = (at: number | string) => toLocal(at, market.timeZone).time;
  const { name, contact, deposit: rules } = r.venue;
  const [day, time, money, party] = [dayOf(r.startsAt), timeOf(r.startsAt), formatMoney(r.depositAmount, r.currency, 'en'), r.party === 1 ? 'one' : String(r.party)];
  const link = `${sender.web}/booking/${r.id}`;
  const ticket = {
    venue: name, place: addressOf(r.venue), directions: routeTo(r.venue), phone: contact && { text: contact.phone, dial: dialOf(contact.phone, market.country) ?? contact.phone },
    day, time, table: r.tableLabel, party: r.party,
  };
  const evening = `${day} at ${time}, for ${party}`;
  const which = `table ${r.tableLabel} at ${name}, ${evening}`;
  const peek = `Table ${r.tableLabel} for ${party}. Your code is ${r.code}.`;
  const id = r.venue.kind === 'bar' ? ['This is a bar, so bring your ID. They will ask for it.'] : [];
  const bank = 'Your bank may need a few days to show it.';
  const again = { text: 'Find another table', link: sender.web };
  const letter = (parts: Omit<Letter, 'why'>): Letter => ({ ...parts, why: BOOKED });
  const until = freeCancelUntil(rules, Date.parse(r.startsAt));
  const cancel = until > now ? `Cancel before ${dayOf(until)} at ${timeOf(until)} and you get all of it back. After that, or if you do not come, the venue keeps it.`
    : rules.refundIfRebooked ? 'It is too late to cancel for free, but if another guest takes your table you still get it back. If you do not come, the venue keeps it.'
      : 'It is too late to cancel for free. If you do not come, the venue keeps it.';
  const button = { text: 'See or change your booking', link };
  switch (kind) {
    case 'confirmed':
      return letter({
        subject: `Your table at ${name}, ${day} at ${time}`, peek, title: `Table ${r.tableLabel} is yours`, ticket: { ...ticket, code: r.code },
        body: [...(r.depositAmount > 0 ? [`You paid ${money} to keep the table. It comes off your bill.`, cancel] : ['Can you not make it? Give the table back in the app, so that somebody else can sit there.']), ...id],
        button,
      });
    case 'changed':
      return letter({
        subject: `Changed: ${name}, ${day} at ${time}`, peek, title: 'Your booking has changed', ticket: { ...ticket, code: r.code },
        body: [
          `This is how it stands now, and ${name} knows. Open the file with this mail to put the new time in your calendar.`,
          ...(r.depositAmount > 0 ? [`Your deposit of ${money} came along. It comes off your bill.`, cancel] : []),
        ],
        button,
      });
    case 'moved':
      return letter({
        subject: `${name}: you have table ${r.tableLabel}`, peek: `${day} at ${time}. Everything else stays the same.`, title: 'You have another table', ticket: { ...ticket, code: r.code },
        body: [`${name} had to give you another table. The day, the time and your code stay the same.`, r.depositAmount > 0 ? `Does this one not suit you? Then cancel before ${day} at ${time}, and you get all of your ${money} back.` : 'Does this one not suit you? Then change your booking, or give the table back in the app.'],
        button,
      });
    case 'reminder':
      return letter({
        subject: `Today at ${time}: ${name}`, peek, title: `See you at ${time}`, ticket: { ...ticket, code: r.code },
        body: ['Running late? Say so in the app, and they keep your table a little longer.', ...id], button: { text: 'Open your booking', link },
      });
    case 'table_opened': {
      const until = r.holdExpiresAt ? `until ${timeOf(r.holdExpiresAt)}` : 'for a few minutes';
      return letter({
        subject: `A table came free at ${name}`, peek: `We are holding it for you ${until}.`, title: 'A table came free', ticket,
        body: [`We are holding it for you ${until}.`, ...(r.depositAmount > 0 ? [`The deposit is ${money}, and it comes off your bill.`] : [])], button: { text: 'Take this table', link: `${sender.web}/checkout/${r.id}` },
      });
    }
    case 'deposit_returned':
      return letter({ subject: `${money} is on its way back to you`, peek: bank, title: `${money} is on its way back`, body: [`This is your deposit for ${which}.`, bank], button: again });
    case 'called_off':
      return letter({
        subject: `${name} cannot have you on ${day}`, title: `${name} cannot have you on ${day}`, peek: r.depositAmount > 0 ? `Your deposit of ${money} is coming back.` : 'We are sorry. There are other tables.',
        body: [`${name} had to call off your booking: table ${r.tableLabel}, ${evening}. We are sorry.`, ...(r.depositAmount > 0 ? [`All of your deposit of ${money} is coming back. ${bank}`] : [])], button: again,
      });
    case 'deposit_kept':
      return letter({
        subject: `Your booking at ${name}`, peek: `The deposit of ${money} stays with ${name}.`, title: `${name} keeps the deposit`,
        body: [
          `This is about ${which}.`,
          `${r.status === 'no_show' ? 'Nobody checked in for this booking' : 'You cancelled when it was too late to do that for free, and nobody else took the table'}, so the deposit of ${money} stays with the venue.`,
          'Is that wrong? Answer this email.',
        ],
      });
    default:
      return null;
  }
}

export const resetMail = (link: string, minutes: number, sender: Sender): Written => write({
  subject: `Choose a new password for ${BRAND.name}`, peek: `The link works once, for ${minutes} minutes.`, title: 'Choose a new password',
  body: ['Somebody, hopefully you, asked for a new password.'], button: { text: 'Choose a new password', link },
  note: `The link works once, for ${minutes} minutes. If it was not you, do nothing: your password stays as it is.`,
  why: 'You get this because somebody asked for it with this address.',
}, sender);

export const codeMail = (code: string, minutes: number, sender: Sender): Written => write({
  subject: `${code} is your code for ${BRAND.name}`, peek: `It works for ${minutes} minutes.`, title: code,
  body: ['Type this in the app, so that we know that your mail reaches you.'],
  note: `It works for ${minutes} minutes. If you did not ask for it, do nothing: somebody has probably made a mistake in their own address.`,
  why: 'You get this because somebody signed up with this address.',
}, sender);

const RUNS_IT = `You get this because you look after ${BRAND.name}.`;

/** For the operator. The guest has a right to this money, and no machine can find out where else to send it. */
export const refundFailedMail = (r: GuestReservation, amount: number, guest: { email: string } | null, sender: Sender): Written => {
  const money = formatMoney(amount, r.currency, 'en');
  return write({
    subject: `A refund of ${money} came back`, peek: `${r.guestName} still has to get it.`, title: `A refund of ${money} came back`,
    body: [
      `${r.guestName} was to get ${money} back for a booking at ${r.venue.name}, but their bank did not take it. The money is in your Stripe balance again.`,
      guest ? `Ask them for another account and send it by hand: ${guest.email}` : 'Their account here has been deleted, so there is no address to write to.',
    ],
    note: `Booking ${r.id}`, why: RUNS_IT,
  }, sender);
};

const SAID: Record<ReportReason, string> = {
  gone: 'It does not exist, or it has closed', untrue: 'Something on its page is not true', unfit: 'It shows something that should not be there', mine: 'It uses a picture or text of somebody else', other: 'Something else',
};

export const reportMail = (v: ReportedVenue, sender: Sender): Written => write({
  subject: `Somebody reported ${v.name}`, peek: SAID[v.reports[0]!.reason], title: `Somebody reported ${v.name}`,
  body: [`${v.name}, ${v.area}, ${v.town}.`, ...v.reports.slice(0, 5).map((r) => `${SAID[r.reason]}.${r.text ? ` They write: ${r.text}` : ''}`), 'Look at it, and decide whether guests should see this place. Whoever wrote hears what came of it.'],
  button: { text: 'Look at it', link: `${sender.web}/venue-app` }, why: RUNS_IT,
}, sender);

/** For whoever told us. The law wants them to hear what we decided. */
export const answerMail = (name: string, verdict: ReportVerdict, sender: Sender): Written => write({
  subject: `What you told us about ${name}`, title: `What you told us about ${name}`,
  ...(verdict === 'offline'
    ? { peek: 'Guests do not see it any more.', body: [`We have looked at it, and guests do not see ${name} any more. Thank you for telling us.`] }
    : { peek: 'We have looked at it.', body: [`We have looked at it, and found nothing that breaks our rules. So ${name} stays as it is.`, 'Do you see that differently, or do you know more? Answer this email.'] }),
  why: 'You get this because you told us that something is wrong with this place.',
}, sender);

/** For the owners. Why, what it means, and what they can do about it. */
export const offlineMail = (name: string, offline: boolean, reason: string, sender: Sender): Written => write({
  subject: offline ? `${name} is offline` : `${name} is back online`, title: offline ? `${name} is offline` : `${name} is back online`,
  ...(offline
    ? { peek: 'Guests do not see it any more.', body: [`We have taken ${name} offline. Guests do not see it any more, and nobody can book a table there.`, ...(reason ? [reason] : []), 'Guests who have booked still come, unless you hear from us that we called them off.', 'Do you think that we are wrong, or have you put it right? Answer this email.'] }
    : { peek: 'Guests can book again.', body: [`Guests can see ${name} again, and book a table.`, ...(reason ? [reason] : [])], button: { text: 'See your evening', link: `${sender.web}/venue-app` } }),
  why: `You get this because you look after ${name}.`,
}, sender);

export const newVenueMail = (v: Pick<VenueToReview, 'name' | 'area' | 'town' | 'contact' | 'registration'>, sender: Sender): Written => write({
  subject: `New place to check: ${v.name}, ${v.town}`, peek: `KVK ${v.registration}. Guests do not see it yet.`, title: 'A new place to check',
  body: [`${v.name}, ${addressOf(v)}. KVK ${v.registration}.${v.contact ? ` Phone ${v.contact.phone}.` : ''}`, 'Guests do not see it until you open it. You find it under "To check".'],
  button: { text: 'Check it', link: `${sender.web}/venue-app` }, why: RUNS_IT,
}, sender);

export function verdictMail(name: string, verdict: 'approve' | 'decline', reason: string, sender: Sender): Written {
  const why = `You get this because you listed ${name}.`;
  return verdict === 'approve'
    ? write({ subject: `${name} is open for bookings`, peek: 'Guests can find it from now on.', title: `${name} is open for bookings`, body: [`Good news: guests can now find ${name} and book a table.`], button: { text: 'See your evening', link: `${sender.web}/venue-app` }, why }, sender)
    : write({
      subject: `We could not list ${name}`, peek: 'Is this a mistake? Tell us.', title: `We could not list ${name}`,
      body: [`We could not confirm that ${name} exists as it was listed, so guests do not see it.`, ...(reason ? [reason] : []), 'Is this a mistake? Answer this email and tell us how we can check it.'], why,
    }, sender);
}
