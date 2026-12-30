import type { Socket } from 'node:net';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors, jsonSchemaTransform, serializerCompiler, validatorCompiler, type ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { alcoholAccess, BRAND, discoverAround, SentoError, toLocal, venuePage, viewerOf, type ErrorCode, type Notice, type SiteSettings, type VenuePage } from '@sento/core';
import { live } from './live.ts';
import { siteOf, takesMoney } from './config.ts';
import { reachesGuests, codeMail, resetMail, senderOf, type Mailer } from './mail.ts';
import { previewOf } from './preview.ts';
import { once } from './once.ts';
import { PHOTO_BYTES } from './photos.ts';
import * as S from './schemas.ts';
import type { Services } from './services.ts';
import { CODE_MINUTES, REFRESH_DAYS, RESET_MINUTES, type SignedIn, type User } from './users.ts';
import { web } from './web.ts';

const STATUS: Record<ErrorCode, number> = {
  invalid: 400, unauthorized: 401, wrong_password: 401, payment_failed: 402, forbidden: 403, age_restricted: 403, not_found: 404, wrong_code: 404,
  email_taken: 409, table_taken: 409, not_allowed_now: 409, table_has_bookings: 409, hold_expired: 410, floor_invalid: 422, not_table_service: 422,
  closed_that_day: 409, too_late_for_another_day: 409, deposit_too_low: 409, table_full: 409, seat_taken: 409, link_expired: 410, photo_refused: 422, no_room: 409, one_at_a_time: 409, double_booked: 409, many_waits: 409, kitchen_full: 409, too_soon: 409, still_taken: 409, many_booked: 409, confirm_email: 403, wrong_digits: 409,
  rate_limited: 429, server: 500, offline: 503,
};

const COOKIE = 'sento_session';

/** A database that is down, restarting, or out of connections: worth another try, and not a bug. */
function isUnreachable(error: Error & { code?: string }): boolean {
  return /^(ECONN|ETIMEDOUT|ENOTFOUND|EHOSTUNREACH|EPIPE|57P0|53300|08)/.test(error.code ?? '') || /timeout exceeded when trying to connect|Connection terminated/.test(error.message);
}

declare module 'fastify' {
  interface FastifyRequest {
    userId: string | null;
  }
  interface FastifyContextConfig {
    /** Stripe signs the exact bytes it sent, so this route needs them untouched. */
    rawBody?: boolean;
  }
}

/** An invitation is a link that opens something, so whoever reads the log should not be able to follow it. */
export const quiet = (url: string): string => url.replace(/^((?:\/v1)?\/(?:join|reset)\/)[^/?]+/, '$1…');

