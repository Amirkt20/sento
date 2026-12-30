import { SentoError, type Problem } from '@sento/core';

// What breaks on somebody's phone, nobody else sees. So the page says it itself: briefly, a few
// times at most, and without the secrets that some addresses hold.

let send: ((problem: Problem) => void) | null = null;
const told = new Set<string>();
const MOST = 5;

const withoutSecrets = (text: string) => text.replace(/\/(join|reset)\/[^\s/:)?#]+/g, '/$1/…');

export function report(what: unknown): void {
  // An answer that says no is not something that broke, and the server knows about it.
  if (!send || told.size >= MOST || !(what instanceof Error) || what instanceof SentoError) return;
  const message = `${what.name}: ${what.message}`.slice(0, 300);
  if (told.has(message)) return;
  told.add(message);
  send({ message, stack: withoutSecrets(what.stack ?? '').slice(0, 3000), path: withoutSecrets(location.pathname).slice(0, 200) });
}

/** From here on, for everything that nobody caught. Extensions break things too, and those are not ours. */
export function watchForProblems(to: (problem: Problem) => void): void {
  send = to;
  addEventListener('error', (e) => e.filename.startsWith(location.origin) && report(e.error));
  addEventListener('unhandledrejection', (e) => e.reason instanceof Error && e.reason.stack?.includes(location.origin) && report(e.reason));
}
