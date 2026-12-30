import { SentoError } from './contracts.ts';
import type { Contact, Venue } from './types.ts';

/** What a phone number is like in a country: the digits in front of it from abroad, and how many follow after the first zero. */
const PHONES: Record<string, { dial: string; digits: number }> = { NL: { dial: '31', digits: 9 } };

/** "6211ld" becomes "6211 LD". Null when it cannot be a postcode there. */
export function postcodeOf(text: string, country: string): string | null {
  const code = text.trim().toUpperCase().replace(/\s+/g, ' ');
  if (country !== 'NL') return code || null;
  const m = /^([1-9]\d{3}) ?([A-Z]{2})$/.exec(code);
  return m && `${m[1]} ${m[2]}`;
}

/** The number as a phone dials it from anywhere: "+31433211234". Null when it cannot be a number. */
export function dialOf(text: string, country: string): string | null {
  const number = text.replace('(0)', '').replace(/[\s().\-/]/g, '').replace(/^00/, '+');
  const here = PHONES[country];
  if (here) {
    const m = new RegExp(`^(?:0|\\+${here.dial})([1-9]\\d{${here.digits - 1}})$`).exec(number);
    if (m) return `+${here.dial}${m[1]}`;
    if (number.startsWith(`+${here.dial}`)) return null;
  }
  return /^\+[1-9]\d{7,14}$/.test(number) ? number : null;
}

/** With https:// in front when somebody leaves that out. Null when it is not a website. */
export function websiteOf(text: string): string | null {
  const address = text.trim();
  try {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`);
    return /\.[a-z]{2,}$/i.test(url.hostname) && !url.username ? url.href : null;
  } catch {
    return null;
  }
}

/** As we keep it. Everybody has a street, a postcode and a phone, and not everybody a website. */
export function tidyContact(c: Contact, country: string): Contact {
  const [street, phone] = [c.street, c.phone].map((x) => x.trim().replace(/\s+/g, ' ')) as [string, string];
  const [postcode, website] = [postcodeOf(c.postcode, country), c.website.trim() ? websiteOf(c.website) : ''];
  const wrong = street.length < 3 ? 'street' : postcode === null ? 'postcode' : dialOf(phone, country) === null ? 'phone' : website === null ? 'website' : null;
  if (wrong) throw new SentoError('invalid', 'That cannot be right', { field: wrong });
  return { street, postcode: postcode!, phone, website: website! };
}

/** What a guest takes along about a place, with a booking or an invitation. */
export type PlaceInfo = Pick<Venue, 'name' | 'area' | 'town' | 'kind' | 'look' | 'location' | 'contact' | 'marketId'>;
export const placeInfo = ({ name, area, town, kind, look, location, contact, marketId }: Venue): PlaceInfo => ({ name, area, town, kind, look, location, marketId, ...(contact ? { contact } : {}) });

type Somewhere = Pick<Venue, 'area' | 'town' | 'location'> & { contact?: Contact | null | undefined };

/** "Vrijthof 47, 6211 LD Maastricht", and without an address the neighbourhood. */
export const addressOf = ({ contact, area, town }: Omit<Somewhere, 'location'>): string =>
  (contact ? `${contact.street}, ${contact.postcode} ${town}` : [area, town].filter(Boolean).join(', '));

/** A map with the way there, from wherever the phone is. */
export const routeTo = (v: Somewhere): string =>
  `https://www.google.com/maps/dir/?api=1&destination=${v.contact ? encodeURIComponent(addressOf(v)) : `${v.location.lat},${v.location.lng}`}`;
