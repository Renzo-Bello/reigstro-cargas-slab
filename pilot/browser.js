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
  let checkingSession;
  let appRevealed = false;
  let inviteToken = readInvite();
  let issuedClientId;
  let clientRefresh = 0;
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
        <label>Correo <input name="email" type="email" autocomplete="username" maxlength="254" required></label>
        <label>Contraseña <input name="password" type="password" autocomplete="current-password" maxlength="512" required></label>
        <button type="submit">Iniciar sesión</button>
      </form>
      <form id="pilot-onboarding" hidden>
        <label>Nombre de usuario <input name="username" type="text" autocomplete="nickname" minlength="2" maxlength="40" required></label>
        <button type="submit">Abrir mi registro</button>
        <button id="pilot-onboarding-logout" type="button">Cerrar sesión</button>
      </form>
      <form id="pilot-invite-accept" hidden>
        <label>Crea tu contraseña <input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
        <label>Repite tu contraseña <input name="repeatPassword" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
        <button type="submit">Activar mi cuenta</button>
      </form>
      <div class="pilot-invite-session" hidden>
        <button id="pilot-invite-logout" type="button">Cerrar sesión y continuar</button>
      </div>
      <button type="button" id="pilot-invite-back" hidden>Volver a mi cuenta</button>
      <section id="pilot-coach" aria-label="Gestionar clientes" hidden>
        <div class="pilot-coach-account">
          <p id="pilot-coach-email"></p>
          <button type="button" id="pilot-coach-logout">Cerrar sesión</button>
        </div>
        <form id="pilot-coach-invite">
          <h2>Invitar cliente</h2>
          <label>Correo del cliente <input name="email" type="email" autocomplete="off" maxlength="254" required></label>
          <label>Rutina inicial
            <select name="template">
              <option value="none">Sin rutina asignada</option>
              <option value="ana">Rutina de ejemplo A</option>
              <option value="diego">Rutina de ejemplo B</option>
            </select>
          </label>
          <button type="submit">Crear invitación</button>
        </form>
        <div id="pilot-coach-link" hidden>
          <label>Enlace de un solo uso <input id="pilot-invite-url" type="text" readonly></label>
          <p>Vence en 48 horas. Dale acceso al sitio a este correo antes de compartir el enlace.</p>
          <button type="button" id="pilot-copy-invite">Copiar enlace</button>
        </div>
        <h2>Lista de clientes</h2>
        <p id="pilot-coach-status" role="status"></p>
        <button type="button" id="pilot-coach-retry" hidden>Actualizar lista</button>
        <ul id="pilot-client-list"></ul>
      </section>
      <button type="button" id="pilot-auth-retry" hidden>Reintentar</button>
    </div>`;

  const heading = gate.querySelector('h1');
  const message = gate.querySelector('[role="status"]');
  const login = document.getElementById('pilot-login');
  const onboarding = document.getElementById('pilot-onboarding');
  const onboardingLogout = document.getElementById('pilot-onboarding-logout');
  const retry = document.getElementById('pilot-auth-retry');
  const acceptInvite = document.getElementById('pilot-invite-accept');
  const inviteSession = gate.querySelector('.pilot-invite-session');
  const inviteLogout = document.getElementById('pilot-invite-logout');
  const inviteBack = document.getElementById('pilot-invite-back');
  const coach = document.getElementById('pilot-coach');
  const coachInvite = document.getElementById('pilot-coach-invite');
  const coachLogout = document.getElementById('pilot-coach-logout');
  const coachStatus = document.getElementById('pilot-coach-status');
  const coachRetry = document.getElementById('pilot-coach-retry');
  const clientList = document.getElementById('pilot-client-list');
  const inviteResult = document.getElementById('pilot-coach-link');
  const inviteUrl = document.getElementById('pilot-invite-url');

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
    gate.classList.toggle('pilot-coach-open', stage === 'coach');
    login.hidden = stage !== 'login';
    onboarding.hidden = stage !== 'onboarding';
    acceptInvite.hidden = stage !== 'invite';
    inviteSession.hidden = stage !== 'invite-with-session';
    inviteBack.hidden = stage !== 'invite' && stage !== 'invite-with-session';
    inviteBack.textContent = user ? 'Volver a mi cuenta' : 'Ir al inicio de sesión';
    coach.hidden = stage !== 'coach';
    retry.hidden = stage !== 'error';
    heading.textContent = {
      onboarding: 'Configura tu cuenta',
      invite: 'Activa tu cuenta',
      'invite-with-session': 'Invitación a StrengthLab',
      coach: 'Clientes',
    }[stage] || 'Tu entrenamiento';
    message.textContent = text;
  }

  async function request(path, method = 'GET', body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (user && path !== 'login' && path !== 'invite/accept') headers['X-StrengthLab-Account'] = user.email;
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
    showCurrentRoute();
  }

  function readInvite() {
    return new URLSearchParams(location.hash.slice(1)).get('invitar');
  }

  function clearInvite() {
    inviteToken = null;
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  function revealApp() {
    appRevealed = true;
    if (inviteToken !== null || !user?.onboarded || user.role === 'coach') return;
    gate.hidden = true;
    root.classList.remove('pilot-locked');
  }

  function showCurrentRoute() {
    if (inviteToken !== null) {
      root.classList.add('pilot-locked');
      if (user) show('invite-with-session', 'Ya tienes una sesión abierta. Ciérrala para usar esta invitación.');
      else show('invite', 'Elige una contraseña de al menos 12 caracteres para entrar a tu registro.');
      return;
    }
    if (!user) {
      show('login', 'Inicia sesión con la cuenta que te asignó tu entrenador.');
      return;
    }
    if (user.role === 'coach') {
      show('coach', 'Invita a tus clientes y gestiona su acceso al registro.');
      document.getElementById('pilot-coach-email').textContent = user.email;
      refreshClients();
      return;
    }
    if (!user.onboarded) {
      show('onboarding', 'Elige el nombre que aparecerá en tu registro.');
      onboarding.elements.username.focus();
      return;
    }
    if (appRevealed) {
      revealApp();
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
        showCurrentRoute();
      } else {
        show('error', 'No pudimos conectar con StrengthLab. Revisa tu conexión e inténtalo de nuevo.');
      }
    }
  }

  async function revalidateSession() {
    if (!user || checkingSession || document.visibilityState === 'hidden') return;
    const expected = user;
    checkingSession = true;
    try {
      const result = await request('session?check=1');
      if (user === expected && result.user.email !== expected.email) lockAndReload();
    } catch (error) {
      if (user === expected && isSessionChange(error)) lockAndReload();
    } finally {
      checkingSession = false;
    }
  }

  function accountChanged(email) {
    accountChannel?.postMessage(email);
  }

  function isSessionChange(error) {
    return error.status === 401 || error.code === 'session_changed' || error.code === 'account_suspended';
  }

  function lockAndReload() {
    root.classList.add('pilot-locked');
    gate.hidden = false;
    pending.clear();
    confirmed.clear();
    conflicts.clear();
    hideIssuedInvite();
    clientList.replaceChildren();
    saveBeforeExit = () => {};
    hasAppChanges = () => false;
    user = undefined;
    show('loading', 'Cerrando la sesión…');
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
      if (error.code === 'account_suspended') {
        message.textContent = 'Tu acceso está suspendido. Comunícate con tu entrenador.';
      } else {
        message.textContent = error.status === 401
          ? 'Revisa el correo y la contraseña.'
          : 'No pudimos iniciar sesión. Inténtalo de nuevo.';
      }
    } finally {
      password.value = '';
      submit.disabled = false;
    }
  });

  acceptInvite.addEventListener('submit', async event => {
    event.preventDefault();
    const {password, repeatPassword} = acceptInvite.elements;
    if (password.value !== repeatPassword.value) {
      message.textContent = 'Las contraseñas deben coincidir.';
      repeatPassword.focus();
      return;
    }
    const submit = acceptInvite.querySelector('button');
    submit.disabled = true;
    try {
      const payload = await request('invite/accept', 'POST', {token: inviteToken, password: password.value});
      clearInvite();
      adopt(payload);
      accountChanged(user.email);
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409 || error.status === 410) {
        message.textContent = error.code === 'invalid_password'
          ? 'Elige una contraseña de 12 a 512 caracteres.'
          : 'Este enlace ya no está disponible. Pídele a tu entrenador una nueva invitación.';
      } else {
        message.textContent = 'No pudimos activar tu cuenta. Inténtalo de nuevo.';
      }
    } finally {
      password.value = '';
      repeatPassword.value = '';
      submit.disabled = false;
    }
  });

  inviteBack.addEventListener('click', () => {
    clearInvite();
    acceptInvite.reset();
    showCurrentRoute();
  });

  window.addEventListener('hashchange', () => {
    inviteToken = readInvite();
    acceptInvite.reset();
    showCurrentRoute();
  });

  function hideIssuedInvite() {
    issuedClientId = undefined;
    inviteUrl.value = '';
    inviteResult.hidden = true;
  }

  function showIssuedInvite(client, token) {
    const link = new URL(location.pathname, location.origin);
    link.hash = new URLSearchParams({invitar: token}).toString();
    issuedClientId = client.id;
    inviteUrl.value = link.href;
    inviteResult.hidden = false;
  }

  function clientStatus(status) {
    return {
      active: 'Activo',
      suspended: 'Suspendido',
      invited: 'Invitación pendiente',
    }[status] || 'Estado sin confirmar';
  }

  function clientAction(label, email, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-label', label + ' · ' + email);
    button.addEventListener('click', () => action(button));
    return button;
  }

  function renderClients(clients) {
    const rows = clients.map(client => {
      const item = document.createElement('li');
      const identity = document.createElement('div');
      const name = document.createElement('strong');
      const status = document.createElement('span');
      name.textContent = client.username || client.email;
      identity.className = 'pilot-client-identity';
      identity.append(name);
      if (client.username) {
        const email = document.createElement('span');
        email.textContent = client.email;
        identity.append(email);
      }
      status.textContent = clientStatus(client.status);
      status.className = 'pilot-client-status';
      status.dataset.status = client.status;
      identity.append(status);
      const actions = document.createElement('div');
      actions.className = 'pilot-client-actions';
      if (client.status === 'invited') {
        actions.append(clientAction('Generar otro enlace', client.email, button => reissue(client, button)));
      }
      if (client.status === 'active' || client.status === 'invited' || client.status === 'suspended') {
        const active = client.status === 'suspended';
        actions.append(clientAction(active ? 'Reactivar acceso' : 'Suspender acceso', client.email, button => changeAccess(client, active, button)));
      }
      item.append(identity, actions);
      return item;
    });
    clientList.replaceChildren(...rows);
  }

  async function refreshClients(successMessage) {
    const refresh = ++clientRefresh;
    coachRetry.hidden = true;
    if (!successMessage) coachStatus.textContent = 'Cargando clientes…';
    try {
      const {clients} = await request('coach/clients');
      if (user?.role !== 'coach' || refresh !== clientRefresh) return;
      renderClients(clients);
      coachStatus.textContent = successMessage || (clients.length ? '' : 'Todavía no tienes clientes.');
    } catch (error) {
      if (user?.role !== 'coach' || refresh !== clientRefresh) return;
      if (isSessionChange(error)) lockAndReload();
      else {
        coachStatus.textContent = successMessage
          ? successMessage + ' La lista está pendiente de actualizar.'
          : 'No pudimos cargar la lista de clientes.';
        coachRetry.hidden = false;
      }
    }
  }

  async function coachAction(button, action, failureMessage) {
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else coachStatus.textContent = error.code === 'client_exists'
        ? 'Este correo ya está en la lista de clientes.'
        : failureMessage;
    } finally {
      button.disabled = false;
    }
  }

  coachInvite.addEventListener('submit', event => {
    event.preventDefault();
    const {email, template} = coachInvite.elements;
    coachAction(coachInvite.querySelector('button'), async () => {
      const {client, token} = await request('coach/invite', 'POST', {email: email.value.trim(), template: template.value});
      showIssuedInvite(client, token);
      coachInvite.reset();
      await refreshClients('Invitación creada para ' + client.email + '.');
    }, 'No pudimos crear la invitación. Revisa el correo e inténtalo de nuevo.');
  });

  function changeAccess(client, active, button) {
    const question = active
      ? '¿Reactivar el acceso de ' + client.email + '?'
      : '¿Suspender el acceso de ' + client.email + '? Su registro se conservará.';
    if (!window.confirm(question)) return;
    coachAction(button, async () => {
      await request('coach/access', 'POST', {clientId: client.id, active});
      if (issuedClientId === client.id) hideIssuedInvite();
      await refreshClients(active ? 'Acceso reactivado.' : 'Acceso suspendido.');
    }, 'No pudimos actualizar el acceso. Inténtalo de nuevo.');
  }

  function reissue(client, button) {
    if (!window.confirm('¿Generar otro enlace para ' + client.email + '? El enlace anterior dejará de funcionar.')) return;
    coachAction(button, async () => {
      const {client: updated, token} = await request('coach/reissue', 'POST', {clientId: client.id});
      showIssuedInvite(updated, token);
      await refreshClients('Nueva invitación creada para ' + updated.email + '.');
    }, 'No pudimos generar otro enlace. Actualiza la lista e inténtalo de nuevo.');
  }

  coachRetry.addEventListener('click', () => refreshClients());
  document.getElementById('pilot-copy-invite').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl.value);
      coachStatus.textContent = 'Enlace copiado.';
    } catch {
      inviteUrl.focus();
      inviteUrl.select();
      coachStatus.textContent = 'Selecciona y copia el enlace.';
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
  inviteLogout.addEventListener('click', exit);
  coachLogout.addEventListener('click', exit);
  retry.addEventListener('click', checkSession);
  syncRetry.addEventListener('click', flush);
  window.addEventListener('online', async () => {
    await revalidateSession();
    if (user) flush();
  });
  window.addEventListener('pageshow', revalidateSession);
  document.addEventListener('visibilitychange', revalidateSession);
  window.setInterval(revalidateSession, 30_000);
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
    reveal: revealApp,
    onExitSave(save, hasChanges) {
      saveBeforeExit = save;
      hasAppChanges = hasChanges;
    },
  };
  checkSession();
})();
