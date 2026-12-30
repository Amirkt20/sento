import type { SiteSettings } from '@sento/core';

/** Filled in before the first screen appears. The preview keeps these: no accounts, no money, nothing from outside. */
export const settings: SiteSettings = { google: null, stripe: null, waysToPay: null, realMoney: false, mail: false, push: null, mapTiles: null, addresses: false, company: null, contact: null };

export async function loadSettings(base: string): Promise<void> {
  const response = await fetch(`${base}/v1/settings`);
  if (!response.ok) throw new Error(`settings: ${response.status}`);
  Object.assign(settings, await response.json());
}
