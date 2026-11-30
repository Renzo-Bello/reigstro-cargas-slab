import { demoAccounts } from './fixtures.mjs';

const encoder = new TextEncoder();
const sessionSeconds = 7 * 24 * 60 * 60;
const maxValueBytes = 1_000_000;
const maxRequestBytes = 2_000_000;
const stateKeyPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const usernamePattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’-]{1,39}$/u;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function json(body, status = 200, headers) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('Cross-Origin-Resource-Policy', 'same-origin');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  return Response.json(body, { status, headers: responseHeaders });
}

function invalid(code, message) {
  return new ApiError(400, code, message);
}

function enforceSameOrigin(request, url) {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if ((origin !== null && origin !== url.origin) ||
      (site !== null && site !== 'same-origin' && site !== 'none')) {
    throw new ApiError(403, 'origin_forbidden', 'Esta solicitud debe hacerse desde StrengthLab.');
  }
}

async function readJson(request, byteLimit = 4096) {
  const type = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') {
    throw new ApiError(415, 'content_type', 'La solicitud debe usar JSON.');
  }
  if (!request.body) throw invalid('invalid_json', 'La solicitud está vacía.');
  const tooLarge = new ApiError(413, 'request_too_large', 'La solicitud es demasiado grande.');
  const size = request.headers.get('Content-Length');
  if (size !== null && Number(size) > byteLimit) throw tooLarge;

  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let data = '';
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > byteLimit) {
        await reader.cancel().catch(() => {});
        throw tooLarge;
      }
      data += decoder.decode(chunk.value, { stream: true });
    }
    const value = JSON.parse(data + decoder.decode());
    if (value === null || Array.isArray(value) || typeof value !== 'object') {
      throw invalid('invalid_json', 'La solicitud debe contener un objeto JSON.');
    }
    return value;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw invalid('invalid_json', 'La solicitud contiene un JSON inválido.');
  } finally {
    reader.releaseLock();
  }
}

function hex(buffer) {
  return Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes) {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function sha256(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

function equalDigests(a, b) {
  if (a.length !== b.length) return false;
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(encoder.encode(a), encoder.encode(b));
  }
  let difference = 0;
  for (let index = 0; index < a.length; index++) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return difference === 0;
}

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  // Cloudflare Workers caps Web Crypto PBKDF2 at 100,000 iterations.
  return hex(await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: encoder.encode(salt), iterations: 100_000, hash: 'SHA-256',
  }, key, 256));
}

function cookieName(url) {
  return url.protocol === 'https:' ? '__Host-slab_pilot_session' : 'slab_pilot_session';
}

function sessionCookie(url, token = '', expiresIn = 0) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${cookieName(url)}=${token}; Path=/; Max-Age=${expiresIn}; HttpOnly; SameSite=Strict${secure}`;
}

async function cookieHash(request, url) {
  const prefix = `${cookieName(url)}=`;
  const candidates = (request.headers.get('Cookie') ?? '').split(';')
    .map(part => part.trim()).filter(part => part.startsWith(prefix));
  if (candidates.length !== 1) return null;
  const token = candidates[0].slice(prefix.length);
  return /^[0-9a-f]{64}$/.test(token) ? sha256(token) : null;
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

async function sessionUser(request, db, url) {
  const tokenHash = await cookieHash(request, url);
  if (!tokenHash) return null;
  return db.prepare(`
    SELECT u.id, u.email, s.token_hash
    FROM pilot_sessions s JOIN pilot_users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).bind(tokenHash, nowSeconds()).first();
}

function enforceExpectedAccount(request, user) {
  const expected = request.headers.get('X-StrengthLab-Account');
  if (expected !== null && expected.trim().toLowerCase() !== user.email) {
    throw new ApiError(409, 'session_changed', 'Cambió la cuenta activa. Vuelve a iniciar sesión.');
  }
}

async function requireSession(request, db, url) {
  const user = await sessionUser(request, db, url);
  if (!user) throw new ApiError(401, 'session_required', 'Inicia sesión para continuar.');
  if (request.method !== 'GET') enforceExpectedAccount(request, user);
  return user;
}

async function sessionView(db, userId) {
  const { results } = await db.prepare(`
    SELECT u.email, u.username, s.key, s.value, s.version
    FROM pilot_users u LEFT JOIN pilot_state s ON s.user_id = u.id
    WHERE u.id = ?
  `).bind(userId).all();
  const { email, username } = results[0];
  return {
    user: { email, username, onboarded: username !== null },
    state: Object.fromEntries(results.filter(row => row.key !== null)
      .map(({ key, value, version }) => [key, { value, version }])),
  };
}

function findUser(db, id) {
  return db.prepare('SELECT id, password_salt, password_hash FROM pilot_users WHERE id = ?')
    .bind(id).first();
}

async function provisionUser(db, account, password) {
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const insertUser = db.prepare(`
    INSERT INTO pilot_users (id, email, password_salt, password_hash, created_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING
  `).bind(account.id, account.email, salt, passwordHash, nowSeconds());
  // The salt identifies the winning insert when two first logins arrive together.
  const seedUser = db.prepare(`
    INSERT INTO pilot_state (user_id, key, value, version)
    SELECT ?, seed.key, seed.value, 1 FROM json_each(?) AS seed
    WHERE EXISTS (SELECT 1 FROM pilot_users WHERE id = ? AND password_salt = ?)
    ON CONFLICT (user_id, key) DO NOTHING
  `).bind(account.id, JSON.stringify(account.initialState), account.id, salt);
  await db.batch([insertUser, seedUser]);
  const user = await findUser(db, account.id);
  return { user, provisioned: user.password_salt === salt };
}

