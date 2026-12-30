import { z } from 'zod';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { SentoError } from '@sento/core';
import type { Services } from './services.ts';
import { channelFor } from './tx.ts';

const HEARTBEAT = 25_000;
/** Long enough to be cheap, short enough that a closed account or a removed colleague soon stops hearing things. */
const LONGEST = 10 * 60_000;
const MAX_WAITING_BYTES = 64 * 1024;
/** At the same time. Somebody has a few devices with a few pages open; behind one address can be a whole mobile network. */
const MOST = { person: 30, address: 1000 };

/**
 * Live updates as server-sent events. They only say what changed; the app then
 * asks for the new state, so a missed or repeated event does no harm.
 */
export function live(app: FastifyInstance, s: Services, addressOf: (request: FastifyRequest) => string): void {
  const open = new Set<() => void>();
  const lines = new Map<string, number>();
  const endAll = () => {
    for (const end of open) end();
  };
  app.addHook('preClose', async () => endAll());
  // Events may have been missed. Apps reconnect, and ask for everything again when they do.
  s.channels.onLost(endAll);

  app.withTypeProvider<ZodTypeProvider>().get('/live', {
    schema: { tags: ['guest'], querystring: z.object({ venues: z.string().max(2000).default('') }), description: 'Server-sent events for these venues and for the person asking.' },
  }, async (request, reply) => {
    if (!s.channels.connected) return reply.code(503).header('retry-after', '5').send({ error: { code: 'server', message: 'Live updates are away for a moment', data: {} } });
    const [who, most] = request.userId ? [request.userId, MOST.person] : [addressOf(request), MOST.address];
    if ((lines.get(who) ?? 0) >= most) throw new SentoError('rate_limited', 'Too many pages open at once');
    const ids = request.query.venues.split(',').filter((id) => /^[a-z]+_[a-zA-Z0-9_-]+$/.test(id)).slice(0, 25);
    const channels = ids.map(channelFor.venue);
    if (request.userId) {
      channels.push(channelFor.user(request.userId));
      // Events with a guest's name in them only go to people who work at that venue.
      const staff = await s.dbs.reachable(await s.users.regionsOf(request.userId), (db) => db.query<{ venue_id: string }>(
        'SELECT venue_id FROM venue_members WHERE user_id = $1 AND venue_id = ANY($2)', [request.userId, ids]));
      channels.push(...staff.flatMap((r) => r.rows.map((m) => channelFor.staff(m.venue_id))));
    }

    reply.hijack();
    const { raw } = reply;
    // Close the connection with the stream. Left open and idle, it would hold up every restart.
    raw.shouldKeepAlive = false;
    for (const [name, value] of Object.entries(reply.getHeaders())) if (value !== undefined) raw.setHeader(name, value);
    raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
    raw.write(`retry: 2000\n\n: hello ${s.now()}\n\n`);

    let stop: () => void = () => {};
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      open.delete(end);
      const left = lines.get(who)! - 1;
      if (left) lines.set(who, left);
      else lines.delete(who);
      stop();
      clearInterval(beat);
      clearTimeout(limit);
      s.metrics.live.dec();
      raw.end();
    };
    const send = (message: string) => {
      raw.write(`data: ${message}\n\n`);
      // Somebody who left the network without saying so. Do not collect events for them.
      if (raw.writableLength > MAX_WAITING_BYTES) return raw.destroy();
      // What this person may hear has changed. They reconnect at once, and are checked again.
      if (message.includes('"type":"session"')) end();
    };
    const beat = setInterval(() => raw.write(': still here\n\n'), HEARTBEAT);
    // Spread out, so a restart is not followed by everyone reconnecting in the same second, again and again.
    const limit = setTimeout(end, LONGEST * (0.8 + Math.random() * 0.4));
    open.add(end);
    lines.set(who, (lines.get(who) ?? 0) + 1);
    s.metrics.live.inc();
    raw.on('close', end);
    raw.on('error', end);
    stop = await s.channels.subscribe(channels, send);
    if (over) stop();
  });
}
