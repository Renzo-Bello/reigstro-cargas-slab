import { demoAccounts } from './fixtures.mjs';
import { exerciseKey, exercisePhoto, retryPhoto, saveWithPhotos, startPhotos, withPhotos } from './exercise-photos.mjs';
import { checkinKey, clientLogView, dayNumber, daySwaps, exerciseHistory, planDay, weeklyCheckins } from './client-log.mjs';
import {
  callKey, callMessage, dailyMessage, localClock, missedNotice, reminderKey, reminderPrefs, stepsHour, stepsKey, stepsMessage,
} from './reminders.mjs';

import {
  approveWeeklyPlan, canEditRoutine, chileWeek, hasEntry, weeklyPlan, weeklySnapshots, writeWeeklyPlan,
} from './weekly-plans.mjs';

// Reglas de la videollamada (assets/videollamada.js, que carga reminders.mjs).
const { SLABCall } = globalThis;
const encoder = new TextEncoder();
const sessionSeconds = 7 * 24 * 60 * 60;
const inviteSeconds = 48 * 60 * 60;
const passwordLinkSeconds = 60 * 60;
const passwordRequestWindow = 5 * 60;
const loginWindow = 10 * 60;
const loginAttempts = 20;
const recoveryCodeCount = 8;
const recoveryCodeLength = 12;
// Sin 0, 1, i, l ni o, que se confunden al copiarlos a mano.
const recoveryAlphabet = '23456789abcdefghjkmnpqrstuvwxyz';
const maxValueBytes = 1_000_000;
const maxRequestBytes = 2_000_000;
const stateKeyPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/;
const usernamePattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’-]{1,39}$/u;
// El alias solo lo ve el entrenador: admite además signos simples como «Nacho (lunes)» o «Ana / Pedro».
const aliasPattern = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’(),/&+#·-]{1,39}$/u;
const emailPattern = /^[^\s@<>]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
const tokenPattern = /^[0-9a-f]{64}$/;

const activeSession = `
  FROM pilot_sessions auth JOIN pilot_users account ON account.id = auth.user_id
  WHERE auth.token_hash = ? AND auth.expires_at > unixepoch() AND account.status = 'active'
`;
const activeClientSession = `EXISTS (SELECT 1 ${activeSession} AND account.id = ? AND account.role = 'client')`;
const activeCoachSession = `EXISTS (SELECT 1 ${activeSession} AND account.role = 'coach')`;

// Hasta qué mes del plan (1 a 9, contando los 3 trimestres) puede ver el cliente.
// Lo decide el entrenador; si nunca lo eligió, el cliente ve el Mes 1. Los días de
// los meses bloqueados no salen del servidor, y el cliente no puede escribirlos.
const unlockKey = 'slab-unlocked-months';
const maxUnlockMonths = 9;
const unlockedSubquery = `(SELECT value FROM pilot_state WHERE user_id = account.id AND key = '${unlockKey}')`;
const planKeyPattern = /^slab-registro-plan(?:-t([1-9][0-9]?))?(?:-casa)?$/;
const planEntryPattern = /^m([1-9][0-9]?)w[0-9]/;

function readUnlocked(value) {
  const months = Number(value);
  return Number.isInteger(months) && months >= 1 && months <= maxUnlockMonths ? months : 1;
}

function planQuarter(key) {
  const match = planKeyPattern.exec(key);
  return match ? Number(match[1] || 1) : 0;
}

function lockedEntry(quarter, entryKey, months) {
  const match = planEntryPattern.exec(entryKey);
  return Boolean(match) && (quarter - 1) * 3 + Number(match[1]) > months;
}

function planObject(value) {
  try {
    const plan = JSON.parse(value);
    return plan && typeof plan === 'object' && !Array.isArray(plan) ? plan : null;
  } catch {
    return null;
  }
}

// Lo que ve el cliente de un plan: solo los días de los meses desbloqueados.
function visiblePlanValue(key, value, months) {
  const quarter = planQuarter(key);
  const plan = quarter && months < maxUnlockMonths ? planObject(value) : null;
  if (!plan) return value;
  return JSON.stringify(Object.fromEntries(Object.entries(plan)
    .filter(([entryKey]) => !lockedEntry(quarter, entryKey, months))));
}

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

function validateNewPassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 512) {
    throw invalid('invalid_password', 'Usa entre 12 y 512 caracteres para tu contraseña.');
  }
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

function readCookie(request, name) {
  const prefix = `${name}=`;
  const candidates = (request.headers.get('Cookie') ?? '').split(';')
    .map(part => part.trim()).filter(part => part.startsWith(prefix));
  return candidates.length === 1 ? candidates[0].slice(prefix.length) : null;
}

function sessionToken(request, url) {
  const token = readCookie(request, cookieName(url));
  return token && tokenPattern.test(token) ? token : null;
}

async function cookieHash(request, url) {
  const token = sessionToken(request, url);
  return token ? sha256(token) : null;
}

/* ── Varias cuentas en el mismo navegador, como en Gmail ──
   La sesión activa va en su cookie de siempre; las otras sesiones abiertas, en una cookie
   aparte (también HttpOnly). Cada una se abrió con su contraseña: cambiar solo las intercambia. */
const maxOtherAccounts = 4;

function othersCookieName(url) {
  return url.protocol === 'https:' ? '__Host-slab_pilot_others' : 'slab_pilot_others';
}

function othersCookie(url, tokens) {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  const maxAge = tokens.length ? sessionSeconds : 0;
  return `${othersCookieName(url)}=${tokens.join('.')}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}

function otherTokens(request, url) {
  const value = readCookie(request, othersCookieName(url)) ?? '';
  return [...new Set(value.split('.').filter(token => tokenPattern.test(token)))].slice(0, maxOtherAccounts);
}

// Las otras cuentas con sesión vigente, sin repetir y distintas de la activa.
async function otherSessions(request, db, url, currentId) {
  const sessions = [];
  for (const token of otherTokens(request, url)) {
    const account = await db.prepare(`
      SELECT account.id, account.email, account.username, account.role ${activeSession}
    `).bind(await sha256(token)).first();
    if (account && account.id !== currentId && !sessions.some(session => session.user.id === account.id)) {
      sessions.push({ token, user: account });
    }
  }
  return sessions;
}

function accountView({ email, username, role }) {
  return { email, name: username, role };
}

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

async function sessionUser(request, db, url) {
  const tokenHash = await cookieHash(request, url);
  if (!tokenHash) return null;
  return db.prepare(`
    SELECT account.id, account.email, account.username, account.role, auth.token_hash,
      ${unlockedSubquery} AS unlocked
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
    SELECT u.id, u.email, u.username, u.role, s.key, s.value, s.version
    FROM pilot_sessions auth JOIN pilot_users u ON u.id = auth.user_id
    LEFT JOIN pilot_state s ON s.user_id = u.id
    WHERE auth.token_hash = ? AND auth.expires_at > unixepoch() AND u.status = 'active'
  `).bind(tokenHash).all();
  if (results.length === 0) throw sessionRequired();
  const user = publicUser(results[0]);
  const state = Object.fromEntries(results.filter(row => row.key !== null)
    .map(({ key, value, version }) => [key, { value, version }]));
  const catalog = user.role === 'coach'
    ? await withPhotos(db, results[0].id, customExercises(state[customExercisesKey]?.value))
    : await coachCatalog(db);
  if (user.role !== 'client') return { user, state, catalog };
  const visible = clientVisibleState(state);
  return { user, state: visible, catalog, daily: await clientDaily(db, results[0].id, visible, results[0].username) };
}

// ¿Entrenó hoy (en su día local), en cualquier día del plan? 'finished', 'started' (a medias) o ''.
async function trainedOn(db, clientId, now, clock) {
  const midnight = Math.floor(now.getTime() / 1000) - clock.sinceMidnight;
  const finished = await db.prepare(`
    SELECT MAX(kind = 'session_finished') AS finished FROM pilot_events WHERE client_id = ? AND kind IN ('session_started', 'session_finished')
      AND created_at >= ? AND created_at < ?
  `).bind(clientId, midnight, midnight + 86400).first('finished');
  return finished === null || finished === undefined ? '' : finished ? 'finished' : 'started';
}

// Mensaje del día en la app del cliente (el mismo que el recordatorio), en su zona horaria.
async function clientDaily(db, clientId, state, name) {
  try {
    const values = Object.fromEntries(Object.entries(state).map(([key, entry]) => [key, entry.value]));
    const now = new Date();
    const clock = localClock(now, reminderPrefs(values[reminderKey]).tz);
    const trainedToday = await trainedOn(db, clientId, now, clock);
    return dailyMessage({ state: values, today: clock.date, name, trainedToday });
  } catch (error) {
    console.error('StrengthLab daily message failed', error?.name);
    return null;
  }
}

// Del plan, el cliente solo ve los meses que el entrenador le desbloqueó.
function clientVisibleState(state) {
  const months = readUnlocked(state[unlockKey]?.value);
  for (const [key, entry] of Object.entries(state)) {
    if (key.startsWith('slab-weekly-review-')) delete state[key];
    else if (planQuarter(key)) entry.value = visiblePlanValue(key, entry.value, months);
  }
  return state;
}

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && emailPattern.test(email) ? email : null;
}

function findUser(db, email) {
  return db.prepare(`
    SELECT id, role, status, credentials_ready, auth_epoch, password_salt, password_hash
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

async function issueSession(request, db, url, user, rejected, before = [], keep = null) {
  const token = randomHex(32);
  const tokenHash = await sha256(token);
  // `keep`: la sesión anterior (de otra cuenta) se guarda en vez de cerrarse.
  const previousToken = keep ? null : await cookieHash(request, url);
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
  const cookies = [['Set-Cookie', sessionCookie(url, token, sessionSeconds)]];
  if (keep) cookies.push(['Set-Cookie', othersCookie(url, [keep, ...otherTokens(request, url).filter(other => other !== keep)]
    .slice(0, maxOtherAccounts))]);
  return json(await sessionView(db, tokenHash), 200, cookies);
}

// Si en este navegador hay otra cuenta abierta, su sesión se guarda en vez de cerrarse:
// se vuelve a ella desde el menú, sin contraseña.
async function otherAccountSession(request, db, url, userId) {
  const previous = await sessionUser(request, db, url);
  return previous && previous.id !== userId ? sessionToken(request, url) : null;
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
  // «Añadir otra cuenta»: si ya había una sesión de otra cuenta, queda abierta para volver a ella.
  const keep = body.add === true ? await otherAccountSession(request, db, url, user.id) : null;
  return issueSession(request, db, url, user, rejected, [], keep);
}

async function requestPassword(request, env) {
  const email = normalizeEmail((await readJson(request)).email);
  if (email) {
    await env.DB.prepare(`
      INSERT INTO pilot_password_resets (user_id, auth_epoch, requested_at)
      SELECT id, auth_epoch, unixepoch() FROM pilot_users
      WHERE email = ? AND role = 'client' AND status = 'active' AND credentials_ready = 1
      ON CONFLICT (user_id) DO UPDATE SET
        requested_at = excluded.requested_at,
        token_hash = CASE WHEN auth_epoch = excluded.auth_epoch THEN token_hash END,
        expires_at = CASE WHEN auth_epoch = excluded.auth_epoch THEN expires_at END,
        auth_epoch = excluded.auth_epoch
      WHERE auth_epoch <> excluded.auth_epoch OR requested_at IS NULL OR requested_at <= unixepoch() - ?
    `).bind(email, passwordRequestWindow).run();
  }
  return json({ ok: true });
}

function passwordChangeIdentity(userId) {
  return `password-change:${userId}`;
}

function recoveryIdentity(userId) {
  return `recovery-code:${userId}`;
}

// `extra`: más cambios [sql, valores] que solo se aplican si la contraseña sí cambió.
async function rotatePassword(db, url, user, password, guard, parameters, extra = []) {
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const replaced = `EXISTS (
    SELECT 1 FROM pilot_users WHERE id = ? AND password_salt = ? AND auth_epoch = ?
  )`;
  const newCredentials = [user.id, salt, user.auth_epoch + 1];
  const results = await db.batch([
    db.prepare(`
      UPDATE pilot_users
      SET password_salt = ?, password_hash = ?, auth_epoch = auth_epoch + 1
      WHERE id = ? AND auth_epoch = ? AND status = 'active' AND credentials_ready = 1 AND ${guard}
    `).bind(salt, passwordHash, user.id, user.auth_epoch, ...parameters),
    db.prepare(`DELETE FROM pilot_sessions WHERE user_id = ? AND ${replaced}`).bind(user.id, ...newCredentials),
    db.prepare(`DELETE FROM pilot_password_resets WHERE user_id = ? AND ${replaced}`)
      .bind(user.id, ...newCredentials),
    db.prepare(`DELETE FROM pilot_login_limits WHERE identity IN (?, ?, ?) AND ${replaced}`)
      .bind(user.id, passwordChangeIdentity(user.id), recoveryIdentity(user.id), ...newCredentials),
    ...extra.map(([sql, values]) => db.prepare(`${sql} AND ${replaced}`).bind(...values, ...newCredentials)),
  ]);
  if (results[0].meta.changes !== 1) return null;
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(url) });
}