export async function makeApp(s: Services, mailer: Mailer): Promise<FastifyInstance> {
  const { config, users, venues, bookings, partners, metrics } = s;
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : {
      level: config.LOG_LEVEL,
      // Nothing that identifies a guest or lets somebody act as one.
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      serializers: { req: (r) => ({ method: r.method, url: quiet(r.url), host: r.host, remoteAddress: r.ip }) },
    },
    trustProxy: config.PROXY_HOPS > 0 ? (_address, hop) => hop < config.PROXY_HOPS : false,
    bodyLimit: 512 * 1024,
    requestTimeout: 30_000,
    routerOptions: { maxParamLength: 100 },
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    if (error instanceof SentoError) return void reply.code(STATUS[error.code]).send({ error: { code: error.code, message: error.message, data: error.data } });
    if (hasZodFastifySchemaValidationErrors(error)) {
      const fields = error.validation.map((v) => ({ path: v.instancePath, message: v.message }));
      return void reply.code(400).send({ error: { code: 'invalid', message: 'The request is not right', data: { fields } } });
    }
    if (error.statusCode === 429) return void reply.code(429).send({ error: { code: 'rate_limited', message: 'Too many requests', data: {} } });
    if (isUnreachable(error)) {
      request.log.error(error);
      // Only the people whose bookings live in that region notice. Everyone else carries on.
      return void reply.code(503).header('retry-after', '5').send({ error: { code: 'server', message: 'Part of the service cannot be reached right now', data: {} } });
    }
    if (error.statusCode && error.statusCode < 500) return void reply.code(error.statusCode).send({ error: { code: 'invalid', message: error.message, data: {} } });
    request.log.error(error);
    void reply.code(500).send({ error: { code: 'server', message: 'Something went wrong on our side', data: {} } });
  });
  let page: Awaited<ReturnType<typeof web>> = async () => false;
  app.setNotFoundHandler(async (request, reply) => {
    if ((request.method === 'GET' || request.method === 'HEAD') && await page(request.url, request.headers.accept, reply)) return reply;
    return reply.code(404).send({ error: { code: 'not_found', message: 'No such page', data: {} } });
  });

  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } });
  await app.register(cors, {
    origin: config.WEB_ORIGIN.split(','), credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], maxAge: 7200, exposedHeaders: ['server-time'],
  });
  // Countdowns and grace periods follow this clock, not the one on the phone.
  app.addHook('onSend', async (_request, reply) => void reply.header('server-time', s.now()));
  await app.register(cookie);
  // A list of eighty places is over 70 KB, and a tenth of that like this: a second less on a train. The quickest
  // setting takes a tenth of a millisecond, which is less than it costs to hand the work to another thread.
  app.addHook('onSend', async (request, reply, payload) => {
    if (typeof payload !== 'string' || payload.length < 1024) return payload;
    const accepted = String(request.headers['accept-encoding'] ?? '');
    const encoding = /\bbr\b/.test(accepted) ? 'br' : /\bgzip\b/.test(accepted) ? 'gzip' : null;
    void reply.header('vary', [reply.getHeader('vary'), 'accept-encoding'].filter(Boolean).join(', '));
    if (!encoding) return payload;
    void reply.header('content-encoding', encoding).removeHeader('content-length');
    return encoding === 'br' ? brotliCompressSync(payload, { params: { [constants.BROTLI_PARAM_QUALITY]: 1 } }) : gzipSync(payload, { level: 1 });
  });
  if (config.WEB_DIR) page = await web(app, config.WEB_DIR, { samples: config.SAMPLE_VENUES, origin: siteOf(config), about: (path) => previewOf(s, path, siteOf(config)), places: () => s.venues.real() });
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: BRAND.name, version: '1', description: 'Reservations by the table, for restaurants and bars.' },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
    },
    transform: jsonSchemaTransform,
  });

  /** The visitor's own address, for counting. */
  const addressOf = (request: FastifyRequest): string => {
    const told = config.CLIENT_IP_HEADER ? request.headers[config.CLIENT_IP_HEADER] : undefined;
    return typeof told === 'string' && told ? told : request.ip;
  };

  // Who is asking. A route that needs somebody calls `me`; the others work without.
  app.decorateRequest('userId', null);
  app.addHook('onRequest', async (request) => {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ') || request.url.startsWith('/v1/auth/')) return;
    request.userId = await users.verify(header.slice(7));
    // Carrying on as a stranger would quietly change what they see. Say it, so the app gets a new token.
    if (!request.userId) throw new SentoError('unauthorized', 'The access token is no longer valid');
  });
  await app.register(rateLimit, {
    max: (request) => (request.userId ? config.RATE_LIMIT : config.RATE_LIMIT * 4), timeWindow: '1 minute', ...(s.shared.redis ? { redis: s.shared.redis } : {}), skipOnError: true, nameSpace: 'rl:',
    keyGenerator: (request) => request.userId ?? addressOf(request),
  });
  app.addHook('onResponse', async (request, reply) => {
    metrics.http.observe({ method: request.method, route: request.routeOptions.url ?? 'none', status: reply.statusCode }, reply.elapsedTime / 1000);
  });

  const loadUser = (id: string) => s.cache.get<User>(`user:${id}`, { shared: 60, local: 60 }, () => users.byId(id));
  const me = async (request: FastifyRequest): Promise<User> => {
    if (!request.userId) throw new SentoError('unauthorized', 'Sign in first');
    return loadUser(request.userId);
  };
  const key = (request: FastifyRequest): string | undefined => {
    const sent = request.headers['idempotency-key'];
    return typeof sent === 'string' && sent.length <= 100 ? `${request.method} ${request.url} ${sent}` : undefined;
  };

  // ── Health ─────────────────────────────────────────────────────────────────

  app.get('/healthz', { schema: { hide: true }, config: { rateLimit: false } }, async () => ({ ok: true }));
  /**
   * Ready means this process wants traffic. It reports on the databases but does
   * not fail over them: they are shared, so if one hiccups, every server would
   * leave the load balancer at the same moment and take the healthy regions down too.
   */
  let leaving = false;
  // Browsers open a line before they have something to ask. Nobody waits for those when this server stops.
  const silent = new Set<Socket>();
  app.server.on('connection', (line: Socket) => {
    silent.add(line);
    line.once('close', () => silent.delete(line));
  });
  app.server.on('request', ({ socket }) => silent.delete(socket));
  app.addHook('preClose', async () => {
    leaving = true;
    for (const line of silent) line.destroy();
  });
  app.get('/readyz', { schema: { hide: true }, config: { rateLimit: false }, logLevel: 'warn' }, async (_request, reply) => {
    const ask = (work: Promise<unknown>) => Promise.race([work.then(() => true, () => false), new Promise<boolean>((done) => setTimeout(done, 1000, false))]);
    const regions = await Promise.all([...s.dbs.regions].map(async ([name, db]) => [name, await ask(db.query('SELECT 1'))] as const));
    const [directory, redis] = await Promise.all([ask(s.dbs.directory.query('SELECT 1')), ask(s.shared.ping())]);
    return reply.code(leaving ? 503 : 200).send({ ready: !leaving, directory, shared: redis, regions: Object.fromEntries(regions) });
  });
  const settings: SiteSettings = {
    google: config.GOOGLE_CLIENT_ID ?? null, stripe: config.PAYMENTS === 'stripe' ? config.STRIPE_PUBLISHABLE_KEY ?? null : null, waysToPay: config.STRIPE_PAYMENT_METHODS ?? null,
    realMoney: takesMoney(config), mail: reachesGuests(config), push: s.push.publicKey,
    mapTiles: config.MAP_TILES === 'none' ? null : config.MAP_TILES, addresses: config.ADDRESS_SEARCH,
    company: config.COMPANY ?? null, contact: config.CONTACT_EMAIL ?? null,
  };
  app.get('/v1/settings', { schema: { tags: ['guest'], description: 'What a page needs to know about this site.' } }, async (_request, reply) => reply.header('cache-control', 'no-cache').send(settings));
  app.get('/v1/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  await app.register(async (plain) => {
    const v1 = plain.withTypeProvider<ZodTypeProvider>();

    // Anybody can write here, so it is short and counted, and never more than a line in the log.
    const few = { rateLimit: { max: 10, timeWindow: '1 minute', keyGenerator: (r: FastifyRequest) => `problems:${addressOf(r)}` } };
    v1.post('/problems', { schema: { tags: ['guest'], body: S.problem, description: 'A page says that it broke.' }, bodyLimit: 16_384, config: few }, async (request, reply) => {
      metrics.broken.inc();
      request.log.warn({ problem: request.body, browser: String(request.headers['user-agent'] ?? '').slice(0, 200) }, 'A page broke in somebody’s browser');
      return reply.code(204).send();
    });

    // ── Signing in ───────────────────────────────────────────────────────────

    const strict = { rateLimit: { max: config.AUTH_RATE_LIMIT, timeWindow: '1 minute', keyGenerator: (r: FastifyRequest) => `auth:${addressOf(r)}` } };
    const cookieOptions = { path: '/v1/auth', httpOnly: true, sameSite: 'strict', secure: config.NODE_ENV === 'production' } as const;
    const answer = (reply: FastifyReply, signedIn: SignedIn) => {
      void reply.setCookie(COOKIE, signedIn.refreshToken, { ...cookieOptions, maxAge: REFRESH_DAYS * 86_400 });
      return { session: signedIn.session, accessToken: signedIn.accessToken };
    };
    /** The cookie travels by itself, so make sure it was our own page that asked. */
    const ownPage = (request: FastifyRequest) => {
      const { origin, host } = request.headers;
      if (!origin || config.WEB_ORIGIN.split(',').includes(origin)) return;
      // Served by this very server, under whatever name it is known.
      if (config.WEB_DIR && URL.canParse(origin) && new URL(origin).host === host) return;
      throw new SentoError('forbidden', 'Wrong origin');
    };

    v1.post('/auth/signup', { schema: { tags: ['auth'], body: S.signUp }, config: strict }, async (request, reply) => answer(reply, await users.signUp(request.body)));
    v1.post('/auth/signin', { schema: { tags: ['auth'], body: S.signIn }, config: strict }, async (request, reply) => {
      // Also counted per address book entry, so guessing one password from a thousand computers is no faster.
      const tries = `tries:${request.body.email.toLowerCase()}`;
      const n = await s.shared.count(tries, 900).catch(() => 0);
      if (n > 20) throw new SentoError('rate_limited');
      const signedIn = await users.signIn(request.body);
      void s.shared.drop([tries]).catch(() => {});
      return answer(reply, signedIn);
    });
    v1.post('/auth/forgot', { schema: { tags: ['auth'], body: S.forgot, description: 'Mails a link to choose a new password. Never says whether there is an account.' }, config: strict }, async (request, reply) => {
      const { email } = request.body;
      // Answer first, so that nobody can tell from the time it takes whether the address is known here.
      void users.forgot(email).then(async (made) => {
        if (!made) return;
        // After a #, so that it never reaches a server: not ours, and none in between that keeps a list of addresses.
        await mailer.send({ to: made.email, ...resetMail(`${siteOf(config)}/reset#${made.token}`, RESET_MINUTES, senderOf(config)) });
      }).catch((error: unknown) => request.log.error(error));
      return reply.code(204).send();
    });
    v1.post('/auth/reset', { schema: { tags: ['auth'], body: S.reset }, config: strict }, async (request, reply) => answer(reply, await users.reset(request.body.token, request.body.password)));
    v1.post('/auth/google', { schema: { tags: ['auth'], body: S.google }, config: strict }, async (request, reply) => answer(reply, await users.signInWithGoogle(request.body.idToken)));
    v1.post('/auth/refresh', { schema: { tags: ['auth'] } }, async (request, reply) => {
      ownPage(request);
      const token = request.cookies[COOKIE];
      // Somebody who has never signed in. That is not an error, and should not look like one in their browser.
      if (!token) return reply.code(204).send();
      try {
        return answer(reply, await users.refresh(token));
      } catch (error) {
        void reply.clearCookie(COOKIE, cookieOptions);
        throw error;
      }
    });
    v1.post('/auth/signout', { schema: { tags: ['auth'] } }, async (request, reply) => {
      ownPage(request);
      const token = request.cookies[COOKIE];
      if (token) await users.signOut(token);
      return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
    });

    // ── The guest ────────────────────────────────────────────────────────────

    v1.get('/me', { schema: { tags: ['guest'] } }, async (request) => users.session(await me(request)));
    v1.patch('/me', { schema: { tags: ['guest'], body: S.profile } }, async (request) => {
      const user = await me(request);
      const { timeZone } = await s.market(request.body.marketId ?? user.profile.marketId);
      const session = await users.saveProfile(user, request.body, toLocal(s.now(), timeZone).date);
      await s.cache.drop(`user:${user.id}`);
      return session;
    });
    v1.post('/me/email/code', { schema: { tags: ['guest'], body: S.askCode, description: 'Mails a code of six digits. `sent` is false when our own mail does not work: then nobody has to confirm anything.' }, config: strict }, async (request) => {
      const user = await me(request);
      const made = await users.makeCode(user, request.body);
      if (!made) return { sent: true };
      try {
        await mailer.send({ to: made.email, ...codeMail(made.code, CODE_MINUTES, senderOf(config)) });
        return { sent: true };
      } catch (error) {
        request.log.error(error);
        await users.codeFailed(user.id);
        return { sent: false };
      }
    });
    v1.post('/me/email', { schema: { tags: ['guest'], body: S.code, description: 'The code from the mail.' }, config: strict }, async (request) => {
      const user = await users.confirmEmail(await me(request), request.body.code);
      await s.cache.drop(`user:${user.id}`);
      return users.session(user);
    });
    v1.get('/me/export', { schema: { tags: ['guest'], description: 'Everything stored about the person asking.' } }, async (request, reply) => {
      const user = await me(request);
      const regions = await users.regionsOf(user.id);
      const notices = await Promise.all(regions.map((r) => s.dbs.region(r).query('SELECT kind, venue_name, created_at FROM notices WHERE user_id = $1 ORDER BY created_at', [user.id])));
      return reply.header('content-disposition', `attachment; filename="${BRAND.slug}-my-data.json"`)
        .send({ account: user, reservations: await bookings.list(user), notices: notices.flatMap((n) => n.rows), devices: await s.push.of(user.id), reports: await s.reports.of(user), saved: await s.saved.list(user.id) });
    });
    v1.put('/me/device', { schema: { tags: ['guest'], body: S.device, description: 'Where to reach this browser while the app is closed, and about what. With neither of the two it is forgotten.' } }, async (request, reply) => {
      if (await s.push.save((await me(request)).id, request.body)) void s.push.greet(request.body).catch((error: unknown) => request.log.warn(error));
      return reply.code(204).send();
    });
    v1.delete('/me', { schema: { tags: ['guest'] } }, async (request, reply) => {
      const user = await me(request);
      const { venues: own } = await users.session(user);
      if (own.some((v) => v.role === 'owner')) throw new SentoError('not_allowed_now', 'Hand your venues to another owner first', { venues: own.map((v) => v.name) });
      await bookings.forgetGuest(user);
      await users.forget(user.id);
      await s.cache.drop(`user:${user.id}`);
      return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
    });

    v1.get('/markets', { schema: { tags: ['guest'] } }, async (_request, reply) => {
      void reply.header('cache-control', 'public, max-age=300');
      return s.markets();
    });
    // POST, because where somebody is standing does not belong in a URL that every proxy writes to its log.
    v1.post('/discover', { schema: { tags: ['guest'], body: S.discover } }, async (request) => {
      const query = request.body;
      const [market, user] = await Promise.all([s.market(query.marketId), request.userId ? loadUser(request.userId) : null]);
      const [viewer, now] = [viewerOf(user?.profile ?? null), s.now()];
      const access = alcoholAccess(viewer.birthDate, market, toLocal(now, market.timeZone).date);
      const mine = query.saved ? (user ? await s.saved.list(user.id) : []).map((x) => x.venueId) : null;
      return discoverAround({ market, viewer, query, now }, mine ? () => venues.these(mine, market, query, now) : venues.around(market, query, access, now));
    });
    v1.get('/markets/:id/overview', { schema: { tags: ['guest'], params: z.object({ id: S.id }), querystring: S.overview, description: 'How many places each town has.' } }, async (request) => {
      const [market, user] = await Promise.all([s.market(request.params.id), request.userId ? loadUser(request.userId) : null]);
      return venues.overview(market, request.query.kind, viewerOf(user?.profile ?? null));
    });
    v1.get('/venues/:id', { schema: { tags: ['guest'], params: z.object({ id: S.id }) } }, async (request): Promise<VenuePage> => {
      const venue = await venues.forGuest(request.params.id, request.userId);
      const [market, user] = await Promise.all([s.market(venue.marketId), request.userId ? loadUser(request.userId) : null]);
      return venuePage(venue, market, viewerOf(user?.profile ?? null), s.now());
    });
    v1.get('/venues/:id/floor', { schema: { tags: ['guest'], params: z.object({ id: S.id }), querystring: z.object({ date: S.date }) } },
      async (request) => {
        await venues.forGuest(request.params.id, request.userId);
        return venues.floorDay(request.params.id, request.query.date);
      });
    v1.get('/photos/:id', { schema: { tags: ['guest'], params: z.object({ id: S.id }) } }, async (request, reply) => {
      const { type, bytes } = await s.photos.read(request.params.id);
      // An id never gets another picture, so everybody on the way may keep it for good.
      return reply.headers({ 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable', 'cross-origin-resource-policy': 'cross-origin' }).send(bytes);
    });

    const one = { params: z.object({ id: S.id }) };
    v1.get('/reservations', { schema: { tags: ['guest'] } }, async (request) => bookings.list(await me(request)));
    v1.post('/reservations', { schema: { tags: ['guest'], body: S.hold, description: 'Puts one table on hold while the guest pays.' }, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
      async (request) => {
        const user = await me(request);
        return once(s.dbs.forId(request.body.venueId), user.id, key(request), () => bookings.hold(user, request.body));
      });
    v1.post('/reservations/:id/pay', { schema: { tags: ['guest'], ...one, body: S.pay } }, async (request) => {
      const user = await me(request);
      // Where nobody pays, an address that works is all there is to hold on to.
      const mustConfirm = !user.emailConfirmed && reachesGuests(config) && !await users.excused(user.id);
      return bookings.pay(user, request.params.id, request.body, { mustConfirm });
    });
    v1.post('/reservations/:id/cancel', { schema: { tags: ['guest'], ...one } }, async (request) => bookings.cancel(await me(request), request.params.id));
    v1.post('/reservations/:id/change', { schema: { tags: ['guest'], ...one, body: S.change, description: 'Another table, time or number of people. The deposit comes along.' } }, async (request) => bookings.change(await me(request), request.params.id, request.body));
    v1.post('/reservations/:id/late', { schema: { tags: ['guest'], ...one } }, async (request) => bookings.runningLate(await me(request), request.params.id));
    v1.post('/reservations/:id/way', { schema: { tags: ['guest'], ...one, body: S.way, description: 'They leave now, and are there in so many minutes.' } }, async (request) => bookings.onTheWay(await me(request), request.params.id, request.body.minutes));
    v1.post('/reservations/:id/arrived', { schema: { tags: ['guest'], ...one } }, async (request) => bookings.arrived(await me(request), request.params.id));
    v1.post('/reservations/:id/review', { schema: { tags: ['guest'], ...one, body: S.stars } }, async (request) => bookings.review(await me(request), request.params.id, request.body.stars));
    v1.post('/reservations/:id/invite', { schema: { tags: ['guest'], ...one, description: 'Makes the link for friends, or gives the one there is.' } }, async (request) => bookings.invite(await me(request), request.params.id));
    // Friends have no account. A key that their phone made up says which answer is theirs.
    const joining = { params: z.object({ token: S.token }), headers: z.object({ 'x-friend': S.friend }) };
    v1.get('/join/:token', { schema: { tags: ['guest'], ...joining } }, async (request) => bookings.invitation(request.params.token, request.headers['x-friend']));
    v1.put('/join/:token', { schema: { tags: ['guest'], ...joining, body: S.answer }, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
      async (request) => bookings.answer(request.params.token, request.headers['x-friend'], request.body));
    v1.post('/venues/:id/report', { schema: { tags: ['guest'], ...one, body: S.report, description: 'Something is wrong with a place. Works without an account.' }, config: { rateLimit: { max: 10, timeWindow: '10 minutes', keyGenerator: (r: FastifyRequest) => `report:${addressOf(r)}` } } },
      async (request, reply) => {
        await s.reports.add(request.params.id, request.userId ? await me(request) : null, request.body);
        return reply.code(204).send();
      });
    v1.get('/saved', { schema: { tags: ['guest'], description: 'The places that this guest wants to find again.' } }, async (request) => s.saved.list((await me(request)).id));
    v1.put('/saved/:id', { schema: { tags: ['guest'], ...one, body: S.save, description: 'Keeps a place. With `news` the guest hears about new offers and events there.' } }, async (request, reply) => {
      await s.saved.save(await me(request), request.params.id, request.body.news);
      return reply.code(204).send();
    });
    v1.delete('/saved/:id', { schema: { tags: ['guest'], ...one } }, async (request, reply) => {
      await s.saved.drop(await me(request), request.params.id);
      return reply.code(204).send();
    });
    v1.post('/waitlist', { schema: { tags: ['guest'], body: S.wait } }, async (request, reply) => {
      await bookings.wait(await me(request), request.body);
      return reply.code(204).send();
    });
    v1.get('/notices', { schema: { tags: ['guest'] } }, async (request): Promise<Notice[]> => {
      const user = await me(request);
      const parts = await s.dbs.reachable(await users.regionsOf(user.id), (db) => db.query<Omit<Notice, 'at'> & { at: Date }>(
        `SELECT id, kind, created_at AS at, venue_id AS "venueId", venue_name AS "venueName", reservation_id AS "reservationId", title
           FROM notices WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30`, [user.id]));
      return parts.flatMap((p) => p.rows.map((n) => ({ ...n, at: n.at.toISOString() }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
    });

    // ── The venue ────────────────────────────────────────────────────────────

    const at = { params: z.object({ id: S.id }) };
    const atBooking = { params: z.object({ id: S.id, booking: S.id }) };
    v1.post('/partner/venues', { schema: { tags: ['venue'], body: S.newVenue } }, async (request) => {
      const user = await me(request);
      const { region } = await s.market(request.body.marketId);
      return once(s.dbs.region(region), user.id, key(request), () => partners.create(user, request.body));
    });
    await v1.register(async (scoped) => {
      const venue = scoped.withTypeProvider<ZodTypeProvider>();
      /** Every route below names a venue. Nobody gets past here without a role there. */
      const role = (needed: 'host' | 'manager' | 'owner') => async (request: FastifyRequest) => {
        if (!request.userId) throw new SentoError('unauthorized', 'Sign in first');
        await partners.require(request.userId, (request.params as { id: string }).id, needed);
      };
      const [host, manager, owner] = [{ preHandler: role('host') }, { preHandler: role('manager') }, { preHandler: role('owner') }];

      venue.get('/', { ...host, schema: { tags: ['venue'], ...at } }, async (r) => venues.fresh(s.dbs.forId(r.params.id), r.params.id));
      venue.get('/day', { ...host, schema: { tags: ['venue'], ...at, querystring: z.object({ date: S.date }) } }, async (r) => bookings.day(r.params.id, r.query.date));
      venue.post('/check-in', { ...host, schema: { tags: ['venue'], ...at, body: S.checkIn } }, async (r) => bookings.checkIn(r.params.id, r.body.code));
      venue.post('/reservations/:booking/bill', { ...host, schema: { tags: ['venue'], ...atBooking, body: S.bill } }, async (r) => bookings.closeBill(r.params.id, r.params.booking, r.body.total));
      venue.post('/reservations/:booking/call-off', { ...host, schema: { tags: ['venue'], ...atBooking, description: 'The guest gets everything back, and the table leaves the app for that time.' } }, async (r) => bookings.callOff(r.params.id, r.params.booking));
      venue.post('/reservations/:booking/no-show', { ...host, schema: { tags: ['venue'], ...atBooking } }, async (r) => bookings.noShow(r.params.id, r.params.booking));
      venue.post('/reservations', { ...host, schema: { tags: ['venue'], ...at, body: S.byHand, description: 'A booking by phone or at the door, as the venue writes it down.' } }, async (r) => bookings.writeDown(r.params.id, r.body));
      venue.put('/reservations/:booking', { ...host, schema: { tags: ['venue'], ...atBooking, body: S.byHand, description: 'A booking by phone, when they ring again: this is how it stands now.' } }, async (r) => bookings.rewrite(r.params.id, r.params.booking, r.body));
      venue.post('/reservations/:booking/move', { ...host, schema: { tags: ['venue'], ...atBooking, body: S.elsewhere, description: 'The same guests at the same time, at another table. A guest from the app hears about it.' } }, async (r) => bookings.moveTo(r.params.id, r.params.booking, r.body.tableId));
      venue.delete('/reservations/:booking', { ...host, schema: { tags: ['venue'], ...atBooking, description: 'Lifts a walk-in, phone booking or block.' } }, async (r, reply) => {
        await bookings.free(r.params.id, r.params.booking);
        return reply.code(204).send();
      });
      venue.post('/tables/:table/take', { ...host, schema: { tags: ['venue'], params: z.object({ id: S.id, table: S.id }), body: S.take } },
        async (r) => bookings.take(r.params.id, r.params.table, r.body.date, r.body.service, r.body.source));
      venue.put('/floors', { ...manager, schema: { tags: ['venue'], ...at, body: S.floors } }, async (r) => partners.saveFloors(r.params.id, r.body.floors));
      venue.put('/menu', { ...manager, schema: { tags: ['venue'], ...at, body: S.menu } }, async (r) => partners.saveMenu(r.params.id, r.body.menu));
      venue.put('/offers', { ...manager, schema: { tags: ['venue'], ...at, body: S.offer } }, async (r) => partners.saveOffer(r.params.id, r.body));
      venue.delete('/offers/:offer', { ...manager, schema: { tags: ['venue'], params: z.object({ id: S.id, offer: z.string().max(80) }) } }, async (r) => partners.removeOffer(r.params.id, r.params.offer));
      await venue.register(async (upload) => {
        upload.addContentTypeParser(/^image\//, { parseAs: 'buffer', bodyLimit: PHOTO_BYTES }, (_request, body, done) => done(null, body));
        upload.post('/photos', { ...manager, bodyLimit: PHOTO_BYTES, schema: { tags: ['venue'], description: 'A picture as it is, not inside a form.' }, config: { rateLimit: { max: 40, timeWindow: '1 minute' } } }, async (r) => {
          if (!Buffer.isBuffer(r.body)) throw new SentoError('photo_refused', 'Send a JPEG, PNG or WebP picture');
          return partners.addPhoto((r.params as { id: string }).id, r.body);
        });
      });
      venue.put('/photos', { ...manager, schema: { tags: ['venue'], ...at, body: S.photos } }, async (r) => partners.savePhotos(r.params.id, r.body.photos));
      venue.get('/insights', { ...manager, schema: { tags: ['venue'], ...at } }, async (r) => bookings.insights(r.params.id));
      venue.put('/settings', { ...owner, schema: { tags: ['venue'], ...at, body: S.settings } }, async (r) => partners.saveSettings(r.params.id, r.body));
      venue.put('/days', { ...manager, schema: { tags: ['venue'], ...at, body: S.specialDay, description: 'One day with hours of its own. The answer says how many guests have booked at a time that is not in them.' } }, async (r) => partners.setDay(r.params.id, r.body));
      venue.delete('/days/:date', { ...manager, schema: { tags: ['venue'], params: z.object({ id: S.id, date: S.date }) } }, async (r) => partners.clearDay(r.params.id, r.params.date));
      venue.post('/closed', { ...manager, schema: { tags: ['venue'], ...at, body: S.closure, description: 'Shut for a run of days. Bookings that are there already still stand, and the answer says how many.' } },
        async (r) => partners.closeDays(r.params.id, r.body));
      venue.delete('/closed/:from', { ...manager, schema: { tags: ['venue'], params: z.object({ id: S.id, from: S.date }) } }, async (r) => partners.openDays(r.params.id, r.params.from));
      venue.post('/closed/call-off', { ...manager, schema: { tags: ['venue'], ...at, body: S.closure, description: 'Calls off every booking on these days, which must be closed. The guests get everything back.' } },
        async (r) => ({ calledOff: await bookings.callOffDays(r.params.id, r.body) }));
      venue.get('/members', { ...owner, schema: { tags: ['venue'], ...at } }, async (r) => partners.members(r.params.id));
      // It says whether there is an account with some address, and whose it is. So not often.
      const seldom = { rateLimit: { max: 10, timeWindow: '1 hour', keyGenerator: (r: FastifyRequest) => `members:${r.userId}` } };
      venue.put('/members', { ...owner, config: seldom, schema: { tags: ['venue'], ...at, body: S.member } }, async (r) => {
        await partners.addMember(r.params.id, r.body.email, r.body.role);
        return partners.members(r.params.id);
      });
      venue.delete('/members/:user', { ...owner, schema: { tags: ['venue'], params: z.object({ id: S.id, user: S.id }) } }, async (r) => {
        await partners.removeMember(r.params.id, r.params.user);
        return partners.members(r.params.id);
      });
      venue.get('/statement', { ...owner, schema: { tags: ['venue'], ...at, querystring: S.month, description: 'For the books: every deposit that became the venue’s, by the month of the evening.' } }, async (r) => partners.statement(r.params.id, r.query.month));
      venue.get('/balance', { ...owner, schema: { tags: ['venue'], ...at } }, async (r) => partners.balance(r.params.id));
      venue.post('/payouts', { ...owner, schema: { tags: ['venue'], ...at, description: 'A link to enter bank details with the payment processor, and later to see the payouts there.' } },
        async (r) => partners.payoutLink(r.params.id, await me(r), siteOf(config)));
    }, { prefix: '/partner/venues/:id' });

    live(v1, s, addressOf);

    // ── Whoever runs the site ────────────────────────────────────────────────

    const operator = async (request: FastifyRequest) => {
      if (!(await me(request)).operator) throw new SentoError('forbidden', 'Only for the people who run this site');
    };
    v1.get('/operator/venues', { preHandler: operator, schema: { tags: ['operator'], description: 'New venues that guests cannot see yet.' } }, async () => partners.waiting());
    v1.post('/operator/venues/:id', { preHandler: operator, schema: { tags: ['operator'], params: z.object({ id: S.id }), body: S.verdict } }, async (request) => {
      await partners.decide(request.params.id, request.body.verdict, request.body.reason);
      return partners.waiting();
    });

    v1.get('/operator/numbers', { preHandler: operator, schema: { tags: ['operator'], description: 'How the site is doing, without invented bookings. Counted at most every ten minutes.' } }, async () => s.numbers.read());
    v1.get('/operator/reports', { preHandler: operator, schema: { tags: ['operator'], description: 'Places that somebody said something about, and places that are offline.' } }, async () => s.reports.open());
    const about = { params: z.object({ id: S.id }) };
    v1.post('/operator/reports/:id', { preHandler: operator, schema: { tags: ['operator'], ...about, body: S.judgement } }, async (request) => {
      await s.reports.judge(request.params.id, request.body.verdict, request.body.reason);
      return s.reports.open();
    });
    v1.post('/operator/reports/:id/call-off', { preHandler: operator, schema: { tags: ['operator'], ...about, description: 'Calls off every booking that is still to come, at a place that is offline. The guests get everything back.' } }, async (request) => {
      if (!(await s.reports.open()).some((v) => v.id === request.params.id && v.state === 'offline')) throw new SentoError('not_allowed_now', 'Take the place offline first');
      await bookings.callOffAll(request.params.id);
      return s.reports.open();
    });

    // ── Payments ─────────────────────────────────────────────────────────────

    await v1.register(async (scope) => {
      scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
      scope.post('/webhooks/payments', { schema: { hide: true }, config: { rateLimit: false } }, async (request, reply) => {
        const signature = request.headers['stripe-signature'];
        const event = s.payments.readEvent(request.body as Buffer, typeof signature === 'string' ? signature : undefined);
        const { type, ref, reservationId, amount } = event;
        // The same Stripe account can take payments for other things too. Those are not ours to answer for.
        if (type !== 'ignored' && ref && reservationId && amount && s.dbs.owns(reservationId)) await (type === 'paid' ? bookings.paid(reservationId, ref, amount) : bookings.refundFailed(reservationId, ref, amount));
        return reply.code(204).send();
      });
    });
  }, { prefix: '/v1' });

  return app;
}
