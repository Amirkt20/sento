import { Redis } from 'ioredis';

/**
 * What servers have to tell each other: short-lived copies, counts, and news.
 * With several servers that is Redis. One server on its own needs nothing but
 * its own memory, so a small site can do without.
 */
export interface Shared {
  /** The connection itself, for libraries that want one. Null when everything is in this process. */
  readonly redis: Redis | null;
  readonly connected: boolean;
  get(keys: readonly string[]): Promise<(string | null)[]>;
  set(entries: readonly (readonly [key: string, value: string])[], seconds: number): Promise<void>;
  drop(keys: readonly string[]): Promise<void>;
  /** Adds one and says how many there are now. Starts from zero again some seconds after the first. */
  count(key: string, seconds: number): Promise<number>;
  publish(channel: string, message: string): Promise<void>;
  subscribe(channels: readonly string[]): Promise<void>;
  unsubscribe(channels: readonly string[]): Promise<void>;
  onMessage(tell: (channel: string, message: string) => void): void;
  /** The connection dropped. Whatever was said while it is away will not be heard. */
  onLost(tell: () => void): void;
  onReady(tell: () => void): void;
  ping(): Promise<unknown>;
  /** Resolves when connected, or after three seconds whatever happened. */
  start(): Promise<void>;
  /** Forgets everything. For tests. */
  clear(): Promise<void>;
  close(): void;
}

/**
 * When Redis is away, a command fails at once instead of waiting for it to come
 * back, so a request loses a moment and not its patience. ioredis reconnects by itself.
 */
function connect(url: string): Redis {
  const redis = new Redis(url, {
    enableOfflineQueue: false, maxRetriesPerRequest: 0, connectTimeout: 3000, commandTimeout: 1000,
    retryStrategy: (times) => Math.min(times * 200, 3000),
  });
  redis.on('error', () => { /* /readyz reports it */ });
  return redis;
}

export function sharedInRedis(url: string): Shared {
  const redis = connect(url);
  // A connection that listens can do nothing else, so there are two.
  const listener = connect(url);
  const up = (r: Redis) => (r.status === 'ready' ? Promise.resolve() : new Promise<void>((done) => r.once('ready', () => done())));
  return {
    redis,
    get connected() {
      return listener.status === 'ready';
    },
    get: async (keys) => (keys.length ? redis.mget(...keys) : []),
    set: async (entries, seconds) => {
      const all = redis.pipeline();
      for (const [key, value] of entries) all.set(key, value, 'EX', seconds);
      await all.exec();
    },
    drop: async (keys) => void (keys.length && await redis.del(...keys)),
    count: async (key, seconds) => {
      const done = await redis.multi().incr(key).expire(key, seconds, 'NX').exec();
      return Number(done?.[0]?.[1] ?? 0);
    },
    publish: async (channel, message) => void await redis.publish(channel, message),
    subscribe: async (channels) => void (channels.length && await listener.subscribe(...channels)),
    unsubscribe: async (channels) => void (channels.length && await listener.unsubscribe(...channels)),
    onMessage: (tell) => void listener.on('message', tell),
    onLost: (tell) => void listener.on('close', tell),
    onReady: (tell) => void listener.on('ready', tell),
    ping: () => redis.ping(),
    start: () => Promise.race([Promise.all([up(redis), up(listener)]).then(() => {}), new Promise<void>((done) => setTimeout(done, 3000).unref())]),
    clear: async () => void await redis.flushdb(),
    close: () => {
      redis.disconnect();
      listener.disconnect();
    },
  };
}

export function sharedInMemory(): Shared {
  const kept = new Map<string, { value: string; until: number }>();
  const heard = new Set<string>();
  const tellers: ((channel: string, message: string) => void)[] = [];
  const read = (key: string) => {
    const found = kept.get(key);
    if (!found || found.until > Date.now()) return found;
    kept.delete(key);
    return undefined;
  };
  const sweep = setInterval(() => {
    for (const key of [...kept.keys()]) read(key);
  }, 60_000);
  sweep.unref();
  return {
    redis: null,
    connected: true,
    get: async (keys) => keys.map((k) => read(k)?.value ?? null),
    set: async (entries, seconds) => {
      for (const [key, value] of entries) kept.set(key, { value, until: Date.now() + seconds * 1000 });
    },
    drop: async (keys) => {
      for (const key of keys) kept.delete(key);
    },
    count: async (key, seconds) => {
      const now = read(key);
      const next = Number(now?.value ?? 0) + 1;
      kept.set(key, { value: String(next), until: now?.until ?? Date.now() + seconds * 1000 });
      return next;
    },
    publish: async (channel, message) => {
      if (heard.has(channel)) for (const tell of tellers) tell(channel, message);
    },
    subscribe: async (channels) => {
      for (const c of channels) heard.add(c);
    },
    unsubscribe: async (channels) => {
      for (const c of channels) heard.delete(c);
    },
    onMessage: (tell) => void tellers.push(tell),
    onLost: () => { /* nothing to lose */ },
    onReady: () => {},
    ping: async () => 'PONG',
    start: async () => {},
    clear: async () => kept.clear(),
    close: () => clearInterval(sweep),
  };
}