function newRecoveryCode() {
  let code = '';
  while (code.length < recoveryCodeLength) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      // Descarta los bytes que inclinarían el reparto entre los 31 caracteres.
      if (byte < 248 && code.length < recoveryCodeLength) code += recoveryAlphabet[byte % recoveryAlphabet.length];
    }
  }
  return code;
}

// Se muestran como XXXX-XXXX-XXXX; al escribirlos dan igual mayúsculas, espacios y guiones.
function formatRecoveryCode(code) {
  return code.toUpperCase().match(/.{4}/g).join('-');
}

function normalizeRecoveryCode(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  const code = value.toLowerCase().replace(/[\s-]/g, '');
  return code.length === recoveryCodeLength && [...code].every(char => recoveryAlphabet.includes(char)) ? code : null;
}

function recoveryCodeHash(userId, code) {
  return sha256(`recovery-code:${userId}:${code}`);
}

async function recoveryStatus(db, userId) {
  const row = await db.prepare(`
    SELECT count(*) AS total, coalesce(sum(used_at IS NULL), 0) AS remaining, max(created_at) AS created_at
    FROM pilot_recovery_codes WHERE user_id = ? AND (expires_at IS NULL OR expires_at > unixepoch())
  `).bind(userId).first();
  return { total: Number(row.total), remaining: Number(row.remaining), createdAt: row.created_at };
}

// El entrenador ve cuántos códigos le quedan (GET) o crea una tanda nueva con su
// contraseña actual (POST): los anteriores dejan de servir y los nuevos se muestran una vez.
async function coachRecoveryCodes(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  if (request.method === 'GET') return json(await recoveryStatus(db, coach.id));
  const { currentPassword } = await readJson(request, 8192);
  const rejected = invalid('invalid_current_password', 'La contraseña actual no coincide.');
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 512) throw rejected;
  const user = await findUser(db, coach.email);
  if (user?.id !== coach.id || user.status !== 'active' || user.credentials_ready !== 1) throw sessionRequired();
  await throttleLogin(db, passwordChangeIdentity(user.id));
  if (!equalDigests(user.password_hash, await hashPassword(currentPassword, user.password_salt))) throw rejected;

  const codes = Array.from({ length: recoveryCodeCount }, newRecoveryCode);
  const hashes = await Promise.all(codes.map(code => recoveryCodeHash(user.id, code)));
  // Solo si la sesión sigue abierta y la contraseña no cambió mientras tanto.
  const unchanged = `EXISTS (SELECT 1 ${activeSession} AND account.id = ? AND account.password_salt = ?)`;
  const guard = [coach.token_hash, user.id, user.password_salt];
  const results = await db.batch([
    db.prepare(`DELETE FROM pilot_recovery_codes WHERE user_id = ? AND ${unchanged}`).bind(user.id, ...guard),
    db.prepare(`
      INSERT INTO pilot_recovery_codes (user_id, code_hash, created_at)
      SELECT ?, value, unixepoch() FROM json_each(?) WHERE ${unchanged}
    `).bind(user.id, JSON.stringify(hashes), ...guard),
    db.prepare(`DELETE FROM pilot_login_limits WHERE identity = ? AND ${unchanged}`)
      .bind(passwordChangeIdentity(user.id), ...guard),
  ]);
  if (results[1].meta.changes !== recoveryCodeCount) {
    await requireSession(request, db, url, 'coach');
    throw new ApiError(409, 'password_changed', 'La contraseña cambió. Vuelve a iniciar sesión.');
  }
  return json({ codes: codes.map(formatRecoveryCode), ...await recoveryStatus(db, user.id) });
}

// Nadie le manda un enlace al entrenador: con uno de sus códigos elige una contraseña nueva.
// El código queda usado en el mismo paso, y se cierran sus sesiones abiertas.
async function recoverPassword(request, env, url) {
  const db = env.DB;
  const body = await readJson(request, 8192);
  const rejected = new ApiError(401, 'invalid_recovery_code', 'El correo o el código no coinciden.');
  const email = normalizeEmail(body.email);
  const code = normalizeRecoveryCode(body.code);
  if (!email || !code) throw rejected;
  validateNewPassword(body.password);
  const user = await findUser(db, email);
  if (!user || user.role !== 'coach' || user.status !== 'active' || user.credentials_ready !== 1) throw rejected;
  await throttleLogin(db, recoveryIdentity(user.id));
  const codeHash = await recoveryCodeHash(user.id, code);
  const unused = `EXISTS (
    SELECT 1 FROM pilot_recovery_codes WHERE user_id = pilot_users.id AND code_hash = ? AND used_at IS NULL
      AND (expires_at IS NULL OR expires_at > unixepoch())
  )`;
  const response = await rotatePassword(db, url, user, body.password, `role = 'coach' AND ${unused}`, [codeHash], [
    ['UPDATE pilot_recovery_codes SET used_at = unixepoch() WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
      [user.id, codeHash]],
  ]);
  if (!response) throw rejected;
  const { remaining } = await recoveryStatus(db, user.id);
  return json({ ok: true, remaining }, 200, { 'Set-Cookie': sessionCookie(url) });
}

async function resetPassword(request, env, url) {
  const db = env.DB;
  const { token, password } = await readJson(request);
  const rejected = new ApiError(410, 'invalid_password_link', 'El enlace venció o ya se usó. Solicita uno nuevo.');
  if (typeof token !== 'string' || !tokenPattern.test(token)) throw rejected;
  const tokenHash = await sha256(token);
  const validLink = `EXISTS (
    SELECT 1 FROM pilot_password_resets
    WHERE user_id = pilot_users.id AND auth_epoch = pilot_users.auth_epoch
      AND token_hash = ? AND expires_at > unixepoch()
  )`;
  const user = await db.prepare(`
    SELECT id, auth_epoch FROM pilot_users
    WHERE role = 'client' AND status = 'active' AND credentials_ready = 1 AND ${validLink}
  `).bind(tokenHash).first();
  if (!user) throw rejected;
  validateNewPassword(password);
  const keep = await otherAccountSession(request, db, url, user.id);
  const response = await rotatePassword(db, url, user, password, `role = 'client' AND ${validLink}`, [tokenHash]);
  if (!response) throw rejected;
  // Con la nueva contraseña ya entra a su cuenta; si había otra abierta (la del entrenador), sigue abierta.
  const fresh = await db.prepare(`
    SELECT id, password_salt, auth_epoch FROM pilot_users WHERE id = ? AND status = 'active' AND credentials_ready = 1
  `).bind(user.id).first();
  if (!fresh) throw rejected;
  return issueSession(request, db, url, fresh, rejected, [], keep);
}

async function changePassword(request, env, url) {
  const db = env.DB;
  const session = await requireSession(request, db, url);
  const { currentPassword, password } = await readJson(request, 8192);
  validateNewPassword(password);
  const rejected = invalid('invalid_current_password', 'La contraseña actual no coincide.');
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 512) throw rejected;
  const user = await findUser(db, session.email);
  if (user?.id !== session.id || user.status !== 'active' || user.credentials_ready !== 1) throw sessionRequired();
  await throttleLogin(db, passwordChangeIdentity(user.id));
  if (!equalDigests(user.password_hash, await hashPassword(currentPassword, user.password_salt))) throw rejected;
  const response = await rotatePassword(db, url, user, password, `
    password_salt = ? AND password_hash = ? AND EXISTS (SELECT 1 ${activeSession} AND account.id = ?)
  `, [user.password_salt, user.password_hash, session.token_hash, user.id]);
  if (response) return response;
  await requireSession(request, db, url);
  throw new ApiError(409, 'password_changed', 'La contraseña cambió. Vuelve a iniciar sesión.');
}

async function getSession(request, env, url, ctx) {
  const user = await requireSession(request, env.DB, url);
  const check = url.searchParams.get('check') === '1';
  if (user.role === 'client' && (!check || url.searchParams.get('opened') === '1')) {
    await noteAppOpened(request, env, url, ctx, user);
  }
  if (check) return json({ user: publicUser(user) });
  return json(await sessionView(env.DB, user.token_hash));
}

// Fecha de hoy en Chile: el aviso «entró a la app» sale una vez por cliente y por día.
function chileDay() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

async function noteAppOpened(request, env, url, ctx, user) {
  const db = env.DB;
  try {
    // Si es el entrenador probando con su cuenta de prueba, no se avisa a sí mismo.
    if ((await otherSessions(request, db, url, user.id)).some(session => session.user.role === 'coach')) return;
    const result = await db.prepare(`
      INSERT OR IGNORE INTO pilot_events (client_id, kind, detail, dedupe, created_at)
      VALUES (?, 'app_opened', '{}', ?, unixepoch())
    `).bind(user.id, 'open:' + chileDay()).run();
    if (result.meta.changes) later(ctx, deliverNotices(db, url));
  } catch (error) {
    console.error('StrengthLab app-open notice not recorded', error?.name);
  }
}

// Cuentas abiertas en este navegador (GET) y cambio a otra de ellas (POST).
async function accounts(request, env, url) {
  const db = env.DB;
  const user = await requireSession(request, db, url);
  const others = await otherSessions(request, db, url, user.id);
  if (request.method === 'GET') {
    return json({ current: accountView(user), others: others.map(session => accountView(session.user)) }, 200,
      [['Set-Cookie', othersCookie(url, others.map(session => session.token))]]);
  }
  if (request.method === 'DELETE') {
    // Cierra la sesión de otra cuenta abierta en este navegador; la activa no cambia.
    const email = normalizeEmail((await readJson(request)).email);
    const closed = others.find(session => session.user.email === email);
    if (closed) await db.prepare('DELETE FROM pilot_sessions WHERE token_hash = ?').bind(await sha256(closed.token)).run();
    const rest = others.filter(session => session !== closed);
    return json({ others: rest.map(session => accountView(session.user)) }, 200,
      [['Set-Cookie', othersCookie(url, rest.map(session => session.token))]]);
  }
  const email = normalizeEmail((await readJson(request)).email);
  const chosen = others.find(session => session.user.email === email);
  if (!chosen) throw new ApiError(404, 'account_not_open', 'Esa cuenta ya no tiene la sesión abierta. Inicia sesión otra vez.');
  const rest = [sessionToken(request, url), ...others.filter(session => session !== chosen).map(session => session.token)];
  return json({ user: publicUser(chosen.user) }, 200, [
    ['Set-Cookie', sessionCookie(url, chosen.token, sessionSeconds)],
    ['Set-Cookie', othersCookie(url, rest.slice(0, maxOtherAccounts))],
  ]);
}

async function logout(request, env, url) {
  const db = env.DB;
  const user = await sessionUser(request, db, url);
  if (user) {
    enforceExpectedAccount(request, user);
    await db.prepare('DELETE FROM pilot_sessions WHERE token_hash = ?').bind(user.token_hash).run();
    // Con otra cuenta abierta en este navegador, se sigue en esa.
    const [next, ...rest] = await otherSessions(request, db, url, user.id);
    if (next) {
      return json({ ok: true, switchedTo: publicUser(next.user) }, 200, [
        ['Set-Cookie', sessionCookie(url, next.token, sessionSeconds)],
        ['Set-Cookie', othersCookie(url, rest.map(session => session.token))],
      ]);
    }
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
  ]);
  return json(await sessionView(db, user.token_hash));
}

