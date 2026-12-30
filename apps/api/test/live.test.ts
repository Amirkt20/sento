import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FloorDay, LiveEvent } from '@sento/core';
import { evening, FRIDAY, makeOwner, makeWorld, type Person, type World } from './world.ts';

let w: World;
let base: string;
beforeAll(async () => {
  w = await makeWorld();
  base = await w.app.listen({ host: '127.0.0.1', port: 0 });
  w.worker.start();
});
afterAll(async () => {
  await w.worker.stop();
  await w.close();
});

/** Listens the way the app does, and collects what it hears. */
async function listen(who: Person | null, venues: string[]) {
  const stop = new AbortController();
  const events: LiveEvent[] = [];
  let ended = false;
  const response = await fetch(`${base}/v1/live?venues=${venues.join(',')}`, { signal: stop.signal, headers: who ? { authorization: `Bearer ${who.token}` } : {} });
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  void (async () => {
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) break;
      buffer += value;
      const parts = buffer.split('\n\n');
      buffer = parts.pop()!;
      for (const p of parts) if (p.startsWith('data: ')) events.push(JSON.parse(p.slice(6)) as LiveEvent);
    }
    ended = true;
  })();
  await new Promise((done) => setTimeout(done, 80));
  return { events, kinds: () => events.map((e) => e.type), stop: () => stop.abort(), ended: () => ended, type: response.headers.get('content-type') };
}
const settle = () => new Promise((done) => setTimeout(done, 400));

describe('live updates', () => {
  it('go to a few open pages of one person, and not to hundreds', async () => {
    const [guest, other] = [await w.join(), await w.join()];
    const all = await Promise.all(Array.from({ length: 30 }, () => listen(guest, [])));
    const status = async (who: Person) => {
      const stop = new AbortController();
      const { status: is } = await fetch(`${base}/v1/live`, { signal: stop.signal, headers: { authorization: `Bearer ${who.token}` } });
      stop.abort();
      return is;
    };
    expect(await status(guest)).toBe(429);
    expect(await status(other)).toBe(200);
    all[0]!.stop();
    await expect.poll(() => status(guest)).toBe(200);
    for (const l of all) l.stop();
  });

  it('reach everyone looking at the venue, with a name only for the people who work there', async () => {
    const [guest, watcher, owner] = [await w.join('Noor'), await w.join(), await makeOwner(w)];
    const [me, other, staff, elsewhere] = await Promise.all([listen(guest, []), listen(watcher, ['eu_rookrund']), listen(owner, ['eu_rookrund']), listen(watcher, ['us_cinderhall'])]);
    expect(other.type).toBe('text/event-stream');
    await w.book(guest);
    await settle();
    expect(other.kinds()).toContain('floor');
    expect(other.kinds()).not.toContain('booked');
    expect(JSON.stringify(other.events)).not.toContain('Noor');
    expect(staff.events).toContainEqual({ type: 'booked', venueId: 'eu_rookrund', guestName: 'Noor', party: 2, startsAt: evening('19:00'), tableLabel: expect.any(String) });
    expect(me.kinds()).toEqual(expect.arrayContaining(['bookings', 'notice']));
    expect(elsewhere.events).toEqual([]);
    for (const l of [me, other, staff, elsewhere]) l.stop();
  });

  it('never announce a change that a guest cannot see yet', async () => {
    const watcher = await w.join();
    const floor = async () => (await watcher.call<FloorDay>('GET', `/venues/eu_rookrund/floor?date=${FRIDAY}`)).body.claims.length;
    await floor(); // the old plan is now in the cache
    const live = await listen(watcher, ['eu_rookrund']);
    const before = await floor();
    let seen: number | null = null;
    const looked = (async () => {
      while (!live.events.some((e) => e.type === 'floor')) await new Promise((done) => setTimeout(done, 2));
      seen = await floor();
    })();
    await w.hold(await w.join(), { startsAt: evening('21:30') });
    await looked;
    expect(seen).toBe(before + 1);
    live.stop();
  });

  it('end when somebody’s access changes, so it is checked again', async () => {
    const [owner, host] = [await makeOwner(w), await makeOwner(w, 'eu_rookrund', 'host')];
    const live = await listen(host, ['eu_rookrund']);
    await owner.call('DELETE', `/partner/venues/eu_rookrund/members/${host.id}`);
    await settle();
    expect(live.kinds()).toEqual(['session']);
    expect(live.ended()).toBe(true);
    const again = await listen(host, ['eu_rookrund']);
    await w.book(await w.join('Quiet Name'), { startsAt: evening('17:30', '2027-01-11') });
    await settle();
    expect(JSON.stringify(again.events)).not.toContain('Quiet Name');
    again.stop();
  });
});
