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

const SERVICE = 'https://api.pdok.nl/bzk/locatieserver/search/v3_1';

interface Found {
  id?: string;
  weergavenaam?: string;
  centroide_ll?: string;
}
async function ask(what: string, query: Record<string, string>, signal?: AbortSignal): Promise<Found[]> {
  const r = await fetch(`${SERVICE}/${what}?${new URLSearchParams(query)}`, signal ? { signal } : {});
  if (!r.ok) return [];
  const { response } = await r.json() as { response?: { docs?: Found[] } };
  return response?.docs ?? [];
}

/** Streets and addresses that start with what somebody has typed so far. Nothing when the service cannot be reached: towns and postcodes still work without it. */
export async function findAddresses(text: string, signal: AbortSignal): Promise<Address[]> {
  if (!enabled || text.trim().length < 3) return [];
  try {
    // Only streets have an `openbareruimte_id`. To the service the exits of a motorway are roads too.
    const found = await ask('suggest', { q: text, rows: '20', fq: 'type:(adres OR weg) AND openbareruimte_id:*', fl: 'id,weergavenaam,centroide_ll' }, signal);
    return found.flatMap((d) => {
      const point = /POINT\(([\d.]+) ([\d.]+)\)/.exec(d.centroide_ll ?? '');
      if (!d.id || !d.weergavenaam || !point) return [];
      const [street, ...rest] = d.weergavenaam.split(', ');
      return [{ id: d.id, street: street!, rest: rest.join(', '), at: { lat: Number(point[2]), lng: Number(point[1]) } }];
    });
  } catch {
    return [];
  }
}

export interface Door {
  street: string;
  postcode: string;
}
/** The parts of "Vrijthof 47" and "6211LD Maastricht". Null for a street without a number. */
export const doorOf = ({ street, rest }: Pick<Address, 'street' | 'rest'>): Door | null => {
  const postcode = /^\d{4} ?[A-Z]{2}\b/.exec(rest)?.[0];
  return postcode ? { street, postcode: postcode.replace(/ ?([A-Z]{2})$/, ' $1') } : null;
};

/** The door nearest to a point. Only for a place that lists itself: where a guest lives is nobody's business. */
export async function doorAt({ lat, lng }: LatLng): Promise<Door | null> {
  if (!enabled) return null;
  try {
    const [d] = await ask('reverse', { lat: String(lat), lon: String(lng), type: 'adres', distance: '60', rows: '1', fl: 'id,weergavenaam' });
    const [street, ...rest] = (d?.weergavenaam ?? '').split(', ');
    return doorOf({ street: street!, rest: rest.join(', ') });
  } catch {
    return null;
  }
}
