import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cleanerDistribution, darkReaderDistribution, vietTinyReaderDistribution} from './distribution.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const packages = ['tube-cleaner', 'player-cleaner', 'dearrow'];
const deArrowSource = await readFile(join(root, 'packages/dearrow/src/dearrow.user.js'), 'utf8');
const metadata = source => {
  const match = source.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/);
  if (!match) throw new Error('missing userscript metadata');
  return `${match[0]}\n`;
};
await mkdir(join(root, 'packages/dark-reader/dist'), {recursive: true});
for (const slug of packages) {
  await mkdir(join(root, `packages/${slug}/dist`), {recursive: true});
  const source = await readFile(join(root, `packages/${slug}/src/${slug}.user.js`), 'utf8');
  await writeFile(join(root, `packages/${slug}/dist/${slug}.user.js`), cleanerDistribution(slug, source, deArrowSource));
  await writeFile(join(root, `packages/${slug}/dist/${slug}.meta.js`), metadata(source));
}
const vendor = await readFile(join(root, 'packages/dark-reader/vendor/darkreader-api.min.js'), 'utf8');
const adapter = await readFile(join(root, 'packages/dark-reader/src/adapter.user.js'), 'utf8');
await writeFile(join(root, 'packages/dark-reader/dist/dark-reader.user.js'), darkReaderDistribution(vendor, adapter));
await writeFile(join(root, 'packages/dark-reader/dist/dark-reader.meta.js'), metadata(adapter));
await mkdir(join(root, 'packages/viettiny-reader/dist'), {recursive: true});
const viettinyDir = join(root, 'packages/viettiny-reader');
const viettinySource = await readFile(join(viettinyDir, 'src/viettiny-reader.user.js'), 'utf8');
const [viettinyOrt, viettinyG2p, viettinyTts, viettinyReadability, viettinyFflate] = await Promise.all([
  readFile(join(viettinyDir, 'vendor/ort.wasm.bundle.min.mjs'), 'utf8'),
  readFile(join(viettinyDir, 'vendor/viettiny-g2p.js'), 'utf8'),
  readFile(join(viettinyDir, 'vendor/viettiny-tts.js'), 'utf8'),
  readFile(join(viettinyDir, 'vendor/readability.js'), 'utf8'),
  readFile(join(viettinyDir, 'vendor/fflate.umd.js'), 'utf8')
]);
await writeFile(join(viettinyDir, 'dist/viettiny-reader.user.js'), vietTinyReaderDistribution({
  source: viettinySource, ort: viettinyOrt, g2p: viettinyG2p, tts: viettinyTts,
  readability: viettinyReadability, fflate: viettinyFflate
}));
await writeFile(join(viettinyDir, 'dist/viettiny-reader.meta.js'), metadata(viettinySource));
console.log('Built cleaner, Dark Reader, and VietTiny Reader distributions.');
