import { createServer, type Server } from 'node:http';
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GuestReservation, Session } from '@sento/core';
import { quiet } from '../src/app.ts';
import { evening, makeOwner, makeWorld, request, type Answer, type World } from './world.ts';

type SignedIn = { session: Session; accessToken: string };
type Refused = { error: { code: string; data: Record<string, unknown> } };

let w: World;
let google: Server;
let key: CryptoKey;
beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'test', alg: 'RS256', use: 'sig' };
  google = createServer((_q, r) => r.setHeader('content-type', 'application/json').end(JSON.stringify({ keys: [jwk] })));
  await new Promise<void>((done) => google.listen(0, '127.0.0.1', done));
  const { port } = google.address() as { port: number };
  w = await makeWorld({ env: { GOOGLE_CLIENT_ID: 'sento-client', GOOGLE_JWKS_URL: `http://127.0.0.1:${port}/certs`, AUTH_RATE_LIMIT: '1000' } });
});
afterAll(async () => {
  await w.close();
  google.close();
});

const send = <T>(method: string, url: string, body?: object, headers: Record<string, string> = {}): Promise<Answer<T>> => request<T>(w.app, method, url, body, headers);
const signUp = (email: string, password = 'correct horse') => send<SignedIn & Refused>('POST', '/auth/signup', { name: 'Noor', email, password }, { 'x-forwarded-for': email });
const idToken = (claims: object, over: { aud?: string; iss?: string; exp?: string; sign?: CryptoKey } = {}) => new SignJWT({ email_verified: true, name: 'Noor Google', ...claims })
  .setProtectedHeader({ alg: 'RS256', kid: 'test' }).setIssuer(over.iss ?? 'https://accounts.google.com').setAudience(over.aud ?? 'sento-client')
  .setIssuedAt().setExpirationTime(over.exp ?? '5m').sign(over.sign ?? key);

describe('a password', () => {
  it('signs up, signs in, and is never stored', async () => {
    const made = await signUp('noor@example.com');
    expect(made.status).toBe(200);
    expect(made.body.session.profile).toMatchObject({ name: 'Noor', email: 'noor@example.com', onboarded: false });
    expect(made.headers['set-cookie']).toMatch(/HttpOnly.*SameSite=Strict/);
    const { rows } = await w.s.dbs.directory.query('SELECT password_hash FROM users WHERE email = $1', ['noor@example.com']);
    expect(rows[0].password_hash).toMatch(/^scrypt\$32768\$8\$3\$/);
    const back = await send<SignedIn>('POST', '/auth/signin', { email: 'NOOR@example.com', password: 'correct horse' });
    expect(back.body.session.userId).toBe(made.body.session.userId);
  });

  it('gives the same answer for a wrong password and an unknown address', async () => {
    await signUp('wrong@example.com');
    const a = await send<Refused>('POST', '/auth/signin', { email: 'wrong@example.com', password: 'nope nope' });
    const b = await send<Refused>('POST', '/auth/signin', { email: 'nobody@example.com', password: 'nope nope' });
    expect([a.status, a.body]).toEqual([b.status, b.body]);
    expect(a.body.error.code).toBe('wrong_password');
  });

  it('cannot take an address twice, be too short, or be guessed all night', async () => {
    await signUp('twice@example.com');
    expect((await signUp('Twice@example.com')).body.error.code).toBe('email_taken');
    expect((await signUp('short@example.com', 'short')).body.error.code).toBe('invalid');
    const codes = [];
    for (let i = 0; i < 24; i++) codes.push((await send<Refused>('POST', '/auth/signin', { email: 'twice@example.com', password: `guess ${i}` })).body.error.code);
    // Twenty tries at one account, from however many addresses, and then a pause.
    expect(codes.slice(0, 20)).toEqual(Array(20).fill('wrong_password'));
    expect(codes.slice(20)).toEqual(Array(4).fill('rate_limited'));
  });
});

