import { handlePilotApi } from './api.mjs';
import { appAsset } from './assets.mjs';

const inlineAssets = __PILOT_ASSETS__;
// Only unmodified public media uses this immutable baseline. Pilot code and data are independent.
const publicMedia = 'https://raw.githubusercontent.com/Renzo-Bello/reigstro-cargas-slab/e892b137896321c8bb803ccd9c15f0ad14a0fe76/';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) return handlePilotApi(request, env);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const asset = appAsset(pathname);
    if (!asset) return new Response('No encontrado.', { status: 404 });
    if (Object.hasOwn(inlineAssets, asset.key)) {
      return new Response(request.method === 'HEAD' ? null : inlineAssets[asset.key], {
        headers: {
          'Content-Type': asset.contentType,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    const target = publicMedia + asset.key.split('/').map(encodeURIComponent).join('/');
    try {
      const media = await fetch(target, { method: request.method, redirect: 'error' });
      if (!media.ok) return new Response('Recurso no disponible.', { status: media.status === 404 ? 404 : 502 });
      return new Response(media.body, {
        headers: {
          'Content-Type': asset.contentType,
          'Cache-Control': 'public, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Recurso no disponible.', { status: 502 });
    }
  },
};
