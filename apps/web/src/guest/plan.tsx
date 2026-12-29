import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { addDays, minutesOf, toLocal, type Market, type VenueKind } from '@sento/core';
import { useApi } from '../api/context.tsx';

/** When the guest wants to go and with how many. Every screen reads the same answer. */
export interface Plan {
  kind: VenueKind;
  date: string;
  time: string;
  party: number;
}

interface PlanValue extends Plan {
  market: Market;
  today: string;
  set: (patch: Partial<Plan>) => void;
}

export const toLocalDay = (at: number | string, market: Pick<Market, 'timeZone'>): string => toLocal(at, market.timeZone).date;

const PlanContext = createContext<PlanValue | null>(null);

const round = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${minutes % 60 < 30 ? '00' : '30'}`;

/** Tonight if there is still time to get ready, otherwise tomorrow. */
export function sensibleTime(now: number, market: Market, kind: VenueKind): Pick<Plan, 'date' | 'time'> {
  const local = toLocal(now, market.timeZone);
  const usual = kind === 'bar' ? 21 * 60 : 19 * 60 + 30;
  const latest = kind === 'bar' ? 22 * 60 + 30 : 20 * 60 + 30;
  const soonest = minutesOf(local.time) + 60;
  if (soonest <= usual) return { date: local.date, time: round(usual) };
  const next = Math.ceil(soonest / 30) * 30;
  return next <= latest ? { date: local.date, time: round(next) } : { date: addDays(local.date, 1), time: round(usual) };
}

export function PlanProvider({ market, children }: { market: Market; children: ReactNode }) {
  const api = useApi();
  const [plan, setPlan] = useState<Plan>(() => ({ kind: 'restaurant', party: 2, ...sensibleTime(api.now(), market, 'restaurant') }));
  const today = toLocal(api.now(), market.timeZone).date;
  const value = useMemo<PlanValue>(() => ({
    ...plan, market, today,
    // A date that slipped into the past (the page stayed open overnight) moves up to today.
    date: plan.date < today ? today : plan.date,
    set: (patch) => setPlan((p) => ({ ...p, ...patch })),
  }), [plan, market, today]);
  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

export function usePlan(): PlanValue {
  const v = useContext(PlanContext);
  if (!v) throw new Error('PlanProvider is missing');
  return v;
}
