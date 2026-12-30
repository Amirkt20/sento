import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { createServer as createSocketServer, type AddressInfo } from 'node:net';
import type { GuestReservation, Market } from '@sento/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readConfig } from '../src/config.ts';
import { mailFor, makeMailer, newVenueMail, reachesGuests, refundFailedMail, resetMail, Undeliverable, verdictMail, type Mail } from '../src/mail.ts';
import { Worker } from '../src/worker.ts';
import { makeWorld, type World } from './world.ts';

const port = (server: { address(): unknown }) => (server.address() as AddressInfo).port;
const mail: Mail = { to: 'noor@example.com', subject: 'Your table', text: 'See you there', html: '<p>See you there</p>', calendar: 'BEGIN:VCALENDAR', key: 'eu_n1' };
const outcome = (work: Promise<void>) => work.then(() => 'sent', (e: Error) => `${e instanceof Undeliverable ? 'never' : 'again'}: ${e.message}`);

describe('mail over HTTPS', () => {
  let resend: Server;
  let asked: { headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];
  let answer: [number, string] = [200, '{"id":"1"}'];
  beforeAll(async () => {
    resend = createServer((request, response) => {
      let text = '';
      request.on('data', (piece: Buffer) => (text += piece.toString())).on('end', () => {
        asked.push({ headers: request.headers, body: JSON.parse(text) as Record<string, unknown> });
        response.writeHead(answer[0], { 'content-type': 'application/json' }).end(answer[1]);
      });
    });
    await new Promise<void>((done) => resend.listen(0, '127.0.0.1', done));
  });
  beforeEach(() => {
    asked = [];
    answer = [200, '{"id":"1"}'];
  });
  afterAll(() => resend.close());
  const mailer = () => makeMailer({ RESEND_API_KEY: 're_test', RESEND_URL: `http://127.0.0.1:${port(resend)}/emails`, SMTP_URL: 'smtp://not-used', MAIL_FROM: 'Sento <hello@sento.example>', CONTACT_EMAIL: 'team@sento.example' }, () => {});

  it('sends the words, the same as a page, and the evening as a file for the calendar', async () => {
    await mailer().send(mail);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.headers).toMatchObject({ authorization: 'Bearer re_test', 'content-type': 'application/json', 'idempotency-key': 'eu_n1' });
    const { attachments, ...rest } = asked[0]!.body;
    expect(rest).toEqual({ from: 'Sento <hello@sento.example>', reply_to: 'team@sento.example', to: 'noor@example.com', subject: 'Your table', text: 'See you there', html: '<p>See you there</p>' });
    const [file] = attachments as { filename: string; content: string; content_type: string }[];
    expect(file).toMatchObject({ filename: 'sento.ics', content_type: 'text/calendar; charset=utf-8; method=PUBLISH' });
    expect(Buffer.from(file!.content, 'base64').toString()).toBe('BEGIN:VCALENDAR');
  });

  it('leaves out what a mail does not have', async () => {
    await mailer().send({ to: 'a@example.com', subject: 's', text: 't' });
    expect(asked[0]!.headers).not.toHaveProperty('idempotency-key');
    expect(asked[0]!.body).not.toHaveProperty('attachments');
    expect(asked[0]!.body).not.toHaveProperty('html');
  });

  it('knows a mail that can never arrive from a bad moment', async () => {
    const say = (status: number, name: string, message: string) => {
      answer = [status, JSON.stringify({ statusCode: status, name, message })];
      return outcome(mailer().send(mail));
    };
    expect(await say(422, 'validation_error', 'Invalid `to` field')).toBe('never: Resend answered 422 validation_error: Invalid `to` field');
    expect(await say(400, 'validation_error', 'Something in it is wrong')).toMatch(/^never/);
    // The key, not the mail.
    expect(await say(400, 'validation_error', 'API key is invalid')).toMatch(/^again/);
    expect(await say(403, 'validation_error', 'You can only send testing emails to your own email address')).toMatch(/^again/);
    expect(await say(429, 'daily_quota_exceeded', 'You have reached your daily email quota')).toMatch(/^again/);
    // An earlier try did arrive, and only its answer got lost.
    expect(await say(409, 'invalid_idempotent_request', 'Same key, other text')).toBe('sent');
    expect(await say(409, 'concurrent_idempotent_requests', 'One at a time')).toMatch(/^again/);
    answer = [502, '<html>Bad gateway</html>'];
    expect(await outcome(mailer().send(mail))).toMatch(/^again: Resend answered 502/);
  });
});

