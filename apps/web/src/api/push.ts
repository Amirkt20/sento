import type { PushDevice, RealWorld } from '@sento/core';
import { settings } from './settings.ts';

// Notifications while the app is closed. The browser asks its owner once, so we
// only ask when somebody pressed a button that says so.

export type Side = 'guest' | 'venue';
type Choice = Pick<PushDevice, Side> & { at: number; who: string | null };
const STORE = 'sento.notify';
/** Browsers change their address by themselves now and then, so we hear it again this often. */
const AGAIN = 12 * 3600_000;

function chosen(): Choice {
  const nothing = { guest: false, venue: false, at: 0, who: null };
  try {
    return { ...nothing, ...JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Choice> };
  } catch {
    return nothing; // storage is switched off
  }
}
function remember(choice: Choice): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(choice));
  } catch { /* then we ask again next time */ }
}

/** `home`: an iPhone or iPad, where this only works for an app on the home screen. */
export function ability(): 'yes' | 'home' | 'no' {
  if (!settings.push) return 'no';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'yes';
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'home' : 'no';
}
export const isOn = (side: Side): boolean => ability() === 'yes' && Notification.permission === 'granted' && chosen()[side];
export const isBlocked = (): boolean => ability() === 'yes' && Notification.permission === 'denied';

const bytes = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

/** Tells the server where this browser can be reached, and about what. */
async function introduce(real: RealWorld, { guest, venue, who }: Omit<Choice, 'at'>): Promise<void> {
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  const key = bytes(settings.push!);
  let mine = await pushManager.getSubscription();
  const before = mine?.options.applicationServerKey;
  if (mine && before && new Uint8Array(before).join() !== key.join()) {
    await mine.unsubscribe(); // made for another key, so nothing would arrive
    mine = null;
  }
  mine ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = mine.toJSON();
  await real.saveDevice({ endpoint: endpoint!, p256dh: keys!.p256dh!, auth: keys!.auth!, guest, venue });
  remember({ guest, venue, who, at: Date.now() });
}

/** Has to run straight from a press on a button. False when they, or their browser, said no. */
export async function turnOn(real: RealWorld, side: Side): Promise<boolean> {
  if (await Notification.requestPermission() !== 'granted') return false;
  await introduce(real, { ...chosen(), [side]: true });
  return true;
}
export const turnOff = (real: RealWorld, side: Side): Promise<void> => introduce(real, { ...chosen(), [side]: false });

/** When somebody opens the app or signs in. If the last person never signed out, this browser is no longer theirs. */
export async function keepUp(real: RealWorld, who: string): Promise<void> {
  const choice = chosen();
  if (!choice.guest && !choice.venue) return remember({ ...choice, who });
  if (ability() === 'yes' && Notification.permission === 'granted' && (choice.who !== who || Date.now() - choice.at > AGAIN)) await introduce(real, { ...choice, who });
}

/** Before somebody signs out: whoever is next on this device should not read about them. */
export async function forget(real: RealWorld): Promise<void> {
  const choice = chosen();
  if (!choice.guest && !choice.venue) return;
  await introduce(real, { guest: false, venue: false, who: null });
  await unsubscribe();
}

/** Only on this side, for when the server has forgotten them already. */
export async function unsubscribe(): Promise<void> {
  if (ability() !== 'yes') return;
  remember({ guest: false, venue: false, who: null, at: 0 });
  await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe();
}
