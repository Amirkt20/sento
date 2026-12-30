import {
  MINUTE, SentoError, type ErrorCode, type GuestReservation, type LiveEvent, type Market, type SentoApi, type Session, type VenueDay,
} from '@sento/core';
import { heard, isLost, missed } from './connection.ts';
import { dropKept, keep, kept, tidyKept } from './kept.ts';
import { forget, keepUp, unsubscribe } from './push.ts';
import { keepApp } from './shell.ts';

// The same `SentoApi` the demo implements, spoken over HTTP.

interface Options {
  /** Where the API lives. Empty means the same address as this page. */
  base?: string;
  /** Lets the bank ask the guest to approve a payment. Comes with the card form. */
  approve?: (clientSecret: string) => Promise<void>;
}

/** Ids start with their region. When only the body names one, say it in a header too, so the front door can send the request to the right place. */
const toRegionOf = (id: string) => ({ 'x-region': id.split('_')[0]! });

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** How long somebody looks at nothing before they get what this browser still knows. */
const PATIENCE = 4000;
/** The server says something every 25 seconds. After this long the line is dead, even if the browser has not noticed. */
const SILENCE = 40_000;

/** What this page has had an answer to, so there is something on the screen. */
const answered = new Set<string>();
/** The newest answer, or without a connection the last one that this browser has seen. */
async function remembered<T>(name: string, ask: () => Promise<T>): Promise<T> {
  const old = kept<T>(name);
  const fresh = ask().then((what) => (answered.add(name), keep(name, what), { what }));
  if (!old) return (await fresh).what;
  fresh.catch(() => {});
  try {
    // Only right after opening is there a hurry. When the answer comes after all, `heard` makes every screen ask again.
    const first = await (answered.has(name) ? fresh : Promise.race([fresh, pause(isLost() ? PATIENCE / 8 : PATIENCE)]));
    if (first) return (first as { what: T }).what;
  } catch (error) {
    if (!isLost()) {
      dropKept((x) => x === name); // refused, so it is not theirs any more
      throw error;
    }
  }
  missed(old.at);
  return old.what;
}
/** The evening of today or, after midnight, of yesterday. Not the ones that somebody only looks up. */
const isNow = (date: string): boolean => [0, 24 * 3600_000].some((ago) => new Date(Date.now() - ago).toLocaleDateString('sv') === date);

/** A friend with a link has no account. A key that never leaves this phone, except to us, says which answer is theirs. */
const friends = new Map<string, string>();
function friendKey(token: string): Record<string, string> {
  let key = friends.get(token);
  try {
    key ??= localStorage.getItem(`sento.friend.${token}`) ?? undefined;
  } catch { /* blocked: it lasts as long as the page does */ }
  if (!key) {
    key = crypto.randomUUID();
    try {
      localStorage.setItem(`sento.friend.${token}`, key);
    } catch { /* as above */ }
  }
  friends.set(token, key);
  return { 'x-friend': key };
}