describe('mail over SMTP', () => {
  /** Just enough of a mail server to refuse somebody. */
  const post = (refuse: 'MAIL' | 'RCPT', reply: string) => createSocketServer((socket) => {
    socket.write('220 here\r\n');
    socket.on('data', (data) => {
      for (const command of data.toString().split('\r\n').filter(Boolean)) socket.write(command.startsWith(refuse) ? `${reply}\r\n` : '250 fine\r\n');
    }).on('error', () => {});
  });
  const attempt = async (refuse: 'MAIL' | 'RCPT', reply: string) => {
    const server = post(refuse, reply);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      return await outcome(makeMailer({ RESEND_URL: '', SMTP_URL: `smtp://127.0.0.1:${port(server)}`, MAIL_FROM: 'hello@sento.example' }, () => {}).send(mail));
    } finally {
      server.close();
    }
  };

  it('gives up on an address that does not exist, not on a full mailbox or on our own mistake', async () => {
    expect(await attempt('RCPT', '550 No such user')).toMatch(/^never: .*No such user/);
    expect(await attempt('RCPT', '452 Mailbox full')).toMatch(/^again/);
    expect(await attempt('MAIL', '550 You may not send from here')).toMatch(/^again/);
  });
});

describe('what a mail says', () => {
  const sender = { web: 'https://sento.example' };
  const market = { timeZone: 'Europe/Amsterdam' } as Market;
  const now = Date.parse('2027-01-02T10:00:00Z');
  const booking = (over: object = {}, venue: object = {}, rules: object = {}) => ({
    id: 'eu_r1', code: 'K7M2', tableLabel: '7', party: 4, startsAt: '2027-01-08T18:00:00Z', endsAt: '2027-01-08T20:00:00Z', depositAmount: 3000, currency: 'EUR', status: 'confirmed', holdExpiresAt: null, guestName: 'Noor',
    venue: { name: 'Rook & Rund', area: 'Wyck', town: 'Maastricht', kind: 'restaurant', location: { lat: 50.849, lng: 5.702 }, deposit: { mode: 'per_table', amount: 3000, freeCancelHours: 24, refundIfRebooked: false, graceMinutes: 15, ...rules }, ...venue }, ...over,
  }) as unknown as GuestReservation;
  /** What somebody reads who sees the page: no tags, and the signs that stand for a letter turned back into it. */
  const read = (html: string) => html.replace(/<(style|title)>.*?<\/\1>|<[^>]+>/gs, ' ').replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))).replaceAll('&nbsp;', ' ').replace(/[\s\u2007\u034f]+/g, ' ');
  const all = [
    ...(['confirmed', 'reminder', 'table_opened', 'deposit_returned', 'called_off', 'deposit_kept'] as const).map((kind) => mailFor(kind, booking(), market, sender, now)!),
    resetMail('https://sento.example/reset/abc', 30, sender), refundFailedMail(booking(), 3000, { email: 'noor@example.com' }, sender), newVenueMail({ name: 'Bar Bellini', area: 'Centrum', town: 'Amsterdam', contact: null, registration: '12345678' }, sender),
    verdictMail('Bar Bellini', 'approve', '', sender), verdictMail('Bar Bellini', 'decline', 'The number belongs to a garage.', sender),
  ];

  it('is the same in words and as a page', () => {
    for (const m of all) {
      const page = read(m.html!);
      // Addresses are behind the links of the page, and the page draws the table.
      for (const line of m.text.split('\n').filter((x) => x && x !== '--')) {
        if (/^Your code is/.test(line)) expect(page).toContain('K7M2 Your code. Show it when you arrive.');
        else if (/^Rook & Rund, Wyck/.test(line)) expect(page).toContain('Rook & Rund Wyck, Maastricht');
        else expect([m.subject, page.includes(line.replace(/: https:.*/, ''))]).toEqual([m.subject, true]);
      }
      for (const [link] of m.text.matchAll(/https:\S+/g)) expect(m.html).toContain(`href="${link.replaceAll('&', '&#38;')}"`);
    }
  });

  it('can be read aloud, and tells more in the list of mails than its subject', () => {
    for (const m of all) {
      expect(m.html).toMatch(/^<!doctype html>\n<html lang="en" dir="ltr">/);
      expect(m.html!.match(/<h1/g)).toHaveLength(1);
      expect(m.html!.match(/<table(?![^>]*role="presentation")/g)).toBeNull();
      const peek = read(/mso-hide:all;">(.*?)<\/div>/s.exec(m.html!)![1]!).trim();
      expect(peek.length).toBeGreaterThan(15);
      expect(peek.length).toBeLessThan(90);
      expect(m.subject).not.toContain(peek);
      expect(m.html!.length).toBeLessThan(20_000); // Gmail cuts off what is longer than 102 kB
    }
  });

  it('never lets a name become part of the page', () => {
    const name = '<img src=x onerror="alert(1)">\'s & "Co"';
    for (const m of [mailFor('confirmed', booking({ tableLabel: '<b>1</b>' }, { name }), market, sender, now)!, refundFailedMail(booking({ guestName: name }), 3000, null, sender), verdictMail(name, 'decline', name, sender)]) {
      expect(m.html).not.toMatch(/<img src=x|<b>/);
      expect(read(m.html!)).toContain(name.replace(/\s+/g, ' '));
    }
  });

  it('says until when the deposit comes back, in the time of the place', () => {
    const body = (rules: object = {}, over: object = {}, at = now, venue: object = {}) => mailFor('confirmed', booking(over, venue, rules), market, sender, at)!.text;
    expect(body()).toContain('You paid €30 to keep the table. It comes off your bill.\n\nCancel before Thursday 7 January at 19:00 and you get all of it back. After that, or if you do not come, the venue keeps it.');
    const late = Date.parse('2027-01-08T12:00:00Z');
    expect(body({}, {}, late)).toContain('It is too late to cancel for free. If you do not come, the venue keeps it.');
    expect(body({ refundIfRebooked: true }, {}, late)).toContain('if another guest takes your table you still get it back');
    expect(body({}, { depositAmount: 0 })).not.toMatch(/paid|deposit/);
    expect(body()).not.toContain('ID');
    expect(body({}, {}, now, { kind: 'bar' })).toContain('bring your ID');
  });

  it('gives the code only for a table that is theirs, and the last moment for one that is not yet', () => {
    expect(all.filter((m) => /K7M2/.test(m.text + m.html!)).map((m) => m.subject)).toEqual(['Your table at Rook & Rund, Friday 8 January at 19:00', 'Today at 19:00: Rook & Rund']);
    expect(mailFor('table_opened', booking({ holdExpiresAt: '2027-01-08T10:52:00Z' }), market, sender, now)!.text).toContain('We are holding it for you until 11:52.');
    expect(mailFor('offer', booking(), market, sender, now)).toBeNull();
  });

  it('tells apart why a deposit stays with the venue', () => {
    const why = (status: string) => mailFor('deposit_kept', booking({ status }), market, sender, now)!.text;
    expect(why('no_show')).toContain('Nobody checked in for this booking, so the deposit of €30 stays with the venue.');
    expect(why('passed_on')).toContain('nobody else took the table, so the deposit of €30 stays with the venue.');
  });

  it('names the company once there is one', () => {
    const { text, html } = resetMail('https://sento.example/reset/abc', 30, { ...sender, company: 'Sento B.V., KVK 12345678' });
    for (const x of [text, read(html!)]) expect(x).toContain('Sento is run by Sento B.V., KVK 12345678.');
    expect(all.some((m) => m.text.includes('is run by'))).toBe(false);
  });
});

