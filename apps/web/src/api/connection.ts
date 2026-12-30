import { useSyncExternalStore } from 'react';

// Whether the server can be heard, and if not, how old the things on the screen are.

let last = Date.now();
/** The script beside the page opened it because the server did not answer. */
let lost: number | null = typeof document === 'object' && document.documentElement.dataset.kept !== undefined ? last : null;
const watching = new Set<() => void>();
const tell = () => watching.forEach((fn) => fn());

/** Something came from the server, if only a sign of life. */
export function heard(): void {
  last = Date.now();
  if (lost === null) return;
  lost = null;
  tell();
}

/** No answer. `at` is from when the thing is that they see instead. */
export function missed(at = last): void {
  if (lost !== null && lost <= at) return;
  lost = at;
  tell();
}

export const isLost = (): boolean => lost !== null;
export const onConnection = (fn: () => void): (() => void) => (watching.add(fn), () => void watching.delete(fn));
/** Null while all is well. */
export const useLost = (): number | null => useSyncExternalStore(onConnection, () => lost);
