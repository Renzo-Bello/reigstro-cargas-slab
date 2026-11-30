/* Authenticated storage for the private StrengthLab pilot. */
(function () {
  'use strict';

  const root = document.documentElement;
  const gate = document.getElementById('pilot-auth');
  const confirmed = new Map();
  const pending = new Map();
  const conflicts = new Set();
  const accountChannel = typeof BroadcastChannel === 'function'
    ? new BroadcastChannel('strengthlab-pilot-account')
    : null;
  let user;
  let inflight;
  let resolveAuth;
  let saveBeforeExit = () => {};
  let hasAppChanges = () => false;
  const auth = new Promise(resolve => { resolveAuth = resolve; });

  gate.innerHTML = `
    <div class="pilot-auth-card">
      <p class="pilot-brand">StrengthLab</p>
      <h1 id="pilot-auth-title">Tu entrenamiento</h1>
      <p id="pilot-auth-message" role="status"></p>
      <form id="pilot-login" hidden>
        <label>Correo <input name="email" type="email" autocomplete="username" required></label>
        <label>Contraseña <input name="password" type="password" autocomplete="current-password" required></label>
        <button type="submit">Iniciar sesión</button>
      </form>
      <form id="pilot-onboarding" hidden>
        <label>Nombre de usuario <input name="username" type="text" autocomplete="nickname" minlength="2" maxlength="40" required></label>
        <button type="submit">Abrir mi registro</button>
        <button id="pilot-onboarding-logout" type="button">Cerrar sesión</button>
      </form>
      <button type="button" id="pilot-auth-retry" hidden>Reintentar</button>
    </div>`;

  const heading = gate.querySelector('h1');
  const message = gate.querySelector('[role="status"]');
  const login = document.getElementById('pilot-login');
  const onboarding = document.getElementById('pilot-onboarding');
  const onboardingLogout = document.getElementById('pilot-onboarding-logout');
  const retry = document.getElementById('pilot-auth-retry');

  const account = document.createElement('section');
  account.className = 'pilot-account';
  account.innerHTML = '<p id="pilot-account-email"></p><button type="button">Cerrar sesión</button>';
  document.getElementById('drawer').append(account);
  const logout = account.querySelector('button');
  const sync = document.createElement('div');
  sync.className = 'pilot-sync';
  sync.hidden = true;
  sync.innerHTML = '<span role="status"></span><button type="button">Reintentar</button>';
  document.querySelector('header.topbar').after(sync);
  const syncMessage = sync.querySelector('[role="status"]');
  const syncRetry = sync.querySelector('button');

  function show(stage, text) {
    gate.hidden = false;
    login.hidden = stage !== 'login';
    onboarding.hidden = stage !== 'onboarding';
    retry.hidden = stage !== 'error';
    heading.textContent = stage === 'onboarding' ? 'Configura tu cuenta' : 'Tu entrenamiento';
    message.textContent = text;
  }

  async function request(path, method = 'GET', body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (user && path !== 'login') headers['X-StrengthLab-Account'] = user.email;
    const response = await fetch('/api/' + path, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      const error = new Error('Solicitud de StrengthLab no disponible');
      error.status = response.status;
      try { error.code = (await response.json()).code; } catch {}
      throw error;
    }
    return response.json();
  }

  function adopt(payload) {
    user = payload.user;
    confirmed.clear();
    for (const [key, entry] of Object.entries(payload.state || {})) confirmed.set(key, entry);
    document.getElementById('pilot-account-email').textContent = user.email;
    if (!user.onboarded) {
      show('onboarding', 'Elige el nombre que aparecerá en tu registro.');
      onboarding.elements.username.focus();
      return;
    }
    show('loading', 'Abriendo tu registro…');
    resolveAuth(user);
  }

  async function checkSession() {
    show('loading', 'Conectando con tu cuenta…');
    try {
      adopt(await request('session'));
    } catch (error) {
      if (error.status === 401) {
        show('login', 'Inicia sesión con la cuenta que te asignó tu entrenador.');
      } else {
        show('error', 'No pudimos conectar con StrengthLab. Revisa tu conexión e inténtalo de nuevo.');
      }
    }
  }

  function accountChanged(email) {
    accountChannel?.postMessage(email);
  }

  function isSessionChange(error) {
    return error.status === 401 || error.code === 'session_changed';
  }

  function lockAndReload() {
    root.classList.add('pilot-locked');
    gate.hidden = false;
    pending.clear();
    confirmed.clear();
    conflicts.clear();
    user = undefined;
    window.location.reload();
  }

  accountChannel?.addEventListener('message', event => {
    if (user && event.data !== user.email) lockAndReload();
  });

  login.addEventListener('submit', async event => {
    event.preventDefault();
    const {email, password} = login.elements;
    const submit = login.querySelector('button');
    submit.disabled = true;
    try {
      const payload = await request('login', 'POST', {email: email.value.trim(), password: password.value});
      adopt(payload);
      accountChanged(user.email);
    } catch (error) {
      message.textContent = error.status === 401
        ? 'Revisa el correo y la contraseña.'
        : 'No pudimos iniciar sesión. Inténtalo de nuevo.';
    } finally {
      password.value = '';
      submit.disabled = false;
    }
  });

  onboarding.addEventListener('submit', async event => {
    event.preventDefault();
    const username = onboarding.elements.username.value.trim();
    if (!username) {
      message.textContent = 'Escribe un nombre para tu registro.';
      return;
    }
    const submit = onboarding.querySelector('button');
    submit.disabled = true;
    try {
      adopt(await request('onboarding', 'PUT', {username}));
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else message.textContent = error.status === 400
        ? 'Revisa el nombre e inténtalo de nuevo.'
        : 'No pudimos guardar tu nombre. Inténtalo de nuevo.';
    } finally {
      submit.disabled = false;
    }
  });

  function updateSync() {
    sync.hidden = !pending.size || !user?.onboarded;
    syncRetry.hidden = !Array.from(pending.keys()).some(key => !conflicts.has(key));
    syncMessage.textContent = conflicts.size
      ? 'Hay cambios guardados en otro dispositivo. Exporta tu respaldo antes de recargar.'
      : inflight
        ? 'Sincronizando…'
        : 'Cambios pendientes de sincronizar.';
  }

  async function sendPending() {
    while (user?.onboarded) {
      const candidate = Array.from(pending).find(([key]) => !conflicts.has(key));
      if (!candidate) return;
      const [key, snapshot] = candidate;
      const version = confirmed.get(key)?.version ?? 0;
      try {
        const response = await request('state', 'PUT', {key, value: snapshot.value, version});
        if (!user) return;
        confirmed.set(key, { value: snapshot.value, version: response.version });
        if (pending.get(key) === snapshot) pending.delete(key);
      } catch (error) {
        if (isSessionChange(error)) {
          lockAndReload();
          return;
        }
        if (error.status !== 409) return;
        conflicts.add(key);
      }
    }
  }

  function flush() {
    if (inflight) return inflight;
    inflight = sendPending().finally(() => {
      inflight = undefined;
      updateSync();
    });
    updateSync();
    return inflight;
  }

  function get(key) {
    return pending.get(key)?.value ?? confirmed.get(key)?.value ?? null;
  }

  function set(key, value) {
    if (!user?.onboarded) return Promise.resolve(false);
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    if (!pending.has(key) && confirmed.get(key)?.value === serialized) return Promise.resolve(true);
    pending.set(key, {value: serialized});
    return flush().then(() => !pending.has(key));
  }

  async function exit(event) {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      saveBeforeExit();
      await flush();
      if (pending.size && !window.confirm('Hay cambios sin sincronizar. ¿Quieres cerrar sesión y descartarlos?')) return;
      await request('logout', 'POST');
      accountChanged(null);
      lockAndReload();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else button.textContent = 'Reintentar cerrar sesión';
    } finally {
      button.disabled = false;
    }
  }
  logout.addEventListener('click', exit);
  onboardingLogout.addEventListener('click', exit);
  retry.addEventListener('click', checkSession);
  syncRetry.addEventListener('click', flush);
  window.addEventListener('online', flush);
  window.addEventListener('beforeunload', event => {
    if (pending.size || hasAppChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  window.StrengthLabPilot = {
    auth,
    get,
    set,
    reveal() {
      gate.hidden = true;
      root.classList.remove('pilot-locked');
    },
    onExitSave(save, hasChanges) {
      saveBeforeExit = save;
      hasAppChanges = hasChanges;
    },
  };
  checkSession();
})();
