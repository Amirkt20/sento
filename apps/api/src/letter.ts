import { BRAND } from '@sento/core';

/**
 * How a mail looks. Every mail is described once, and both of its versions are
 * made from that: the words, for programs that show no pages, and the page. So
 * the two can never say different things.
 *
 * Mail programs understand about as much as a browser did in 1999, hence the
 * tables, the inline styles, and nothing that has to be fetched except the logo.
 */
export interface Letter {
  subject: string;
  /** Stands next to the subject in the list of mails, so it says something that the subject does not. */
  peek: string;
  title: string;
  ticket?: Ticket;
  body: string[];
  button?: { text: string; link: string };
  /** Smaller, under the button. */
  note?: string;
  /** Why this person gets it. */
  why: string;
}

export interface Ticket {
  venue: string;
  place: string;
  directions: string;
  /** The number as people write it, and as a phone dials it. */
  phone?: { text: string; dial: string } | undefined;
  day: string;
  time: string;
  table: string;
  party: number;
  /** Only when it opens a door: not for a table that is gone, or not theirs yet. */
  code?: string;
}

/** Who writes. */
export interface Sender {
  web: string;
  /** Name, registration number and address, once there is a company. */
  company?: string | undefined;
}

export function write(letter: Letter, sender: Sender): { subject: string; text: string; html: string } {
  return { subject: letter.subject, text: words(letter, sender), html: page(letter, sender) };
}

const people = (n: number): string => (n === 1 ? 'for one' : `for ${n}`);
const run = ({ company }: Sender): string[] => (company ? [`${BRAND.name} is run by ${company}.`] : []);

function words({ title, ticket: t, body, button, note, why }: Letter, sender: Sender): string {
  return `${[
    title,
    ...(t ? [`${t.venue}, ${t.place}\n${t.day} at ${t.time}\nTable ${t.table}, ${people(t.party)}`] : []),
    ...(t?.code ? [`Your code is ${t.code}. Show it when you arrive.`] : []),
    ...body,
    ...(button ? [`${button.text}: ${button.link}`] : []),
    ...(t ? [`${t.phone ? `Phone: ${t.phone.text}\n` : ''}How to get there: ${t.directions}`] : []),
    ...(note ? [note] : []),
    `--\n${[why, ...run(sender)].join('\n')}\nWhat we keep about you: ${sender.web}/privacy`,
  ].join('\n\n')}\n`;
}

/** Names come from guests and venues, and a mail is a page like any other. */
export const esc = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const [CANDLE, AUBERGINE, POMEGRANATE] = ['#ffb04f', '#2a1030', '#c8193c'];
const DISPLAY = `font-family:Gabarito,'Trebuchet MS','Segoe UI',sans-serif;font-weight:800;`;
const TEXT = `font-family:'Hanken Grotesk','Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Helvetica,Arial,sans-serif;`;
const TABLE = 'role="presentation" border="0" cellpadding="0" cellspacing="0"';

