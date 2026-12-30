// Sento as an app of its own: an icon between the other apps, and no browser around it. The app stores are for later.

/** Chrome and its relatives say when a site can go on this device. We keep that until somebody presses our own button. */
interface InstallEvent extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let ready: InstallEvent | null = null;
const listeners = new Set<() => void>();
const became = (event: InstallEvent | null) => {
  ready = event;
  for (const tell of listeners) tell();
};

/** Before the first screen, because the browser says it only once. */
export function watchForInstall(): void {
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    became(event as InstallEvent);
  });
  addEventListener('appinstalled', () => became(null));
}

export const isApple = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Opened from its own icon. */
export const isInstalled = (): boolean => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

/** `share`: an iPhone or iPad, where people do it themselves in the share menu. Null when it is there already, or when this browser cannot. */
export function wayToInstall(): 'button' | 'share' | null {
  if (isInstalled()) return null;
  if (ready) return 'button';
  return isApple() ? 'share' : null;
}
export const onInstallChange = (tell: () => void): (() => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** Has to run straight from a press on a button. The browser asks once more itself, and takes one answer. */
export async function install(): Promise<boolean> {
  const event = ready;
  if (!event) return false;
  const { outcome } = await event.prompt();
  became(null);
  return outcome === 'accepted';
}

/** The tablet of a venue gets an app of its own, which opens on the floor. */
export function dressForVenues(): void {
  const point = (rel: string, href: string) => document.querySelector(`link[rel="${rel}"]`)?.setAttribute('href', href);
  point('manifest', '/venue.webmanifest');
  point('icon', '/icon-venue.svg');
  point('apple-touch-icon', '/apple-touch-icon-venue.png');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#2a1030');
}