export function httpApi({ base = '', approve }: Options = {}): SentoApi {
  /** Kept in memory only. After a reload the refresh cookie, which scripts cannot read, gets a new one. */
  let token: string | null = null;
  let skew = 0;
  let bestTrip = Infinity;
  let refreshing: Promise<Session | null> | null = null;
  /** Who the live connection is open for: undefined until we have asked, null for nobody. */
  let who: string | null | undefined;
  const reopen = new Set<() => void>();
  /** The page opened without internet, with somebody from memory. We have to ask who it is before anything else. */
  let unsure = false;
  tidyKept();
  // The browser says that the network came or went. It is sometimes wrong, so open the live connection again and see.
  for (const change of ['offline', 'online']) {
    addEventListener(change, () => {
      for (const again of [...reopen]) again();
    });
  }

  /** What somebody may hear depends on who they are, so signing in or out opens a new live connection. */
  const became = (session: Session | null): Session | null => {
    const id = session?.userId ?? null;
    unsure = false;
    const before = kept<Session | null>('session')?.what?.userId;
    if (before && before !== id) dropKept((name) => name !== 'settings' && name !== 'markets'); // the rest is about somebody else
    if (session) keep('session', session);
    if (id !== who) {
      who = id;
      if (id) {
        void keepUp(self.real!, id).catch(() => {}); // it is no disaster if this waits until tomorrow
        keepApp();
      }
      for (const again of [...reopen]) again();
    }
    return session;
  };

  const learnClock = (sent: number, response: Response) => {
    const server = Number(response.headers.get('server-time'));
    const trip = Date.now() - sent;
    // The quickest answer says the most about the time at the other end.
    if (!server || trip > bestTrip * 1.5) return;
    bestTrip = Math.min(bestTrip, trip);
    skew = server + trip / 2 - Date.now();
  };

  async function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const sent = Date.now();
    let response: Response;
    try {
      response = await fetch(`${base}/v1${path}`, {
        method, credentials: 'include', signal: AbortSignal.timeout(isLost() ? 8000 : 25_000),
        headers: {
          ...(body === undefined ? {} : { 'content-type': body instanceof Blob ? body.type : 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
        },
        ...(body === undefined ? {} : { body: body instanceof Blob ? body : JSON.stringify(body) }),
      });
    } catch {
      missed();
      throw new SentoError('offline', 'The server did not answer');
    }
    // Not our server but the one in front of it, which cannot reach ours.
    if ([502, 503, 504].includes(response.status) && !response.headers.get('content-type')?.includes('json')) {
      missed();
      throw new SentoError('offline', 'The server is away');
    }
    heard();
    learnClock(sent, response);
    return response;
  }

  async function read<T>(response: Response): Promise<T> {
    if (response.status === 204) return undefined as T;
    const body = await response.json().catch(() => null) as (T & { error?: { code: ErrorCode; message: string; data: Record<string, unknown> } }) | null;
    if (!response.ok) throw new SentoError(body?.error?.code ?? 'server', body?.error?.message, body?.error?.data);
    return body as T;
  }

  /** Swaps the cookie for a fresh access token. Many requests may need one at once; they share a single swap. */
  function refresh(): Promise<Session | null> {
    refreshing ??= (async () => {
      try {
        const answer = await read<{ session: Session; accessToken: string } | undefined>(await send('POST', '/auth/refresh'));
        token = answer?.accessToken ?? null;
        return became(answer?.session ?? null);
      } catch (error) {
        if (error instanceof SentoError && error.code === 'unauthorized') {
          token = null;
          return became(null);
        }
        throw error;
      } finally {
        refreshing = null;
      }
    })();
    return refreshing;
  }

  /** Like `send`, but an access token that has run out is renewed on the way. */
  async function sendSigned(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response> {
    if (unsure) await refresh();
    const response = await send(method, path, body, headers);
    return response.status === 401 && token && await refresh() ? send(method, path, body, headers) : response;
  }

  const call = async <T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> =>
    read<T>(await sendSigned(method, path, body, headers));

  /** For requests that must happen once. If the answer gets lost, asking again with the same key returns the first answer. */
  async function callOnce<T>(path: string, body: unknown, region: Record<string, string>): Promise<T> {
    const headers = { 'idempotency-key': crypto.randomUUID(), ...region };
    for (let attempt = 1; ; attempt++) {
      try {
        return await call<T>('POST', path, body, headers);
      } catch (error) {
        if (attempt === 3 || !(error instanceof SentoError) || error.code !== 'offline') throw error;
        await pause(400 * attempt);
      }
    }
  }

  const start = async (answer: Promise<{ session: Session; accessToken: string }>): Promise<Session> => {
    const { session, accessToken } = await answer;
    token = accessToken;
    became(session);
    return session;
  };
  const leave = async (goodbye: Promise<void>): Promise<void> => {
    await goodbye;
    token = null;
    became(null);
  };
  /** Signing out does not wait for a browser that takes its time over this. */
  const quiet = () => Promise.race([forget(self.real!).catch(() => {}), new Promise((done) => setTimeout(done, 3000))]);
  const venue = (id: string, path = '') => `/partner/venues/${id}${path}`;
  /** This is how somebody's account stands from now on. */
  const now = (session: Session): Session => (keep('session', session), session);

  let known: Market[] = [];
  const markets = async (): Promise<Market[]> => (known = await remembered('markets', () => call<Market[]>('GET', '/markets')));
  const ofMarket = async (id: string): Promise<Record<string, string>> => {
    const market = (known.length ? known : await markets()).find((c) => c.id === id);
    return market ? { 'x-region': market.region } : {};
  };

  const self: SentoApi = {
    mode: 'live',
    now: () => Date.now() + skew,
    markets,
    photoUrl: (photo) => `${base}/v1/photos/${photo.id}`,

    session: async () => {
      const session = await remembered('session', () => (token ? call<Session>('GET', '/me') : refresh()));
      if (session && !token) unsure = true;
      return session;
    },
    signUp: (input) => start(call('POST', '/auth/signup', input)),
    signIn: (input) => start(call('POST', '/auth/signin', input)),
    signInWithGoogle: (idToken) => start(call('POST', '/auth/google', { idToken })),
    signOut: async () => (await quiet(), leave(call('POST', '/auth/signout'))),
    saveProfile: async ({ email: _fixed, ...patch }) => now(await call('PATCH', '/me', patch)),
    deleteAccount: async () => {
      await leave(call('DELETE', '/me'));
      void unsubscribe().catch(() => {});
    },

    discover: async (query) => call('POST', '/discover', query, await ofMarket(query.marketId)),
    overview: async (marketId, kind) => call('GET', `/markets/${marketId}/overview?kind=${kind}`, undefined, await ofMarket(marketId)),
    venue: (id) => call('GET', `/venues/${id}`),
    floorDay: (id, date) => call('GET', `/venues/${id}/floor?date=${date}`),

    hold: (input) => callOnce('/reservations', input, toRegionOf(input.venueId)),
    pay: async (id, input = {}) => {
      const { reservation, clientSecret } = await call<{ reservation: GuestReservation; clientSecret?: string }>('POST', `/reservations/${id}/pay`, input);
      if (!clientSecret) return reservation;
      await approve?.(clientSecret);
      // The bank tells the server, not us. That usually takes a second.
      const until = Date.now() + MINUTE;
      while (Date.now() < until) {
        const now = (await call<GuestReservation[]>('GET', '/reservations')).find((r) => r.id === id);
        if (now?.status === 'confirmed') return now;
        if (!now || now.status !== 'held') throw new SentoError('hold_expired');
        await pause(1000);
      }
      throw new SentoError('payment_failed', 'The bank did not confirm the payment');
    },
    cancel: (id) => call('POST', `/reservations/${id}/cancel`),
    change: (id, input) => call('POST', `/reservations/${id}/change`, input),
    runningLate: (id) => call('POST', `/reservations/${id}/late`),
    onTheWay: (id, minutes) => call('POST', `/reservations/${id}/way`, { minutes }),
    arrived: (id) => call('POST', `/reservations/${id}/arrived`),
    review: (id, stars) => call('POST', `/reservations/${id}/review`, { stars }),
    reservations: () => remembered('reservations', () => call('GET', '/reservations')),
    joinWaitlist: (input) => call('POST', '/waitlist', input, toRegionOf(input.venueId)),
    notices: () => call('GET', '/notices'),
    saved: () => call('GET', '/saved'),
    savePlace: (id, news) => call('PUT', `/saved/${id}`, { news }),
    dropPlace: (id) => call('DELETE', `/saved/${id}`),
    invite: (id) => call('POST', `/reservations/${id}/invite`),
    invitation: (link) => call('GET', `/join/${encodeURIComponent(link)}`, undefined, friendKey(link)),
    answer: (link, answer) => call('PUT', `/join/${encodeURIComponent(link)}`, answer, friendKey(link)),

    createVenue: async (input) => callOnce('/partner/venues', input, await ofMarket(input.marketId)),
    venueAdmin: (id) => remembered(`venue.${id}`, () => call('GET', venue(id))),
    venueDay: (id, date) => {
      const ask = () => call<VenueDay>('GET', venue(id, `/day?date=${date}`));
      return isNow(date) ? remembered(`day.${id}.${date}`, ask) : ask();
    },
    checkIn: (id, code) => call('POST', venue(id, '/check-in'), { code }),
    closeBill: (id, reservation, total) => call('POST', venue(id, `/reservations/${reservation}/bill`), { total }),
    callOff: (id, reservation) => call('POST', venue(id, `/reservations/${reservation}/call-off`)),
    markNoShow: (id, reservation) => call('POST', venue(id, `/reservations/${reservation}/no-show`)),
    takeTable: (id, table, date, service, source) => call('POST', venue(id, `/tables/${table}/take`), { date, service, source }),
    writeDown: (id, booking, reservation) => (reservation ? call('PUT', venue(id, `/reservations/${reservation}`), booking) : call('POST', venue(id, '/reservations'), booking)),
    moveTo: (id, reservation, tableId) => call('POST', venue(id, `/reservations/${reservation}/move`), { tableId }),
    freeTable: (id, reservation) => call('DELETE', venue(id, `/reservations/${reservation}`)),
    saveFloors: (id, floors) => call('PUT', venue(id, '/floors'), { floors }),
    saveMenu: (id, menu) => call('PUT', venue(id, '/menu'), { menu }),
    saveOffer: (id, offer) => call('PUT', venue(id, '/offers'), offer),
    removeOffer: (id, offer) => call('DELETE', venue(id, `/offers/${encodeURIComponent(offer)}`)),
    saveSettings: (id, settings) => call('PUT', venue(id, '/settings'), settings),
    setDay: (id, day) => call('PUT', venue(id, '/days'), day),
    clearDay: (id, date) => call('DELETE', venue(id, `/days/${date}`)),
    closeDays: (id, days) => call('POST', venue(id, '/closed'), days),
    openDays: (id, from) => call('DELETE', venue(id, `/closed/${from}`)),
    callOffDays: (id, days) => call('POST', venue(id, '/closed/call-off'), days),
    uploadPhoto: (id, picture) => call('POST', venue(id, '/photos'), picture),
    savePhotos: (id, photos) => call('PUT', venue(id, '/photos'), { photos: photos.map((p) => p.id) }),
    insights: (id) => call('GET', venue(id, '/insights')),

    subscribe: (venueIds, listener) => {
      const stop = new AbortController();
      void follow(venueIds, listener, stop.signal);
      return () => stop.abort();
    },

    real: {
      members: (id) => call('GET', venue(id, '/members')),
      addMember: (id, email, role) => call('PUT', venue(id, '/members'), { email, role }),
      removeMember: (id, user) => call('DELETE', venue(id, `/members/${user}`)),
      balance: (id) => call('GET', venue(id, '/balance')),
      statement: (id, month) => call('GET', venue(id, `/statement?month=${month}`)),
      payoutLink: (id) => call('POST', venue(id, '/payouts')),
      saveDevice: (device) => call('PUT', '/me/device', device),
      sendCode: (input) => call('POST', '/me/email/code', input),
      confirmEmail: async (code) => now(await call('POST', '/me/email', { code })),
      exportData: async () => (await sendSigned('GET', '/me/export')).blob(),
      forgotPassword: (email) => call('POST', '/auth/forgot', { email }),
      resetPassword: (link, password) => start(call('POST', '/auth/reset', { token: link, password })),
      newVenues: () => call('GET', '/operator/venues'),
      numbers: () => call('GET', '/operator/numbers'),
      review: (id, verdict, reason) => call('POST', `/operator/venues/${id}`, { verdict, reason }),
      report: (id, input) => call('POST', `/venues/${id}/report`, input),
      reported: () => call('GET', '/operator/reports'),
      judge: (id, verdict, reason) => call('POST', `/operator/reports/${id}`, { verdict, reason }),
      callOffAll: (id) => call('POST', `/operator/reports/${id}/call-off`),
    },
  };

  return self;

  /**
   * Listens for live events and never gives up. `fetch` instead of EventSource,
   * because EventSource cannot send the access token anywhere but in the URL.
   */
  async function follow(venueIds: string[], listener: (e: LiveEvent) => void, stopped: AbortSignal): Promise<void> {
    let failures = 0;
    let first = true;
    while (!stopped.aborted) {
      const restart = new AbortController();
      const again = () => restart.abort();
      reopen.add(again);
      const signal = AbortSignal.any([stopped, restart.signal]);
      try {
        if (who === undefined) {
          // The page has only just opened and is still asking who this is, or it opened without internet.
          if (unsure) await refresh().catch(() => {});
          if (who === undefined) await rest(5000, signal);
        } else {
          await listen(venueIds, signal, () => {
            // Whatever happened while we were not listening, ask for everything again.
            if (!first) listener({ type: 'session' });
            first = false;
            failures = 0;
          }, listener);
        }
      } catch {
        if (!signal.aborted) failures++;
      }
      reopen.delete(again);
      if (!signal.aborted) await rest(Math.min(30_000, 1000 * 2 ** failures) * (0.5 + Math.random() / 2), stopped);
    }
  }

  async function listen(venueIds: string[], signal: AbortSignal, opened: () => void, listener: (e: LiveEvent) => void): Promise<void> {
    const dead = new AbortController();
    const giveUp = () => (missed(), dead.abort());
    let timer = setTimeout(giveUp, SILENCE / 4); // it opens at once, or something is wrong
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(giveUp, SILENCE);
      heard();
    };
    try {
      const response = await fetch(`${base}/v1/live?venues=${venueIds.join(',')}`, { signal: AbortSignal.any([signal, dead.signal]), headers: token ? { authorization: `Bearer ${token}` } : {} }).catch((error: unknown) => {
        if (!signal.aborted) missed();
        throw error;
      });
      if (response.status === 401 && token) await refresh();
      if (!response.ok || !response.body) throw new Error(String(response.status));
      alive();
      opened();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let waiting = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        alive();
        waiting += value;
        const parts = waiting.split('\n\n');
        waiting = parts.pop()!;
        for (const p of parts) if (p.startsWith('data: ')) listener(JSON.parse(p.slice(6)) as LiveEvent);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Waits, but not while somebody is looking: coming back to the app or to the network ends the wait. */
  function rest(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((done) => {
      const over = () => {
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', seen);
        removeEventListener('online', over);
        signal.removeEventListener('abort', over);
        done();
      };
      const seen = () => document.visibilityState === 'visible' && over();
      const timer = setTimeout(over, ms);
      document.addEventListener('visibilitychange', seen);
      addEventListener('online', over);
      signal.addEventListener('abort', over);
    });
  }
}
