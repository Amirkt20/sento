import type { Shared } from './shared.ts';

export interface Keep {
  /** Seconds where every server can read it. 0 keeps it out of there. */
  shared: number;
  /** Seconds in this process, where reading it back costs nothing. */
  local: number;
  /** Seconds after that in which an old copy may still be served, while a new one is fetched behind it. */
  grace?: number;
}

interface Copy {
  value: unknown;
  until: number;
  graceUntil: number;
}

const MOST_COPIES = 20_000;
const DROPS = 'cache:drop';

/**
 * Copies of things Postgres knows, in this process and in Redis. Losing Redis
 * makes the app slower, never wrong: every read falls back to the database.
 */
export class Cache {
  private readonly local = new Map<string, Copy>();
  private readonly loading = new Map<string, { work: Promise<unknown> }>();

  constructor(private readonly shared: Shared, private readonly prefix = 'c:') {}

  async get<T>(key: string, keep: Keep, load: () => Promise<T>): Promise<T> {
    return (await this.many<T>([key], keep, async () => new Map([[key, await load()]]))).get(key) as T;
  }

  /** Many at once. Whatever nobody has yet is loaded together, with one call. */
  async many<T>(keys: readonly string[], keep: Keep, load: (missing: string[]) => Promise<Map<string, T>>): Promise<Map<string, T>> {
    const now = Date.now();
    const out = new Map<string, T>();
    const cold: string[] = [];
    const waiting: Promise<unknown>[] = [];
    for (const key of keys) {
      const hit = this.local.get(key);
      if (hit && hit.until > now) {
        out.set(key, hit.value as T);
        continue;
      }
      const old = hit && hit.graceUntil > now;
      if (old) out.set(key, hit.value as T);
      // A hundred requests for one cold key become one query.
      const running = this.loading.get(key);
      if (!running) cold.push(key);
      else if (!old) waiting.push(running.work.then((value) => out.set(key, value as T)));
    }
    if (cold.length) {
      const fresh = this.fetch(cold, keep, load);
      for (const [key, work] of fresh) {
        if (!out.has(key)) waiting.push(work.then((value) => out.set(key, value)));
        work.catch(() => { /* whoever waits for it hears about it; the next request tries again */ });
      }
    }
    await Promise.all(waiting);
    return out;
  }

  private fetch<T>(keys: string[], keep: Keep, load: (missing: string[]) => Promise<Map<string, T>>): Map<string, Promise<T>> {
    const tickets = new Map<string, { work: Promise<T> }>();
    const batch = (async () => {
      const found = new Map<string, T>();
      if (keep.shared && this.shared.redis) {
        const stored = await this.shared.get(keys.map((k) => this.prefix + k)).catch(() => []);
        stored.forEach((text, i) => text !== null && found.set(keys[i]!, JSON.parse(text) as T));
      }
      const missing = keys.filter((k) => !found.has(k));
      if (missing.length) for (const [key, value] of await load(missing)) found.set(key, value);
      // Dropped while it was loading, so it may already be out of date. Good enough for this one answer, not to keep.
      const kept = keys.filter((k) => this.loading.get(k) === tickets.get(k) && found.has(k));
      const until = Date.now() + keep.local * 1000;
      for (const key of kept) {
        this.local.delete(key);
        this.local.set(key, { value: found.get(key), until, graceUntil: until + (keep.grace ?? 0) * 1000 });
      }
      // A Map remembers the order things came in, so the first ones are the oldest.
      if (this.local.size > MOST_COPIES) for (const old of [...this.local.keys()].slice(0, MOST_COPIES / 10)) this.local.delete(old);
      const news = kept.filter((k) => missing.includes(k));
      if (keep.shared && this.shared.redis && news.length) {
        void this.shared.set(news.map((k) => [this.prefix + k, JSON.stringify(found.get(k))] as const), keep.shared).catch(() => {});
      }
      return found;
    })().finally(() => {
      for (const key of keys) if (this.loading.get(key) === tickets.get(key)) this.loading.delete(key);
    });
    for (const key of keys) {
      const ticket = { work: batch.then((found) => found.get(key) as T) };
      tickets.set(key, ticket);
      this.loading.set(key, ticket);
    }
    return new Map([...tickets].map(([key, t]) => [key, t.work]));
  }

  /** Goes up whenever a venue's bookings change, so a copy of its floor can never outlive a change. */
  async version(key: string): Promise<string | null> {
    return this.shared.get([`${this.prefix}v:${key}`]).then(([v]) => v ?? '0', () => null);
  }

  async bump(key: string): Promise<void> {
    await this.shared.count(`${this.prefix}v:${key}`, 7 * 86_400);
  }

  /** Call after the change is committed. Every server forgets, not just this one. */
  async drop(...keys: string[]): Promise<void> {
    this.forget(keys);
    await this.shared.drop(keys.map((k) => this.prefix + k)).catch(() => {});
    await this.shared.publish(DROPS, JSON.stringify(keys)).catch(() => {});
  }

  private forget(keys: readonly string[]): void {
    for (const k of keys) {
      this.local.delete(k);
      this.loading.delete(k);
    }
  }

  /** Hear what other servers drop. */
  async listen(channels: Channels): Promise<void> {
    // Drops go unheard while the connection is away, and nobody knows which.
    channels.onLost(() => this.local.clear());
    await channels.subscribe([DROPS], (message) => this.forget(JSON.parse(message) as string[]));
  }
}

type Listener = (message: string) => void;

/** One listening connection per process, for every phone connected to it. */
export class Channels {
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly lost = new Set<() => void>();

  constructor(private readonly shared: Shared) {
    shared.onMessage((channel, message) => {
      for (const l of this.listeners.get(channel) ?? []) l(message);
    });
    shared.onLost(() => {
      for (const tell of this.lost) tell();
    });
    // Also covers whoever asked while the connection was away. Subscribing twice does no harm.
    shared.onReady(() => {
      if (this.listeners.size) shared.subscribe([...this.listeners.keys()]).catch(() => { /* gone again; the next `ready` tries again */ });
    });
  }

  get connected(): boolean {
    return this.shared.connected;
  }

  /** Called when the connection drops. Whatever was said while it was away is gone, so listeners have to start over. */
  onLost(tell: () => void): void {
    this.lost.add(tell);
  }

  async publish(channel: string, event: unknown): Promise<void> {
    await this.shared.publish(channel, JSON.stringify(event));
  }

  async subscribe(channels: string[], listener: Listener): Promise<() => void> {
    const fresh: string[] = [];
    for (const c of channels) {
      let set = this.listeners.get(c);
      if (!set) {
        this.listeners.set(c, (set = new Set()));
        fresh.push(c);
      }
      set.add(listener);
    }
    if (fresh.length) await this.shared.subscribe(fresh).catch(() => { /* `ready` above asks again */ });
    return () => {
      const empty: string[] = [];
      for (const c of channels) {
        const set = this.listeners.get(c);
        set?.delete(listener);
        if (set?.size === 0) {
          this.listeners.delete(c);
          empty.push(c);
        }
      }
      if (empty.length) void this.shared.unsubscribe(empty).catch(() => {});
    };
  }

  get size(): number {
    let n = 0;
    for (const s of this.listeners.values()) n += s.size;
    return n;
  }
}
