import { mkdir, readdir, readFile } from 'node:fs/promises';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url);
const localFiles = [
  'index.html', 'sw.js', 'manifest.webmanifest', 'app-icon.svg',
  'pilot/browser.js', 'pilot/browser.css', 'pilot/rutina-excel.js',
];
for (const entry of await readdir(new URL('assets/', root), { withFileTypes: true })) {
  if (entry.isFile() && /\.(css|js)$/.test(entry.name)) localFiles.push('assets/' + entry.name);
}
const inlineAssets = Object.fromEntries(await Promise.all(localFiles.map(async key => [
  key, await readFile(new URL(key, root), 'utf8'),
])));

const photoFolder = 'assets/exercise-photos/';
const mediaFiles = ['favicon-32.png', 'favicon.png', 'og-image.png'];
for (const entry of await readdir(new URL(photoFolder, root), { withFileTypes: true })) {
  if (entry.isFile() && entry.name.endsWith('.webp')) mediaFiles.push(photoFolder + entry.name);
}
const inlineMedia = Object.fromEntries(await Promise.all(mediaFiles.map(async key => [
  key, (await readFile(new URL(key, root))).toString('base64'),
])));

await mkdir(new URL('dist/server/', root), { recursive: true });
await build({
  absWorkingDir: decodeURIComponent(root.pathname),
  entryPoints: ['pilot/worker.mjs'],
  outfile: 'dist/server/index.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  minify: true,
  define: {
    __PILOT_ASSETS__: JSON.stringify(inlineAssets),
    __PILOT_MEDIA__: JSON.stringify(inlineMedia),
  },
});
