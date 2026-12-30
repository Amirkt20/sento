import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign, type ECDH, type KeyObject } from 'node:crypto';
import { toLocal, type GuestReservation, type Market, type PushDevice } from '@sento/core';
import { siteOf, type Config } from './config.ts';
import type { Databases } from './db.ts';

// Notifications on a phone or a laptop while the app is closed. The browser
// gives us an address at the company that made it, and two keys. Each message
// is sealed with those (RFC 8291), so that company carries it but cannot read
// it, and signed with a key of our own (RFC 8292), so nobody else can write to
// that address.

const CURVE = 'prime256v1';
const b64 = (bytes: Uint8Array | string): string => Buffer.from(bytes).toString('base64url');
const raw = (text: string): Buffer => Buffer.from(text, 'base64url');
const pairOf = (key?: string): ECDH => {
  const pair = createECDH(CURVE);
  if (key) pair.setPrivateKey(raw(key));
  else pair.generateKeys();
  return pair;
};

/** A new key to sign with. Every browser that says yes is tied to it, so it has to stay the same. */
export const makePushKey = (): string => b64(pairOf().getPrivateKey());
/** What the browser needs to know of it. */
export const publicPushKey = (key: string): string => b64(pairOf(key).getPublicKey());

export interface Message {
  title: string;
  body: string;
  /** What opens when somebody presses it: a path on this site. */
  path: string;
  /** A second message with the same tag takes the place of the first. */
  tag: string;
}

