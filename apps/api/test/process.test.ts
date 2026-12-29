import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freePort } from '../scripts/databases.ts';
import { makeWorld, type World } from './world.ts';

let w: World;
beforeAll(async () => {
  w = await makeWorld({ venues: [] });
});
afterAll(() => w.close());

describe('the real programs', () => {
  it.each(['api', 'worker'])('%s starts, reports for duty, and leaves within a moment when told to', async (role) => {
    const { config } = w.s;
    const [port, metrics] = [await freePort(), await freePort()];
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/main.ts', import.meta.url)), role], {
      env: {
        ...process.env, NODE_ENV: 'development', PORT: String(port), METRICS_PORT: String(metrics), LOG_LEVEL: 'warn', JWT_SECRET: config.JWT_SECRET,
        DIRECTORY_URL: config.DIRECTORY_URL, REGION_URLS: [...config.regions].map((r) => r.join('=')).join(','), REDIS_URL: config.REDIS_URL,
      },
      stdio: 'pipe',
    });
    const ended = new Promise<number | null>((done) => child.once('exit', done));
    const health = role === 'api' ? `http://127.0.0.1:${port}/readyz` : `http://127.0.0.1:${metrics}/healthz`;
    for (let i = 0; !(await fetch(health).then((r) => r.ok, () => false)); i++) {
      if (i > 100) throw new Error(`${role} did not start`);
      await new Promise((done) => setTimeout(done, 100));
    }
    expect(await (await fetch(`http://127.0.0.1:${metrics}/metrics`)).text()).toContain('sento_holds_total');
    const told = Date.now();
    child.kill('SIGTERM');
    expect(await ended).toBe(0);
    expect(Date.now() - told).toBeLessThan(3000);
  });

  it('refuse to start half configured, and say what is missing', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('../src/main.ts', import.meta.url)), 'api'], { env: { PATH: process.env.PATH! }, stdio: 'pipe' });
    let said = '';
    child.stderr.on('data', (d: Buffer) => (said += d.toString()));
    expect(await new Promise((done) => child.once('exit', done))).not.toBe(0);
    expect(said).toMatch(/DIRECTORY_URL[\s\S]*REGION_URLS/);
  });
});