// El cliente envía el plan sin los meses bloqueados: se guarda lo suyo y se
// conservan intactos los días bloqueados que ya preparó el entrenador (`current`).
function clientPlanValue(user, key, value, current) {
  const quarter = planQuarter(key);
  const months = readUnlocked(user.unlocked);
  if (!quarter || months >= maxUnlockMonths) return value;
  const incoming = planObject(value);
  if (!incoming) throw invalid('invalid_state', 'El plan debe ser un objeto válido.');
  const merged = {};
  for (const [entryKey, entry] of Object.entries(incoming)) {
    if (!lockedEntry(quarter, entryKey, months)) merged[entryKey] = entry;
  }
  for (const [entryKey, entry] of Object.entries(planObject(current?.value) || {})) {
    if (lockedEntry(quarter, entryKey, months)) merged[entryKey] = entry;
  }
  return JSON.stringify(merged);
}

// La app del cliente pregunta qué cambió sin recargar: sin `keys` devuelve solo las versiones;
// con `keys` (separadas por coma), el valor que ve el cliente de esas claves.
async function getState(request, env, url) {
  const db = env.DB;
  const user = await requireSession(request, db, url, 'client');
  const wanted = (url.searchParams.get('keys') || '').split(',').filter(key => stateKeyPattern.test(key)).slice(0, 40);
  if (!wanted.length) {
    const { results } = await db.prepare('SELECT key, version FROM pilot_state WHERE user_id = ?').bind(user.id).all();
    return json({ versions: Object.fromEntries(results.filter(row => !row.key.startsWith('slab-weekly-review-'))
      .map(row => [row.key, row.version])) });
  }
  const { results } = await db.prepare('SELECT key, value, version FROM pilot_state WHERE user_id = ?').bind(user.id).all();
  const visible = clientVisibleState(Object.fromEntries(results.map(({ key, value, version }) => [key, { value, version }])));
  return json({ state: Object.fromEntries(wanted.filter(key => visible[key]).map(key => [key, visible[key]])) });
}

function stateRoute(request, env, url, ctx) {
  return request.method === 'GET' ? getState(request, env, url) : putState(request, env, url, ctx);
}

async function putState(request, env, url, ctx) {
  const db = env.DB;
  const user = await requireSession(request, db, url, 'client');
  const { key, value, version } = await readJson(request, maxRequestBytes);
  if (typeof key !== 'string' || !stateKeyPattern.test(key) ||
      typeof value !== 'string' || !Number.isSafeInteger(version) ||
      version < 0 || version === Number.MAX_SAFE_INTEGER) {
    throw invalid('invalid_state', 'El cambio requiere una clave, un texto y una versión válidos.');
  }
  if (key === unlockKey || key === callKey || key.startsWith('slab-weekly-review-')) {
    throw new ApiError(403, 'state_forbidden', 'Este ajuste lo cambia Renzo.');
  }
  // De un plan se lee lo guardado: conserva los meses bloqueados y dice qué días empezó o terminó.
  const planKey = planQuarter(key) > 0;
  const current = (planKey || key === checkinKey) && version > 0 ? await db.prepare(`
    SELECT value FROM pilot_state WHERE user_id = ? AND key = ? AND version = ?
  `).bind(user.id, key, version).first() : null;
  if (planKey && version > 0 && !current) throw new ApiError(409, 'state_conflict', 'El registro cambió en otra sesión.');
  const stored = clientPlanValue(user, key, value, current);
  if (encoder.encode(stored).byteLength > maxValueBytes) {
    throw new ApiError(413, 'state_too_large', 'El registro es demasiado grande para guardar.');
  }

  const result = version === 0
    ? await db.prepare(`
        INSERT INTO pilot_state (user_id, key, value, version)
        SELECT ?, ?, ?, 1 WHERE ${activeClientSession}
        ON CONFLICT (user_id, key) DO NOTHING RETURNING version
      `).bind(user.id, key, stored, user.token_hash, user.id).first()
    : await db.prepare(`
        UPDATE pilot_state SET value = ?, version = version + 1
        WHERE user_id = ? AND key = ? AND version = ? AND ${activeClientSession}
        RETURNING version
      `).bind(stored, user.id, key, version, user.token_hash, user.id).first();
  if (!result) {
    await requireSession(request, db, url, 'client');
    throw new ApiError(409, 'state_conflict', 'El registro cambió en otra sesión.');
  }
  if (planKey) await recordNotices(env, url, ctx, user.id, sessionNotices(key, current?.value, stored));
  if (key === checkinKey) await recordNotices(env, url, ctx, user.id, checkinNotices(current?.value, stored));
  return json({ version: result.version });
}

const clientFields = `id, email, username, coach_alias AS alias, status, EXISTS (
  SELECT 1 FROM pilot_password_resets
  WHERE user_id = pilot_users.id AND auth_epoch = pilot_users.auth_epoch AND requested_at IS NOT NULL
) AS passwordRequested, (
  SELECT value FROM pilot_state WHERE user_id = pilot_users.id AND key = 'slab-training-days'
) AS scheduleValue, (
  SELECT value FROM pilot_state WHERE user_id = pilot_users.id AND key = '${unlockKey}'
) AS unlockedValue, (
  SELECT value FROM pilot_state WHERE user_id = pilot_users.id AND key = '${callKey}'
) AS callValue`;

// Días que entrena el cliente (para el panel): [1, 2, 3, 4, 5] si no hay otros.
function clientView(row) {
  const { scheduleValue, unlockedValue, callValue, ...client } = row;
  let schedule = null;
  try {
    schedule = trainingSchedule(JSON.parse(scheduleValue));
  } catch {
    schedule = null;
  }
  return { ...client, schedule: schedule || [1, 2, 3, 4, 5], unlocked: readUnlocked(unlockedValue), call: SLABCall.read(callValue) };
}

async function coachClients(request, env, url) {
  const coach = await requireSession(request, env.DB, url, 'coach');
  const { results } = await env.DB.prepare(`
    SELECT ${clientFields} FROM pilot_users
    WHERE role = 'client' AND ${activeCoachSession}
    ORDER BY email
  `).bind(coach.token_hash).all();
  return json({ clients: results.map(clientView) });
}

async function getClient(db, coach, id) {
  const client = await db.prepare(`
    SELECT ${clientFields} FROM pilot_users
    WHERE id = ? AND role = 'client' AND ${activeCoachSession}
  `).bind(id, coach.token_hash).first();
  if (!client) throw new ApiError(404, 'client_not_found', 'No encontramos esa cuenta.');
  return clientView(client);
}

function readClientId(value) {
  if (typeof value !== 'string' || !/^[a-z0-9-]{1,64}$/.test(value)) {
    throw invalid('invalid_client', 'Selecciona una cuenta válida.');
  }
  return value;
}

function boundedInteger(value, maximum) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isInteger(number) && number >= 1 && number <= maximum ? number : null;
}

function routineSlot(input) {
  const clientId = readClientId(input.clientId);
  const { mode } = input;
  const quarter = boundedInteger(input.quarter, 3);
  const month = boundedInteger(input.month, 3);
  const week = boundedInteger(input.week, 4);
  const day = boundedInteger(input.day, 5);
  if (!quarter || !month || !week || !day || !['gimnasio', 'casa'].includes(mode)) {
    throw invalid('invalid_routine_slot', 'Selecciona el modo, trimestre, mes, semana y día.');
  }
  const key = 'slab-registro-plan' + (quarter > 1 ? '-t' + quarter : '') + (mode === 'casa' ? '-casa' : '');
  return { clientId, key, dayKey: `m${month}w${week}d${day}`, slot: { mode, quarter, month, week, day } };
}

// Un ejercicio del plan tal como lo edita el entrenador.
function routineExercise(exercise) {
  const targets = (Array.isArray(exercise.series) ? exercise.series : []).filter(Boolean).map(set => ({
    reps: set?.targetReps || '', weight: set?.targetPeso || '', rpe: set?.rpe || '', type: set?.coachType || '',
    note: typeof set?.coachNote === 'string' ? set.coachNote : '',
  }));
  const first = targets[0] || { reps: '', weight: '', rpe: '', type: '', note: '' };
  const view = {
    name: exercise.nombre,
    sets: targets.length || boundedInteger(exercise.sets, 12) || 1,
    reps: first.reps,
    weight: first.weight,
    rpe: first.rpe,
    effort: exercise.coachEffort === 'rir' ? 'rir' : 'rpe',
    rest: exercise.coachRest ? String(exercise.coachRest) : '',
    note: exercise.coachNote || '',
    tipo: exercise.coachTipo || '',
    rir: exercise.coachRir || '',
  };
  if (exercise.coachIntensidad) view.intensity = exercise.coachIntensidad;
  // Series con metas distintas (Top set de 6, back off de 6–8; RIR 1, 2): se devuelven una a una.
  if (targets.some(set => set.reps !== first.reps || set.weight !== first.weight || set.rpe !== first.rpe ||
      set.type !== first.type || set.note)) {
    view.series = targets;
  }
  return view;
}

const namedExercises = list => (Array.isArray(list) ? list : []).filter(exercise => exercise && hasEntry(exercise.nombre));

function routineView(plan, dayKey, version) {
  const editable = canEditRoutine(plan, dayKey);
  const exercises = editable ? namedExercises(plan[dayKey]).map(routineExercise) : [];
  const title = editable && typeof plan[dayKey + '_title'] === 'string' ? plan[dayKey + '_title'] : '';
  return { exercises, title, version, editable };
}

// El mismo día de la semana anterior más cercana que tenga rutina (dentro del trimestre),
// para copiarla a un día vacío. Solo lo que pautó el entrenador: los ejercicios y las
// series que sumó el cliente no se copian.
function previousRoutine(plan, { month, week, day }) {
  for (let index = (month - 1) * 4 + week - 2; index >= 0; index--) {
    const m = Math.floor(index / 4) + 1;
    const w = index % 4 + 1;
    const exercises = namedExercises(plan[`m${m}w${w}d${day}`]).filter(exercise => exercise.assigned).map(exercise => ({
      ...exercise,
      series: (Array.isArray(exercise.series) ? exercise.series : []).filter(set => set?.assigned && hasEntry(set.targetReps)),
    })).filter(exercise => exercise.series.length).map(routineExercise);
    if (exercises.length) {
      const title = plan[`m${m}w${w}d${day}_title`];
      return { month: m, week: w, title: typeof title === 'string' ? title : '', exercises };
    }
  }
  return null;
}

// Igual que pilot/rutina-excel.js: "8–12", "12–25/lado", "30 s", "20–40 s/lado",
// "15 min", "AMRAP", "Al fallo" y "RIR 1" (repeticiones hasta dejar 1 en reserva).
const repsPattern = /^(\d{1,3})(?:\s*(?:-|–|a)\s*(\d{1,3}))?\s*(s|seg|segs|segundos|''|"|min|mins|minutos?|')?\s*(\/\s*lado|por\s+lado|c\/\s*lado)?$/i;
const repsWords = { AMRAP: 'AMRAP', FALLO: 'Al fallo', 'AL FALLO': 'Al fallo', 'HASTA EL FALLO': 'Al fallo' };
function targetReps(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const word = repsWords[text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()];
  if (word) return word;
  const reserve = /^RIR\s*([0-5])$/i.exec(text);
  if (reserve) return 'RIR ' + reserve[1];
  const match = repsPattern.exec(text);
  if (!match) return null;
  const minimum = Number(match[1]);
  const maximum = Number(match[2] ?? match[1]);
  const minutes = /^(?:min|mins|minutos?|')$/i.test(match[3] || '');
  const seconds = Boolean(match[3]) && !minutes;
  if (minimum < 1 || maximum < minimum || (minutes ? maximum > 180 : !seconds && maximum > 99)) return null;
  return (minimum === maximum ? String(minimum) : `${minimum}–${maximum}`) +
    (minutes ? ' min' : seconds ? ' s' : '') + (match[4] ? '/lado' : '');
}

// Nombre del día que pone el entrenador ("Jalón", "Pierna anterior", "Torso A").
// Se guarda en el plan como m1w1d1_title, junto a la rutina de ese día.
function dayTitle(value) {
  const title = optionalText(value, 40);
  return title === null || /[\r\n]/.test(title) ? null : title;
}

function setDayTitle(plan, dayKey, title) {
  if (title && Array.isArray(plan[dayKey]) && plan[dayKey].length) plan[dayKey + '_title'] = title;
  else delete plan[dayKey + '_title'];
}

function optionalText(value, maximum) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > maximum) return null;
  return value.replace(/\s+/g, ' ').trim();
}