/** Only the browser that made these two keys can open what comes out. Our half and the salt are new for every message. */
export function seal(text: string, to: Pick<PushDevice, 'p256dh' | 'auth'>, once: { pair: ECDH; salt: Buffer } = { pair: pairOf(), salt: randomBytes(16) }): Buffer {
  const [theirs, ours, { salt }] = [raw(to.p256dh), once.pair.getPublicKey(), once];
  const derive = (secret: Uint8Array, seasoning: Uint8Array, info: Uint8Array, length: number) => Buffer.from(hkdfSync('sha256', secret, seasoning, info, length));
  const secret = derive(once.pair.computeSecret(theirs), raw(to.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32);
  const cipher = createCipheriv('aes-128-gcm', derive(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), derive(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const pieces = Buffer.alloc(4);
  pieces.writeUInt32BE(4096);
  // The 2 at the end says that nothing comes after this piece.
  return Buffer.concat([salt, pieces, Buffer.from([ours.length]), ours, cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

/** Every browser's address lives at the company that made it. Without this list anybody could have our servers knock on any door. */
export function isCarrier(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url?.protocol === 'https:' && url.port === '' && url.username === ''
    && /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/.test(url.hostname);
}

/** How many devices one person can have. The one that has been quiet for longest makes room. */
const DEVICES = 10;
/** So many knocks on the carriers' doors at the same time. */
const AT_ONCE = 50;

interface Options {
  /** For how many seconds it still makes sense to deliver it. */
  ttl: number;
  /** Wake a phone that is asleep. */
  urgent: boolean;
}

export class Push {
  private readonly key: KeyObject;
  readonly publicKey: string;

  constructor(private readonly dbs: Databases, private readonly config: Pick<Config, 'PUSH_KEY' | 'WEB_ORIGIN' | 'CONTACT_EMAIL'>, private readonly post: typeof fetch = fetch) {
    const point = pairOf(config.PUSH_KEY).getPublicKey();
    this.publicKey = b64(point);
    this.key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: config.PUSH_KEY, x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } });
  }

  /** The same browser again, perhaps for somebody else who signed in on it. With nothing to tell it is taken off the list. Says whether it is a new one. */
  async save(userId: string, { endpoint, p256dh, auth, guest, venue }: PushDevice): Promise<boolean> {
    const db = this.dbs.directory;
    if (!guest && !venue) {
      await db.query('DELETE FROM devices WHERE endpoint = $1 AND user_id = $2', [endpoint, userId]);
      return false;
    }
    const { rows } = await db.query<{ fresh: boolean }>(
      `INSERT INTO devices (endpoint, user_id, p256dh, auth, guest, venue) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = $2, p256dh = $3, auth = $4, guest = $5, venue = $6, updated_at = now()
       RETURNING xmax = 0 AS fresh`,
      [endpoint, userId, p256dh, auth, guest, venue]);
    await db.query('DELETE FROM devices WHERE user_id = $1 AND endpoint NOT IN (SELECT endpoint FROM devices WHERE user_id = $1 ORDER BY updated_at DESC LIMIT $2)', [userId, DEVICES]);
    return rows[0]!.fresh;
  }

  /** Right after somebody says yes, so that they see that it works. */
  greet(device: PushDevice): Promise<void> {
    return this.deliver(device, { title: 'Notifications are on', body: 'This is how you will hear from us.', path: device.venue ? '/venue-app' : '/profile', tag: 'hello' }, { ttl: 600, urgent: true });
  }

  /** For somebody who asks what we keep about them. */
  async of(userId: string): Promise<{ through: string; guest: boolean; venue: boolean; since: Date }[]> {
    const { rows } = await this.dbs.directory.query<{ endpoint: string; guest: boolean; venue: boolean; created_at: Date }>('SELECT endpoint, guest, venue, created_at FROM devices WHERE user_id = $1 ORDER BY created_at', [userId]);
    return rows.map((d) => ({ through: new URL(d.endpoint).hostname, guest: d.guest, venue: d.venue, since: d.created_at }));
  }

  /** Tells these people, on every device where they asked for it. Fails when one of them may work a little later. */
  async tell(userIds: readonly string[], side: 'guest' | 'venue', message: Message, options: Options): Promise<number> {
    if (!userIds.length) return 0;
    const { rows } = await this.dbs.directory.query<PushDevice>(`SELECT endpoint, p256dh, auth, guest, venue FROM devices WHERE user_id = ANY($1) AND ${side}`, [userIds]);
    const results: PromiseSettledResult<void>[] = [];
    for (let i = 0; i < rows.length; i += AT_ONCE) results.push(...await Promise.allSettled(rows.slice(i, i + AT_ONCE).map((device) => this.deliver(device, message, options))));
    const failed = results.find((r) => r.status === 'rejected');
    if (failed) throw failed.reason;
    return rows.length;
  }

  private async deliver(to: PushDevice, message: Message, { ttl, urgent }: Options): Promise<void> {
    const forget = async () => void await this.dbs.directory.query('DELETE FROM devices WHERE endpoint = $1', [to.endpoint]);
    let sealed: Buffer;
    try {
      sealed = seal(JSON.stringify(message), to);
    } catch {
      return forget(); // these were never the keys of a browser
    }
    const response = await this.post(to.endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), body: new Uint8Array(sealed),
      headers: { authorization: this.signed(new URL(to.endpoint).origin), 'content-type': 'application/octet-stream', 'content-encoding': 'aes128gcm', ttl: String(Math.max(0, Math.round(ttl))), urgency: urgent ? 'high' : 'normal' },
    });
    if (response.ok) return;
    // They turned it off, cleared their browser, or threw the phone away. A 403 means that they said yes to another key than the one we have now.
    if ([403, 404, 410].includes(response.status)) return forget();
    throw new Error(`${new URL(to.endpoint).hostname} answered ${response.status} ${(await response.text()).slice(0, 200)}`);
  }

  private signed(audience: string): string {
    const claims = { aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: this.config.CONTACT_EMAIL ? `mailto:${this.config.CONTACT_EMAIL}` : siteOf(this.config) };
    const text = `${b64('{"typ":"JWT","alg":"ES256"}')}.${b64(JSON.stringify(claims))}`;
    return `vapid t=${text}.${b64(sign('sha256', Buffer.from(text), { key: this.key, dsaEncoding: 'ieee-p1363' }))}, k=${this.publicKey}`;
  }
}

/** What happens to a booking that the people of the venue want to know, wherever they are. */
export type News = 'booked' | 'changed' | 'cancelled' | 'late' | 'arrived';

/** For staff. It names the guest, as their own screen does. */
export function newsFor(what: News, r: GuestReservation, market: Market): Message {
  const { time } = toLocal(r.startsAt, market.timeZone);
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: market.timeZone }).format(new Date(r.startsAt));
  const [people, table] = [r.party === 1 ? '1 person' : `${r.party} people`, `Table ${r.tableLabel}`];
  const [title, body] = {
    booked: [`${r.guestName}, ${people}`, `${day} at ${time}. ${table} at ${r.venue.name}.`],
    changed: [`${r.guestName} changed the booking`, `Now ${day} at ${time}, ${people}. ${table} at ${r.venue.name}.`],
    cancelled: [`${r.guestName} is not coming`, `${day} at ${time}, ${people}. ${table} is free again.`],
    late: [`${r.guestName} is running late`, `${table}, ${time}. Keep it ${r.lateMinutes} minutes longer.`],
    arrived: [`${r.guestName} is at the door`, `${table}, ${people}, ${time}.`],
  }[what] as [string, string];
  return { title, body, path: '/venue-app', tag: `${r.id}-${what}` };
}