describe('staying signed in', () => {
  const refresh = (cookie: string, origin = 'http://localhost:5173') => send<SignedIn & Refused>('POST', '/auth/refresh', undefined, { cookie, origin });

  it('says nothing to somebody who never signed in', async () => {
    expect((await send('POST', '/auth/refresh', undefined, { origin: 'http://localhost:5173' })).status).toBe(204);
  });

  it('swaps the refresh token every time', async () => {
    const guest = await w.join();
    const next = await refresh(guest.cookie);
    expect(next.status).toBe(200);
    expect(next.cookie).not.toBe(guest.cookie);
    expect((await refresh(next.cookie!)).status).toBe(200);
  });

  it('lets two tabs refresh at the same moment, but signs everyone out when an old token turns up later', async () => {
    const guest = await w.join();
    const [a, b] = await Promise.all([refresh(guest.cookie), refresh(guest.cookie)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    await w.s.dbs.directory.query(`UPDATE refresh_tokens SET used_at = now() - interval '1 hour' WHERE user_id = $1 AND used_at IS NOT NULL`, [guest.id]);
    expect((await refresh(guest.cookie)).body.error.code).toBe('unauthorized');
    expect((await refresh(a.cookie!)).body.error.code).toBe('unauthorized');
    expect((await refresh(b.cookie!)).body.error.code).toBe('unauthorized');
  });

  it('refuses the cookie when another site sends it, and forgets it after signing out', async () => {
    const guest = await w.join();
    expect((await refresh(guest.cookie, 'https://evil.example')).status).toBe(403);
    expect((await send('POST', '/auth/signout', undefined, { cookie: guest.cookie })).status).toBe(204);
    expect((await refresh(guest.cookie)).status).toBe(401);
  });

  it('does not accept a token somebody made themselves', async () => {
    const guest = await w.join();
    const forged = await new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(guest.id).setIssuer('sento').setExpirationTime('1h')
      .sign(new TextEncoder().encode('another-secret-another-secret-another'));
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: guest.id, iss: 'sento', exp: 9999999999 })).toString('base64url')}.`;
    for (const token of [forged, none, 'rubbish']) expect((await send('GET', '/me', undefined, { authorization: `Bearer ${token}` })).status).toBe(401);
  });
});

describe('Google', () => {
  const signIn = async (claims: object, over = {}) => send<SignedIn & Refused>('POST', '/auth/google', { idToken: await idToken(claims, over) });

  it('makes an account the first time and finds it the second', async () => {
    const first = await signIn({ sub: 'g-1', email: 'gina@example.com' });
    expect(first.body.session.profile).toMatchObject({ name: 'Noor Google', email: 'gina@example.com', emailConfirmed: true });
    expect((await signIn({ sub: 'g-1', email: 'gina.new@example.com' })).body.session.userId).toBe(first.body.session.userId);
  });

  it('refuses tokens for other apps, from other issuers, out of date, badly signed or with an unproven address', async () => {
    const other = (await generateKeyPair('RS256')).privateKey;
    const who = { sub: 'g-2', email: 'x@example.com' };
    for (const over of [{ aud: 'another-app' }, { iss: 'https://evil.example' }, { exp: '-1m' }, { sign: other }]) expect((await signIn(who, over)).status).toBe(401);
    expect((await signIn({ ...who, email_verified: false })).status).toBe(401);
  });

  it('leaves the password alone of somebody who had confirmed their address', async () => {
    const [email, password] = ['both@example.com', 'a password of my own'];
    const own = await signUp(email, password);
    expect(own.body.session.profile.emailConfirmed).toBe(false);
    await w.s.dbs.directory.query('UPDATE users SET email_confirmed_at = now() WHERE email = $1', [email]);
    expect((await signIn({ sub: 'g-4', email })).body.session.userId).toBe(own.body.session.userId);
    expect((await send('POST', '/auth/refresh', undefined, { cookie: own.cookie! })).status).toBe(200);
    expect((await send('POST', '/auth/signin', { email, password })).status).toBe(200);
    expect((await signIn({ sub: 'g-4', email })).status).toBe(200);
  });

  it('takes an address back from somebody who registered it first', async () => {
    const squatter = await signUp('victim@example.com', 'squatter password');
    const real = await signIn({ sub: 'g-3', email: 'victim@example.com' });
    expect([real.status, real.body.session.profile.emailConfirmed]).toEqual([200, true]);
    expect((await send('POST', '/auth/refresh', undefined, { cookie: squatter.cookie! })).status).toBe(401);
    expect((await w.s.users.signIn({ email: 'victim@example.com', password: 'squatter password' }).catch((e) => e.code))).toBe('wrong_password');
  });
});

describe('the log', () => {
  it('does not have links in it that open something', () => {
    expect(quiet('/v1/join/eu_abcdefghij0123456789?x=1')).toBe('/v1/join/…?x=1');
    expect(quiet('/join/eu_abcdefghij0123456789')).toBe('/join/…');
    expect(quiet('/reset/abcdefghij0123456789')).toBe('/reset/…');
    for (const url of ['/v1/venues/eu_rookrund', '/join', '/']) expect(quiet(url)).toBe(url);
  });
});

describe('a forgotten password', () => {
  const soon = async (done: () => boolean) => {
    for (let i = 0; !done() && i < 100; i++) await new Promise((r) => setTimeout(r, 20));
  };
  const linkIn = (to: string) => /\/reset#(\S+)/.exec(w.mails.findLast((m) => m.to === to)?.text ?? '')?.[1] ?? '';

  it('is replaced through a link in the mail, which works once and signs every device out', async () => {
    const email = 'vergeten@example.com';
    const old = await request<{ session: Session }>(w.app, 'POST', '/auth/signup', { name: 'Ver', email, password: 'the first password' });
    expect((await request(w.app, 'POST', '/auth/forgot', { email })).status).toBe(204);
    await soon(() => linkIn(email) !== '');
    const token = linkIn(email);
    const done = await request<{ session: Session }>(w.app, 'POST', '/auth/reset', { token, password: 'the second password' });
    // Whoever has the link reads the mail of that address, so that is settled as well.
    expect([done.status, done.body.session.profile]).toEqual([200, expect.objectContaining({ email, emailConfirmed: true })]);
    expect((await request(w.app, 'POST', '/auth/refresh', undefined, { cookie: old.cookie! })).status).toBe(401);
    expect((await request(w.app, 'POST', '/auth/signin', { email, password: 'the first password' })).status).toBe(401);
    expect((await request(w.app, 'POST', '/auth/signin', { email, password: 'the second password' })).status).toBe(200);
    expect((await request<{ error: { code: string } }>(w.app, 'POST', '/auth/reset', { token, password: 'the third password' })).body.error.code).toBe('link_expired');
  });

  it('gives nothing away about who has an account, and does not flood anybody', async () => {
    const before = w.mails.length;
    expect((await request(w.app, 'POST', '/auth/forgot', { email: 'niemand@example.com' })).status).toBe(204);
    const email = 'vaak@example.com';
    await request(w.app, 'POST', '/auth/signup', { name: 'Vaak', email, password: 'a fine password' });
    for (let i = 0; i < 6; i++) expect((await request(w.app, 'POST', '/auth/forgot', { email })).status).toBe(204);
    await soon(() => w.mails.length >= before + 3);
    await new Promise((r) => setTimeout(r, 100));
    expect(w.mails.slice(before).map((m) => m.to)).toEqual([email, email, email]);
  });

  it('cannot be replaced with a link that has run out', async () => {
    const email = 'laat@example.com';
    await request(w.app, 'POST', '/auth/signup', { name: 'Laat', email, password: 'a fine password' });
    await request(w.app, 'POST', '/auth/forgot', { email });
    await soon(() => linkIn(email) !== '');
    await w.s.dbs.directory.query(`UPDATE password_resets SET expires_at = now() - interval '1 second'`);
    expect((await request(w.app, 'POST', '/auth/reset', { token: linkIn(email), password: 'another password' })).status).toBe(410);
  });
});

describe('the operator', () => {
  it('comes from the settings, also when somebody else took the address first', async () => {
    const email = 'baas@example.com';
    const squatter = await request<{ session: Session; accessToken: string }>(w.app, 'POST', '/auth/signup', { name: 'Not the boss', email, password: 'chosen by a stranger' });
    const made = await w.s.users.makeOperator(email, 'the password from the settings');
    expect([made.id, made.operator]).toEqual([squatter.body.session.userId, true]);
    expect((await request(w.app, 'POST', '/auth/refresh', undefined, { cookie: squatter.cookie! })).status).toBe(401);
    expect((await request(w.app, 'POST', '/auth/signin', { email, password: 'chosen by a stranger' })).status).toBe(401);
    expect((await request<{ session: Session }>(w.app, 'POST', '/auth/signin', { email, password: 'the password from the settings' })).body.session.operator).toBe(true);
    // Another address in the settings: the first one is an ordinary account again.
    await w.s.users.makeOperator('nieuwe.baas@example.com', 'the password from the settings');
    expect((await w.s.users.byId(made.id)).operator).toBe(false);
  });

  it('can come in with Google as well, under their own name, and still with the password', async () => {
    const [email, password] = ['g.baas@example.com', 'the password from the settings'];
    const made = await w.s.users.makeOperator(email, password);
    expect(made.profile.name).toBe('Sento team');
    const google = async () => (await send<SignedIn>('POST', '/auth/google', { idToken: await idToken({ sub: 'g-boss', email, name: 'Gerda Baas' }) })).body.session;
    expect(await google()).toMatchObject({ userId: made.id, operator: true, profile: { name: 'Gerda Baas', emailConfirmed: true } });
    // The site starts again with the same settings, and nothing changes.
    await w.s.users.makeOperator(email, password);
    expect(await google()).toMatchObject({ userId: made.id, operator: true, profile: { name: 'Gerda Baas' } });
    expect((await send<SignedIn>('POST', '/auth/signin', { email, password })).body.session).toMatchObject({ userId: made.id, operator: true });
  });
});

describe('the profile', () => {
  it('keeps what the guest likes, and tunes the list to it', async () => {
    const guest = await w.join();
    const saved = await guest.call<Session>('PATCH', '/me', { tastes: ['sushi'], diets: ['vegan'] });
    expect(saved.body.profile).toMatchObject({ tastes: ['sushi'], diets: ['vegan'], homeLabel: 'Centrum, Amsterdam' });
    expect((await guest.call<Session>('GET', '/me')).body.profile.tastes).toEqual(['sushi']);
    expect((await guest.call('PATCH', '/me', { tastes: ['gravel'] })).status).toBe(400);
    expect((await guest.call('PATCH', '/me', { marketId: 'atlantis' })).body.error.code).toBe('not_found');
  });

  it('asks for the birth date once: nobody grows up by editing a form', async () => {
    const guest = await w.join('Tim', null);
    expect((await guest.call('PATCH', '/me', { birthDate: '2015-01-01' })).body.error).toMatchObject({ code: 'age_restricted', data: { age: 16 } });
    expect((await guest.call<Session>('PATCH', '/me', { birthDate: '2010-02-02' })).body.profile.birthDate).toBe('2010-02-02');
    expect((await guest.call('PATCH', '/me', { birthDate: '1990-02-02' })).body.error.code).toBe('forbidden');
    expect((await guest.call('PATCH', '/me', { birthDate: '2010-02-02', tastes: ['pizza'] })).status).toBe(200);
  });
});

describe('leaving', () => {
  it('hands over everything on request, then deletes the person and keeps only nameless books', async () => {
    const guest = await w.join('Leila Leaves');
    const r = await w.book(guest, { startsAt: evening('19:00', '2027-01-20') });
    const copy = await guest.call<{ reservations: GuestReservation[]; account: { email: string } }>('GET', '/me/export');
    expect(copy.body.reservations.map((x) => x.id)).toEqual([r.id]);

    expect((await guest.call('DELETE', '/me')).status).toBe(204);
    expect((await guest.call('GET', '/me')).status).toBe(401);
    expect(await w.read(r.id)).toMatchObject({ guest_id: null, guest_name: '', note: '', status: 'cancelled', deposit_status: 'refunded' });
    await w.tick();
    expect(w.payments.refunds).toHaveLength(1);
    for (const pool of [w.s.dbs.directory, ...w.s.dbs.regions.values()]) {
      const { rows: tables } = await pool.query<{ t: string }>(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public'`);
      for (const { t } of tables) {
        const { rows } = await pool.query(`SELECT count(*) AS n FROM ${t} x WHERE x::text LIKE '%Leila%' OR x::text LIKE '%leila%'`);
        expect([t, rows[0].n]).toEqual([t, 0]);
      }
    }
  });

  it('is refused while somebody still owns a venue', async () => {
    const owner = await makeOwner(w);
    expect((await owner.call('DELETE', '/me')).body.error).toMatchObject({ code: 'not_allowed_now', data: { venues: ['Rook & Rund'] } });
  });
});