// Tipos de serie que puede marcar el entrenador. El calentamiento no cuenta como serie efectiva.
const setTypes = ['Calentamiento', 'Aproximación', 'Top set', 'Back off', 'Drop set'];
// Esfuerzo pautado: RPE de 5 a 10 o RIR de 0 a 5, de medio en medio.
const effortPatterns = {
  rpe: /^(?:[5-9](?:\.[05])?|10(?:\.0)?)$/,
  rir: /^(?:[0-4](?:\.[05])?|5(?:\.0)?)$/,
};

// Meta de una serie: repeticiones, peso (kg, opcional), esfuerzo (opcional) y tipo (opcional).
function setTarget(input, effort) {
  const reps = targetReps(input?.reps);
  const weight = typeof input?.weight === 'string' ? input.weight.trim().replace(',', '.') : null;
  const rpe = typeof input?.rpe === 'string' ? input.rpe.trim().replace(',', '.') : null;
  const type = input?.type === undefined || input.type === '' ? '' : setTypes.includes(input.type) ? input.type : null;
  const note = optionalText(input?.note, 200);
  if (note === null) return null;
  if (!reps || weight === null || (weight !== '' && (!/^\d{1,4}(?:\.\d{1,2})?$/.test(weight) || Number(weight) > 9999)) ||
      rpe === null || (rpe !== '' && !effortPatterns[effort].test(rpe)) || type === null) return null;
  return { reps, weight, rpe: rpe === '' ? '' : String(Number(rpe)), type, note };
}

function nativeRoutine(exercises) {
  if (!Array.isArray(exercises) || exercises.length > 20) {
    throw invalid('invalid_routine', 'Puedes asignar hasta 20 ejercicios por día.');
  }
  return exercises.map(row => {
    const name = typeof row?.name === 'string' ? row.name.trim() : '';
    const sets = boundedInteger(row?.sets, 12);
    const effort = row?.effort === undefined || row.effort === 'rpe' ? 'rpe' : row.effort === 'rir' ? 'rir' : null;
    // Con `series`, cada serie trae su propia meta; sin ella, todas repiten la del ejercicio.
    const target = set => setTarget(set, effort);
    const targets = !sets || !effort ? null : row?.series === undefined ? Array(sets).fill(target({ ...row, type: '', note: '' }))
      : Array.isArray(row.series) && row.series.length === sets ? row.series.map(target) : null;
    const rir = optionalText(row?.rir, 4);
    const restText = optionalText(row?.rest === undefined || row?.rest === null ? '' : String(row.rest), 4);
    const rest = restText ? Number(restText) : 0;
    const note = optionalText(row?.note, 500);
    const tipo = optionalText(row?.tipo, 30);
    // Intensidad del cardio: Suave, Moderado o Intenso (opcional).
    const intensity = row?.intensity === undefined || row.intensity === '' ? ''
      : globalThis.SLABCardio.intensities.includes(row.intensity) ? row.intensity : null;
    if (!name || name.length > 100 || /[\r\n]/.test(name) || !targets || targets.some(target => !target) ||
        rir === null || (rir !== '' && !/^[0-5](?:\.5)?$/.test(rir)) ||
        restText === null || (restText !== '' && (!/^\d{1,3}$/.test(restText) || rest < 15 || rest > 600)) ||
        note === null || tipo === null || intensity === null) {
      throw invalid('invalid_routine', 'Revisa el ejercicio, las series, las repeticiones y los objetivos.');
    }
    const series = targets.map(target => {
      const set = {
        assigned: true, targetReps: target.reps, targetPeso: target.weight,
        peso: '', reps: '', rpe: target.rpe, rpeReal: '', done: false, warmup: target.type === 'Calentamiento',
      };
      if (target.type) set.coachType = target.type;
      if (target.note) set.coachNote = target.note;
      return set;
    });
    const exercise = { nombre: name, assigned: true, nota: '', hecho: false, rirMode: effort === 'rir', series };
    // Escala del esfuerzo pautado; el cliente puede anotar el real en la otra.
    if (effort === 'rir') exercise.coachEffort = 'rir';
    // Indicaciones del entrenador: el cliente las ve, pero no las edita.
    if (tipo) exercise.coachTipo = tipo;
    if (intensity && globalThis.SLABCardio.is(name, tipo)) exercise.coachIntensidad = intensity;
    if (rir) exercise.coachRir = rir;
    if (rest) exercise.coachRest = rest;
    if (note) exercise.coachNote = note;
    return exercise;
  });
}

// Días de la semana en que entrena el cliente: posición = Día 1…5 del plan,
// valor = 1 (lunes) … 7 (domingo) o null. Los días con valor van en orden.
const trainingDaysKey = 'slab-training-days';
function trainingSchedule(value) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length !== 5 ||
      value.some(day => day !== null && (!Number.isInteger(day) || day < 1 || day > 7))) {
    throw invalid('invalid_schedule', 'Revisa los días de entrenamiento.');
  }
  const set = value.filter(day => day !== null);
  if (!set.length || set.some((day, index) => index && day <= set[index - 1])) {
    throw invalid('invalid_schedule', 'Revisa los días de entrenamiento.');
  }
  return value;
}

function parseClientPlan(stored) {
  let plan;
  try {
    plan = stored ? JSON.parse(stored.value) : {};
  } catch {
    plan = null;
  }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    throw new ApiError(409, 'routine_logged', 'El plan existente requiere revisión antes de editarlo.');
  }
  return { plan, version: stored?.version ?? 0, stored: Boolean(stored) };
}

async function writeClientPlan(request, db, url, coach, clientId, key, plan, version) {
  const serialized = JSON.stringify(plan);
  if (encoder.encode(serialized).byteLength > maxValueBytes) {
    throw new ApiError(413, 'state_too_large', 'El plan es demasiado grande para guardar.');
  }
  const saved = version === 0
    ? await db.prepare(`
        INSERT INTO pilot_state (user_id, key, value, version)
        SELECT id, ?, ?, 1 FROM pilot_users WHERE id = ? AND role = 'client' AND ${activeCoachSession}
        ON CONFLICT (user_id, key) DO NOTHING RETURNING version
      `).bind(key, serialized, clientId, coach.token_hash).first()
    : await db.prepare(`
        UPDATE pilot_state SET value = ?, version = version + 1
        WHERE user_id = ? AND key = ? AND version = ? AND ${activeCoachSession}
        RETURNING version
      `).bind(serialized, clientId, key, version, coach.token_hash).first();
  if (!saved) {
    await requireSession(request, db, url, 'coach');
    throw new ApiError(409, 'state_conflict', 'El plan cambió. Vuelve a intentarlo.');
  }
  return saved.version;
}

// Importa una semana de rutina (Día 1…5) en una o varias semanas seguidas.
// Nunca pisa un día con entrenamiento registrado: lo informa como omitido.
async function coachRoutineImport(request, env, url) {
  const db = env.DB;
  const tokenHash = await cookieHash(request, url);
  if (!tokenHash) throw sessionRequired();
  // Hasta 5 días × 12 semanas con su progresión.
  const input = await readJson(request, 1048576);
  const clientId = readClientId(input.clientId);
  const quarter = boundedInteger(input.quarter, 3);
  const month = boundedInteger(input.month, 3);
  const week = boundedInteger(input.week, 4);
  const weeks = boundedInteger(input.weeks, 12);
  if (!quarter || !month || !week || !weeks || !['gimnasio', 'casa'].includes(input.mode)) {
    throw invalid('invalid_routine_slot', 'Selecciona el modo, trimestre, mes, semana y cuántas semanas.');
  }
  const first = (month - 1) * 4 + week - 1;
  if (first + weeks > 12) {
    throw invalid('invalid_routine_slot', 'Las semanas elegidas pasan del final del trimestre.');
  }
  // Cada día puede traer su semana (1 = la primera importada): la progresión semana a semana.
  // Una semana sin su propia entrada usa la última anterior de ese día; sin `week`, es la 1.
  if (!Array.isArray(input.days) || !input.days.length || input.days.length > 60) {
    throw invalid('invalid_routine', 'La rutina debe traer entre 1 y 5 días.');
  }
  const days = new Map();
  for (const entry of input.days) {
    const day = boundedInteger(entry?.day, 5);
    const title = dayTitle(entry?.title);
    const entryWeek = entry?.week === undefined ? 1 : boundedInteger(entry.week, weeks);
    const byWeek = days.get(day) || new Map();
    if (!day || !entryWeek || byWeek.has(entryWeek) || !Array.isArray(entry.exercises) || !entry.exercises.length ||
        title === null) {
      throw invalid('invalid_routine', 'Revisa los días de la rutina.');
    }
    byWeek.set(entryWeek, { exercises: entry.exercises, title });
    days.set(day, byWeek);
  }
  for (const byWeek of days.values()) {
    if (!byWeek.has(1)) throw invalid('invalid_routine', 'Revisa los días de la rutina.');
  }
  const schedule = trainingSchedule(input.schedule);
  const key = 'slab-registro-plan' + (quarter > 1 ? '-t' + quarter : '') + (input.mode === 'casa' ? '-casa' : '');
  for (let attempt = 0; ; attempt++) {
    const { coach, stored } = await coachRoutineContext(request, db, tokenHash, clientId, key);
    try {
      return await importIntoPlan(request, db, url, coach, clientId, key, stored, { first, weeks, days, schedule });
    } catch (error) {
      if (error?.code !== 'state_conflict' || attempt >= 3) throw error;
    }
  }
}

async function importIntoPlan(request, db, url, coach, clientId, key, stored, { first, weeks, days, schedule }) {
  const { plan, version } = parseClientPlan(stored);
  const saved = [];
  const skipped = [];
  for (let index = first; index < first + weeks; index++) {
    const m = Math.floor(index / 4) + 1;
    const w = index % 4 + 1;
    const relative = index - first + 1;
    for (const [day, byWeek] of days) {
      let entryWeek = relative;
      while (!byWeek.has(entryWeek)) entryWeek--;
      const { exercises, title } = byWeek.get(entryWeek);
      const dayKey = `m${m}w${w}d${day}`;
      const slot = { month: m, week: w, day };
      if (!canEditRoutine(plan, dayKey)) { skipped.push(slot); continue; }
      // Cada día recibe su propia copia, para que registrar uno no cambie otro.
      plan[dayKey] = nativeRoutine(exercises);
      setDayTitle(plan, dayKey, title);
      saved.push(slot);
    }
  }
  let planVersion = version;
  if (saved.length) planVersion = await writeClientPlan(request, db, url, coach, clientId, key, plan, version);
  if (schedule) await writeSchedule(db, coach, clientId, schedule);
  return json({ saved, skipped, version: planVersion, schedule });
}

async function coachWeeklyPlan(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const writing = request.method === 'POST';
  const input = writing ? await readJson(request) : Object.fromEntries(url.searchParams);
  const clientId = readClientId(input.clientId);
  const period = input.period ?? 'next';
  if (!['current', 'next'].includes(period) || (writing && !['approve', 'prepare'].includes(input.action))) {
    throw invalid('invalid_weekly_plan', 'Elige la semana y la acción.');
  }
  const { today, week } = chileWeek(Date.now(), period);
  const snapshot = (await weeklySnapshots(db, week, clientId)).get(clientId);
  if (!snapshot) throw new ApiError(404, 'client_not_found', 'La cuenta no está activa.');
  const proposal = await weeklyPlan(snapshot, week, today);
  const result = proposal.result;
  if (!writing) return json(result);

  if (input.week !== week || input.signature !== result.signature) {
    throw new ApiError(409, 'weekly_conflict', 'La rutina cambió. Vuelve a revisarla antes de guardar.');
  }
  if (!result.days.some(day => day.exercises.length) || !['ready', 'preview'].includes(result.status)) {
    throw new ApiError(409, 'weekly_unavailable', 'Esta semana todavía requiere preparar la rutina en el editor.');
  }
  const approved = input.action === 'approve' || result.approved;
  const changes = input.action === 'approve' ? approveWeeklyPlan(week, proposal) : proposal.changes;
  if (!await writeWeeklyPlan(db, clientId, snapshot, week, changes, coach.token_hash)) {
    throw new ApiError(409, 'weekly_conflict', 'La rutina cambió. Vuelve a revisarla antes de guardar.');
  }
  return json({ ...result, approved, status: 'ready' });
}

