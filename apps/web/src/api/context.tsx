import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { isLost, onConnection } from './connection.ts';
import { SentoError, type DiscoverQuery, type LiveEvent, type Market, type SentoApi, type Session, type VenueKind } from '@sento/core';

const Api = createContext<SentoApi | null>(null);

export function ApiProvider({ api, children }: { api: SentoApi; children: ReactNode }) {
  const client = useMemo(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 20_000,
        refetchOnWindowFocus: true,
        // Ask also when the browser thinks that there is no network: some things are kept, and it is often wrong.
        networkMode: 'always',
        // Retrying a refusal only repeats it; a dropped connection is worth another go.
        retry: (count, error) => count < 2 && (!(error instanceof SentoError) || error.code === 'offline' || error.code === 'server'),
      },
      // Without this a button pressed in a tunnel would wait in silence, and fire minutes later.
      mutations: { networkMode: 'always' },
    },
  }), []);
  return (
    <Api.Provider value={api}>
      <QueryClientProvider client={client}><LiveUpdates /><AfterSilence />{children}</QueryClientProvider>
    </Api.Provider>
  );
}

export function useApi(): SentoApi {
  const api = useContext(Api);
  if (!api) throw new Error('ApiProvider is missing');
  return api;
}

interface Watch {
  ids: Map<string, number>;
  notify: Set<() => void>;
  listeners: Set<(e: LiveEvent) => void>;
}
const watched = new WeakMap<SentoApi, Watch>();
function watchList(api: SentoApi) {
  let w = watched.get(api);
  if (!w) watched.set(api, (w = { ids: new Map(), notify: new Set(), listeners: new Set() }));
  return w;
}

/** Keep one live connection per app, covering every venue some screen is looking at. */
function LiveUpdates() {
  const api = useApi();
  const client = useQueryClient();
  const list = watchList(api);
  const key = useSyncExternalStore(
    (fn) => (list.notify.add(fn), () => list.notify.delete(fn)),
    () => [...list.ids.keys()].sort().join(','),
  );
  useEffect(() => api.subscribe(key ? key.split(',') : [], (event) => {
    const refresh = (...queryKey: unknown[]) => client.invalidateQueries({ queryKey });
    for (const listener of list.listeners) listener(event);
    if (event.type === 'floor') {
      void refresh('floor', event.venueId);
      void refresh('day', event.venueId);
      void refresh('discover');
    } else if (event.type === 'venue') {
      void refresh('venue', event.venueId);
      void refresh('admin', event.venueId);
      void refresh('floor', event.venueId);
      void refresh('day', event.venueId);
      void refresh('discover');
    } else if (event.type === 'bookings') void refresh('reservations');
    else if (event.type === 'notice') void refresh('notices');
    else if (event.type === 'session') void client.invalidateQueries();
  }), [api, client, key, list]);
  return null;
}

/** Back again after a while without internet: everything on the screen may have changed. */
function AfterSilence() {
  const client = useQueryClient();
  useEffect(() => {
    let before = isLost();
    return onConnection(() => {
      if (before && !isLost()) void client.invalidateQueries();
      before = isLost();
    });
  }, [client]);
  return null;
}

/** Hear live events directly, for the few things that need more than a refresh. */
export function useLive(listener: (e: LiveEvent) => void): void {
  const api = useApi();
  const latest = useRef(listener);
  latest.current = listener;
  useEffect(() => {
    const { listeners } = watchList(api);
    const call = (e: LiveEvent) => latest.current(e);
    listeners.add(call);
    return () => void listeners.delete(call);
  }, [api]);
}

export function useWatchVenue(id: string | null | undefined): void {
  const api = useApi();
  useEffect(() => {
    if (!id) return;
    const w = watchList(api);
    w.ids.set(id, (w.ids.get(id) ?? 0) + 1);
    w.notify.forEach((fn) => fn());
    return () => {
      const n = (w.ids.get(id) ?? 1) - 1;
      if (n <= 0) w.ids.delete(id);
      else w.ids.set(id, n);
      w.notify.forEach((fn) => fn());
    };
  }, [api, id]);
}

