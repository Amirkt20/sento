import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { startDatabases } from './databases.ts';

const api = fileURLToPath(new URL('..', import.meta.url));

interface Options {
  env: NodeJS.ProcessEnv;
  /** Adds the sample venues. */
  seed?: boolean;
  /** Runs what `npm run build` made, on databases that write to disk before they answer, as real ones do. */
  production?: boolean;
}

/**
 * The way it runs on many servers, on this machine and without Docker: a Postgres
 * and a Redis of its own, the API and the worker apart, and the directory apart
 * from the region. Ctrl-C or stop() ends it, and nothing is left.
 */
export async function startBackEnd({ env: extra, seed = false, production = false }: Options): Promise<{ env: NodeJS.ProcessEnv; stop: (code?: number) => Promise<never> }> {
  const db = await startDatabases({ durable: production });
  const children: ChildProcess[] = [];
  let stopping: Promise<never> | null = null;
  const stop = (code = 0) => (stopping ??= (async () => {
    await Promise.all(children.filter((c) => c.exitCode === null && c.signalCode === null).map((c) => new Promise<void>((done) => {
      c.once('exit', () => done());
      c.kill('SIGTERM');
    })));
    await db.stop();
    process.exit(code);
  })());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop());

  const url = (name: string) => db.postgres.replace(/\/postgres$/, `/${name}`);
  const env: NodeJS.ProcessEnv = {
    ...process.env, LOG_LEVEL: 'warn', ...extra, DIRECTORY_URL: url('directory'), REGION_URLS: `eu=${url('eu')}`, REDIS_URL: db.redis,
  };
  const start = (program: 'migrate' | 'seed' | 'main', args: string[] = [], more: Record<string, string> = {}) => {
    const file = production ? [`dist/${program}.mjs`] : ['--import', 'tsx', program === 'main' ? 'src/main.ts' : `scripts/${program}.ts`];
    const child = spawn(process.execPath, [...file, ...args], { cwd: api, env: { ...env, ...more }, stdio: 'inherit' });
    children.push(child);
    return child;
  };
  const finish = (child: ChildProcess) => new Promise<void>((done, fail) => child.once('exit', (code) => (code === 0 ? done() : fail(new Error(`${child.spawnargs.at(-1)} ended with ${code}`)))));

  try {
    const admin = new pg.Client({ connectionString: db.postgres });
    await admin.connect();
    for (const name of ['directory', 'eu']) await admin.query(`CREATE DATABASE ${name}`);
    await admin.end();
    await finish(start('migrate'));
    if (seed) await finish(start('seed'));
    const servers = [start('main', ['api'], { METRICS_PORT: '9464' }), start('main', ['worker'], { METRICS_PORT: '9465' })];
    for (const s of servers) s.once('exit', () => void stop(1));
    while (!await fetch(`http://localhost:${env.PORT}/readyz`).then((r) => r.ok, () => false)) await new Promise((done) => setTimeout(done, 100));
  } catch (error) {
    if (!stopping) console.error(error);
    await stop(1);
  }
  return { env, stop };
}
