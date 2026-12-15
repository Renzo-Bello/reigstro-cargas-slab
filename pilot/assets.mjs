const types = {
  css: 'text/css; charset=utf-8',
  gif: 'image/gif',
  html: 'text/html; charset=utf-8',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  mp4: 'video/mp4',
  png: 'image/png',
  svg: 'image/svg+xml',
  vtt: 'text/vtt; charset=utf-8',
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

// El reproductor de iOS pide primero los bytes 0-1 y después el tramo que va a mostrar.
// Si el servidor de archivos ya resolvió la solicitud parcial, la dejamos intacta.
export async function videoResponse(response, method, headers) {
  if (response.status !== 200) return response;
  const out = new Headers(response.headers);
  out.set('Accept-Ranges', 'bytes');
  const match = /^bytes=(\d*)-(\d*)$/i.exec(headers.get('range') || '');
  const validator = headers.get('if-range');
  if (method !== 'GET' || !match || (!match[1] && !match[2]) ||
      (validator && validator !== out.get('etag') && validator !== out.get('last-modified'))) {
    return new Response(response.body, { headers: out });
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const size = bytes.length;
  const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const last = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (first >= size || first > last) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }
  out.set('Content-Range', 'bytes ' + first + '-' + last + '/' + size);
  out.set('Content-Length', String(last - first + 1));
  return new Response(bytes.subarray(first, last + 1), { status: 206, headers: out });
}
