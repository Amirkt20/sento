import type { Market } from '@sento/core';

/** Where we are open. The next country is a row here and, when it is large, a database of its own. */
export const MARKETS: Market[] = [
  {
    id: 'nl', name: 'the Netherlands', country: 'NL', timeZone: 'Europe/Amsterdam', currency: 'EUR', region: 'eu',
    center: { lat: 52.155, lng: 5.387 }, drinkingAge: 18,
  },
];

export const marketById = (id: string): Market => {
  const market = MARKETS.find((c) => c.id === id);
  if (!market) throw new Error(`Unknown market: ${id}`);
  return market;
};