describe('which mail service', () => {
  const settings = (env: Record<string, string>) => readConfig({ DATABASE_URL: 'postgres://nobody@localhost/none', ...env });
  it('uses the address that Resend lends out until there is one of our own', () => {
    expect(settings({}).MAIL_FROM).toBe('Sento <hello@localhost>');
    expect(settings({ RESEND_API_KEY: 're_1', MAIL_FROM: '' }).MAIL_FROM).toBe('Sento <onboarding@resend.dev>');
    expect(settings({ RESEND_API_KEY: 're_1', MAIL_FROM: 'Sento <hello@sento.example>' }).MAIL_FROM).toBe('Sento <hello@sento.example>');
  });
  it('promises guests a mail only where one will come', () => {
    expect(reachesGuests(settings({}))).toBe(false);
    expect(reachesGuests(settings({ SMTP_URL: 'smtp://localhost' }))).toBe(true);
    expect(reachesGuests(settings({ RESEND_API_KEY: 're_1' }))).toBe(false);
    expect(reachesGuests(settings({ RESEND_API_KEY: 're_1', MAIL_FROM: 'Sento <hello@sento.example>' }))).toBe(true);
  });
});

describe('a mail that does not go out', () => {
  let w: World;
  let sent: Mail[] = [];
  let fail: (m: Mail) => Error | null = () => null;
  let worker: Worker;
  beforeAll(async () => {
    w = await makeWorld({ venues: ['eu_rookrund'] });
    worker = new Worker(w.s, {
      send: async (m) => {
        const error = fail(m);
        if (error) throw error;
        sent.push(m);
      },
    }, { info: () => {}, error: () => {} });
  });
  afterAll(() => w.close());
  const eu = () => w.s.dbs.region('eu');
  const jobOf = async (r: GuestReservation) => (await eu().query<{ attempts: number; last_error: string | null; done: boolean }>(
    `SELECT attempts, last_error, done_at IS NOT NULL AS done FROM jobs WHERE kind = 'notify' AND payload->'notice'->>'reservationId' = $1`, [r.id])).rows[0]!;
  const run = async (minutes = 0) => {
    w.clock.now += minutes * 60_000;
    while (await worker.runJobs(eu())) { /* until nothing is waiting */ }
  };

  it('tries again with the same key, so that nobody gets it twice', async () => {
    fail = () => new Error('The network is down');
    const r = await w.book(await w.join());
    await run();
    expect(await jobOf(r)).toMatchObject({ done: false, last_error: 'The network is down' });
    fail = () => null;
    await run(60);
    expect(sent.map((m) => m.subject)).toEqual([`Your table at ${r.venue.name}, Friday 8 January at 19:00`]);
    expect(sent[0]!.key).toMatch(/^eu_n/);
    expect(await jobOf(r)).toMatchObject({ done: true, last_error: null });
  });

  it('gives up at once on an address that does not exist', async () => {
    fail = () => new Undeliverable('No such user');
    const r = await w.book(await w.join(), { startsAt: '2027-01-15T18:00:00.000Z' });
    await run();
    expect(await jobOf(r)).toEqual({ attempts: 1, last_error: 'No such user', done: true });
  });

  it('gives up after a day of trying', async () => {
    fail = () => new Error('The network is down');
    const r = await w.book(await w.join(), { startsAt: '2027-01-22T18:00:00.000Z' });
    let hours = 0;
    for (; hours < 72 && !(await jobOf(r)).done; hours += 1 / 12) await run(5);
    expect(hours).toBeGreaterThan(22);
    expect(hours).toBeLessThan(28);
    expect(await jobOf(r)).toEqual({ attempts: 35, last_error: 'The network is down', done: true });
  });
});
