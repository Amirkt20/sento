import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PAGE_POLICY } from '../../../apps/api/src/web.ts';
import { KEEP_DAYS } from '../../../packages/core/src/rules.ts';

// The two small programs that run at the front door, loaded the way CloudFront loads them.

type Request = { uri: string; headers: Record<string, { value: string }> };
type Handler = (event: { request: Request }) => Request & { statusCode?: number; headers: Record<string, { value: string }> };

const read = (file: string) => readFileSync(new URL(`../modules/edge/${file}`, import.meta.url), 'utf8');

function load(file: string, moved: string[] = []): Handler {
  const code = read(file).replace("import cf from 'cloudfront';", '').replace('${origins}', JSON.stringify({ eu: 'origin-eu.sento.example', us: 'origin-us.sento.example' }));
  const cf = { updateRequestOrigin: ({ domainName }: { domainName: string }) => moved.push(domainName) };
  return new Function('cf', `${code}; return handler;`)(cf) as Handler;
}

describe('the router', () => {
  const sentTo = (uri: string, region?: string) => {
    const moved: string[] = [];
    load('router.js', moved)({ request: { uri, headers: region ? { 'x-region': { value: region } } : {} } });
    return moved[0] ?? 'nearest';
  };
  it('reads the region from the address', () => {
    expect(sentTo('/v1/venues/us_cinderhall/floor')).toBe('origin-us.sento.example');
    expect(sentTo('/v1/reservations/eu_r1mb16nsmkyxxbta5p5a/pay')).toBe('origin-eu.sento.example');
    expect(sentTo('/v1/partner/venues/us_v1/reservations/us_r2/bill')).toBe('origin-us.sento.example');
    expect([sentTo('/v1/join/eu_4fGh-2kLmN_pQ'), sentTo('/v1/photos/us_i77')]).toEqual(['origin-eu.sento.example', 'origin-us.sento.example']);
  });
  it('believes the header when the address says nothing, and never the other way round', () => {
    expect(sentTo('/v1/discover', 'us')).toBe('origin-us.sento.example');
    expect(sentTo('/v1/venues/eu_rookrund', 'us')).toBe('origin-eu.sento.example');
  });
  it('sends everything else to whoever is nearest, and invented regions nowhere special', () => {
    expect(sentTo('/v1/me')).toBe('nearest');
    expect(sentTo('/v1/webhooks/payments')).toBe('nearest');
    expect(sentTo('/v1/discover', 'evil.example')).toBe('nearest');
    expect(sentTo('/v1/venues/constructor_x')).toBe('nearest');
  });
});

describe('the pages', () => {
  const pages = load('pages.js');
  const uri = (path: string) => pages({ request: { uri: path, headers: { host: { value: 'sento.example' } } } }).uri;
  it('gives every address the one page, and files as they are', () => {
    expect([uri('/'), uri('/booking/eu_r1'), uri('/venue-app')]).toEqual(['/index.html', '/index.html', '/index.html']);
    expect([uri('/assets/index-abc.js'), uri('/manifest.webmanifest')]).toEqual(['/assets/index-abc.js', '/manifest.webmanifest']);
  });
  it('has one name', () => {
    const answer = pages({ request: { uri: '/venue-app', headers: { host: { value: 'www.sento.example' } } } });
    expect([answer.statusCode, answer.headers.location!.value]).toEqual([301, 'https://sento.example/venue-app']);
  });
});

describe('the policy for what the page may load', () => {
  it('is the same here as where the API serves the page itself', () => {
    const list = /content_security_policy = join\("; ", \[([\s\S]*?)\]\)/.exec(read('main.tf'))![1]!;
    expect([...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]).join('; ')).toBe(PAGE_POLICY);
  });
});

describe('what the privacy page promises', () => {
  const days = (file: string, setting: string) => Number(new RegExp(`${setting}\\s*=\\s*(\\d+)`).exec(readFileSync(new URL(`../modules/${file}`, import.meta.url), 'utf8'))?.[1]);
  it('is how long logs and safety copies really stay', () => {
    expect(days('app/main.tf', 'retention_in_days')).toBe(KEEP_DAYS.logs);
    expect(days('postgres/main.tf', 'backup_retention_period')).toBe(KEEP_DAYS.backups);
  });
});
