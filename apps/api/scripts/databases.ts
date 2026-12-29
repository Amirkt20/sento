import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { chown, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

// A throwaway Postgres and Redis on free ports, for tests and for machines
// without Docker. Needs the ordinary Postgres and Redis packages installed.

const run = promisify(execFile);

export const freePort = () => new Promise<number>((done, fail) => {
  const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number };
    server.close(() => done(port));
  });
});

function postgresBin(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const root = '/usr/lib/postgresql';
  const versions = existsSync(root) ? readdirSync(root).sort((a, b) => Number(b) - Number(a)) : [];
  for (const dir of [...versions.map((v) => join(root, v, 'bin')), '/opt/homebrew/opt/postgresql@17/bin', '/opt/homebrew/opt/postgresql@16/bin', '/usr/local/pgsql/bin']) {
    if (existsSync(join(dir, 'initdb'))) return dir;
  }
  throw new Error('Postgres is not installed here. Install it, set PG_BIN, or set TEST_POSTGRES_URL and TEST_REDIS_URL to servers that are already running.');
}

export const startRedis = (port: number, cwd = tmpdir()): ChildProcess =>
  spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { cwd, stdio: 'ignore' });

export interface Running {
  postgres: string;
  redis: string;
  stop: () => Promise<void>;
}

/** Tests do not have to survive a power cut, so nothing waits for the disk unless it is asked to. */
export async function startDatabases({ durable = false } = {}): Promise<Running> {
  const bin = postgresBin();
  const dir = await mkdtemp(join(tmpdir(), 'sento-db-'));
  // Postgres refuses to run as root, so in a container it runs as its own user.
  const idOf = async (flag: string) => Number((await run('id', [flag, 'postgres'])).stdout);
  const ids: { uid?: number; gid?: number } = process.getuid?.() === 0 ? { uid: await idOf('-u'), gid: await idOf('-g') } : {};
  if (ids.uid !== undefined) await chown(dir, ids.uid, ids.gid!);
  const data = join(dir, 'pg');
  await run(join(bin, 'initdb'), ['-D', data, '-U', 'sento', '--auth=trust', '-E', 'UTF8', '--locale=C'], { ...ids, cwd: dir });
  const [port, redisPort] = [await freePort(), await freePort()];
  const settings = ['listen_addresses=127.0.0.1', 'max_connections=300', 'shared_buffers=256MB', ...(durable ? [] : ['fsync=off', 'synchronous_commit=off', 'full_page_writes=off'])];
  const children: ChildProcess[] = [
    spawn(join(bin, 'postgres'), ['-D', data, '-p', String(port), '-k', dir, ...settings.flatMap((x) => ['-c', x])], { ...ids, cwd: dir, stdio: 'ignore' }),
    startRedis(redisPort, dir),
  ];
  const stop = async () => {
    await Promise.all(children.map((c) => new Promise<void>((done) => {
      if (c.exitCode !== null || c.signalCode !== null) return done();
      c.once('exit', () => done());
      c.kill('SIGINT');
    })));
    await rm(dir, { recursive: true, force: true });
  };
  try {
    for (let i = 0; ; i++) {
      const up = await run(join(bin, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(port), '-U', 'sento']).then(() => true, () => false);
      if (up) break;
      if (i > 100) throw new Error('Postgres did not start');
      await new Promise((done) => setTimeout(done, 100));
    }
  } catch (error) {
    await stop();
    throw error;
  }
  return { postgres: `postgres://sento@127.0.0.1:${port}/postgres`, redis: `redis://127.0.0.1:${redisPort}`, stop };
}
