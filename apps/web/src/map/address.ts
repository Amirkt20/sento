import type { LatLng } from '@sento/core';

export interface Address {
  id: string;
  /** "Vrijthof 47" */
  street: string;
  /** "6211LE Maastricht" */
  rest: string;
  at: LatLng;
}

let enabled = false;
/** The address service of the Dutch land registry: free, no key, every address in the country. Off in the preview, which may not talk to other sites. */
export const setAddresses = (on: boolean) => { enabled = on; };
export const hasAddresses = () => enabled;

const SERVICE = 'https://api.pdok.nl/bzk/locatieserver/search/v3_1/free';

/** Nothing when the service cannot be reached: towns and postcodes still work without it. */
export async function findAddresses(text: string, signal: AbortSignal): Promise<Address[]> {
  if (!enabled || text.trim().length < 4) return [];
  const query = new URLSearchParams({ q: text, rows: '5', fq: 'type:(adres OR weg)', fl: 'id,weergavenaam,centroide_ll' });
  try {
    const r = await fetch(`${SERVICE}?${query}`, { signal });
    if (!r.ok) return [];
    const { response } = await r.json() as { response?: { docs?: { id?: string; weergavenaam?: string; centroide_ll?: string }[] } };
    return (response?.docs ?? []).flatMap((d) => {
      const point = /POINT\(([\d.]+) ([\d.]+)\)/.exec(d.centroide_ll ?? '');
      if (!d.id || !d.weergavenaam || !point) return [];
      const [street, ...rest] = d.weergavenaam.split(', ');
      return [{ id: d.id, street: street!, rest: rest.join(', '), at: { lat: Number(point[2]), lng: Number(point[1]) } }];
    });
  } catch {
    return [];
  }
}