async function login(request, env, url) {
  const body = await readJson(request);
  if (typeof body.email !== 'string' || typeof body.password !== 'string' ||
      !body.email.trim() || body.email.length > 254 || !body.password || body.password.length > 512) {
    throw invalid('invalid_login', 'Escribe tu correo y contraseña.');
  }
  const email = body.email.trim().toLowerCase();
  const account = demoAccounts.find(account => account.email === email);
  const rejected = new ApiError(401, 'invalid_credentials', 'El correo o la contraseña no coinciden.');
  if (!account) throw rejected;

  const db = env.DB;
  let user = await findUser(db, account.id);
  let provisioned = false;
  if (!user) {
    const secrets = { ana: env.PILOT_ANA_PASSWORD, diego: env.PILOT_DIEGO_PASSWORD };
    const password = secrets[account.id];
    if (typeof password !== 'string' || !password ||
        !equalDigests(await sha256(password), await sha256(body.password))) throw rejected;
    ({ user, provisioned } = await provisionUser(db, account, password));
  }
  if (!provisioned && !equalDigests(user.password_hash, await hashPassword(body.password, user.password_salt))) {
    throw rejected;
  }

  const token = randomHex(32);
  const timestamp = nowSeconds();
  const previousToken = await cookieHash(request, url);
  await db.batch([
    db.prepare('DELETE FROM pilot_sessions WHERE expires_at <= ? OR token_hash = ?').bind(timestamp, previousToken),
    db.prepare('INSERT INTO pilot_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(token), user.id, timestamp + sessionSeconds),
  ]);
  return json(await sessionView(db, user.id), 200, { 'Set-Cookie': sessionCookie(url, token, sessionSeconds) });
}

async function getSession(request, env, url) {
  const user = await requireSession(request, env.DB, url);
  return json(await sessionView(env.DB, user.id));
}

async function logout(request, env, url) {
  const db = env.DB;
  const user = await sessionUser(request, db, url);
  if (user) {
    enforceExpectedAccount(request, user);
    await db.prepare('DELETE FROM pilot_sessions WHERE token_hash = ?').bind(user.token_hash).run();
  }
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(url) });
}

function upsertOnboardingValue(db, id, key, value) {
  return db.prepare(`
    INSERT INTO pilot_state (user_id, key, value, version) VALUES (?, ?, ?, 1)
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, version = pilot_state.version + 1
    WHERE pilot_state.value <> excluded.value
  `).bind(id, key, value);
}

async function onboard(request, env, url) {
  const db = env.DB;
  const user = await requireSession(request, db, url);
  const { username } = await readJson(request);
  const name = typeof username === 'string' ? username.trim().normalize('NFC') : '';
  if (!usernamePattern.test(name)) {
    throw invalid('invalid_username', 'Usa de 2 a 40 caracteres con letras, números o separadores de nombre.');
  }
  await db.batch([
    db.prepare('UPDATE pilot_users SET username = ? WHERE id = ?').bind(name, user.id),
    upsertOnboardingValue(db, user.id, 'slab-client-name', name),
    upsertOnboardingValue(db, user.id, 'slab-welcome-seen', '1'),
  ]);
  return json(await sessionView(db, user.id));
}

async function putState(request, env, url) {
  const db = env.DB;
  const user = await requireSession(request, db, url);
  const { key, value, version } = await readJson(request, maxRequestBytes);
  if (typeof key !== 'string' || !stateKeyPattern.test(key) ||
      typeof value !== 'string' || !Number.isSafeInteger(version) ||
      version < 0 || version === Number.MAX_SAFE_INTEGER) {
    throw invalid('invalid_state', 'El cambio requiere una clave, un texto y una versión válidos.');
  }
  if (encoder.encode(value).byteLength > maxValueBytes) {
    throw new ApiError(413, 'state_too_large', 'El registro es demasiado grande para guardar.');
  }

  const result = version === 0
    ? await db.prepare(`
        INSERT INTO pilot_state (user_id, key, value, version) VALUES (?, ?, ?, 1)
        ON CONFLICT (user_id, key) DO NOTHING RETURNING version
      `).bind(user.id, key, value).first()
    : await db.prepare(`
        UPDATE pilot_state SET value = ?, version = version + 1
        WHERE user_id = ? AND key = ? AND version = ? RETURNING version
      `).bind(value, user.id, key, version).first();
  if (!result) throw new ApiError(409, 'state_conflict', 'El registro cambió en otra sesión.');
  return json({ version: result.version });
}

const routes = new Map([
  ['/api/session', ['GET', getSession]],
  ['/api/login', ['POST', login]],
  ['/api/logout', ['POST', logout]],
  ['/api/onboarding', ['PUT', onboard]],
  ['/api/state', ['PUT', putState]],
]);

export async function handlePilotApi(request, env) {
  try {
    const url = new URL(request.url);
    const route = routes.get(url.pathname);
    if (!route) throw new ApiError(404, 'not_found', 'La ruta no está disponible.');
    const [method, handler] = route;
    if (request.method !== method) {
      return json({ error: 'Método no permitido.', code: 'method_not_allowed' }, 405, { Allow: method });
    }
    if (method !== 'GET') enforceSameOrigin(request, url);
    if (!env?.DB) throw new ApiError(503, 'storage_unavailable', 'El registro no está disponible por el momento.');
    return await handler(request, env, url);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message, code: error.code }, error.status);
    console.error('StrengthLab pilot API request failed', error?.name);
    return json({ error: 'No se pudo completar la solicitud.', code: 'internal_error' }, 500);
  }
}
