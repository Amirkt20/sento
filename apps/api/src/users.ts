import { createHash, randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import { ACCOUNT_MIN_AGE, ageOn, BRAND, KEEP_DAYS, SentoError, type Market, type GuestProfile, type Session } from '@sento/core';
import type { Config } from './config.ts';
import { newId, type Databases, type Db } from './db.ts';
import { transaction } from './tx.ts';

export interface User {
  id: string;
  name: string;
  email: string;
  birthDate: string | null;
  profile: GuestProfile;
  operator: boolean;
}

interface UserRow {
  id: string;
  email: string;
  birth_date: string | null;
  operator: boolean;
  profile: Omit<GuestProfile, 'email' | 'birthDate'>;
}
const COLUMNS = 'id, email, birth_date, operator, profile';

export interface SignedIn {
  session: Session;
  /** Short-lived, sent with every request. */
  accessToken: string;
  /** Goes into a cookie that scripts cannot read. */
  refreshToken: string;
}

export const ACCESS_MINUTES = 15;
export const REFRESH_DAYS = KEEP_DAYS.signedIn;
export const RESET_MINUTES = 30;
const ISSUER = BRAND.slug;

// ── Passwords ────────────────────────────────────────────────────────────────

// One of the settings OWASP lists for scrypt: 32 MB of memory and three passes.
const COST = { N: 2 ** 15, r: 8, p: 3 } as const;

function derive(password: string, salt: Buffer, cost: { N: number; r: number; p: number }): Promise<Buffer> {
  const options: ScryptOptions = { ...cost, maxmem: 256 * cost.N * cost.r };
  return new Promise((done, fail) => scrypt(password.normalize('NFKC'), salt, 32, options, (e, key) => (e ? fail(e) : done(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [, N, r, p, salt, key] = stored.split('$');
  const expected = Buffer.from(key!, 'base64');
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64'), { N: Number(N), r: Number(r), p: Number(p) }), expected);
}

/** Checked when an address is unknown, so the answer takes as long as for a real one. */
const NOBODY = hashPassword(randomBytes(16).toString('hex'));

const sha256 = (text: string) => createHash('sha256').update(text).digest();

const toUser = (r: UserRow): User => ({
  id: r.id, name: r.profile.name, email: r.email, birthDate: r.birth_date, operator: r.operator, profile: { ...r.profile, email: r.email, birthDate: r.birth_date },
});

export class Users {
  private readonly secret: Uint8Array;
  private readonly googleKeys: JWTVerifyGetKey;
  private readonly joined = new Set<string>();

  constructor(
    private readonly dbs: Databases,
    private readonly config: Pick<Config, 'JWT_SECRET' | 'GOOGLE_CLIENT_ID' | 'GOOGLE_JWKS_URL'>,
    private readonly markets: () => Promise<Market[]>,
  ) {
    this.secret = new TextEncoder().encode(config.JWT_SECRET);
    this.googleKeys = createRemoteJWKSet(new URL(config.GOOGLE_JWKS_URL));
  }

  // ── Signing in ─────────────────────────────────────────────────────────────

  private async newProfile(name: string): Promise<UserRow['profile']> {
    const market = (await this.markets())[0]!;
    return {
      name, tastes: [], drinks: [], moods: [], diets: [], drinksAlcohol: null,
      marketId: market.id, home: market.center, homeLabel: '', onboarded: false,
    };
  }

  async signUp(input: { name: string; email: string; password: string }): Promise<SignedIn> {
    const [hash, profile] = [await hashPassword(input.password), await this.newProfile(input.name)];
    const { rows } = await this.dbs.directory.query<UserRow>(
      `INSERT INTO users (id, email, password_hash, profile) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING ${COLUMNS}`,
      [newId('u_'), input.email, hash, profile]);
    if (!rows[0]) throw new SentoError('email_taken');
    return this.start(toUser(rows[0]));
  }

  async signIn(input: { email: string; password: string }): Promise<SignedIn> {
    const { rows } = await this.dbs.directory.query<UserRow & { password_hash: string | null }>(
      `SELECT ${COLUMNS}, password_hash FROM users WHERE email = $1`, [input.email]);
    const right = await checkPassword(input.password, rows[0]?.password_hash ?? await NOBODY);
    // One answer for an unknown address and for a wrong password.
    if (!rows[0]?.password_hash || !right) throw new SentoError('wrong_password');
    return this.start(toUser(rows[0]));
  }

  async signInWithGoogle(idToken: string): Promise<SignedIn> {
    if (!this.config.GOOGLE_CLIENT_ID) throw new SentoError('invalid', 'Google sign-in is not set up on this server');
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(idToken, this.googleKeys, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: this.config.GOOGLE_CLIENT_ID, algorithms: ['RS256'],
      }));
    } catch {
      throw new SentoError('unauthorized', 'Google did not confirm this sign-in');
    }
    if (!claims.sub || typeof claims.email !== 'string' || claims.email_verified !== true) throw new SentoError('unauthorized', 'Google has not verified this address');
    const profile = await this.newProfile(typeof claims.name === 'string' ? claims.name.slice(0, 80) : claims.email.split('@')[0]!);
    const user = await transaction(this.dbs.directory, async (db) => {
      const known = await db.query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE google_sub = $1`, [claims.sub]);
      if (known.rows[0]) return toUser(known.rows[0]);
      // The address may already have an account with a password. Nobody ever proved that the person who
      // made it owns the address; Google just did. So Google takes over, and the old password and every
      // device signed in with it stop working. Otherwise somebody could register your address and wait for you.
      const linked = await db.query<UserRow>(
        `UPDATE users SET google_sub = $1, password_hash = NULL WHERE email = $2 AND google_sub IS NULL RETURNING ${COLUMNS}`, [claims.sub, claims.email]);
      if (linked.rows[0]) {
        await db.query('DELETE FROM refresh_tokens WHERE user_id = $1', [linked.rows[0].id]);
        return toUser(linked.rows[0]);
      }
      const made = await db.query<UserRow>(
        `INSERT INTO users (id, email, google_sub, profile) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
        [newId('u_'), claims.email, claims.sub, profile]);
      if (!made.rows[0]) throw new SentoError('email_taken');
      return toUser(made.rows[0]);
    });
    return this.start(user);
  }

  /** A link to choose a new password, for whoever reads this address's mail. Null when there is nobody, or when they have asked often enough. */
  async forgot(email: string): Promise<{ email: string; token: string } | null> {
    const token = randomBytes(32).toString('base64url');
    const { rows } = await this.dbs.directory.query<{ email: string }>(
      `WITH person AS (
         SELECT id, email FROM users u WHERE email = $1
            AND (SELECT count(*) FROM password_resets r WHERE r.user_id = u.id AND r.created_at > now() - interval '1 hour') < 3
       ), link AS (
         INSERT INTO password_resets (hash, user_id, expires_at) SELECT $2, id, now() + make_interval(mins => $3) FROM person
       ) SELECT email FROM person`, [email, sha256(token), RESET_MINUTES]);
    return rows[0] ? { email: rows[0].email, token } : null;
  }

  /** Whoever has the link reads that address's mail. Every device that was signed in has to do so again. */
  async reset(token: string, password: string): Promise<SignedIn> {
    const hash = await hashPassword(password);
    const user = await transaction(this.dbs.directory, async (db) => {
      const { rows } = await db.query<{ user_id: string }>('SELECT user_id FROM password_resets WHERE hash = $1 AND expires_at > now() FOR UPDATE', [sha256(token)]);
      if (!rows[0]) throw new SentoError('link_expired', 'This link has been used or has run out');
      await db.query('DELETE FROM password_resets WHERE user_id = $1', [rows[0].user_id]);
      await db.query('DELETE FROM refresh_tokens WHERE user_id = $1', [rows[0].user_id]);
      const done = await db.query<UserRow>(`UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [rows[0].user_id, hash]);
      return toUser(done.rows[0]!);
    });
    return this.start(user);
  }

  /**
   * The account of whoever runs the site, from the settings. Somebody else may
   * have signed up with that address before; nobody ever checked it. So the
   * password from the settings replaces theirs, and their devices are signed out.
   */
  async makeOperator(email: string, password: string): Promise<User> {
    const { rows } = await this.dbs.directory.query<UserRow & { password_hash: string | null }>(`SELECT ${COLUMNS}, password_hash FROM users WHERE email = $1`, [email]);
    const known = rows[0];
    if (known?.operator && known.password_hash && await checkPassword(password, known.password_hash)) return toUser(known);
    const [hash, profile] = [await hashPassword(password), await this.newProfile(`${BRAND.name} team`)];
    return transaction(this.dbs.directory, async (db) => {
      await db.query('UPDATE users SET operator = false WHERE operator AND email <> $1', [email]);
      const done = await db.query<UserRow>(
        `INSERT INTO users (id, email, password_hash, profile, operator) VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (email) DO UPDATE SET password_hash = $3, operator = true RETURNING ${COLUMNS}`, [newId('u_'), email, hash, profile]);
      await db.query('DELETE FROM refresh_tokens WHERE user_id = $1', [done.rows[0]!.id]);
      return toUser(done.rows[0]!);
    });
  }

  // ── Tokens ─────────────────────────────────────────────────────────────────

  private accessToken(userId: string): Promise<string> {
    return new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setIssuer(ISSUER).setIssuedAt()
      .setExpirationTime(`${ACCESS_MINUTES}m`).sign(this.secret);
  }

  /** The user id inside a valid access token, or null. No database is asked. */
  async verify(token: string): Promise<string | null> {
    try {
      return (await jwtVerify(token, this.secret, { issuer: ISSUER, algorithms: ['HS256'] })).payload.sub ?? null;
    } catch {
      return null;
    }
  }

  private async issue(db: Db, userId: string, family: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await db.query(`INSERT INTO refresh_tokens (hash, family, user_id, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
      [sha256(token), family, userId, REFRESH_DAYS]);
    return token;
  }

  /** Opens a session for somebody who has just proved who they are. */
  async start(user: User): Promise<SignedIn> {
    const [accessToken, refreshToken, session] = await Promise.all([
      this.accessToken(user.id), this.issue(this.dbs.directory, user.id, newId('f_')), this.session(user),
    ]);
    return { session, accessToken, refreshToken };
  }

  async refresh(token: string): Promise<SignedIn> {
    const result = await transaction(this.dbs.directory, async (db) => {
      const { rows } = await db.query<{ family: string; user_id: string; used_at: Date | null; expired: boolean; just_used: boolean }>(
        `SELECT family, user_id, used_at, expires_at < now() AS expired, used_at > now() - interval '30 seconds' AS just_used
           FROM refresh_tokens WHERE hash = $1 FOR UPDATE`, [sha256(token)]);
      const row = rows[0];
      if (!row || row.expired) return null;
      if (row.used_at && !row.just_used) {
        // Used before, and not by a second tab opening at the same moment: somebody has a copy.
        await db.query('DELETE FROM refresh_tokens WHERE family = $1', [row.family]);
        return null;
      }
      await db.query('UPDATE refresh_tokens SET used_at = COALESCE(used_at, now()) WHERE hash = $1', [sha256(token)]);
      return { userId: row.user_id, refreshToken: await this.issue(db, row.user_id, row.family) };
    });
    if (!result) throw new SentoError('unauthorized', 'Sign in again');
    const user = await this.byId(result.userId);
    return { session: await this.session(user), accessToken: await this.accessToken(user.id), refreshToken: result.refreshToken };
  }

  async signOut(token: string): Promise<void> {
    await this.dbs.directory.query('DELETE FROM refresh_tokens WHERE family = (SELECT family FROM refresh_tokens WHERE hash = $1)', [sha256(token)]);
  }

  // ── The person ─────────────────────────────────────────────────────────────

  async byId(id: string): Promise<User> {
    const { rows } = await this.dbs.directory.query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
    if (!rows[0]) throw new SentoError('unauthorized', 'This account no longer exists');
    return toUser(rows[0]);
  }

  async session(user: User): Promise<Session> {
    // Signing in has to work even while one of somebody's regions is down.
    const parts = await this.dbs.reachable(await this.regionsOf(user.id), (db) => db.query<Session['venues'][number]>(
      'SELECT v.id, v.name, m.role, v.state FROM venue_members m JOIN venues v ON v.id = m.venue_id WHERE m.user_id = $1 ORDER BY v.name', [user.id]));
    return { userId: user.id, profile: user.profile, venues: parts.flatMap((p) => p.rows), operator: user.operator };
  }

  async regionsOf(userId: string): Promise<string[]> {
    const { rows } = await this.dbs.directory.query<{ region: string }>('SELECT region FROM user_regions WHERE user_id = $1', [userId]);
    return rows.map((r) => r.region);
  }

  /** Remembers that this person has something in that region. Everyone books in one or two, so nearly every call ends at the first line. */
  async joinRegion(userId: string, region: string): Promise<void> {
    const key = `${region}:${userId}`;
    if (this.joined.has(key)) return;
    await this.dbs.directory.query('INSERT INTO user_regions (user_id, region) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, region]);
    if (this.joined.size > 100_000) this.joined.clear();
    this.joined.add(key);
  }

  async saveProfile(user: User, patch: Partial<GuestProfile>, today: string): Promise<Session> {
    const { email: _fixed, birthDate, ...rest } = patch;
    if (birthDate && birthDate !== user.birthDate) {
      // Otherwise the way past an age limit would be to edit your birthday.
      if (user.birthDate) throw new SentoError('forbidden', 'The birth date cannot be changed. Contact support if it is wrong.');
      const age = ageOn(birthDate, today);
      if (age < ACCOUNT_MIN_AGE) throw new SentoError('age_restricted', `Accounts are for people from ${ACCOUNT_MIN_AGE}`, { age: ACCOUNT_MIN_AGE });
      if (age > 120) throw new SentoError('invalid', 'That is not a birth date');
    }
    if (rest.marketId && !(await this.markets()).some((c) => c.id === rest.marketId)) throw new SentoError('invalid', 'No such market');
    const { rows } = await this.dbs.directory.query<UserRow>(
      `UPDATE users SET profile = profile || $2, birth_date = COALESCE(birth_date, $3) WHERE id = $1 RETURNING ${COLUMNS}`,
      [user.id, rest, birthDate ?? null]);
    if (!rows[0]) throw new SentoError('unauthorized');
    return this.session(toUser(rows[0]));
  }

  async forget(userId: string): Promise<void> {
    await this.dbs.directory.query('DELETE FROM users WHERE id = $1', [userId]);
  }
}
