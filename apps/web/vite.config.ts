import { cpSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** The preview is published as one plain page: index.html with an ordinary script, so it runs in any sandbox. */
const plainPage = (): Plugin => ({
  name: 'plain-page',
  enforce: 'post',
  // Of everything in public/ it only needs the map.
  closeBundle: () => cpSync('public/map', 'dist-demo/map', { recursive: true }),
  generateBundle(_, bundle) {
    const page = bundle['demo.html'];
    if (page?.type !== 'asset') return;
    page.fileName = 'index.html';
    page.source = String(page.source).replace('type="module" crossorigin', 'defer').replaceAll(' crossorigin', '');
  },
});

/** Which files belong together, for the script that keeps the app for when there is no internet. The tour is not worth keeping. */
const fileList = (): Plugin => ({
  name: 'file-list',
  enforce: 'post',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((name) => name.startsWith('assets/') && !name.startsWith('assets/tour-')).map((name) => `/${name}`).sort();
    this.emitFile({ type: 'asset', fileName: 'files.json', source: JSON.stringify(files) });
  },
});

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  return {
    plugins: [react(), demo ? plainPage() : fileList()],
    base: demo ? './' : '/',
    // One .env for the whole project. Only names that start with VITE_ reach the browser.
    envDir: '../..',
    publicDir: demo ? false : 'public',
    server: { port: 5173, proxy: { '/v1': process.env.API_URL ?? 'http://localhost:4000' } },
    build: {
      outDir: demo ? 'dist-demo' : 'dist',
      target: 'es2022',
      // Readable output for the demo page; small output for production.
      minify: !demo,
      assetsInlineLimit: 0,
      cssCodeSplit: !demo,
      rollupOptions: {
        input: demo ? 'demo.html' : 'index.html',
        ...(demo ? { output: { format: 'iife' as const, entryFileNames: 'app.js', assetFileNames: (a: { names?: string[] }) => (a.names?.[0]?.endsWith('.css') ? 'app.css' : 'fonts/[name][extname]') } } : {}),
      },
    },
  };
});
