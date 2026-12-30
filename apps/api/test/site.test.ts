import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { DiscoverResult, Session, SiteSettings } from '@sento/core';
import { freePort } from '../scripts/databases.ts';
import { Cache } from '../src/cache.ts';
import { readConfig, takesMoney } from '../src/config.ts';
import { complete } from '../src/prepare.ts';
import { sharedInMemory } from '../src/shared.ts';
import { databaseUrl } from './global-setup.ts';

// The whole site as one program with one empty database: how it runs on a small host.

const name = `t_site_${process.pid}`;
let base = '';
let folder = '';
let child: ReturnType<typeof spawn>;
let admin: pg.Client;

const page = { accept: 'text/html,application/xhtml+xml', 'accept-encoding': 'identity' };

beforeAll(async () => {
  admin = new pg.Client({ connectionString: inject('postgres') });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  folder = await mkdtemp(join(tmpdir(), 'sento-web-'));
  await mkdir(join(folder, 'assets'));
  const og = (name: string, value: string) => `<meta property="og:${name}" content="${value}" />`;
  await writeFile(join(folder, 'index.html'), `<!doctype html><title>Sento</title>${og('title', 'Sit where you want')}${og('description', 'Any table')}${og('image', '/share.png')}<div id="root"></div>`);
  await writeFile(join(folder, 'assets/app-abc123.js'), 'console.log("hello")');
  await writeFile(join(folder, 'assets/app-abc123.js.gz'), gzipSync('console.log("hello")'));
  await writeFile(join(folder, 'assets/text-abc123.woff2'), 'letters');
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/main.ts', import.meta.url))], {
    env: {
      PATH: process.env.PATH!, NODE_ENV: 'production', ALLOW_FAKE_PAYMENTS: 'yes', PORT: String(port), METRICS_PORT: '0', LOG_LEVEL: 'warn', DATABASE_URL: databaseUrl(inject('postgres'), name),
      WEB_DIR: folder, SAMPLE_VENUES: 'yes', OPERATOR_EMAIL: 'team@example.com', OPERATOR_PASSWORD: 'a password for tests', SMTP_URL: '',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  for (let i = 0; !(await fetch(`${base}/readyz`).then((r) => r.ok, () => false)); i++) {
    if (i > 200) throw new Error('The site did not start');
    await new Promise((done) => setTimeout(done, 100));
  }
}, 40_000);
afterAll(async () => {
  child.kill('SIGTERM');
  await new Promise((done) => child.once('exit', done));
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.end();
  await rm(folder, { recursive: true, force: true });
});

describe('one program and one database', () => {
  it('serve the app at every address, with a policy for what it may load', async () => {
    for (const path of ['/', '/venue-app', '/booking/eu_r123', '/join/eu_abcdefghijk']) {
      const r = await fetch(base + path, { headers: page });
      expect([path, r.status, r.headers.get('content-type'), r.headers.get('cache-control')]).toEqual([path, 200, 'text/html; charset=utf-8', 'no-cache']);
      expect(r.headers.get('content-security-policy')).toContain("default-src 'self'");
      expect(await r.text()).toContain('<title>Sento</title>');
    }
  });

  it('send files with a name that changes once and for all, small when the browser can take it', async () => {
    const plain = await fetch(`${base}/assets/app-abc123.js`, { headers: { 'accept-encoding': 'identity' } });
    expect([plain.status, plain.headers.get('cache-control'), await plain.text()]).toEqual([200, 'public, max-age=31536000, immutable', 'console.log("hello")']);
    expect((await fetch(`${base}/assets/app-abc123.js`, { headers: { 'accept-encoding': 'gzip' } })).headers.get('content-encoding')).toBe('gzip');
    // The letters may be fetched from Stripe's payment form, which is a page of another site. Nothing else may.
    expect((await fetch(`${base}/assets/text-abc123.woff2`)).headers.get('access-control-allow-origin')).toBe('*');
    expect(plain.headers.get('access-control-allow-origin')).toBeNull();
    // A file that is gone must not turn into the page, or a phone with an old version would run HTML as a script.
    expect((await fetch(`${base}/assets/app-old.js`, { headers: page })).status).toBe(404);
    expect((await fetch(`${base}/../../etc/passwd`, { headers: page })).status).not.toBe(500);
    expect((await fetch(`${base}/v1/nothing`, { headers: page })).status).toBe(404);
  });

  it('tell the page what it needs to know, and no secrets', async () => {
    const settings = await (await fetch(`${base}/v1/settings`)).json() as SiteSettings;
    expect(settings).toMatchObject({ google: null, stripe: null, realMoney: false, mail: false, addresses: true });
    expect(settings.mapTiles).toContain('{z}');
  });

  it('write down what broke in a browser, but not a whole book', async () => {
    const tell = (body: object) => fetch(`${base}/v1/problems`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.status);
    const problem = { message: 'TypeError: x is not a function', stack: 'at main (/assets/app.js:1:2)', path: '/venue/eu_rookrund' };
    expect(await tell(problem)).toBe(204);
    expect(await tell({ ...problem, stack: 'a'.repeat(3001) })).toBe(400);
    expect(await tell({ ...problem, stack: 'a'.repeat(20_000) })).toBe(413);
    // Somebody who keeps writing is not heard for a while.
    const more = await Promise.all(Array.from({ length: 12 }, () => tell(problem)));
    expect(more.filter((x) => x === 204).length).toBeLessThan(10);
    expect(more).toContain(429);
  });

  it('make up their own secret once, and keep it', async () => {
    const settings = readConfig({ DATABASE_URL: databaseUrl(inject('postgres'), name) });
    const [a, b] = [await complete(settings), await complete(settings)];
    expect(a.JWT_SECRET.length).toBeGreaterThan(40);
    expect(b.JWT_SECRET).toBe(a.JWT_SECRET);
    expect((await complete({ ...settings, JWT_SECRET: 'x'.repeat(32) })).JWT_SECRET).toBe('x'.repeat(32));
  });

  it('fill up with sample places, which the operator runs', async () => {
    const ask = async <T>(path: string, body?: object, token?: string) =>
      (await fetch(`${base}/v1${path}`, { method: body ? 'POST' : 'GET', headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })).json() as Promise<T>;
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const find = () => ask<DiscoverResult>('/discover', { marketId: 'nl', near: { lat: 52.37, lng: 4.89 }, within: null, kind: 'restaurant', date: soon, time: '19:30', party: 2, sort: 'near' });
    for (let i = 0; (await find()).total < 70; i++) {
      if (i > 100) throw new Error('The sample places did not come');
      await new Promise((done) => setTimeout(done, 200));
    }
    const list = await find();
    expect(list.cards.every((c) => c.sample)).toBe(true);
    expect(list.cards.filter((c) => c.openings.length > 0).length).toBeGreaterThan(40);
    const { session } = await ask<{ session: Session }>('/auth/signin', { email: 'team@example.com', password: 'a password for tests' });
    expect(session.operator).toBe(true);
    expect(session.venues.length).toBeGreaterThan(70);
  }, 40_000);

  it('say in a chat what a shared link leads to', async () => {
    const seen = async (path: string, accept = '*/*') => {
      const r = await fetch(base + path, { headers: { accept, 'accept-encoding': 'identity' } });
      const html = await r.text();
      return [r.status, ...['title', 'description', 'image'].map((x) => new RegExp(`og:${x}" content="([^"]*)"`).exec(html)?.[1])];
    };
    // The picture needs its whole address, or a chat leaves it out.
    const picture = expect.stringMatching(/^http:\/\/\S+\/share\.png$/) as string;
    expect(await seen('/')).toEqual([200, 'Sit where you want', 'Any table', picture]);
    expect(await seen('/venue/eu_rookrund')).toEqual([200, 'Rook &#38; Rund', 'Oude Pijp, Amsterdam. Choose your own table. A sample place, to show how it works.', picture]);
    // A place that is not there, or not open yet, is not given away.
    for (const path of ['/venue/eu_nothing', '/venue/nonsense', '/join/eu_nothing', '/join/%22%3E%3Cb%3E']) expect([path, ...await seen(path)]).toEqual([path, 200, 'Sit where you want', 'Any table', picture]);
    expect((await seen('/wp-admin'))[0]).toBe(404);
    // An invitation is not for everybody who searches, and a site full of invented places is not either.
    const robots = await fetch(`${base}/robots.txt`);
    expect([robots.headers.get('content-type'), await robots.text()]).toEqual(['text/plain; charset=utf-8', 'User-agent: *\nDisallow:\n']);
    const map = await (await fetch(`${base}/sitemap.xml`)).text();
    expect(map).toContain('<urlset');
    expect(map).not.toContain('eu_rookrund');
    const html = await (await fetch(`${base}/venue/eu_rookrund`)).text();
    expect(html).toContain('<title>Rook &#38; Rund (Sento)</title>');
    expect(html).not.toContain('ld+json');
  });
});

describe('settings', () => {
  const least = { JWT_SECRET: 'x'.repeat(32), DATABASE_URL: 'postgres://one' };
  it('are filled in by the hosts we know, unless somebody says otherwise', () => {
    expect(readConfig({ ...least, RENDER_EXTERNAL_URL: 'https://sento.onrender.com' })).toMatchObject({ WEB_ORIGIN: 'https://sento.onrender.com', CLIENT_IP_HEADER: 'cf-connecting-ip', DIRECTORY_URL: 'postgres://one' });
    expect(readConfig({ ...least, RAILWAY_PUBLIC_DOMAIN: 'sento.up.railway.app' })).toMatchObject({ WEB_ORIGIN: 'https://sento.up.railway.app', CLIENT_IP_HEADER: 'x-real-ip' });
    const own = readConfig({ ...least, RENDER_EXTERNAL_URL: 'https://sento.onrender.com', WEB_ORIGIN: 'https://sento.nl', REGION_URLS: 'eu=postgres://two' });
    expect([own.WEB_ORIGIN, own.regions.get('eu')]).toEqual(['https://sento.nl', 'postgres://two']);
  });
  it('refuse half a payment set-up, short passwords, and free tables by accident', () => {
    expect(() => readConfig({ ...least, PAYMENTS: 'stripe', STRIPE_SECRET_KEY: 'sk_test_1' })).toThrow('STRIPE_PUBLISHABLE_KEY');
    expect(() => readConfig({ ...least, OPERATOR_PASSWORD: 'short' })).toThrow('OPERATOR_PASSWORD');
    expect(() => readConfig({ ...least, NODE_ENV: 'production' })).toThrow('ALLOW_FAKE_PAYMENTS');
  });
  it('refuse the password from the README as soon as others can reach the site', () => {
    const known = { ...least, NODE_ENV: 'production', ALLOW_FAKE_PAYMENTS: 'yes', OPERATOR_PASSWORD: 'only-for-this-machine' };
    for (const site of ['http://localhost:4000', 'http://127.0.0.1:4000']) expect(readConfig({ ...known, WEB_ORIGIN: site }).WEB_ORIGIN).toBe(site);
    for (const site of ['https://sento.nl', 'http://192.168.1.20:4000', 'https://localhost.sento.nl', 'https://sento.nl,http://localhost:4000']) expect(() => readConfig({ ...known, WEB_ORIGIN: site })).toThrow('OPERATOR_PASSWORD');
    expect(() => readConfig({ ...known, RAILWAY_PUBLIC_DOMAIN: 'sento.up.railway.app' })).toThrow('OPERATOR_PASSWORD');
    expect(readConfig({ ...known, WEB_ORIGIN: 'https://sento.nl', OPERATOR_PASSWORD: 'a long one of my own' }).OPERATOR_PASSWORD).toBe('a long one of my own');
  });
  it('take real money only when people can see whom they pay', () => {
    expect(takesMoney(readConfig({ ...least, STRIPE_SECRET_KEY: 'sk_test_1', STRIPE_PUBLISHABLE_KEY: 'pk_test_1' }))).toBe(false);
    const live = { ...least, STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_PUBLISHABLE_KEY: 'pk_live_1', COMPANY: 'Sento B.V.' };
    expect(() => readConfig(live)).toThrow('CONTACT_EMAIL');
    const known = { ...live, CONTACT_EMAIL: 'hello@sento.example' };
    expect(takesMoney(readConfig(known))).toBe(true);
    expect(() => readConfig({ ...known, SAMPLE_VENUES: 'yes' })).toThrow('invented venues');
  });
});

describe('copies', () => {
  const keep = { shared: 60, local: 60 };
  it('are loaded together, once, however many ask', async () => {
    const cache = new Cache(sharedInMemory());
    const calls: string[][] = [];
    const load = async (missing: string[]) => {
      calls.push(missing);
      await new Promise((done) => setTimeout(done, 20));
      return new Map(missing.map((k) => [k, k.toUpperCase()]));
    };
    const [a, b] = await Promise.all([cache.many(['a', 'b'], keep, load), cache.many(['b', 'c'], keep, load)]);
    expect([Object.fromEntries(a), Object.fromEntries(b)]).toEqual([{ a: 'A', b: 'B' }, { b: 'B', c: 'C' }]);
    expect(calls).toEqual([['a', 'b'], ['c']]);
    await cache.many(['a', 'b', 'c'], keep, load);
    expect(calls).toHaveLength(2);
  });
  it('that were dropped while they loaded are not kept', async () => {
    const cache = new Cache(sharedInMemory());
    let version = 1;
    const read = () => cache.get('k', keep, async () => {
      const seen = version;
      await new Promise((done) => setTimeout(done, 20));
      return seen;
    });
    const first = read();
    version = 2;
    await cache.drop('k');
    expect([await first, await read()]).toEqual([1, 2]);
  });
  it('that could not be loaded are asked for again', async () => {
    const cache = new Cache(sharedInMemory());
    await expect(cache.get('k', keep, async () => { throw new Error('away'); })).rejects.toThrow('away');
    expect(await cache.get('k', keep, async () => 'back')).toBe('back');
  });
});