// Guarda un ajuste del cliente que decide el entrenador. La escritura misma comprueba
// la sesión del entrenador y que el cliente exista: devuelve si guardó.
async function writeClientSetting(db, coach, clientId, key, value) {
  const result = await db.prepare(`
    INSERT INTO pilot_state (user_id, key, value, version)
    SELECT id, ?, ?, 1 FROM pilot_users WHERE id = ? AND role = 'client' AND ${activeCoachSession}
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, version = pilot_state.version + 1
  `).bind(key, value, clientId, coach.token_hash).run();
  return result.meta.changes > 0;
}

function writeSchedule(db, coach, clientId, schedule) {
  return writeClientSetting(db, coach, clientId, trainingDaysKey, JSON.stringify(schedule));
}

// El entrenador decide hasta qué mes ve el plan el cliente (1 a 9).
async function coachUnlock(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const input = await readJson(request);
  const clientId = readClientId(input.clientId);
  const months = input.months;
  if (!Number.isInteger(months) || months < 1 || months > maxUnlockMonths) {
    throw invalid('invalid_unlock', 'Elige un mes entre el 1 y el 9.');
  }
  if (!await writeClientSetting(db, coach, clientId, unlockKey, JSON.stringify(months))) {
    await getClient(db, coach, clientId);
    throw sessionRequired();
  }
  return json({ months });
}

// La videollamada del cliente: si el servicio la incluye, cuándo es la próxima y cada cuánto se repite.
// Con `date` vacío queda «falta la fecha».
function readCall(input) {
  const { included, date, tz, every } = input;
  if (typeof included !== 'boolean' || (date !== '' && SLABCall.wallTime(date) === null) ||
      !SLABCall.validZone(tz) || !SLABCall.repeats.includes(every)) {
    throw invalid('invalid_call', 'Revisa la fecha, la hora y cada cuánto se repite la videollamada.');
  }
  return { incluye: included, fecha: date, tz, repite: every };
}

async function coachCall(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const input = await readJson(request);
  const clientId = readClientId(input.clientId);
  const call = readCall(input);
  if (!await writeClientSetting(db, coach, clientId, callKey, JSON.stringify(call))) {
    await getClient(db, coach, clientId);
    throw sessionRequired();
  }
  return json({ client: await getClient(db, coach, clientId) });
}

// Alias del cliente para el entrenador. Vacío vuelve a mostrar el nombre que eligió el cliente.
async function coachClientAlias(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const input = await readJson(request);
  const clientId = readClientId(input.clientId);
  const alias = typeof input.alias === 'string' ? input.alias.trim().replace(/\s+/g, ' ').normalize('NFC') : null;
  if (alias === null || (alias && !aliasPattern.test(alias))) {
    throw invalid('invalid_alias', 'Usa de 2 a 40 caracteres: letras, números, espacios y signos simples como ( ) / , . -');
  }
  const result = await db.prepare(`
    UPDATE pilot_users SET coach_alias = ? WHERE id = ? AND role = 'client' AND ${activeCoachSession}
  `).bind(alias || null, clientId, coach.token_hash).run();
  if (result.meta.changes !== 1) {
    await getClient(db, coach, clientId);
    throw sessionRequired();
  }
  return json({ client: await getClient(db, coach, clientId) });
}

// «Vista registro»: los datos del cliente tal como los ve en su app, para mostrarlos en solo lectura.
async function coachClientState(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const client = await getClient(db, coach, readClientId(url.searchParams.get('clientId')));
  const { results } = await db.prepare(`
    SELECT key, value, version FROM pilot_state WHERE user_id = ? AND ${activeCoachSession}
  `).bind(client.id, coach.token_hash).all();
  const state = clientVisibleState(Object.fromEntries(results.map(({ key, value, version }) => [key, { value, version }])));
  return json({
    client: { ...publicUser({ email: client.email, username: client.username, role: 'client' }), id: client.id, alias: client.alias },
    state,
  });
}

// El entrenador elige los días de la semana que entrena el cliente (de 1 a 5).
async function coachSchedule(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const input = await readJson(request);
  const clientId = readClientId(input.clientId);
  const schedule = trainingSchedule(input.schedule);
  if (!schedule) throw invalid('invalid_schedule', 'Elige al menos un día de entrenamiento.');
  // La escritura ya comprueba la sesión y el cliente; solo si no guardó nada se averigua por qué.
  if (!await writeSchedule(db, coach, clientId, schedule)) {
    await getClient(db, coach, clientId);
    throw sessionRequired();
  }
  return json({ schedule });
}

// La base de datos está lejos del usuario (cada consulta suma ~120 ms), así que una
// sola consulta trae la sesión del entrenador, el cliente y el plan que se edita.
// La semana completa de un cliente para la vista «Ver rutina»: cada día con su rutina,
// si ya lo registró (y entonces no se edita) y la firma para cambiar un ejercicio sin el editor.
async function coachRoutineWeek(request, env, url) {
  const db = env.DB;
  const tokenHash = await cookieHash(request, url);
  if (!tokenHash) throw sessionRequired();
  const { clientId, key, slot } = routineSlot({ ...Object.fromEntries(url.searchParams), day: '1' });
  const { stored } = await coachRoutineContext(request, db, tokenHash, clientId, key);
  const { plan, version } = parseClientPlan(stored);
  const days = [];
  for (let day = 1; day <= 5; day++) {
    const dayKey = `m${slot.month}w${slot.week}d${day}`;
    days.push({
      day,
      title: typeof plan[dayKey + '_title'] === 'string' ? plan[dayKey + '_title'] : '',
      editable: canEditRoutine(plan, dayKey),
      status: planDay(plan, dayKey).status,
      exercises: namedExercises(plan[dayKey]).map(routineExercise),
      daySign: await daySignature(plan, dayKey),
    });
  }
  return json({ version, days });
}

async function coachRoutineContext(request, db, tokenHash, clientId, key) {
  const row = await db.prepare(`
    SELECT account.id, account.email, account.username, account.role, auth.token_hash,
      client.id AS client_id, state.value AS plan_value, state.version AS plan_version
    FROM pilot_sessions auth JOIN pilot_users account ON account.id = auth.user_id
    LEFT JOIN pilot_users client ON client.id = ? AND client.role = 'client'
    LEFT JOIN pilot_state state ON state.user_id = client.id AND state.key = ?
    WHERE auth.token_hash = ? AND auth.expires_at > unixepoch() AND account.status = 'active'
  `).bind(clientId, key, tokenHash).first();
  if (!row) throw sessionRequired();
  const coach = { id: row.id, email: row.email, username: row.username, role: row.role, token_hash: row.token_hash };
  if (request.method !== 'GET') enforceExpectedAccount(request, coach);
  if (coach.role !== 'coach') throw new ApiError(403, 'role_forbidden', 'Tu cuenta no tiene acceso a esta acción.');
  if (!row.client_id) throw new ApiError(404, 'client_not_found', 'No encontramos esa cuenta.');
  const stored = row.plan_version === null || row.plan_version === undefined
    ? null : { value: row.plan_value, version: row.plan_version };
  return { coach, stored };
}

async function coachRoutine(request, env, url) {
  const db = env.DB;
  const tokenHash = await cookieHash(request, url);
  if (!tokenHash) throw sessionRequired();
  const reading = request.method === 'GET';
  const input = reading ? Object.fromEntries(url.searchParams) : await readJson(request, 65536);
  const { clientId, key, dayKey, slot } = routineSlot(input);
  // Al abrir un día llega también lo que registró el cliente, para sugerir los pesos.
  const [{ coach, stored }, logState] = await Promise.all([
    coachRoutineContext(request, db, tokenHash, clientId, key),
    reading ? clientLogState(db, tokenHash, clientId) : null,
  ]);
  if (!reading) return saveCoachRoutine(request, db, url, tokenHash, input, { clientId, key, dayKey }, coach, stored);
  const { plan, version } = parseClientPlan(stored);
  const view = { ...routineView(plan, dayKey, version), daySign: await daySignature(plan, dayKey) };
  if (!view.editable) return json(view);
  const today = url.searchParams.get('today');
  return json({
    ...view,
    previous: previousRoutine(plan, slot),
    history: exerciseHistory(logState ?? {}, slot, dayNumber(today) === null ? undefined : today),
  });
}

// Lo que el entrenador tiene abierto de un día: si sigue igual, su guardado vale aunque
// el cliente haya registrado otros días del plan mientras tanto.
function daySignature(plan, dayKey) {
  return sha256(JSON.stringify([plan[dayKey] ?? null, plan[dayKey + '_title'] ?? null, plan[dayKey + '_session'] ?? null]));
}

async function saveCoachRoutine(request, db, url, tokenHash, input, { clientId, key, dayKey }, coach, stored) {
  const conflict = new ApiError(409, 'state_conflict', 'El plan cambió. Vuelve a cargar el día.');
  const assigned = nativeRoutine(input.exercises);
  const title = dayTitle(input.title);
  if (title === null) throw invalid('invalid_routine', 'El nombre del día admite hasta 40 caracteres.');
  const knownDay = typeof input.daySign === 'string' ? input.daySign : null;
  for (let attempt = 0; ; attempt++) {
    const { plan, version } = parseClientPlan(stored);
    if (!canEditRoutine(plan, dayKey)) {
      throw new ApiError(409, 'routine_logged', 'Este día ya tiene un entrenamiento registrado.');
    }
    if (input.version !== version && (!knownDay || knownDay !== await daySignature(plan, dayKey))) throw conflict;
    const saved = await writeRoutineDay(db, coach, clientId, key, plan, version, dayKey, assigned, title);
    if (saved) return json({ ...routineView(plan, dayKey, saved.version), daySign: await daySignature(plan, dayKey) });
    // El cliente guardó justo ahora: se vuelve a leer el plan y se intenta otra vez.
    if (!knownDay || attempt >= 3) {
      await requireSession(request, db, url, 'coach');
      throw conflict;
    }
    ({ stored } = await coachRoutineContext(request, db, tokenHash, clientId, key));
  }
}

async function writeRoutineDay(db, coach, clientId, key, plan, version, dayKey, assigned, title) {
  if (assigned.length) plan[dayKey] = assigned;
  else delete plan[dayKey];
  setDayTitle(plan, dayKey, title);
  const serialized = JSON.stringify(plan);
  if (encoder.encode(serialized).byteLength > maxValueBytes) {
    throw new ApiError(413, 'state_too_large', 'El plan es demasiado grande para guardar.');
  }
  const saved = version === 0
    ? await db.prepare(`
        INSERT INTO pilot_state (user_id, key, value, version)
        SELECT id, ?, ?, 1 FROM pilot_users WHERE id = ? AND role = 'client' AND ${activeCoachSession}
        ON CONFLICT (user_id, key) DO NOTHING RETURNING version
      `).bind(key, serialized, clientId, coach.token_hash).first()
    : await db.prepare(`
        UPDATE pilot_state SET value = ?, version = version + 1
        WHERE user_id = ? AND key = ? AND version = ? AND ${activeCoachSession}
        RETURNING version
      `).bind(serialized, clientId, key, version, coach.token_hash).first();
  return saved || null;
}

