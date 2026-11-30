import { demoAccounts } from './fixtures.mjs';

const encoder = new TextEncoder();
const sessionSeconds = 7 * 24 * 60 * 60;
const inviteSeconds = 48 * 60 * 60;
const loginWindow = 10 * 60;
const loginAttempts = 20;
const maxValueBytes = 1_000_000;
const maxRequestBytes = 2_000_000;
const stateKeyPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const usernamePattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’-]{1,39}$/u;
const emailPattern = /^[^\s@<>]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const tokenPattern = /^[0-9a-f]{64}$/;

const activeSession = `
  FROM pilot_sessions auth JOIN pilot_users account ON account.id = auth.user_id
  WHERE auth.token_hash = ? AND auth.expires_at > unixepoch() AND account.status = 'active'
`;
const activeClientSession = `EXISTS (SELECT 1 ${activeSession} AND account.id = ? AND account.role = 'client')`;
const activeCoachSession = `EXISTS (SELECT 1 ${activeSession} AND account.role = 'coach')`;

class ApiError extends Error {
  constructor(status, code, message, headers) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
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

function sessionRequired() {
  return new ApiError(401, 'session_required', 'Inicia sesión para continuar.');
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
  return tokenPattern.test(token) ? sha256(token) : null;
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

async function sessionUser(request, db, url) {
  const tokenHash = await cookieHash(request, url);
  if (!tokenHash) return null;
  return db.prepare(`
    SELECT account.id, account.email, account.username, account.role, auth.token_hash
    ${activeSession}
  `).bind(tokenHash).first();
}

function enforceExpectedAccount(request, user) {
  const expected = request.headers.get('X-StrengthLab-Account');
  if (expected !== null && expected.trim().toLowerCase() !== user.email) {
    throw new ApiError(409, 'session_changed', 'Cambió la cuenta activa. Vuelve a iniciar sesión.');
  }
}

async function requireSession(request, db, url, role) {
  const user = await sessionUser(request, db, url);
  if (!user) throw sessionRequired();
  if (request.method !== 'GET') enforceExpectedAccount(request, user);
  if (role && user.role !== role) {
    throw new ApiError(403, 'role_forbidden', 'Tu cuenta no tiene acceso a esta acción.');
  }
  return user;
}

function publicUser({ email, username, role }) {
  return { email, username, onboarded: username !== null, role };
}

async function sessionView(db, tokenHash) {
  const { results } = await db.prepare(`
    SELECT u.email, u.username, u.role, s.key, s.value, s.version
    FROM pilot_sessions auth JOIN pilot_users u ON u.id = auth.user_id
    LEFT JOIN pilot_state s ON s.user_id = u.id
    WHERE auth.token_hash = ? AND auth.expires_at > unixepoch() AND u.status = 'active'
  `).bind(tokenHash).all();
  if (results.length === 0) throw sessionRequired();
  return {
    user: publicUser(results[0]),
    state: Object.fromEntries(results.filter(row => row.key !== null)
      .map(({ key, value, version }) => [key, { value, version }])),
  };
}

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && emailPattern.test(email) ? email : null;
}

function findUser(db, email) {
  return db.prepare(`
    SELECT id, status, credentials_ready, auth_epoch, password_salt, password_hash
    FROM pilot_users WHERE email = ?
  `).bind(email).first();
}

function seedState(db, id, initialState, salt) {
  return db.prepare(`
    INSERT INTO pilot_state (user_id, key, value, version)
    SELECT ?, seed.key, seed.value, 1 FROM json_each(?) AS seed
    WHERE EXISTS (SELECT 1 FROM pilot_users WHERE id = ? AND password_salt = ?)
    ON CONFLICT (user_id, key) DO NOTHING
  `).bind(id, JSON.stringify(initialState), id, salt);
}

async function provisionUser(db, account, password) {
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const insertUser = db.prepare(`
    INSERT INTO pilot_users (id, email, username, password_salt, password_hash, created_at, role)
    VALUES (?, ?, ?, ?, ?, unixepoch(), ?) ON CONFLICT DO NOTHING
  `).bind(account.id, account.email, account.username ?? null, salt, passwordHash, account.role ?? 'client');
  // The salt identifies the winning insert when two first logins arrive together.
  await db.batch([insertUser, seedState(db, account.id, account.initialState, salt)]);
  const user = await findUser(db, account.email);
  return { user, provisioned: user?.password_salt === salt };
}

function bootstrapAccount(env, email) {
  const demo = demoAccounts.find(account => account.email === email);
  if (demo) return { ...demo, password: demo.id === 'ana' ? env.PILOT_ANA_PASSWORD : env.PILOT_DIEGO_PASSWORD };
  if (normalizeEmail(env.PILOT_COACH_EMAIL) !== email) return null;
  return {
    id: 'coach', email, initialState: {}, role: 'coach', username: 'Entrenador',
    password: env.PILOT_COACH_PASSWORD,
  };
}

async function throttleLogin(db, identity) {
  const attempt = await db.prepare(`
    INSERT INTO pilot_login_limits (identity, attempts, window_end) VALUES (?, 1, unixepoch() + ?)
    ON CONFLICT (identity) DO UPDATE SET
      attempts = CASE WHEN window_end <= unixepoch() THEN 1 ELSE min(attempts + 1, ?) END,
      window_end = CASE WHEN window_end <= unixepoch() THEN excluded.window_end ELSE window_end END
    RETURNING attempts, window_end
  `).bind(identity, loginWindow, loginAttempts + 1).first();
  if (attempt.attempts > loginAttempts) {
    throw new ApiError(429, 'login_limited', 'Hubo demasiados intentos. Vuelve a probar en unos minutos.', {
      'Retry-After': String(Math.max(1, attempt.window_end - nowSeconds())),
    });
  }
}

async function issueSession(request, db, url, user, rejected, before = []) {
  const token = randomHex(32);
  const tokenHash = await sha256(token);
  const previousToken = await cookieHash(request, url);
  const insert = db.prepare(`
    INSERT INTO pilot_sessions (token_hash, user_id, expires_at)
    SELECT ?, id, unixepoch() + ? FROM pilot_users
    WHERE id = ? AND password_salt = ? AND auth_epoch = ? AND status = 'active' AND credentials_ready = 1
  `).bind(tokenHash, sessionSeconds, user.id, user.password_salt, user.auth_epoch);
  const results = await db.batch([
    ...before,
    insert,
    db.prepare(`
      DELETE FROM pilot_sessions WHERE (expires_at <= unixepoch() OR token_hash = ?)
      AND EXISTS (SELECT 1 FROM pilot_sessions WHERE token_hash = ?)
    `).bind(previousToken, tokenHash),
    db.prepare(`
      DELETE FROM pilot_login_limits WHERE identity = ?
      AND EXISTS (SELECT 1 FROM pilot_sessions WHERE token_hash = ?)
    `).bind(user.id, tokenHash),
  ]);
  if (results[before.length].meta.changes !== 1) throw rejected;
  return json(await sessionView(db, tokenHash), 200, { 'Set-Cookie': sessionCookie(url, token, sessionSeconds) });
}

async function login(request, env, url) {
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  if (!email || typeof body.password !== 'string' || !body.password || body.password.length > 512) {
    throw invalid('invalid_login', 'Escribe tu correo y contraseña.');
  }
  const rejected = new ApiError(401, 'invalid_credentials', 'El correo o la contraseña no coinciden.');
  const db = env.DB;
  let user = await findUser(db, email);
  if (user && (user.status !== 'active' || user.credentials_ready !== 1)) throw rejected;
  const account = user ? null : bootstrapAccount(env, email);
  if (!user && (!account || typeof account.password !== 'string' || !account.password)) throw rejected;
  await throttleLogin(db, user?.id ?? account.id);

  let provisioned = false;
  if (!user) {
    if (!equalDigests(await sha256(account.password), await sha256(body.password))) throw rejected;
    ({ user, provisioned } = await provisionUser(db, account, account.password));
  }
  if (!user || (!provisioned && !equalDigests(user.password_hash, await hashPassword(body.password, user.password_salt)))) {
    throw rejected;
  }
  return issueSession(request, db, url, user, rejected);
}

async function getSession(request, env, url) {
  const user = await requireSession(request, env.DB, url);
  if (url.searchParams.get('check') === '1') return json({ user: publicUser(user) });
  return json(await sessionView(env.DB, user.token_hash));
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

function upsertOnboardingValue(db, user, key, value) {
  return db.prepare(`
    INSERT INTO pilot_state (user_id, key, value, version)
    SELECT ?, ?, ?, 1 WHERE ${activeClientSession}
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, version = pilot_state.version + 1
    WHERE pilot_state.value <> excluded.value
  `).bind(user.id, key, value, user.token_hash, user.id);
}

async function onboard(request, env, url) {
  const db = env.DB;
  const user = await requireSession(request, db, url, 'client');
  const { username } = await readJson(request);
  const name = typeof username === 'string' ? username.trim().normalize('NFC') : '';
  if (!usernamePattern.test(name)) {
    throw invalid('invalid_username', 'Usa de 2 a 40 caracteres con letras, números o separadores de nombre.');
  }
  await db.batch([
    db.prepare(`UPDATE pilot_users SET username = ? WHERE id = ? AND ${activeClientSession}`)
      .bind(name, user.id, user.token_hash, user.id),
    upsertOnboardingValue(db, user, 'slab-client-name', name),
    upsertOnboardingValue(db, user, 'slab-welcome-seen', '1'),
  ]);
  return json(await sessionView(db, user.token_hash));
}

async function putState(request, env, url) {
  const db = env.DB;
  const user = await requireSession(request, db, url, 'client');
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
        INSERT INTO pilot_state (user_id, key, value, version)
        SELECT ?, ?, ?, 1 WHERE ${activeClientSession}
        ON CONFLICT (user_id, key) DO NOTHING RETURNING version
      `).bind(user.id, key, value, user.token_hash, user.id).first()
    : await db.prepare(`
        UPDATE pilot_state SET value = ?, version = version + 1
        WHERE user_id = ? AND key = ? AND version = ? AND ${activeClientSession}
        RETURNING version
      `).bind(value, user.id, key, version, user.token_hash, user.id).first();
  if (!result) {
    await requireSession(request, db, url, 'client');
    throw new ApiError(409, 'state_conflict', 'El registro cambió en otra sesión.');
  }
  return json({ version: result.version });
}

const clientFields = 'id, email, username, status';

async function coachClients(request, env, url) {
  const coach = await requireSession(request, env.DB, url, 'coach');
  const { results } = await env.DB.prepare(`
    SELECT ${clientFields} FROM pilot_users
    WHERE role = 'client' AND ${activeCoachSession}
    ORDER BY email
  `).bind(coach.token_hash).all();
  return json({ clients: results });
}

async function getClient(db, coach, id) {
  const client = await db.prepare(`
    SELECT ${clientFields} FROM pilot_users
    WHERE id = ? AND role = 'client' AND ${activeCoachSession}
  `).bind(id, coach.token_hash).first();
  if (!client) throw new ApiError(404, 'client_not_found', 'No encontramos esa cuenta.');
  return client;
}

function readClientId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,64}$/.test(value)) {
    throw invalid('invalid_client', 'Selecciona una cuenta válida.');
  }
  return value;
}

async function coachInvite(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const template = demoAccounts.find(account => account.id === body.template);
  if (!email || (body.template !== 'none' && !template)) {
    throw invalid('invalid_client', 'Escribe un correo y selecciona una rutina válida.');
  }
  const duplicate = new ApiError(409, 'email_exists', 'Ya existe una cuenta con ese correo.');
  if (bootstrapAccount(env, email)) throw duplicate;

  const id = crypto.randomUUID();
  const salt = randomHex(16);
  const token = randomHex(32);
  const tokenHash = await sha256(token);
  const results = await db.batch([
    db.prepare(`
      INSERT INTO pilot_users (
        id, email, password_salt, password_hash, created_at, status, credentials_ready
      )
      SELECT ?, ?, ?, ?, unixepoch(), 'invited', 0 WHERE ${activeCoachSession}
      ON CONFLICT DO NOTHING
    `).bind(id, email, salt, randomHex(32), coach.token_hash),
    seedState(db, id, template?.initialState ?? {}, salt),
    db.prepare(`
      INSERT INTO pilot_invites (user_id, token_hash, expires_at)
      SELECT id, ?, unixepoch() + ? FROM pilot_users
      WHERE id = ? AND password_salt = ?
    `).bind(tokenHash, inviteSeconds, id, salt),
  ]);
  if (results[0].meta.changes !== 1) {
    await requireSession(request, db, url, 'coach');
    throw duplicate;
  }
  return json({ client: await getClient(db, coach, id), token }, 201);
}

async function coachReissue(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const id = readClientId((await readJson(request)).clientId);
  const token = randomHex(32);
  const tokenHash = await sha256(token);
  const result = await db.prepare(`
    INSERT INTO pilot_invites (user_id, token_hash, expires_at)
    SELECT id, ?, unixepoch() + ? FROM pilot_users
    WHERE id = ? AND role = 'client' AND status = 'invited' AND credentials_ready = 0
      AND ${activeCoachSession}
    ON CONFLICT (user_id) DO UPDATE SET token_hash = excluded.token_hash, expires_at = excluded.expires_at
    RETURNING user_id
  `).bind(tokenHash, inviteSeconds, id, coach.token_hash).first();
  if (!result) {
    await requireSession(request, db, url, 'coach');
    await getClient(db, coach, id);
    throw new ApiError(409, 'invite_not_pending', 'La cuenta debe estar pendiente de activación.');
  }
  return json({ client: await getClient(db, coach, id), token });
}

async function coachAccess(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const body = await readJson(request);
  const id = readClientId(body.clientId);
  if (typeof body.active !== 'boolean') {
    throw invalid('invalid_access', 'Selecciona un estado de acceso válido.');
  }
  if (body.active) {
    await db.prepare(`
      UPDATE pilot_users
      SET status = CASE WHEN credentials_ready = 1 THEN 'active' ELSE 'invited' END,
          auth_epoch = auth_epoch + 1
      WHERE id = ? AND role = 'client' AND status = 'suspended' AND ${activeCoachSession}
    `).bind(id, coach.token_hash).run();
  } else {
    const target = `user_id IN (
      SELECT id FROM pilot_users WHERE id = ? AND role = 'client' AND status = 'suspended'
    ) AND ${activeCoachSession}`;
    await db.batch([
      db.prepare(`
        UPDATE pilot_users SET status = 'suspended', auth_epoch = auth_epoch + 1
        WHERE id = ? AND role = 'client' AND status <> 'suspended' AND ${activeCoachSession}
      `).bind(id, coach.token_hash),
      db.prepare(`DELETE FROM pilot_sessions WHERE ${target}`).bind(id, coach.token_hash),
      db.prepare(`DELETE FROM pilot_invites WHERE ${target}`).bind(id, coach.token_hash),
    ]);
  }
  await requireSession(request, db, url, 'coach');
  return json({ client: await getClient(db, coach, id) });
}

async function acceptInvite(request, env, url) {
  const db = env.DB;
  const { token, password } = await readJson(request);
  const rejected = new ApiError(410, 'invalid_invite', 'El enlace venció o ya no está disponible. Solicita un nuevo enlace.');
  if (typeof token !== 'string' || !tokenPattern.test(token)) throw rejected;
  if (typeof password !== 'string' || password.length < 12 || password.length > 512) {
    throw invalid('invalid_password', 'Usa entre 12 y 512 caracteres para tu contraseña.');
  }
  const inviteHash = await sha256(token);
  const user = await db.prepare(`
    SELECT u.id, u.auth_epoch FROM pilot_invites i JOIN pilot_users u ON u.id = i.user_id
    WHERE i.token_hash = ? AND i.expires_at > unixepoch()
      AND u.status = 'invited' AND u.role = 'client' AND u.credentials_ready = 0
  `).bind(inviteHash).first();
  if (!user) throw rejected;
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  return issueSession(request, db, url, {
    id: user.id, password_salt: salt, auth_epoch: user.auth_epoch + 1,
  }, rejected, [
    db.prepare(`
      UPDATE pilot_users
      SET password_salt = ?, password_hash = ?, credentials_ready = 1,
          status = 'active', auth_epoch = auth_epoch + 1
      WHERE id = ? AND auth_epoch = ? AND status = 'invited' AND role = 'client' AND credentials_ready = 0
        AND EXISTS (
          SELECT 1 FROM pilot_invites WHERE user_id = pilot_users.id AND token_hash = ? AND expires_at > unixepoch()
        )
    `).bind(salt, passwordHash, user.id, user.auth_epoch, inviteHash),
    db.prepare(`
      DELETE FROM pilot_invites WHERE user_id = ? AND token_hash = ?
      AND EXISTS (SELECT 1 FROM pilot_users WHERE id = ? AND password_salt = ?)
    `).bind(user.id, inviteHash, user.id, salt),
  ]);
}

const routes = new Map([
  ['/api/session', ['GET', getSession]],
  ['/api/login', ['POST', login]],
  ['/api/logout', ['POST', logout]],
  ['/api/onboarding', ['PUT', onboard]],
  ['/api/state', ['PUT', putState]],
  ['/api/coach/clients', ['GET', coachClients]],
  ['/api/coach/invite', ['POST', coachInvite]],
  ['/api/coach/access', ['POST', coachAccess]],
  ['/api/coach/reissue', ['POST', coachReissue]],
  ['/api/invite/accept', ['POST', acceptInvite]],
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
    if (error instanceof ApiError) return json({ error: error.message, code: error.code }, error.status, error.headers);
    console.error('StrengthLab pilot API request failed', error?.name);
    return json({ error: 'No se pudo completar la solicitud.', code: 'internal_error' }, 500);
  }
}
