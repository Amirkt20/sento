import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The server and the web app side by side, each restarting when its code changes. Ctrl-C ends both.
const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const programs = [
  { cwd: 'apps/api', args: ['node_modules/tsx/dist/cli.mjs', 'watch', '--env-file-if-exists=../../.env', 'src/main.ts'] },
  { cwd: 'apps/web', args: ['node_modules/vite/bin/vite.js'] },
].map(({ cwd, args: [program, ...rest] }) => spawn(process.execPath, [at(program), ...rest], { cwd: at(cwd), stdio: 'inherit' }));

const stop = () => programs.forEach((p) => p.kill());
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of programs) {
  p.on('exit', (code) => {
    if (code) process.exitCode = code;
    stop();
  });
}
