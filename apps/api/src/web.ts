import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import files from '@fastify/static';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { BRAND } from '@sento/core';
import { esc } from './letter.ts';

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

/** What a chat shows of a link that somebody shares, and a search engine of a place. */
export interface Preview {
  title: string;
  text: string;
  /** A path on this site. */
  picture?: string | undefined;
  /** What a search engine may know about a real place, in the words of schema.org. */
  facts?: object | undefined;
}

/**
 * The web app, served by the API itself. For a site that is one program and one
 * database. On a large one the same files stand on a CDN and this stays off.
 */
export async function web(
  app: FastifyInstance, folder: string, { samples, origin, about, places }: { samples: boolean; origin: string; about: (path: string) => Promise<Preview | null>; places: () => Promise<{ id: string; changed: string }[]> },
): Promise<(url: string, accept: string | undefined, reply: FastifyReply) => Promise<boolean>> {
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
  // A chat only takes a picture with its whole address.
  const page = readFileSync(resolve(root, 'index.html'), 'utf8').replace('property="og:image" content="/', `property="og:image" content="${esc(origin)}/`);
  const filled = ({ title, text, picture, facts }: Preview): string => [['og:title', title], ['og:description', text], ...(picture ? [['og:image', origin + picture]] : [])]
    .reduce((html, [name, value]) => html.replace(new RegExp(`(property="${name}" content=")[^"]*`), (_, start: string) => start + esc(value!)), page)
    .replace(/<title>[^<]*/, () => `<title>${esc(title)} (${BRAND.name})`).replace(/(name="description" content=")[^"]*/, (_, start: string) => start + esc(text))
    .replace('</head>', () => `${facts ? `<script type="application/ld+json">${JSON.stringify(facts).replaceAll('<', '\\u003c')}</script>` : ''}</head>`);

  app.get('/robots.txt', { schema: { hide: true } }, (_request, reply) => reply.type('text/plain; charset=utf-8').send(`User-agent: *\nDisallow:\n${samples ? '' : `\nSitemap: ${origin}/sitemap.xml\n`}`));
  app.get('/sitemap.xml', { schema: { hide: true } }, async (_request, reply) => reply.type('application/xml; charset=utf-8').header('cache-control', 'public, max-age=3600').send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${(await places()).map((p) => `<url><loc>${esc(origin)}/venue/${p.id}</loc><lastmod>${p.changed}</lastmod></url>\n`).join('')}</urlset>\n`));
  // One page, many addresses: /booking/eu_..., /venue-app and so on. The app reads the address itself.
  return async (url, accept, reply) => {
    const path = url.split('?')[0]!;
    if (path.startsWith('/v1/') || path.split('/').pop()!.includes('.')) return false;
    // A chat that looks up a link to show what it is does not say that it wants a page. Browsers do.
    if (!(accept ?? '').includes('text/html') && !/^\/((venue|join)\/[^/]+)?$/.test(path)) return false;
    const preview = await about(path).catch(() => null);
    const html = preview ? filled(preview) : page;
    // An invitation is for whoever got the link, and not for everybody who searches.
    void reply.code(200).headers({ ...headers, ...(path.startsWith('/join/') ? { 'x-robots-tag': 'noindex' } : {}), 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', etag: `"${createHash('sha256').update(html).digest('base64url').slice(0, 16)}"` }).send(html);
    return true;
  };
}
