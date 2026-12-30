import { BRAND } from '@sento/core';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from '@prometheus-io/client';

export function makeMetrics() {
  const registry = new Registry();
  registry.setDefaultLabels({ app: BRAND.slug });
  collectDefaultMetrics({ register: registry });
  const registers = [registry];
  return {
    registry,
    http: new Histogram({
      name: 'sento_http_seconds', help: 'Time to answer a request', labelNames: ['method', 'route', 'status'] as const,
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5], registers,
    }),
    holds: new Counter({ name: 'sento_holds_total', help: 'Tables put on hold, lost to a faster guest, or left to expire', labelNames: ['result'] as const, registers }),
    confirmed: new Counter({ name: 'sento_bookings_confirmed_total', help: 'Bookings confirmed', registers }),
    missed: new Counter({ name: 'sento_no_shows_total', help: 'Guests who did not come', registers }),
    broken: new Counter({ name: 'sento_browser_problems_total', help: 'Times a page broke in somebody\'s browser', registers }),
    live: new Gauge({ name: 'sento_live_connections', help: 'Open live-update connections', registers }),
    outbox: new Gauge({ name: 'sento_outbox_waiting', help: 'Live events not sent yet', labelNames: ['region'] as const, registers }),
    jobs: new Counter({ name: 'sento_jobs_total', help: 'Background jobs by outcome', labelNames: ['kind', 'result'] as const, registers }),
  };
}
export type Metrics = ReturnType<typeof makeMetrics>;
