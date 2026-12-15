import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { handlePilotApi, sendReminders } from './api.mjs';
import { appAsset, videoResponse } from './assets.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDir = resolve(process.env.PILOT_DATA_DIR || resolve(root, '.pilot-data'));
const port = Number(process.env.PILOT_PORT || 4173);
const host = '127.0.0.1';

const coachConfigured = process.env.PILOT_COACH_EMAIL && process.env.PILOT_COACH_PASSWORD;
const demoConfigured = process.env.PILOT_ANA_PASSWORD && process.env.PILOT_DIEGO_PASSWORD;
if (!coachConfigured && !demoConfigured) {
  throw new Error('Configura el correo y la clave del entrenador o las contraseñas de las cuentas de ejemplo.');
}

mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const sqlite = new DatabaseSync(resolve(dataDir, 'strengthlab.sqlite'));
sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
sqlite.exec('CREATE TABLE IF NOT EXISTS pilot_local_migrations (tag TEXT PRIMARY KEY)');
const migrations = new URL('../drizzle/', import.meta.url);
const { entries } = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8'));
for (const { tag } of entries) {
  const migration = readFileSync(new URL(tag + '.sql', migrations), 'utf8');
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    if (!sqlite.prepare('SELECT tag FROM pilot_local_migrations WHERE tag = ?').get(tag)) {
      sqlite.exec(migration);
      sqlite.prepare('INSERT INTO pilot_local_migrations (tag) VALUES (?)').run(tag);
    }
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

function statement(sql, values = []) {
  const run = () => {
    const result = sqlite.prepare(sql).run(...values);
    return { success: true, meta: { changes: Number(result.changes) } };
  };
  return {
    bind: (...bound) => statement(sql, bound),
    first: async (column) => {
      const row = sqlite.prepare(sql).get(...values);
      return column ? row?.[column] ?? null : row ?? null;
    },
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    run: async () => run(),
    runBatchMember: run,
  };
}

const DB = {
  prepare: (sql) => statement(sql),
  async batch(statements) {
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const results = statements.map(item => item.runBatchMember());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};

async function route(incoming) {
  const authority = incoming.headers.host || '';
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(authority)) {
    return new Response('Host no válido.', { status: 421 });
  }
  const url = new URL(incoming.url, 'http://' + authority);
  if (url.origin !== 'http://' + authority) return new Response('Ruta no válida.', { status: 400 });
  const method = incoming.method || 'GET';
  if (url.pathname.startsWith('/api/')) {
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const request = new Request(url, {
      method,
      headers: incoming.headers,
      ...(hasBody ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
    });
    return await handlePilotApi(request, { ...process.env, DB });
  }
  if (method !== 'GET' && method !== 'HEAD') return new Response(null, { status: 405 });
  const asset = appAsset(url.pathname);
  if (!asset) return new Response('No encontrado.', { status: 404 });
  try {
    const body = await readFile(resolve(root, asset.key));
    const file = new Response(method === 'HEAD' ? null : body, {
      headers: { 'Content-Type': asset.contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
    return asset.contentType === 'video/mp4' ? videoResponse(file, method, new Headers(incoming.headers)) : file;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error;
    return new Response('No encontrado.', { status: 404 });
  }
}

const server = createServer(async (incoming, outgoing) => {
  try {
    const response = await route(incoming);
    // Varias cookies (cuenta activa y otras cuentas) van en cabeceras Set-Cookie separadas.
    const headers = Object.fromEntries([...response.headers].filter(([name]) => name !== 'set-cookie'));
    const cookies = response.headers.getSetCookie();
    if (cookies.length) headers['set-cookie'] = cookies;
    outgoing.writeHead(response.status, headers);
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch (error) {
    process.stderr.write(`No se pudo procesar la solicitud (${error.name}).\n`);
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'Cache-Control': 'no-store' });
    outgoing.end('No se pudo completar la solicitud.');
  }
});
// Igual que el cron de la nube: cada hora, los recordatorios del día.
const remind = () => sendReminders({ ...process.env, DB }).catch(error => {
  process.stderr.write(`No se pudieron enviar los recordatorios (${error.name}).\n`);
});
setInterval(remind, 60 * 60 * 1000).unref();

server.listen(port, host, () => {
  process.stdout.write(`StrengthLab Piloto · http://${host}:${server.address().port}/\n`);
});
