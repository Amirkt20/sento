import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { startDatabases } from '../scripts/databases.ts';
import { migrate } from '../src/migrate.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    postgres: string;
    redis: string;
  }
}

export const databaseUrl = (server: string, name: string): string => Object.assign(new URL(server), { pathname: `/${name}` }).toString();

/** One server for the whole run, with two empty migrated databases that every test copies. */
export default async function setup(project: TestProject) {
  const given = process.env.TEST_POSTGRES_URL && process.env.TEST_REDIS_URL;
  const running = given
    ? { postgres: process.env.TEST_POSTGRES_URL!, redis: process.env.TEST_REDIS_URL!, stop: async () => {} }
    : await startDatabases();
  const admin = new pg.Client({ connectionString: running.postgres });
  await admin.connect();
  for (const kind of ['directory', 'region']) {
    await admin.query(`DROP DATABASE IF EXISTS template_${kind}`);
    await admin.query(`CREATE DATABASE template_${kind}`);
    await migrate(databaseUrl(running.postgres, `template_${kind}`), fileURLToPath(new URL(`../migrations/${kind}`, import.meta.url)));
  }
  await admin.end();
  project.provide('postgres', running.postgres);
  project.provide('redis', running.redis);
  return running.stop;
}