function page({ subject, peek, title, ticket, body, button, note, why }: Letter, sender: Sender): string {
  const p = (text: string, style: string, name = 'ink') => `<p class="${name}" style="margin:0 0 16px;${TEXT}${style}">${esc(text)}</p>`;
  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${esc(subject)}</title>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (max-width: 420px) { .card { padding: 22px 18px 20px !important; } .title { font-size: 28px !important; } }
@media (prefers-color-scheme: dark) {
  body, .ground { background: ${AUBERGINE} !important; }
  .ink { color: #fff0e4 !important; } .soft, .soft a { color: #cfb4d2 !important; }
  .press { background: ${CANDLE} !important; } .press a { color: ${AUBERGINE} !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background:#ffffff;-webkit-text-size-adjust:100%;">
<div lang="en" dir="ltr">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(peek)}${'&#8199;&#847; '.repeat(60)}</div>
<table ${TABLE} width="100%" class="ground" style="background:#ffffff;"><tr><td align="center" style="padding:28px 16px 40px;">
<table ${TABLE} width="100%" style="max-width:520px;"><tr><td align="left" style="text-align:left;">
<table ${TABLE}><tr>
<td style="padding-right:10px;"><img src="${esc(sender.web)}/icon-192.png" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px;"></td>
<td class="ink" style="${DISPLAY}font-size:22px;line-height:36px;color:${AUBERGINE};">${esc(BRAND.name)}</td>
</tr></table>
<h1 class="ink title" style="margin:26px 0 18px;${DISPLAY}font-size:32px;line-height:1.12;letter-spacing:-.01em;color:${AUBERGINE};">${esc(title)}</h1>
${ticket ? card(ticket) : ''}${body.map((x) => p(x, `font-size:16px;line-height:1.5;color:${AUBERGINE};`)).join('\n')}
${button ? press(button) : ''}${note ? p(note, 'font-size:15px;line-height:1.5;color:#6a5470;', 'soft') : ''}
<div class="soft" style="margin-top:32px;${TEXT}font-size:14px;line-height:1.5;color:#6a5470;">${[why, ...run(sender)].map(esc).join('<br>')}<br><a href="${esc(sender.web)}/privacy" style="color:#6a5470;">What we keep about you</a></div>
</td></tr></table>
</td></tr></table>
</div>
</body>
</html>
`;
}

function press({ text, link }: { text: string; link: string }): string {
  return `<table ${TABLE} style="margin:6px 0 20px;"><tr><td class="press" align="center" bgcolor="${POMEGRANATE}" style="border-radius:26px;mso-padding-alt:14px 28px;"><a href="${esc(link)}" style="display:inline-block;padding:14px 28px;${TEXT}font-size:17px;font-weight:700;line-height:24px;color:#ffffff;text-decoration:none;">${esc(text)}</a></td></tr></table>
`;
}

/** The ticket of the app: on the cloth, with their own table on it. */
function card({ venue, place, directions, phone, day, time, table, party, code }: Ticket): string {
  return `<table ${TABLE} width="100%" bgcolor="${CANDLE}" style="margin:0 0 22px;border-radius:24px;background:${CANDLE};"><tr><td class="card" style="padding:26px 26px 24px;color:${AUBERGINE};">
<table ${TABLE} width="100%"><tr>
<td valign="top" style="${TEXT}font-size:16px;line-height:1.45;color:${AUBERGINE};">
<h2 style="margin:0 0 2px;${DISPLAY}font-size:23px;line-height:1.15;color:${AUBERGINE};">${esc(venue)}</h2>
${esc(place)}<br><a href="${esc(directions)}" style="color:${AUBERGINE};">How to get there</a>${phone ? `<br><a href="tel:${esc(phone.dial)}" style="color:${AUBERGINE};">Call ${esc(phone.text)}</a>` : ''}
<p style="margin:18px 0 0;${DISPLAY}font-size:21px;line-height:1.25;color:${AUBERGINE};">${esc(day)}<br>at ${esc(time)}</p>
<p style="margin:4px 0 0;font-size:16px;line-height:1.45;color:${AUBERGINE};">Table ${esc(table)}, ${people(party)}</p>
</td>
<td valign="top" align="right" style="padding-left:14px;">${seen(table, party)}</td>
</tr></table>
${code ? `<table ${TABLE} width="100%" style="margin-top:22px;border-top:2px dashed #96694a;"><tr><td style="padding-top:18px;">
<p style="margin:0;${DISPLAY}font-size:34px;line-height:1.1;letter-spacing:.06em;color:${AUBERGINE};">${esc(code)}</p>
<p style="margin:4px 0 0;${TEXT}font-size:16px;line-height:1.45;color:${AUBERGINE};">Your code. Show it when you arrive.</p>
</td></tr></table>` : ''}
</td></tr></table>
`;
}

/** Their table from above, with a chair for everybody. The red one is theirs. No picture, so it also shows where pictures are blocked. */
function seen(label: string, party: number): string {
  const seats = Math.min(party, 12);
  const [above, below] = [Math.ceil(Math.max(0, seats - 2) / 2), Math.floor(Math.max(0, seats - 2) / 2)];
  const gap = 'font-size:0;line-height:0;';
  // The cell carries the size for Outlook, the block inside it for everybody else: a cell alone gives way to a long name beside it.
  const block = (w: number, h: number, colour?: string) => `<td width="${w}" height="${h}"${colour ? ` bgcolor="${colour}"` : ''} style="height:${h}px;${colour ? `border-radius:4px;background:${colour};` : ''}${gap}"><div style="width:${w}px;">&nbsp;</div></td>`;
  const row = (n: number) => (n ? `<table ${TABLE} align="center"><tr>${Array.from({ length: n }, () => block(20, 8, AUBERGINE)).join(block(6, 8))}</tr></table>` : '&nbsp;');
  const side = (colour: string) => `<table ${TABLE}><tr>${block(8, 24, colour)}</tr></table>`;
  const size = label.length <= 2 ? 26 : label.length <= 4 ? 19 : 13;
  const long = Math.max(62, above * 26);
  return `<table ${TABLE} aria-hidden="true">
<tr><td></td><td align="center" height="14" valign="top" style="${gap}">${row(above)}</td><td></td></tr>
<tr><td valign="middle" style="padding-right:6px;">${seats > 1 ? side(AUBERGINE) : ''}</td>
<td align="center" valign="middle" height="62" bgcolor="#ffffff" style="height:62px;border:9px solid ${AUBERGINE};border-radius:40px;background:#ffffff;${DISPLAY}font-size:${size}px;line-height:1.05;color:${AUBERGINE};"><div style="width:${long}px;">${esc(label)}</div></td>
<td valign="middle" style="padding-left:6px;">${side(POMEGRANATE)}</td></tr>
<tr><td></td><td align="center" height="14" valign="bottom" style="${gap}">${row(below)}</td><td></td></tr>
</table>`;
}
