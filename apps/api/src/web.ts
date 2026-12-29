import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import files from '@fastify/static';
import type { FastifyInstance, FastifyReply } from 'fastify';

/** What the page may load and from where. The same list as at the edge: a test compares it with infra/terraform/modules/edge. */
export const PAGE_POLICY = [
  "default-src 'self'",
  "script-src 'self' https://js.stripe.com https://*.js.stripe.com https://accounts.google.com/gsi/client",
  "frame-src https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://accounts.google.com/gsi/",
  "connect-src 'self' https://api.stripe.com https://accounts.google.com/gsi/ https://api.pdok.nl",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob: https://*.stripe.com https://service.pdok.nl",
  "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

const PAGE_HEADERS = {
  'content-security-policy': PAGE_POLICY,
  'permissions-policy': 'geolocation=(self), payment=(self "https://js.stripe.com"), camera=(), microphone=()',
  // Google's sign-in opens a window of its own and has to hear back from it.
  'cross-origin-opener-policy': 'same-origin-allow-popups',
  'cross-origin-resource-policy': 'same-origin',
};

/**
 * The web app, served by the API itself. For a site that is one program and one
 * database. On a large one the same files stand on a CDN and this stays off.
 */
export async function web(app: FastifyInstance, folder: string, { samples }: { samples: boolean }): Promise<(url: string, accept: string | undefined, reply: FastifyReply) => boolean> {
  const root = resolve(folder);
  // Nobody should find an invented restaurant with a search engine.
  const headers = { ...PAGE_HEADERS, ...(samples ? { 'x-robots-tag': 'noindex' } : {}) };
  await app.register(files, {
    root, wildcard: false, preCompressed: true, cacheControl: false, index: false,
    setHeaders: (reply, path) => {
      const name = path.slice(root.length);
      // Names in there change with their content. The map is only drawn again once in a long while.
      void reply.header('cache-control', name.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : name.startsWith('/map/') ? 'public, max-age=86400' : 'no-cache');
      void reply.header('content-security-policy', PAGE_POLICY);
      // Stripe's payment form shows our letters, and fetches them from its own page.
      if (name.endsWith('.woff2')) void reply.header('access-control-allow-origin', '*');
    },
  });
  const page = readFileSync(resolve(root, 'index.html'));
  const tag = `"${createHash('sha256').update(page).digest('base64url').slice(0, 16)}"`;
  // One page, many addresses: /booking/eu_..., /venue-app and so on. The app reads the address itself.
  return (url, accept, reply) => {
    const path = url.split('?')[0]!;
    if (path.startsWith('/v1/') || path.split('/').pop()!.includes('.') || !(accept ?? '').includes('text/html')) return false;
    void reply.code(200).headers({ ...headers, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', etag: tag }).send(page);
    return true;
  };
}
