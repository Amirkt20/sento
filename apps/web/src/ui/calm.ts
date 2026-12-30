/** Whether the phone is set to move less. */
export const calm = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How a list gets to where it should be. */
export const glide = (): ScrollBehavior => (calm() ? 'auto' : 'smooth');

/** Brings something into view, clear of the bar at the bottom and never past its own top. Scrolls the app's own list only, not the page around it. */
export function reveal(what: Element | null | undefined): void {
  const list = what?.closest('.scroller');
  if (!what || !list) return;
  const [a, b] = [what.getBoundingClientRect(), list.getBoundingClientRect()];
  const [above, below] = [a.top - b.top - 20, a.bottom - b.bottom + 120];
  const by = above < 0 ? above : Math.max(0, Math.min(above, below));
  if (by !== 0) list.scrollBy({ top: by, behavior: glide() });
}
