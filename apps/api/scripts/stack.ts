import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startBackEnd } from './back-end.ts';

// Serves the web app too, as far as it has been built: npm run build -w @sento/web
const dist = fileURLToPath(new URL('../../web/dist', import.meta.url));
const { env } = await startBackEnd({
  seed: true,
  env: {
    NODE_ENV: 'development', PORT: '4000', WEB_ORIGIN: 'http://localhost:4000', OPERATOR_PASSWORD: 'only-for-this-machine', AUTH_RATE_LIMIT: '1000',
    ...(existsSync(dist) ? { WEB_DIR: dist } : {}), ...process.env,
  },
});
console.log(`http://localhost:${env.PORT}   directory: ${env.DIRECTORY_URL}   redis: ${env.REDIS_URL}`);
