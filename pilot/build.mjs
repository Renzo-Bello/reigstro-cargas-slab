import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url);
// Con --static-media (nube propia en Cloudflare) las fotos e íconos se publican
// como archivos estáticos en dist/public y no van dentro del Worker, así el
// paquete queda muy por debajo del límite de tamaño de Workers.
// Sin la opción se incrustan en el Worker, como antes.
const staticMedia = process.argv.includes('--static-media');
const localFiles = [
  'index.html', 'sw.js', 'manifest.webmanifest', 'app-icon.svg',
  'pilot/browser.js', 'pilot/browser.css', 'pilot/rutina-excel.js', 'pilot/rutina-doc.js', 'pilot/progression.mjs',
];
for (const entry of await readdir(new URL('assets/', root), { withFileTypes: true })) {
  if (entry.isFile() && /\.(css|js)$/.test(entry.name)) localFiles.push('assets/' + entry.name);
}
const inlineAssets = Object.fromEntries(await Promise.all(localFiles.map(async key => [
  key, await readFile(new URL(key, root), 'utf8'),
])));

const mediaFiles = ['favicon-32.png', 'favicon.png', 'og-image.png'];
for (const photoFolder of ['assets/exercise-photos/', 'assets/equipment/', 'assets/anatomy/', 'assets/training-days/']) {
  for (const entry of await readdir(new URL(photoFolder, root), { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.webp')) mediaFiles.push(photoFolder + entry.name);
  }
}
const publicFolder = new URL('dist/public/', root);
await rm(publicFolder, { recursive: true, force: true });
let inlineMedia = {};
if (staticMedia) {
  for (const entry of await readdir(new URL('assets/videos/', root), { withFileTypes: true })) {
    if (entry.isFile() && /\.(mp4|vtt)$/.test(entry.name)) mediaFiles.push('assets/videos/' + entry.name);
  }
  await Promise.all(mediaFiles.map(async key => {
    const target = new URL(key, publicFolder);
    await mkdir(new URL('.', target), { recursive: true });
    await copyFile(new URL(key, root), target);
  }));
  // Cloudflare aplica estas cabeceras a los archivos estáticos.
  await writeFile(new URL('_headers', publicFolder),
    '/*\n  Cache-Control: public, max-age=3600\n  X-Content-Type-Options: nosniff\n');
} else {
  // El Worker sin alojamiento estático conserva los enlaces externos del catálogo.
  inlineAssets['index.html'] = inlineAssets['index.html'].replace(' data-video-root="assets/videos/"', '');
  inlineMedia = Object.fromEntries(await Promise.all(mediaFiles.map(async key => [
    key, (await readFile(new URL(key, root))).toString('base64'),
  ])));
}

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
