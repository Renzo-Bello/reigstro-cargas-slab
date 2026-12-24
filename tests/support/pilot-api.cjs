// Base de datos de prueba para la API: SQLite en memoria con las migraciones, como el servidor local.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..', '..');
const origin = 'http://localhost:4174';
const coach = { email: 'coach@onboarding.test', password: 'clave-del-coach-de-prueba' };

// La misma base que usa el servidor local (SQLite en memoria con las migraciones).
async function setup(extraEnv = {}) {
  process.removeAllListeners('warning');
  const { DatabaseSync } = require('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const { entries } = JSON.parse(fs.readFileSync(path.join(root, 'drizzle/meta/_journal.json'), 'utf8'));
  for (const { tag } of entries) sqlite.exec(fs.readFileSync(path.join(root, 'drizzle', tag + '.sql'), 'utf8'));
  const statement = (sql, values = []) => {
    const run = () => ({ success: true, meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } });
    return {
      bind: (...bound) => statement(sql, bound),
      first: async column => {
        const row = sqlite.prepare(sql).get(...values);
        return column ? row?.[column] ?? null : row ?? null;
      },
      all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
      run: async () => run(),
      runBatchMember: run,
    };
  };
  const DB = {
    prepare: sql => statement(sql),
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
  const { handlePilotApi } = await import(pathToFileURL(path.join(root, 'pilot/api.mjs')).href);
  const env = { DB, PILOT_COACH_EMAIL: coach.email, PILOT_COACH_PASSWORD: coach.password, ...extraEnv };
  const call = async (pathname, { method = 'GET', body, cookie, account, ctx } = {}) => {
    const headers = { Accept: 'application/json', Origin: origin };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (account) headers['X-StrengthLab-Account'] = account;
    const response = await handlePilotApi(new Request(origin + '/api/' + pathname, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    }), env, ctx);
    const setCookie = response.headers.get('Set-Cookie');
    // Todas las cookies de la respuesta como «nombre=valor» (la sesión activa y las otras cuentas).
    const cookies = Object.fromEntries(response.headers.getSetCookie().map(line => {
      const pair = line.split(';')[0];
      return [pair.slice(0, pair.indexOf('=')), pair];
    }));
    const result = response.headers.get('Content-Type') === 'image/jpeg'
      ? new Uint8Array(await response.arrayBuffer()) : await response.json();
    return { status: response.status, body: result, cookie: setCookie ? setCookie.split(';')[0] : null, cookies };
  };
  const login = await call('login', { method: 'POST', body: coach });
  assert.equal(login.status, 200);
  return { call, sqlite, env, coachCookie: login.cookie };
}

async function invite(context, body) {
  return context.call('coach/invite', { method: 'POST', body: { template: 'none', ...body }, cookie: context.coachCookie, account: coach.email });
}

module.exports = { setup, invite, coach, origin };