// Ficha del cliente: lo que registró en cada entrenamiento frente a lo pautado.
// `today` es la fecha local del entrenador, para contar la semana y los días sin entrenar.
// Lo que necesita la ficha del cliente: planes, fechas de inicio, días y meses visibles.
// null si el cliente no existe o la sesión no es del entrenador.
async function clientLogState(db, tokenHash, clientId) {
  const { results } = await db.prepare(`
    SELECT client.id, state.key, state.value FROM pilot_users client
    LEFT JOIN pilot_state state ON state.user_id = client.id AND (
      state.key LIKE 'slab-registro-plan%' OR state.key LIKE 'slab-start-date%' OR
      state.key IN ('${trainingDaysKey}', '${unlockKey}', '${checkinKey}'))
    WHERE client.id = ? AND client.role = 'client' AND ${activeCoachSession}
  `).bind(clientId, tokenHash).all();
  if (!results.length) return null;
  return Object.fromEntries(results.filter(row => row.key !== null).map(row => [row.key, row.value]));
}

async function coachClientLog(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const clientId = readClientId(url.searchParams.get('clientId'));
  const today = url.searchParams.get('today');
  const state = await clientLogState(db, coach.token_hash, clientId);
  if (!state) throw new ApiError(404, 'client_not_found', 'No encontramos esa cuenta.');
  const log = clientLogView(state, dayNumber(today) === null ? undefined : today);
  // La lista de clientes solo necesita el resumen (último entrenamiento y semana).
  return json(url.searchParams.get('summary') === '1' ? { today: log.today, summary: log.summary } : log);
}

// La lista del entrenador: el resumen de todos los clientes activos en una sola consulta,
// en vez de pedir la ficha de cada uno.
async function coachActivity(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const requested = url.searchParams.get('today');
  const today = dayNumber(requested) === null ? undefined : requested;
  const { results } = await db.prepare(`
    SELECT client.id, state.key, state.value FROM pilot_users client
    LEFT JOIN pilot_state state ON state.user_id = client.id AND (
      state.key LIKE 'slab-registro-plan%' OR state.key LIKE 'slab-start-date%' OR
      state.key IN ('${trainingDaysKey}', '${unlockKey}', '${checkinKey}'))
    WHERE client.role = 'client' AND client.status = 'active' AND ${activeCoachSession}
  `).bind(coach.token_hash).all();
  const states = new Map();
  for (const row of results) {
    if (!states.has(row.id)) states.set(row.id, {});
    if (row.key !== null) states.get(row.id)[row.key] = row.value;
  }
  const activity = {};
  for (const [id, state] of states) activity[id] = clientLogView(state, today).summary;
  return json({ today: clientLogView({}, today).today, activity });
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
  // Con el nombre que escribe el entrenador, el cliente ya no tiene que elegirlo al activar su cuenta.
  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : '';
  if (name && !usernamePattern.test(name)) {
    throw invalid('invalid_username', 'Usa de 2 a 40 caracteres con letras, números o separadores de nombre.');
  }
  const initialState = { ...(template?.initialState ?? {}), ...(name ? { 'slab-client-name': name } : {}),
    // Todos los servicios incluyen videollamada salvo que el entrenador lo quite al invitar.
    ...(body.call === false ? { [callKey]: JSON.stringify({ incluye: false }) } : {}) };
  const duplicate = new ApiError(409, 'email_exists', 'Ya existe una cuenta con ese correo.');
  if (bootstrapAccount(env, email)) throw duplicate;

  const id = crypto.randomUUID();
  const salt = randomHex(16);
  const token = randomHex(32);
  const tokenHash = await sha256(token);
  const results = await db.batch([
    db.prepare(`
      INSERT INTO pilot_users (
        id, email, username, password_salt, password_hash, created_at, status, credentials_ready
      )
      SELECT ?, ?, ?, ?, ?, unixepoch(), 'invited', 0 WHERE ${activeCoachSession}
      ON CONFLICT DO NOTHING
    `).bind(id, email, name || null, salt, randomHex(32), coach.token_hash),
    seedState(db, id, initialState, salt),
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

async function coachPasswordLink(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const id = readClientId((await readJson(request)).clientId);
  const token = randomHex(32);
  const tokenHash = await sha256(token);
  const result = await db.prepare(`
    INSERT INTO pilot_password_resets (user_id, auth_epoch, token_hash, expires_at)
    SELECT id, auth_epoch, ?, unixepoch() + ? FROM pilot_users
    WHERE id = ? AND role = 'client' AND status = 'active' AND credentials_ready = 1 AND ${activeCoachSession}
    ON CONFLICT (user_id) DO UPDATE SET auth_epoch = excluded.auth_epoch, requested_at = NULL,
      token_hash = excluded.token_hash, expires_at = excluded.expires_at
    RETURNING user_id
  `).bind(tokenHash, passwordLinkSeconds, id, coach.token_hash).first();
  if (!result) {
    await requireSession(request, db, url, 'coach');
    await getClient(db, coach, id);
    throw new ApiError(409, 'client_not_active', 'La cuenta del cliente debe estar activa.');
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
      db.prepare(`DELETE FROM pilot_password_resets WHERE ${target}`).bind(id, coach.token_hash),
    ]);
  }
  await requireSession(request, db, url, 'coach');
  return json({ client: await getClient(db, coach, id) });
}

async function acceptInvite(request, env, url, ctx) {
  const db = env.DB;
  const { token, password } = await readJson(request);
  const rejected = new ApiError(410, 'invalid_invite', 'El enlace venció o ya no está disponible. Solicita un nuevo enlace.');
  if (typeof token !== 'string' || !tokenPattern.test(token)) throw rejected;
  validateNewPassword(password);
  const inviteHash = await sha256(token);
  const user = await db.prepare(`
    SELECT u.id, u.auth_epoch FROM pilot_invites i JOIN pilot_users u ON u.id = i.user_id
    WHERE i.token_hash = ? AND i.expires_at > unixepoch()
      AND u.status = 'invited' AND u.role = 'client' AND u.credentials_ready = 0
  `).bind(inviteHash).first();
  if (!user) throw rejected;
  const salt = randomHex(16);
  const passwordHash = await hashPassword(password, salt);
  const keep = await otherAccountSession(request, db, url, user.id);
  const response = await issueSession(request, db, url, {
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
    // Aviso para el entrenador: solo si la cuenta quedó activa con esta contraseña.
    db.prepare(`
      INSERT OR IGNORE INTO pilot_events (client_id, kind, detail, dedupe, created_at)
      SELECT id, 'joined', '{}', 'joined', unixepoch() FROM pilot_users
      WHERE id = ? AND password_salt = ? AND status = 'active'
    `).bind(user.id, salt),
  ], keep);
  later(ctx, deliverNotices(db, url));
  return response;
}

/* ── Avisos para el entrenador: altas y entrenamientos, en el panel y en su teléfono ── */
const maxNotices = 30;
const noticeDays = 90;
const dayKeyPattern = /^m([1-3])w([1-4])d([1-5])$/;

// Tareas que siguen después de responder (enviar avisos). En el servidor local corren solas.
function later(ctx, task) {
  const guarded = task.catch(error => console.error('StrengthLab coach notice failed', error?.name));
  ctx?.waitUntil?.(guarded);
}

// Días que el cliente empezó o terminó con este cambio del plan.
function sessionNotices(key, before, after) {
  const quarter = planQuarter(key);
  const mode = key.endsWith('-casa') ? 'casa' : 'gimnasio';
  const previous = planObject(before) || {};
  const plan = planObject(after) || {};
  const notices = [];
  let days = 0;
  for (const dayKey of Object.keys(plan)) {
    const match = dayKeyPattern.exec(dayKey);
    if (!match) continue;
    const now = planDay(plan, dayKey);
    if (now.status === 'none') continue;
    const was = planDay(previous, dayKey).status;
    const finished = now.status === 'complete' && was !== 'complete';
    const id = quarter + '-' + dayKey + '-' + mode;
    const place = { month: (quarter - 1) * 3 + Number(match[1]), week: Number(match[2]), day: Number(match[3]), mode, title: now.title };
    const found = [];
    if (was === 'none' || finished) {
      found.push({
        kind: finished ? 'session_finished' : 'session_started',
        dedupe: (finished ? 'finish:' : 'start:') + id,
        detail: { ...place, exercises: now.exercises.length, done: now.exercises.filter(exercise => exercise.hecho).length },
      });
    }
    // Un comentario nuevo para el entrenador avisa una vez por día.
    if (now.comment && !planDay(previous, dayKey).comment) {
      found.push({ kind: 'session_comment', dedupe: 'comment:' + id, detail: { ...place, text: now.comment.slice(0, 200) } });
    }
    // Un cambio de ejercicio avisa una vez por día y por par original→variante.
    const earlier = daySwaps(previous[dayKey]);
    for (const [pair, swap] of daySwaps(plan[dayKey])) {
      if (!earlier.has(pair)) found.push({ kind: 'exercise_swapped', dedupe: 'swap:' + id + ':' + pair, detail: { ...place, ...swap } });
    }
    if (found.length) days += 1;
    notices.push(...found);
  }
  // Un respaldo o una migración traen muchos días de golpe: no son entrenamientos de ahora.
  return days > 2 ? [] : notices;
}

// Una encuesta semanal nueva (o con comentario nuevo) avisa una vez por semana.
function checkinNotices(before, after) {
  const previous = new Map(weeklyCheckins(before).map(entry => [entry.week, entry]));
  return weeklyCheckins(after).slice(0, 2).filter(entry => !previous.has(entry.week) ||
    (entry.comment && entry.comment !== previous.get(entry.week).comment)).map(entry => ({
    kind: 'weekly_checkin',
    dedupe: 'checkin:' + entry.week + (previous.has(entry.week) ? ':' + entry.comment.slice(0, 40) : ''),
    detail: { week: entry.week, score: entry.score, low: entry.low.slice(0, 5), text: entry.comment.slice(0, 200) },
  }));
}

async function recordNotices(env, url, ctx, clientId, notices) {
  if (!notices.length) return;
  const db = env.DB;
  try {
    await db.batch([
      ...notices.map(notice => db.prepare(`
        INSERT OR IGNORE INTO pilot_events (client_id, kind, detail, dedupe, created_at) VALUES (?, ?, ?, ?, unixepoch())
      `).bind(clientId, notice.kind, JSON.stringify(notice.detail), notice.dedupe)),
      db.prepare(`DELETE FROM pilot_events WHERE created_at < unixepoch() - ${noticeDays * 86400}`),
    ]);
  } catch (error) {
    // El registro del cliente ya quedó guardado: un aviso que falla no lo deshace.
    console.error('StrengthLab coach notice not recorded', error?.name);
    return;
  }
  later(ctx, deliverNotices(db, url));
}

// «Prensa de piernas → Sentadilla hack · La máquina estaba ocupada: detalle»
function swapText(detail) {
  return detail.from + ' → ' + detail.to + (detail.reason ? ' · ' + detail.reason : '') + (detail.detail ? ': ' + detail.detail : '');
}

function noticeText(kind, name, detail) {
  if (kind === 'joined') return { title: name + ' activó su cuenta', body: 'Ya puede entrar a su plan de entrenamiento.' };
  if (kind === 'app_opened') return { title: name + ' entró a la app', body: 'Primera vez hoy.' };
  if (kind === 'missed_streak') {
    const since = typeof detail.since === 'string' ? detail.since.slice(8, 10) + '/' + detail.since.slice(5, 7) : '';
    return {
      title: name + ' lleva ' + (detail.missed || 2) + ' sesiones sin registrar',
      body: (since ? 'Desde el ' + since + '. ' : '') + 'Un mensaje tuyo puede ayudar a que retome.',
    };
  }
  if (kind === 'weekly_checkin') return { title: name + ' respondió la encuesta semanal', body: checkinText(detail) };
  const place = ['Mes ' + detail.month, 'Semana ' + detail.week, 'Día ' + detail.day];
  if (detail.title) place.push(detail.title);
  if (detail.mode === 'casa') place.push('Casa');
  if (kind === 'session_started') return { title: name + ' empezó a entrenar', body: place.join(' · ') };
  if (kind === 'exercise_swapped') return { title: name + ' cambió un ejercicio', body: swapText(detail) + ' · ' + place.join(' · ') };
  if (kind === 'session_comment') return { title: name + ' te dejó un comentario', body: '«' + (detail.text || '') + '» · ' + place.join(' · ') };
  return {
    title: name + ' terminó su entrenamiento',
    body: place.join(' · ') + (detail.exercises ? ' · ' + detail.done + ' de ' + detail.exercises + ' ejercicios' : ''),
  };
}

// «Se siente bien (4,2 de 5) · Sueño: mal · «Me duele la rodilla»»
function checkinText(detail) {
  const score = typeof detail.score === 'number' ? detail.score : null;
  const feeling = score === null ? '' : (score >= 4 ? 'Se siente bien' : score >= 3 ? 'Se siente normal' : 'No se siente bien') +
    ' (' + String(score).replace('.', ',') + ' de 5)';
  return [feeling, ...(Array.isArray(detail.low) ? detail.low : []), detail.text ? '«' + detail.text + '»' : '']
    .filter(Boolean).join(' · ');
}

function parseDetail(value) {
  const detail = planObject(value);
  return detail || {};
}

// Novedades del panel (las últimas 30) y hasta dónde las vio el entrenador.
async function coachEvents(request, env, url) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  if (request.method === 'PUT') {
    const { seen } = await readJson(request);
    if (!Number.isSafeInteger(seen) || seen < 0) throw invalid('invalid_seen', 'Indica el último aviso visto.');
    await db.prepare(`
      INSERT INTO pilot_state (user_id, key, value, version) VALUES (?, 'coach-events-seen', ?, 1)
      ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, version = pilot_state.version + 1
      WHERE CAST(pilot_state.value AS INTEGER) < CAST(excluded.value AS INTEGER)
    `).bind(coach.id, String(seen)).run();
    return json({ seen });
  }
  const [{ results }, seenRow] = await Promise.all([
    db.prepare(`
      SELECT event.id, event.client_id, event.kind, event.detail, event.created_at, client.coach_alias, client.username, client.email
      FROM pilot_events event JOIN pilot_users client ON client.id = event.client_id
      WHERE ${activeCoachSession} ORDER BY event.id DESC LIMIT ${maxNotices}
    `).bind(coach.token_hash).all(),
    db.prepare(`SELECT value FROM pilot_state WHERE user_id = ? AND key = 'coach-events-seen'`).bind(coach.id).first(),
  ]);
  return json({
    events: results.map(row => ({
      id: row.id, clientId: row.client_id, kind: row.kind, at: row.created_at,
      name: row.coach_alias || row.username || row.email, detail: parseDetail(row.detail),
    })),
    seen: Number(seenRow?.value) || 0,
  });
}

