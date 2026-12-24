import { handlePilotApi, sendReminders } from './api.mjs';
import { appAsset, videoResponse } from './assets.mjs';
import { runWeeklyRollover } from './weekly-plans.mjs';
import { processPhotos } from './exercise-photos.mjs';

const inlineAssets = __PILOT_ASSETS__;
const inlineMedia = __PILOT_MEDIA__;
// Legacy media URLs still point to immutable public assets from the original snapshot.
const publicMedia = 'https://raw.githubusercontent.com/Renzo-Bello/reigstro-cargas-slab/e892b137896321c8bb803ccd9c15f0ad14a0fe76/';

export default {
  // Cada hora (triggers.crons): semana nueva de las rutinas, recordatorios del día a los clientes
  // y alertas al entrenador. Cada tarea corre aunque la otra falle.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(processPhotos(env, 10));
    ctx.waitUntil(runWeeklyRollover(env.DB, event.scheduledTime));
    ctx.waitUntil(sendReminders(env, new Date(event.scheduledTime)).catch(error => {
      console.error('StrengthLab reminders failed', error?.name);
    }));
  },

  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/api/')) return handlePilotApi(request, env, ctx);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
    const asset = appAsset(pathname);
    if (!asset) return new Response('No encontrado.', { status: 404 });
    if (env.ASSETS && asset.key.startsWith('assets/videos/')) {
      const file = await env.ASSETS.fetch(request);
      return asset.contentType === 'video/mp4' ? videoResponse(file, request.method, request.headers) : file;
    }
    if (Object.hasOwn(inlineAssets, asset.key)) {
      return new Response(request.method === 'HEAD' ? null : inlineAssets[asset.key], {
        headers: {
          'Content-Type': asset.contentType,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    if (Object.hasOwn(inlineMedia, asset.key)) {
      const body = request.method === 'HEAD'
        ? null
        : Uint8Array.from(atob(inlineMedia[asset.key]), character => character.charCodeAt(0));
      return new Response(body, {
        headers: {
          'Content-Type': asset.contentType,
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    if (!asset.contentType.startsWith('image/')) return new Response('No encontrado.', { status: 404 });
    const target = publicMedia + asset.key.split('/').map(encodeURIComponent).join('/');
    return new Response(null, {
      status: 307,
      headers: { Location: target, 'Referrer-Policy': 'no-referrer' },
    });
  },
};
