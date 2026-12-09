const types = {
  css: 'text/css; charset=utf-8',
  gif: 'image/gif',
  html: 'text/html; charset=utf-8',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  png: 'image/png',
  svg: 'image/svg+xml',
  webmanifest: 'application/manifest+json',
  webp: 'image/webp',
};

const appFiles = new Set([
  'index.html',
  'manifest.webmanifest',
  'sw.js',
  'app-icon.svg',
  'favicon-32.png',
  'favicon.png',
  'og-image.png',
  'pilot/browser.js',
  'pilot/browser.css',
  'pilot/rutina-excel.js',
  'pilot/rutina-doc.js',
  'pilot/progression.mjs',
]);

export function appAsset(pathname) {
  let key;
  try {
    key = decodeURIComponent(pathname.slice(1)) || 'index.html';
  } catch {
    return null;
  }
  if (key.split('/').some(segment => !segment || segment.startsWith('.')) || /[\\\0]/.test(key)) return null;
  if (!appFiles.has(key) && !key.startsWith('assets/') && !/^\d+\.(?:jpg|gif)$/.test(key)) return null;
  const extension = key.split('.').at(-1).toLowerCase();
  return types[extension] ? { key, contentType: types[extension] } : null;
}