/* ── Notificaciones push (Web Push con VAPID, RFC 8291/8292) ── */
// Solo servicios de avisos conocidos: el servidor nunca envía a otras direcciones.
const pushHosts = /^(?:fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)*push\.apple\.com|(?:[a-z0-9-]+\.)*notify\.windows\.com)$/;
const maxPushDevices = 10;

function base64url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64urlBytes(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]{1,256}={0,2}$/.test(text)) return null;
  const clean = text.replace(/=+$/, '');
  try {
    const binary = atob(clean.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((clean.length + 3) % 4));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function concatBytes(...parts) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

// Par de claves del servidor para firmar los avisos: se crea la primera vez y se guarda.
async function vapidKeys(db) {
  const read = async () => {
    const row = await db.prepare(`SELECT value FROM pilot_settings WHERE key = 'vapid'`).first();
    return row ? JSON.parse(row.value) : null;
  };
  const saved = await read();
  if (saved) return saved;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const keys = {
    publicKey: base64url(await crypto.subtle.exportKey('raw', pair.publicKey)),
    privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
  await db.prepare(`INSERT OR IGNORE INTO pilot_settings (key, value) VALUES ('vapid', ?)`).bind(JSON.stringify(keys)).run();
  return read();
}

async function vapidAuthorization(keys, endpoint, subject) {
  const part = value => base64url(encoder.encode(JSON.stringify(value)));
  const unsigned = part({ typ: 'JWT', alg: 'ES256' }) + '.' +
    part({ aud: new URL(endpoint).origin, exp: nowSeconds() + 12 * 60 * 60, sub: subject });
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned));
  return `vapid t=${unsigned}.${base64url(signature)}, k=${keys.publicKey}`;
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

// Cifra el aviso (aes128gcm) para que solo lo lea el teléfono suscrito.
export async function encryptPush(subscription, plaintext) {
  const clientKey = base64urlBytes(subscription.p256dh);
  const authSecret = base64urlBytes(subscription.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const localKey = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const remote = await crypto.subtle.importKey('raw', clientKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: remote }, local.privateKey, 256));
  const secret = await hkdf(authSecret, shared, concatBytes(encoder.encode('WebPush: info\0'), clientKey, localKey), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const contentKey = await hkdf(salt, secret, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, secret, encoder.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key,
    concatBytes(plaintext, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = localKey.length;
  return concatBytes(header, localKey, sealed);
}

// Envía cada aviso (ya cifrado por teléfono) y olvida los teléfonos que lo rechazan.
async function sendPushes(db, devices, payloads, host) {
  if (!devices.length || !payloads.length) return;
  const keys = await vapidKeys(db);
  const subject = 'https://' + host;
  const gone = new Set();
  for (const payload of payloads) {
    const body = encoder.encode(JSON.stringify(payload));
    await Promise.all(devices.filter(device => !gone.has(device.endpoint)).map(async device => {
      const response = await fetch(device.endpoint, {
        method: 'POST',
        headers: {
          Authorization: await vapidAuthorization(keys, device.endpoint, subject),
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
          TTL: payload.ttl ? String(payload.ttl) : '86400',
          Urgency: payload.urgency || 'high',
        },
        body: await encryptPush(device, body),
      });
      // 404 o 410: el teléfono quitó el permiso o la suscripción venció.
      if (response.status === 404 || response.status === 410) gone.add(device.endpoint);
    }).map(task => task.catch(error => console.error('StrengthLab push not delivered', error?.name))));
  }
  if (gone.size) {
    await db.batch([...gone].map(endpoint => db.prepare(`DELETE FROM pilot_push_subscriptions WHERE endpoint = ?`).bind(endpoint)));
  }
}

// Envía los avisos pendientes de la última hora a los teléfonos del entrenador.
async function deliverNotices(db, url) {
  const { results: notices } = await db.prepare(`
    UPDATE pilot_events SET pushed_at = unixepoch()
    WHERE pushed_at IS NULL AND created_at > unixepoch() - 3600
    RETURNING id, client_id, kind, detail
  `).all();
  if (!notices.length) return;
  const { results: devices } = await db.prepare(`
    SELECT device.endpoint, device.p256dh, device.auth FROM pilot_push_subscriptions device
    JOIN pilot_users account ON account.id = device.user_id
    WHERE account.role = 'coach' AND account.status = 'active'
  `).all();
  if (!devices.length) return;
  const ids = [...new Set(notices.map(notice => notice.client_id))];
  const { results: clients } = await db.prepare(`
    SELECT id, coach_alias, username, email FROM pilot_users WHERE id IN (${ids.map(() => '?').join(', ')})
  `).bind(...ids).all();
  const names = new Map(clients.map(client => [client.id, client.coach_alias || client.username || client.email]));
  await sendPushes(db, devices, notices.sort((a, b) => a.id - b.id).map(notice => ({
    ...noticeText(notice.kind, names.get(notice.client_id) || 'Un cliente', parseDetail(notice.detail)),
    tag: 'aviso-' + notice.id, client: notice.client_id,
  })), url.host);
}

function pushEndpoint(value) {
  let endpoint;
  try {
    endpoint = typeof value === 'string' && value.length <= 1024 ? new URL(value) : null;
  } catch {
    endpoint = null;
  }
  if (!endpoint || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port ||
      !pushHosts.test(endpoint.hostname)) {
    throw invalid('invalid_subscription', 'Este navegador no ofrece avisos compatibles.');
  }
  return endpoint.href;
}

// Un teléfono se suscribe (PUT) o se da de baja (DELETE) de los avisos: el del entrenador
// recibe las novedades de sus clientes; el del cliente, sus recordatorios.
async function pushDevice(request, env, url, role) {
  const db = env.DB;
  const account = await requireSession(request, db, url, role);
  if (request.method === 'GET') return json({ publicKey: (await vapidKeys(db)).publicKey });
  const body = await readJson(request);
  const endpoint = pushEndpoint(body.endpoint ?? body.subscription?.endpoint);
  if (request.method === 'DELETE') {
    await db.prepare(`DELETE FROM pilot_push_subscriptions WHERE endpoint = ? AND user_id = ?`).bind(endpoint, account.id).run();
    return json({ subscribed: false });
  }
  const { p256dh, auth } = body.subscription?.keys ?? {};
  const publicKey = base64urlBytes(p256dh);
  const secret = base64urlBytes(auth);
  if (!publicKey || publicKey.length !== 65 || publicKey[0] !== 4 || !secret || secret.length !== 16) {
    throw invalid('invalid_subscription', 'Este navegador no ofrece avisos compatibles.');
  }
  // Un teléfono que ya recibe los avisos del entrenador sigue siendo suyo: la cuenta de un
  // cliente abierta en el mismo navegador (por ejemplo, para probar) no se lo quita.
  const keepCoach = role === 'client'
    ? `WHERE (SELECT role FROM pilot_users WHERE id = pilot_push_subscriptions.user_id) IS NOT 'coach'` : '';
  await db.batch([
    db.prepare(`
      INSERT INTO pilot_push_subscriptions (endpoint, user_id, p256dh, auth, created_at) VALUES (?, ?, ?, ?, unixepoch())
      ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth ${keepCoach}
    `).bind(endpoint, account.id, p256dh, auth),
    db.prepare(`
      DELETE FROM pilot_push_subscriptions WHERE user_id = ? AND endpoint NOT IN (
        SELECT endpoint FROM pilot_push_subscriptions WHERE user_id = ? ORDER BY created_at DESC LIMIT ${maxPushDevices})
    `).bind(account.id, account.id),
    // Los recordatorios salen sin una visita de por medio: se guarda la dirección de la app para firmarlos.
    db.prepare(`
      INSERT INTO pilot_settings (key, value) VALUES ('origin', ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE pilot_settings.value <> excluded.value
    `).bind(url.host),
  ]);
  return json({ subscribed: true });
}

const coachPush = (request, env, url) => pushDevice(request, env, url, 'coach');
const clientPush = (request, env, url) => pushDevice(request, env, url, 'client');

/* ── Recordatorios diarios del cliente (cron cada hora) ── */
const reminderWindow = 3;

// Una vez por hora: a cada cliente con recordatorios, su mensaje del día a la hora que eligió,
// los 10.000 pasos si aún no los marcó y su videollamada (el día antes y poco antes de empezar);
// y al entrenador, quién lleva dos o más sesiones sin registrar.
export async function sendReminders(env, now = new Date()) {
  const db = env.DB;
  const host = (await db.prepare(`SELECT value FROM pilot_settings WHERE key = 'origin'`).first('value')) || env.PILOT_PUBLIC_HOST;
  const { results } = await db.prepare(`
    SELECT client.id, client.username, state.key, state.value FROM pilot_users client
    LEFT JOIN pilot_state state ON state.user_id = client.id AND (
      state.key LIKE 'slab-registro-plan%' OR state.key LIKE 'slab-start-date%' OR
      state.key IN ('${trainingDaysKey}', '${unlockKey}', '${reminderKey}', '${callKey}', '${stepsKey}'))
    WHERE client.role = 'client' AND client.status = 'active'
  `).all();
  const clients = new Map();
  for (const row of results) {
    if (!clients.has(row.id)) clients.set(row.id, { name: row.username, state: {} });
    if (row.key !== null) clients.get(row.id).state[row.key] = row.value;
  }
  const { results: deviceRows } = await db.prepare(`
    SELECT device.user_id, device.endpoint, device.p256dh, device.auth FROM pilot_push_subscriptions device
    JOIN pilot_users account ON account.id = device.user_id
    WHERE account.role = 'client' AND account.status = 'active'
  `).all();
  const devices = new Map();
  for (const device of deviceRows) {
    if (!devices.has(device.user_id)) devices.set(device.user_id, []);
    devices.get(device.user_id).push(device);
  }
  const alerts = [];
  let sent = 0;
  for (const [id, client] of clients) {
    try {
      const prefs = reminderPrefs(client.state[reminderKey]);
      const clock = localClock(now, prefs.tz);
      // Al entrenador no se le avisa de noche.
      if (clock.hour >= 8 && clock.hour < 22) {
        const alert = missedNotice(client.state, clock.date);
        if (alert) alerts.push({ id, ...alert });
      }
      const phones = devices.get(id) || [];
      if (!host || !prefs.on || !phones.length) continue;
      const inWindow = hour => clock.hour >= hour && clock.hour < hour + reminderWindow;
      // Cada aviso sale una sola vez: su fila se reclama antes de enviar, así dos ejecuciones no repiten.
      const send = async (name, value, payload) => {
        const claimed = await db.prepare(`
          INSERT INTO pilot_settings (key, value) VALUES (?, ?)
          ON CONFLICT (key) DO UPDATE SET value = excluded.value WHERE pilot_settings.value <> excluded.value
          RETURNING key
        `).bind(name + ':' + id, value).first('key');
        if (!claimed) return;
        await sendPushes(db, phones, [{ kind: 'reminder', open: 'inicio', ttl: 6 * 3600, urgency: 'normal', ...payload }], host);
        sent += 1;
      };
      const call = callMessage({ state: client.state, now, prefs, window: reminderWindow });
      if (call) {
        await send('videollamada', call.claim, { title: call.title, body: call.body, tag: 'videollamada', ttl: call.ttl, urgency: 'high' });
      }
      if (inWindow(prefs.hour)) {
        // Ya registró algo hoy (de cualquier día del plan): no hace falta recordarle.
        const trainedToday = await trainedOn(db, id, now, clock);
        const message = dailyMessage({ state: client.state, today: clock.date, name: client.name, trainedToday });
        if (message && message.kind !== 'done' && message.kind !== 'doing') {
          await send('reminder', clock.date, { title: message.title, body: message.body, tag: 'recordatorio',
            open: message.kind === 'training' || message.kind === 'comeback' ? 'registro' : 'inicio' });
        }
      }
      const steps = inWindow(stepsHour(prefs)) ? stepsMessage({ state: client.state, today: clock.date }) : null;
      if (steps) await send('pasos', clock.date, { ...steps, tag: 'pasos' });
    } catch (error) {
      console.error('StrengthLab reminder failed', error?.name);
    }
  }
  if (alerts.length) {
    await db.batch(alerts.map(alert => db.prepare(`
      INSERT OR IGNORE INTO pilot_events (client_id, kind, detail, dedupe, created_at) VALUES (?, ?, ?, ?, unixepoch())
    `).bind(alert.id, alert.kind, JSON.stringify(alert.detail), alert.dedupe)));
    if (host) await deliverNotices(db, { host });
  }
  return { sent, alerts: alerts.length };
}

/* ── Ejercicios propios del entrenador: se suman a la biblioteca de todos ── */
const customExercisesKey = 'slab-custom-exercises';
const maxCustomExercises = 150;
const exerciseGroups = ['Pierna', 'Glúteos', 'Espalda', 'Pecho', 'Hombros', 'Bíceps', 'Tríceps', 'Core', 'Cuerpo completo', 'Cardio'];
const exercisePlaces = ['gimnasio', 'casa', 'ambos'];

function exerciseVideo(value) {
  const text = optionalText(value, 300);
  if (!text) return text;
  try {
    const link = new URL(text);
    return link.protocol === 'https:' && !link.username && !link.password ? link.href : null;
  } catch {
    return null;
  }
}

// Valida la lista que guarda el entrenador; lanza un error que dice qué ejercicio revisar.
function customExerciseList(input) {
  if (!Array.isArray(input) || input.length > maxCustomExercises) {
    throw invalid('invalid_exercises', 'La biblioteca admite hasta ' + maxCustomExercises + ' ejercicios propios.');
  }
  const seen = new Set();
  return input.map(item => {
    const name = optionalText(item?.nombre, 60);
    const muscle = exerciseGroups.includes(item?.musculo) ? item.musculo : null;
    const place = item?.lugar === undefined ? 'gimnasio' : exercisePlaces.includes(item.lugar) ? item.lugar : null;
    const video = exerciseVideo(item?.video);
    const note = optionalText(item?.nota, 400);
    if (!name || name.length < 2 || !/^[\p{L}\p{N}]/u.test(name) || /[<>]/.test(name)) {
      throw invalid('invalid_exercises', 'Cada ejercicio necesita un nombre de 2 a 60 caracteres.');
    }
    if (!muscle || !place || video === null || note === null) {
      throw invalid('invalid_exercises', 'Revisa «' + name + '»: grupo muscular, lugar, enlace del video (https) y la nota.');
    }
    const key = exerciseKey(name);
    if (seen.has(key)) throw invalid('invalid_exercises', '«' + name + '» está repetido.');
    seen.add(key);
    const exercise = { nombre: name, musculo: muscle, lugar: place };
    if (video) exercise.video = video;
    if (note) exercise.nota = note;
    return exercise;
  });
}

// Lo guardado nunca rompe la app: si algo no calza, se ignora ese ejercicio.
function customExercises(value) {
  let list;
  try {
    list = JSON.parse(value || '[]');
  } catch {
    return [];
  }
  return (Array.isArray(list) ? list : []).flatMap(item => {
    try {
      return customExerciseList([item]);
    } catch {
      return [];
    }
  });
}

async function coachCatalog(db) {
  const stored = await db.prepare(`
    SELECT state.user_id, state.value FROM pilot_state state JOIN pilot_users coach ON coach.id = state.user_id
    WHERE state.key = '${customExercisesKey}' AND coach.role = 'coach' AND coach.status = 'active'
    ORDER BY state.version DESC LIMIT 1
  `).first();
  return withPhotos(db, stored?.user_id, customExercises(stored?.value));
}

async function photoFile(request, env, url) {
  await requireSession(request, env.DB, url);
  return await exercisePhoto(env.DB, url.searchParams.get('id')) || json({ error: 'Foto no disponible.' }, 404);
}

async function exerciseCatalog(request, env, url) {
  const account = await requireSession(request, env.DB, url);
  enforceExpectedAccount(request, account);
  return json({ exercises: await coachCatalog(env.DB) });
}

async function regeneratePhoto(request, env, url, ctx) {
  const coach = await requireSession(request, env.DB, url, 'coach');
  const { nombre, version, photoId } = await readJson(request, 1024);
  if (!env.AI || typeof nombre !== 'string' || !Number.isInteger(version) || (photoId != null && typeof photoId !== 'string') ||
      !await retryPhoto(env.DB, coach, nombre, version, photoId ?? null)) {
    throw new ApiError(409, 'state_conflict', 'Vuelve a abrir la biblioteca para ver el estado de la foto.');
  }
  startPhotos(env, ctx);
  return json({ ok: true }, 202);
}

async function coachExercises(request, env, url, ctx) {
  const db = env.DB;
  const coach = await requireSession(request, db, url, 'coach');
  const stored = await db.prepare(`SELECT value, version FROM pilot_state WHERE user_id = ? AND key = ?`)
    .bind(coach.id, customExercisesKey).first();
  const version = stored?.version ?? 0;
  const previous = customExercises(stored?.value);
  if (request.method === 'GET') {
    enforceExpectedAccount(request, coach);
    const exercises = await withPhotos(db, coach.id, previous);
    if (exercises.some(item => item.photoStatus === 'queued' || item.photoStatus === 'working')) startPhotos(env, ctx);
    return json({ exercises, version });
  }
  const input = await readJson(request, 200000);
  if (input.version !== version) throw new ApiError(409, 'state_conflict', 'La biblioteca cambió en otra sesión. Vuelve a abrirla.');
  const exercises = customExerciseList(input.exercises);
  const value = JSON.stringify(exercises);
  const write = version === 0
    ? db.prepare(`
        INSERT INTO pilot_state (user_id, key, value, version) SELECT ?, ?, ?, 1 WHERE ${activeCoachSession}
        ON CONFLICT (user_id, key) DO NOTHING RETURNING version
      `).bind(coach.id, customExercisesKey, value, coach.token_hash)
    : db.prepare(`
        UPDATE pilot_state SET value = ?, version = version + 1
        WHERE user_id = ? AND key = ? AND version = ? AND ${activeCoachSession} RETURNING version
      `).bind(value, coach.id, customExercisesKey, version, coach.token_hash);
  const saved = env.AI
    ? await saveWithPhotos(db, write, coach.id, version, previous, exercises)
    : await write.first();
  if (!saved) {
    await requireSession(request, db, url, 'coach');
    throw new ApiError(409, 'state_conflict', 'La biblioteca cambió en otra sesión. Vuelve a abrirla.');
  }
  const catalog = await withPhotos(db, coach.id, exercises);
  startPhotos(env, ctx);
  return json({ exercises: catalog, version: saved.version });
}

const routes = new Map([
  ['/api/session', ['GET', getSession]],
  ['/api/login', ['POST', login]],
  ['/api/logout', ['POST', logout]],
  ['/api/accounts', ['GET, POST, DELETE', accounts]],
  ['/api/password/request', ['POST', requestPassword]],
  ['/api/password/reset', ['POST', resetPassword]],
  ['/api/password/change', ['POST', changePassword]],
  ['/api/password/recover', ['POST', recoverPassword]],
  ['/api/onboarding', ['PUT', onboard]],
  ['/api/state', ['GET, PUT', stateRoute]],
  ['/api/coach/clients', ['GET', coachClients]],
  ['/api/coach/client-log', ['GET', coachClientLog]],
  ['/api/coach/activity', ['GET', coachActivity]],
  ['/api/coach/events', ['GET, PUT', coachEvents]],
  ['/api/coach/push', ['GET, PUT, DELETE', coachPush]],
  ['/api/coach/weekly-plan', ['GET, POST', coachWeeklyPlan]],
  ['/api/coach/exercises', ['GET, PUT', coachExercises]],
  ['/api/coach/exercise-photo', ['POST', regeneratePhoto]],
  ['/api/exercise-photo', ['GET', photoFile]],
  ['/api/exercise-catalog', ['GET', exerciseCatalog]],
  ['/api/push', ['GET, PUT, DELETE', clientPush]],
  ['/api/coach/routine', ['GET, PUT', coachRoutine]],
  ['/api/coach/routine-week', ['GET', coachRoutineWeek]],
  ['/api/coach/routine-import', ['PUT', coachRoutineImport]],
  ['/api/coach/schedule', ['PUT', coachSchedule]],
  ['/api/coach/unlock', ['PUT', coachUnlock]],
  ['/api/coach/invite', ['POST', coachInvite]],
  ['/api/coach/access', ['POST', coachAccess]],
  ['/api/coach/reissue', ['POST', coachReissue]],
  ['/api/coach/password-link', ['POST', coachPasswordLink]],
  ['/api/coach/recovery-codes', ['GET, POST', coachRecoveryCodes]],
  ['/api/coach/client-alias', ['PUT', coachClientAlias]],
  ['/api/coach/call', ['PUT', coachCall]],
  ['/api/coach/client-state', ['GET', coachClientState]],
  ['/api/invite/accept', ['POST', acceptInvite]],
]);

// `ctx` (Cloudflare) deja terminar los avisos al teléfono después de responder.
export async function handlePilotApi(request, env, ctx) {
  try {
    const url = new URL(request.url);
    const route = routes.get(url.pathname);
    if (!route) throw new ApiError(404, 'not_found', 'La ruta no está disponible.');
    const [method, handler] = route;
    if (!method.split(', ').includes(request.method)) {
      return json({ error: 'Método no permitido.', code: 'method_not_allowed' }, 405, { Allow: method });
    }
    if (method !== 'GET') enforceSameOrigin(request, url);
    if (!env?.DB) throw new ApiError(503, 'storage_unavailable', 'El registro no está disponible por el momento.');
    return await handler(request, env, url, ctx);
  } catch (error) {
    if (error instanceof ApiError) return json({ error: error.message, code: error.code }, error.status, error.headers);
    console.error('StrengthLab pilot API request failed', error?.name);
    return json({ error: 'No se pudo completar la solicitud.', code: 'internal_error' }, 500);
  }
}