export const useMarkets = () => {
  const api = useApi();
  return useQuery({ queryKey: ['markets'], queryFn: () => api.markets(), staleTime: Infinity });
};
export function useMarket(id: string | undefined): Market | undefined {
  return useMarkets().data?.find((c) => c.id === id);
}
export const useSession = () => {
  const api = useApi();
  return useQuery({ queryKey: ['session'], queryFn: () => api.session(), staleTime: Infinity });
};
export const useDiscover = (query: DiscoverQuery) => {
  const api = useApi();
  return useQuery({ queryKey: ['discover', query], queryFn: () => api.discover(query), placeholderData: (previous) => previous });
};
export const useOverview = (marketId: string, kind: VenueKind, wanted: boolean) => {
  const api = useApi();
  return useQuery({ queryKey: ['overview', marketId, kind], queryFn: () => api.overview(marketId, kind), staleTime: 300_000, enabled: wanted });
};
export const useVenue = (id: string) => {
  const api = useApi();
  useWatchVenue(id);
  return useQuery({ queryKey: ['venue', id], queryFn: () => api.venue(id) });
};
export const useFloorDay = (id: string, date: string) => {
  const api = useApi();
  return useQuery({ queryKey: ['floor', id, date], queryFn: () => api.floorDay(id, date), placeholderData: (previous) => previous });
};
export const useReservations = () => {
  const api = useApi();
  return useQuery({ queryKey: ['reservations'], queryFn: () => api.reservations() });
};
/** Friends answer from their own phones, so look again now and then. */
export const useInvitation = (token: string) => {
  const api = useApi();
  return useQuery({ queryKey: ['invitation', token], queryFn: () => api.invitation(token), refetchInterval: 20_000 });
};
export const useNotices = () => {
  const api = useApi();
  return useQuery({ queryKey: ['notices'], queryFn: () => api.notices() });
};
export const useVenueAdmin = (id: string) => {
  const api = useApi();
  useWatchVenue(id);
  return useQuery({ queryKey: ['admin', id], queryFn: () => api.venueAdmin(id) });
};
export const useVenueDay = (id: string, date: string) => {
  const api = useApi();
  return useQuery({ queryKey: ['day', id, date], queryFn: () => api.venueDay(id, date), placeholderData: (previous) => previous });
};
export const useInsights = (id: string) => {
  const api = useApi();
  return useQuery({ queryKey: ['insights', id], queryFn: () => api.insights(id), staleTime: 300_000 });
};

/** Run an API call that changes something, then refresh what it touched. */
export function useAction<In, Out>(run: (api: SentoApi, input: In) => Promise<Out>, touches: string[] = []): UseMutationResult<Out, Error, In> {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: In) => run(api, input),
    onSettled: () => Promise.all(touches.map((k) => client.invalidateQueries({ queryKey: [k] }))),
  });
}

export function useSessionAction<In>(run: (api: SentoApi, input: In) => Promise<Session>): UseMutationResult<Session, Error, In> {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: In) => run(api, input),
    onSuccess: (session) => {
      client.setQueryData(['session'], session);
      void client.invalidateQueries({ queryKey: ['discover'] });
      void client.invalidateQueries({ queryKey: ['venue'] });
      void client.invalidateQueries({ queryKey: ['reservations'] });
    },
  });
}

/** The server's clock, ticking once a second while something on screen counts down. */
export function useNow(everyMs = 1000): number {
  const api = useApi();
  return useSyncExternalStore(
    (fn) => {
      const timer = setInterval(fn, everyMs);
      return () => clearInterval(timer);
    },
    () => Math.floor(api.now() / everyMs) * everyMs,
  );
}
