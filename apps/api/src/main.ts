import { createServer } from 'node:http';
import { makeApp } from './app.ts';
import { readConfig } from './config.ts';
import { makeMailer, reachesGuests } from './mail.ts';
import { complete, prepare } from './prepare.ts';
import { hideSamples, SAMPLE_DAYS, seed } from './seed.ts';
import { makeServices } from './services.ts';
import { Worker, type Log } from './worker.ts';

/** `all` is the whole site in one program: fine for thousands of guests, and it needs nothing but a Postgres. */
const role = process.argv[2] ?? 'all';
if (role !== 'api' && role !== 'worker' && role !== 'all') throw new Error(`Unknown role "${role}". Use "api", "worker" or "all".`);

const settings = readConfig();
if (role !== 'all' && !settings.REDIS_URL) throw new Error('With the API and the worker apart, REDIS_URL is how they tell each other what happened.');
const line = (level: string, msg: string, extra: object = {}) => console.log(JSON.stringify({ level, time: Date.now(), role, msg, ...extra }));
const quiet = ['warn', 'error', 'fatal'].includes(settings.LOG_LEVEL);
const log: Log = {
  info: (msg) => { if (!quiet) line('info', msg); },
  error: (error, msg) => line('error', msg, { err: { message: (error as Error).message, stack: (error as Error).stack } }),
};

if (role === 'all') await prepare(settings, log.info);
const config = await complete(settings, (msg) => line('warn', msg));
const services = makeServices(config);
await services.ready();
const mailer = makeMailer(config, log.info);
if (!reachesGuests(config)) line('warn', config.RESEND_API_KEY ? 'MAIL_FROM is still the address Resend lends out: only the owner of that key gets emails' : 'RESEND_API_KEY and SMTP_URL are empty: nobody gets an email');
if (!config.OPERATOR_PASSWORD) line('warn', 'OPERATOR_PASSWORD is empty: nobody can let new venues in');
const operator = role !== 'worker' && config.OPERATOR_PASSWORD ? await services.users.makeOperator(config.OPERATOR_EMAIL, config.OPERATOR_PASSWORD) : null;

if (role === 'all' && !config.SAMPLE_VENUES) {
  const hidden = await hideSamples(services);
  if (hidden) log.info(`hid ${hidden} sample venues`);
}

const closing: (() => Promise<unknown>)[] = [];
if (role !== 'worker') {
  const app = await makeApp(services, mailer);
  await app.listen({ host: '0.0.0.0', port: config.PORT });
  closing.push(() => app.close());
}
if (role !== 'api') {
  const worker = new Worker(services, mailer, log);
  worker.start({ alone: role === 'all' });
  // Takes a while the first time. The site is open already, and fills up as they come in.
  if (role === 'all' && config.SAMPLE_VENUES) {
    void seed(services, { ownerId: operator?.id ?? null, ...SAMPLE_DAYS }).then(
      (added) => added.venues && log.info(`added ${added.venues} sample venues`), (error: unknown) => log.error(error, 'adding the sample venues failed'));
  }
  closing.push(() => worker.stop());
}

// On its own port, so the numbers never face the internet.
const metrics = config.METRICS_PORT ? createServer((request, response) => {
  if (request.url === '/healthz') return void response.end('ok');
  if (request.url !== '/metrics') return void response.writeHead(404).end();
  services.metrics.registry.metrics().then(
    (body) => response.writeHead(200, { 'content-type': services.metrics.registry.contentType }).end(body),
    () => response.writeHead(500).end(),
  );
}).listen(config.METRICS_PORT) : null;

let stopping = false;
const stop = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  log.info(`${signal}: finishing what is running`);
  // Whatever hangs, do not keep the orchestrator waiting.
  setTimeout(() => process.exit(1), 25_000).unref();
  for (const close of closing) await close();
  metrics?.close();
  await services.close();
};
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
