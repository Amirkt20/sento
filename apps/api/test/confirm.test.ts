import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { GuestReservation, Session, SiteSettings, Venue } from '@sento/core';
import { evening, makeOwner, makeWorld, tableFor, type Person, type World } from './world.ts';

// A site whose mail reaches everybody. Until then nobody is asked for a code that never arrives.
let w: World;
const FREE = 'eu_stilleuur';
beforeAll(async () => {
  w = await makeWorld({ env: { SMTP_URL: 'smtp://mail.example.com', MAIL_FROM: 'Sento <hello@sento.example>', AUTH_RATE_LIMIT: '1000' } });
  const owner = await makeOwner(w, FREE);
  const { about, averagePerGuest, minAge, features, diets, deposit, services } = (await owner.call<Venue>('GET', `/partner/venues/${FREE}`)).body;
  await owner.call('PUT', `/partner/venues/${FREE}/settings`, { about, averagePerGuest, minAge, features, diets, services, deposit: { ...deposit, mode: 'none' } });
});
afterAll(() => w.close());
beforeEach(() => {
  w.mails.length = 0;
  w.clock.to(evening('14:00'));
});

let days = 0;
const hold = async (who: Person) => (await w.hold(who, { venueId: FREE, tableId: tableFor(w.venue(FREE), 2), startsAt: evening('19:00', `2027-01-${['12', '13', '14', '15', '16', '19', '20', '21', '22', '23'][days++ % 10]}`) })).body;
const pay = (who: Person, r: { id: string }) => who.call<{ reservation: GuestReservation; error: { code: string } }>('POST', `/reservations/${r.id}/pay`, {});
const ask = (who: Person, input: object = {}) => who.call<{ sent: boolean; error: { code: string } }>('POST', '/me/email/code', input);
const type = (who: Person, code: string) => who.call<Session & { error: { code: string } }>('POST', '/me/email', { code });
const lastCode = () => /^(\d{6}) is your code/.exec(w.mails.at(-1)!.subject)![1]!;
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

describe('an address that somebody typed', () => {
  it('has to be confirmed before a table that costs nothing, and only there', async () => {
    const guest = await w.join('Noor');
    expect((await w.app.inject({ url: '/v1/settings' })).json<SiteSettings>().mail).toBe(true);
    expect((await guest.call<Session>('GET', '/me')).body.profile.emailConfirmed).toBe(false);
    const r = await hold(guest);
    expect([(await pay(guest, r)).status, (await pay(guest, r)).body.error.code]).toEqual([403, 'confirm_email']);
    expect((await ask(guest)).body).toEqual({ sent: true });
    expect(w.mails).toEqual([expect.objectContaining({ to: (await guest.call<Session>('GET', '/me')).body.profile.email })]);
    expect(w.mails[0]!.text).toContain('15 minutes');
    const code = lastCode();
    expect((await type(guest, wrong(code))).body.error.code).toBe('wrong_digits');
    expect((await type(guest, 'abcdef')).body.error.code).toBe('invalid');
    expect((await type(guest, code)).body.profile.emailConfirmed).toBe(true);
    // The table was still theirs.
    expect((await pay(guest, r)).body.reservation).toMatchObject({ id: r.id, status: 'confirmed' });
    expect((await ask(guest)).body.error.code).toBe('not_allowed_now');

    // A deposit says enough.
    expect(await w.book(await w.join())).toMatchObject({ status: 'confirmed', depositStatus: 'paid' });
  });

  it('gets one code, however often they look, and a new one when they ask', async () => {
    const guest = await w.join();
    await ask(guest);
    const first = lastCode();
    expect((await ask(guest)).body).toEqual({ sent: true });
    expect(w.mails).toHaveLength(1);
    await ask(guest, { again: true });
    expect(w.mails).toHaveLength(2);
    if (first !== lastCode()) expect((await type(guest, first)).body.error.code).toBe('wrong_digits');
    for (let i = 0; i < 3; i++) expect((await ask(guest, { again: true })).status).toBe(200);
    expect((await ask(guest, { again: true })).body.error.code).toBe('rate_limited');
    expect(w.mails).toHaveLength(5);
    expect((await type(guest, lastCode())).status).toBe(200);
  });

  it('cannot be guessed', async () => {
    const guest = await w.join();
    await ask(guest);
    const code = lastCode();
    for (let i = 0; i < 6; i++) expect((await type(guest, wrong(code))).body.error.code).toBe('wrong_digits');
    expect((await type(guest, code)).body.error.code).toBe('wrong_digits');
    await w.s.dbs.directory.query(`UPDATE email_codes SET tries = 0, created_at = now() - interval '16 minutes' WHERE user_id = $1`, [guest.id]);
    expect((await type(guest, code)).body.error.code).toBe('wrong_digits');
  });

  it('can be put right when it has a mistake in it, until it is confirmed', async () => {
    const [guest, other] = [await w.join(), await w.join()];
    const theirs = (await other.call<Session>('GET', '/me')).body.profile.email;
    expect((await ask(guest, { email: theirs.toUpperCase() })).body.error.code).toBe('email_taken');
    const right = `right.${guest.id.toLowerCase()}@example.com`;
    await ask(guest);
    await ask(guest, { email: right });
    expect(w.mails.map((m) => m.to).at(-1)).toBe(right);
    // Until then nothing has changed.
    expect((await guest.call<Session>('GET', '/me')).body.profile.email).not.toBe(right);
    expect((await type(guest, lastCode())).body.profile).toMatchObject({ email: right, emailConfirmed: true });
    expect((await guest.call<Session>('GET', '/me')).body.profile).toMatchObject({ email: right, emailConfirmed: true });
    expect((await ask(guest, { email: 'another@example.com' })).body.error.code).toBe('not_allowed_now');
    // And nobody says so about themselves.
    await other.call('PATCH', '/me', { emailConfirmed: true });
    expect((await other.call<Session>('GET', '/me')).body.profile.emailConfirmed).toBe(false);
  });

  it('is not the guest’s problem when our own mail does not work', async () => {
    const guest = await w.join();
    const r = await hold(guest);
    const { push } = w.mails;
    w.mails.push = () => {
      throw new Error('the post office is shut');
    };
    expect((await ask(guest)).body).toEqual({ sent: false });
    w.mails.push = push;
    expect((await pay(guest, r)).body.reservation.status).toBe('confirmed');
    // It works again: next time they are asked.
    expect((await ask(guest)).body).toEqual({ sent: true });
    expect((await pay(guest, await hold(guest))).body.error.code).toBe('confirm_email');
  });
});
