/**
 * Lets the app itself open without internet, from the next time on. Only for people who have something to see then.
 * It waits until the page is done, because it fetches the parts of the app that this page did not need.
 */
export function keepApp(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  setTimeout(() => void (async () => {
    await navigator.serviceWorker.register('/sw.js');
    (await navigator.serviceWorker.ready).active?.postMessage('keep');
  })().catch(() => {}), 4000); // blocked, or a private window: the app works all the same
}
