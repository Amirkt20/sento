/** Whether the phone is set to move less. */
export const calm = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How a list gets to where it should be. */
export const glide = (): ScrollBehavior => (calm() ? 'auto' : 'smooth');
