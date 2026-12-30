import type { SiteSettings } from '@sento/core';
import { isLost } from './connection.ts';
import { keep, kept } from './kept.ts';

/** Filled in before the first screen appears. The preview keeps these: no accounts, no money, nothing from outside. */
export const settings: SiteSettings = { google: null, stripe: null, waysToPay: null, realMoney: false, mail: false, push: null, mapTiles: null, addresses: false, company: null, contact: null };

/** Without an answer the ones of last time do, so that the app opens without internet. */
export async function loadSettings(base: string): Promise<void> {
  const old = kept<SiteSettings>('settings')?.what;
  try {
    const response = await fetch(`${base}/v1/settings`, { signal: AbortSignal.timeout(!old ? 10_000 : isLost() ? 500 : 3000) });
    if (!response.ok) throw new Error(`settings: ${response.status}`);
    Object.assign(settings, await response.json());
    keep('settings', settings);
  } catch (error) {
    if (!old) throw error;
    Object.assign(settings, old);
  }
}
