import { SentoError, type Market } from '@sento/core';
import { Bookings } from './bookings.ts';
import { Cache, Channels } from './cache.ts';
import type { Config } from './config.ts';
import { Databases } from './db.ts';
import { makeMetrics } from './metrics.ts';
import { Numbers } from './numbers.ts';
import { Partners } from './partners.ts';
import { makePayments, type PaymentProvider } from './payments.ts';
import { Photos } from './photos.ts';
import { Push } from './push.ts';
import { Reports } from './reports.ts';
import { Saved } from './saved.ts';
import { sharedInMemory, sharedInRedis } from './shared.ts';
import { Users } from './users.ts';
import { Venues } from './venues.ts';

/** Everything the API and the worker are made of, wired together once. */
export function makeServices(config: Config, options: { payments?: PaymentProvider; now?: () => number; carrier?: typeof fetch } = {}) {
  const now = options.now ?? Date.now;
  const dbs = new Databases(config);
  const shared = config.REDIS_URL ? sharedInRedis(config.REDIS_URL) : sharedInMemory();
  const cache = new Cache(shared);
  const channels = new Channels(shared);
  const metrics = makeMetrics();
  const payments = options.payments ?? makePayments(config);

  const markets = () => cache.get<Market[]>('markets', { shared: 300, local: 300, grace: 300 }, async () => {
    const { rows } = await dbs.directory.query<{ id: string; name: string; country: string; time_zone: string; currency: string; region: string; lat: number; lng: number; drinking_age: number | null }>(
      'SELECT * FROM markets ORDER BY id');
    return rows.map((r) => ({ id: r.id, name: r.name, country: r.country, timeZone: r.time_zone, currency: r.currency, region: r.region, center: { lat: r.lat, lng: r.lng }, drinkingAge: r.drinking_age }));
  });
  const market = async (id: string): Promise<Market> => {
    const found = (await markets()).find((c) => c.id === id);
    if (!found) throw new SentoError('not_found', 'No such market');
    return found;
  };

  const venues = new Venues(dbs, cache, now);
  const users = new Users(dbs, config, markets);
  const bookings = new Bookings({ dbs, venues, payments, config, market, joinRegion: (user, region) => users.joinRegion(user, region), metrics, now });
  const photos = new Photos(dbs);
  const push = new Push(dbs, config, options.carrier);
  const reports = new Reports({ dbs, venues, joinRegion: (user, region) => users.joinRegion(user, region), now });
  const saved = new Saved({ dbs, venues, market, regionsOf: (user) => users.regionsOf(user), joinRegion: (user, region) => users.joinRegion(user, region), now });
  const numbers = new Numbers({ dbs, cache, markets, now, trial: config.SAMPLE_VENUES });
  const partners = new Partners({ dbs, venues, photos, users, payments, saved, market, now });

  return {
    config, now, dbs, shared, cache, channels, metrics, payments, markets, market, venues, users, bookings, partners, photos, push, reports, saved, numbers,
    /** Call once before serving, so the first requests find a warm connection. */
    async ready(): Promise<void> {
      await shared.start();
      await cache.listen(channels);
    },
    async close(): Promise<void> {
      shared.close();
      await dbs.close();
    },
  };
}
export type Services = ReturnType<typeof makeServices>;
