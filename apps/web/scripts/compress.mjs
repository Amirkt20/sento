import { readdir, readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

// Puts a small copy next to every text file of the build, so the server never has to make one while somebody waits.
const [brotli, zip] = [promisify(brotliCompress), promisify(gzip)];
const dist = new URL('../dist/', import.meta.url);
const files = (await readdir(dist, { recursive: true })).filter((f) => /\.(js|css|svg|json|webmanifest)$/.test(f));
let [before, after] = [0, 0];
await Promise.all(files.map(async (file) => {
  const text = await readFile(new URL(file, dist));
  if (text.length < 1024) return;
  const [br, gz] = await Promise.all([brotli(text, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: text.length } }), zip(text, { level: 9 })]);
  await Promise.all([writeFile(new URL(`${file}.br`, dist), br), writeFile(new URL(`${file}.gz`, dist), gz)]);
  before += text.length;
  after += br.length;
}));
console.log(`compressed ${files.length} files: ${Math.round(before / 1024)} kB became ${Math.round(after / 1024)} kB`);
