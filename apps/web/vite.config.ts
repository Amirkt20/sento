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

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  return {
    plugins: [react(), ...(demo ? [plainPage()] : [])],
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
