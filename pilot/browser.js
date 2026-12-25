/* Authenticated storage for the private StrengthLab pilot. */
(function () {
  'use strict';

  const root = document.documentElement;
  const gate = document.getElementById('pilot-auth');
  const confirmed = new Map();
  const pending = new Map();
  const conflicts = new Set();
  // Lo que tiene en memoria la app de cada plan: sus cambios se aplican sobre lo último guardado.
  const appSeen = new Map();
  const conflictTries = new Map();
  const remoteListeners = new Set();
  const isPlanKey = key => /^slab-registro-plan/.test(key);
  const accountChannel = typeof BroadcastChannel === 'function'
    ? new BroadcastChannel('strengthlab-pilot-account')
    : null;
  let user;
  let inflight;
  let checkingSession;
  let appRevealed = false;
  let inviteToken = readInvite();
  let recoveryToken = readRecovery();
  let issuedClientId;
  let recoveryClientId;
  let clientRefresh = 0;
  let resolveAuth;
  let saveBeforeExit = () => {};
  let hasAppChanges = () => false;
  // Ejercicios propios del entrenador y mensaje del día del cliente (llegan con la sesión).
  let sessionCatalog = [];
  let sessionDaily = null;
  const auth = new Promise(resolve => { resolveAuth = resolve; });

  gate.innerHTML = `
    <div class="pilot-auth-card">
      <p class="pilot-brand">StrengthLab</p>
      <h1 id="pilot-auth-title">Tu entrenamiento</h1>
      <p id="pilot-auth-message" role="status"></p>
      <form id="pilot-login" hidden>
        <label>Correo <input name="email" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254" required></label>
        <div class="pilot-password-field">
          <label for="pilot-login-password">Contraseña</label>
          <div class="pilot-password-input">
            <input id="pilot-login-password" name="password" type="password" autocomplete="current-password" autocapitalize="none" spellcheck="false" maxlength="512" required>
            <button type="button" class="pilot-password-toggle" aria-controls="pilot-login-password" aria-pressed="false">Mostrar</button>
          </div>
        </div>
        <button type="submit">Iniciar sesión</button>
        <button type="button" id="pilot-password-forgot" class="pilot-auth-link">Olvidé mi contraseña</button>
        <button type="button" id="pilot-add-cancel" class="pilot-auth-link" hidden>Cancelar y volver a mi cuenta</button>
      </form>
      <form id="pilot-password-request" hidden>
        <label>Correo <input name="email" type="email" autocomplete="email" maxlength="254" required></label>
        <button type="submit">Solicitar recuperación</button>
        <button type="button" id="pilot-password-use-code" class="pilot-auth-link">¿Eres entrenador? Usa tu código de recuperación</button>
      </form>
      <form id="pilot-password-code" hidden>
        <label>Correo <input name="email" type="email" autocomplete="username" maxlength="254" required></label>
        <label>Código de recuperación <input name="code" type="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="64" placeholder="XXXX-XXXX-XXXX" required></label>
        <label>Nueva contraseña <input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
        <label>Repite tu contraseña <input name="repeatPassword" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
        <button type="submit">Guardar nueva contraseña</button>
      </form>
      <form id="pilot-password-reset" hidden>
        <label>Nueva contraseña <input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
        <label>Repite tu contraseña <input name="repeatPassword" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
        <button type="submit">Guardar nueva contraseña</button>
      </form>
      <form id="pilot-onboarding" hidden>
        <label>Tu nombre <input name="username" type="text" autocomplete="given-name" minlength="2" maxlength="40" placeholder="Ej.: Ana Pérez" required></label>
        <button type="submit">Continuar</button>
        <button id="pilot-onboarding-logout" type="button">Cerrar sesión</button>
      </form>
      <form id="pilot-invite-accept" hidden>
        <div class="pilot-password-field">
          <label for="pilot-invite-password">Crea tu contraseña</label>
          <div class="pilot-password-input">
            <input id="pilot-invite-password" name="password" type="password" autocomplete="new-password" minlength="12" maxlength="512" required aria-describedby="pilot-invite-hint">
            <button type="button" class="pilot-password-toggle" aria-controls="pilot-invite-password" aria-pressed="false">Mostrar</button>
          </div>
          <p id="pilot-invite-hint" class="pilot-password-hint">Mínimo 12 caracteres. Una frase corta es fácil de recordar.</p>
        </div>
        <button type="submit">Activar mi cuenta</button>
      </form>
      <button type="button" id="pilot-invite-back" hidden>Volver a mi cuenta</button>
      <button type="button" id="pilot-password-back" class="pilot-auth-link" hidden>Volver al inicio de sesión</button>
      <section id="pilot-coach" aria-label="Gestionar clientes" hidden>
        <header class="pilot-coach-bar">
          <button type="button" id="pilot-menu-open" class="pilot-menu-open" aria-label="Menú" aria-haspopup="dialog" aria-controls="pilot-coach-menu">
            <span class="pilot-menu-icon" aria-hidden="true"><span></span></span>
            <span id="pilot-menu-dot" class="pilot-menu-dot" hidden></span>
          </button>
          <button type="button" id="pilot-client-back" class="pilot-bar-button" aria-label="Volver a clientes" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.5 5-7 7 7 7"/></svg></button>
          <div class="pilot-coach-bar-title">
            <span id="pilot-bar-heading" class="pilot-coach-bar-heading" role="heading" aria-level="1">Clientes</span>
            <span id="pilot-bar-sub" class="pilot-coach-bar-sub"></span>
          </div>
          <button type="button" id="pilot-client-options" class="pilot-bar-button" aria-label="Más opciones del cliente" aria-haspopup="dialog" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg></button>
          <div id="pilot-client-nav" class="pilot-client-nav" role="group" aria-label="Secciones del cliente" hidden>
            <button type="button" data-view="plan" aria-pressed="false">Rutina</button>
            <button type="button" data-view="log" aria-pressed="false">Registros</button>
            <button type="button" data-view="editor" aria-pressed="false">Editar</button>
          </div>
        </header>
        <dialog id="pilot-client-sheet" class="pilot-client-sheet" aria-labelledby="pilot-client-sheet-title"></dialog>
        <dialog id="pilot-coach-menu" class="pilot-coach-menu" aria-labelledby="pilot-menu-title">
          <div class="pilot-menu-body">
          <div class="pilot-menu-head">
            <h2 id="pilot-menu-title">Menú</h2>
            <button type="button" id="pilot-menu-close" class="pilot-menu-close" aria-label="Cerrar menú">×</button>
          </div>
          <section class="pilot-menu-section" aria-labelledby="pilot-menu-accounts-title">
            <h3 id="pilot-menu-accounts-title">Cuenta</h3>
            <div class="pilot-menu-current">
              <span class="pilot-menu-avatar" aria-hidden="true">E</span>
              <div><p id="pilot-coach-email"></p><span class="pilot-menu-role">Entrenador · cuenta activa</span></div>
            </div>
            <div id="pilot-menu-others" class="pilot-menu-others"></div>
            <button type="button" id="pilot-menu-add" class="pilot-menu-item">Añadir otra cuenta</button>
            <p id="pilot-menu-accounts-status" class="pilot-menu-status" role="status"></p>
          </section>
          <section class="pilot-menu-section" aria-labelledby="pilot-menu-view-title">
            <h3 id="pilot-menu-view-title">Ver la app de un cliente</h3>
            <p class="pilot-menu-hint">Tal como la ve en su teléfono. Es solo lectura: nada de lo que toques se guarda.</p>
            <div id="pilot-menu-view-list" class="pilot-menu-view-list"></div>
          </section>
          <section class="pilot-menu-section" aria-labelledby="pilot-menu-library-title">
            <h3 id="pilot-menu-library-title">Biblioteca</h3>
            <button type="button" id="pilot-menu-library" class="pilot-menu-item">Mis ejercicios<small id="pilot-menu-library-count">Crea los que no están en la biblioteca</small></button>
          </section>
          <section class="pilot-menu-section" aria-labelledby="pilot-menu-layout-title">
            <h3 id="pilot-menu-layout-title">Vista del panel</h3>
            <p class="pilot-menu-hint">En el teléfono el modo iPhone deja solo lo esencial: clientes, novedades, añadir cliente y ajustes rápidos de rutina. En el computador siempre se usa el modo completo.</p>
            <div id="pilot-layout-choice" class="pilot-layout-choice" role="group" aria-label="Vista del panel en este teléfono">
              <button type="button" data-layout="simple" aria-pressed="true">Modo iPhone<small>Simple</small></button>
              <button type="button" data-layout="full" aria-pressed="false">Modo computador<small>Completo</small></button>
            </div>
          </section>
          <section class="pilot-menu-section" aria-labelledby="pilot-menu-push-title">
            <h3 id="pilot-menu-push-title">Avisos en este dispositivo</h3>
            <div class="pilot-push">
              <p id="pilot-push-status" class="pilot-push-status" role="status"></p>
              <button type="button" id="pilot-push-toggle" aria-pressed="false" hidden>Activar avisos en este dispositivo</button>
            </div>
          </section>
          <section class="pilot-menu-section" aria-labelledby="pilot-menu-security-title">
            <h3 id="pilot-menu-security-title">Seguridad</h3>
            <div class="pilot-coach-codes">
              <p id="pilot-codes-status"></p>
              <button type="button" id="pilot-codes-open" hidden>Crear códigos de recuperación</button>
            </div>
            <button type="button" id="pilot-coach-password" class="pilot-menu-item">Cambiar contraseña</button>
          </section>
          <button type="button" id="pilot-coach-logout" class="pilot-menu-logout">Cerrar sesión</button>
          </div>
        </dialog>
        <dialog id="pilot-library" class="pilot-coach-menu pilot-library" aria-labelledby="pilot-library-title">
          <div class="pilot-menu-body">
            <div class="pilot-menu-head">
              <h2 id="pilot-library-title">Mis ejercicios</h2>
              <button type="button" id="pilot-library-close" class="pilot-menu-close" aria-label="Cerrar biblioteca">×</button>
            </div>
            <p class="pilot-menu-hint">Al guardar, la IA crea una foto con el nombre y el grupo muscular. Indica el equipo y el agarre en el nombre para que se vea la variante correcta. Tus clientes verán la foto en cuanto esté lista.</p>
            <form id="pilot-library-form" class="pilot-library-form" novalidate>
              <h3 id="pilot-library-form-title">Nuevo ejercicio</h3>
              <label>Nombre <input name="nombre" type="text" maxlength="60" autocomplete="off" required placeholder="Ej.: Remo Meadows"></label>
              <div class="pilot-library-row">
                <label>Grupo muscular
                  <select name="musculo" required>
                    <option value="">Elegir</option>
                    <option>Pierna</option><option>Glúteos</option><option>Espalda</option><option>Pecho</option>
                    <option>Hombros</option><option>Bíceps</option><option>Tríceps</option><option>Core</option>
                    <option>Cuerpo completo</option><option>Cardio</option>
                  </select>
                </label>
                <label>Dónde
                  <select name="lugar">
                    <option value="gimnasio">Gimnasio</option>
                    <option value="casa">Casa</option>
                    <option value="ambos">Gimnasio y casa</option>
                  </select>
                </label>
              </div>
              <label>Video <span class="pilot-optional">opcional</span> <input name="video" type="url" maxlength="300" autocomplete="off" placeholder="https://youtube.com/…"></label>
              <label>Indicaciones <span class="pilot-optional">opcional</span> <textarea name="nota" rows="3" maxlength="400" placeholder="Claves de técnica que verá tu cliente. Ej.: Codo cerca del cuerpo."></textarea></label>
              <p id="pilot-library-status" class="pilot-menu-status" role="status"></p>
              <div class="pilot-library-actions">
                <button type="button" id="pilot-library-cancel" class="pilot-auth-link" hidden>Cancelar edición</button>
                <button type="submit" id="pilot-library-save">Añadir a la biblioteca</button>
              </div>
            </form>
            <h3 class="pilot-library-list-title">Tus ejercicios <span id="pilot-library-count"></span></h3>
            <ul id="pilot-library-list" class="pilot-library-list"></ul>
            <dialog id="pilot-photo-preview" aria-labelledby="pilot-photo-title">
              <div class="pilot-menu-head">
                <h2 id="pilot-photo-title"></h2>
                <button type="button" class="pilot-menu-close" aria-label="Cerrar foto">×</button>
              </div>
              <img alt="">
              <p class="pilot-menu-hint">Foto generada con IA. Comprueba la postura, el agarre y el equipo.</p>
            </dialog>
            <p id="pilot-library-empty" class="pilot-menu-hint">Todavía no tienes ejercicios propios.</p>
          </div>
        </dialog>
        <div class="pilot-coach-side">
        <div id="pilot-coach-sections" class="pilot-coach-sections" role="group" aria-label="Secciones del entrenador" hidden>
          <button type="button" id="pilot-section-clients" aria-controls="pilot-clients" aria-pressed="true">Clientes</button>
          <button type="button" id="pilot-section-news" aria-controls="pilot-news" aria-pressed="false">
            Novedades <span id="pilot-section-news-count" class="pilot-filter-count" aria-hidden="true" hidden></span>
          </button>
        </div>
        <section id="pilot-news" class="pilot-news" aria-labelledby="pilot-news-title">
          <div class="pilot-news-head">
            <h2 id="pilot-news-title">Novedades</h2>
            <span id="pilot-news-count" class="pilot-news-count" hidden></span>
          </div>
          <ol id="pilot-news-list" class="pilot-news-list" aria-labelledby="pilot-news-title"></ol>
          <p id="pilot-news-empty" class="pilot-news-empty" hidden>Aquí verás cuando un cliente active su cuenta, empiece un entrenamiento o lo termine.</p>
          <button type="button" id="pilot-news-more" class="pilot-auth-link" hidden>Ver más novedades</button>
        </section>
        <section id="pilot-clients" aria-labelledby="pilot-clients-title">
        <div class="pilot-clients-head">
          <h2 id="pilot-clients-title">Tus clientes</h2>
          <button type="button" id="pilot-invite-open" aria-expanded="false" aria-controls="pilot-coach-invite">Añadir cliente</button>
        </div>
        <form id="pilot-coach-invite" class="pilot-invite-form" aria-labelledby="pilot-invite-title" hidden>
          <h3 id="pilot-invite-title">Nuevo cliente</h3>
          <label>Nombre <input name="name" type="text" autocomplete="off" maxlength="40" placeholder="Ej.: Ana Pérez"></label>
          <label>Correo <input name="email" type="email" autocomplete="off" maxlength="254" required></label>
          <label>Rutina inicial
            <select name="template">
              <option value="none">Sin rutina asignada</option>
              <option value="ana">Rutina de ejemplo A</option>
              <option value="diego">Rutina de ejemplo B</option>
            </select>
          </label>
          <label class="pilot-check"><input name="call" type="checkbox" checked> El servicio incluye videollamada</label>
          <p class="pilot-invite-note">Con su nombre, el cliente entra a la app solo creando su contraseña. Después te damos el mensaje listo para enviárselo.</p>
          <div class="pilot-routine-actions">
            <button type="button" id="pilot-invite-cancel" class="pilot-secondary">Cancelar</button>
            <button type="submit">Crear invitación</button>
          </div>
        </form>
        <section id="pilot-coach-link" class="pilot-share" aria-labelledby="pilot-invite-ready" hidden>
          <h3 id="pilot-invite-ready" tabindex="-1"></h3>
          <p class="pilot-share-note">El enlace vence en 48 horas y sirve una sola vez.</p>
          <label>Mensaje para el cliente <textarea id="pilot-invite-message" rows="5" readonly></textarea></label>
          <div class="pilot-share-actions">
            <a id="pilot-invite-whatsapp" class="pilot-share-whatsapp" href="#" target="_blank" rel="noopener">Enviar por WhatsApp</a>
            <button type="button" id="pilot-share-invite" hidden>Compartir</button>
            <button type="button" id="pilot-copy-invite">Copiar mensaje</button>
          </div>
          <p class="pilot-share-here">¿Es una cuenta tuya o tu cliente está contigo? <a id="pilot-invite-here" href="#">Activarla en este teléfono</a>. Tu cuenta de entrenador sigue abierta.</p>
          <p id="pilot-invite-copy-status" class="pilot-share-status" role="status"></p>
          <button type="button" id="pilot-invite-done" class="pilot-auth-link">Listo, cerrar</button>
        </section>
        <section id="pilot-coach-recovery" class="pilot-share" aria-labelledby="pilot-recovery-recipient" hidden>
          <h3 id="pilot-recovery-recipient" tabindex="-1"></h3>
          <p class="pilot-share-note">Vence en 60 minutos y sirve una sola vez.</p>
          <label>Mensaje para el cliente <textarea id="pilot-recovery-message" rows="4" readonly></textarea></label>
          <div class="pilot-share-actions">
            <a id="pilot-recovery-whatsapp" class="pilot-share-whatsapp" href="#" target="_blank" rel="noopener">Enviar por WhatsApp</a>
            <button type="button" id="pilot-share-recovery" hidden>Compartir</button>
            <button type="button" id="pilot-copy-recovery">Copiar mensaje</button>
          </div>
          <p class="pilot-share-here">¿Es una cuenta tuya o tu cliente está contigo? <a id="pilot-recovery-here" href="#">Crear la contraseña en este teléfono</a>. Tu cuenta de entrenador sigue abierta.</p>
          <p id="pilot-recovery-copy-status" class="pilot-share-status" role="status"></p>
          <button type="button" id="pilot-recovery-done" class="pilot-auth-link">Listo, cerrar</button>
        </section>
        <p id="pilot-coach-status" role="status"></p>
        <section id="pilot-overview" class="pilot-overview" aria-labelledby="pilot-overview-title" hidden>
          <h3 id="pilot-overview-title" class="pilot-overview-title">Resumen <span id="pilot-overview-time" class="pilot-overview-time"></span></h3>
          <div class="pilot-overview-grid">
            <button type="button" class="pilot-overview-tile" data-overview="active" aria-pressed="false" aria-controls="pilot-client-list">
              <span class="pilot-overview-label">Activos</span><strong class="pilot-overview-value">0</strong><span class="pilot-overview-detail"></span>
            </button>
            <div class="pilot-overview-tile" data-overview="trained">
              <span class="pilot-overview-label">Entrenaron esta semana</span><strong class="pilot-overview-value">…</strong><span class="pilot-overview-detail"></span>
            </div>
            <button type="button" class="pilot-overview-tile" data-overview="attention" aria-pressed="false" aria-controls="pilot-client-list">
              <span class="pilot-overview-label">Por revisar</span><strong class="pilot-overview-value">…</strong><span class="pilot-overview-detail"></span>
            </button>
            <div class="pilot-overview-tile" data-overview="week">
              <span class="pilot-overview-label">Cumplimiento semanal</span><strong class="pilot-overview-value">…</strong>
              <span class="pilot-overview-meter" aria-hidden="true"><span></span></span><span class="pilot-overview-detail"></span>
            </div>
          </div>
        </section>
        <div id="pilot-client-search-tools" class="pilot-client-search" hidden>
          <input id="pilot-client-search" type="search" aria-label="Buscar cliente" aria-keyshortcuts="/" placeholder="Buscar por nombre o correo" autocomplete="off" aria-controls="pilot-client-list">
          <button type="button" id="pilot-clear-client-search" aria-label="Borrar búsqueda" hidden>×</button>
        </div>
        <div id="pilot-client-filters" class="pilot-client-filters" role="group" aria-label="Filtrar clientes" hidden>
          <button type="button" data-filter="all" aria-pressed="true" aria-controls="pilot-client-list">Todos <span class="pilot-filter-count"></span></button>
          <button type="button" data-filter="attention" aria-pressed="false" aria-controls="pilot-client-list">Por revisar <span class="pilot-filter-count"></span></button>
          <button type="button" data-filter="active" aria-pressed="false" aria-controls="pilot-client-list">Activos <span class="pilot-filter-count"></span></button>
          <button type="button" data-filter="invited" aria-pressed="false" aria-controls="pilot-client-list">Invitados <span class="pilot-filter-count"></span></button>
          <button type="button" data-filter="suspended" aria-pressed="false" aria-controls="pilot-client-list">Suspendidos <span class="pilot-filter-count"></span></button>
        </div>
        <div class="pilot-clients-tools">
          <p id="pilot-clients-summary" class="pilot-clients-summary" role="status" aria-atomic="true"></p>
          <label class="pilot-client-sort">Ordenar
            <select id="pilot-client-sort" aria-controls="pilot-client-list">
              <option value="name">Nombre</option>
              <option value="recent">Entrenó hace menos</option>
              <option value="idle">Más días sin entrenar</option>
              <option value="week">Menos cumplimiento</option>
            </select>
          </label>
          <button type="button" id="pilot-coach-retry">Actualizar</button>
        </div>
        <ul id="pilot-client-list" aria-labelledby="pilot-clients-title"></ul>
        <div id="pilot-client-empty" class="pilot-client-empty" hidden>
          <p></p>
          <button type="button" id="pilot-reset-client-filters" class="pilot-auth-link">Ver todos los clientes</button>
        </div>
        </section>
        </div>
        <div class="pilot-coach-main">
        <section id="pilot-coach-log" aria-labelledby="pilot-log-title" hidden>
          <div class="pilot-routine-header">
            <div>
              <h2 id="pilot-log-title" tabindex="-1">Registros del cliente</h2>
              <p id="pilot-log-client"></p>
            </div>
            <div class="pilot-log-actions">
              <button type="button" id="pilot-log-view" class="pilot-secondary">Ver su app</button>
              <button type="button" id="pilot-log-pdf" class="pilot-secondary" disabled>Descargar PDF</button>
              <button type="button" id="pilot-log-export" class="pilot-secondary" disabled>Descargar CSV</button>
              <button type="button" id="pilot-log-weekly" class="pilot-secondary">Revisar semana</button>
              <button type="button" id="pilot-log-routine">Asignar rutina</button>
              <button type="button" id="pilot-log-close">Volver a clientes</button>
            </div>
          </div>
          <p id="pilot-log-status" role="status"></p>
          <button type="button" id="pilot-log-retry" hidden>Volver a intentarlo</button>
          <div id="pilot-log-summary" class="pilot-log-summary" hidden></div>
          <p id="pilot-log-alert" class="pilot-log-alert" hidden></p>
          <section id="pilot-log-sessions" class="pilot-log-sessions" aria-labelledby="pilot-log-list-title" hidden>
            <div class="pilot-hist-top">
              <div>
                <h3 id="pilot-log-list-title">Historial por mes</h3>
                <p class="pilot-log-hint">Cada mes con sus semanas. Toca una semana y luego un día para ver cada serie: lo que pautaste y lo que hizo.</p>
              </div>
              <div id="pilot-log-quarters" class="pilot-hist-quarters" role="group" aria-label="Trimestre" hidden></div>
            </div>
            <div class="pilot-hist-legend" aria-hidden="true">
              <span data-status="complete">Completo</span><span data-status="partial">Incompleto</span>
              <span data-status="missed">Sin registrar</span><span data-status="planned">Por hacer</span>
            </div>
            <div id="pilot-log-months" class="pilot-hist-months"></div>
          </section>
          <section id="pilot-log-checkins" class="pilot-log-checkins" aria-labelledby="pilot-log-checkins-title" hidden>
            <h3 id="pilot-log-checkins-title">Encuestas semanales</h3>
            <ol id="pilot-log-checkin-list" class="pilot-checkin-list"></ol>
          </section>
        </section>
        <dialog id="pilot-weekly" class="pilot-coach-menu pilot-weekly" aria-labelledby="pilot-weekly-title">
          <div class="pilot-menu-body">
            <header class="pilot-menu-head">
              <div>
                <h2 id="pilot-weekly-title">Revisar semana</h2>
                <p id="pilot-weekly-client"></p>
              </div>
              <form method="dialog"><button class="pilot-menu-close" aria-label="Cerrar revisión">×</button></form>
            </header>
            <label class="pilot-weekly-field">Semana
              <select id="pilot-weekly-period">
                <option value="next">Próxima semana</option>
                <option value="current">Semana actual</option>
              </select>
            </label>
            <p id="pilot-weekly-status" role="status"></p>
            <button id="pilot-weekly-retry" type="button" hidden>Volver a cargar</button>
            <div id="pilot-weekly-days"></div>
            <div class="pilot-weekly-footer">
              <button id="pilot-weekly-assign" class="pilot-secondary" type="button" hidden>Abrir editor de rutinas</button>
              <button id="pilot-weekly-approve" type="button" hidden>Aprobar rutina</button>
            </div>
          </div>
        </dialog>
        <dialog id="pilot-swap-dialog" class="pilot-swap-dialog" aria-labelledby="pilot-swap-dialog-title"></dialog>
        <section id="pilot-coach-plan" aria-labelledby="pilot-plan-title" hidden>
          <div class="pilot-routine-header">
            <div>
              <h2 id="pilot-plan-title" tabindex="-1">Rutina del cliente</h2>
              <p id="pilot-plan-client"></p>
            </div>
            <div class="pilot-log-actions">
              <button type="button" id="pilot-plan-edit" class="pilot-secondary">Abrir editor</button>
              <button type="button" id="pilot-plan-close">Volver a clientes</button>
            </div>
          </div>
          <div class="pilot-plan-bar">
            <label>Modo <select id="pilot-plan-mode"><option value="gimnasio">Gimnasio</option><option value="casa">Casa</option></select></label>
            <label>Trimestre <select id="pilot-plan-quarter"><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
            <div class="pilot-plan-nav">
              <button type="button" id="pilot-plan-prev" class="pilot-secondary" aria-label="Semana anterior">‹</button>
              <strong id="pilot-plan-week" aria-live="polite"></strong>
              <button type="button" id="pilot-plan-next" class="pilot-secondary" aria-label="Semana siguiente">›</button>
            </div>
          </div>
          <div id="pilot-plan-weeks" class="pilot-weeks" role="group" aria-label="Elige una semana del trimestre"></div>
          <p id="pilot-plan-status" role="status"></p>
          <p id="pilot-plan-cardio" class="pilot-plan-cardio-week" hidden></p>
          <div id="pilot-plan-days" class="pilot-plan-days"></div>
        </section>
        <section id="pilot-coach-routine" aria-labelledby="pilot-routine-title" hidden>
          <div class="pilot-routine-header">
            <div>
              <h2 id="pilot-routine-title" tabindex="-1">Asignar rutina</h2>
              <p id="pilot-routine-client"></p>
            </div>
            <div class="pilot-log-actions">
              <button id="pilot-routine-week" type="button" class="pilot-secondary">Ver semana completa</button>
              <button id="pilot-routine-close" type="button">Volver a clientes</button>
            </div>
          </div>
          <section class="pilot-routine-card" aria-label="Resumen del cliente">
            <div id="pilot-routine-facts" class="pilot-routine-facts"></div>
            <div class="pilot-weeks-bar">
              <p class="pilot-weeks-title">Semanas del trimestre <span id="pilot-weeks-quarter"></span></p>
              <p class="pilot-weeks-legend" aria-hidden="true"><span data-status="complete">Hecho</span><span data-status="partial">A medias</span><span data-status="missed">Sin registrar</span><span data-status="planned">Con rutina</span></p>
            </div>
            <div id="pilot-weeks" class="pilot-weeks" role="group" aria-label="Elige una semana del trimestre"></div>
          </section>
          <div class="pilot-import-shortcut">
            <p><b>¿Tienes la rutina en Word o PDF?</b> Súbela y se arma el mes completo, semana a semana.</p>
            <button type="button" id="pilot-import-open">Importar documento</button>
          </div>
          <div class="pilot-routine-setup">
          <details id="pilot-schedule-box" class="pilot-schedule pilot-step">
            <summary><h3 id="pilot-schedule-title" class="pilot-routine-step"><span class="pilot-step-num" aria-hidden="true">1</span>Días y meses del cliente</h3><span id="pilot-schedule-brief" class="pilot-schedule-brief"></span></summary>
            <p class="pilot-schedule-hint">Sin días de la semana fijos: el cliente hace el Día 1, 2, 3… cuando pueda dentro de la semana.</p>
            <div id="pilot-schedule-days" class="pilot-schedule-days" role="group" aria-labelledby="pilot-schedule-title"></div>
            <p id="pilot-schedule-status" class="pilot-schedule-status" role="status"></p>
            <button type="button" id="pilot-schedule-save" hidden>Guardar días</button>
            <div class="pilot-unlock">
              <label>Meses que ve el cliente
                <select id="pilot-unlock-months"></select>
              </label>
              <p id="pilot-unlock-status" class="pilot-schedule-status" role="status"></p>
            </div>
          </details>
          <form id="pilot-routine-slot" class="pilot-step">
            <h3 class="pilot-routine-step"><span class="pilot-step-num" aria-hidden="true">2</span>Semana y día</h3>
            <fieldset class="pilot-routine-fields">
              <label>Modo <select name="mode"><option value="gimnasio">Gimnasio</option><option value="casa">Casa</option></select></label>
              <label>Trimestre <select name="quarter"><option>1</option><option>2</option><option>3</option></select></label>
              <label>Mes del trimestre <select name="month"><option>1</option><option>2</option><option>3</option></select></label>
              <label>Semana del mes <select name="week"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
              <label class="pilot-routine-weekday">Día <select name="day"><option value="1">Día 1</option></select></label>
            </fieldset>
            <p id="pilot-routine-lock" class="pilot-routine-lock" hidden></p>
          </form>
          </div>
          <p id="pilot-routine-status" role="status"></p>
          <button type="button" id="pilot-routine-reload" hidden>Volver a cargar el día</button>
          <form id="pilot-routine-form" hidden>
            <section class="pilot-step" aria-labelledby="pilot-daytype-title">
            <h3 id="pilot-daytype-title" class="pilot-routine-step"><span class="pilot-step-num" aria-hidden="true">3</span>Tipo de día</h3>
            <div class="pilot-routine-day">
              <img id="pilot-routine-cover" alt="" hidden>
              <label>Tipo de día
                <select id="pilot-routine-daytype">
                  <option value="">Sin nombre</option>
                  <option>Jalón</option>
                  <option>Empuje</option>
                  <option>Brazos</option>
                  <option>Pierna completa</option>
                  <option>Pierna anterior</option>
                  <option>Pierna posterior</option>
                  <option>Torso</option>
                  <option value="Cuerpo completo">Full body</option>
                  <option>Core</option>
                  <option>Cardio</option>
                  <option>Pecho</option>
                  <option>Hombros</option>
                  <option value="otro">Escribir otro nombre…</option>
                </select>
              </label>
              <label id="pilot-routine-daytitle-label" hidden>Nombre del día
                <input id="pilot-routine-daytitle" type="text" maxlength="40" placeholder="Ej.: Torso A">
              </label>
            </div>
            <section id="pilot-routine-suggest" class="pilot-suggest" aria-labelledby="pilot-routine-suggest-hint" hidden>
              <p id="pilot-routine-suggest-hint" class="pilot-suggest-hint"></p>
              <label class="pilot-suggest-search">Buscar ejercicio
                <input id="pilot-routine-suggest-search" type="search" autocomplete="off" placeholder="Ej.: remo, sentadilla, polea">
              </label>
              <div id="pilot-routine-suggest-groups"></div>
              <p id="pilot-routine-suggest-none" class="pilot-suggest-hint" hidden>Ningún ejercicio coincide. Escríbelo en una fila o créalo en tu biblioteca.</p>
            </section>
            <section id="pilot-routine-extras" class="pilot-suggest" aria-label="Core, abdomen y cardio">
              <p class="pilot-suggest-hint">También puedes sumar core, abdomen o cardio.</p>
              <div id="pilot-routine-extra-groups"></div>
            </section>
            </section>
            <section class="pilot-step" aria-labelledby="pilot-exercises-title">
            <h3 id="pilot-exercises-title" class="pilot-routine-step"><span class="pilot-step-num" aria-hidden="true">4</span>Ejercicios</h3>
            <datalist id="pilot-routine-catalog"></datalist>
            <datalist id="pilot-reps-options">
              <option value="Al fallo"></option><option value="AMRAP"></option>
              <option value="RIR 0"></option><option value="RIR 1"></option><option value="RIR 2"></option><option value="RIR 3"></option>
              <option value="6–8"></option><option value="8–10"></option><option value="10–12"></option><option value="12–15"></option>
              <option value="12/lado"></option><option value="30 s"></option>
            </datalist>
            <p class="pilot-library-hint">¿Falta un ejercicio? <button type="button" id="pilot-routine-library" class="pilot-auth-link">Créalo en tu biblioteca</button></p>
            <div id="pilot-progress-copy" class="pilot-progress-box" hidden>
              <p id="pilot-progress-copy-text"></p>
              <button type="button" id="pilot-progress-copy-button">Copiar con pesos sugeridos</button>
            </div>
            <div id="pilot-progress-bar" class="pilot-progress-box" hidden>
              <p id="pilot-progress-summary"></p>
              <button type="button" id="pilot-progress-apply">Aplicar las sugerencias</button>
            </div>
            <div id="pilot-routine-exercises"></div>
            <div class="pilot-routine-actions">
              <button type="button" id="pilot-routine-add">Añadir ejercicio</button>
              <button type="submit" id="pilot-routine-save">Guardar rutina</button>
            </div>
            </section>
            <section class="pilot-preview pilot-step" aria-labelledby="pilot-preview-title">
              <div class="pilot-preview-bar">
                <h3 id="pilot-preview-title" class="pilot-routine-step"><span class="pilot-step-num" aria-hidden="true">5</span>Vista del cliente</h3>
                <button type="button" id="pilot-preview-toggle" aria-expanded="false" aria-controls="pilot-preview-screen">Ver como lo ve el cliente</button>
              </div>
              <div id="pilot-preview-screen" class="pilot-preview-screen" hidden></div>
            </section>
          </form>
          <section id="pilot-routine-summary" class="pilot-routine-summary" aria-labelledby="pilot-routine-summary-title" hidden>
            <h3 id="pilot-routine-summary-title">Resumen</h3>
            <p id="pilot-routine-summary-text" class="pilot-routine-summary-text"></p>
            <div id="pilot-routine-summary-grid" class="pilot-summary-grid"></div>
            <div id="pilot-routine-summary-notes" class="pilot-summary-notes"></div>
          </section>
          <section id="pilot-import" class="pilot-import" aria-labelledby="pilot-import-title">
            <h3 id="pilot-import-title">Importar rutina desde Word, PDF o Excel</h3>
            <p class="pilot-import-hint">Sube el documento y se arma el mes completo: 4 semanas desde la semana elegida arriba (modo, trimestre, mes y semana). Para que una semana suba, separa con / el valor de cada semana: RPE 7 / 7,5 / 8 / 8,5.</p>
            <div class="pilot-import-tools">
              <button type="button" id="pilot-import-template" class="pilot-secondary">Descargar plantilla de Word</button>
              <button type="button" id="pilot-import-example" class="pilot-secondary">Ver un ejemplo en texto</button>
            </div>
            <label class="pilot-import-file">Documento: Word (.docx), PDF, Excel (.xlsx) o texto (.txt)
              <input id="pilot-import-file" type="file" accept=".docx,.pdf,.xlsx,.txt,.odt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain">
            </label>
            <details id="pilot-import-paste" class="pilot-import-paste">
              <summary>O pega el texto de la rutina</summary>
              <textarea id="pilot-import-text" rows="9" spellcheck="false" placeholder="Día 1 · Torso A&#10;Press banca 4x6-8 RPE 7/7,5/8/8,5 desc 3 min · Básico&#10;Remo con barra 4x8 RPE 8 desc 2 min&#10;&#10;Día 2 · Pierna&#10;Sentadilla 4x5 RPE 7/7,5/8/8,5 desc 3 min"></textarea>
              <button type="button" id="pilot-import-read">Leer texto</button>
            </details>
            <details class="pilot-import-format">
              <summary>Cómo escribir la rutina</summary>
              <ul>
                <li>Una tabla con las columnas <b>DÍA, EJERCICIO, TIPO, SERIES, REPS, RPE OBJETIVO, DESCANSO</b> y <b>NOTAS</b>. Solo EJERCICIO, SERIES y REPS son obligatorias; también valen PESO (kg) y RIR.</li>
                <li>En DÍA: «Día 1 · Torso A» en la primera fila de cada día. Las filas siguientes pueden quedar vacías.</li>
                <li>REPS: 8, 8-12, 12/lado, 30 s o AMRAP. RPE de 5 a 10, RIR de 0 a 5. DESCANSO: 90 s, 2 min o 1:30.</li>
                <li>Progresión: «7 / 7,5 / 8 / 8,5» son las semanas 1 a 4 (sirve en SERIES, REPS, RPE, RIR y PESO). Un solo valor se repite todo el mes.</li>
                <li>Sin tabla también sirve: un día por título y un ejercicio por línea, como «Press banca 4x6-8 RPE 7/7,5/8/8,5 desc 3 min».</li>
                <li>Un PDF debe tener texto (exportado desde Word o Google Docs, no una foto o escaneo).</li>
              </ul>
            </details>
            <p id="pilot-import-status" role="status"></p>
            <div id="pilot-import-preview" hidden>
              <ol id="pilot-import-days" class="pilot-import-days"></ol>
              <ul id="pilot-import-warnings" class="pilot-import-warnings"></ul>
              <p id="pilot-import-schedule" class="pilot-import-schedule"></p>
              <label>Semanas seguidas <select id="pilot-import-weeks"></select></label>
              <p id="pilot-import-range" class="pilot-import-range"></p>
              <div class="pilot-routine-actions">
                <button type="button" id="pilot-import-cancel" class="pilot-secondary">Descartar</button>
                <button type="button" id="pilot-import-save">Importar rutina</button>
              </div>
            </div>
          </section>
        </section>
        <section class="pilot-coach-empty pilot-roster" id="pilot-roster" aria-labelledby="pilot-roster-title">
          <div class="pilot-roster-head">
            <h3 id="pilot-roster-title">Tus clientes de un vistazo</h3>
            <p>Quién entrenó, cómo va su semana y hasta cuándo tiene rutina. Toca un nombre para ver sus registros.</p>
          </div>
          <div class="pilot-roster-scroll">
            <table class="pilot-roster-table">
              <thead><tr>
                <th scope="col">Cliente</th><th scope="col">Último entreno</th><th scope="col">Esta semana</th>
                <th scope="col">Va en</th><th scope="col">Rutina</th><th scope="col">Cómo se siente</th>
                <th scope="col" aria-label="Acciones"></th>
              </tr></thead>
              <tbody id="pilot-roster-rows"></tbody>
            </table>
          </div>
          <p id="pilot-roster-empty" class="pilot-roster-empty" hidden>Ningún cliente coincide con la búsqueda o el filtro.</p>
        </section>
        </div>
        <dialog id="pilot-quick" class="pilot-swap-dialog pilot-quick-dialog" aria-labelledby="pilot-quick-title"></dialog>
        <nav id="pilot-mobile-tabs" class="pilot-mobile-tabs" aria-label="Secciones del entrenador" hidden>
          <button type="button" data-tab="clients" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5"/><circle cx="17" cy="9" r="2.4"/><path d="M16.5 14c2.4.2 4 1.7 4.5 4.5"/></svg><span>Clientes</span></button>
          <button type="button" data-tab="news" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg><span>Novedades</span><b id="pilot-mobile-news-count" hidden></b></button>
          <button type="button" data-tab="invite" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="8" r="3.2"/><path d="M4 19c.6-3.2 3-5 6-5 1.4 0 2.6.4 3.6 1"/><path d="M18 13v6M15 16h6"/></svg><span>Añadir cliente</span></button>
        </nav>
      </section>
      <button type="button" id="pilot-auth-retry" hidden>Reintentar</button>
    </div>`;

  const heading = gate.querySelector('h1');
  const message = gate.querySelector('[role="status"]');
  const login = document.getElementById('pilot-login');
  const forgotPassword = document.getElementById('pilot-password-forgot');
  const addCancel = document.getElementById('pilot-add-cancel');
  let addingAccount = false;
  let viewing = null;
  const passwordRequest = document.getElementById('pilot-password-request');
  const passwordReset = document.getElementById('pilot-password-reset');
  const passwordUseCode = document.getElementById('pilot-password-use-code');
  const passwordCode = document.getElementById('pilot-password-code');
  const passwordBack = document.getElementById('pilot-password-back');
  const onboarding = document.getElementById('pilot-onboarding');
  const onboardingLogout = document.getElementById('pilot-onboarding-logout');
  const retry = document.getElementById('pilot-auth-retry');
  const acceptInvite = document.getElementById('pilot-invite-accept');
  const inviteBack = document.getElementById('pilot-invite-back');
  const coach = document.getElementById('pilot-coach');
  const coachInvite = document.getElementById('pilot-coach-invite');
  const coachLogout = document.getElementById('pilot-coach-logout');
  const coachPassword = document.getElementById('pilot-coach-password');
  const coachStatus = document.getElementById('pilot-coach-status');
  const coachRetry = document.getElementById('pilot-coach-retry');
  const clientList = document.getElementById('pilot-client-list');
  const inviteOpen = document.getElementById('pilot-invite-open');
  const inviteResult = document.getElementById('pilot-coach-link');
  const inviteMessage = document.getElementById('pilot-invite-message');
  const inviteCopyStatus = document.getElementById('pilot-invite-copy-status');
  const recoveryResult = document.getElementById('pilot-coach-recovery');
  const recoveryMessage = document.getElementById('pilot-recovery-message');
  const recoveryRecipient = document.getElementById('pilot-recovery-recipient');
  const recoveryCopyStatus = document.getElementById('pilot-recovery-copy-status');
  const clientsSummary = document.getElementById('pilot-clients-summary');
  const clientSearchTools = document.getElementById('pilot-client-search-tools');
  const clientSearch = document.getElementById('pilot-client-search');
  const clearClientSearch = document.getElementById('pilot-clear-client-search');
  const clientFilters = document.getElementById('pilot-client-filters');
  const clientFilterButtons = [...clientFilters.querySelectorAll('button')];
  const clientEmpty = document.getElementById('pilot-client-empty');
  const clientEmptyText = clientEmpty.querySelector('p');
  const overview = document.getElementById('pilot-overview');
  const overviewTime = document.getElementById('pilot-overview-time');
  const rosterRows = document.getElementById('pilot-roster-rows');
  const rosterEmpty = document.getElementById('pilot-roster-empty');
  const overviewTiles = Object.fromEntries([...overview.querySelectorAll('[data-overview]')].map(tile => [tile.dataset.overview, tile]));
  const clientSortSelect = document.getElementById('pilot-client-sort');
  const resetClientFilters = document.getElementById('pilot-reset-client-filters');
  const routineEditor = document.getElementById('pilot-coach-routine');
  const routineHeading = document.getElementById('pilot-routine-title');
  const routineClose = document.getElementById('pilot-routine-close');
  const routineSlot = document.getElementById('pilot-routine-slot');
  const routineStatus = document.getElementById('pilot-routine-status');
  const routineReload = document.getElementById('pilot-routine-reload');
  const routineForm = document.getElementById('pilot-routine-form');
  const routineExercises = document.getElementById('pilot-routine-exercises');
  const routineAdd = document.getElementById('pilot-routine-add');
  const routineSave = document.getElementById('pilot-routine-save');
  let routineClient;
  let routineTrigger;
  let routineLocation;
  let routineVersion;
  // Huella del día abierto: si solo cambiaron otros días del plan, el guardado sigue valiendo.
  let routineDay;
  let routineOriginal = [];
  let routineOriginalTitle = '';
  const routineDayType = document.getElementById('pilot-routine-daytype');
  const routineDayTitleLabel = document.getElementById('pilot-routine-daytitle-label');
  const routineDayTitle = document.getElementById('pilot-routine-daytitle');
  const routineSuggest = document.getElementById('pilot-routine-suggest');
  const routineSuggestHint = document.getElementById('pilot-routine-suggest-hint');
  const routineSuggestGroups = document.getElementById('pilot-routine-suggest-groups');
  const routineSuggestSearch = document.getElementById('pilot-routine-suggest-search');
  const routineSuggestNone = document.getElementById('pilot-routine-suggest-none');
  const routineExtraGroups = document.getElementById('pilot-routine-extra-groups');
  const scheduleDays = document.getElementById('pilot-schedule-days');
  const scheduleStatus = document.getElementById('pilot-schedule-status');
  const scheduleSave = document.getElementById('pilot-schedule-save');
  const unlockSelect = document.getElementById('pilot-unlock-months');
  const unlockStatus = document.getElementById('pilot-unlock-status');
  const routineLock = document.getElementById('pilot-routine-lock');
  let scheduleDraft = [];
  let scheduleBusy = false;
  let routineBusy = false;
  let routineSaving = false;

  const account = document.createElement('section');
  account.className = 'pilot-account';
  account.setAttribute('aria-labelledby', 'pilot-account-title');
  account.innerHTML = `
    <p class="drawer-group" id="pilot-account-title">Cuenta</p>
    <p id="pilot-account-email"></p>
    <div id="pilot-account-others" class="pilot-account-others" hidden></div>
    <p id="pilot-account-switch-status" class="pilot-menu-status" role="status"></p>
    <button type="button" id="pilot-client-password">Cambiar contraseña</button>
    <button type="button" id="pilot-client-logout">Cerrar sesión</button>`;
  // Dentro del menú, antes del enlace de ayuda, para que todo se desplace junto.
  const drawerScroll = document.querySelector('#drawer .drawer-scroll') || document.getElementById('drawer');
  drawerScroll.insertBefore(account, drawerScroll.querySelector('.drawer-help-link'));
  const logout = document.getElementById('pilot-client-logout');
  const clientPassword = document.getElementById('pilot-client-password');
  const passwordDialog = document.createElement('dialog');
  passwordDialog.id = 'pilot-password-dialog';
  passwordDialog.className = 'pilot-auth-card';
  passwordDialog.setAttribute('aria-labelledby', 'pilot-password-title');
  passwordDialog.innerHTML = `
    <h2 id="pilot-password-title">Cambiar contraseña</h2>
    <p id="pilot-password-status" role="status"></p>
    <form>
      <label>Contraseña actual <input name="currentPassword" type="password" autocomplete="current-password" maxlength="512" required autofocus></label>
      <label>Nueva contraseña <input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
      <label>Repite tu contraseña <input name="repeatPassword" type="password" autocomplete="new-password" minlength="12" maxlength="512" required></label>
      <div class="pilot-account-actions">
        <button type="submit">Guardar nueva contraseña</button>
        <button type="button" class="pilot-secondary">Cancelar</button>
      </div>
    </form>`;
  document.body.append(passwordDialog);
  const passwordChange = passwordDialog.querySelector('form');
  const passwordStatus = passwordDialog.querySelector('[role="status"]');
  const passwordCancel = passwordDialog.querySelector('button[type="button"]');
  // Códigos de recuperación del entrenador: se piden con la contraseña actual y se muestran una vez.
  const codesDialog = document.createElement('dialog');
  codesDialog.id = 'pilot-codes-dialog';
  codesDialog.className = 'pilot-auth-card';
  codesDialog.setAttribute('aria-labelledby', 'pilot-codes-title');
  codesDialog.innerHTML = `
    <h2 id="pilot-codes-title">Códigos de recuperación</h2>
    <p id="pilot-codes-note" role="status"></p>
    <form>
      <label>Contraseña actual <input name="currentPassword" type="password" autocomplete="current-password" maxlength="512" required autofocus></label>
      <div class="pilot-account-actions">
        <button type="submit">Crear códigos</button>
        <button type="button" class="pilot-secondary" data-close>Cancelar</button>
      </div>
    </form>
    <div class="pilot-codes-result" hidden>
      <ol class="pilot-codes-list" aria-label="Tus códigos de recuperación"></ol>
      <div class="pilot-account-actions">
        <button type="button" data-copy>Copiar códigos</button>
        <button type="button" class="pilot-secondary" data-download>Descargar</button>
      </div>
      <p class="pilot-share-status" role="status"></p>
      <button type="button" class="pilot-secondary" data-close>Listo, ya los guardé</button>
    </div>`;
  document.body.append(codesDialog);
  const codesForm = codesDialog.querySelector('form');
  const codesNote = document.getElementById('pilot-codes-note');
  const codesResult = codesDialog.querySelector('.pilot-codes-result');
  const codesList = codesDialog.querySelector('.pilot-codes-list');
  const codesCopyStatus = codesResult.querySelector('.pilot-share-status');
  const codesStatus = document.getElementById('pilot-codes-status');
  const codesOpen = document.getElementById('pilot-codes-open');
  let issuedCodes = [];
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
    addCancel.hidden = !(stage === 'login' && addingAccount);
    forgotPassword.hidden = stage === 'login' && addingAccount;
    passwordRequest.hidden = stage !== 'password-request';
    passwordReset.hidden = stage !== 'password-reset';
    passwordCode.hidden = stage !== 'password-code';
    passwordBack.hidden = !stage.startsWith('password-');
    passwordBack.textContent = user ? 'Volver a mi cuenta' : 'Volver al inicio de sesión';
    onboarding.hidden = stage !== 'onboarding';
    acceptInvite.hidden = stage !== 'invite';
    inviteBack.hidden = stage !== 'invite';
    inviteBack.textContent = user ? 'Volver a mi cuenta' : 'Ir al inicio de sesión';
    coach.hidden = stage !== 'coach';
    retry.hidden = stage !== 'error';
    heading.textContent = {
      onboarding: 'Un último paso',
      invite: 'Activa tu cuenta',
      'password-request': 'Recupera tu contraseña',
      'password-requested': 'Solicitud recibida',
      'password-reset': 'Crea una nueva contraseña',
      'password-code': 'Recupera tu cuenta',
      coach: 'Entrenador',
    }[stage] || 'Tu entrenamiento';
    message.textContent = text;
  }

  async function request(path, method = 'GET', body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (user && path !== 'login' && path !== 'invite/accept') headers['X-StrengthLab-Account'] = user.email;
    // Si la red se queda colgada, la llamada termina con error en vez de dejar el panel esperando.
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 25000);
    let response;
    try {
      const payload = body === undefined ? undefined : JSON.stringify(body);
      // El navegador puede terminar un guardado al ocultar o cerrar la pestaña.
      // Los planes grandes siguen usando fetch normal para no superar el cupo de keepalive.
      const keepalive = path === 'state' && method === 'PUT' &&
        new TextEncoder().encode(payload).byteLength <= 60 * 1024;
      response = await fetch('/api/' + path, {
        method,
        headers,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: timeout.signal,
        body: payload,
        keepalive,
      });
    } finally {
      clearTimeout(timer);
    }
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
    sessionCatalog = Array.isArray(payload.catalog) ? payload.catalog : [];
    schedulePhotoRefresh();
    sessionDaily = payload.daily || null;
    // La biblioteca propia nunca impide entrar.
    try {
      window.SLABCatalog?.add(sessionCatalog);
    } catch (error) {
      console.error('StrengthLab custom exercises not loaded', error?.name);
    }
    if (user?.role === 'coach') updateLibraryCount();
    confirmed.clear();
    for (const [key, entry] of Object.entries(payload.state || {})) confirmed.set(key, entry);
    document.getElementById('pilot-account-email').textContent = user.email;
    showCurrentRoute();
  }

  function readInvite() {
    return new URLSearchParams(location.hash.slice(1)).get('invitar');
  }

  // Nombre que el entrenador escribió al invitar (solo para saludar; no se envía al servidor).
  function inviteName() {
    const name = (new URLSearchParams(location.hash.slice(1)).get('nombre') || '').trim();
    return /^[\p{L}\p{M}\p{N} .'’-]{1,40}$/u.test(name) ? name : '';
  }

  function readRecovery() {
    return new URLSearchParams(location.hash.slice(1)).get('recuperar');
  }

  function clearAuthLink() {
    recoveryToken = null;
    inviteToken = null;
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  function revealApp() {
    appRevealed = true;
    if (inviteToken !== null || recoveryToken !== null) return;
    if (!viewing && (!user?.onboarded || user.role === 'coach')) return;
    gate.hidden = true;
    root.classList.remove('pilot-locked');
  }

  function keptAccountNote() {
    return user ? ' Tu cuenta ' + user.email + ' sigue abierta: vuelves a ella desde el menú, sin contraseña.' : '';
  }

  // Antes de usar un enlace con otra cuenta abierta: guarda lo pendiente de esa cuenta.
  async function readyToLeaveAccount() {
    if (!user) return true;
    if (coachEditing()) {
      message.textContent = 'Primero guarda los cambios de la rutina en tu cuenta de entrenador.';
      return false;
    }
    saveBeforeExit();
    await flush();
    return !pending.size || window.confirm('Hay cambios sin sincronizar en tu cuenta abierta. ¿Continuar y descartarlos?');
  }

  // El enlace ya dejó la nueva cuenta abierta: si había otra, la página se recarga en la nueva.
  function openLinkedAccount(payload) {
    clearAuthLink();
    if (user) {
      accountChanged(payload.user.email);
      lockAndReload('Abriendo ' + payload.user.email + '…');
      return;
    }
    adopt(payload);
    accountChanged(user.email);
  }

  function showCurrentRoute() {
    if (recoveryToken !== null) {
      root.classList.add('pilot-locked');
      // Con otra cuenta abierta no hace falta cerrarla: sigue abierta y se vuelve a ella desde el menú.
      show('password-reset', 'Elige una contraseña de al menos 12 caracteres.' + keptAccountNote());
      return;
    }
    if (inviteToken !== null) {
      root.classList.add('pilot-locked');
      show('invite', 'Renzo te invitó a StrengthLab. Crea una contraseña y entra a tu plan.' + keptAccountNote());
      const name = inviteName();
      if (name) heading.textContent = 'Hola, ' + name.split(' ')[0];
      updatePasswordHint();
      return;
    }
    if (!user) {
      let passwordChanged;
      try {
        passwordChanged = sessionStorage.getItem('strengthlab-password-changed');
        sessionStorage.removeItem('strengthlab-password-changed');
      } catch {}
      show('login', passwordChanged
        ? 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.'
        : 'Inicia sesión con la cuenta que te asignó Renzo.');
      return;
    }
    if (user.role === 'coach') {
      show('coach', 'Invita a tus clientes y gestiona su acceso al registro.');
      document.getElementById('pilot-coach-email').textContent = user.email;
      refreshClients();
      startNews();
      refreshCodesStatus();
      return;
    }
    if (!user.onboarded) {
      show('onboarding', '¿Cómo te llamas? Así te saludará la app y te reconocerá Renzo.');
      onboarding.elements.username.focus();
      return;
    }
    loadClientAccounts();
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

  async function revalidateSession(opened) {
    if (!user || checkingSession || document.visibilityState === 'hidden') return;
    const expected = user;
    checkingSession = true;
    try {
      const result = await request('session?check=1' + (opened === true ? '&opened=1' : ''));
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

  function lockAndReload(text = 'Cerrando la sesión…') {
    root.classList.add('pilot-locked');
    gate.hidden = false;
    pending.clear();
    confirmed.clear();
    conflicts.clear();
    hideIssuedInvite();
    hideIssuedRecovery();
    passwordDialog.close();
    passwordChange.reset();
    codesDialog.close();
    clientList.replaceChildren();
    saveBeforeExit = () => {};
    hasAppChanges = () => false;
    user = undefined;
    show('loading', text);
    window.location.reload();
  }

  accountChannel?.addEventListener('message', event => {
    if (user && event.data !== user.email) lockAndReload();
  });

  function bindPasswordVisibility(form) {
    const input = form.elements.password;
    const toggle = form.querySelector('.pilot-password-toggle');
    function setVisible(visible) {
      input.type = visible ? 'text' : 'password';
      toggle.textContent = visible ? 'Ocultar' : 'Mostrar';
      toggle.setAttribute('aria-pressed', String(visible));
    }
    toggle.addEventListener('click', () => {
      setVisible(input.type === 'password');
      input.focus();
    });
    return setVisible;
  }

  const showLoginPassword = bindPasswordVisibility(login);
  login.addEventListener('submit', async event => {
    event.preventDefault();
    const {email, password} = login.elements;
    const submit = login.querySelector('[type="submit"]');
    submit.disabled = true;
    showLoginPassword(false);
    try {
      const payload = await request('login', 'POST', {
        email: email.value.trim(), password: password.value, ...(addingAccount ? {add: true} : {}),
      });
      if (addingAccount) {
        accountChanged(payload.user.email);
        lockAndReload('Abriendo ' + payload.user.email + '…');
        return;
      }
      adopt(payload);
      accountChanged(user.email);
    } catch (error) {
      if (error.code === 'account_suspended') {
        message.textContent = 'Tu acceso está suspendido. Comunícate con Renzo.';
      } else if (error.code === 'login_limited') {
        message.textContent = 'Hubo demasiados intentos. Vuelve a probar en unos minutos.';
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

  forgotPassword.addEventListener('click', () => {
    login.elements.password.value = '';
    showLoginPassword(false);
    passwordRequest.elements.email.value = login.elements.email.value;
    show('password-request', 'Escribe el correo que usas para entrar a StrengthLab.');
    passwordRequest.elements.email.focus();
  });

  passwordRequest.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = passwordRequest.querySelector('button');
    if (submit.disabled) return;
    submit.disabled = true;
    passwordBack.disabled = true;
    try {
      await request('password/request', 'POST', {email: passwordRequest.elements.email.value.trim()});
      if (!passwordRequest.hidden) {
        show('password-requested', 'Si hay una cuenta activa con ese correo, Renzo verá la solicitud y podrá compartirte un enlace.');
      }
      passwordRequest.reset();
    } catch {
      if (!passwordRequest.hidden) message.textContent = 'No pudimos enviar la solicitud. Inténtalo de nuevo en unos minutos.';
    } finally {
      submit.disabled = false;
      passwordBack.disabled = false;
      if (!passwordBack.hidden && passwordRequest.hidden) passwordBack.focus();
    }
  });

  passwordReset.addEventListener('submit', async event => {
    event.preventDefault();
    const {password, repeatPassword} = passwordReset.elements;
    if (password.value !== repeatPassword.value) {
      message.textContent = 'Las contraseñas deben coincidir.';
      repeatPassword.focus();
      return;
    }
    const token = recoveryToken;
    const submit = passwordReset.querySelector('button');
    if (submit.disabled || token === null) return;
    submit.disabled = true;
    passwordBack.disabled = true;
    try {
      if (!await readyToLeaveAccount()) return;
      const payload = await request('password/reset', 'POST', {token, password: password.value});
      if (recoveryToken !== token) return;
      // Con la nueva contraseña ya queda dentro de su cuenta.
      openLinkedAccount(payload);
    } catch (error) {
      if (recoveryToken !== token) return;
      if (error.code === 'invalid_password_link') {
        clearAuthLink();
        show('login', 'Este enlace venció o ya fue usado. Solicita un enlace nuevo.');
        forgotPassword.focus();
      } else {
        message.textContent = error.code === 'invalid_password'
          ? 'Elige una contraseña de 12 a 512 caracteres.'
          : 'No pudimos guardar tu contraseña. Inténtalo de nuevo.';
      }
    } finally {
      passwordReset.reset();
      submit.disabled = false;
      passwordBack.disabled = false;
    }
  });

  passwordUseCode.addEventListener('click', () => {
    passwordCode.reset();
    passwordCode.elements.email.value = passwordRequest.elements.email.value;
    show('password-code', 'Escribe tu correo, uno de tus códigos de recuperación y tu nueva contraseña. Cada código sirve una sola vez.');
    (passwordCode.elements.email.value ? passwordCode.elements.code : passwordCode.elements.email).focus();
  });

  passwordCode.addEventListener('submit', async event => {
    event.preventDefault();
    const {email, code, password, repeatPassword} = passwordCode.elements;
    if (password.value !== repeatPassword.value) {
      message.textContent = 'Las contraseñas deben coincidir.';
      repeatPassword.focus();
      return;
    }
    const submit = passwordCode.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    passwordBack.disabled = true;
    const accountEmail = email.value.trim();
    try {
      const {remaining} = await request('password/recover', 'POST', {email: accountEmail, code: code.value, password: password.value});
      if (passwordCode.hidden) return;
      passwordCode.reset();
      const left = remaining === 0
        ? ' Ya usaste todos tus códigos: crea nuevos desde tu panel.'
        : remaining <= 2 ? ' Te ' + (remaining === 1 ? 'queda 1 código' : 'quedan ' + remaining + ' códigos') + ': crea nuevos desde tu panel.' : '';
      show('login', 'Contraseña actualizada. Inicia sesión con tu nueva contraseña.' + left);
      login.elements.email.value = accountEmail;
      login.elements.password.focus();
    } catch (error) {
      if (passwordCode.hidden) return;
      password.value = '';
      repeatPassword.value = '';
      if (error.code === 'invalid_recovery_code') {
        message.textContent = 'El correo o el código no coinciden. Revisa el código: cada uno sirve una sola vez.';
        code.focus();
      } else {
        message.textContent = error.code === 'invalid_password'
          ? 'Elige una contraseña de 12 a 512 caracteres.'
          : error.code === 'login_limited'
            ? 'Hubo demasiados intentos. Vuelve a probar en unos minutos.'
            : 'No pudimos guardar tu contraseña. Inténtalo de nuevo.';
      }
    } finally {
      submit.disabled = false;
      passwordBack.disabled = false;
    }
  });

  passwordBack.addEventListener('click', () => {
    if (recoveryToken !== null) clearAuthLink();
    passwordRequest.reset();
    passwordReset.reset();
    passwordCode.reset();
    showCurrentRoute();
    if (!login.hidden) login.elements.email.focus();
  });

  function openPasswordChange() {
    if (coachMenu.open) coachMenu.close();
    passwordChange.reset();
    passwordStatus.textContent = 'Usa una contraseña de al menos 12 caracteres. Tendrás que volver a iniciar sesión en tus dispositivos.';
    passwordDialog.showModal();
  }

  clientPassword.addEventListener('click', openPasswordChange);
  coachPassword.addEventListener('click', openPasswordChange);

  function renderCodesStatus({total, remaining}) {
    codesOpen.hidden = false;
    codesOpen.textContent = total ? 'Crear códigos nuevos' : 'Crear códigos de recuperación';
    codesOpen.classList.toggle('pilot-secondary', remaining > 2);
    codesStatus.classList.toggle('is-warning', remaining <= 2);
    // Sin códigos (o casi sin ellos), un punto en el botón del menú lo recuerda.
    document.getElementById('pilot-menu-dot').hidden = remaining > 2;
    document.getElementById('pilot-menu-open').setAttribute('aria-label', remaining > 2 ? 'Menú' : 'Menú: crea tus códigos de recuperación');
    codesStatus.textContent = !total
      ? 'Crea tus códigos de recuperación: te dejan entrar si olvidas tu contraseña.'
      : remaining === 0
        ? 'Ya usaste todos tus códigos de recuperación. Crea nuevos.'
        : 'Códigos de recuperación: te ' + (remaining === 1 ? 'queda 1' : 'quedan ' + remaining) + ' de ' + total + '.';
  }

  async function refreshCodesStatus() {
    try {
      renderCodesStatus(await request('coach/recovery-codes'));
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
    }
  }

  function showCodesForm() {
    issuedCodes = [];
    codesList.replaceChildren();
    codesCopyStatus.textContent = '';
    codesForm.reset();
    codesForm.hidden = false;
    codesResult.hidden = true;
    codesNote.textContent = 'Te sirven para entrar si olvidas tu contraseña: en el inicio de sesión toca «Olvidé mi contraseña». Se crean 8 códigos nuevos y los anteriores dejan de servir.';
  }

  codesOpen.addEventListener('click', () => {
    if (coachMenu.open) coachMenu.close();
    showCodesForm();
    codesDialog.showModal();
  });
  codesDialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.stopPropagation();
  });
  // Los códigos se muestran una sola vez: se cierra con «Listo», no por accidente.
  codesDialog.addEventListener('cancel', event => {
    if (!codesResult.hidden || codesForm.querySelector('[type="submit"]').disabled) event.preventDefault();
  });
  codesDialog.addEventListener('close', showCodesForm);
  codesDialog.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => {
    codesDialog.close();
    codesOpen.focus();
  }));

  codesForm.addEventListener('submit', async event => {
    event.preventDefault();
    const submit = codesForm.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    const {currentPassword} = codesForm.elements;
    try {
      const result = await request('coach/recovery-codes', 'POST', {currentPassword: currentPassword.value});
      if (!codesDialog.open) return;
      issuedCodes = result.codes;
      codesList.replaceChildren(...issuedCodes.map(code => {
        const item = document.createElement('li');
        item.textContent = code;
        return item;
      }));
      codesForm.hidden = true;
      codesResult.hidden = false;
      codesNote.textContent = 'Guárdalos ahora en tu gestor de contraseñas o en papel: no se vuelven a mostrar. Cada código sirve una sola vez.';
      codesResult.querySelector('[data-copy]').focus();
      renderCodesStatus(result);
    } catch (error) {
      if (isSessionChange(error) || error.code === 'password_changed') lockAndReload();
      else if (error.code === 'invalid_current_password') {
        codesNote.textContent = 'La contraseña actual no coincide.';
        currentPassword.focus();
      } else {
        codesNote.textContent = error.code === 'login_limited'
          ? 'Hubo demasiados intentos. Vuelve a probar en unos minutos.'
          : 'No pudimos crear los códigos. Inténtalo de nuevo.';
      }
    } finally {
      currentPassword.value = '';
      submit.disabled = false;
    }
  });

  function codesText() {
    return 'StrengthLab · códigos de recuperación del entrenador\n' +
      (user?.email ? 'Cuenta: ' + user.email + '\n' : '') +
      'Cada código sirve una sola vez. Úsalos en «Olvidé mi contraseña».\n\n' + issuedCodes.join('\n') + '\n';
  }

  codesResult.querySelector('[data-copy]').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(codesText());
      codesCopyStatus.textContent = 'Códigos copiados. Pégalos en tu gestor de contraseñas o en una nota segura.';
    } catch {
      codesCopyStatus.textContent = 'No pudimos copiarlos. Anótalos o usa «Descargar».';
    }
  });

  codesResult.querySelector('[data-download]').addEventListener('click', () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([codesText()], {type: 'text/plain;charset=utf-8'}));
    link.download = 'strengthlab-codigos-recuperacion.txt';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    codesCopyStatus.textContent = 'Archivo descargado. Guárdalo en un lugar seguro.';
  });
  passwordCancel.addEventListener('click', () => passwordDialog.close());
  passwordDialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.stopPropagation();
  });
  passwordDialog.addEventListener('cancel', event => {
    if (passwordCancel.disabled) event.preventDefault();
  });
  passwordDialog.addEventListener('close', () => passwordChange.reset());

  passwordChange.addEventListener('submit', async event => {
    event.preventDefault();
    const {currentPassword, password, repeatPassword} = passwordChange.elements;
    if (password.value !== repeatPassword.value) {
      passwordStatus.textContent = 'Las contraseñas deben coincidir.';
      repeatPassword.focus();
      return;
    }
    const submit = passwordChange.querySelector('[type="submit"]');
    if (submit.disabled) return;
    if (routineBusy || routineDirty()) {
      passwordStatus.textContent = 'Guarda los cambios en la rutina antes de cambiar la contraseña.';
      return;
    }
    submit.disabled = true;
    passwordCancel.disabled = true;
    try {
      saveBeforeExit();
      await flush();
      if (!user) return;
      if (pending.size) {
        passwordStatus.textContent = 'Sincroniza los cambios pendientes de tu registro antes de cambiar la contraseña.';
        return;
      }
      await request('password/change', 'POST', {currentPassword: currentPassword.value, password: password.value});
      try { sessionStorage.setItem('strengthlab-password-changed', '1'); } catch {}
      accountChanged(null);
      lockAndReload();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else if (error.code === 'invalid_current_password') {
        passwordStatus.textContent = 'La contraseña actual no coincide.';
        currentPassword.value = '';
        currentPassword.focus();
      } else {
        passwordStatus.textContent = error.code === 'invalid_password'
          ? 'Elige una contraseña de 12 a 512 caracteres.'
          : 'No pudimos cambiar tu contraseña. Inténtalo de nuevo.';
      }
    } finally {
      submit.disabled = false;
      passwordCancel.disabled = false;
    }
  });

  // Una sola contraseña, que se puede mostrar para revisarla antes de activar.
  const invitePassword = acceptInvite.elements.password;
  const showInvitePassword = bindPasswordVisibility(acceptInvite);
  const invitePasswordHint = document.getElementById('pilot-invite-hint');
  function updatePasswordHint() {
    const missing = 12 - invitePassword.value.length;
    invitePasswordHint.textContent = !invitePassword.value
      ? 'Mínimo 12 caracteres. Una frase corta es fácil de recordar.'
      : missing > 0 ? 'Te faltan ' + missing + (missing === 1 ? ' carácter.' : ' caracteres.') : 'Lista. Guárdala en un lugar seguro.';
    invitePasswordHint.classList.toggle('is-ready', missing <= 0);
  }
  invitePassword.addEventListener('input', updatePasswordHint);

  acceptInvite.addEventListener('submit', async event => {
    event.preventDefault();
    const password = invitePassword;
    const submit = acceptInvite.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      if (!await readyToLeaveAccount()) return;
      const payload = await request('invite/accept', 'POST', {token: inviteToken, password: password.value});
      openLinkedAccount(payload);
    } catch (error) {
      if (error.status === 400 || error.status === 404 || error.status === 409 || error.status === 410) {
        message.textContent = error.code === 'invalid_password'
          ? 'Elige una contraseña de 12 a 512 caracteres.'
          : 'Este enlace ya no está disponible. Pídele a Renzo una nueva invitación.';
      } else {
        message.textContent = 'No pudimos activar tu cuenta. Inténtalo de nuevo.';
      }
    } finally {
      password.value = '';
      showInvitePassword(false);
      updatePasswordHint();
      submit.disabled = false;
    }
  });

  inviteBack.addEventListener('click', () => {
    clearAuthLink();
    acceptInvite.reset();
    showCurrentRoute();
  });

  window.addEventListener('hashchange', () => {
    inviteToken = readInvite();
    recoveryToken = readRecovery();
    acceptInvite.reset();
    passwordReset.reset();
    showCurrentRoute();
  });

  const firstName = client => (client.username || '').trim().split(/\s+/)[0];

  // Mensaje listo para WhatsApp, para compartir o para copiar.
  function fillShare(prefix, message) {
    document.getElementById(prefix + '-message').value = message;
    document.getElementById(prefix + '-whatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(message);
    document.getElementById('pilot-share-' + prefix.replace('pilot-', '')).hidden = typeof navigator.share !== 'function';
  }

  function hideIssuedInvite() {
    issuedClientId = undefined;
    inviteMessage.value = '';
    inviteCopyStatus.textContent = '';
    inviteResult.hidden = true;
  }

  function showIssuedInvite(client, token) {
    const link = new URL(location.pathname, location.origin);
    const name = firstName(client);
    link.hash = new URLSearchParams(client.username ? {invitar: token, nombre: client.username} : {invitar: token}).toString();
    issuedClientId = client.id;
    document.getElementById('pilot-invite-ready').textContent = 'Invitación lista para ' + clientName(client);
    fillShare('pilot-invite', (name ? 'Hola ' + name + ', ' : 'Hola, ') +
      'te invito a StrengthLab para que sigas tu plan y registres tus entrenamientos.\n\n' +
      'Activa tu cuenta con este enlace (vence en 48 horas):\n' + link.href);
    document.getElementById('pilot-invite-here').href = link.href;
    inviteCopyStatus.textContent = '';
    inviteResult.hidden = false;
    document.getElementById('pilot-invite-ready').focus();
  }

  function hideIssuedRecovery() {
    recoveryClientId = undefined;
    recoveryMessage.value = '';
    recoveryRecipient.textContent = '';
    recoveryCopyStatus.textContent = '';
    recoveryResult.hidden = true;
  }

  function showIssuedRecovery(client, token) {
    const link = new URL(location.pathname, location.origin);
    const name = firstName(client);
    link.hash = new URLSearchParams({recuperar: token}).toString();
    recoveryClientId = client.id;
    recoveryRecipient.textContent = 'Enlace de recuperación para ' + clientName(client);
    document.getElementById('pilot-recovery-here').href = link.href;
    fillShare('pilot-recovery', (name ? 'Hola ' + name + ', ' : 'Hola, ') +
      'este es tu enlace para crear una nueva contraseña en StrengthLab (vence en 60 minutos):\n' + link.href);
    recoveryCopyStatus.textContent = '';
    recoveryResult.hidden = false;
    recoveryRecipient.focus();
  }

  function clientStatus(status) {
    return {
      active: 'Activo',
      suspended: 'Suspendido',
      invited: 'Invitación pendiente',
    }[status] || 'Estado sin confirmar';
  }

  const statusOrder = { active: 0, invited: 1, suspended: 2 };
  const clientName = client => client.alias || client.username || client.email;
  const searchText = text => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // Resumen de actividad por cliente (último entrenamiento y semana), pedido de a pocos.
  const clientActivity = new Map();
  let activityDay = '';
  let activityTicket = 0;
  let activityLoadedAt = 0;
  let listedClients = [];
  // Filtro y orden de la lista: se recuerdan en este dispositivo.
  const LIST_PREFS_KEY = 'slab-coach-list';
  const sortValues = ['name', 'recent', 'idle', 'week'];
  const filterValues = ['all', 'attention', 'active', 'invited', 'suspended'];
  const listPrefs = (() => {
    try {
      return JSON.parse(localStorage.getItem(LIST_PREFS_KEY)) || {};
    } catch {
      return {};
    }
  })();
  let clientFilter = filterValues.includes(listPrefs.filter) ? listPrefs.filter : 'all';
  let clientSort = sortValues.includes(listPrefs.sort) ? listPrefs.sort : 'name';
  clientSortSelect.value = clientSort;
  function saveListPrefs() {
    try {
      localStorage.setItem(LIST_PREFS_KEY, JSON.stringify({ filter: clientFilter, sort: clientSort }));
    } catch {
      // Sin almacenamiento (modo privado): la lista funciona igual, solo no se recuerda.
    }
  }

  // Avatar con las iniciales; el aro muestra cuánto lleva de la semana.
  function clientAvatar(client) {
    const avatar = document.createElement('span');
    avatar.className = 'pilot-client-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const initials = document.createElement('span');
    initials.textContent = clientName(client).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase();
    avatar.append(initials);
    return avatar;
  }

  function activityText(summary, today) {
    const since = summary.lastDate ? dayIndex(today) - dayIndex(summary.lastDate) : null;
    const week = summary.week.planned ? ' · ' + summary.week.done + ' de ' + summary.week.planned + ' esta semana' : '';
    if (!summary.logged) {
      return summary.due.planned
        ? { text: 'No registró ningún entrenamiento', short: 'No registró ningún entrenamiento', attention: true }
        : { text: 'Todavía no tiene entrenamientos', short: 'Todavía no tiene entrenamientos', attention: false };
    }
    // En la lista la semana va aparte («2/5»), así que ahí se usa el texto corto.
    const short = since === null ? summary.logged + (summary.logged === 1 ? ' entrenamiento registrado' : ' entrenamientos registrados')
      : since > 7 ? 'Sin entrenar hace ' + since + ' días'
      : 'Entrenó ' + (since <= 0 ? 'hoy' : since === 1 ? 'ayer' : 'hace ' + since + ' días');
    return { text: short + week, short, attention: since > 7 };
  }

  // Semana del plan (1 a 36) como la ve el cliente: «Mes 2 · Sem. 1».
  const planWeekLabel = week => 'Mes ' + Math.ceil(week / 4) + ' · Sem. ' + ((week - 1) % 4 + 1);

  // Hasta cuándo tiene rutina asignada frente a la semana en la que va.
  function routineState(summary) {
    const until = summary.assignedUntil ?? null;
    const now = summary.currentWeek ?? null;
    if (until === null) {
      return summary.lockedReady
        ? { text: 'Rutina lista en un mes bloqueado: desbloquéalo', level: 'alert' }
        : { text: 'Sin rutina asignada', level: 'alert' };
    }
    const left = now === null ? null : until - now;
    if (left !== null && left < 0) return { text: 'Su rutina terminó en ' + planWeekLabel(until), level: 'alert' };
    if (left === 0) {
      return { text: summary.lockedReady ? 'Rutina hasta esta semana: desbloquea el mes siguiente' : 'Rutina solo hasta esta semana', level: 'alert' };
    }
    if (left === 1) return { text: 'Rutina hasta ' + planWeekLabel(until) + ' · queda 1 semana', level: 'warn' };
    return { text: 'Rutina hasta ' + planWeekLabel(until), level: 'ok' };
  }

  // Última encuesta semanal: «Bien · 4,2» y, debajo, lo que salió bajo o la semana.
  const checkinWord = score => score >= 4.5 ? 'Muy bien' : score >= 3.5 ? 'Bien' : score >= 2.5 ? 'Normal' : score >= 1.5 ? 'Mal' : 'Muy mal';
  const scoreText = score => String(score).replace('.', ',');
  const checkinWeekFormat = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const checkinWeekText = week => checkinWeekFormat.format(Date.parse(week + 'T00:00:00Z'));
  function feelingState(checkin) {
    if (!checkin) return { text: 'Sin encuesta', detail: 'Aún no responde ninguna', level: '' };
    const when = checkin.thisWeek ? 'Esta semana' : 'Semana del ' + checkinWeekText(checkin.week);
    const text = checkin.score === null ? 'Dejó un comentario' : checkinWord(checkin.score) + ' · ' + scoreText(checkin.score);
    const level = checkin.score !== null && checkin.score < 2.5 ? 'alert' : checkin.low.length ? 'warn' : checkin.score >= 3.5 ? 'ok' : '';
    return { text, detail: checkin.low.length ? checkin.low.join(' · ') : when, level };
  }

  // Tabla de la derecha: una fila por cliente con lo importante, en el orden y filtro de la lista.
  function rosterCell(content, level) {
    const cell = document.createElement('td');
    if (content instanceof Node) cell.append(content);
    else cell.textContent = content;
    if (level) cell.dataset.level = level;
    return cell;
  }

  function renderRoster() {
    if (!rosterRows) return;
    const shown = new Set([...clientList.children].filter(item => !item.hidden).map(item => item.dataset.client));
    const clients = listedClients.filter(client => shown.has(client.id) && client.status !== 'suspended').sort(clientOrder);
    rosterEmpty.hidden = clients.length > 0 || !listedClients.length;
    rosterRows.replaceChildren(...clients.map(client => {
      const row = document.createElement('tr');
      row.dataset.status = client.status;
      const who = document.createElement('div');
      who.className = 'pilot-roster-who';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'pilot-roster-name';
      open.textContent = clientName(client);
      open.addEventListener('click', () => (client.status === 'active' ? openLog(client, open) : openPlan(client, open)));
      who.append(open);
      if (client.status === 'invited') {
        const note = document.createElement('small');
        note.textContent = 'Invitación pendiente';
        who.append(note);
      }
      row.append(rosterCell(who));

      const entry = clientActivity.get(client.id);
      const actions = document.createElement('div');
      actions.className = 'pilot-roster-actions';
      const action = (label, run) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'pilot-secondary';
        button.textContent = label;
        button.setAttribute('aria-label', label + ' de ' + clientName(client));
        button.addEventListener('click', () => run(button));
        return button;
      };
      actions.append(action('Ver rutina', button => openPlan(client, button)));

      if (client.status !== 'active') {
        row.append(rosterCell('—'), rosterCell('—'), rosterCell('Aún no empieza'),
          rosterCell('Asígnala antes de que active su cuenta', 'warn'), rosterCell('—'), rosterCell(actions));
        return row;
      }
      if (!entry || entry.failed) {
        const waiting = entry?.failed ? 'Sin datos' : '…';
        row.append(rosterCell(waiting), rosterCell(waiting), rosterCell(waiting), rosterCell(waiting), rosterCell(waiting), rosterCell(actions));
        return row;
      }
      const { summary, today } = entry;
      const since = summary.lastDate ? dayIndex(today) - dayIndex(summary.lastDate) : null;
      const last = document.createElement('div');
      last.className = 'pilot-roster-stack';
      last.append(since === null ? (summary.logged ? 'Sin fecha' : 'Nunca') : since <= 0 ? 'Hoy' : since === 1 ? 'Ayer' : 'Hace ' + since + ' días');
      if (summary.missedStreak >= 2) {
        const missed = document.createElement('small');
        missed.textContent = summary.missedStreak + ' sesiones seguidas sin registrar';
        last.append(missed);
      }
      const idle = since === null ? summary.due.planned > 0 : since > 7;
      row.append(rosterCell(last, idle || summary.missedStreak >= 2 ? 'alert' : since !== null && since <= 2 ? 'ok' : ''));

      const { done, planned } = summary.week;
      const week = document.createElement('div');
      week.className = 'pilot-roster-stack';
      week.append(planned ? done + ' de ' + planned : 'Sin sesiones');
      if (planned) {
        const bar = document.createElement('span');
        bar.className = 'pilot-roster-bar';
        bar.style.setProperty('--week', String(Math.min(1, done / planned)));
        bar.setAttribute('aria-hidden', 'true');
        bar.append(document.createElement('span'));
        week.append(bar);
      }
      // Debajo, el cumplimiento total: entrenamientos completos de los pautados hasta hoy.
      const due = summary.due.planned;
      const rate = due ? summary.due.done / due : null;
      if (rate !== null) {
        const total = document.createElement('small');
        total.textContent = 'Total ' + Math.round(rate * 100) + '% (' + summary.due.done + ' de ' + due + ')';
        week.append(total);
      }
      row.append(rosterCell(week, rate === null ? '' : rate >= .8 ? 'ok' : rate >= .5 ? 'warn' : 'alert'));
      row.append(rosterCell(summary.currentWeek ? planWeekLabel(summary.currentWeek) : 'Aún no empieza'));
      const routine = routineState(summary);
      const feeling = feelingState(summary.checkin);
      const mood = document.createElement('div');
      mood.className = 'pilot-roster-stack';
      mood.append(feeling.text);
      if (feeling.detail) {
        const detail = document.createElement('small');
        detail.textContent = feeling.detail;
        mood.append(detail);
      }
      row.append(rosterCell(routine.text, routine.level), rosterCell(mood, feeling.level), rosterCell(actions));
      return row;
    }));
  }

  function showActivity(clientId) {
    const item = clientList.querySelector('[data-client="' + CSS.escape(clientId) + '"]');
    const entry = clientActivity.get(clientId);
    if (item?.dataset.status !== 'active' || !entry) return;
    const line = item.querySelector('.pilot-client-activity');
    const avatar = item.querySelector('.pilot-client-avatar');
    const count = item.querySelector('.pilot-client-count');
    if (entry.failed) {
      line.textContent = 'No pudimos revisar su actividad';
      item.dataset.attention = 'false';
      count.hidden = true;
      return;
    }
    const { short, attention } = activityText(entry.summary, entry.today);
    const routine = routineState(entry.summary);
    line.textContent = short;
    line.dataset.level = attention ? 'warn' : '';
    // Sin rutina para lo que viene también es algo que revisar.
    item.dataset.attention = String(attention || routine.level === 'alert');
    // La rutina solo ocupa una línea cuando hay algo que hacer con ella.
    const plan = item.querySelector('.pilot-client-plan');
    plan.hidden = !['warn', 'alert'].includes(routine.level);
    plan.textContent = routine.text;
    plan.dataset.level = routine.level;
    // La semana: entrenamientos completos de los que tenía programados.
    const { done, planned } = entry.summary.week;
    count.hidden = !planned;
    if (planned) {
      count.textContent = done + '/' + planned;
      count.setAttribute('aria-label', done + ' de ' + planned + ' esta semana');
      count.dataset.full = String(done >= planned);
      avatar.style.setProperty('--week', String(Math.min(1, done / planned)));
    }
  }

  function storeActivity(clientId, entry) {
    clientActivity.set(clientId, entry);
    showActivity(clientId);
  }

  function rememberActivity(clientId, log) {
    storeActivity(clientId, { summary: log.summary, today: log.today });
    activityChanged();
  }

  // Después de cada cambio de actividad: el resumen de arriba, los filtros y el orden.
  function activityChanged() {
    renderOverview();
    filterClients();
    sortClients();
    renderRoster();
    renderCoachBar();
  }

  // La actividad de todos los clientes llega en una sola petición. Sin `force`, solo se
  // pide si falta la de alguno; lo que ya se sabía se queda si la petición falla.
  function loadActivity(force) {
    const today = isoDay(new Date());
    if (today !== activityDay) clientActivity.clear();
    activityDay = today;
    for (const client of listedClients) if (clientActivity.has(client.id)) showActivity(client.id);
    activityChanged();
    const active = listedClients.filter(client => client.status === 'active');
    if (!active.length || (!force && active.every(client => clientActivity.has(client.id)))) return;
    const ticket = ++activityTicket;
    request('coach/activity?' + new URLSearchParams({ today })).then(result => {
      if (ticket !== activityTicket || today !== activityDay) return;
      activityLoadedAt = Date.now();
      for (const client of listedClients) {
        if (client.status !== 'active') continue;
        const summary = result.activity?.[client.id];
        storeActivity(client.id, summary ? { summary, today: result.today } : { failed: true });
      }
      activityChanged();
    }, error => {
      if (ticket !== activityTicket) return;
      if (isSessionChange(error)) {
        lockAndReload();
        return;
      }
      for (const client of active) if (!clientActivity.has(client.id)) storeActivity(client.id, { failed: true });
      activityChanged();
    });
  }

  // Lunes de la semana de una fecha 'AAAA-MM-DD', como número de día.
  const weekStartOf = day => dayIndex(day) - (dayIndex(day) + 3) % 7;
  const plural = (count, one, many) => count + ' ' + (count === 1 ? one : many);
  function overviewTile(name, value, detail, meter) {
    const tile = overviewTiles[name];
    tile.querySelector('.pilot-overview-value').textContent = value;
    tile.querySelector('.pilot-overview-detail').textContent = detail;
    if (meter !== undefined) tile.querySelector('.pilot-overview-meter').style.setProperty('--week', String(meter));
  }

  // Resumen de todos los clientes: no depende de la búsqueda ni del filtro.
  function renderOverview() {
    overview.hidden = !listedClients.length;
    if (overview.hidden) return;
    const count = status => listedClients.filter(client => client.status === status).length;
    const active = listedClients.filter(client => client.status === 'active');
    const entries = active.map(client => clientActivity.get(client.id)).filter(entry => entry && !entry.failed);
    const known = entries.length === active.length;
    let trained = 0;
    let done = 0;
    let planned = 0;
    for (const { summary, today } of entries) {
      if (summary.lastDate && dayIndex(summary.lastDate) >= weekStartOf(today)) trained++;
      done += summary.week.done;
      planned += summary.week.planned;
    }
    const others = [count('invited') && plural(count('invited'), 'invitado', 'invitados'),
      count('suspended') && plural(count('suspended'), 'suspendido', 'suspendidos')].filter(Boolean);
    overviewTile('active', String(active.length), others.join(' · '));
    overviewTile('trained', known ? trained + ' de ' + active.length : '…', 'Desde el lunes');
    const review = [...clientList.children].filter(item => item.dataset.status === 'active' &&
      (item.dataset.attention === 'true' || item.dataset.recovery === 'true')).length;
    overviewTile('attention', known ? String(review) : '…', review ? 'Sin entrenar, sin rutina o con pedidos' : 'Todo al día');
    overviewTiles.attention.dataset.alert = String(known && review > 0);
    overviewTile('week', !known ? '…' : planned ? Math.round(done / planned * 100) + '%' : '—',
      planned ? done + ' de ' + plural(planned, 'entrenamiento', 'entrenamientos') : 'Sin rutina esta semana',
      planned ? Math.min(1, done / planned) : 0);
    overviewTiles.week.dataset.level = !planned ? '' : done / planned >= .8 ? 'high' : done / planned >= .5 ? 'mid' : 'low';
    for (const name of ['active', 'attention']) overviewTiles[name].setAttribute('aria-pressed', String(clientFilter === name));
    overviewTime.textContent = activityLoadedAt
      ? '· ' + new Date(activityLoadedAt).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : '';
  }

  // Días desde su último entrenamiento y cumplimiento de la semana, para ordenar.
  function activityValue(client, kind) {
    const entry = clientActivity.get(client.id);
    if (!entry || entry.failed) return null;
    if (kind === 'week') return entry.summary.week.planned ? entry.summary.week.done / entry.summary.week.planned : null;
    return entry.summary.lastDate ? dayIndex(entry.today) - dayIndex(entry.summary.lastDate) : null;
  }

  function clientOrder(a, b) {
    const byStatus = (statusOrder[a.status] ?? 3) - (statusOrder[b.status] ?? 3);
    const byName = clientName(a).localeCompare(clientName(b), 'es', { sensitivity: 'base' });
    if (byStatus || clientSort === 'name') return byStatus || byName;
    const x = activityValue(a, clientSort === 'week' ? 'week' : 'since');
    const y = activityValue(b, clientSort === 'week' ? 'week' : 'since');
    if (x === null || y === null) {
      if (x === y) return byName;
      // Con «más días sin entrenar», quien nunca entrenó va primero; en los demás, al final.
      return (x === null ? -1 : 1) * (clientSort === 'idle' ? 1 : -1);
    }
    return (clientSort === 'idle' ? y - x : x - y) || byName;
  }

  // Reordena las filas que ya están en la lista, sin volver a crearlas.
  function sortClients() {
    const items = new Map([...clientList.children].map(item => [item.dataset.client, item]));
    const wanted = listedClients.slice().sort(clientOrder).map(client => items.get(client.id)).filter(Boolean);
    if (wanted.every((item, index) => clientList.children[index] === item)) return;
    const focused = document.activeElement;
    clientList.append(...wanted);
    if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  }

  function setClientFilter(filter) {
    clientFilter = filterValues.includes(filter) ? filter : 'all';
    saveListPrefs();
    filterClients();
    renderOverview();
  }

  function filterClients() {
    const value = clientSearch.value.trim();
    const query = searchText(value);
    const counts = { all: 0, attention: 0, active: 0, invited: 0, suspended: 0 };
    let shown = 0;
    let reviewingActivity = false;
    for (const item of clientList.children) {
      const { status, search, attention, recovery } = item.dataset;
      const matches = search.includes(query);
      const needsReview = status === 'active' && (attention === 'true' || recovery === 'true');
      if (matches) {
        counts.all++;
        if (Object.hasOwn(counts, status)) counts[status]++;
        if (needsReview) counts.attention++;
        if (status === 'active' && attention === undefined) reviewingActivity = true;
      }
      const matchesFilter = clientFilter === 'all' || clientFilter === status ||
        (clientFilter === 'attention' && needsReview);
      const hidden = !matches || !matchesFilter;
      if (item.hidden !== hidden) item.hidden = hidden;
      if (!hidden) shown++;
    }

    for (const button of clientFilterButtons) {
      const filter = button.dataset.filter;
      const pressed = String(filter === clientFilter);
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
      const count = button.querySelector('.pilot-filter-count');
      const countText = String(counts[filter]);
      if (count.textContent !== countText) count.textContent = countText;
    }

    const hasClients = listedClients.length > 0;
    clientSearchTools.hidden = !hasClients;
    clientFilters.hidden = !hasClients;
    clearClientSearch.hidden = !clientSearch.value;
    const result = shown + (shown === 1 ? ' cliente' : ' clientes');
    const summary = !hasClients ? '' : shown === listedClients.length ? result : result + ' de ' + listedClients.length;
    if (clientsSummary.textContent !== summary) clientsSummary.textContent = summary;
    clientEmpty.hidden = !hasClients || shown > 0;
    if (!clientEmpty.hidden) {
      clientEmptyText.textContent = clientFilter === 'attention' && reviewingActivity ? 'Revisando la actividad…'
        : counts.all === 0 ? 'Ningún cliente coincide con «' + value + '».'
        : clientFilter === 'attention' ? 'No hay clientes que necesiten revisión.'
        : 'No hay clientes en este filtro.';
    }
    // La tabla de la derecha sigue la misma búsqueda y el mismo filtro.
    renderRoster();
  }

  function renderClients(clients) {
    listedClients = clients.slice().sort((a, b) => (statusOrder[a.status] ?? 3) - (statusOrder[b.status] ?? 3) ||
      clientName(a).localeCompare(clientName(b), 'es', { sensitivity: 'base' }));
    const rows = listedClients.map(client => {
      const item = document.createElement('li');
      item.className = 'pilot-client';
      item.dataset.client = client.id;
      item.dataset.status = client.status;
      item.dataset.search = searchText([clientName(client), client.username, client.email].filter(Boolean).join(' '));
      const part = (tag, className, text) => {
        const node = document.createElement(tag);
        node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
      };
      // Tocar la fila abre lo que más se usa: su rutina (o sus registros si está suspendido).
      const open = part('button', 'pilot-client-open');
      open.type = 'button';
      const identity = part('span', 'pilot-client-identity');
      identity.append(part('strong', '', clientName(client)), part('span', 'pilot-client-activity',
        client.status === 'invited' ? 'Aún no activa su cuenta' : client.status === 'suspended' ? 'Acceso suspendido' : 'Revisando su actividad…'));
      if (client.status === 'active') {
        const plan = part('span', 'pilot-client-plan');
        plan.hidden = true;
        identity.append(plan);
        if (client.passwordRequested) {
          item.dataset.recovery = 'true';
          identity.append(part('span', 'pilot-password-requested', 'Pidió recuperar su contraseña'));
        }
      }
      const call = callSoon(client.call);
      if (call && client.status !== 'suspended') identity.append(part('span', 'pilot-client-soon', call));
      const count = part('span', 'pilot-client-count');
      count.hidden = true;
      open.append(clientAvatar(client), identity, count);
      open.addEventListener('click', () => {
        listScroll = window.scrollY;
        if (client.status === 'suspended') openLog(client, open);
        else openPlan(client, open);
      });
      const more = part('button', 'pilot-client-more');
      more.type = 'button';
      more.setAttribute('aria-label', 'Más opciones de ' + clientName(client));
      more.setAttribute('aria-haspopup', 'dialog');
      more.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h.01M12 12h.01M19 12h.01"/></svg>';
      more.addEventListener('click', () => openClientSheet(client, open));
      item.append(open, more);
      return item;
    });
    clientList.replaceChildren(...rows);
    loadActivity(true);
  }

  /* ── Videollamada: si el servicio la incluye y cuándo es la próxima ── */
  const callRepeats = [[0, 'No se repite'], [7, 'Cada semana'], [14, 'Cada 2 semanas'], [28, 'Cada 4 semanas']];
  const coachZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || SLABCall.defaultZone;
  function callText(call) {
    if (!call.incluye) return { text: 'Sin videollamada', level: 'off' };
    const start = SLABCall.next(call, Date.now());
    if (start === null) return { text: 'Videollamada: falta la fecha', level: 'warn' };
    const day = new Date(start).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short', timeZone: coachZone() }).replace(',', '');
    return { text: 'Videollamada: ' + day + ', ' + SLABCall.clock(start, coachZone()), level: '' };
  }
  // En la lista solo aparece la videollamada que está por venir (hoy o mañana).
  function callSoon(call) {
    const start = call?.incluye ? SLABCall.next(call, Date.now()) : null;
    return start !== null && start - Date.now() < 48 * 3600000 ? callText(call).text : '';
  }

  /* ── Opciones de un cliente: una hoja con todo lo que no es rutina ni registros ── */
  const clientSheet = document.getElementById('pilot-client-sheet');
  const sheetIcons = {
    plan: 'M5 4h14v16H5zM8.5 9h7M8.5 13h7M8.5 17h4', log: 'M4 19V5M4 19h16M8 15l3.5-4 3 2.5L20 7',
    editor: 'm5 19 .8-3.8L16.5 4.5l3 3L8.8 18.2z', weekly: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M9 15l2 2 4-4',
    call: 'M4 7h11v10H4zM15 11l5-3v8l-5-3', view: 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2',
    alias: 'M4 12V5h7l9 9-7 7zM8 9h.01', key: 'M14 10a4 4 0 1 0-3.5 4L12 15.5h2V18h2.5v2.5H20V17l-6.5-6.5',
    link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1', access: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z',
  };
  function openClientSheet(client, trigger, note = '') {
    const inside = Boolean(openPanels().length);
    const part = (tag, className, text) => {
      const node = document.createElement(tag);
      node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const head = part('header', 'pilot-client-sheet-head');
    const who = part('div', 'pilot-client-sheet-who');
    const title = part('h2', '', clientName(client));
    title.id = 'pilot-client-sheet-title';
    title.tabIndex = -1;
    who.append(title);
    if (clientName(client) !== client.email) who.append(part('span', '', client.email));
    if (client.alias && client.username && client.alias !== client.username) who.append(part('span', '', 'En su app: ' + client.username));
    const close = part('button', 'pilot-menu-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Cerrar opciones');
    close.addEventListener('click', () => clientSheet.close());
    head.append(clientAvatar(client), who, close);

    const entry = clientActivity.get(client.id);
    const facts = part('p', 'pilot-client-sheet-facts');
    const status = part('span', 'pilot-client-status', clientStatus(client.status));
    status.dataset.status = client.status;
    facts.append(status, part('span', '', unlockedText(client.unlocked)));
    if (entry && !entry.failed) facts.append(part('span', '', routineState(entry.summary).text));

    const message = part('p', 'pilot-client-sheet-note', note);
    message.setAttribute('role', 'status');
    const list = part('div', 'pilot-client-sheet-list');
    // `keep` deja la hoja abierta: el formulario aparece debajo de la opción.
    const option = (icon, label, detail, run, { keep = false, danger = false } = {}) => {
      const button = part('button', 'pilot-client-option' + (danger ? ' is-danger' : ''));
      button.type = 'button';
      button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + sheetIcons[icon] + '"/></svg>';
      const text = part('span', '');
      text.append(part('strong', '', label));
      if (detail) text.append(part('small', '', detail));
      button.append(text);
      button.addEventListener('click', () => {
        if (keep) return run(button);
        clientSheet.close();
        run(trigger);
      });
      list.append(button);
    };
    // Los enlaces para enviar aparecen sobre la lista de clientes: primero se vuelve a ella.
    const fromList = run => button => { if (closePanels()) run(button); };
    const active = client.status === 'active';
    if (!inside) {
      if (client.status !== 'suspended') option('plan', 'Rutina', 'Su semana, día por día', button => openPlan(client, button));
      if (client.status !== 'invited') option('log', 'Registros', 'Lo que ha entrenado', button => openLog(client, button));
      if (client.status !== 'suspended') option('editor', 'Editar rutina', 'Asignar días, series y ejercicios', button => openRoutine(client, button));
    }
    if (active) option('weekly', 'Revisar semana', 'Aprobar la semana que viene', button => openWeekly(client, button));
    if (client.status === 'invited') option('link', 'Nuevo enlace de invitación', 'El anterior deja de funcionar', fromList(button => reissue(client, button)));
    if (client.status !== 'suspended') {
      const { text } = callText(client.call);
      option('call', 'Videollamada', text.replace(/^Videollamada: /, '').replace(/^./, letter => letter.toUpperCase()), button => editCall(client, button), { keep: true });
    }
    if (client.status !== 'invited') option('view', 'Ver su app', 'Como la ve en su teléfono, solo lectura', button => openRegistroView(client, button));
    option('alias', 'Cambiar alias', 'El nombre que ves tú', button => editAlias(client, button), { keep: true });
    if (active) {
      option('key', 'Enlace para nueva contraseña', client.passwordRequested ? 'Lo pidió: envíaselo' : 'Si no puede entrar',
        fromList(button => issueRecovery(client, button)));
    }
    if (client.status === 'suspended') option('access', 'Reactivar acceso', '', button => changeAccess(client, true, button));
    else option('access', 'Suspender acceso', 'Su registro se conserva', button => changeAccess(client, false, button), { danger: true });

    clientSheet.replaceChildren(head, facts, message, list);
    clientSheet.scrollTop = 0;
    if (!clientSheet.open) clientSheet.showModal();
    title.focus();
  }
  // Tocar fuera de la hoja la cierra.
  clientSheet.addEventListener('click', event => { if (event.target === clientSheet) clientSheet.close(); });
  // Después de guardar algo, la hoja sigue abierta con el dato nuevo y la confirmación.
  function refreshClientSheet(client, note) {
    if (clientSheet.open) openClientSheet(listedClients.find(item => item.id === client.id) || client, clientRow(client.id), note);
  }
  const clientRow = id => clientList.querySelector('[data-client="' + CSS.escape(id) + '"] .pilot-client-open');

  function editCall(client, trigger) {
    const opened = clientSheet.querySelector('.pilot-call-form');
    if (opened) {
      opened.remove();
      return;
    }
    const zone = coachZone();
    const start = SLABCall.next(client.call, Date.now());
    const saved = start === null ? '' : new Date(SLABCall.wall(start, zone)).toISOString();
    const form = document.createElement('form');
    form.className = 'pilot-alias-form pilot-call-form';
    form.innerHTML = `
      <label class="pilot-check"><input name="included" type="checkbox"> El servicio incluye videollamada</label>
      <div class="pilot-call-fields">
        <label>Próxima fecha <input name="date" type="date"></label>
        <label>Hora <input name="time" type="time"></label>
        <label>Se repite <select name="every"></select></label>
      </div>
      <p class="pilot-alias-hint">El cliente ve cuánto falta y, si activó los avisos, le llega uno el día antes y otro poco antes de empezar.</p>
      <p class="pilot-alias-status" role="status"></p>
      <div class="pilot-routine-actions"><button type="button" class="pilot-secondary">Cancelar</button><button type="submit">Guardar</button></div>`;
    const { included, date, time, every } = form.elements;
    const status = form.querySelector('.pilot-alias-status');
    const [cancel, save] = form.querySelectorAll('.pilot-routine-actions button');
    every.append(...callRepeats.map(([value, label]) => new Option(label, String(value))));
    included.checked = client.call.incluye;
    date.value = saved.slice(0, 10);
    time.value = saved.slice(11, 16);
    every.value = String(client.call.repite);
    const update = () => { form.querySelector('.pilot-call-fields').hidden = !included.checked; };
    included.addEventListener('change', update);
    update();
    clientSheet.querySelector('.pilot-alias-form')?.remove();
    trigger.after(form);
    included.focus();
    cancel.addEventListener('click', () => {
      form.remove();
      trigger.focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      const keep = included.checked;
      if (keep && Boolean(date.value) !== Boolean(time.value)) {
        status.textContent = 'Completa la fecha y la hora, o deja las dos vacías.';
        (date.value ? time : date).focus();
        return;
      }
      const next = { included: keep, date: keep && date.value ? date.value + 'T' + time.value : '', tz: zone, every: Number(every.value) };
      // Una fecha pasada solo sirve si se repite: cuenta desde ahí.
      if (next.date && SLABCall.next({ incluye: true, fecha: next.date, tz: zone, repite: next.every }, Date.now()) === null) {
        status.textContent = 'Esa fecha ya pasó. Elige una que venga.';
        date.focus();
        return;
      }
      save.disabled = true;
      cancel.disabled = true;
      status.textContent = '';
      try {
        const { client: updated } = await request('coach/call', 'PUT', { clientId: client.id, ...next });
        const note = clientName(updated) + ' · ' + callText(updated.call).text + '.';
        await refreshClients(note);
        refreshClientSheet(updated, note);
      } catch (error) {
        if (isSessionChange(error)) {
          lockAndReload();
          return;
        }
        status.textContent = 'No pudimos guardar la videollamada. Inténtalo de nuevo.';
      } finally {
        save.disabled = false;
        cancel.disabled = false;
      }
    });
  }

  // Alias del cliente: solo lo ve el entrenador (panel y avisos). Vacío vuelve al nombre que eligió el cliente.
  function editAlias(client, trigger) {
    const opened = clientSheet.querySelector('.pilot-alias-form');
    opened?.remove();
    if (opened?.elements.alias) return;
    const form = document.createElement('form');
    form.className = 'pilot-alias-form';
    const label = document.createElement('label');
    label.textContent = 'Alias (solo lo ves tú)';
    const input = document.createElement('input');
    input.name = 'alias';
    input.type = 'text';
    input.maxLength = 40;
    input.autocomplete = 'off';
    input.value = client.alias || client.username || '';
    label.append(input);
    const hint = document.createElement('p');
    hint.className = 'pilot-alias-hint';
    hint.textContent = client.username
      ? 'Déjalo vacío para volver a «' + client.username + '», el nombre que eligió.'
      : 'Déjalo vacío para ver su correo.';
    const status = document.createElement('p');
    status.className = 'pilot-alias-status';
    status.setAttribute('role', 'status');
    const actions = document.createElement('div');
    actions.className = 'pilot-routine-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pilot-secondary';
    cancel.textContent = 'Cancelar';
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = 'Guardar alias';
    actions.append(cancel, save);
    form.append(label, hint, status, actions);
    trigger.after(form);
    input.focus();
    input.select();
    cancel.addEventListener('click', () => {
      form.remove();
      trigger.focus();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      save.disabled = true;
      cancel.disabled = true;
      status.textContent = '';
      try {
        const {client: updated} = await request('coach/client-alias', 'PUT', {clientId: client.id, alias: input.value});
        const note = updated.alias
          ? 'Listo: ahora ves a ' + (updated.username || updated.email) + ' como «' + updated.alias + '».'
          : 'Listo: vuelves a ver el nombre que eligió ' + clientName(updated) + '.';
        await refreshClients(note);
        refreshClientSheet(updated, note);
        loadNews();
      } catch (error) {
        if (isSessionChange(error)) {
          lockAndReload();
          return;
        }
        status.textContent = error.code === 'invalid_alias'
          ? 'Usa de 2 a 40 caracteres: letras, números, espacios y signos simples como ( ) / , . -'
          : 'No pudimos guardar el alias. Inténtalo de nuevo.';
        input.focus();
      } finally {
        save.disabled = false;
        cancel.disabled = false;
      }
    });
  }

  /* ── Vista registro: la app de un cliente tal como él la ve, en solo lectura ── */
  const viewBanner = document.createElement('div');
  viewBanner.className = 'pilot-view-banner';
  viewBanner.hidden = true;
  viewBanner.innerHTML = '<p><span class="pilot-view-tag">Vista registro</span><span><strong></strong> · solo lectura, nada se guarda</span></p>' +
    '<button type="button">Volver al panel</button>';
  document.querySelector('header.topbar').before(viewBanner);

  async function openRegistroView(client, button) {
    if (viewing || !client) return;
    if (!routineEditor.hidden && (routineBusy || importBusy || !leaveRoutineEdits())) return;
    if (button) button.disabled = true;
    try {
      const data = await request('coach/client-state?' + new URLSearchParams({clientId: client.id}));
      if (user?.role !== 'coach' || viewing) return;
      viewing = {id: client.id, name: clientName(client)};
      if (coachMenu.open) coachMenu.close();
      show('loading', 'Abriendo la vista registro de ' + viewing.name + '…');
      pending.clear();
      confirmed.clear();
      for (const [key, entry] of Object.entries(data.state)) confirmed.set(key, entry);
      // La bienvenida es para el cliente: en la vista se entra directo a su registro.
      if (!confirmed.has('slab-welcome-seen')) confirmed.set('slab-welcome-seen', {value: '1', version: 0});
      root.classList.add('pilot-viewing');
      viewBanner.querySelector('strong').textContent = viewing.name;
      viewBanner.hidden = false;
      resolveAuth(data.client);
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else coachStatus.textContent = 'No pudimos abrir la vista registro de ' + clientName(client) + '. Inténtalo de nuevo.';
    } finally {
      if (button) button.disabled = false;
    }
  }

  // Volver al panel recarga la página: lo tocado en la vista se descarta y se abre la ficha del cliente.
  viewBanner.querySelector('button').addEventListener('click', () => {
    hasAppChanges = () => false;
    history.replaceState(null, '', location.pathname + location.search + '#registros=' + encodeURIComponent(viewing.id));
    show('loading', 'Volviendo al panel…');
    root.classList.add('pilot-locked');
    window.location.reload();
  });
  document.getElementById('pilot-log-view').addEventListener('click', event => openRegistroView(logClient, event.currentTarget));

  /* ── Menú del panel (hamburguesa) ── */
  const coachMenu = document.getElementById('pilot-coach-menu');
  const menuOpen = document.getElementById('pilot-menu-open');
  const menuOthers = document.getElementById('pilot-menu-others');
  const menuAccountsStatus = document.getElementById('pilot-menu-accounts-status');
  const menuViewList = document.getElementById('pilot-menu-view-list');
  const accountOthers = document.getElementById('pilot-account-others');
  const accountSwitchStatus = document.getElementById('pilot-account-switch-status');

  function renderMenuViewList() {
    const clients = listedClients.filter(client => client.status !== 'invited');
    if (!clients.length) {
      const empty = document.createElement('p');
      empty.className = 'pilot-menu-hint';
      empty.textContent = 'Aparecerán aquí cuando tus clientes activen su cuenta.';
      menuViewList.replaceChildren(empty);
      return;
    }
    menuViewList.replaceChildren(...clients.map(client => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pilot-menu-item pilot-menu-client';
      button.textContent = clientName(client);
      button.addEventListener('click', () => openRegistroView(client, button));
      return button;
    }));
  }

  menuOpen.addEventListener('click', () => {
    menuAccountsStatus.textContent = '';
    renderMenuViewList();
    loadCoachAccounts();
    updatePushState();
    coachMenu.showModal();
    document.getElementById('pilot-menu-close').focus();
  });
  document.getElementById('pilot-menu-close').addEventListener('click', () => coachMenu.close());
  coachMenu.addEventListener('click', event => {
    if (event.target === coachMenu) coachMenu.close();
  });
  coachMenu.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.stopPropagation();
  });
  coachMenu.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]') && !viewing && !addingAccount && user?.role === 'coach') menuOpen.focus();
  });

  /* ── Otras cuentas abiertas en este navegador ── */
  function renderOtherAccounts(container, others, status) {
    container.replaceChildren(...others.map(account => {
      const row = document.createElement('div');
      row.className = 'pilot-account-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pilot-menu-item pilot-account-switch';
      const name = document.createElement('strong');
      name.textContent = 'Cambiar a ' + (account.name || account.email);
      const about = document.createElement('small');
      about.textContent = (account.role === 'coach' ? 'Entrenador' : 'Cliente') + ' · ' + account.email;
      button.append(name, about);
      button.addEventListener('click', () => switchAccount(account.email, button, status));
      // Separar cuentas: cierra solo esa sesión en este dispositivo; la cuenta activa no cambia.
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'pilot-account-close';
      close.textContent = 'Cerrar';
      close.title = 'Cerrar la sesión de esta cuenta en este dispositivo';
      close.setAttribute('aria-label', 'Cerrar la sesión de ' + account.email + ' en este dispositivo');
      close.addEventListener('click', () => closeOtherAccount(account, close, container, status));
      row.append(button, close);
      return row;
    }));
    container.hidden = !others.length;
    // Con varias cuentas abiertas, el botón principal dice cuál cierra.
    const current = container === menuOthers ? coachLogout : logout;
    current.textContent = others.length ? 'Cerrar sesión de esta cuenta' : 'Cerrar sesión';
  }

  async function closeOtherAccount(account, button, container, status) {
    if (!window.confirm('¿Cerrar la sesión de ' + account.email + ' en este dispositivo? Para volver a entrar a esa cuenta necesitarás su contraseña.')) return;
    button.disabled = true;
    status.textContent = '';
    try {
      const {others} = await request('accounts', 'DELETE', {email: account.email});
      renderOtherAccounts(container, others, status);
      status.textContent = 'Listo: ' + account.email + ' ya no está abierta en este dispositivo.';
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else status.textContent = 'No pudimos cerrar esa sesión. Inténtalo de nuevo.';
    } finally {
      button.disabled = false;
    }
  }

  async function loadCoachAccounts() {
    try {
      const {others} = await request('accounts');
      if (user?.role === 'coach') renderOtherAccounts(menuOthers, others, menuAccountsStatus);
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
    }
  }

  async function loadClientAccounts() {
    try {
      const {others} = await request('accounts');
      if (user?.role === 'client') renderOtherAccounts(accountOthers, others, accountSwitchStatus);
    } catch {}
  }

  function coachEditing() {
    return user?.role === 'coach' && (routineBusy || importBusy || routineDirty());
  }

  async function switchAccount(email, button, status) {
    if (coachEditing()) {
      status.textContent = 'Guarda los cambios de la rutina antes de cambiar de cuenta.';
      return;
    }
    button.disabled = true;
    status.textContent = '';
    try {
      saveBeforeExit();
      await flush();
      if (pending.size && !window.confirm('Hay cambios sin sincronizar. ¿Quieres cambiar de cuenta y descartarlos?')) return;
      await request('accounts', 'POST', {email});
      await clearWorkoutNotice();
      accountChanged(email);
      lockAndReload('Cambiando de cuenta…');
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else {
        status.textContent = error.code === 'account_not_open'
          ? 'Esa cuenta ya no tiene la sesión abierta. Usa «Añadir otra cuenta» para entrar de nuevo.'
          : 'No pudimos cambiar de cuenta. Inténtalo de nuevo.';
        if (user?.role === 'coach') loadCoachAccounts();
        else loadClientAccounts();
      }
    } finally {
      button.disabled = false;
    }
  }

  document.getElementById('pilot-menu-add').addEventListener('click', () => {
    if (coachEditing()) {
      menuAccountsStatus.textContent = 'Guarda los cambios de la rutina antes de añadir otra cuenta.';
      return;
    }
    addingAccount = true;
    coachMenu.close();
    login.reset();
    show('login', 'Inicia sesión con la otra cuenta. La de ' + user.email +
      ' queda abierta: vuelves a ella desde el menú, sin contraseña.');
    heading.textContent = 'Añadir otra cuenta';
    login.elements.email.focus();
  });
  addCancel.addEventListener('click', () => {
    addingAccount = false;
    login.reset();
    showCurrentRoute();
    menuOpen.focus();
  });

  /* La lista de clientes y las novedades quedan a un toque en pantallas pequeñas. */
  const coachSections = document.getElementById('pilot-coach-sections');
  const clientsSection = document.getElementById('pilot-clients');
  const clientsSectionButton = document.getElementById('pilot-section-clients');
  const newsSectionButton = document.getElementById('pilot-section-news');
  const newsSectionCount = document.getElementById('pilot-section-news-count');
  const coachMain = coach.querySelector('.pilot-coach-main');
  const newsSection = document.getElementById('pilot-news');
  const wideCoach = window.matchMedia('(min-width: 1000px)');
  let coachSection = 'clients';
  function renderCoachSections() {
    const wide = wideCoach.matches;
    // En el modo iPhone la barra de abajo reemplaza a este selector.
    coachSections.hidden = wide || coach.dataset.layout === 'simple';
    clientsSection.hidden = !wide && coachSection !== 'clients';
    newsSection.hidden = !wide && coachSection !== 'news';
    clientsSectionButton.setAttribute('aria-pressed', String(coachSection === 'clients'));
    newsSectionButton.setAttribute('aria-pressed', String(coachSection === 'news'));
  }
  function placeNews() {
    // En pantallas anchas la lista queda a la izquierda y, a la derecha: resumen, tabla y novedades.
    if (wideCoach.matches) {
      coachMain.prepend(overview);
      coachMain.append(newsSection);
    } else {
      clientSearchTools.before(overview);
      coachSections.after(newsSection);
    }
    renderCoachSections();
  }
  clientsSectionButton.addEventListener('click', () => {
    coachSection = 'clients';
    renderCoachSections();
  });
  newsSectionButton.addEventListener('click', () => {
    coachSection = 'news';
    renderCoachSections();
    markNewsSeen(newsLatest);
  });
  wideCoach.addEventListener('change', () => {
    placeNews();
    applyCoachLayout();
    markNewsSeen(newsLatest);
  });

  /* ── Modo iPhone (simple) en el teléfono; modo computador (completo) en pantallas grandes ── */
  const layoutKey = 'slab-coach-layout';
  const mobileTabs = document.getElementById('pilot-mobile-tabs');
  const mobileNewsCount = document.getElementById('pilot-mobile-news-count');
  const layoutChoice = document.getElementById('pilot-layout-choice');
  const readLayout = () => {
    try { return localStorage.getItem(layoutKey) === 'full' ? 'full' : 'simple'; } catch { return 'simple'; }
  };
  const simpleCoach = () => !wideCoach.matches && readLayout() === 'simple';
  function applyCoachLayout() {
    const simple = simpleCoach();
    // Esos dos filtros solo existen en el modo completo.
    if (simple && ['active', 'suspended'].includes(clientFilter)) setClientFilter('all');
    coach.dataset.layout = simple ? 'simple' : 'full';
    document.documentElement.classList.toggle('pilot-coach-simple', simple);
    mobileTabs.hidden = !simple;
    for (const button of layoutChoice.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.layout === readLayout()));
    renderCoachSections();
    renderMobileTabs();
  }
  const openPanels = () => ['pilot-coach-plan', 'pilot-coach-log', 'pilot-coach-routine'].filter(id => !document.getElementById(id).hidden);
  function renderMobileTabs(active) {
    const tab = active || (openPanels().length ? 'clients' : !coachInvite.hidden ? 'invite' : coachSection === 'news' ? 'news' : 'clients');
    for (const button of mobileTabs.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    }
    coach.dataset.tab = tab;
    renderCoachBar();
  }

  /* ── Cabecera: la sección en la que estás o, con un cliente abierto, su nombre y sus tres pantallas ── */
  const coachBar = coach.querySelector('.pilot-coach-bar');
  const barHeading = document.getElementById('pilot-bar-heading');
  const barSub = document.getElementById('pilot-bar-sub');
  const clientBack = document.getElementById('pilot-client-back');
  const clientOptions = document.getElementById('pilot-client-options');
  const clientNav = document.getElementById('pilot-client-nav');
  function openedClient() {
    const id = openPanels()[0];
    if (!id) return null;
    const [view, client] = id === 'pilot-coach-plan' ? ['plan', plan.client] : id === 'pilot-coach-log' ? ['log', logClient] : ['editor', routineClient];
    return client ? { view, client: listedClients.find(item => item.id === client.id) || client } : null;
  }
  function renderCoachBar() {
    const opened = openedClient();
    coachBar.dataset.client = String(Boolean(opened));
    for (const node of [clientBack, clientOptions, clientNav]) node.hidden = !opened;
    document.getElementById('pilot-menu-open').hidden = Boolean(opened);
    if (opened) {
      const { client, view } = opened;
      const entry = clientActivity.get(client.id);
      barHeading.textContent = clientName(client);
      barSub.textContent = entry && !entry.failed ? activityText(entry.summary, entry.today).text : client.status === 'active' ? '' : clientStatus(client.status);
      for (const button of clientNav.children) {
        const { view: target } = button.dataset;
        button.hidden = (target === 'log' && client.status === 'invited') || (target !== 'log' && client.status === 'suspended');
        button.setAttribute('aria-pressed', String(target === view));
      }
    } else {
      const tab = wideCoach.matches ? 'clients' : coach.dataset.tab;
      const review = [...clientList.children].filter(item => item.dataset.status === 'active' &&
        (item.dataset.attention === 'true' || item.dataset.recovery === 'true')).length;
      barHeading.textContent = tab === 'news' ? 'Novedades' : tab === 'invite' ? 'Añadir cliente' : 'Clientes';
      barSub.textContent = tab !== 'clients' || !listedClients.length ? ''
        : plural(listedClients.length, 'cliente', 'clientes') + (review ? ' · ' + review + ' por revisar' : '');
    }
    barSub.hidden = !barSub.textContent;
  }
  let listScroll = 0;
  clientBack.addEventListener('click', () => {
    if (closePanels()) window.scrollTo({ top: listScroll });
  });
  clientOptions.addEventListener('click', () => {
    const opened = openedClient();
    if (opened) openClientSheet(opened.client, clientRow(opened.client.id));
  });
  clientNav.addEventListener('click', event => {
    const target = event.target.closest('button[data-view]')?.dataset.view;
    const opened = openedClient();
    if (!target || !opened || target === opened.view) return;
    const { client, view } = opened;
    const row = clientRow(client.id);
    // Entre Rutina y Editar se mantiene la semana que estabas viendo.
    if (target === 'log') openLog(client, row);
    else if (target === 'plan') openPlan(client, row, view === 'editor' ? routineLocationValues() : undefined);
    else openRoutine(client, row, view === 'plan' ? planEditSlot() : undefined);
    if (openedClient()?.view === target) window.scrollTo({ top: 0 });
  });
  // Volver a la lista: cierra lo que esté abierto (el editor pregunta si hay cambios sin guardar).
  function closePanels() {
    for (const id of openPanels()) {
      const close = { 'pilot-coach-plan': 'pilot-plan-close', 'pilot-coach-log': 'pilot-log-close', 'pilot-coach-routine': 'pilot-routine-close' }[id];
      document.getElementById(close).click();
    }
    return !openPanels().length;
  }
  mobileTabs.addEventListener('click', event => {
    const button = event.target.closest('button[data-tab]');
    if (!button || !closePanels()) return;
    const tab = button.dataset.tab;
    coachSection = tab === 'news' ? 'news' : 'clients';
    if (tab !== 'invite' && !coachInvite.hidden) document.getElementById('pilot-invite-cancel').click();
    renderCoachSections();
    renderMobileTabs(tab);
    window.scrollTo({ top: 0 });
    if (tab === 'news') markNewsSeen(newsLatest);
    if (tab === 'invite') {
      if (coachInvite.hidden) inviteOpen.click();
      coachInvite.scrollIntoView({ block: 'start' });
      coachInvite.querySelector('input')?.focus();
    }
  });
  layoutChoice.addEventListener('click', event => {
    const button = event.target.closest('button[data-layout]');
    if (!button) return;
    try { localStorage.setItem(layoutKey, button.dataset.layout); } catch {}
    applyCoachLayout();
  });
  // Al abrir o cerrar un cliente, la pestaña «Clientes» queda marcada.
  const tabWatch = new MutationObserver(() => renderMobileTabs());
  tabWatch.observe(coachMain, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  tabWatch.observe(coachInvite, { attributes: true, attributeFilter: ['hidden'] });
  placeNews();
  applyCoachLayout();

  function routineRows() {
    return Array.from(routineExercises.children, row => {
      const value = key => row.querySelector('[name="' + key + '"]').value.trim();
      const exercise = {
        name: value('name'),
        sets: Number(value('sets')),
        reps: value('reps'),
        weight: value('weight'),
        rpe: value('rpe'),
        effort: value('effort'),
        rest: value('rest'),
        note: value('note'),
        tipo: value('tipo'),
        rir: value('rir'),
      };
      if (row.dataset.cardio === 'time' && value('intensity')) exercise.intensity = value('intensity');
      if (row.querySelector('[name="detail"]').checked) {
        exercise.series = setRows(row).slice(0, exercise.sets).map(set => {
          const field = key => set.querySelector('[name="' + key + '"]').value.trim();
          return { reps: field('setReps'), weight: field('setWeight'), rpe: field('setRpe'), type: field('setType'), note: field('setNote') };
        });
        const first = exercise.series[0] || { reps: '', weight: '', rpe: '', type: '' };
        Object.assign(exercise, { reps: first.reps, weight: first.weight, rpe: first.rpe });
      }
      return exercise;
    });
  }

  function routineDirty() {
    return !routineForm.hidden && (JSON.stringify(routineRows()) !== JSON.stringify(routineOriginal) ||
      currentDayTitle() !== routineOriginalTitle);
  }

  /* ── Tipo de día y ejercicios sugeridos del catálogo ── */
  const plainText = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const legFront = new Set(['squat', 'splitSquat', 'stepUp', 'sumoSquat', 'legExtension', 'hipAdduction', 'calfRaise']);
  const legBack = new Set(['deadlift', 'romanianDeadlift', 'backExtension', 'legCurl', 'hipThrust', 'kickback', 'hipAbduction']);
  const upperGroups = ['Espalda', 'Bíceps', 'Pecho', 'Tríceps', 'Hombros'];
  const dayTypes = {
    'Jalón': ex => ['Espalda', 'Bíceps'].includes(ex.musculo) || ex.profile === 'facePull',
    'Empuje': ex => ['Pecho', 'Tríceps'].includes(ex.musculo) || (ex.musculo === 'Hombros' && ex.profile !== 'facePull'),
    'Brazos': ex => ['Bíceps', 'Tríceps'].includes(ex.musculo),
    'Pierna completa': ex => ['Pierna', 'Glúteos'].includes(ex.musculo) || ex.profile === 'deadlift',
    'Pierna anterior': ex => legFront.has(ex.profile),
    'Pierna posterior': ex => legBack.has(ex.profile),
    'Torso': ex => upperGroups.includes(ex.musculo),
    'Core': ex => ex.musculo === 'Core',
    'Cardio': ex => ex.musculo === 'Cardio',
    'Pecho': ex => ex.musculo === 'Pecho',
    'Hombros': ex => ex.musculo === 'Hombros',
    'Cuerpo completo': () => true,
  };
  const groupOrder = ['Espalda', 'Pecho', 'Hombros', 'Bíceps', 'Tríceps', 'Pierna', 'Glúteos', 'Core', 'Cuerpo completo'];
  // Cardio por tiempo o ejercicio por series: la regla es la misma que usa la app del cliente (assets/cardio.js).
  const cardio = window.SLABCardio;
  const groupOf = name => (window.SLAB_CATALOG?.exercises || []).find(ex => plainText(ex.nombre) === plainText(name))?.musculo || '';
  const isCardio = exercise => cardio.is(exercise.name, exercise.tipo || groupOf(exercise.name));
  const isTimed = exercise => cardio.timedTarget(exercise, groupOf(exercise.name));
  const cardioGoal = exercise => [cardio.minutesText(cardio.minutes(exercise.reps)), exercise.intensity || '',
    exercise.rpe ? (exercise.effort || 'rpe').toUpperCase() + ' ' + String(exercise.rpe).replace('.', ',') : ''].filter(Boolean).join(' · ');
  // Core y abdomen: los del catálogo más algunos de peso corporal. Cardio: por tiempo.
  const extraCore = ['Plancha lateral', 'Rueda abdominal', 'Dead bug', 'Crunch en el suelo'];
  const cardioByMode = {
    gimnasio: ['Bicicleta estática', 'Caminata inclinada en cinta', 'Trote en cinta', 'Elíptica', 'Remo ergómetro', 'Escaladora'],
    casa: ['Caminata', 'Trote', 'Saltar la cuerda', 'Jumping jacks'],
  };

  // Un nombre propio ("Pierna B", "Torso A", "Push") también trae sugerencias.
  function dayTypeOf(title) {
    const text = plainText(title);
    if (!text) return null;
    const exact = Object.keys(dayTypes).find(name => plainText(name) === text);
    if (exact) return exact;
    if (/ANTERIOR|CUADRICEP/.test(text)) return 'Pierna anterior';
    if (/POSTERIOR|ISQUIO|FEMORAL|GLUTEO/.test(text)) return 'Pierna posterior';
    if (/PIERNA|INFERIOR|\bLEGS?\b/.test(text)) return 'Pierna completa';
    if (/JALON|TIRON|ESPALDA|\bPULL\b/.test(text)) return 'Jalón';
    if (/EMPUJE|PECHO|HOMBRO|\bPUSH\b/.test(text)) return 'Empuje';
    if (/BRAZO|BICEP|TRICEP|\bARMS?\b/.test(text)) return 'Brazos';
    if (/TORSO|SUPERIOR|\bUPPER\b/.test(text)) return 'Torso';
    if (/CUERPO COMPLETO|FULL/.test(text)) return 'Cuerpo completo';
    return null;
  }

  // La foto que ve el cliente de cada ejercicio (la misma búsqueda de la app, con sus alias).
  function photoFor(name) {
    const catalog = window.SLAB_CATALOG;
    if (!name || !catalog) return '';
    if (typeof catalog.photoFor === 'function') return catalog.photoFor(name) || '';
    return catalog.exercises.find(ex => plainText(ex.nombre) === plainText(name))?.photo || '';
  }
  function photoNode(name, className) {
    const src = photoFor(name);
    if (!src) return null;
    const image = document.createElement('img');
    image.className = className;
    image.src = src;
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    return image;
  }

  // Mismo criterio que la app del cliente: en casa solo los ejercicios de la lista de casa.
  function catalogFor(mode) {
    const catalog = window.SLAB_CATALOG;
    if (!catalog) return [];
    return catalog.exercises.filter(ex => mode === 'casa' ? catalog.home.includes(ex.nombre) : !ex.homeOnly);
  }

  function currentDayTitle() {
    return (routineDayType.value === 'otro' ? routineDayTitle.value : routineDayType.value).replace(/\s+/g, ' ').trim();
  }

  function showDayTitle(title) {
    const preset = Array.from(routineDayType.options)
      .find(option => option.value && option.value !== 'otro' && plainText(option.value) === plainText(title));
    routineDayType.value = !title ? '' : preset ? preset.value : 'otro';
    routineDayTitle.value = !title || preset ? '' : title;
    routineDayTitleLabel.hidden = routineDayType.value !== 'otro';
    renderSuggestions();
  }

  function rowNamed(name) {
    return Array.from(routineExercises.children)
      .find(row => plainText(row.querySelector('[name="name"]').value) === plainText(name));
  }

  function suggestionGroup(label, names, kind) {
    const box = document.createElement('div');
    box.className = 'pilot-suggest-group';
    const title = document.createElement('p');
    title.className = 'pilot-suggest-label';
    title.textContent = label;
    const chips = document.createElement('div');
    chips.className = 'pilot-suggest-chips';
    chips.append(...names.map(name => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'pilot-suggest-chip';
      chip.dataset.name = name;
      chip.dataset.search = plainText(name);
      if (kind) chip.dataset.kind = kind;
      const photo = photoNode(name, 'pilot-suggest-photo');
      if (photo) chip.append(photo);
      chip.append(document.createTextNode(name));
      return chip;
    }));
    box.append(title, chips);
    return box;
  }

  function renderExtras(mode) {
    const core = catalogFor(mode).filter(ex => ex.musculo === 'Core').map(ex => ex.nombre);
    for (const name of extraCore) if (!core.includes(name)) core.push(name);
    routineExtraGroups.replaceChildren(
      suggestionGroup('Core y abdomen', core),
      suggestionGroup('Cardio', cardioByMode[mode], 'cardio'));
  }

  function updateSuggestionState() {
    const assigned = new Set(Array.from(routineExercises.querySelectorAll('[name="name"]'), input => plainText(input.value)));
    const cover = document.getElementById('pilot-routine-cover');
    if (cover && window.SLABRegistro) {
      const picked = (window.SLAB_CATALOG?.exercises || []).filter(ex => assigned.has(plainText(ex.nombre)));
      SLABRegistro.setDayCover(cover, SLABRegistro.dayCover(currentDayTitle(), picked));
    }
    for (const chip of routineForm.querySelectorAll('.pilot-suggest-chip')) {
      const pressed = String(assigned.has(plainText(chip.dataset.name)));
      if (chip.getAttribute('aria-pressed') !== pressed) chip.setAttribute('aria-pressed', pressed);
    }
  }

  // Siempre todo el catálogo: arriba lo que calza con el tipo de día y abajo cada grupo muscular.
  function renderSuggestions() {
    const type = dayTypeOf(currentDayTitle());
    const mode = routineLocation?.mode === 'casa' ? 'casa' : 'gimnasio';
    const all = catalogFor(mode);
    const matched = type ? all.filter(dayTypes[type]) : [];
    routineSuggest.hidden = !all.length;
    routineSuggestHint.textContent = (matched.length
      ? 'Arriba, los sugeridos para ' + type.toLowerCase() + '; abajo, todos los ejercicios de ' + mode + '.'
      : 'Todos los ejercicios de ' + mode + ', por grupo muscular.') + ' Toca uno para añadirlo.';
    // El peso muerto figura en Espalda, pero en un día de pierna se muestra con Pierna.
    const groupOf = ex => ex.profile === 'deadlift' && type?.startsWith('Pierna') ? 'Pierna' : ex.musculo;
    const groups = [...groupOrder, ...new Set(all.map(ex => ex.musculo).filter(group => !groupOrder.includes(group)))];
    const nodes = [];
    if (matched.length) {
      const picked = suggestionGroup('Sugeridos para ' + type.toLowerCase(), matched.map(ex => ex.nombre));
      picked.classList.add('is-picked');
      nodes.push(picked);
    }
    for (const group of groups) {
      const items = all.filter(ex => groupOf(ex) === group);
      if (!items.length) continue;
      const box = document.createElement('details');
      box.className = 'pilot-suggest-fold';
      box.dataset.group = group;
      const summary = document.createElement('summary');
      summary.textContent = group + ' (' + items.length + ')';
      box.append(summary, suggestionGroup(group, items.map(ex => ex.nombre)));
      nodes.push(box);
    }
    routineSuggestGroups.replaceChildren(...nodes);
    renderExtras(mode);
    filterSuggestions();
    updateSuggestionState();
  }

  // El buscador filtra todos los grupos y abre los que tienen coincidencias.
  function filterSuggestions() {
    const query = plainText(routineSuggestSearch.value);
    let shown = 0;
    for (const chip of routineForm.querySelectorAll('#pilot-routine-suggest-groups .pilot-suggest-chip')) {
      const hidden = Boolean(query) && !chip.dataset.search.includes(query);
      chip.hidden = hidden;
      if (!hidden && chip.closest('.pilot-suggest-fold')) shown++;
    }
    for (const fold of routineSuggestGroups.querySelectorAll('.pilot-suggest-fold')) {
      const any = Array.from(fold.querySelectorAll('.pilot-suggest-chip')).some(chip => !chip.hidden);
      fold.hidden = !any;
      if (query) fold.open = any;
    }
    const picked = routineSuggestGroups.querySelector('.is-picked');
    if (picked) picked.hidden = Boolean(query);
    routineSuggestNone.hidden = !query || shown > 0;
  }

  function leaveRoutineEdits() {
    return !routineDirty() || window.confirm('¿Salir de este día con cambios sin guardar?');
  }

  function updateRoutineButtons() {
    routineAdd.disabled = routineBusy || routineExercises.children.length >= 20;
    routineSave.disabled = routineBusy || routineSaving || routineVersion === undefined || !routineDirty();
  }

  // Encabezado de cada tarjeta: «Ejercicio 2» y debajo el nombre («Press banca»).
  function showRowHeading(row) {
    const name = row.querySelector('[name="name"]').value.trim();
    row.querySelector('.pilot-routine-exercise').textContent = name;
    const image = row.querySelector('.pilot-routine-photo');
    const src = photoFor(name);
    if (src && image.getAttribute('src') !== src) image.src = src;
    image.hidden = !src;
  }

  function numberRoutineRows() {
    const rows = Array.from(routineExercises.children);
    rows.forEach((row, index) => {
      const number = index + 1;
      const [up, down] = row.querySelectorAll('.pilot-routine-move');
      row.querySelector('legend').textContent = 'Ejercicio ' + number;
      row.querySelector('.pilot-routine-number').textContent = number;
      row.querySelector('.pilot-routine-position').textContent = 'Ejercicio ' + number;
      showRowHeading(row);
      up.disabled = index === 0;
      down.disabled = index === rows.length - 1;
      up.setAttribute('aria-label', 'Subir ejercicio ' + number);
      down.setAttribute('aria-label', 'Bajar ejercicio ' + number);
      row.querySelector('.pilot-routine-remove').setAttribute('aria-label', 'Quitar ejercicio ' + number);
      const name = row.querySelector('[name="name"]').value.trim();
      row.querySelector('.pilot-routine-swap').setAttribute('aria-label', name ? 'Cambiar ' + name + ' por otro ejercicio' : 'Elegir ejercicio ' + number);
    });
    updateSuggestionState();
    updateRoutineButtons();
    scheduleProgress();
  }

  // Esfuerzo pautado: RIR de 0 a 5 o RPE de 5 a 10, de medio en medio.
  const effortScales = {
    rir: Array.from({length:11}, (_, index) => String(index / 2)),
    rpe: Array.from({length:11}, (_, index) => String(5 + index / 2)),
  };
  const effortOptions = (scale, blank) => '<option value="">' + blank + '</option>' +
    effortScales[scale].map(value => '<option value="' + value + '">' + value.replace('.', ',') + '</option>').join('');
  const setTypes = ['Calentamiento', 'Aproximación', 'Top set', 'Back off', 'Drop set'];
  const setTypeOptions = '<option value="">Normal</option>' + setTypes.map(type => '<option>' + type + '</option>').join('');
  const rowEffort = row => row.querySelector('[name="effort"]').value;
  const dumbbellIcon = '<svg class="pilot-dumbbell" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 6.5v11M3.5 9v6M17.5 6.5v11M20.5 9v6M6.5 12h11"/></svg>';

  /* ── Series una a una: tipo, repeticiones, peso y esfuerzo propios de cada serie ── */
  const setRows = row => Array.from(row.querySelectorAll('.pilot-set-row'));
  const setTargetOf = set => ({
    reps: set.querySelector('[name="setReps"]').value.trim(),
    weight: set.querySelector('[name="setWeight"]').value.trim(),
    rpe: set.querySelector('[name="setRpe"]').value,
    type: set.querySelector('[name="setType"]').value,
    note: set.querySelector('[name="setNote"]').value.trim(),
  });
  const uniformTarget = row => ({
    reps: row.querySelector('[name="reps"]').value.trim(),
    weight: row.querySelector('[name="weight"]').value.trim(),
    rpe: row.querySelector('[name="rpe"]').value,
    type: '',
    note: '',
  });

  function setRow(row, number, target) {
    const set = document.createElement('div');
    const scale = rowEffort(row);
    set.className = 'pilot-set-line pilot-set-row';
    set.setAttribute('role', 'group');
    set.setAttribute('aria-label', 'Serie ' + number);
    set.innerHTML = `
      <span class="pilot-set-number" aria-hidden="true">${number}</span>
      <select name="setType" aria-label="Tipo de serie">${setTypeOptions}</select>
      <input name="setWeight" inputmode="decimal" maxlength="7" placeholder="—" aria-label="Peso objetivo (kg)">
      <input name="setReps" type="text" maxlength="12" list="pilot-reps-options" required aria-label="Repeticiones objetivo: número, rango, Al fallo, AMRAP o RIR">
      <select name="setRpe" aria-label="${scale.toUpperCase()} objetivo">${effortOptions(scale, '—')}</select>
      <input name="setNote" class="pilot-set-note" type="text" maxlength="200" placeholder="Nota para la serie ${number} (opcional)" aria-label="Nota para la serie ${number}">`;
    set.querySelector('[name="setReps"]').placeholder = row.querySelector('[name="reps"]').placeholder;
    set.querySelector('[name="setType"]').value = target.type ?? '';
    set.querySelector('[name="setReps"]').value = target.reps ?? '';
    set.querySelector('[name="setWeight"]').value = target.weight ?? '';
    set.querySelector('[name="setRpe"]').value = target.rpe ?? '';
    set.querySelector('[name="setNote"]').value = target.note ?? '';
    return set;
  }

  // Deja tantas filas como series: las nuevas copian la última (o la meta general).
  // Mientras se escribe («1» antes de «10») solo se añaden; las sobrantes se quitan al terminar.
  function syncSetRows(row, trim = true) {
    const box = row.querySelector('.pilot-routine-sets');
    const count = Number(row.querySelector('[name="sets"]').value);
    if (!row.querySelector('[name="detail"]').checked || !Number.isInteger(count) || count < 1 || count > 12) return;
    const sets = setRows(row);
    if (trim) for (const set of sets.slice(count)) set.remove();
    for (let index = sets.length; index < count; index++) {
      const last = setRows(row).at(-1);
      box.append(setRow(row, index + 1, last ? { ...setTargetOf(last), note: '' } : uniformTarget(row)));
    }
  }

  // Con metas iguales, una sola fila («Todas»); detalladas, una fila por serie con su tipo.
  function setDetail(row, detailed, targets = []) {
    const box = row.querySelector('.pilot-routine-sets');
    row.querySelector('[name="detail"]').checked = detailed;
    for (const part of row.querySelectorAll('.pilot-routine-uniform')) {
      part.hidden = detailed;
      for (const control of part.querySelectorAll('input, select')) control.disabled = detailed;
    }
    for (const set of setRows(row)) set.remove();
    if (!detailed) return;
    targets.forEach((target, index) => box.append(setRow(row, index + 1, target)));
    syncSetRows(row);
  }

  // Cambia la escala (RIR ⇄ RPE) de todo el ejercicio; al cambiarla a mano convierte las metas
  // (RPE 8 = RIR 2).
  function applyEffort(row, convert) {
    const scale = rowEffort(row);
    const label = scale.toUpperCase();
    for (const select of row.querySelectorAll('[name="rpe"], [name="setRpe"]')) {
      const value = convert && select.value !== '' ? String(10 - Number(select.value)) : select.value;
      select.innerHTML = effortOptions(scale, '—');
      select.value = value;
      select.setAttribute('aria-label', label + ' objetivo');
    }
    row.querySelector('.pilot-set-h-effort').textContent = label;
  }

  function routineRow(exercise) {
    const row = document.createElement('fieldset');
    row.className = 'pilot-routine-fields pilot-routine-row';
    row.innerHTML = `
      <legend></legend>
      <div class="pilot-routine-head">
        <span class="pilot-routine-number" aria-hidden="true"></span>
        <img class="pilot-routine-photo" alt="" loading="lazy" decoding="async" hidden>
        <p class="pilot-routine-heading" aria-hidden="true"><span class="pilot-routine-position"></span><span class="pilot-routine-exercise"></span></p>
        <span class="pilot-routine-tools">
          <button type="button" class="pilot-routine-swap" aria-haspopup="dialog">⇄ Cambiar</button>
          <button type="button" class="pilot-routine-move" data-move="-1">↑</button>
          <button type="button" class="pilot-routine-move" data-move="1">↓</button>
          <button type="button" class="pilot-routine-remove">Quitar</button>
        </span>
      </div>
      <div class="pilot-ex-basics">
        <label class="pilot-routine-name">Ejercicio <input name="name" type="text" list="pilot-routine-catalog" maxlength="100" required></label>
        <label>Series <input name="sets" type="number" min="1" max="12" required></label>
        <label>Descanso <select name="rest"><option value="">Opcional</option><option value="120">2 min</option><option value="180">3 min</option><option value="240">4 min</option><option value="300">5 min</option></select></label>
        <label>Esfuerzo <select name="effort"><option value="rir">RIR</option><option value="rpe">RPE</option></select></label>
      </div>
      <div class="pilot-cardio" hidden>
        <label class="pilot-cardio-time">Tiempo (minutos) <input name="minutes" type="text" inputmode="numeric" maxlength="7" pattern="\\s*\\d{1,3}(\\s*[\\-–]\\s*\\d{1,3})?\\s*" title="Minutos: 20 o 20–30"></label>
        <label>Intensidad <select name="intensity"><option value="">Opcional</option><option>Suave</option><option>Moderado</option><option>Intenso</option></select></label>
        <div class="pilot-reps-quick pilot-cardio-quick" role="group" aria-label="Minutos rápidos">
          <button type="button" data-minutes="10">10</button><button type="button" data-minutes="15">15</button><button type="button" data-minutes="20">20</button><button type="button" data-minutes="30">30</button><button type="button" data-minutes="45">45</button><button type="button" data-minutes="60">60</button>
          <button type="button" data-cardio-mode="series">Pautar por series</button>
        </div>
        <p class="pilot-goal-hint pilot-cardio-hint"></p>
      </div>
      <button type="button" class="pilot-cardio-on" data-cardio-mode="time" hidden>Es cardio: pautar por tiempo</button>
      <div class="pilot-goal">
        <div class="pilot-goal-bar">
          <p class="pilot-goal-title">Objetivo de cada serie</p>
          <label class="pilot-routine-detail"><input name="detail" type="checkbox"> Distinto en cada serie</label>
        </div>
        <div class="pilot-routine-sets">
          <div class="pilot-set-head pilot-set-line" aria-hidden="true"><span class="pilot-set-h-num">Serie</span><span class="pilot-set-h-type">Tipo</span><span class="pilot-set-h-weight">${dumbbellIcon}KG</span><span class="pilot-set-h-reps">Reps</span><span class="pilot-set-h-effort"></span></div>
          <div class="pilot-set-line pilot-routine-uniform" role="group" aria-label="Todas las series">
            <span class="pilot-set-number pilot-set-all" aria-hidden="true">Todas</span>
            <span class="pilot-set-normal" aria-hidden="true">Normal</span>
            <input name="weight" inputmode="decimal" maxlength="7" placeholder="—" aria-label="Peso objetivo (kg)">
            <input name="reps" type="text" maxlength="12" placeholder="8–10" list="pilot-reps-options" required aria-label="Repeticiones objetivo: número, rango, Al fallo, AMRAP o RIR">
            <select name="rpe"></select>
          </div>
        </div>
        <div class="pilot-reps-quick" role="group" aria-label="Repeticiones rápidas">
          <span>Reps rápidas</span>
          <button type="button" data-reps="Al fallo">Al fallo</button>
          <button type="button" data-reps="AMRAP">AMRAP</button>
          <button type="button" data-reps="RIR 0">RIR 0</button>
          <button type="button" data-reps="RIR 1">RIR 1</button>
          <button type="button" data-reps="RIR 2">RIR 2</button>
        </div>
        <p class="pilot-goal-hint">Reps admite un número (8), un rango (8–10), por lado (12/lado), tiempo (30 s), Al fallo, AMRAP o RIR 1. Con «Distinto en cada serie», el botón va a la serie que tocaste último.</p>
        <p class="pilot-goal-hint pilot-routine-uniform">Marca «Distinto en cada serie» para pautar Top set, Back off, calentamiento o metas propias de cada serie.
          <button type="button" class="pilot-set-note-add">+ Nota en una serie</button></p>
        <div class="pilot-progress" hidden>
          <p class="pilot-progress-last"></p>
          <p class="pilot-progress-next"><span class="pilot-progress-badge"></span><span class="pilot-progress-text"></span></p>
          <p class="pilot-progress-why"></p>
          <button type="button" class="pilot-progress-use"></button>
          <p class="pilot-progress-ok" hidden>✓ Ya tiene el peso sugerido</p>
        </div>
      </div>
      <label class="pilot-routine-note">Nota del ejercicio (la ve el cliente) <input name="note" type="text" maxlength="500" placeholder="Ej.: baja lento, 3 segundos"></label>
      <input name="tipo" type="hidden"><input name="rir" type="hidden">`;
    // Un descanso distinto (p. ej. 90 s de un Excel) se conserva como opción propia.
    const rest = String(exercise.rest ?? '');
    const restSelect = row.querySelector('[name="rest"]');
    if (rest && !Array.from(restSelect.options).some(option => option.value === rest)) {
      const seconds = Number(rest);
      restSelect.add(new Option(Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' min', rest));
    }
    // Los ejercicios nuevos se pautan en RIR; los ya guardados conservan su escala.
    row.querySelector('[name="effort"]').value = exercise.effort === 'rpe' ? 'rpe' : 'rir';
    applyEffort(row, false);
    for (const name of ['name','sets','reps','weight','rpe','rest','note','tipo','rir']) {
      row.querySelector('[name="' + name + '"]').value = exercise[name] ?? '';
    }
    if (Array.isArray(exercise.series)) setDetail(row, true, exercise.series);
    row.querySelector('[name="intensity"]').value = exercise.intensity || '';
    if (isTimed(exercise)) row.dataset.cardio = 'time';
    else if (isCardio(exercise)) row.dataset.cardio = 'series';
    showCardioRow(row);
    return row;
  }

  /* ── Cardio en el editor: solo tiempo e intensidad ── */
  function cardioHint(row) {
    const level = row.querySelector('[name="intensity"]').value;
    row.querySelector('.pilot-cardio-hint').textContent = level ? level + ': ' + cardio.guide[level].toLowerCase()
      : 'El cliente anota los minutos, la intensidad y la distancia que hizo.';
  }
  function showCardioRow(row) {
    const timed = row.dataset.cardio === 'time';
    row.classList.toggle('is-cardio', timed);
    row.querySelector('.pilot-cardio').hidden = !timed;
    row.querySelector('.pilot-goal').hidden = timed;
    row.querySelector('.pilot-cardio-on').hidden = row.dataset.cardio !== 'series';
    row.querySelector('[name="minutes"]').required = timed;
    row.querySelector('[name="reps"]').required = !timed;
    if (!timed) {
      row.querySelector('[name="minutes"]').value = '';
      return;
    }
    row.querySelector('[name="tipo"]').value = 'Cardio';
    row.querySelector('[name="minutes"]').value = row.querySelector('[name="reps"]').value.replace(/\s*min.*$/i, '');
    cardioHint(row);
  }
  // Pasa la fila a tiempo (guarda lo que tenía) o la devuelve a series.
  function setCardioRow(row, timed) {
    const field = name => row.querySelector('[name="' + name + '"]');
    const names = ['sets', 'reps', 'weight', 'rpe', 'rest', 'rir'];
    if (timed) {
      if (field('detail').checked) setDetail(row, false);
      row.strengthGoal = Object.fromEntries(names.map(name => [name, field(name).value]));
      for (const name of names) field(name).value = '';
      field('sets').value = '1';
      field('reps').value = cardio.minutes(row.strengthGoal.reps) ? row.strengthGoal.reps : '20 min';
      row.dataset.cardio = 'time';
    } else {
      const before = row.strengthGoal || { sets: '3' };
      for (const name of names) field(name).value = cardio.minutes(before[name]) ? '' : before[name] || '';
      field('intensity').value = '';
      row.dataset.cardio = 'series';
    }
    showCardioRow(row);
  }
  // Al escribir o elegir otro nombre: si es cardio, la fila pasa sola a tiempo; si no, vuelve a series.
  function followCardioName(row) {
    const name = row.querySelector('[name="name"]').value.trim();
    const matches = cardio.is(name, groupOf(name));
    if (matches && !row.dataset.cardio) setCardioRow(row, true);
    if (!matches && row.dataset.cardio) {
      if (row.dataset.cardio === 'time') setCardioRow(row, false);
      delete row.dataset.cardio;
      row.querySelector('[name="tipo"]').value = '';
      showCardioRow(row);
    }
  }

  /* ── Cambiar un ejercicio por otro desde su fila ── */
  // Movimientos parecidos: un jalón se puede cambiar por un remo, una sentadilla por una prensa…
  const swapFamilies = [
    ['verticalPull', 'underhandPull', 'muscleUp', 'row', 'wideRow', 'unilateralCableRow', 'pullover'],
    ['chestPress', 'inclinePress', 'chestDip', 'chestFly'],
    ['shoulderPress', 'lateralRaise', 'facePull'],
    ['bicepsCurl', 'hammerCurl', 'reverseCurl'],
    ['triceps', 'overheadTriceps', 'jmPress', 'tricepsDip'],
    ['squat', 'splitSquat', 'stepUp', 'sumoSquat', 'legExtension'],
    ['deadlift', 'romanianDeadlift', 'backExtension', 'legCurl', 'hipThrust', 'kickback'],
    ['hipAdduction', 'hipAbduction'],
    ['crunch', 'legRaise', 'plank', 'sidePlank', 'rollout'],
  ];
  const swapFamily = profile => swapFamilies.find(family => family.includes(profile)) || [profile];

  // Alternativas para un ejercicio: primero el mismo movimiento, después el mismo músculo.
  function swapOptions(name, mode) {
    const catalog = catalogFor(mode);
    const key = plainText(name);
    const current = catalog.find(ex => plainText(ex.nombre) === key) ||
      (window.SLAB_CATALOG?.exercises || []).find(ex => plainText(ex.nombre) === key);
    const others = catalog.filter(ex => plainText(ex.nombre) !== key);
    if (!current) return { current: null, similar: [], muscle: [], all: others };
    const family = current.profile ? swapFamily(current.profile) : [];
    const rank = ex => ex.profile === current.profile ? 0 : family.includes(ex.profile) ? 1 : 2;
    const similar = others.filter(ex => ex.profile && rank(ex) < 2).sort((a, b) => rank(a) - rank(b));
    const muscle = others.filter(ex => ex.musculo === current.musculo && !similar.includes(ex));
    return { current, similar, muscle, all: others };
  }

  // Ventana con fotos grandes: filtros (parecidos, mismo músculo, todos), buscador y confirmación.
  const swapDialog = document.getElementById('pilot-swap-dialog');
  let swapRequest = null;

  function swapCard(ex) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'pilot-swap-card';
    card.dataset.name = ex.nombre;
    card.dataset.search = plainText(ex.nombre + ' ' + (ex.musculo || ''));
    card.setAttribute('aria-pressed', 'false');
    const photo = photoNode(ex.nombre, 'pilot-swap-card-photo');
    if (photo) card.append(photo);
    else {
      const blank = document.createElement('span');
      blank.className = 'pilot-swap-card-photo is-empty';
      blank.setAttribute('aria-hidden', 'true');
      blank.textContent = '🏋';
      card.append(blank);
    }
    const name = document.createElement('strong');
    name.textContent = ex.nombre;
    const muscle = document.createElement('small');
    muscle.textContent = ex.musculo || '';
    card.append(name, muscle);
    return card;
  }

  function openSwapPicker({ name, mode, trigger, onPick, confirmText = 'Cambiar ejercicio',
    hintText = 'Se mantiene la pauta y se borra el peso en kg. Si pasas de fuerza a cardio, se pauta por tiempo.' }) {
    const { current, similar, muscle, all } = swapOptions(name, mode);
    const tabs = [
      ['similar', 'Parecidos', similar],
      ['muscle', current ? 'Más de ' + current.musculo.toLowerCase() : 'Mismo músculo', muscle],
      ['all', 'Todos', all],
    ].filter(([, , list]) => list.length);
    let tab = tabs[0]?.[0] || 'all';
    let chosen = '';

    const sheet = document.createElement('form');
    sheet.method = 'dialog';
    sheet.className = 'pilot-swap-sheet';
    const head = document.createElement('div');
    head.className = 'pilot-swap-top';
    const currentPhoto = photoNode(name, 'pilot-swap-current-photo');
    const headText = document.createElement('div');
    const title = document.createElement('h3');
    title.id = 'pilot-swap-dialog-title';
    title.textContent = name ? 'Cambiar ' + name : 'Elegir ejercicio';
    const hint = document.createElement('p');
    hint.textContent = hintText;
    headText.append(title, hint);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'pilot-swap-close';
    close.setAttribute('aria-label', 'Cerrar sin cambiar');
    close.textContent = '✕';
    head.append(...[currentPhoto, headText, close].filter(Boolean));

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'pilot-swap-search';
    search.autocomplete = 'off';
    search.placeholder = 'Buscar: remo, sentadilla, polea…';
    search.setAttribute('aria-label', 'Buscar el ejercicio nuevo');
    const tabBar = document.createElement('div');
    tabBar.className = 'pilot-swap-tabs';
    tabBar.setAttribute('role', 'group');
    tabBar.setAttribute('aria-label', 'Qué ejercicios mostrar');
    const tabButtons = tabs.map(([key, label, list]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.tab = key;
      button.textContent = label + ' (' + list.length + ')';
      return button;
    });
    tabBar.append(...tabButtons);
    const grid = document.createElement('div');
    grid.className = 'pilot-swap-grid';
    const none = document.createElement('p');
    none.className = 'pilot-swap-none';
    none.textContent = 'Ningún ejercicio coincide. Puedes escribir el nombre directo en el editor.';
    const foot = document.createElement('div');
    foot.className = 'pilot-swap-foot';
    const summary = document.createElement('p');
    summary.setAttribute('role', 'status');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pilot-secondary';
    cancel.textContent = 'Cancelar';
    const confirm = document.createElement('button');
    confirm.type = 'submit';
    confirm.className = 'pilot-swap-confirm';
    confirm.textContent = confirmText;
    foot.append(summary, cancel, confirm);
    sheet.append(head, search, tabBar, grid, none, foot);

    function render() {
      const query = plainText(search.value);
      // Al buscar se busca en todo el catálogo del modo.
      const list = query ? all : (tabs.find(([key]) => key === tab)?.[2] || all);
      const cards = list.filter(ex => !query || plainText(ex.nombre + ' ' + (ex.musculo || '')).includes(query)).map(swapCard);
      for (const card of cards) card.setAttribute('aria-pressed', String(card.dataset.name === chosen));
      grid.replaceChildren(...cards);
      none.hidden = cards.length > 0;
      for (const button of tabButtons) button.setAttribute('aria-pressed', String(!query && button.dataset.tab === tab));
      summary.textContent = chosen ? (name ? name + ' → ' : '') + chosen : 'Elige el ejercicio nuevo.';
      confirm.disabled = !chosen;
    }
    tabBar.addEventListener('click', event => {
      const button = event.target.closest('button[data-tab]');
      if (!button) return;
      tab = button.dataset.tab;
      search.value = '';
      render();
    });
    search.addEventListener('input', render);
    grid.addEventListener('click', event => {
      const card = event.target.closest('.pilot-swap-card');
      if (!card) return;
      chosen = card.dataset.name;
      render();
      grid.querySelector('.pilot-swap-card[aria-pressed="true"]')?.focus();
    });
    // Doble toque: cambia de inmediato.
    grid.addEventListener('dblclick', event => {
      const card = event.target.closest('.pilot-swap-card');
      if (!card) return;
      chosen = card.dataset.name;
      sheet.requestSubmit();
    });
    search.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const first = grid.querySelector('.pilot-swap-card');
      if (first) {
        chosen = first.dataset.name;
        render();
      }
    });
    const finish = () => swapDialog.close();
    close.addEventListener('click', finish);
    cancel.addEventListener('click', finish);
    sheet.addEventListener('submit', event => {
      event.preventDefault();
      if (!chosen) return;
      const picked = chosen;
      swapRequest = null;
      swapDialog.close();
      onPick(picked);
    });

    swapRequest = { trigger };
    swapDialog.replaceChildren(sheet);
    render();
    swapDialog.showModal();
    search.focus();
  }
  swapDialog.addEventListener('close', () => {
    const trigger = swapRequest?.trigger;
    swapRequest = null;
    if (trigger?.isConnected) trigger.focus();
  });
  swapDialog.addEventListener('click', event => {
    if (event.target === swapDialog) swapDialog.close();
  });

  // Cambia el nombre y conserva la pauta; borra los kg pautados del ejercicio anterior.
  function swapExercise(row, name) {
    const input = row.querySelector('[name="name"]');
    const previous = input.value.trim();
    if (rowNamed(name) && rowNamed(name) !== row) {
      routineStatus.textContent = name + ' ya está en este día. Elige otro o quita el repetido.';
      return;
    }
    let clearedWeight = false;
    for (const weight of row.querySelectorAll('[name="weight"], [name="setWeight"]')) {
      if (weight.value.trim()) clearedWeight = true;
      weight.value = '';
    }
    input.value = name;
    const wasTimed = row.dataset.cardio === 'time';
    followCardioName(row);
    const switched = wasTimed !== (row.dataset.cardio === 'time');
    numberRoutineRows();
    schedulePreview();
    row.querySelector('.pilot-routine-swap').focus();
    routineStatus.textContent = (previous ? previous + ' cambiado por ' + name : name + ' elegido') +
      (switched ? (wasTimed ? '. Ahora se pauta por series' : '. Ahora se pauta por tiempo')
        : '. Se mantuvo la pauta' + (clearedWeight ? ' y se borró el peso en kg' : '')) + '. Recuerda guardar la rutina.';
  }

  // «Al fallo», «AMRAP» o «RIR 1» con un toque: en la serie que se tocó último o en todas.
  routineExercises.addEventListener('focusin', event => {
    if (!event.target.matches?.('[name="reps"], [name="setReps"]')) return;
    const row = event.target.closest('.pilot-routine-row');
    for (const field of row.querySelectorAll('[name="reps"], [name="setReps"]')) delete field.dataset.lastReps;
    event.target.dataset.lastReps = 'true';
  });
  function quickReps(row, value) {
    const detail = row.querySelector('[name="detail"]').checked;
    const last = row.querySelector('[data-last-reps="true"]');
    const targets = detail
      ? (last?.name === 'setReps' ? [last] : setRows(row).map(set => set.querySelector('[name="setReps"]')))
      : [row.querySelector('[name="reps"]')];
    for (const field of targets) {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    targets[0]?.focus();
    const name = row.querySelector('[name="name"]').value.trim() || 'este ejercicio';
    routineStatus.textContent = 'Reps «' + value + '» en ' + (targets.length === 1 && detail ? 'la serie ' + (setRows(row).findIndex(set => set.contains(targets[0])) + 1) : 'todas las series') + ' de ' + name + '.';
  }

  // Quitar, subir y bajar ejercicios; series una a una.
  routineExercises.addEventListener('click', event => {
    const button = event.target.closest('button');
    const row = button?.closest('.pilot-routine-row');
    if (!row || routineBusy) return;
    if (button.dataset.reps) {
      quickReps(row, button.dataset.reps);
      return;
    }
    if (button.dataset.minutes) {
      const minutes = row.querySelector('[name="minutes"]');
      minutes.value = button.dataset.minutes;
      minutes.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (button.dataset.cardioMode) {
      setCardioRow(row, button.dataset.cardioMode === 'time');
      updateRoutineButtons();
      schedulePreview();
      row.querySelector(row.dataset.cardio === 'time' ? '[name="minutes"]' : '[name="sets"]').focus();
      return;
    }
    if (button.classList.contains('pilot-routine-swap')) {
      openSwapPicker({
        name: row.querySelector('[name="name"]').value.trim(),
        mode: routineLocation?.mode === 'casa' ? 'casa' : 'gimnasio',
        trigger: button,
        onPick: name => swapExercise(row, name),
      });
      return;
    }
    if (button.classList.contains('pilot-set-note-add')) {
      setDetail(row, true);
      setRows(row)[0]?.querySelector('[name="setNote"]').focus();
      updateRoutineButtons();
      schedulePreview();
      return;
    }
    if (button.classList.contains('pilot-routine-remove')) {
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      numberRoutineRows();
      (next?.querySelector('[name="name"]') || routineAdd).focus();
      return;
    }
    const step = Number(button.dataset.move);
    const sibling = step < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (!step || !sibling) return;
    if (step < 0) sibling.before(row);
    else sibling.after(row);
    numberRoutineRows();
    (button.disabled ? row.querySelector('.pilot-routine-move:not(:disabled)') : button)?.focus();
    const name = row.querySelector('[name="name"]').value.trim();
    routineStatus.textContent = (name || 'El ejercicio') + ' ahora es el ejercicio ' +
      (Array.prototype.indexOf.call(routineExercises.children, row) + 1) + '.';
  });
  routineExercises.addEventListener('change', event => {
    const row = event.target.closest('.pilot-routine-row');
    if (event.target.name === 'sets') {
      syncSetRows(row);
      return;
    }
    if (event.target.name === 'effort') {
      applyEffort(row, true);
      updateRoutineButtons();
      return;
    }
    if (event.target.name !== 'detail') return;
    if (event.target.checked) {
      setDetail(row, true);
      setRows(row)[0]?.querySelector('[name="setType"]').focus();
    } else {
      const targets = setRows(row).map(setTargetOf);
      const first = targets[0];
      const varied = targets.some(target => target.reps !== first.reps || target.weight !== first.weight ||
        target.rpe !== first.rpe || target.type || target.note);
      if (varied && !window.confirm('Todas las series quedarán iguales a la serie 1, sin tipo y sin notas por serie. ¿Continuar?')) {
        event.target.checked = true;
        return;
      }
      if (first) {
        row.querySelector('[name="reps"]').value = first.reps;
        row.querySelector('[name="weight"]').value = first.weight;
        row.querySelector('[name="rpe"]').value = first.rpe;
      }
      setDetail(row, false);
    }
    updateRoutineButtons();
  });
  routineExercises.addEventListener('input', event => {
    const row = event.target.closest('.pilot-routine-row');
    if (event.target.name === 'sets') syncSetRows(row, false);
    if (event.target.name === 'name') {
      followCardioName(row);
      showRowHeading(row);
    }
    if (event.target.name === 'minutes') {
      const value = event.target.value.trim().replace(/\s*-\s*/, '–');
      row.querySelector('[name="reps"]').value = value ? value + ' min' : '';
    }
    if (event.target.name === 'intensity') cardioHint(row);
    scheduleProgress();
  });
  routineExercises.addEventListener('change', scheduleProgress);

  /* ── Progresión sugerida: el peso de la próxima vez según lo que registró el cliente ── */
  // El mismo motor que usa el servidor en la ficha (pilot/progression.mjs).
  let progressionApi = null;
  let progressionLoading = null;
  let routineHistory = new Map();
  let routinePrevious = null;
  let progressFrame = 0;
  const progressCopy = document.getElementById('pilot-progress-copy');
  const progressCopyText = document.getElementById('pilot-progress-copy-text');
  const progressCopyButton = document.getElementById('pilot-progress-copy-button');
  const progressBar = document.getElementById('pilot-progress-bar');
  const progressSummary = document.getElementById('pilot-progress-summary');
  const progressApply = document.getElementById('pilot-progress-apply');
  const decisionLabels = { up: 'Sube', keep: 'Mantiene', down: 'Baja' };
  const decisionArrows = { up: '↑', keep: '=', down: '↓' };
  const decimal = value => String(value).replace('.', ',');
  const kg = value => decimal(value) + ' kg';
  const sameWeight = (field, weight) => field.value.trim() !== '' && Number(field.value.replace(',', '.')) === Number(weight);
  // Semana 1 a 12 del trimestre, como la numera la app del cliente.
  const weekNumber = (month, week) => ((month - 1) % 3) * 4 + week;

  function loadProgression() {
    if (progressionApi) return Promise.resolve(progressionApi);
    progressionLoading ||= import(new URL('pilot/progression.mjs?v=progresion-2', document.baseURI).href)
      .then(module => (progressionApi = module))
      .catch(error => {
        progressionLoading = null;
        throw error;
      });
    return progressionLoading;
  }

  function effortText(rir, scale) {
    if (rir === null || rir === undefined) return '';
    return scale === 'rir' ? 'RIR ' + decimal(rir) : 'RPE ' + decimal(10 - rir);
  }

  // Pesos por serie en grupos seguidos: «S2 ↑ 102,5 kg · S3–S4 = 87,5 kg».
  function setLoads(sets) {
    const groups = [];
    sets.forEach((set, index) => {
      if (!set) return;
      const last = groups.at(-1);
      if (last && last.end === index - 1 && last.weight === set.weight && last.decision === set.decision) last.end = index;
      else groups.push({ start: index, end: index, weight: set.weight, decision: set.decision });
    });
    return groups.map(group => 'S' + (group.start + 1) + (group.end > group.start ? '–' + (group.end + 1) : '') + ' ' +
      decisionArrows[group.decision] + ' ' + kg(group.weight)).join(' · ');
  }

  const mixedDecision = suggestion => new Set(suggestion.sets.filter(Boolean).map(set => set.decision + set.weight)).size > 1;

  // Qué cambia: «a 102,5 kg (antes 100 kg)», «100 kg» o, por series, «S1 ↑ 105 kg · S2–3 = 90 kg».
  function progressLoad(suggestion, perSet) {
    if (perSet) return setLoads(suggestion.sets);
    return suggestion.decision === 'keep' ? kg(suggestion.weight)
      : 'a ' + kg(suggestion.weight) + ' (antes ' + kg(suggestion.from) + ')';
  }

  // Por qué: lo que hizo frente a la meta («llegó al tope: 8 reps con RIR 2»).
  function progressReason(suggestion, scale) {
    const judged = suggestion.sets.filter(Boolean);
    const first = judged.find(set => set.decision === suggestion.decision) || judged[0];
    const effort = effortText(first.rir, scale);
    const did = first.reps + ' reps' + (effort ? ' con ' + effort : '');
    if (suggestion.decision === 'up') return 'Llegó al tope de repeticiones (' + did + ').';
    if (suggestion.decision === 'down') return 'No llegó al mínimo de repeticiones (' + did + ').';
    return (judged.some(set => set.decision === 'up') ? 'No todas las series llegaron al tope' : 'Quedó dentro del rango') +
      ': que busque más repeticiones con el mismo peso.';
  }

  function lastTimeText(entry) {
    const { exercise } = entry;
    const sets = exercise.sets.filter(set => set.type !== 'Calentamiento' && (set.done || exercise.done) &&
      set.actual.weight && set.actual.reps).map(set => decimal(set.actual.weight) + '×' + set.actual.reps +
      (set.actual.effort ? ' ' + effortName(exercise.scale) + ' ' + decimal(set.actual.effort) : ''));
    const when = entry.date ? longDate(entry.date) : 'Semana ' + weekNumber(entry.month, entry.week);
    return 'Última vez · ' + when + ': ' + sets.join(' · ');
  }

  // Metas que tiene ahora la fila (las de la próxima vez).
  function rowTargets(row) {
    const scale = rowEffort(row);
    if (row.querySelector('[name="detail"]').checked) {
      return { scale, sets: setRows(row).map(set => {
        const target = setTargetOf(set);
        return { type: target.type, reps: target.reps, effort: target.rpe };
      }) };
    }
    const count = Number(row.querySelector('[name="sets"]').value);
    const target = uniformTarget(row);
    return { scale, sets: Array.from({ length: Number.isInteger(count) && count >= 1 && count <= 12 ? count : 1 },
      () => ({ type: '', reps: target.reps, effort: target.rpe })) };
  }

  function rowSuggestion(row) {
    if (!progressionApi) return null;
    const entry = routineHistory.get(progressionApi.exerciseKey(row.querySelector('[name="name"]').value));
    return entry ? { entry, suggestion: progressionApi.suggestProgression(entry.exercise, rowTargets(row)) } : null;
  }

  // Campos de peso que cambiaría «Usar»: uno si las series son iguales; uno por serie si van detalladas.
  function pendingWeights(row, suggestion) {
    if (!suggestion) return [];
    if (!row.querySelector('[name="detail"]').checked) {
      const field = row.querySelector('[name="weight"]');
      return sameWeight(field, suggestion.weight) ? [] : [[field, suggestion.weight]];
    }
    return setRows(row).map((set, index) => [set.querySelector('[name="setWeight"]'), suggestion.sets[index]?.weight])
      .filter(([field, weight]) => weight && !sameWeight(field, weight));
  }

  function renderRowProgress(row) {
    const box = row.querySelector('.pilot-progress');
    const found = rowSuggestion(row);
    box.hidden = !found;
    if (!found) return null;
    const { entry, suggestion } = found;
    const next = box.querySelector('.pilot-progress-next');
    const why = box.querySelector('.pilot-progress-why');
    const use = box.querySelector('.pilot-progress-use');
    const ok = box.querySelector('.pilot-progress-ok');
    box.querySelector('.pilot-progress-last').textContent = lastTimeText(entry);
    next.hidden = why.hidden = !suggestion;
    if (!suggestion) {
      use.hidden = ok.hidden = true;
      box.dataset.decision = '';
      return null;
    }
    const perSet = row.querySelector('[name="detail"]').checked;
    const mixed = perSet && mixedDecision(suggestion);
    box.dataset.decision = mixed ? 'mixed' : suggestion.decision;
    next.querySelector('.pilot-progress-badge').textContent = mixed ? 'Por serie' : decisionLabels[suggestion.decision];
    next.querySelector('.pilot-progress-text').textContent = progressLoad(suggestion, perSet);
    why.textContent = mixed ? '↑ sube · = mantiene · ↓ baja, según lo que hizo en cada serie.' : progressReason(suggestion, rowEffort(row));
    const pending = pendingWeights(row, suggestion);
    use.hidden = !pending.length;
    use.textContent = perSet ? 'Usar estos pesos' : 'Usar ' + kg(suggestion.weight);
    ok.hidden = pending.length > 0;
    return { decision: suggestion.decision, pending: pending.length };
  }

  function applyRowProgress(row) {
    const pending = pendingWeights(row, rowSuggestion(row)?.suggestion);
    for (const [field, weight] of pending) field.value = weight;
    return pending.length;
  }

  // Día vacío: ofrece copiar el mismo día de la semana anterior con los pesos ajustados.
  function updateCopyOffer() {
    const offer = Boolean(routinePrevious) && !routineExercises.children.length;
    progressCopy.hidden = !offer;
    if (!offer) return;
    const count = routinePrevious.exercises.length;
    progressCopyText.textContent = 'La Semana ' + weekNumber(routinePrevious.month, routinePrevious.week) + ' de este día' +
      (routinePrevious.title ? ' (' + routinePrevious.title + ')' : '') + ' tiene ' + count +
      (count === 1 ? ' ejercicio' : ' ejercicios') + '. Cópiala con los pesos ajustados a lo que registró el cliente.';
  }

  function refreshProgress() {
    progressFrame = 0;
    updateCopyOffer();
    const counts = { up: 0, keep: 0, down: 0 };
    let pending = 0;
    if (progressionApi) {
      for (const row of routineExercises.children) {
        const result = renderRowProgress(row);
        if (!result) continue;
        counts[result.decision]++;
        pending += result.pending;
      }
    }
    const parts = [
      counts.up && counts.up + (counts.up === 1 ? ' sube' : ' suben'),
      counts.keep && counts.keep + (counts.keep === 1 ? ' se mantiene' : ' se mantienen'),
      counts.down && counts.down + (counts.down === 1 ? ' baja' : ' bajan'),
    ].filter(Boolean);
    progressBar.hidden = !parts.length;
    progressSummary.textContent = 'Según lo que registró la última vez: ' + parts.join(' · ') + '.' +
      (pending ? '' : ' Ya tienen los pesos sugeridos.');
    progressApply.hidden = !pending;
  }

  function scheduleProgress() {
    if (!progressFrame) progressFrame = requestAnimationFrame(refreshProgress);
  }

  routineExercises.addEventListener('click', event => {
    const use = event.target.closest('.pilot-progress-use');
    if (!use || routineBusy) return;
    const row = use.closest('.pilot-routine-row');
    applyRowProgress(row);
    refreshProgress();
    updateRoutineButtons();
    (row.querySelector('.pilot-routine-uniform [name="weight"]:not(:disabled)') || row.querySelector('[name="setWeight"]'))?.focus();
  });

  progressApply.addEventListener('click', () => {
    if (routineBusy) return;
    let changed = 0;
    for (const row of routineExercises.children) changed += applyRowProgress(row) ? 1 : 0;
    refreshProgress();
    updateRoutineButtons();
    routineStatus.textContent = changed
      ? 'Pesos sugeridos en ' + changed + (changed === 1 ? ' ejercicio' : ' ejercicios') + '. Revisa y guarda la rutina.' : '';
    routineSave.focus();
  });

  progressCopyButton.addEventListener('click', async () => {
    if (routineBusy || !routinePrevious || routineExercises.children.length) return;
    const source = routinePrevious;
    routineExercises.replaceChildren(...source.exercises.map(routineRow));
    if (!currentDayTitle() && source.title) showDayTitle(source.title);
    numberRoutineRows();
    let changed = 0;
    try {
      await loadProgression();
      for (const row of routineExercises.children) changed += applyRowProgress(row) ? 1 : 0;
    } catch {
      changed = 0;
    }
    refreshProgress();
    updateRoutineButtons();
    schedulePreview();
    routineStatus.textContent = 'Copiamos la Semana ' + weekNumber(source.month, source.week) +
      (changed ? ' y ajustamos el peso de ' + changed + (changed === 1 ? ' ejercicio' : ' ejercicios') + ' según lo que registró' : '') +
      '. Revisa y guarda la rutina.';
    routineExercises.querySelector('[name="name"]')?.focus();
  });

  /* ── Vista del cliente: la rutina del día tal como la verá en su registro ── */
  const previewToggle = document.getElementById('pilot-preview-toggle');
  const previewScreen = document.getElementById('pilot-preview-screen');
  let previewFrame = 0;

  function previewNode(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // Mismo resumen que muestra la app del cliente sobre cada ejercicio (coachBriefFacts en index.html).
  function previewBrief(exercise, sets) {
    const reps = sets.map(set => set.reps).filter(Boolean);
    const efforts = sets.map(set => set.rpe);
    const same = list => list.every(value => value === list[0]);
    const facts = [];
    const timed = isTimed(exercise);
    if (timed) facts.push('Cardio', ...cardioGoal(exercise).split(' · '));
    else if (exercise.tipo) facts.push(exercise.tipo);
    if (reps.length && !timed) {
      facts.push(sets.length + (sets.length === 1 ? ' serie' : ' series'));
      if (same(reps)) facts.push(reps[0].replace('/lado', ' reps por lado').replace(/^([^ ]+)$/, '$1 reps'));
      if (efforts[0] && same(efforts)) facts.push(exercise.effort.toUpperCase() + ' ' + efforts[0]);
    }
    if (exercise.rir) facts.push('RIR ' + exercise.rir);
    if (exercise.rest) {
      const seconds = Number(exercise.rest);
      const minutes = Math.floor(seconds / 60);
      facts.push('Descanso ' + (minutes ? minutes + (seconds % 60 ? ':' + String(seconds % 60).padStart(2, '0') : '') + ' min' : seconds + ' s'));
    }
    if (reps.length && !timed && (!same(reps) || !same(efforts))) facts.push('Objetivo distinto en cada serie');
    if (!facts.length && !exercise.note) return null;
    const box = previewNode('section', 'coach-brief');
    box.append(previewNode('p', 'coach-brief-title', 'Indicaciones de Renzo'));
    if (facts.length) {
      const list = previewNode('ul', 'coach-brief-facts');
      list.append(...facts.map(fact => previewNode('li', '', fact)));
      box.append(list);
    }
    if (exercise.note) box.append(previewNode('p', 'coach-brief-note', exercise.note));
    return box;
  }

  // Misma fila que buildSerieRow en index.html: «Serie 1 · Top set» y la tabla Objetivo / Tu serie.
  function previewSet(set, number, scale) {
    const row = previewNode('div', 'set-sheet' + (set.type === 'Calentamiento' ? ' is-warmup' : ''));
    const head = previewNode('div', 'set-sheet-head');
    const title = previewNode('span', 'set-sheet-title');
    title.append(
      previewNode('span', 'set-sheet-num', 'Serie ' + number),
      previewNode('span', 'set-sheet-type' + (set.type === 'Top set' ? ' is-top' : set.type === 'Calentamiento' ? ' is-warmup' : ''), set.type));
    const actions = previewNode('span', 'set-sheet-actions');
    actions.append(previewNode('span', 'set-sheet-more', '⋯'), previewNode('span', 'set-sheet-check'));
    head.append(title, actions);
    const table = previewNode('div', 'set-sheet-table');
    const kg = previewNode('span', 'set-sheet-col');
    kg.innerHTML = dumbbellIcon.replace('pilot-dumbbell', 'set-sheet-icon') + '<span>KG</span>';
    const aim = value => previewNode('span', 'set-sheet-aim' + (value ? '' : ' is-empty'), value || '—');
    const side = /^(.+?)(\/lado)$/.exec(set.reps);
    const repsAim = aim(side ? side[1] : set.reps);
    if (side) repsAim.append(previewNode('small', '', '/lado'));
    table.append(
      previewNode('span', 'set-sheet-corner'), kg, previewNode('span', 'set-sheet-col', 'Reps'), previewNode('span', 'set-sheet-col', scale),
      previewNode('span', 'set-sheet-rowlabel', 'Objetivo'), aim(set.weight), repsAim, aim(set.rpe),
      previewNode('span', 'set-sheet-rowlabel is-actual', 'Tu serie'),
      previewNode('span', 'set-sheet-box', '—'), previewNode('span', 'set-sheet-box', '—'), previewNode('span', 'set-sheet-box set-sheet-select', '—'));
    row.append(head, table);
    if (set.note) {
      const note = previewNode('p', 'lg-set-note');
      note.append(previewNode('span', '', 'Nota de Renzo'), document.createTextNode(set.note));
      row.append(note);
    }
    return row;
  }

  function renderPreview() {
    const { month, week, day } = routineSlot.elements;
    const weekNumber = (Number(month.value) - 1) * 4 + Number(week.value);
    const heading = ['Semana ' + weekNumber, day.selectedOptions[0]?.textContent, currentDayTitle()].filter(Boolean).join(' · ');
    const exercises = routineRows().filter(exercise => exercise.name);
    const nodes = [previewNode('p', 'pilot-preview-day', heading)];
    if (!exercises.length) nodes.push(previewNode('p', 'pilot-preview-empty', 'Añade ejercicios para ver cómo los verá el cliente.'));
    exercises.forEach((exercise, index) => {
      const count = Number.isInteger(exercise.sets) && exercise.sets > 0 ? Math.min(exercise.sets, 12) : 1;
      const sets = (exercise.series || Array.from({ length: count }, () => ({
        reps: exercise.reps, weight: exercise.weight, rpe: exercise.rpe, type: '',
      }))).map(set => ({ ...set, reps: set.reps.replace(/\s*-\s*/, '–') }));
      const card = previewNode('article', 'pilot-preview-card');
      const photo = photoNode(exercise.name, 'pilot-preview-photo');
      if (photo) card.append(photo);
      card.append(previewNode('p', 'pilot-preview-index', 'Ejercicio ' + (index + 1)), previewNode('h4', 'pilot-preview-name', exercise.name));
      const brief = previewBrief(exercise, sets);
      if (brief) card.append(brief);
      if (isTimed(exercise)) {
        card.append(previewNode('p', 'pilot-preview-cardio', cardio.kind(exercise.name, exercise.tipo || groupOf(exercise.name)).pace
          ? 'Anota minutos, intensidad y distancia. Ve sus calorías aproximadas, su ritmo y el cardio de la semana.'
          : 'Anota minutos e intensidad. Ve sus calorías aproximadas y el cardio de la semana.'));
        nodes.push(card);
        return;
      }
      const list = previewNode('div', 'set-sheet-list');
      const scale = exercise.effort.toUpperCase();
      sets.forEach((set, setIndex) => list.append(previewSet(set, setIndex + 1, scale)));
      card.append(list);
      nodes.push(card);
    });
    previewScreen.replaceChildren(...nodes);
  }

  function schedulePreview() {
    if (previewScreen.hidden || previewFrame) return;
    previewFrame = requestAnimationFrame(() => {
      previewFrame = 0;
      renderPreview();
    });
  }

  previewToggle.addEventListener('click', () => {
    const open = previewScreen.hidden;
    previewScreen.hidden = !open;
    previewToggle.setAttribute('aria-expanded', String(open));
    previewToggle.textContent = open ? 'Ocultar vista del cliente' : 'Ver como lo ve el cliente';
    if (open) renderPreview();
  });
  for (const type of ['input', 'change', 'click']) routineForm.addEventListener(type, schedulePreview);
  routineSlot.addEventListener('change', schedulePreview);

  function routineLocationValues() {
    return Object.fromEntries(new FormData(routineSlot));
  }

  function setRoutineBusy(busy) {
    routineBusy = busy;
    routineSlot.querySelector('fieldset').disabled = busy;
    routineClose.disabled = busy;
    routineReload.disabled = busy;
    for (const row of routineExercises.children) row.disabled = busy;
    routineDayType.disabled = busy;
    routineDayTitle.disabled = busy;
    for (const chip of routineForm.querySelectorAll('.pilot-suggest-chip')) chip.disabled = busy;
    numberRoutineRows();
  }

  function showRoutineDay(payload, messageText) {
    routineVersion = payload.editable ? payload.version : undefined;
    routineDay = payload.daySign;
    routineForm.hidden = !payload.editable;
    // Al guardar, la respuesta no trae el historial: se conserva el del día abierto.
    if (payload.history) routineHistory = new Map(payload.history.map(entry => [entry.key, entry]));
    if (payload.previous !== undefined) routinePrevious = payload.previous;
    routineExercises.replaceChildren(...payload.exercises.map(routineRow));
    showDayTitle(payload.title || '');
    routineOriginal = routineRows();
    routineOriginalTitle = currentDayTitle();
    routineStatus.textContent = messageText || (payload.editable
      ? payload.exercises.length ? '' : 'Añade los ejercicios de este día.'
      : 'Este día ya tiene un entrenamiento registrado. Elige otro día para asignar una rutina.');
    schedulePreview();
    refreshProgress();
    if (routineHistory.size) loadProgression().then(refreshProgress, () => {});
  }

  async function loadRoutine() {
    routineLocation = routineLocationValues();
    routineVersion = undefined;
    routineHistory = new Map();
    routinePrevious = null;
    routineReload.hidden = true;
    routineStatus.textContent = 'Cargando día…';
    setRoutineBusy(true);
    try {
      const params = new URLSearchParams({ clientId:routineClient.id, ...routineLocation, today: isoDay(new Date()) });
      showRoutineDay(await request('coach/routine?' + params));
    } catch (error) {
      routineForm.hidden = true;
      if (isSessionChange(error)) lockAndReload();
      else if (error.code === 'routine_logged') {
        routineStatus.textContent = 'El registro de este día requiere revisión. Elige otro día para asignar la rutina.';
      } else {
        routineStatus.textContent = 'No pudimos cargar este día. Inténtalo de nuevo.';
        routineReload.hidden = false;
      }
    } finally {
      setRoutineBusy(false);
    }
  }

  /* ── Días de su semana: Día 1 a Día 5, sin día de la semana fijo (el cliente entrena
     cada día cuando pueda). Se guarda qué días existen; el valor de cada uno ya no importa. ── */
  const clientSchedule = () => routineClient?.schedule || [1, 2, 3, 4, 5];
  const scheduledDays = () => clientSchedule().map((value, index) => value ? index + 1 : null).filter(Boolean);

  function fillDaySelect() {
    const select = routineSlot.elements.day;
    const previous = select.value;
    select.replaceChildren(...scheduledDays().map(day => new Option('Día ' + day, String(day))));
    if (Array.from(select.options).some(option => option.value === previous)) select.value = previous;
  }

  function renderSchedule() {
    scheduleDays.replaceChildren(...[1, 2, 3, 4, 5].map(day => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'pilot-suggest-chip';
      chip.dataset.planDay = String(day);
      chip.textContent = 'Día ' + day;
      chip.setAttribute('aria-pressed', String(scheduleDraft.includes(day)));
      chip.disabled = scheduleBusy;
      return chip;
    }));
    const changed = scheduleDraft.join() !== scheduledDays().join();
    scheduleSave.hidden = !changed;
    scheduleSave.disabled = scheduleBusy || !scheduleDraft.length;
  }

  // Cada día elegido guarda su propio número (Día 4 → 4): el servidor pide valores crecientes.
  function scheduleFrom(days) {
    return Array.from({length: 5}, (_, index) => days.includes(index + 1) ? index + 1 : null);
  }

  scheduleDays.addEventListener('click', event => {
    const chip = event.target.closest('[data-plan-day]');
    if (!chip || scheduleBusy) return;
    const day = Number(chip.dataset.planDay);
    scheduleDraft = scheduleDraft.includes(day)
      ? scheduleDraft.filter(item => item !== day)
      : [...scheduleDraft, day].sort((a, b) => a - b);
    scheduleStatus.textContent = scheduleDraft.length ? '' : 'Elige al menos un día.';
    renderSchedule();
  });

  scheduleSave.addEventListener('click', async () => {
    if (scheduleBusy || !scheduleDraft.length) return;
    const next = scheduleFrom(scheduleDraft);
    scheduleBusy = true;
    renderSchedule();
    scheduleStatus.textContent = 'Guardando días…';
    try {
      const result = await request('coach/schedule', 'PUT', {clientId: routineClient.id, schedule: next});
      routineClient.schedule = result.schedule;
      scheduleStatus.textContent = 'Días guardados.';
      renderRoutineFacts();
      renderRoutineSummary();
      const shownDay = routineSlot.elements.day.value;
      fillDaySelect();
      if (routineSlot.elements.day.value !== shownDay && leaveRoutineEdits()) loadRoutine();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else scheduleStatus.textContent = 'No pudimos guardar los días. Inténtalo de nuevo.';
    } finally {
      scheduleBusy = false;
      renderSchedule();
    }
  });

  /* ── Meses que ve el cliente: el entrenador los desbloquea de a uno. ── */
  // Mes 1 a 9 contando los trimestres: el Mes 4 es el primero del Trimestre 2.
  const unlockedText = months => 'Ve hasta el Mes ' + (months || 1);
  const clientUnlocked = () => routineClient?.unlocked || 1;
  unlockSelect.append(...Array.from({length: 9}, (_, index) => {
    const months = index + 1;
    const quarter = Math.ceil(months / 3);
    const month = months - (quarter - 1) * 3;
    return new Option(months === 9
      ? 'Hasta el Mes 9 (todo el plan)'
      : 'Hasta el Mes ' + months + ' (trimestre ' + quarter + ', semanas ' + ((month - 1) * 4 + 1) + '–' + month * 4 + ')', String(months));
  }));

  function updateRoutineLock() {
    if (!routineClient) return;
    // Se lee de los campos (no del formulario): mientras carga un día están desactivados.
    const { quarter, month } = routineSlot.elements;
    const global = (Number(quarter.value) - 1) * 3 + Number(month.value);
    routineLock.hidden = global <= clientUnlocked();
    routineLock.textContent = '🔒 El cliente todavía no ve el Mes ' + global +
      '. Puedes dejar la rutina lista y desbloquear el mes cuando corresponda.';
  }

  unlockSelect.addEventListener('change', async () => {
    if (!routineClient) return;
    const months = Number(unlockSelect.value);
    unlockSelect.disabled = true;
    unlockStatus.textContent = 'Guardando…';
    try {
      const result = await request('coach/unlock', 'PUT', {clientId: routineClient.id, months});
      routineClient.unlocked = result.months;
      unlockStatus.textContent = 'Listo: el cliente ve hasta el Mes ' + result.months + '.';
      loadRoutineLog();
      const listed = listedClients.find(client => client.id === routineClient.id);
      if (listed) listed.unlocked = result.months;
    } catch (error) {
      unlockSelect.value = String(clientUnlocked());
      if (isSessionChange(error)) lockAndReload();
      else unlockStatus.textContent = 'No pudimos guardar el cambio. Inténtalo de nuevo.';
    } finally {
      unlockSelect.disabled = false;
      updateRoutineLock();
    }
  });

  const routineFacts = document.getElementById('pilot-routine-facts');
  const weeksBox = document.getElementById('pilot-weeks');
  const weeksQuarter = document.getElementById('pilot-weeks-quarter');
  const scheduleBox = document.getElementById('pilot-schedule-box');
  const scheduleBrief = document.getElementById('pilot-schedule-brief');
  const routineSummary = document.getElementById('pilot-routine-summary');
  const routineSummaryTitle = document.getElementById('pilot-routine-summary-title');
  const routineSummaryText = document.getElementById('pilot-routine-summary-text');
  const routineSummaryGrid = document.getElementById('pilot-routine-summary-grid');
  const routineSummaryNotes = document.getElementById('pilot-routine-summary-notes');
  let routineLog = null;
  let routineLogTicket = 0;
  const statusWords = { complete: 'hecho', partial: 'a medias', missed: 'sin registrar', planned: 'con rutina', locked: 'mes bloqueado' };

  // Semana del plan (1 a 36) → trimestre, mes del trimestre y semana del mes.
  function planPlace(week) {
    const quarter = Math.ceil(week / 12);
    const inQuarter = (week - 1) % 12 + 1;
    return { quarter, inQuarter, month: Math.ceil(inQuarter / 4), week: (inQuarter - 1) % 4 + 1 };
  }
  const routineSummaryData = () => routineLog?.summary || (routineClient && clientActivity.get(routineClient.id)?.summary) || null;

  // Estado de una semana: hecha si todos sus días con rutina están completos.
  // Los días de una semana (1 a 36) con rutina en el modo que se está viendo.
  function modeDays(calendar, week, mode) {
    return calendar.filter(day => day.week === week && (!day.modes || day.modes[mode]))
      .map(day => day.modes ? { ...day, status: day.modes[mode] } : day);
  }

  function weekStatus(days) {
    if (!days.length) return 'empty';
    if (days.every(day => day.status === 'complete')) return 'complete';
    if (days.some(day => day.status === 'complete' || day.status === 'partial')) return 'partial';
    if (days.some(day => day.status === 'missed')) return 'missed';
    return days.every(day => day.status === 'locked') ? 'locked' : 'planned';
  }

  function fact(label, value, detail, level) {
    const box = document.createElement('div');
    box.className = 'pilot-routine-fact';
    if (level) box.dataset.level = level;
    const name = document.createElement('span');
    name.textContent = label;
    const strong = document.createElement('strong');
    strong.textContent = value;
    box.append(name, strong);
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail;
      box.append(small);
    }
    return box;
  }

  function renderRoutineFacts() {
    if (!routineClient) return;
    const days = scheduledDays();
    const summary = routineSummaryData();
    const now = summary?.currentWeek ?? null;
    const place = now ? planPlace(now) : null;
    const routine = summary ? routineState(summary) : null;
    const feeling = summary ? feelingState(summary.checkin) : null;
    scheduleBrief.textContent = days.length + (days.length === 1 ? ' día' : ' días') + ' por semana · ' + unlockedText(clientUnlocked());
    routineFacts.replaceChildren(
      fact('Entrena', days.length + (days.length === 1 ? ' día por semana' : ' días por semana'),
        days.length ? 'Día ' + days.join(', Día ') : 'Elige sus días abajo'),
      fact('Va en', place ? 'Semana ' + place.inQuarter + ' de 12' : routineClient.status === 'invited' ? 'Aún no activa su cuenta' : 'Aún no empieza',
        place ? 'Trimestre ' + place.quarter + ' · Mes ' + place.month + ' · Sem. ' + place.week : ''),
      fact('Rutina', routine ? routine.text : 'Revisando…', '', routine?.level),
      fact('Cómo se siente', feeling ? feeling.text : 'Revisando…', feeling?.detail || '', feeling?.level),
    );
  }

  // Las 12 semanas del trimestre elegido: color según cumplimiento, la actual marcada; tocar una la abre.
  function renderWeeks() {
    if (!routineClient) return;
    const quarter = Number(routineSlot.elements.quarter.value);
    const selected = (Number(routineSlot.elements.month.value) - 1) * 4 + Number(routineSlot.elements.week.value);
    const now = routineSummaryData()?.currentWeek ?? null;
    weeksQuarter.textContent = quarter;
    const calendar = routineLog?.calendar || [];
    const mode = routineSlot.elements.mode.value;
    weeksBox.replaceChildren(...Array.from({ length: 12 }, (_, index) => {
      const inQuarter = index + 1;
      const week = (quarter - 1) * 12 + inQuarter;
      const days = modeDays(calendar, week, mode);
      const status = weekStatus(days);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pilot-week';
      button.dataset.week = String(inQuarter);
      button.dataset.status = status;
      if (week === now) button.dataset.current = 'true';
      button.setAttribute('aria-pressed', String(inQuarter === selected));
      const number = document.createElement('span');
      number.className = 'pilot-week-num';
      number.textContent = 'S' + inQuarter;
      const dots = document.createElement('span');
      dots.className = 'pilot-week-dots';
      dots.setAttribute('aria-hidden', 'true');
      for (const day of days) {
        const dot = document.createElement('i');
        dot.dataset.status = day.status;
        dots.append(dot);
      }
      button.append(number, dots);
      if (week === now) {
        const here = document.createElement('span');
        here.className = 'pilot-week-now';
        here.textContent = 'Hoy';
        button.append(here);
      }
      const done = days.filter(day => day.status === 'complete').length;
      button.setAttribute('aria-label', 'Semana ' + inQuarter + ' (Mes ' + Math.ceil(inQuarter / 4) + ', semana ' + ((index % 4) + 1) + ')' +
        (week === now ? ', semana actual' : '') + (days.length ? ': ' + done + ' de ' + days.length + ' días hechos' : ': sin rutina'));
      return button;
    }));
  }

  weeksBox.addEventListener('click', event => {
    const button = event.target.closest('.pilot-week');
    if (!button || routineBusy) return;
    const inQuarter = Number(button.dataset.week);
    const month = String(Math.ceil(inQuarter / 4));
    const week = String((inQuarter - 1) % 4 + 1);
    if (routineSlot.elements.month.value === month && routineSlot.elements.week.value === week) return;
    routineSlot.elements.month.value = month;
    routineSlot.elements.week.value = week;
    routineSlot.dispatchEvent(new Event('change'));
  });

  // Resumen al final: semanas que lleva, cumplimiento, días hechos por semana, último comentario y encuesta.
  function renderRoutineSummary() {
    if (!routineClient || !routineLog) {
      routineSummary.hidden = true;
      return;
    }
    const name = clientName(routineClient);
    const { summary, calendar = [], sessions = [], checkins = [] } = routineLog;
    const quarter = Number(routineSlot.elements.quarter.value);
    const now = summary.currentWeek;
    const place = now ? planPlace(now) : null;
    const weeksIn = !place ? 0 : place.quarter > quarter ? 12 : place.quarter < quarter ? 0 : place.inQuarter;
    const due = summary.due;
    const rate = due.planned ? Math.round(due.done / due.planned * 100) : null;
    routineSummaryTitle.textContent = 'Resumen de ' + name;
    routineSummaryText.textContent = (place
      ? name + ' lleva ' + weeksIn + ' de 12 semanas del Trimestre ' + quarter
      : name + ' aún no empieza su plan') +
      (due.planned ? ', cumpliendo ' + due.done + ' de ' + due.planned + ' entrenamientos pautados (' + rate + '%)' : '') +
      (summary.week.planned ? '. Esta semana: ' + summary.week.done + ' de ' + summary.week.planned + '.' : '.');

    // Días hechos de cada semana: una fila por día de su semana y una columna por semana.
    const days = [...new Set([...scheduledDays(), ...calendar.filter(day => planPlace(day.week).quarter === quarter).map(day => day.day)])].sort();
    const table = document.createElement('table');
    table.className = 'pilot-summary-table';
    const caption = document.createElement('caption');
    caption.textContent = 'Días cumplidos por semana';
    const head = document.createElement('tr');
    head.append(document.createElement('th'));
    for (let week = 1; week <= 12; week++) {
      const cell = document.createElement('th');
      cell.scope = 'col';
      cell.textContent = 'S' + week;
      if ((quarter - 1) * 12 + week === now) cell.dataset.current = 'true';
      head.append(cell);
    }
    const thead = document.createElement('thead');
    thead.append(head);
    const body = document.createElement('tbody');
    for (const day of days) {
      const row = document.createElement('tr');
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = 'Día ' + day;
      row.append(label);
      for (let week = 1; week <= 12; week++) {
        const entry = calendar.find(item => item.week === (quarter - 1) * 12 + week && item.day === day);
        const cell = document.createElement('td');
        cell.dataset.status = entry ? entry.status : 'empty';
        cell.textContent = entry ? { complete: '✓', partial: '½', missed: '✗', planned: '·', locked: '🔒' }[entry.status] : '';
        cell.title = 'Semana ' + week + ', Día ' + day + ': ' + (entry ? statusWords[entry.status] : 'sin rutina');
        row.append(cell);
      }
      body.append(row);
    }
    table.append(caption, thead, body);
    routineSummaryGrid.replaceChildren(table);

    const notes = [];
    const commented = sessions.find(session => session.comment);
    if (commented) {
      const box = document.createElement('div');
      box.className = 'pilot-summary-note';
      const title = document.createElement('strong');
      title.textContent = 'Último comentario después de entrenar';
      const where = document.createElement('small');
      where.textContent = (commented.date ? longDate(commented.date) + ' · ' : '') + 'Mes ' + commented.month + ' · Semana ' + commented.week + ' · Día ' + commented.day;
      const quote = document.createElement('blockquote');
      quote.textContent = '«' + commented.comment + '»';
      box.append(title, where, quote);
      notes.push(box);
    }
    const box = document.createElement('div');
    box.className = 'pilot-summary-note';
    const title = document.createElement('strong');
    title.textContent = 'Última encuesta semanal';
    box.append(title);
    if (checkins.length) {
      const list = document.createElement('ol');
      list.className = 'pilot-checkin-list';
      list.append(checkinItem(checkins[0]));
      box.append(list);
    } else {
      const none = document.createElement('small');
      none.textContent = 'Todavía no responde ninguna. Le aparece cada semana en el inicio de su app y al terminar un entrenamiento.';
      box.append(none);
    }
    notes.push(box);
    routineSummaryNotes.replaceChildren(...notes);
    routineSummary.hidden = false;
  }

  // Ficha completa del cliente (calendario, sesiones y encuestas) para el editor.
  async function loadRoutineLog() {
    if (!routineClient || routineClient.status !== 'active') {
      routineLog = null;
      renderRoutineFacts();
      renderWeeks();
      renderRoutineSummary();
      return;
    }
    const ticket = ++routineLogTicket;
    const client = routineClient;
    try {
      const params = new URLSearchParams({ clientId: client.id, today: isoDay(new Date()) });
      const log = await request('coach/client-log?' + params);
      if (ticket !== routineLogTicket || client !== routineClient) return;
      routineLog = log;
      rememberActivity(client.id, log);
    } catch (error) {
      if (ticket !== routineLogTicket) return;
      if (isSessionChange(error)) lockAndReload();
    }
    renderRoutineFacts();
    renderWeeks();
    renderRoutineSummary();
  }

  function openRoutine(client, button, slot, { confirmed = false } = {}) {
    if (routineBusy || (!confirmed && !leaveRoutineEdits())) return;
    logTicket++;
    logSection.hidden = true;
    planSection.hidden = true;
    routineClient = client;
    routineTrigger = button;
    document.getElementById('pilot-routine-client').textContent = clientName(client);
    routineSlot.reset();
    routineLog = null;
    const now = clientActivity.get(client.id)?.summary?.currentWeek;
    if (!slot && now) {
      const place = planPlace(now);
      // Se abre en el primer día sin registrar: los que ya hizo no se pueden cambiar.
      slot = { mode: 'gimnasio', quarter: place.quarter, month: place.month, week: place.week, day: clientActivity.get(client.id).summary.nextDay };
    }
    if (slot) {
      for (const name of ['mode', 'quarter', 'month', 'week']) routineSlot.elements[name].value = slot[name];
    }
    fillDaySelect();
    if (slot?.day) routineSlot.elements.day.value = slot.day;
    scheduleDraft = scheduledDays();
    scheduleStatus.textContent = '';
    renderSchedule();
    unlockSelect.value = String(clientUnlocked());
    unlockStatus.textContent = '';
    updateRoutineLock();
    resetImport('', { clearText: true });
    routineForm.hidden = true;
    routineEditor.hidden = false;
    routineHeading.focus();
    scheduleBox.open = false;
    renderRoutineFacts();
    renderWeeks();
    routineSummary.hidden = true;
    loadRoutine();
    loadRoutineLog();
  }

  routineSlot.addEventListener('change', () => {
    if (routineBusy) return;
    if (!leaveRoutineEdits()) {
      for (const [name,value] of Object.entries(routineLocation)) routineSlot.elements[name].value = value;
      return;
    }
    loadRoutine();
  });
  // Después del cambio (o de deshacerlo), las 12 semanas y el resumen siguen al día elegido.
  routineSlot.addEventListener('change', () => {
    renderWeeks();
    renderRoutineSummary();
  });
  routineReload.addEventListener('click', () => {
    if (!routineBusy && leaveRoutineEdits()) loadRoutine();
  });
  routineClose.addEventListener('click', () => {
    if (routineBusy || importBusy || !leaveRoutineEdits()) return;
    resetImport('', { clearText: true });
    routineEditor.hidden = true;
    routineForm.hidden = true;
    (routineTrigger?.isConnected ? routineTrigger : coachInvite.querySelector('input')).focus();
  });
  const weeklyDialog = document.getElementById('pilot-weekly');
  const weeklyPeriod = document.getElementById('pilot-weekly-period');
  const weeklyStatus = document.getElementById('pilot-weekly-status');
  const weeklyDays = document.getElementById('pilot-weekly-days');
  const weeklyApprove = document.getElementById('pilot-weekly-approve');
  const weeklyRetry = document.getElementById('pilot-weekly-retry');
  const weeklyAssign = document.getElementById('pilot-weekly-assign');
  const weeklyDateFormat = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long', timeZone: 'UTC' });
  let weeklyClient;
  let weeklyTrigger;
  let weeklyTicket = 0;
  let weeklyBusy = false;
  let weeklyData;

  function renderWeekly(data) {
    weeklyData = data;
    const first = Date.parse(data.week + 'T00:00:00Z');
    const range = weeklyDateFormat.format(first) + ' al ' + weeklyDateFormat.format(first + 6 * 86400000);
    const status = {
      ready: data.approved ? 'Rutina aprobada.' : 'Rutina lista para revisar.',
      preview: 'Copia sugerida con los registros disponibles hasta hoy.',
      locked: 'El mes de esta semana está bloqueado. Puedes habilitarlo en el editor.',
      no_calendar: 'El calendario de este cliente no incluye esta semana.',
      no_source: 'Todavía falta una rutina anterior que se pueda copiar.',
      protected: 'Esta semana contiene registros o cambios que requieren revisión en el editor.',
    };
    weeklyStatus.textContent = range + ' · ' + status[data.status];
    weeklyAssign.hidden = ['ready', 'preview'].includes(data.status);
    weeklyApprove.hidden = data.approved || !['ready', 'preview'].includes(data.status) ||
      !data.days.some(day => day.exercises.length);
    const bothModes = new Set(data.days.map(day => day.mode)).size > 1;
    weeklyDays.replaceChildren(...data.days.map(day => {
      const card = logNode('section', 'pilot-weekly-day');
      // Sin días de la semana fijos: Día 1, 2, 3… El modo solo se nombra si el cliente usa los dos.
      const label = 'Día ' + day.day + (day.title ? ' · ' + day.title : '') + (bothModes ? day.mode === 'casa' ? ' · Casa' : ' · Gimnasio' : '');
      const heading = logNode('h3', '', label);
      card.append(heading);
      if (day.locked) card.append(logNode('p', 'pilot-weekly-set', 'Mes bloqueado para el cliente'));
      const list = logNode('ul');
      for (const exercise of day.exercises) {
        const item = logNode('li');
        item.append(logNode('strong', '', exercise.nombre));
        const targets = exercise.series.map(set => [
          set.targetReps && repsText(set.targetReps), set.targetPeso && set.targetPeso + ' kg',
          set.rpe && exercise.coachEffort.toUpperCase() + ' ' + set.rpe, set.coachType,
        ].filter(Boolean).join(' · '));
        const unique = new Set(targets);
        const text = targets.length === 1 && / min\b/.test(targets[0]) ? targets[0] : unique.size === 1 ? exercise.series.length + ' × ' + targets[0] : targets.map(
          (target, index) => (index + 1) + '. ' + (target || 'Sin meta'),
        ).join('  /  ');
        if (text) item.append(logNode('span', 'pilot-weekly-set', text));
        list.append(item);
      }
      card.append(list);
      if (day.editable) {
        const edit = logNode('button', 'pilot-secondary', data.status === 'preview' ? 'Preparar y editar día' : 'Editar día');
        edit.type = 'button';
        edit.addEventListener('click', () => updateWeekly('prepare', day));
        card.append(edit);
      } else {
        card.append(logNode('p', 'pilot-weekly-set', 'Día con registros guardados'));
      }
      return card;
    }));
  }

  async function loadWeekly() {
    const ticket = ++weeklyTicket;
    weeklyData = null;
    weeklyStatus.textContent = 'Cargando la semana…';
    weeklyDays.replaceChildren();
    weeklyApprove.hidden = weeklyRetry.hidden = weeklyAssign.hidden = true;
    try {
      const params = new URLSearchParams({ clientId: weeklyClient.id, period: weeklyPeriod.value });
      const data = await request('coach/weekly-plan?' + params);
      if (ticket === weeklyTicket && weeklyDialog.open) renderWeekly(data);
    } catch (error) {
      if (ticket !== weeklyTicket || !weeklyDialog.open) return;
      if (isSessionChange(error)) return lockAndReload();
      weeklyStatus.textContent = 'No pudimos cargar la semana.';
      weeklyRetry.hidden = false;
    }
  }

  async function updateWeekly(action, slot) {
    if (weeklyBusy || !weeklyData || (slot && !leaveRoutineEdits())) return;
    if (slot && weeklyData.status === 'ready') {
      weeklyDialog.close();
      openRoutine(weeklyClient, weeklyTrigger, slot, { confirmed: true });
      return;
    }
    weeklyBusy = true;
    weeklyPeriod.disabled = weeklyApprove.disabled = true;
    weeklyDays.querySelectorAll('button').forEach(button => { button.disabled = true; });
    const ticket = weeklyTicket;
    weeklyStatus.textContent = 'Guardando la semana…';
    try {
      const data = await request('coach/weekly-plan', 'POST', {
        clientId: weeklyClient.id, period: weeklyPeriod.value, week: weeklyData.week,
        signature: weeklyData.signature, action,
      });
      if (ticket !== weeklyTicket || !weeklyDialog.open) return;
      renderWeekly(data);
      if (slot) {
        weeklyDialog.close();
        openRoutine(weeklyClient, weeklyTrigger, slot, { confirmed: true });
      }
    } catch (error) {
      if (ticket !== weeklyTicket || !weeklyDialog.open) return;
      if (isSessionChange(error)) return lockAndReload();
      if (error.status === 409) {
        await loadWeekly();
        if (weeklyDialog.open) weeklyStatus.textContent += ' La semana cambió. Revisa los datos antes de guardar.';
      } else weeklyStatus.textContent = 'No pudimos guardar la semana. Inténtalo de nuevo.';
    } finally {
      weeklyBusy = false;
      weeklyPeriod.disabled = weeklyApprove.disabled = false;
      weeklyDays.querySelectorAll('button').forEach(button => { button.disabled = false; });
    }
  }

  function openWeekly(client, button) {
    if (weeklyBusy) return;
    weeklyClient = client;
    weeklyTrigger = button;
    document.getElementById('pilot-weekly-client').textContent = clientName(client);
    weeklyPeriod.value = 'next';
    weeklyDialog.showModal();
    loadWeekly();
  }

  weeklyPeriod.addEventListener('change', loadWeekly);
  weeklyRetry.addEventListener('click', loadWeekly);
  weeklyApprove.addEventListener('click', () => updateWeekly('approve'));
  weeklyAssign.addEventListener('click', () => {
    weeklyDialog.close();
    openRoutine(weeklyClient, weeklyTrigger);
  });
  weeklyDialog.addEventListener('close', () => { weeklyTicket++; });
  document.getElementById('pilot-log-weekly').addEventListener('click', event => openWeekly(logClient, event.currentTarget));

  /* ── Ficha del cliente: lo que registró en cada entrenamiento frente a lo pautado ── */
  const logSection = document.getElementById('pilot-coach-log');
  const logHeading = document.getElementById('pilot-log-title');
  const logClientLabel = document.getElementById('pilot-log-client');
  const logStatus = document.getElementById('pilot-log-status');
  const logRetry = document.getElementById('pilot-log-retry');
  const logSummary = document.getElementById('pilot-log-summary');
  const logExport = document.getElementById('pilot-log-export');
  const logAlert = document.getElementById('pilot-log-alert');
  const logSessions = document.getElementById('pilot-log-sessions');
  const logMonths = document.getElementById('pilot-log-months');
  const logQuarters = document.getElementById('pilot-log-quarters');
  const logPdf = document.getElementById('pilot-log-pdf');
  const logStatusText = { complete: 'Completo', partial: 'Incompleto', missed: 'Sin registro' };
  let logClient;
  let logTrigger;
  let logTicket = 0;
  let logData;
  let logGroups = [];
  let logQuarter = 1;

  const isoDay = date => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' +
    String(date.getDate()).padStart(2, '0');
  const dayIndex = value => {
    const [year, month, day] = value.split('-').map(Number);
    return Date.UTC(year, month - 1, day) / 86400000;
  };
  function longDate(value) {
    const [year, month, day] = value.split('-').map(Number);
    const label = new Date(year, month - 1, day).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'short' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
  function logNode(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  const effortName = scale => scale === 'rir' ? 'RIR' : 'RPE';
  // Carga en una línea («100 kg × 6», «8–10 reps», «12/lado») y esfuerzo debajo («RIR 1»).
  function setParts(values, scale) {
    if (!values) return [];
    const { weight, reps, effort } = values;
    const load = weight && reps ? weight + ' kg × ' + reps : weight ? weight + ' kg'
      : /^\d+(?:[–-]\d+)?$/.test(reps) ? reps + ' reps' : reps;
    return [load, effort ? effortName(scale) + ' ' + effort : ''].filter(Boolean);
  }
  function setCell(cell, parts, empty) {
    if (!parts.length) {
      cell.append(logNode('span', 'pilot-log-line is-empty', empty));
      return cell;
    }
    cell.append(...parts.map((part, index) => logNode('span', index ? 'pilot-log-line pilot-log-effort' : 'pilot-log-line', part)));
    return cell;
  }

  function statTile(label, value, detail) {
    const tile = logNode('div', 'pilot-log-stat');
    tile.append(logNode('span', 'pilot-log-stat-label', label), logNode('strong', 'pilot-log-stat-value', value));
    if (detail) tile.append(logNode('span', 'pilot-log-stat-detail', detail));
    return tile;
  }

  const logCheckins = document.getElementById('pilot-log-checkins');
  const logCheckinList = document.getElementById('pilot-log-checkin-list');
  const checkinLabels = [['animo', 'Ánimo', ['Muy mal', 'Mal', 'Normal', 'Bien', 'Muy bien']],
    ['energia', 'Energía', ['Muy baja', 'Baja', 'Normal', 'Buena', 'Muy buena']],
    ['sueno', 'Sueño', ['Muy mal', 'Mal', 'Regular', 'Bien', 'Muy bien']],
    ['estres', 'Estrés', ['Muy alto', 'Alto', 'Normal', 'Bajo', 'Muy bajo']],
    ['molestias', 'Dolor o molestias', ['Mucho', 'Bastante', 'Algo', 'Poco', 'Nada']]];

  // Una encuesta: semana, cómo se siente y cada respuesta; lo bajo (1 o 2) resaltado.
  function checkinItem(entry) {
    const item = logNode('li', 'pilot-checkin');
    const head = logNode('div', 'pilot-checkin-head');
    head.append(logNode('strong', '', 'Semana del ' + checkinWeekText(entry.week)),
      logNode('span', 'pilot-checkin-score', entry.score === null ? 'Solo comentario' : checkinWord(entry.score) + ' · ' + scoreText(entry.score) + ' de 5'));
    if (entry.score !== null) head.lastChild.dataset.level = entry.score < 2.5 ? 'alert' : entry.score >= 3.5 ? 'ok' : '';
    const answers = logNode('ul', 'pilot-checkin-answers');
    for (const [key, label, options] of checkinLabels) {
      const value = entry.answers[key];
      if (!value) continue;
      const answer = logNode('li', '', label + ': ' + options[value - 1].toLowerCase());
      if (value <= 2) answer.dataset.low = 'true';
      answers.append(answer);
    }
    item.append(head, answers);
    if (entry.comment) item.append(logNode('blockquote', 'pilot-checkin-comment', '«' + entry.comment + '»'));
    return item;
  }

  function renderLogCheckins(checkins) {
    const list = Array.isArray(checkins) ? checkins : [];
    logCheckins.hidden = !list.length;
    logCheckinList.replaceChildren(...list.slice(0, 6).map(checkinItem));
  }

  function renderLogSummary({ summary, today }) {
    const since = summary.lastDate ? dayIndex(today) - dayIndex(summary.lastDate) : null;
    const { week, due } = summary;
    const dueDetail = !due.planned ? 'Aún no tiene días programados'
      : 'completos' + (due.partial ? ' · ' + due.partial + (due.partial === 1 ? ' incompleto' : ' incompletos') : '');
    logSummary.replaceChildren(
      statTile('Último entrenamiento',
        since === null ? (summary.logged ? 'Sin fecha' : 'Ninguno') : since <= 0 ? 'Hoy' : since === 1 ? 'Ayer' : 'Hace ' + since + ' días',
        summary.lastDate ? longDate(summary.lastDate) : ''),
      statTile('Esta semana', week.planned ? week.done + ' de ' + week.planned : '—',
        week.planned ? 'completos' : 'Sin rutina esta semana'),
      statTile('Hasta hoy', due.planned ? due.done + ' de ' + due.planned : '—', dueDetail),
    );
    logSummary.hidden = false;
    const alert = !summary.logged ? 'Todavía no registró ningún entrenamiento.'
      : since !== null && since > 7 ? 'Lleva ' + since + ' días sin registrar un entrenamiento.' : '';
    logAlert.textContent = alert;
    logAlert.hidden = !alert;
  }

  function logHead(session, tag) {
    const head = logNode(tag, 'pilot-log-head');
    const when = logNode('span', 'pilot-log-when');
    const place = ['Mes ' + session.month, 'Semana ' + session.week, 'Día ' + session.day];
    if (session.title) place.push(session.title);
    if (session.mode === 'casa') place.push('Casa');
    when.append(logNode('strong', '', session.date ? longDate(session.date) : 'Sin fecha en el calendario'),
      logNode('span', '', place.join(' · ')));
    head.append(when, logNode('span', 'pilot-log-badge', logStatusText[session.status]));
    return head;
  }

  function logSetRow(set, index, scale, withTarget) {
    const row = logNode('tr', set.done ? 'is-done' : '');
    const number = logNode('th');
    number.scope = 'row';
    number.append(logNode('span', 'pilot-log-set-num', String(index + 1)));
    if (set.type) number.append(logNode('span', 'pilot-log-set-type', set.type));
    row.append(number);
    if (withTarget) row.append(setCell(logNode('td', 'pilot-log-target'), setParts(set.target, scale), '—'));
    const actual = setCell(logNode('td', 'pilot-log-actual'), setParts(set.actual, scale), set.done ? 'Hecha' : 'No la registró');
    if (set.done) {
      const check = logNode('span', 'pilot-log-check', '✓');
      check.setAttribute('aria-label', 'Serie marcada como hecha');
      check.setAttribute('role', 'img');
      actual.firstChild.append(check);
    }
    if (set.below) actual.append(logNode('span', 'pilot-log-flag', 'Por debajo del objetivo'));
    row.append(actual);
    return row;
  }

  // Cardio de una sesión: lo pautado como ejercicio (de corrido o por intervalos) y lo que el cliente
  // añadió por su cuenta. Los intervalos suman segundos: se redondea al mostrar el total.
  const cardioMinutes = session => session.exercises.reduce((total, item) => total + cardio.doneMinutes(item, groupOf(item.name)), 0) +
    (session.cardio || []).reduce((total, item) => total + (item.minutes || 0), 0);
  const cardioTarget = item => item.target ? [item.target.text, item.target.intensity].filter(Boolean).join(' · ') : '';
  const cardioDid = item => [item.minutes ? item.minutes + ' min' : '', item.km ? decimal(item.km) + ' km' : '', item.pace,
    item.intensity].filter(Boolean).join(' · ');
  function logCardio(item) {
    const box = logNode('dl', 'pilot-log-timed');
    const add = (label, value, className) => {
      const cell = logNode('div', className);
      cell.append(logNode('dt', '', label), logNode('dd', '', value));
      box.append(cell);
    };
    if (item.target) add('Objetivo', cardioTarget(item));
    add('Hizo', cardioDid(item) || (item.done ? 'Hecho, sin minutos' : 'No lo registró'), 'is-actual');
    if (item.below) box.append(logNode('span', 'pilot-log-flag', 'Menos tiempo que el pautado'));
    return box;
  }

  function logExercise(exercise, index) {
    const item = logNode('li', 'pilot-log-exercise');
    const head = logNode('div', 'pilot-log-ex-head');
    head.append(logNode('span', 'pilot-log-ex-num', String(index + 1)), logNode('strong', 'pilot-log-ex-name', exercise.name),
      logNode('span', 'pilot-log-ex-state' + (exercise.done ? ' is-done' : ''), exercise.done ? 'Completado' : 'Sin completar'));
    item.append(head);
    if (exercise.change) {
      const { from, reason, detail } = exercise.change;
      item.append(logNode('p', 'pilot-log-change',
        'Cambió «' + from + '» por esta variante' + (reason ? ' · ' + reason : '') + (detail ? ': ' + detail : '')));
    }
    if (exercise.cardio) item.append(logCardio(exercise.cardio));
    else if (exercise.sets.length) {
      const withTarget = exercise.sets.some(set => set.target);
      const table = logNode('table', 'pilot-log-sets' + (withTarget ? '' : ' is-single'));
      const headRow = logNode('tr');
      headRow.append(logNode('th', '', 'Serie'));
      if (withTarget) headRow.append(logNode('th', '', 'Objetivo'));
      headRow.append(logNode('th', '', 'Hizo'));
      for (const cell of headRow.children) cell.scope = 'col';
      const thead = logNode('thead');
      thead.append(headRow);
      const body = logNode('tbody');
      body.append(...exercise.sets.map((set, setIndex) => logSetRow(set, setIndex, exercise.scale, withTarget)));
      table.append(thead, body);
      item.append(table);
    }
    if (exercise.next) item.append(logNext(exercise));
    if (exercise.note) {
      const note = logNode('p', 'pilot-log-note');
      note.append(logNode('span', '', 'Nota del cliente'), document.createTextNode(exercise.note));
      item.append(note);
    }
    return item;
  }

  // La última vez que hizo el ejercicio: qué peso usar la próxima vez y por qué.
  function logNext(exercise) {
    const { next } = exercise;
    // Como en el editor: por serie solo si el entrenador pautó metas distintas en cada una.
    const targets = exercise.sets.filter(set => set.target)
      .map(set => [set.type, set.target.reps, set.target.weight, set.target.effort].join('|'));
    const perSet = new Set(targets).size > 1;
    const mixed = perSet && mixedDecision(next);
    const line = logNode('p', 'pilot-log-next');
    line.dataset.decision = mixed ? 'mixed' : next.decision;
    line.append(logNode('span', 'pilot-progress-badge', mixed ? 'Por serie' : decisionLabels[next.decision]),
      logNode('span', 'pilot-log-next-text', 'Próxima vez: ' + progressLoad(next, perSet) + '. ' +
        (mixed ? '↑ sube · = mantiene · ↓ baja.' : progressReason(next, exercise.scale))));
    return line;
  }

  function logSessionItem(session, open) {
    const item = logNode('li', 'pilot-log-session');
    item.dataset.status = session.status;
    if (session.status === 'missed') {
      item.append(logHead(session, 'div'));
      return item;
    }
    const details = logNode('details');
    details.open = open;
    const summary = logHead(session, 'summary');
    const sets = session.exercises.flatMap(exercise => exercise.cardio ? [] : exercise.sets);
    const meta = [session.exercises.length + (session.exercises.length === 1 ? ' ejercicio' : ' ejercicios')];
    if (sets.length) meta.push(sets.filter(set => set.done).length + ' de ' + sets.length + ' series');
    if (session.effort) meta.push('RPE de la sesión ' + session.effort);
    if (session.sleep) meta.push('Sueño ' + sleepText(session.sleep));
    const cardioDone = Math.round(cardioMinutes(session));
    if (cardioDone) meta.push('Cardio ' + cardioDone + ' min');
    // Cada dato se queda junto («Sueño 7 h» no se parte entre dos líneas).
    summary.append(logNode('span', 'pilot-log-meta', meta.map(part => part.replace(/ /g, '\u00a0')).join(' · ')));
    const exercises = logNode('ol', 'pilot-log-exercises');
    exercises.append(...session.exercises.map(logExercise));
    details.append(summary);
    if (session.comment) {
      const comment = logNode('blockquote', 'pilot-log-comment');
      comment.append(logNode('span', 'pilot-log-comment-label', 'Comentario'), logNode('p', '', session.comment));
      details.append(comment);
    }
    details.append(exercises);
    if (session.cardio?.length) {
      const cardio = logNode('ul', 'pilot-log-cardio');
      cardio.setAttribute('aria-label', 'Cardio que anotó');
      cardio.append(...session.cardio.map(entry => logNode('li', '', ['Cardio: ' + entry.type,
        entry.minutes ? entry.minutes + ' min' : '', entry.km ? String(entry.km).replace('.', ',') + ' km' : '',
        entry.intensity ? entry.intensity.toLowerCase() : ''].filter(Boolean).join(' · '))));
      details.append(cardio);
    }
    item.append(details);
    return item;
  }

  // «7 h», «7–8 h» (registros anteriores), «≤4 h» y «9+ h».
  function sleepText(value) {
    const text = String(value);
    if (text === '4') return '≤4 h';
    if (text === '9') return '9+ h';
    return text.replace('-', '–') + ' h';
  }

  /* ── Historial por mes: mes → semanas → días ── */
  const dayStatusText = { complete: 'Completo', partial: 'Incompleto', missed: 'Sin registrar', planned: 'Por hacer', locked: 'Bloqueado' };
  const shortDate = value => {
    const [year, month, day] = value.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString('es', { day: 'numeric', month: 'short' }).replace('.', '');
  };
  // Lunes (AAAA-MM-DD) de la semana de una fecha.
  const mondayOf = value => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    date.setDate(date.getDate() - (date.getDay() + 6) % 7);
    return isoDay(date);
  };
  const plusDays = (value, days) => {
    const [year, month, day] = value.split('-').map(Number);
    return isoDay(new Date(year, month - 1, day + days));
  };
  const rangeText = (from, to) => {
    const [a, b] = [shortDate(from), shortDate(to)];
    const [dayA, ...restA] = a.split(' ');
    const [dayB, ...restB] = b.split(' ');
    return restA.join(' ') === restB.join(' ') ? dayA + '–' + dayB + ' ' + restB.join(' ') : a + ' – ' + b;
  };

  // Cuenta de un grupo de días: completos de los que ya tocaban, y los que quedan por hacer.
  function tally(days) {
    const due = days.filter(day => ['complete', 'partial', 'missed'].includes(day.status));
    return {
      done: due.filter(day => day.status === 'complete').length,
      partial: due.filter(day => day.status === 'partial').length,
      due: due.length,
      ahead: days.filter(day => day.status === 'planned' || day.status === 'locked').length,
      total: days.length,
    };
  }
  const tallyText = count => !count.due ? (count.total ? 'Por hacer' : 'Sin rutina')
    : count.done + ' de ' + count.due + ' completos' + (count.ahead ? ' · ' + count.ahead + ' por hacer' : '');
  const percent = count => count.due ? Math.round(count.done / count.due * 100) : null;

  // Agrupa el calendario y los entrenamientos por mes (1 a 9) y semana (1 a 4).
  function groupLog(log) {
    const months = new Map();
    const monthOf = number => {
      if (!months.has(number)) months.set(number, { month: number, quarter: Math.ceil(number / 3), inQuarter: (number - 1) % 3 + 1, weeks: new Map() });
      return months.get(number);
    };
    const weekOf = (month, week) => {
      if (!month.weeks.has(week)) month.weeks.set(week, { week, global: (month.month - 1) * 4 + week, days: new Map(), sessions: [] });
      return month.weeks.get(week);
    };
    for (const entry of log.calendar || []) {
      weekOf(monthOf(Math.ceil(entry.week / 4)), (entry.week - 1) % 4 + 1).days.set(entry.day, { ...entry });
    }
    for (const session of log.sessions || []) {
      const week = weekOf(monthOf(session.month), session.week);
      week.sessions.push(session);
      const day = week.days.get(session.day);
      if (!day) week.days.set(session.day, { day: session.day, status: session.status, date: session.date });
      else if (!day.date && session.date) day.date = session.date;
    }
    const checkins = new Map((log.checkins || []).map(entry => [entry.week, entry]));
    return Array.from(months.values()).sort((a, b) => a.month - b.month).map(month => {
      const weeks = Array.from(month.weeks.values()).sort((a, b) => a.week - b.week).map(week => {
        const days = Array.from(week.days.values()).sort((a, b) => a.day - b.day);
        const dated = days.map(day => day.date).filter(Boolean).sort();
        const monday = dated.length ? mondayOf(dated[0]) : null;
        week.sessions.sort((a, b) => a.day - b.day || (a.mode === b.mode ? 0 : a.mode === 'gimnasio' ? -1 : 1));
        return { ...week, days, monday, sunday: monday && plusDays(monday, 6), checkin: monday ? checkins.get(monday) || null : null, count: tally(days) };
      });
      const firstDay = weeks.find(week => week.monday)?.monday;
      const lastDay = [...weeks].reverse().find(week => week.sunday)?.sunday;
      return { ...month, weeks, from: firstDay || null, to: lastDay || null, count: tally(weeks.flatMap(week => week.days)) };
    });
  }

  function dayChip(day) {
    const chip = logNode('span', 'pilot-hist-chip', 'D' + day.day);
    chip.dataset.status = day.status;
    chip.title = 'Día ' + day.day + ': ' + (dayStatusText[day.status] || day.status) + (day.date ? ' · ' + longDate(day.date) : '');
    return chip;
  }

  function historyBar(count) {
    const bar = logNode('span', 'pilot-hist-bar');
    bar.setAttribute('aria-hidden', 'true');
    const fill = logNode('span');
    fill.style.width = (percent(count) ?? 0) + '%';
    bar.append(fill);
    return bar;
  }

  function weekBlock(week, open) {
    const details = logNode('details', 'pilot-hist-week');
    details.open = open;
    details.dataset.week = String(week.global);
    const summary = logNode('summary', 'pilot-hist-week-head');
    const title = logNode('span', 'pilot-hist-week-title');
    title.append(logNode('strong', '', 'Semana ' + week.week), logNode('small', '', week.monday ? rangeText(week.monday, week.sunday) : 'Sin fecha'));
    const chips = logNode('span', 'pilot-hist-chips');
    chips.append(...week.days.map(dayChip));
    const count = logNode('span', 'pilot-hist-count', tallyText(week.count));
    if (week.count.due && week.count.done === week.count.due) count.dataset.level = 'ok';
    else if (week.count.due && !week.count.done) count.dataset.level = 'alert';
    summary.append(title, chips, count);
    const cardioTotal = Math.round(week.sessions.reduce((total, session) => total + cardioMinutes(session), 0));
    if (cardioTotal) summary.append(logNode('span', 'pilot-hist-feel', 'Cardio ' + cardioTotal + ' min'));
    if (week.checkin) {
      const feel = logNode('span', 'pilot-hist-feel', week.checkin.score === null ? 'Encuesta: comentario'
        : 'Se siente ' + checkinWord(week.checkin.score).toLowerCase() + ' · ' + scoreText(week.checkin.score) + '/5');
      feel.dataset.level = week.checkin.score === null ? '' : week.checkin.score < 2.5 ? 'alert' : week.checkin.score >= 3.5 ? 'ok' : '';
      summary.append(feel);
    }
    details.append(summary);
    const body = logNode('div', 'pilot-hist-week-body');
    if (week.checkin) {
      const lows = week.checkin.low?.length ? ' Bajo: ' + week.checkin.low.join(', ').toLowerCase() + '.' : '';
      const note = logNode('p', 'pilot-hist-checkin', 'Encuesta de la semana: ' +
        (week.checkin.score === null ? 'sin puntaje.' : checkinWord(week.checkin.score).toLowerCase() + ' (' + scoreText(week.checkin.score) + ' de 5).') + lows);
      if (week.checkin.comment) note.append(logNode('q', '', week.checkin.comment));
      body.append(note);
    }
    const list = logNode('ol', 'pilot-log-list');
    list.append(...week.sessions.map(session => logSessionItem(session, false)));
    const logged = new Set(week.sessions.map(session => session.day));
    for (const day of week.days.filter(item => !logged.has(item.day))) {
      const item = logNode('li', 'pilot-log-session pilot-hist-pending');
      item.dataset.status = day.status;
      item.append(logNode('span', '', 'Día ' + day.day + (day.date ? ' · ' + longDate(day.date) : '') + ' — ' + (dayStatusText[day.status] || '')));
      list.append(item);
    }
    body.append(list);
    details.append(body);
    return details;
  }

  function monthBlock(month, openWeek) {
    const details = logNode('details', 'pilot-hist-month');
    details.dataset.month = String(month.month);
    details.open = month.weeks.some(week => week.global === openWeek);
    const summary = logNode('summary', 'pilot-hist-month-head');
    const title = logNode('span', 'pilot-hist-month-title');
    title.append(logNode('strong', '', 'Mes ' + month.inQuarter),
      logNode('small', '', 'Trimestre ' + month.quarter + (month.from ? ' · ' + rangeText(month.from, month.to) : '')));
    const weeks = logNode('span', 'pilot-hist-mini');
    weeks.setAttribute('aria-hidden', 'true');
    for (let number = 1; number <= 4; number++) {
      const week = month.weeks.find(item => item.week === number);
      const mark = logNode('span', '', 'S' + number);
      mark.dataset.status = week ? (week.count.due ? (week.count.done === week.count.due ? 'complete' : week.count.done || week.count.partial ? 'partial' : 'missed') : 'planned') : 'empty';
      weeks.append(mark);
    }
    const score = logNode('span', 'pilot-hist-score');
    const value = percent(month.count);
    score.append(logNode('strong', '', value === null ? '—' : value + ' %'), logNode('small', '', tallyText(month.count)), historyBar(month.count));
    summary.append(title, weeks, score);
    const body = logNode('div', 'pilot-hist-month-body');
    const tools = logNode('div', 'pilot-hist-tools');
    const pdf = logNode('button', 'pilot-secondary pilot-hist-pdf', 'PDF del mes ' + month.inQuarter);
    pdf.type = 'button';
    pdf.dataset.month = String(month.month);
    tools.append(pdf);
    body.append(tools, ...month.weeks.map(week => weekBlock(week, week.global === openWeek)));
    details.append(summary, body);
    return details;
  }

  // Semana que se abre sola: la actual o, si no, la última con algo registrado.
  function defaultWeek(log) {
    const current = log.summary?.currentWeek;
    if (current && logGroups.some(month => month.weeks.some(week => week.global === current))) return current;
    const logged = logGroups.flatMap(month => month.weeks).filter(week => week.sessions.some(session => session.status !== 'missed'));
    return logged.at(-1)?.global ?? logGroups.at(-1)?.weeks.at(-1)?.global ?? null;
  }

  function renderHistory() {
    const quarters = [...new Set(logGroups.map(month => month.quarter))];
    logQuarters.hidden = quarters.length < 2;
    logQuarters.replaceChildren(...quarters.map(quarter => {
      const button = logNode('button', 'pilot-hist-quarter', 'Trimestre ' + quarter);
      button.type = 'button';
      button.dataset.quarter = String(quarter);
      button.setAttribute('aria-pressed', String(quarter === logQuarter));
      return button;
    }));
    const openWeek = defaultWeek(logData);
    logMonths.replaceChildren(...logGroups.filter(month => month.quarter === logQuarter).map(month => monthBlock(month, openWeek)));
  }

  logQuarters.addEventListener('click', event => {
    const button = event.target.closest('.pilot-hist-quarter');
    if (!button) return;
    logQuarter = Number(button.dataset.quarter);
    renderHistory();
  });
  logMonths.addEventListener('click', event => {
    const button = event.target.closest('.pilot-hist-pdf');
    if (button) printLog(Number(button.dataset.month));
  });

  /* ── PDF: informe ordenado por mes y semana; el navegador lo guarda como PDF ── */
  function printSetText(values, scale) {
    return setParts(values, scale).join(' · ');
  }
  function printSession(session) {
    const block = logNode('section', 'print-session');
    const place = ['Día ' + session.day, session.date ? longDate(session.date) : 'Sin fecha'];
    if (session.title) place.push(session.title);
    if (session.mode === 'casa') place.push('Casa');
    const head = logNode('h4', '', place.join(' · '));
    head.append(logNode('span', 'print-badge', logStatusText[session.status] || ''));
    block.append(head);
    const meta = [];
    if (session.effort) meta.push('RPE de la sesión ' + session.effort);
    if (session.sleep) meta.push('Sueño ' + sleepText(session.sleep));
    if (session.cardio?.length) meta.push('Cardio: ' + session.cardio.map(item => [item.type, item.minutes ? item.minutes + ' min' : ''].filter(Boolean).join(' ')).join(', '));
    if (meta.length) block.append(logNode('p', 'print-meta', meta.join(' · ')));
    if (session.comment) block.append(logNode('p', 'print-comment', 'Comentario: «' + session.comment + '»'));
    if (!session.exercises.length) return block;
    const table = logNode('table', 'print-table');
    const headRow = logNode('tr');
    for (const label of ['Ejercicio', 'Serie', 'Objetivo', 'Hizo', '']) headRow.append(logNode('th', '', label));
    const thead = logNode('thead');
    thead.append(headRow);
    const tbody = logNode('tbody');
    for (const exercise of session.exercises) {
      if (exercise.cardio) {
        const row = logNode('tr', 'print-first');
        const name = logNode('td', 'print-ex', exercise.name);
        if (exercise.note) name.append(logNode('small', '', 'Nota: ' + exercise.note));
        row.append(name, logNode('td', '', 'Cardio'), logNode('td', '', cardioTarget(exercise.cardio) || '—'),
          logNode('td', exercise.cardio.below ? 'print-below' : '', cardioDid(exercise.cardio) || (exercise.cardio.done ? 'Hecho' : 'Sin anotar')),
          logNode('td', 'print-done', exercise.cardio.done ? '✓' : ''));
        tbody.append(row);
        continue;
      }
      const sets = exercise.sets.length ? exercise.sets : [null];
      sets.forEach((set, index) => {
        const row = logNode('tr', index === 0 ? 'print-first' : '');
        if (index === 0) {
          const name = logNode('td', 'print-ex', exercise.name);
          name.rowSpan = sets.length;
          if (exercise.change) name.append(logNode('small', '', 'En vez de ' + exercise.change.from));
          if (exercise.note) name.append(logNode('small', '', 'Nota: ' + exercise.note));
          row.append(name);
        }
        row.append(logNode('td', '', set ? String(index + 1) + (set.type ? ' ' + set.type : '') : '—'),
          logNode('td', '', set ? printSetText(set.target, exercise.scale) || '—' : '—'),
          logNode('td', set?.below ? 'print-below' : '', set ? printSetText(set.actual, exercise.scale) || (set.done ? 'Hecha' : 'Sin anotar') : 'Sin series'),
          logNode('td', 'print-done', set?.done ? '✓' : ''));
        tbody.append(row);
      });
    }
    table.append(thead, tbody);
    block.append(table);
    return block;
  }

  function printReport(months, period) {
    const report = logNode('article', 'print-report');
    const head = logNode('header', 'print-head');
    head.append(logNode('p', 'print-brand', 'StrengthLab · Registro de entrenamientos'),
      logNode('h1', '', clientName(logClient)), logNode('p', 'print-period', period + ' · Generado el ' + longDate(logData.today).toLowerCase()));
    const all = tally(months.flatMap(month => month.weeks.flatMap(week => week.days)));
    const stats = logNode('p', 'print-stats', tallyText(all) + (percent(all) === null ? '' : ' (' + percent(all) + ' %)') + ' · ' +
      months.reduce((total, month) => total + month.weeks.reduce((sum, week) => sum + week.sessions.filter(s => s.status !== 'missed').length, 0), 0) + ' entrenamientos registrados');
    head.append(stats);
    report.append(head);
    for (const month of months) {
      const section = logNode('section', 'print-month');
      const value = percent(month.count);
      section.append(logNode('h2', '', 'Mes ' + month.inQuarter + ' · Trimestre ' + month.quarter +
        (month.from ? ' · ' + rangeText(month.from, month.to) : '') + ' — ' + tallyText(month.count) + (value === null ? '' : ' (' + value + ' %)')));
      for (const week of month.weeks) {
        const block = logNode('section', 'print-week');
        block.append(logNode('h3', '', 'Semana ' + week.week + (week.monday ? ' · ' + rangeText(week.monday, week.sunday) : '') + ' — ' + tallyText(week.count)));
        if (week.checkin) {
          block.append(logNode('p', 'print-meta', 'Encuesta: ' + (week.checkin.score === null ? 'sin puntaje' : checkinWord(week.checkin.score).toLowerCase() + ' (' + scoreText(week.checkin.score) + ' de 5)') +
            (week.checkin.low?.length ? ' · Bajo: ' + week.checkin.low.join(', ').toLowerCase() : '') + (week.checkin.comment ? ' · «' + week.checkin.comment + '»' : '')));
        }
        const logged = new Set(week.sessions.map(session => session.day));
        const pending = week.days.filter(day => !logged.has(day.day));
        if (pending.length) block.append(logNode('p', 'print-meta', pending.map(day => 'Día ' + day.day + ': ' + (dayStatusText[day.status] || '').toLowerCase()).join(' · ')));
        block.append(...week.sessions.filter(session => session.status !== 'missed').map(printSession));
        section.append(block);
      }
      report.append(section);
    }
    return report;
  }

  function printLog(month) {
    if (!logData || !logClient) return;
    const months = month ? logGroups.filter(item => item.month === month) : logGroups;
    if (!months.length) return;
    const period = month ? 'Mes ' + months[0].inQuarter + ' del trimestre ' + months[0].quarter
      : 'Historial completo' + (months[0].from ? ' · desde ' + longDate(months[0].from).toLowerCase() : '');
    let host = document.getElementById('pilot-print');
    if (!host) {
      host = document.createElement('div');
      host.id = 'pilot-print';
      document.body.append(host);
    }
    host.replaceChildren(printReport(months, period));
    const title = document.title;
    const slug = searchText(clientName(logClient)).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cliente';
    // El nombre del PDF sale del título de la página.
    document.title = 'registros-' + slug + (month ? '-mes-' + months[0].inQuarter + '-t' + months[0].quarter : '') + '-' + logData.today;
    document.documentElement.classList.add('pilot-printing');
    const done = () => {
      window.removeEventListener('afterprint', done);
      document.documentElement.classList.remove('pilot-printing');
      document.title = title;
      host.replaceChildren();
    };
    window.addEventListener('afterprint', done);
    logStatus.textContent = 'En la ventana de impresión elige «Guardar como PDF».';
    window.print();
  }
  logPdf.addEventListener('click', () => printLog(null));

  async function loadLog() {
    const ticket = ++logTicket;
    logData = undefined;
    logGroups = [];
    logMonths.replaceChildren();
    logQuarters.hidden = true;
    logPdf.disabled = true;
    logSummary.hidden = true;
    logAlert.hidden = true;
    logCheckins.hidden = true;
    logSessions.hidden = true;
    logRetry.hidden = true;
    logExport.disabled = true;
    logStatus.textContent = 'Cargando registros…';
    try {
      const params = new URLSearchParams({ clientId: logClient.id, today: isoDay(new Date()) });
      const log = await request('coach/client-log?' + params);
      if (ticket !== logTicket) return;
      logStatus.textContent = '';
      logData = log;
      rememberActivity(logClient.id, log);
      renderLogSummary(log);
      renderLogCheckins(log.checkins);
      logGroups = groupLog(log);
      const openWeek = defaultWeek(log);
      logQuarter = openWeek ? Math.ceil(openWeek / 12) : logGroups[0]?.quarter || 1;
      logSessions.hidden = !logGroups.length;
      logExport.disabled = !log.sessions.some(session => session.status !== 'missed');
      logPdf.disabled = !logGroups.length;
      renderHistory();
    } catch (error) {
      if (ticket !== logTicket) return;
      if (isSessionChange(error)) lockAndReload();
      else if (error.code === 'client_not_found') {
        logStatus.textContent = 'No encontramos esa cuenta. Actualiza la lista de clientes.';
      } else {
        logStatus.textContent = 'No pudimos cargar los registros. Inténtalo de nuevo.';
        logRetry.hidden = false;
      }
    }
  }

  function openLog(client, button) {
    if (!routineEditor.hidden) {
      if (routineBusy || importBusy || !leaveRoutineEdits()) return;
      resetImport('', { clearText: true });
      routineEditor.hidden = true;
      routineForm.hidden = true;
    }
    planSection.hidden = true;
    logClient = client;
    logTrigger = button;
    logClientLabel.textContent = clientName(client) === client.email ? client.email : clientName(client) + ' · ' + client.email;
    logSection.hidden = false;
    logHeading.focus();
    loadLog();
  }

  document.getElementById('pilot-log-close').addEventListener('click', () => {
    logTicket++;
    logSection.hidden = true;
    (logTrigger?.isConnected ? logTrigger : coachInvite.querySelector('input')).focus();
  });
  document.getElementById('pilot-log-routine').addEventListener('click', () => openRoutine(logClient, logTrigger));
  logRetry.addEventListener('click', loadLog);

  /* ── Ver rutina: la semana completa del cliente, día por día ── */
  const planSection = document.getElementById('pilot-coach-plan');
  const planHeading = document.getElementById('pilot-plan-title');
  const planClientLabel = document.getElementById('pilot-plan-client');
  const planMode = document.getElementById('pilot-plan-mode');
  const planQuarter = document.getElementById('pilot-plan-quarter');
  const planWeekText = document.getElementById('pilot-plan-week');
  const planPrev = document.getElementById('pilot-plan-prev');
  const planNext = document.getElementById('pilot-plan-next');
  const planWeeks = document.getElementById('pilot-plan-weeks');
  const planStatus = document.getElementById('pilot-plan-status');
  const planDays = document.getElementById('pilot-plan-days');
  const plan = { client: null, trigger: null, week: 1, data: null, log: null, ticket: 0, busy: false };
  const restText = seconds => !seconds ? '' : seconds % 60 ? Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0') + ' min' : seconds / 60 + ' min';
  const repsText = reps => /^[\d\s–-]+$/.test(reps) ? reps + ' reps' : reps;

  function planSlot(day) {
    const month = Math.ceil(plan.week / 4);
    return { mode: planMode.value, quarter: planQuarter.value, month: String(month), week: String((plan.week - 1) % 4 + 1), ...(day ? { day: String(day) } : {}) };
  }

  // «3 × 8–10 · RPE 8 · 80 kg · Descanso 2 min»
  function prescription(exercise) {
    if (isTimed(exercise)) return cardioGoal(exercise);
    const parts = [exercise.sets + ' × ' + (exercise.series ? 'por serie' : repsText(exercise.reps || '—'))];
    if (!exercise.series && exercise.rpe) parts.push(exercise.effort.toUpperCase() + ' ' + exercise.rpe.replace('.', ','));
    if (!exercise.series && exercise.weight) parts.push(exercise.weight.replace('.', ',') + ' kg');
    if (exercise.rest) parts.push('Descanso ' + restText(Number(exercise.rest)));
    return parts.join(' · ');
  }

  // Lo último que registró el cliente en ese cardio: «Última vez: 22 min · 8 km · 21,8 km/h · Moderado (15 dic)».
  function lastCardioText(name) {
    for (const session of plan.log?.sessions || []) {
      const found = session.exercises.find(item => item.cardio?.done && item.cardio.minutes && plainText(item.name) === plainText(name));
      if (found) return 'Última vez: ' + cardioDid(found.cardio) + (session.date ? ' (' + shortDate(session.date) + ')' : '');
    }
    return '';
  }
  // Cardio de la semana que se está viendo: lo pautado y lo que lleva hecho.
  function renderPlanCardio() {
    const line = document.getElementById('pilot-plan-cardio');
    for (const last of planDays.querySelectorAll('.pilot-plan-cardio')) last.textContent = lastCardioText(last.dataset.name);
    const timed = (plan.data?.days || []).map(day => day.exercises
      .reduce((total, exercise) => total + cardio.plannedMinutes(exercise, groupOf(exercise.name)), 0)).filter(Boolean);
    const slot = planSlot();
    const month = (Number(slot.quarter) - 1) * 3 + Number(slot.month);
    const done = Math.round((plan.log?.sessions || []).filter(session => session.mode === slot.mode && session.month === month && session.week === Number(slot.week))
      .reduce((total, session) => total + cardioMinutes(session), 0));
    line.hidden = !timed.length && !done;
    line.textContent = 'Cardio de la semana: ' + [timed.length ? Math.max(1, Math.round(timed.reduce((a, b) => a + b, 0))) + ' min pautados en ' + plural(timed.length, 'día', 'días') : 'sin pauta',
      done ? 'lleva ' + done + ' min hechos' : plan.log ? 'aún sin registrar' : ''].filter(Boolean).join(' · ');
  }

  function planExercise(exercise, index, day) {
    const item = document.createElement('li');
    item.className = 'pilot-plan-exercise';
    const photo = photoNode(exercise.name, 'pilot-plan-photo');
    if (photo) item.append(photo);
    else {
      const number = document.createElement('span');
      number.className = 'pilot-plan-photo is-empty';
      number.textContent = String(index + 1);
      item.append(number);
    }
    const body = document.createElement('div');
    body.className = 'pilot-plan-body';
    const name = document.createElement('strong');
    name.textContent = exercise.name;
    const line = document.createElement('span');
    line.className = 'pilot-plan-line';
    line.textContent = prescription(exercise);
    body.append(name, line);
    if (isTimed(exercise)) {
      const last = document.createElement('span');
      last.className = 'pilot-plan-cardio';
      last.dataset.name = exercise.name;
      last.textContent = lastCardioText(exercise.name);
      body.append(last);
    }
    if (exercise.series) {
      const sets = document.createElement('ol');
      sets.className = 'pilot-plan-sets';
      exercise.series.forEach((set, setIndex) => {
        const row = document.createElement('li');
        const goal = [set.type, repsText(set.reps), set.rpe ? exercise.effort.toUpperCase() + ' ' + set.rpe.replace('.', ',') : '',
          set.weight ? set.weight.replace('.', ',') + ' kg' : ''].filter(Boolean).join(' · ');
        row.textContent = 'S' + (setIndex + 1) + ': ' + goal + (set.note ? ' — ' + set.note : '');
        sets.append(row);
      });
      body.append(sets);
    }
    if (exercise.note) {
      const note = document.createElement('span');
      note.className = 'pilot-plan-note';
      note.textContent = exercise.note;
      body.append(note);
    }
    item.append(body);
    if (day.editable) {
      const tools = document.createElement('span');
      tools.className = 'pilot-plan-tools';
      const adjust = document.createElement('button');
      adjust.type = 'button';
      adjust.className = 'pilot-plan-adjust';
      adjust.dataset.day = String(day.day);
      adjust.dataset.index = String(index);
      adjust.textContent = 'Ajustar';
      adjust.setAttribute('aria-label', 'Ajustar ' + exercise.name + ' del Día ' + day.day);
      const swap = document.createElement('button');
      swap.type = 'button';
      swap.className = 'pilot-plan-swap';
      swap.dataset.day = String(day.day);
      swap.dataset.index = String(index);
      swap.textContent = 'Cambiar';
      swap.setAttribute('aria-label', 'Cambiar ' + exercise.name + ' del Día ' + day.day);
      tools.append(adjust, swap);
      item.append(tools);
      // Tocar el ejercicio también abre el ajuste rápido.
      item.dataset.day = String(day.day);
      item.dataset.index = String(index);
      item.classList.add('is-editable');
    }
    return item;
  }

  const planStatusText = { complete: 'Hecho', partial: 'A medias', none: '' };
  function planDayCard(day) {
    const card = document.createElement('article');
    card.className = 'pilot-plan-day';
    card.dataset.status = day.exercises.length ? day.status : 'empty';
    const head = document.createElement('div');
    head.className = 'pilot-plan-day-head';
    const title = document.createElement('h3');
    title.textContent = 'Día ' + day.day + (day.title ? ' · ' + day.title : '');
    const badge = document.createElement('span');
    badge.className = 'pilot-plan-badge';
    badge.textContent = !day.exercises.length ? 'Sin rutina' : planStatusText[day.status] || (day.exercises.length + (day.exercises.length === 1 ? ' ejercicio' : ' ejercicios'));
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'pilot-plan-edit pilot-secondary';
    edit.dataset.day = String(day.day);
    edit.textContent = !day.exercises.length ? 'Asignar día' : day.editable ? 'Editar día' : 'Ver registros';
    head.append(title, badge, edit);
    card.append(head);
    if (!day.editable && day.exercises.length) {
      const locked = document.createElement('p');
      locked.className = 'pilot-plan-locked';
      locked.textContent = 'Ya lo registró: lo pautado queda como estaba. Sus series están en «Ver registros».';
      card.append(locked);
    }
    if (day.exercises.length) {
      const list = document.createElement('ol');
      list.className = 'pilot-plan-list';
      list.append(...day.exercises.map((exercise, index) => planExercise(exercise, index, day)));
      card.append(list);
    } else {
      const empty = document.createElement('p');
      empty.className = 'pilot-plan-empty';
      empty.textContent = 'Este día aún no tiene ejercicios.';
      card.append(empty);
    }
    if (day.editable && day.exercises.length < 20) {
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'pilot-plan-add';
      add.dataset.day = String(day.day);
      add.textContent = '+ Añadir ejercicio';
      add.setAttribute('aria-label', 'Añadir un ejercicio al Día ' + day.day);
      card.append(add);
    }
    return card;
  }

  function renderPlanWeeks() {
    const quarter = Number(planQuarter.value);
    const now = (plan.log?.summary || clientActivity.get(plan.client?.id)?.summary)?.currentWeek ?? null;
    const calendar = plan.log?.calendar || [];
    planWeeks.replaceChildren(...Array.from({ length: 12 }, (_, index) => {
      const inQuarter = index + 1;
      const week = (quarter - 1) * 12 + inQuarter;
      const days = modeDays(calendar, week, planMode.value);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'pilot-week';
      button.dataset.week = String(inQuarter);
      button.dataset.status = weekStatus(days);
      if (week === now) button.dataset.current = 'true';
      button.setAttribute('aria-pressed', String(inQuarter === plan.week));
      const number = document.createElement('span');
      number.className = 'pilot-week-num';
      number.textContent = 'S' + inQuarter;
      const dots = document.createElement('span');
      dots.className = 'pilot-week-dots';
      dots.setAttribute('aria-hidden', 'true');
      for (const day of days) {
        const dot = document.createElement('i');
        dot.dataset.status = day.status;
        dots.append(dot);
      }
      button.append(number, dots);
      if (week === now) {
        const here = document.createElement('span');
        here.className = 'pilot-week-now';
        here.textContent = 'Hoy';
        button.append(here);
      }
      button.setAttribute('aria-label', 'Semana ' + inQuarter + (week === now ? ', semana actual' : ''));
      return button;
    }));
    const place = { month: Math.ceil(plan.week / 4), week: (plan.week - 1) % 4 + 1 };
    planWeekText.textContent = 'Semana ' + plan.week + ' de 12 · Mes ' + place.month + ' · Sem. ' + place.week;
    planPrev.disabled = plan.week <= 1;
    planNext.disabled = plan.week >= 12;
  }

  function renderPlanDays() {
    if (!plan.data) {
      planDays.replaceChildren();
      document.getElementById('pilot-plan-cardio').hidden = true;
      return;
    }
    const scheduled = (plan.client.schedule || [1, 2, 3, 4, 5]).map((value, index) => value ? index + 1 : null).filter(Boolean);
    const days = plan.data.days.filter(day => scheduled.includes(day.day) || day.exercises.length);
    planDays.replaceChildren(...days.map(planDayCard));
    renderPlanCardio();
  }

  async function loadPlanWeek() {
    const ticket = ++plan.ticket;
    plan.data = null;
    renderPlanWeeks();
    renderPlanDays();
    planStatus.textContent = 'Cargando la semana…';
    try {
      const data = await request('coach/routine-week?' + new URLSearchParams({ clientId: plan.client.id, ...planSlot() }));
      if (ticket !== plan.ticket) return;
      plan.data = data;
      planStatus.textContent = data.days.some(day => day.exercises.length) ? '' : 'Esta semana todavía no tiene rutina. Usa «Asignar día» o «Abrir editor».';
      renderPlanDays();
    } catch (error) {
      if (ticket !== plan.ticket) return;
      if (isSessionChange(error)) lockAndReload();
      else planStatus.textContent = 'No pudimos cargar la semana. Inténtalo de nuevo.';
    }
  }

  async function loadPlanLog() {
    if (plan.client?.status !== 'active') return;
    const client = plan.client;
    try {
      const log = await request('coach/client-log?' + new URLSearchParams({ clientId: client.id, today: isoDay(new Date()) }));
      if (client !== plan.client) return;
      plan.log = log;
      rememberActivity(client.id, log);
      renderPlanWeeks();
      renderPlanCardio();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
    }
  }

  function openPlan(client, button, slot) {
    if (!routineEditor.hidden) {
      if (routineBusy || importBusy || !leaveRoutineEdits()) return;
      resetImport('', { clearText: true });
      routineEditor.hidden = true;
      routineForm.hidden = true;
    }
    logTicket++;
    logSection.hidden = true;
    plan.client = client;
    plan.trigger = button;
    plan.log = null;
    planClientLabel.textContent = clientName(client);
    planHeading.textContent = 'Rutina de ' + clientName(client);
    // Por defecto, la semana en la que va el cliente.
    const now = clientActivity.get(client.id)?.summary?.currentWeek;
    const place = slot ? null : now ? planPlace(now) : null;
    planMode.value = slot?.mode || 'gimnasio';
    planQuarter.value = String(slot?.quarter || place?.quarter || 1);
    plan.week = slot ? (Number(slot.month) - 1) * 4 + Number(slot.week) : place?.inQuarter || 1;
    planSection.hidden = false;
    planHeading.focus();
    loadPlanWeek();
    loadPlanLog();
  }

  function showPlanWeek(week) {
    if (week < 1 || week > 12 || week === plan.week) return;
    plan.week = week;
    loadPlanWeek();
  }
  planPrev.addEventListener('click', () => showPlanWeek(plan.week - 1));
  planNext.addEventListener('click', () => showPlanWeek(plan.week + 1));
  planWeeks.addEventListener('click', event => {
    const button = event.target.closest('.pilot-week');
    if (button) showPlanWeek(Number(button.dataset.week));
  });
  planMode.addEventListener('change', loadPlanWeek);
  planQuarter.addEventListener('change', () => {
    renderPlanWeeks();
    loadPlanWeek();
  });
  document.getElementById('pilot-plan-close').addEventListener('click', () => {
    plan.ticket++;
    planSection.hidden = true;
    (plan.trigger?.isConnected ? plan.trigger : coachInvite.querySelector('input')).focus();
  });
  document.getElementById('pilot-plan-edit').addEventListener('click', () => {
    openRoutine(plan.client, plan.trigger, planEditSlot());
  });
  function planEditSlot() {
    // Si la semana aún está cargando, sirve el día pendiente que ya se conoce de la semana en curso.
    const { currentWeek, nextDay } = clientActivity.get(plan.client.id)?.summary || {};
    const pending = !plan.data && currentWeek === (Number(planQuarter.value) - 1) * 12 + plan.week ? nextDay : null;
    return planSlot(plan.data?.days.find(day => day.exercises.length && day.editable)?.day || pending ||
      (plan.client.schedule || [1]).findIndex(Boolean) + 1 || 1);
  }
  document.getElementById('pilot-routine-week').addEventListener('click', event => {
    if (!routineClient) return;
    openPlan(routineClient, routineTrigger, routineLocationValues());
  });

  planDays.addEventListener('click', event => {
    let button = event.target.closest('button');
    // Tocar la tarjeta de un ejercicio (no un botón) abre el ajuste rápido.
    if (!button) {
      const card = event.target.closest('.pilot-plan-exercise.is-editable');
      if (card) button = card.querySelector('.pilot-plan-adjust');
    }
    if (!button || plan.busy || !plan.data) return;
    const day = plan.data.days.find(item => item.day === Number(button.dataset.day));
    if (!day) return;
    if (button.classList.contains('pilot-plan-adjust')) {
      openQuick(day, Number(button.dataset.index), button);
      return;
    }
    if (button.classList.contains('pilot-plan-add')) {
      openSwapPicker({
        name: '', mode: planMode.value, trigger: button,
        confirmText: 'Añadir ejercicio',
        hintText: 'Se añade al final del Día ' + day.day + ' con 3 series de 8–10 (el cardio, con 20 min). Después lo ajustas.',
        onPick: name => addInPlan(day, name),
      });
      return;
    }
    if (button.classList.contains('pilot-plan-edit')) {
      if (day.exercises.length && !day.editable) {
        openLog(plan.client, button);
        planSection.hidden = true;
        return;
      }
      planSection.hidden = true;
      openRoutine(plan.client, button, planSlot(day.day));
      return;
    }
    if (button.classList.contains('pilot-plan-swap')) {
      const exercise = day.exercises[Number(button.dataset.index)];
      openSwapPicker({
        name: exercise.name, mode: planMode.value, trigger: button,
        onPick: name => swapInPlan(day, Number(button.dataset.index), name),
      });
    }
  });

  // Guarda un día entero desde «Ver rutina». Devuelve true si quedó guardado.
  async function saveDayInPlan(day, exercises, done, report = planStatus) {
    plan.busy = true;
    report.textContent = 'Guardando…';
    try {
      await request('coach/routine', 'PUT', {
        clientId: plan.client.id, ...planSlot(day.day), version: plan.data.version, daySign: day.daySign,
        title: day.title, exercises,
      });
      await loadPlanWeek();
      planStatus.textContent = done + ' El cliente lo verá al abrir su app.';
      loadActivity(true);
      loadPlanLog();
      return true;
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else if (error.code === 'state_conflict' || error.code === 'routine_logged') {
        report.textContent = 'El cliente cambió o registró este día recién. Recargamos la semana: inténtalo otra vez.';
        loadPlanWeek();
      } else report.textContent = error.message || 'No pudimos guardar el cambio. Inténtalo de nuevo.';
      return false;
    } finally {
      plan.busy = false;
    }
  }
  const repeatedIn = (day, name, skip) => day.exercises.some((other, position) => position !== skip && plainText(other.name) === plainText(name));
  const withoutWeight = item => ({ ...item, weight: '', ...(item.series ? { series: item.series.map(set => ({ ...set, weight: '' })) } : {}) });

  // Cambia un ejercicio sin abrir el editor: guarda ese día con el nombre nuevo y sin los kg anteriores.
  async function swapInPlan(day, index, name) {
    const exercise = day.exercises[index];
    if (repeatedIn(day, name, index)) {
      planStatus.textContent = name + ' ya está en el Día ' + day.day + '. Elige otro.';
      return;
    }
    const exercises = day.exercises.map((item, position) => position !== index ? item : cardio.adapt(withoutWeight(item), name, groupOf(name)));
    await saveDayInPlan(day, exercises, 'Listo: ' + exercise.name + ' cambiado por ' + name + ' en el Día ' + day.day + '.');
  }

  // Añade un ejercicio al final del día y abre su ajuste rápido.
  async function addInPlan(day, name) {
    if (repeatedIn(day, name, -1)) {
      planStatus.textContent = name + ' ya está en el Día ' + day.day + '. Elige otro.';
      return;
    }
    const exercise = cardio.adapt({ name: '', sets: 3, reps: '8–10', weight: '', rpe: '', effort: 'rpe', rest: '', note: '', tipo: '', rir: '' }, name, groupOf(name));
    const saved = await saveDayInPlan(day, [...day.exercises, exercise], 'Listo: ' + name + ' añadido al Día ' + day.day + '.');
    const fresh = saved && plan.data?.days.find(item => item.day === day.day);
    if (fresh) openQuick(fresh, fresh.exercises.length - 1, planDays.querySelector('.pilot-plan-add[data-day="' + day.day + '"]'));
  }

  /* ── Ajuste rápido de un ejercicio (pensado para el teléfono) ── */
  const quickDialog = document.getElementById('pilot-quick');
  const quickRest = [['', 'Sin'], ['120', '2 min'], ['180', '3 min'], ['240', '4 min'], ['300', '5 min']];
  const quickRepOptions = ['6–8', '8–10', '10–12', '12–15', 'Al fallo', 'AMRAP', 'RIR 1', 'RIR 2'];
  const effortSteps = effort => effort === 'rir' ? ['', '0', '0.5', '1', '1.5', '2', '2.5', '3', '3.5', '4', '4.5', '5']
    : ['', '5', '5.5', '6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10'];
  let quickTrigger = null;

  function quickNode(tag, className, textValue) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (textValue !== undefined) node.textContent = textValue;
    return node;
  }
  function quickButton(label, className, aria) {
    const button = quickNode('button', className, label);
    button.type = 'button';
    if (aria) button.setAttribute('aria-label', aria);
    return button;
  }
  // [−] valor [+]
  function stepper(label, show, onStep) {
    const row = quickNode('div', 'pilot-quick-row');
    const title = quickNode('span', 'pilot-quick-label', label);
    const box = quickNode('div', 'pilot-quick-stepper');
    const minus = quickButton('−', '', 'Menos ' + label.toLowerCase());
    const value = quickNode('output', 'pilot-quick-value');
    const plus = quickButton('+', '', 'Más ' + label.toLowerCase());
    minus.addEventListener('click', () => { onStep(-1); value.textContent = show(); });
    plus.addEventListener('click', () => { onStep(1); value.textContent = show(); });
    value.textContent = show();
    box.append(minus, value, plus);
    row.append(title, box);
    return row;
  }
  function chipRow(options, isOn, onPick, label) {
    const row = quickNode('div', 'pilot-quick-chips');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    const paint = () => { for (const chip of row.children) chip.setAttribute('aria-pressed', String(isOn(chip.dataset.value))); };
    for (const [value, text] of options) {
      const chip = quickButton(text, 'pilot-quick-chip');
      chip.dataset.value = value;
      chip.addEventListener('click', () => { onPick(value); paint(); });
      row.append(chip);
    }
    paint();
    row.repaint = paint;
    return row;
  }

  // Cardio: minutos (±5 o a mano), intensidad y lo último que hizo.
  function quickCardio(draft) {
    const goal = () => cardio.minutes(draft.reps) || { low: 0, high: 0 };
    const row = quickNode('div', 'pilot-quick-field');
    const label = quickNode('label', 'pilot-quick-label', 'Tiempo');
    const box = quickNode('div', 'pilot-quick-time');
    const minus = quickButton('−', '', 'Quitar 5 minutos');
    const plus = quickButton('+', '', 'Sumar 5 minutos');
    const input = quickNode('input', 'pilot-quick-input');
    input.id = 'pilot-quick-minutes';
    input.type = 'text';
    input.inputMode = 'numeric';
    input.maxLength = 7;
    label.htmlFor = input.id;
    const chips = chipRow([['10', '10'], ['15', '15'], ['20', '20'], ['30', '30'], ['45', '45'], ['60', '60']],
      value => draft.reps === value + ' min', value => set(value), 'Minutos rápidos');
    const set = value => {
      draft.reps = value ? value + ' min' : '';
      input.value = value;
      chips.repaint();
    };
    input.addEventListener('input', () => {
      const value = input.value.trim().replace(/\s*-\s*/, '–');
      draft.reps = value ? value + ' min' : '';
      chips.repaint();
    });
    minus.addEventListener('click', () => set(String(Math.max(5, Math.ceil(goal().low / 5) * 5 - 5))));
    plus.addEventListener('click', () => set(String(Math.min(180, Math.floor(goal().high / 5) * 5 + 5))));
    set(String(draft.reps || '').replace(/\s*min.*$/i, ''));
    box.append(minus, input, quickNode('span', '', 'min'), plus);
    row.append(label, box, chips);
    const intensity = quickNode('div', 'pilot-quick-field');
    const feel = quickNode('p', 'pilot-quick-hint');
    const paint = () => { feel.textContent = draft.intensity ? cardio.guide[draft.intensity] : 'Opcional. Toca otra vez para quitarla.'; };
    intensity.append(quickNode('span', 'pilot-quick-label', 'Intensidad'), chipRow(cardio.intensities.map(value => [value, value]),
      value => draft.intensity === value, value => { draft.intensity = draft.intensity === value ? '' : value; paint(); }, 'Intensidad'), feel);
    paint();
    const last = lastCardioText(draft.name);
    return [row, intensity, ...(last ? [quickNode('p', 'pilot-quick-note', last)] : [])];
  }

  function openQuick(day, index, trigger, changed) {
    const original = day.exercises[index];
    if (!original) return;
    const draft = { ...original, ...changed };
    const timed = isTimed(draft);
    const perSet = Boolean(original.series);
    quickTrigger = trigger;
    const sheet = quickNode('form', 'pilot-quick-sheet');
    sheet.method = 'dialog';

    // Cabecera: foto, nombre y dónde está.
    const head = quickNode('div', 'pilot-swap-top');
    const photo = photoNode(draft.name, 'pilot-swap-current-photo');
    const headText = quickNode('div');
    const title = quickNode('h3', '', draft.name);
    title.id = 'pilot-quick-title';
    const where = quickNode('p', '', 'Día ' + day.day + (day.title ? ' · ' + day.title : '') + ' · Semana ' + plan.week + ' · Ejercicio ' + (index + 1) + ' de ' + day.exercises.length);
    headText.append(title, where);
    const close = quickButton('✕', 'pilot-swap-close', 'Cerrar sin guardar');
    head.append(...[photo, headText, close].filter(Boolean));

    const swap = quickButton('⇄ Cambiar por otro ejercicio', 'pilot-quick-swap');
    const body = quickNode('div', 'pilot-quick-body');
    if (perSet) {
      body.append(quickNode('p', 'pilot-quick-note', 'Este ejercicio tiene metas distintas por serie (Top set, back off…). Aquí puedes cambiarlo, moverlo, quitarlo o editar su nota. Las series se ajustan en «Abrir editor».'));
    } else if (timed) {
      draft.tipo = 'Cardio';
      body.append(...quickCardio(draft));
    } else {
      if (isCardio(draft)) {
        const byTime = quickButton('Es cardio: pautar por tiempo', 'pilot-quick-swap');
        byTime.addEventListener('click', () => openQuick(day, index, trigger, cardio.adapt(draft, draft.name, groupOf(draft.name))));
        body.append(byTime);
      }
      body.append(stepper('Series', () => String(draft.sets), step => { draft.sets = Math.min(12, Math.max(1, Number(draft.sets) + step)); }));
      const repsRow = quickNode('div', 'pilot-quick-field');
      const repsLabel = quickNode('label', 'pilot-quick-label', 'Repeticiones');
      const reps = quickNode('input', 'pilot-quick-input');
      reps.type = 'text';
      reps.maxLength = 12;
      reps.value = draft.reps || '';
      reps.setAttribute('list', 'pilot-reps-options');
      reps.id = 'pilot-quick-reps';
      repsLabel.htmlFor = reps.id;
      const repsChips = chipRow(quickRepOptions.map(value => [value, value]), value => value === draft.reps, value => { draft.reps = value; reps.value = value; }, 'Repeticiones rápidas');
      reps.addEventListener('input', () => { draft.reps = reps.value.trim(); repsChips.repaint(); });
      repsRow.append(repsLabel, reps, repsChips);
      body.append(repsRow);
      const scale = quickNode('div', 'pilot-quick-row');
      const scaleChips = chipRow([['rpe', 'RPE'], ['rir', 'RIR']], value => value === draft.effort, value => {
        if (draft.effort === value) return;
        draft.effort = value;
        draft.rpe = '';
        effortRow.querySelector('output').textContent = effortShow();
      }, 'Escala de esfuerzo');
      scale.append(quickNode('span', 'pilot-quick-label', 'Esfuerzo'), scaleChips);
      const effortShow = () => draft.rpe === '' ? '—' : (draft.effort === 'rir' ? 'RIR ' : 'RPE ') + String(draft.rpe).replace('.', ',');
      const effortRow = stepper('Objetivo', effortShow, step => {
        const steps = effortSteps(draft.effort);
        const at = Math.max(0, steps.indexOf(String(Number(draft.rpe) || draft.rpe)));
        draft.rpe = steps[Math.min(steps.length - 1, Math.max(0, at + step))];
      });
      body.append(scale, effortRow);
      const weightRow = quickNode('div', 'pilot-quick-row');
      const weightLabel = quickNode('label', 'pilot-quick-label', 'Peso (kg)');
      const weight = quickNode('input', 'pilot-quick-input pilot-quick-short');
      weight.id = 'pilot-quick-weight';
      weight.inputMode = 'decimal';
      weight.maxLength = 7;
      weight.placeholder = '—';
      weight.value = String(draft.weight || '').replace('.', ',');
      weightLabel.htmlFor = weight.id;
      weight.addEventListener('input', () => { draft.weight = weight.value.trim().replace(',', '.'); });
      weightRow.append(weightLabel, weight);
      body.append(weightRow);
    }
    const restField = quickNode('div', 'pilot-quick-field');
    // Un descanso fuera de la lista (1:30, por ejemplo) también se ve, en su lugar.
    const restNow = String(draft.rest || '');
    const restOptions = quickRest.some(([value]) => value === restNow) ? quickRest
      : [...quickRest, [restNow, restText(Number(restNow))]].sort((a, b) => Number(a[0]) - Number(b[0]));
    restField.append(quickNode('span', 'pilot-quick-label', 'Descanso'),
      chipRow(restOptions, value => value === String(draft.rest || ''), value => { draft.rest = value; }, 'Descanso'));
    const noteField = quickNode('div', 'pilot-quick-field');
    const noteLabel = quickNode('label', 'pilot-quick-label', 'Nota para el cliente');
    const note = quickNode('textarea', 'pilot-quick-input');
    note.id = 'pilot-quick-note';
    note.rows = 2;
    note.maxLength = 500;
    note.placeholder = 'Ej.: baja lento, 3 segundos';
    note.value = draft.note || '';
    noteLabel.htmlFor = note.id;
    note.addEventListener('input', () => { draft.note = note.value; });
    noteField.append(noteLabel, note);
    body.append(...(timed ? [] : [restField]), noteField);

    // Orden y quitar: se guardan al momento.
    const order = quickNode('div', 'pilot-quick-order');
    const up = quickButton('↑ Subir', 'pilot-secondary');
    const down = quickButton('↓ Bajar', 'pilot-secondary');
    const remove = quickButton('Quitar', 'pilot-secondary pilot-quick-remove');
    up.disabled = index === 0;
    down.disabled = index === day.exercises.length - 1;
    order.append(up, down, remove);

    const foot = quickNode('div', 'pilot-swap-foot');
    const status = quickNode('p');
    status.setAttribute('role', 'status');
    const cancel = quickButton('Cancelar', 'pilot-secondary');
    const save = quickNode('button', 'pilot-swap-confirm', 'Guardar');
    save.type = 'submit';
    foot.append(status, cancel, save);
    sheet.append(head, swap, body, order, foot);

    const finish = () => quickDialog.close();
    close.addEventListener('click', finish);
    cancel.addEventListener('click', finish);
    const busy = on => { for (const button of sheet.querySelectorAll('button')) if (button !== close && button !== cancel) button.disabled = on; };
    const commit = async (exercises, message) => {
      busy(true);
      const saved = await saveDayInPlan(day, exercises, message, status);
      if (saved) finish();
      else busy(false);
    };
    swap.addEventListener('click', () => {
      quickDialog.close();
      openSwapPicker({ name: original.name, mode: planMode.value, trigger: quickTrigger, onPick: name => swapInPlan(day, index, name) });
    });
    const move = step => {
      const exercises = [...day.exercises];
      const [moved] = exercises.splice(index, 1);
      exercises.splice(index + step, 0, moved);
      commit(exercises, 'Listo: ' + original.name + (step < 0 ? ' subió' : ' bajó') + ' en el Día ' + day.day + '.');
    };
    up.addEventListener('click', () => move(-1));
    down.addEventListener('click', () => move(1));
    // Quitar pide un segundo toque.
    remove.addEventListener('click', () => {
      if (remove.dataset.confirm !== 'true') {
        remove.dataset.confirm = 'true';
        remove.textContent = '¿Quitar? Toca otra vez';
        return;
      }
      commit(day.exercises.filter((_, position) => position !== index), 'Listo: quitaste ' + original.name + ' del Día ' + day.day + '.');
    });
    sheet.addEventListener('submit', event => {
      event.preventDefault();
      if (timed && !cardio.minutes(draft.reps)) {
        status.textContent = 'Escribe los minutos (por ejemplo 20 o 20–30).';
        return;
      }
      if (!perSet && !String(draft.reps || '').trim()) {
        status.textContent = 'Escribe las repeticiones (por ejemplo 8–10, Al fallo o RIR 1).';
        return;
      }
      const exercise = { ...original, ...draft, sets: Number(draft.sets), reps: String(draft.reps || '').trim(), note: String(draft.note || '').trim() };
      commit(day.exercises.map((item, position) => position === index ? exercise : item), 'Listo: ' + original.name + ' ajustado en el Día ' + day.day + '.');
    });

    quickDialog.replaceChildren(sheet);
    if (!quickDialog.open) quickDialog.showModal();
    close.focus();
  }
  quickDialog.addEventListener('close', () => {
    if (quickTrigger?.isConnected) quickTrigger.focus();
    quickTrigger = null;
  });
  quickDialog.addEventListener('click', event => {
    if (event.target === quickDialog) quickDialog.close();
  });

  // Planilla de los registros (Excel, Google Sheets o Numbers): una fila por serie, separada
  // con «;» y con BOM para que Excel en español la abra con los acentos bien.
  function csvCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    // Lo que empieza como una fórmula se guarda como texto.
    if (/^[=+@\t\r]/.test(text) || /^-(?!\d)/.test(text)) text = "'" + text;
    return /[";\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function logCsv(log) {
    const rows = [['Fecha', 'Mes', 'Semana', 'Día', 'Nombre del día', 'Modo', 'Estado', 'Ejercicio', 'Serie', 'Tipo',
      'Objetivo kg', 'Objetivo reps', 'Objetivo esfuerzo', 'Kg', 'Reps', 'Esfuerzo', 'Escala', 'Hecha',
      'RPE de la sesión', 'Sueño (h)', 'Nota del cliente']];
    for (const session of log.sessions) {
      const day = [session.date || '', session.month, session.week, session.day, session.title || '',
        session.mode === 'casa' ? 'Casa' : 'Gimnasio', logStatusText[session.status] || session.status];
      const balance = [session.effort || '', session.sleep || ''];
      if (!session.exercises.length) {
        rows.push([...day, ...Array(11).fill(''), ...balance, '']);
        continue;
      }
      for (const exercise of session.exercises) {
        if (exercise.cardio) {
          rows.push([...day, exercise.name, 1, 'Cardio', '', cardioTarget(exercise.cardio), '', '', cardioDid(exercise.cardio), '', '',
            exercise.cardio.done ? 'Sí' : 'No', ...balance, exercise.note || '']);
          continue;
        }
        const sets = exercise.sets.length ? exercise.sets : [null];
        sets.forEach((set, index) => rows.push([...day, exercise.name, set ? index + 1 : '', set?.type || '',
          set?.target?.weight || '', set?.target?.reps || '', set?.target?.effort || '',
          set?.actual.weight || '', set?.actual.reps || '', set?.actual.effort || '',
          effortName(exercise.scale), set ? (set.done ? 'Sí' : 'No') : '', ...balance, index === 0 ? exercise.note || '' : '']));
      }
    }
    return '\ufeff' + rows.map(row => row.map(csvCell).join(';')).join('\r\n') + '\r\n';
  }

  logExport.addEventListener('click', () => {
    if (!logData || !logClient) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([logCsv(logData)], { type: 'text/csv;charset=utf-8' }));
    const slug = searchText(clientName(logClient)).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cliente';
    link.download = 'registros-' + slug + '-' + logData.today + '.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    const count = logData.sessions.filter(session => session.status !== 'missed').length;
    logStatus.textContent = 'Descargaste ' + count + (count === 1 ? ' entrenamiento' : ' entrenamientos') +
      (logData.more ? ', los más recientes.' : '.');
  });

  const emptyRoutineRow = () => routineRow({name:'', sets:3, reps:'', weight:'', rpe:'', rest:'', note:'', tipo:'', rir:''});
  routineAdd.addEventListener('click', () => {
    if (routineBusy || routineExercises.children.length >= 20) return;
    const row = emptyRoutineRow();
    routineExercises.append(row);
    numberRoutineRows();
    row.querySelector('[name="name"]').focus();
  });
  routineDayType.addEventListener('change', () => {
    routineDayTitleLabel.hidden = routineDayType.value !== 'otro';
    if (routineDayType.value === 'otro') routineDayTitle.focus();
    renderSuggestions();
  });
  routineDayTitle.addEventListener('input', renderSuggestions);
  routineSuggestSearch.addEventListener('input', filterSuggestions);
  // Tocar un ejercicio sugerido lo añade (en una fila vacía o al final). Tocarlo de
  // nuevo lo quita si aún no tiene datos; si ya los tiene, lleva a su fila.
  function onSuggestionClick(event) {
    const chip = event.target.closest('.pilot-suggest-chip');
    if (!chip || routineBusy) return;
    const existing = rowNamed(chip.dataset.name);
    if (existing) {
      const blank = names => names.every(name => !existing.querySelector('[name="' + name + '"]').value.trim());
      const timed = existing.dataset.cardio === 'time';
      const untouched = timed ? existing.querySelector('[name="reps"]').value === '20 min' && blank(['intensity', 'note'])
        : !existing.querySelector('[name="detail"]').checked && blank(['reps', 'weight', 'rpe', 'rest', 'note']);
      if (untouched) existing.remove();
      else if (timed) existing.querySelector('[name="minutes"]').focus();
      else (existing.querySelector('[name="setReps"]') || existing.querySelector('[name="reps"]')).focus();
      numberRoutineRows();
      return;
    }
    const rows = Array.from(routineExercises.children);
    let row = rows.find(candidate => !candidate.querySelector('[name="name"]').value.trim());
    if (!row) {
      if (rows.length >= 20) {
        routineStatus.textContent = 'Puedes asignar hasta 20 ejercicios por día.';
        return;
      }
      row = emptyRoutineRow();
      routineExercises.append(row);
    }
    row.querySelector('[name="name"]').value = chip.dataset.name;
    followCardioName(row);
    numberRoutineRows();
  }
  routineSuggestGroups.addEventListener('click', onSuggestionClick);
  routineExtraGroups.addEventListener('click', onSuggestionClick);
  routineForm.addEventListener('input', event => {
    if (event.target.name === 'name') updateSuggestionState();
    updateRoutineButtons();
  });
  // Mientras guarda, el entrenador puede seguir escribiendo: solo se bloquea cambiar de
  // día o de cliente. Lo que cambie durante el guardado queda pendiente para guardar después.
  function setRoutineSaving(saving) {
    routineSaving = saving;
    routineSlot.querySelector('fieldset').disabled = saving;
    routineClose.disabled = saving;
    routineReload.disabled = saving;
    routineSave.textContent = saving ? 'Guardando…' : 'Guardar rutina';
    routineForm.setAttribute('aria-busy', String(saving));
    updateRoutineButtons();
  }

  routineForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (routineBusy || routineSaving || routineVersion === undefined || !routineDirty()) return;
    const exercises = routineRows();
    if (!exercises.length && routineOriginal.length && !window.confirm('¿Quitar todos los ejercicios asignados a este día?')) return;
    const title = currentDayTitle();
    const plan = {clientId:routineClient.id, ...routineLocation, version:routineVersion, daySign:routineDay, exercises, title};
    routineStatus.textContent = 'Guardando rutina…';
    setRoutineSaving(true);
    try {
      const payload = await request('coach/routine', 'PUT', plan);
      routineVersion = payload.editable ? payload.version : undefined;
      routineDay = payload.daySign;
      routineOriginal = exercises;
      routineOriginalTitle = title;
      routineStatus.textContent = routineDirty()
        ? 'Guardado. Tienes cambios nuevos sin guardar.'
        : exercises.length ? 'Rutina guardada para este día.' : 'Rutina retirada de este día.';
      loadActivity(true);
      loadRoutineLog();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else if (error.code === 'routine_logged' || error.code === 'state_conflict') {
        routineVersion = undefined;
        routineReload.hidden = false;
        routineStatus.textContent = error.code === 'routine_logged'
          ? 'Se guardó un entrenamiento en este día. Elige otro día para asignar la rutina.'
          : 'El cliente cambió este mismo día mientras lo editabas. Vuelve a cargarlo para ver lo nuevo.';
      } else {
        routineStatus.textContent = error.status === 400
          ? 'Revisa nombres, series y repeticiones (8, 8–12, 12/lado o 30 s) y el descanso (15 a 600 segundos).'
          : 'No pudimos guardar la rutina. Inténtalo de nuevo.';
      }
    } finally {
      setRoutineSaving(false);
    }
  });

  /* ── Importar rutina desde un documento: Word, PDF, Excel (hoja RUTINA) o texto ── */
  const importSection = document.getElementById('pilot-import');
  const importFile = document.getElementById('pilot-import-file');
  const importStatus = document.getElementById('pilot-import-status');
  const importPreview = document.getElementById('pilot-import-preview');
  const importDays = document.getElementById('pilot-import-days');
  const importWarnings = document.getElementById('pilot-import-warnings');
  const importSchedule = document.getElementById('pilot-import-schedule');
  const importWeeks = document.getElementById('pilot-import-weeks');
  const importRange = document.getElementById('pilot-import-range');
  const importCancel = document.getElementById('pilot-import-cancel');
  const importSave = document.getElementById('pilot-import-save');
  const importPaste = document.getElementById('pilot-import-paste');
  const importText = document.getElementById('pilot-import-text');
  const importRead = document.getElementById('pilot-import-read');
  const importTemplate = document.getElementById('pilot-import-template');
  const importExample = document.getElementById('pilot-import-example');
  let importResult = null;
  let importBusy = false;
  let importTicket = 0;

  function resetImport(statusText = '', { clearText = false } = {}) {
    importTicket++;
    importResult = null;
    importFile.value = '';
    if (clearText) {
      importText.value = '';
      importPaste.open = false;
    }
    importPreview.hidden = true;
    importDays.replaceChildren();
    importWarnings.replaceChildren();
    importStatus.textContent = statusText;
  }

  function listText(items) {
    return items.length > 1 ? items.slice(0, -1).join(', ') + ' y ' + items.at(-1) : items.join('');
  }

  // Semana 1–12 del trimestre, como la numera la app del cliente.
  function importStart() {
    const location = routineLocationValues();
    return { ...location, index: (Number(location.month) - 1) * 4 + Number(location.week) - 1 };
  }

  function updateImportRange() {
    if (!importResult) return;
    const start = importStart();
    const available = 12 - start.index;
    const previous = Math.min(Number(importWeeks.value) || 1, available);
    importWeeks.replaceChildren(...Array.from({ length: available }, (_, i) => new Option(String(i + 1), String(i + 1))));
    importWeeks.value = String(previous);
    const first = start.index + 1;
    const last = start.index + Number(importWeeks.value);
    const mode = start.mode === 'casa' ? 'Casa' : 'Gimnasio';
    const steps = importResult.weeks || 1;
    let text = (first === last ? 'Semana ' + first : 'Semanas ' + first + ' a ' + last) +
      ' del trimestre ' + start.quarter + ' · ' + mode + '. Los días con entrenamientos registrados no se tocan.';
    if (steps > 1) {
      text += ' La progresión tiene ' + steps + ' semanas' +
        (Number(importWeeks.value) > steps ? '; después se repite la semana ' + steps + '.' : '.');
    }
    importRange.textContent = text;
  }

  // "3 × 10", o por series: "2 × 5 top set + 2 × 5 back off", "1 × 8 + 2 × 10".
  function importTargets(exercise) {
    if (!exercise.series) return exercise.sets + ' × ' + exercise.reps;
    const runs = [];
    for (const set of exercise.series) {
      const label = set.reps + (set.type ? ' ' + set.type.toLowerCase() : '');
      const last = runs.at(-1);
      if (last && last.label === label) last.count++;
      else runs.push({ label, count: 1 });
    }
    return runs.map(run => run.count + ' × ' + run.label).join(' + ');
  }

  // "4 × 6–8 · RPE 7 → 7,5 → 8 → 8,5": lo que cambia de una semana a otra va con flechas.
  function importSummary(day, index) {
    const exercise = day.exercises[index];
    const versions = (day.weeks || [day.exercises]).map(list =>
      list[index]?.name === exercise.name ? list[index] : list.find(item => item.name === exercise.name) || exercise);
    const decimal = value => (value ? String(value).replace('.', ',') : '');
    const arrows = (values, prefix = '', suffix = '') => {
      if (!values.some(Boolean)) return '';
      return prefix + (new Set(values).size === 1 ? values[0] : values.map(value => value || '—').join(' → ')) + suffix;
    };
    const effort = versions.some(item => item.rpe && item.effort === 'rir') ? 'RIR ' : 'RPE ';
    return [
      arrows(versions.map(importTargets)),
      arrows(versions.map(item => decimal(item.rpe)), effort),
      arrows(versions.map(item => decimal(item.weight)), '', ' kg'),
    ].filter(Boolean).join(' · ');
  }

  // Nombres de la biblioteca de ejercicios (los mismos que sugiere el editor de rutina).
  function libraryNames() {
    return Array.from(document.querySelectorAll('#pilot-routine-catalog option'), option => option.value).filter(Boolean);
  }

  // Sin días de la semana en el documento: se suman los días importados a los que ya tiene,
  // para que el cliente los vea (no se quita ninguno).
  function importSchedulePlan() {
    if (importResult.schedule) return importResult.schedule;
    const current = scheduledDays();
    const days = [...new Set([...current, ...importResult.days.map(day => day.number)])].sort((a, b) => a - b);
    return days.length === current.length ? null : scheduleFrom(days);
  }

  function renderImportPreview() {
    const { days, warnings } = importResult;
    importDays.replaceChildren(...days.map(day => {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = 'Día ' + day.number + (day.title ? ' — ' + day.title : '');
      const detail = document.createElement('span');
      detail.textContent = day.exercises.length + (day.exercises.length === 1 ? ' ejercicio: ' : ' ejercicios: ') +
        day.exercises.map((exercise, index) => exercise.name + ' (' + importSummary(day, index) + ')').join(' · ');
      item.append(title, detail);
      return item;
    }));
    importWarnings.replaceChildren(...(importResult.notices || []).map(text => {
      const item = document.createElement('li');
      item.className = 'pilot-import-notice';
      item.textContent = text;
      return item;
    }), ...warnings.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
    const schedule = importSchedulePlan();
    const planDays = (schedule || clientSchedule()).map((value, index) => value ? 'Día ' + (index + 1) : null).filter(Boolean);
    importSchedule.textContent = 'Su semana queda con ' + listText(planDays) + '. Los entrena cuando pueda, sin día de la semana fijo.';
    importPreview.hidden = false;
    // El primer mes: 4 semanas, o las que tenga la progresión si son más.
    const wanted = String(Math.max(4, importResult.weeks || 1));
    importWeeks.replaceChildren(new Option(wanted, wanted));
    importWeeks.value = wanted;
    updateImportRange();
    const total = days.reduce((sum, day) => sum + day.exercises.length, 0);
    importStatus.textContent = 'Revisa la rutina: ' + days.length + (days.length === 1 ? ' día, ' : ' días, ') + total +
      (total === 1 ? ' ejercicio' : ' ejercicios') +
      (importResult.weeks > 1 ? ', con progresión de ' + importResult.weeks + ' semanas.' : '.');
  }

  function setImportBusy(busy) {
    importBusy = busy;
    for (const control of [importFile, importWeeks, importCancel, importSave, importRead, importText]) control.disabled = busy;
  }

  async function readImport(read) {
    const ticket = ++importTicket;
    importResult = null;
    importPreview.hidden = true;
    importStatus.textContent = 'Leyendo la rutina…';
    try {
      const result = await read();
      if (ticket !== importTicket) return;
      importResult = result;
      renderImportPreview();
    } catch (error) {
      if (ticket !== importTicket) return;
      importStatus.textContent = error.code ? error.message
        : 'No pudimos leer el archivo. Usa Word (.docx), PDF, Excel (.xlsx) o texto.';
    }
  }

  importFile.addEventListener('change', () => {
    const file = importFile.files?.[0];
    if (!file) return;
    readImport(async () => window.StrengthLabDoc.parseRoutineFile(await file.arrayBuffer(), file.name, { library: libraryNames() }));
  });
  importRead.addEventListener('click', () => {
    if (!importText.value.trim()) {
      importStatus.textContent = 'Pega primero el texto de la rutina.';
      importText.focus();
      return;
    }
    importFile.value = '';
    readImport(async () => window.StrengthLabDoc.parseRoutineText(importText.value, { library: libraryNames() }));
  });
  importExample.addEventListener('click', () => {
    importText.value = window.StrengthLabDoc.templateText();
    importPaste.open = true;
    importText.focus();
    importStatus.textContent = 'Ejemplo listo: pulsa «Leer texto» para ver cómo queda, o cámbialo por la rutina del cliente.';
  });
  importTemplate.addEventListener('click', () => {
    const blob = new Blob([window.StrengthLabDoc.templateDocx()],
      { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Plantilla rutina StrengthLab.docx';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  document.getElementById('pilot-import-open').addEventListener('click', () => {
    importSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    importFile.click();
  });
  importWeeks.addEventListener('change', updateImportRange);
  routineSlot.addEventListener('change', updateImportRange);
  // Después del cambio de día (que puede deshacerse si hay cambios sin guardar).
  routineSlot.addEventListener('change', updateRoutineLock);
  importCancel.addEventListener('click', () => resetImport());

  importSave.addEventListener('click', async () => {
    if (!importResult || importBusy || routineBusy) return;
    if (routineDirty() && !window.confirm('Tienes cambios sin guardar en el día abierto. ¿Importar de todas formas?')) return;
    const start = importStart();
    const weeks = Number(importWeeks.value);
    const days = importResult.days.length;
    if (!window.confirm('¿Asignar ' + days + (days === 1 ? ' día' : ' días') + ' en ' + weeks + (weeks === 1 ? ' semana' : ' semanas') +
        '? Reemplaza la rutina asignada que aún no tenga registros.')) return;
    const exercisesBody = list => list.map(exercise => ({
      name: exercise.name, sets: exercise.sets, reps: exercise.reps, weight: exercise.weight || '', rpe: exercise.rpe,
      rir: exercise.rir, rest: exercise.rest ? String(exercise.rest) : '', note: exercise.note, tipo: exercise.tipo,
      // Meta por serie (top set, back off, "1X8 2X10") y escala RIR cuando el archivo solo trae RIR.
      ...(exercise.effort === 'rir' ? { effort: 'rir' } : {}),
      ...(exercise.series ? { series: exercise.series } : {}),
    }));
    // Una entrada por semana de la progresión; las semanas siguientes repiten la última.
    const steps = Math.min(weeks, importResult.weeks || 1);
    const schedule = importSchedulePlan();
    const body = {
      clientId: routineClient.id,
      mode: start.mode,
      quarter: Number(start.quarter),
      month: Number(start.month),
      week: Number(start.week),
      weeks,
      schedule,
      days: importResult.days.flatMap(day => (day.weeks || [day.exercises]).slice(0, steps).map((list, index) => ({
        day: day.number,
        ...(steps > 1 ? { week: index + 1 } : {}),
        title: day.title || '',
        exercises: exercisesBody(list),
      }))),
    };
    setImportBusy(true);
    importStatus.textContent = 'Importando rutina…';
    try {
      const result = await request('coach/routine-import', 'PUT', body);
      if (result.schedule) {
        routineClient.schedule = result.schedule;
        scheduleDraft = scheduledDays();
        renderSchedule();
        fillDaySelect();
      }
      const weekLabel = slot => 'Semana ' + ((slot.month - 1) * 4 + slot.week) + ' · Día ' + slot.day;
      let text = result.saved.length
        ? 'Listo: rutina asignada en ' + result.saved.length + (result.saved.length === 1 ? ' día' : ' días') +
          ' (' + weeks + (weeks === 1 ? ' semana).' : ' semanas).')
        : 'No se asignó ningún día.';
      if (result.skipped.length) {
        text += ' Se omitieron ' + result.skipped.length + ' con entrenamientos registrados: ' + result.skipped.map(weekLabel).join(', ') + '.';
      }
      resetImport(text, { clearText: true });
      importPaste.open = false;
      await loadRoutine();
      loadActivity(true);
      loadRoutineLog();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else {
        importStatus.textContent = {
          state_conflict: 'El cliente guardó cambios mientras importabas. Vuelve a intentarlo.',
          routine_logged: 'El plan de este cliente requiere revisión antes de importar.',
          invalid_routine: 'El servidor rechazó un ejercicio. Revisa series, repeticiones, RPE y descansos del archivo.',
          invalid_routine_slot: 'Las semanas elegidas pasan del final del trimestre.',
          invalid_schedule: 'Revisa los días de la rutina (Día 1 a Día 5).',
          request_too_large: 'La rutina es demasiado grande. Acorta las notas del archivo.',
        }[error.code] || 'No pudimos importar la rutina. Inténtalo de nuevo.';
      }
    } finally {
      setImportBusy(false);
    }
  });

  /* ── Novedades: altas y entrenamientos de los clientes, en el panel y como avisos ── */
  const newsList = document.getElementById('pilot-news-list');
  const newsCount = document.getElementById('pilot-news-count');
  const newsEmpty = document.getElementById('pilot-news-empty');
  const newsMore = document.getElementById('pilot-news-more');
  const pushStatus = document.getElementById('pilot-push-status');
  const pushToggle = document.getElementById('pilot-push-toggle');
  const newsPage = 5;
  let newsEvents = [];
  let newsSeen = 0;
  let newsLatest = 0;
  let newsLoaded = false;
  let newsAll = false;
  let newsTicket = 0;
  let newsTimer = 0;
  let seenTimer = 0;
  // Tocar un aviso abre la app en «#registros=<cliente>»: se abre su ficha al cargar la lista.
  let noticeClient = (() => {
    const match = /^#registros=([a-z0-9-]{1,64})$/.exec(location.hash);
    if (match) history.replaceState(null, '', location.pathname + location.search);
    return match ? match[1] : null;
  })();

  function newsTime(seconds) {
    const date = new Date(seconds * 1000);
    const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
    if (minutes < 1) return 'Ahora';
    if (minutes < 60) return 'Hace ' + minutes + ' min';
    const time = date.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
    const days = dayIndex(isoDay(new Date())) - dayIndex(isoDay(date));
    if (days === 0) return 'Hoy, ' + time;
    if (days === 1) return 'Ayer, ' + time;
    return date.toLocaleDateString('es', { day: 'numeric', month: 'short' }) + ', ' + time;
  }

  function newsText(event) {
    const { detail } = event;
    if (event.kind === 'joined') return [event.name + ' activó su cuenta', 'Ya puede entrar a su plan'];
    if (event.kind === 'app_opened') return [event.name + ' entró a la app', 'Primera vez hoy'];
    if (event.kind === 'missed_streak') {
      const since = typeof detail.since === 'string' ? ' desde el ' + longDate(detail.since) : '';
      return [event.name + ' lleva ' + (detail.missed || 2) + ' sesiones sin registrar', 'Pendientes' + since + '. Un mensaje tuyo puede ayudar.'];
    }
    if (event.kind === 'weekly_checkin') {
      const feeling = typeof detail.score === 'number' ? checkinWord(detail.score) + ' (' + scoreText(detail.score) + ' de 5)' : '';
      return [event.name + ' respondió la encuesta semanal',
        [feeling, ...(Array.isArray(detail.low) ? detail.low : []), detail.text ? '«' + detail.text + '»' : ''].filter(Boolean).join(' · ')];
    }
    const place = ['Mes ' + detail.month, 'Semana ' + detail.week, 'Día ' + detail.day];
    if (detail.title) place.push(detail.title);
    if (detail.mode === 'casa') place.push('Casa');
    if (event.kind === 'session_started') return [event.name + ' empezó a entrenar', place.join(' · ')];
    if (event.kind === 'session_comment') return [event.name + ' te dejó un comentario', '«' + (detail.text || '') + '» · ' + place.join(' · ')];
    if (event.kind === 'exercise_swapped') {
      const reason = (detail.reason ? ' · ' + detail.reason : '') + (detail.detail ? ': ' + detail.detail : '');
      return [event.name + ' cambió un ejercicio', detail.from + ' → ' + detail.to + reason + ' · ' + place.join(' · ')];
    }
    return [event.name + ' terminó su entrenamiento',
      place.join(' · ') + (detail.exercises ? ' · ' + detail.done + ' de ' + detail.exercises + ' ejercicios' : '')];
  }

  function renderNews() {
    const shown = newsAll ? newsEvents : newsEvents.slice(0, newsPage);
    newsList.replaceChildren(...shown.map(event => {
      const item = logNode('li', 'pilot-news-item');
      item.dataset.kind = event.kind;
      item.dataset.event = event.id;
      const open = logNode('button', 'pilot-news-open');
      open.type = 'button';
      open.dataset.client = event.clientId;
      const [title, detail] = newsText(event);
      open.append(clientAvatar({ username: event.name, email: '' }), logNode('strong', 'pilot-news-title', title), logNode('span', 'pilot-news-detail', detail),
        logNode('span', 'pilot-news-time', newsTime(event.at)));
      item.append(open);
      return item;
    }));
    updateNewsUnread();
    newsEmpty.hidden = newsEvents.length > 0;
    newsMore.hidden = newsAll || newsEvents.length <= newsPage;
  }

  function updateNewsUnread() {
    for (const item of newsList.children) {
      const unread = Number(item.dataset.event) > newsSeen;
      item.classList.toggle('is-new', unread);
      if (unread) item.firstElementChild.setAttribute('aria-description', 'Nueva');
      else item.firstElementChild.removeAttribute('aria-description');
    }
    const unseen = newsEvents.filter(event => event.id > newsSeen).length;
    newsCount.hidden = !unseen;
    newsCount.textContent = unseen + (unseen === 1 ? ' nueva' : ' nuevas');
    newsSectionCount.hidden = !unseen;
    newsSectionCount.textContent = String(unseen);
    newsSectionButton.setAttribute('aria-label', unseen ? 'Novedades, ' + newsCount.textContent : 'Novedades');
    mobileNewsCount.hidden = !unseen;
    mobileNewsCount.textContent = unseen > 9 ? '9+' : String(unseen);
    mobileNewsCount.closest('button').setAttribute('aria-label', unseen ? 'Novedades, ' + newsCount.textContent : 'Novedades');
  }

  // Lo que se ve unos segundos con el panel delante queda como visto para la próxima vez.
  function markNewsSeen(latest) {
    clearTimeout(seenTimer);
    if (latest <= newsSeen || document.visibilityState !== 'visible' || !newsSection.getClientRects().length) return;
    seenTimer = setTimeout(() => {
      if (user?.role === 'coach' && document.visibilityState === 'visible' && newsSection.getClientRects().length) {
        request('coach/events', 'PUT', { seen: latest }).then(() => {
          newsSeen = Math.max(newsSeen, latest);
          updateNewsUnread();
        }).catch(() => {});
      }
    }, 4000);
  }

  async function loadNews() {
    if (user?.role !== 'coach') return;
    const ticket = ++newsTicket;
    try {
      const { events, seen } = await request('coach/events');
      if (ticket !== newsTicket || user?.role !== 'coach') return;
      const latest = events[0]?.id || 0;
      const fresh = newsLoaded ? events.filter(event => event.id > newsLatest) : [];
      newsLoaded = true;
      newsEvents = events;
      newsSeen = Math.max(newsSeen, seen);
      newsLatest = Math.max(newsLatest, latest);
      renderNews();
      markNewsSeen(latest);
      // Algo cambió mientras el panel estaba abierto: la lista de clientes se pone al día.
      if (fresh.some(event => event.kind === 'joined')) refreshClients();
      else if (fresh.length) loadActivity(true);
    } catch (error) {
      if (ticket === newsTicket && isSessionChange(error)) lockAndReload();
    }
  }

  function startNews() {
    loadNews();
    updatePushState();
    clearInterval(newsTimer);
    newsTimer = setInterval(() => {
      if (document.visibilityState === 'visible') loadNews();
    }, 60000);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && user?.role === 'coach') loadNews();
  });
  newsMore.addEventListener('click', () => {
    newsAll = true;
    renderNews();
    newsList.children[newsPage]?.querySelector('button')?.focus();
  });
  newsList.addEventListener('click', event => {
    const open = event.target.closest('.pilot-news-open');
    if (!open) return;
    noticeClient = open.dataset.client;
    openNoticeClient(open);
  });

  function openNoticeClient(button) {
    if (!noticeClient || user?.role !== 'coach') return;
    const client = listedClients.find(item => item.id === noticeClient);
    if (!client) return;
    noticeClient = null;
    openLog(client, button || null);
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type !== 'strengthlab-open-client' || typeof event.data.client !== 'string') return;
      noticeClient = event.data.client;
      loadNews();
      openNoticeClient();
    });
  }

  /* Avisos en el teléfono: el entrenador los activa en cada dispositivo. */
  const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const appleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const pushAbout = 'cuando un cliente entre a la app (una vez al día), active su cuenta, empiece un entrenamiento o lo termine.';
  let pushOn = false;
  let pushKey = '';
  let pushBusy = false;
  let pushSynced = false;
  const keyBytes = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4)),
    character => character.charCodeAt(0));

  async function pushRegistration() {
    return await navigator.serviceWorker.getRegistration() || navigator.serviceWorker.register('./sw.js');
  }

  async function updatePushState() {
    if (!pushSupported) {
      pushToggle.hidden = true;
      pushStatus.textContent = appleMobile
        ? 'Para recibir avisos en el iPhone, añade StrengthLab a la pantalla de inicio y ábrela desde ahí.'
        : 'Este navegador no muestra avisos. Las novedades siempre quedan aquí.';
      return;
    }
    if (Notification.permission === 'denied') {
      pushOn = false;
      pushToggle.hidden = true;
      pushStatus.textContent = 'Los avisos están bloqueados para StrengthLab. Puedes permitirlos en los ajustes del navegador o del teléfono.';
      return;
    }
    let subscription = null;
    try {
      subscription = await (await pushRegistration()).pushManager.getSubscription();
    } catch {
      subscription = null;
    }
    pushOn = Boolean(subscription) && Notification.permission === 'granted';
    pushToggle.hidden = false;
    pushToggle.textContent = pushOn ? 'Desactivar avisos' : 'Activar avisos en este dispositivo';
    pushToggle.setAttribute('aria-pressed', String(pushOn));
    pushStatus.textContent = pushOn ? 'Te avisamos en este dispositivo ' + pushAbout : 'Recibe un aviso en este dispositivo ' + pushAbout;
    // La clave se pide antes: en el iPhone, suscribirse tiene que seguir de cerca al toque.
    if (!pushOn && !pushKey) request('coach/push').then(result => { pushKey = result.publicKey; }, () => {});
    // Si el servidor no tiene este dispositivo (por ejemplo, tras un error), se vuelve a registrar.
    if (pushOn && !pushSynced) {
      pushSynced = true;
      request('coach/push', 'PUT', { subscription: subscription.toJSON() }).catch(() => { pushSynced = false; });
    }
  }

  async function forgetPushDevice() {
    if (!pushSupported) return;
    try {
      const subscription = await (await pushRegistration()).pushManager.getSubscription();
      if (!subscription) return;
      await request('coach/push', 'DELETE', { endpoint: subscription.endpoint });
      await subscription.unsubscribe();
    } catch {}
  }

  pushToggle.addEventListener('click', async () => {
    if (pushBusy) return;
    // El permiso se pide en el mismo toque, antes de cualquier espera.
    const permission = pushOn || Notification.permission === 'granted' ? Promise.resolve(Notification.permission)
      : Notification.requestPermission();
    pushBusy = true;
    pushToggle.disabled = true;
    let failure = '';
    try {
      const registration = await pushRegistration();
      if (pushOn) {
        await forgetPushDevice();
      } else if (await permission === 'granted') {
        if (!pushKey) pushKey = (await request('coach/push')).publicKey;
        const subscription = await registration.pushManager.getSubscription() ||
          await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
        await request('coach/push', 'PUT', { subscription: subscription.toJSON() });
        pushSynced = true;
      }
    } catch (error) {
      if (isSessionChange(error)) {
        lockAndReload();
        return;
      }
      failure = error.code === 'invalid_subscription'
        ? 'Este navegador no ofrece avisos compatibles. Prueba con Chrome o Safari.'
        : 'No pudimos cambiar los avisos en este dispositivo. Inténtalo de nuevo.';
    } finally {
      pushBusy = false;
      pushToggle.disabled = false;
    }
    await updatePushState();
    if (failure) pushStatus.textContent = failure;
  });

  /* ── Biblioteca propia del entrenador: ejercicios que se suman a la de todos ── */
  const library = document.getElementById('pilot-library');
  const libraryForm = document.getElementById('pilot-library-form');
  const libraryList = document.getElementById('pilot-library-list');
  const libraryEmpty = document.getElementById('pilot-library-empty');
  const libraryStatus = document.getElementById('pilot-library-status');
  const librarySave = document.getElementById('pilot-library-save');
  const libraryCancel = document.getElementById('pilot-library-cancel');
  let libraryItems = [];
  let libraryVersion;
  let libraryEditing = -1;
  let libraryTarget = null;
  let libraryBusy = false;
  let photoTimer;
  const photoPreview = document.getElementById('pilot-photo-preview');
  photoPreview.querySelector('button').addEventListener('click', () => photoPreview.close());
  const pendingPhoto = item => item.photoStatus === 'queued' || item.photoStatus === 'working';

  // Las fotos cambian sin modificar la versión de la rutina ni el formulario abierto.
  function schedulePhotoRefresh(delay = 4000) {
    clearTimeout(photoTimer);
    const waiting = sessionCatalog.filter(pendingPhoto);
    if (!waiting.length || document.hidden) return;
    const due = Math.min(...waiting.map(item => (item.photoDue || 0) * 1000));
    photoTimer = setTimeout(refreshPhotos, Math.max(delay, Math.min(300000, due - Date.now())));
  }
  document.addEventListener('visibilitychange', () => schedulePhotoRefresh(100));

  function showCatalog(exercises) {
    sessionCatalog = exercises;
    schedulePhotoRefresh();
    window.SLABCatalog?.add(exercises);
    if (user.role === 'coach') {
      updateLibraryCount();
      for (const row of routineExercises.children) showRowHeading(row);
    }
  }

  async function refreshPhotos() {
    if (libraryBusy) return schedulePhotoRefresh();
    const account = user;
    const previous = sessionCatalog;
    const coach = account?.role === 'coach';
    try {
      const data = await request(coach ? 'coach/exercises' : 'exercise-catalog');
      if (user !== account || sessionCatalog !== previous) return;
      if (libraryBusy) return schedulePhotoRefresh();
      if (coach && library.open && data.version !== libraryVersion) {
        libraryStatus.textContent = 'Tu biblioteca cambió en otro dispositivo. Ciérrala y vuelve a abrirla.';
        return;
      }
      if (JSON.stringify(previous) === JSON.stringify(data.exercises)) return schedulePhotoRefresh(7500);
      showCatalog(data.exercises);
      if (coach && library.open) {
        libraryItems = data.exercises;
        renderLibrary();
        const completed = libraryItems.find(item => !pendingPhoto(item) &&
          previous.some(old => old.nombre === item.nombre && pendingPhoto(old)));
        if (completed && libraryEditing === -1) {
          libraryStatus.textContent = completed.photoStatus === 'ready'
            ? 'Foto lista para «' + completed.nombre + '». Tócala en la lista para revisarla.'
            : 'Guardamos «' + completed.nombre + '». Puedes reintentar la foto en la lista.';
        }
      }
    } catch (error) {
      if (isSessionChange(error)) return lockAndReload();
      schedulePhotoRefresh(20000);
    }
  }

  async function regeneratePhoto(item) {
    if (libraryBusy || pendingPhoto(item)) return;
    libraryBusy = librarySave.disabled = true;
    try {
      await request('coach/exercise-photo', 'POST', {
        nombre: item.nombre, version: libraryVersion, photoId: item.photoId,
      });
      item.photoStatus = 'queued';
      delete item.photoDue;
      showCatalog(libraryItems);
      renderLibrary();
      libraryStatus.textContent = '';
    } catch (error) {
      if (isSessionChange(error)) return lockAndReload();
      libraryStatus.textContent = 'No pudimos solicitar la foto. Vuelve a abrir la biblioteca e inténtalo de nuevo.';
    } finally {
      libraryBusy = librarySave.disabled = false;
    }
  }
  let lastRoutineName = null;
  const libraryKey = name => String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

  function updateLibraryCount() {
    const count = document.getElementById('pilot-menu-library-count');
    if (count) count.textContent = sessionCatalog.length
      ? plural(sessionCatalog.length, 'ejercicio propio', 'ejercicios propios')
      : 'Crea los que no están en la biblioteca';
  }

  function resetLibraryForm(name = '') {
    libraryEditing = -1;
    libraryForm.reset();
    libraryForm.elements.nombre.value = name;
    document.getElementById('pilot-library-form-title').textContent = 'Nuevo ejercicio';
    librarySave.textContent = libraryTarget ? 'Añadir y usar en la rutina' : 'Añadir a la biblioteca';
    libraryCancel.hidden = true;
  }

  function renderLibrary() {
    document.getElementById('pilot-library-count').textContent = libraryItems.length ? '(' + libraryItems.length + ')' : '';
    libraryEmpty.hidden = libraryItems.length > 0;
    libraryList.replaceChildren(...libraryItems.map((item, index) => {
      const row = document.createElement('li');
      const text = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = item.nombre;
      const meta = document.createElement('span');
      meta.textContent = [item.musculo, { gimnasio: 'Gimnasio', casa: 'Casa', ambos: 'Gimnasio y casa' }[item.lugar],
        item.video ? 'con video' : ''].filter(Boolean).join(' · ');
      const image = photoNode(item.nombre, 'pilot-library-photo');
      if (image && item.photoId) {
        const zoom = document.createElement('button');
        zoom.type = 'button';
        zoom.className = 'pilot-photo-zoom';
        zoom.setAttribute('aria-label', 'Ver foto de ' + item.nombre);
        zoom.appendChild(image);
        zoom.addEventListener('click', () => {
          document.getElementById('pilot-photo-title').textContent = item.nombre;
          photoPreview.querySelector('img').src = image.src;
          photoPreview.querySelector('img').alt = item.nombre;
          photoPreview.showModal();
        });
        text.appendChild(zoom);
      } else if (image) text.appendChild(image);
      text.append(name, meta);
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'pilot-library-edit';
      edit.textContent = 'Editar';
      edit.setAttribute('aria-label', 'Editar ' + item.nombre);
      edit.addEventListener('click', () => {
        libraryEditing = index;
        for (const field of ['nombre', 'musculo', 'lugar', 'video', 'nota']) libraryForm.elements[field].value = item[field] || (field === 'lugar' ? 'gimnasio' : '');
        document.getElementById('pilot-library-form-title').textContent = 'Editar «' + item.nombre + '»';
        librarySave.textContent = 'Guardar cambios';
        libraryCancel.hidden = false;
        libraryStatus.textContent = '';
        libraryForm.elements.nombre.focus();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'pilot-library-remove';
      remove.textContent = 'Quitar';
      remove.setAttribute('aria-label', 'Quitar ' + item.nombre);
      remove.addEventListener('click', async () => {
        if (libraryBusy || !window.confirm('¿Quitar «' + item.nombre + '» de tu biblioteca? Las rutinas que ya lo tienen no cambian.')) return;
        const next = libraryItems.filter((_, position) => position !== index);
        if (await saveLibrary(next, '«' + item.nombre + '» salió de tu biblioteca.')) resetLibraryForm();
      });
      row.append(text, edit, remove);
      if (item.photoStatus) {
        const photo = document.createElement('footer');
        photo.className = 'pilot-photo-state';
        const status = document.createElement('span');
        status.textContent = pendingPhoto(item)
          ? item.photoDue > Date.now() / 1000 ? 'Foto en cola · el proceso se reanudará automáticamente' : 'Generando foto…'
          : item.photoStatus === 'failed' ? 'No se pudo generar la foto' : 'Foto con IA';
        photo.appendChild(status);
        if (!pendingPhoto(item)) {
          const retry = document.createElement('button');
          retry.type = 'button';
          retry.textContent = item.photoStatus === 'failed' ? 'Reintentar' : 'Regenerar foto';
          retry.setAttribute('aria-label', retry.textContent + ' de ' + item.nombre);
          retry.addEventListener('click', () => regeneratePhoto(item));
          photo.appendChild(retry);
        }
        row.appendChild(photo);
      }
      return row;
    }));
  }

  async function openLibrary(prefill = '', target = null) {
    if (libraryBusy) return;
    libraryTarget = target;
    if (coachMenu.open) coachMenu.close();
    resetLibraryForm(prefill);
    libraryStatus.textContent = 'Cargando tu biblioteca…';
    if (!library.open) library.showModal();
    libraryForm.elements[prefill ? 'musculo' : 'nombre'].focus();
    try {
      const data = await request('coach/exercises');
      libraryItems = data.exercises;
      libraryVersion = data.version;
      showCatalog(libraryItems);
      libraryStatus.textContent = '';
      renderLibrary();
    } catch (error) {
      if (isSessionChange(error)) {
        lockAndReload();
        return;
      }
      libraryStatus.textContent = 'No pudimos abrir tu biblioteca. Inténtalo de nuevo.';
    }
  }

  async function saveLibrary(next, message) {
    if (libraryVersion === undefined) return false;
    libraryBusy = true;
    librarySave.disabled = true;
    libraryStatus.textContent = 'Guardando…';
    try {
      const data = await request('coach/exercises', 'PUT', { exercises: next, version: libraryVersion });
      libraryItems = data.exercises;
      libraryVersion = data.version;
      showCatalog(libraryItems);
      renderLibrary();
      libraryStatus.textContent = message + (libraryItems.some(pendingPhoto) ? ' La foto se genera en segundo plano.' : '');
      return true;
    } catch (error) {
      if (isSessionChange(error)) {
        lockAndReload();
        return false;
      }
      libraryStatus.textContent = error.code === 'state_conflict'
        ? 'Tu biblioteca cambió en otro dispositivo. Ciérrala y vuelve a abrirla.'
        : error.code === 'invalid_exercises'
          ? 'Revisa el nombre, el grupo muscular y el video (el enlace debe empezar con https://).'
          : 'No pudimos guardar. Revisa tu conexión e inténtalo de nuevo.';
      return false;
    } finally {
      libraryBusy = false;
      librarySave.disabled = false;
    }
  }

  libraryForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (libraryBusy) return;
    const field = name => libraryForm.elements[name].value.replace(/\s+/g, ' ').trim();
    const item = { nombre: field('nombre'), musculo: field('musculo'), lugar: field('lugar') || 'gimnasio' };
    const video = field('video');
    const note = libraryForm.elements.nota.value.trim();
    if (video) item.video = video;
    if (note) item.nota = note;
    if (item.nombre.length < 2) {
      libraryStatus.textContent = 'Escribe el nombre del ejercicio.';
      libraryForm.elements.nombre.focus();
      return;
    }
    if (!item.musculo) {
      libraryStatus.textContent = 'Elige el grupo muscular: así aparece en las sugerencias y en la técnica.';
      libraryForm.elements.musculo.focus();
      return;
    }
    if (video && !/^https:\/\//i.test(video)) {
      libraryStatus.textContent = 'El enlace del video debe empezar con https://';
      libraryForm.elements.video.focus();
      return;
    }
    const editing = libraryItems[libraryEditing];
    const key = libraryKey(item.nombre);
    const taken = (window.SLAB_CATALOG?.exercises || []).some(exercise => libraryKey(exercise.nombre) === key) &&
      (!editing || libraryKey(editing.nombre) !== key);
    if (taken) {
      libraryStatus.textContent = '«' + item.nombre + '» ya está en la biblioteca.';
      libraryForm.elements.nombre.focus();
      return;
    }
    const next = editing ? libraryItems.map((current, index) => index === libraryEditing ? item : current) : [...libraryItems, item];
    const saved = await saveLibrary(next, editing ? 'Guardamos «' + item.nombre + '».' : '«' + item.nombre + '» ya está en tu biblioteca y en la de tus clientes.');
    if (!saved) return;
    // Abierta desde el editor de rutina: el ejercicio nuevo queda en esa fila.
    if (!editing && libraryTarget?.isConnected) {
      const target = libraryTarget;
      library.close();
      target.value = item.nombre;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      target.focus();
      return;
    }
    resetLibraryForm();
  });
  libraryCancel.addEventListener('click', () => {
    resetLibraryForm();
    libraryStatus.textContent = '';
  });
  library.addEventListener('close', () => { libraryTarget = null; });
  document.getElementById('pilot-library-close').addEventListener('click', () => library.close());
  library.addEventListener('click', event => {
    if (event.target === library) library.close();
  });
  document.getElementById('pilot-menu-library').addEventListener('click', () => openLibrary());
  routineExercises.addEventListener('focusin', event => {
    if (event.target.name === 'name') lastRoutineName = event.target;
  });
  document.getElementById('pilot-routine-library').addEventListener('click', () => {
    // Si el último nombre escrito no está en la biblioteca, se usa para el ejercicio nuevo.
    const input = lastRoutineName?.isConnected ? lastRoutineName : null;
    const typed = input?.value.trim() || '';
    const known = typed && (window.SLAB_CATALOG?.exercises || []).some(exercise => libraryKey(exercise.nombre) === libraryKey(typed));
    const empty = Array.from(routineExercises.querySelectorAll('[name="name"]')).find(field => !field.value.trim());
    openLibrary(known ? '' : typed, input && !known ? input : empty || null);
  });

  async function refreshClients(successMessage) {
    const refresh = ++clientRefresh;
    coachRetry.disabled = true;
    if (!successMessage) coachStatus.textContent = 'Cargando clientes…';
    try {
      const {clients} = await request('coach/clients');
      if (user?.role !== 'coach' || refresh !== clientRefresh) return;
      if (recoveryClientId && !clients.some(client => client.id === recoveryClientId && client.status === 'active')) {
        hideIssuedRecovery();
      }
      renderClients(clients);
      openNoticeClient();
      coachStatus.textContent = successMessage || (clients.length ? '' : 'Todavía no tienes clientes. Invita al primero.');
      if (!clients.length && inviteResult.hidden && coachInvite.hidden) showInviteForm(true);
    } catch (error) {
      if (user?.role !== 'coach' || refresh !== clientRefresh) return;
      if (isSessionChange(error)) lockAndReload();
      else {
        coachStatus.textContent = successMessage
          ? successMessage + ' La lista está pendiente de actualizar.'
          : 'No pudimos cargar la lista de clientes.';
      }
    } finally {
      if (refresh === clientRefresh) coachRetry.disabled = false;
    }
  }

  async function coachAction(button, action, failureMessage) {
    button.disabled = true;
    try {
      await action();
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else coachStatus.textContent = error.code === 'email_exists' || error.code === 'client_exists'
        ? 'Este correo ya está en la lista de clientes.'
        : error.code === 'invalid_username'
          ? 'Revisa el nombre: de 2 a 40 letras, sin símbolos.'
          : failureMessage;
    } finally {
      button.disabled = false;
    }
  }

  function showInviteForm(open) {
    coachInvite.hidden = !open;
    inviteOpen.setAttribute('aria-expanded', String(open));
    if (open) {
      hideIssuedInvite();
      coachInvite.elements.name.focus();
    }
  }
  inviteOpen.addEventListener('click', () => showInviteForm(coachInvite.hidden));
  document.getElementById('pilot-invite-cancel').addEventListener('click', () => {
    coachInvite.reset();
    coachStatus.textContent = '';
    showInviteForm(false);
    inviteOpen.focus();
  });

  coachInvite.addEventListener('submit', event => {
    event.preventDefault();
    const {name, email, template, call} = coachInvite.elements;
    coachAction(coachInvite.querySelector('button[type="submit"]'), async () => {
      const {client, token} = await request('coach/invite', 'POST',
        {name: name.value.trim(), email: email.value.trim(), template: template.value, call: call.checked});
      coachInvite.reset();
      showInviteForm(false);
      showIssuedInvite(client, token);
      await refreshClients('Invitación creada para ' + clientName(client) + '.');
    }, 'No pudimos crear la invitación. Revisa el nombre y el correo e inténtalo de nuevo.');
  });

  function changeAccess(client, active, button) {
    const question = active
      ? '¿Reactivar el acceso de ' + clientName(client) + '?'
      : '¿Suspender el acceso de ' + clientName(client) + '? Su registro se conservará.';
    if (!window.confirm(question)) return;
    coachAction(button, async () => {
      await request('coach/access', 'POST', {clientId: client.id, active});
      if (issuedClientId === client.id) hideIssuedInvite();
      if (recoveryClientId === client.id) hideIssuedRecovery();
      await refreshClients(active ? 'Acceso reactivado.' : 'Acceso suspendido.');
    }, 'No pudimos actualizar el acceso. Inténtalo de nuevo.');
  }

  function reissue(client, button) {
    if (!window.confirm('¿Crear un nuevo enlace de invitación para ' + clientName(client) + '? El anterior dejará de funcionar.')) return;
    coachAction(button, async () => {
      const {client: updated, token} = await request('coach/reissue', 'POST', {clientId: client.id});
      showIssuedInvite(updated, token);
      await refreshClients('Nueva invitación creada para ' + clientName(updated) + '.');
    }, 'No pudimos generar otro enlace. Actualiza la lista e inténtalo de nuevo.');
  }

  function issueRecovery(client, button) {
    coachAction(button, async () => {
      const {client: updated, token} = await request('coach/password-link', 'POST', {clientId: client.id});
      showIssuedRecovery(updated, token);
      await refreshClients('Enlace de recuperación listo para ' + clientName(updated) + '.');
    }, 'No pudimos generar el enlace. Actualiza la lista e inténtalo de nuevo.');
  }

  coachRetry.addEventListener('click', () => {
    clientActivity.clear();
    refreshClients();
  });
  clientSearch.addEventListener('input', filterClients);
  clearClientSearch.addEventListener('click', () => {
    clientSearch.value = '';
    filterClients();
    clientSearch.focus();
  });
  for (const button of clientFilterButtons) {
    button.addEventListener('click', () => setClientFilter(button.dataset.filter));
  }
  resetClientFilters.addEventListener('click', () => {
    clientSearch.value = '';
    setClientFilter('all');
    clientFilterButtons[0].focus();
  });
  // Las tarjetas del resumen filtran la lista; tocar la que ya está activa vuelve a «Todos».
  for (const name of ['active', 'attention']) {
    overviewTiles[name].addEventListener('click', () => setClientFilter(clientFilter === name ? 'all' : name));
  }
  clientSortSelect.addEventListener('change', () => {
    clientSort = sortValues.includes(clientSortSelect.value) ? clientSortSelect.value : 'name';
    saveListPrefs();
    sortClients();
  });
  // «/» lleva a la búsqueda desde cualquier parte del panel; Esc la borra. El atajo
  // se anota en el buscador solo donde hay teclado y mouse.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) clientSearch.placeholder += '  ( / )';
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (coach.hidden || !clientSearch.offsetParent || document.querySelector('dialog[open]')) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    event.preventDefault();
    clientSearch.focus();
    clientSearch.select();
  });
  clientSearch.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !clientSearch.value) return;
    event.preventDefault();
    clientSearch.value = '';
    filterClients();
  });
  // Al volver al panel (otra pestaña, el teléfono bloqueado) la actividad se pone al día,
  // y cada 5 minutos mientras está abierto.
  const activityMaxAge = 2 * 60 * 1000;
  function refreshStaleActivity() {
    if (document.visibilityState !== 'visible' || coach.hidden || user?.role !== 'coach') return;
    if (isoDay(new Date()) !== activityDay || Date.now() - activityLoadedAt > activityMaxAge) loadActivity(true);
  }
  document.addEventListener('visibilitychange', refreshStaleActivity);
  setInterval(refreshStaleActivity, 60 * 1000);
  async function copyCoachMessage(field, status) {
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = 'Mensaje copiado. Pégalo en el chat con tu cliente.';
    } catch {
      field.focus();
      field.select();
      status.textContent = 'Selecciona el mensaje y cópialo.';
    }
  }
  async function shareCoachMessage(field, status) {
    try {
      await navigator.share({ text: field.value });
      status.textContent = '';
    } catch (error) {
      if (error?.name !== 'AbortError') copyCoachMessage(field, status);
    }
  }
  document.getElementById('pilot-copy-invite').addEventListener('click', () => copyCoachMessage(inviteMessage, inviteCopyStatus));
  document.getElementById('pilot-share-invite').addEventListener('click', () => shareCoachMessage(inviteMessage, inviteCopyStatus));
  document.getElementById('pilot-copy-recovery').addEventListener('click', () => copyCoachMessage(recoveryMessage, recoveryCopyStatus));
  document.getElementById('pilot-share-recovery').addEventListener('click', () => shareCoachMessage(recoveryMessage, recoveryCopyStatus));
  document.getElementById('pilot-invite-done').addEventListener('click', () => {
    hideIssuedInvite();
    inviteOpen.focus();
  });
  document.getElementById('pilot-recovery-done').addEventListener('click', () => {
    hideIssuedRecovery();
    inviteOpen.focus();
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

  // Un guardado normal termina antes de este plazo. Mostrar el aviso en cada guardado
  // empujaba la pantalla mientras se anotaban peso y repeticiones.
  const SYNC_NOTICE_DELAY = 2500;
  let syncNoticeTimer;
  let syncSlow = false;

  function updateSync() {
    const waiting = Boolean(pending.size && user?.onboarded);
    if (!inflight) {
      clearTimeout(syncNoticeTimer);
      syncNoticeTimer = undefined;
      syncSlow = false;
    } else if (!syncNoticeTimer && !syncSlow) {
      syncNoticeTimer = setTimeout(() => {
        syncNoticeTimer = undefined;
        syncSlow = true;
        updateSync();
      }, SYNC_NOTICE_DELAY);
    }
    // Mientras se envía, el aviso espera: aparece solo si tarda, si falla o si hay conflicto.
    sync.hidden = !waiting || (Boolean(inflight) && !syncSlow && !conflicts.size && sync.hidden);
    syncRetry.hidden = Boolean(inflight) || !Array.from(pending.keys()).some(key => !conflicts.has(key));
    syncMessage.textContent = conflicts.size
      ? 'Hay cambios guardados en otro dispositivo. Exporta tu respaldo antes de recargar.'
      : inflight
        ? 'Sincronizando…'
        : 'Cambios pendientes de sincronizar.';
  }

  // Un día con series hechas o anotadas es del cliente: su registro nunca se pierde.
  function loggedDay(exercises) {
    const filled = value => value !== null && value !== undefined && String(value).trim() !== '';
    return Array.isArray(exercises) && exercises.some(exercise => exercise && (exercise.hecho ||
      [exercise.nota, exercise.peso, exercise.reps, exercise.rpeReal].some(filled) ||
      (Array.isArray(exercise.series) && exercise.series.some(set => set && (set.done || [set.peso, set.reps, set.rpeReal, set.km, set.intensidad].some(filled))))));
  }

  // Une dos versiones de un plan, día por día, frente a la versión de la que salieron las dos.
  // Lo que cambió solo un lado se queda; si cambiaron los dos el mismo día, gana el registro del
  // cliente cuando ya anotó algo y, si no, la rutina nueva del entrenador.
  function mergePlans(baseText, mineText, theirsText) {
    let base;
    let mine;
    let theirs;
    try {
      base = JSON.parse(baseText ?? '{}') || {};
      mine = JSON.parse(mineText);
      theirs = JSON.parse(theirsText);
    } catch {
      return mineText;
    }
    if (!mine || !theirs || typeof mine !== 'object' || typeof theirs !== 'object' || Array.isArray(mine) || Array.isArray(theirs)) return mineText;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const merged = {};
    const keys = [...new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(base)])];
    const pick = key => {
      if (same(mine[key], base[key])) return theirs[key];
      if (same(theirs[key], base[key]) || same(mine[key], theirs[key])) return mine[key];
      const day = /^(m\d+w\d+d\d+)(?:_title|_session)?$/.exec(key);
      if (!day) return mine[key];
      if (key.endsWith('_title')) return theirs[key];
      return loggedDay(mine[day[1]]) || key.endsWith('_session') ? mine[key] : theirs[key];
    };
    for (const key of keys) {
      const value = pick(key);
      if (value !== undefined) merged[key] = value;
    }
    if (same(merged, theirs)) return theirsText;
    if (same(merged, mine)) return mineText;
    return JSON.stringify(merged);
  }

  function notifyRemote(keys) {
    if (!keys.length) return;
    for (const listener of remoteListeners) {
      try { listener(keys); } catch (error) { console.error('StrengthLab remote change listener failed', error?.name); }
    }
  }

  // El servidor tiene otra versión: se trae, se une con lo pendiente y se vuelve a enviar.
  async function resolveConflict(key) {
    const tries = (conflictTries.get(key) || 0) + 1;
    conflictTries.set(key, tries);
    if (tries > 4) return false;
    let latest;
    try {
      latest = (await request('state?keys=' + encodeURIComponent(key))).state?.[key];
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      return false;
    }
    if (!latest || !user) return false;
    const base = confirmed.get(key)?.value ?? null;
    const mine = pending.get(key)?.value;
    confirmed.set(key, latest);
    if (mine === undefined) return true;
    let merged;
    if (isPlanKey(key)) merged = mergePlans(base, mine, latest.value);
    // Si la respuesta del primer envío se perdió, la nube ya puede tener ese valor.
    else if (latest.value === mine || latest.value === base) merged = mine;
    else return false;
    if (merged === latest.value) pending.delete(key);
    else pending.set(key, {value: merged});
    if (isPlanKey(key)) notifyRemote([key]);
    return true;
  }

  // Al volver a la app (o cada minuto con la app abierta) trae lo que cambió el entrenador.
  let remoteCheckAt = 0;
  let remoteChecking = false;
  async function checkRemote(force) {
    if (viewing || remoteChecking || user?.role !== 'client' || !user?.onboarded || document.visibilityState === 'hidden') return;
    if (!force && Date.now() - remoteCheckAt < 20000) return;
    remoteChecking = true;
    remoteCheckAt = Date.now();
    const expected = user;
    try {
      const {versions} = await request('state');
      const changed = Object.entries(versions || {})
        .filter(([key, version]) => version > (confirmed.get(key)?.version ?? 0) && !pending.has(key))
        .map(([key]) => key);
      if (user === expected && (force || changed.some(isPlanKey))) void refreshPhotos();
      if (!changed.length || user !== expected) return;
      const {state} = await request('state?keys=' + changed.map(encodeURIComponent).join(','));
      if (user !== expected) return;
      const updated = [];
      for (const [key, entry] of Object.entries(state || {})) {
        if (pending.has(key) || entry.version <= (confirmed.get(key)?.version ?? 0)) continue;
        confirmed.set(key, entry);
        conflicts.delete(key);
        updated.push(key);
      }
      notifyRemote(updated);
    } catch (error) {
      if (user === expected && isSessionChange(error)) lockAndReload();
    } finally {
      remoteChecking = false;
    }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkRemote(true); });
  window.setInterval(() => checkRemote(false), 60_000);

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
        conflictTries.delete(key);
        if (pending.get(key) === snapshot) pending.delete(key);
      } catch (error) {
        if (isSessionChange(error)) {
          lockAndReload();
          return;
        }
        if (error.status !== 409) return;
        if (!(await resolveConflict(key))) conflicts.add(key);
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
    const value = pending.get(key)?.value ?? confirmed.get(key)?.value ?? null;
    if (isPlanKey(key)) appSeen.set(key, value);
    return value;
  }

  function set(key, value) {
    let serialized = typeof value === 'string' ? value : JSON.stringify(value);
    // Vista registro del entrenador: lo que se toque queda en esta pantalla y no se guarda.
    if (viewing) {
      confirmed.set(key, {value: serialized, version: confirmed.get(key)?.version ?? 0});
      return Promise.resolve(true);
    }
    if (!user?.onboarded) return Promise.resolve(false);
    // Si llegó una rutina nueva desde que la app leyó el plan, lo que cambió la app se suma encima.
    if (isPlanKey(key)) {
      const latest = pending.get(key)?.value ?? confirmed.get(key)?.value ?? null;
      const seen = appSeen.has(key) ? appSeen.get(key) : latest;
      appSeen.set(key, serialized);
      if (latest !== null && seen !== latest) {
        const merged = mergePlans(seen, serialized, latest);
        if (merged !== serialized) {
          serialized = merged;
          queueMicrotask(() => notifyRemote([key]));
        }
      }
    }
    if (!pending.has(key) && confirmed.get(key)?.value === serialized) return Promise.resolve(true);
    pending.set(key, {value: serialized});
    return flush().then(() => !pending.has(key));
  }

  async function forgetReminderDevice() {
    try {
      const registration = 'serviceWorker' in navigator && 'PushManager' in window ? await navigator.serviceWorker.getRegistration() : null;
      const subscription = registration && await registration.pushManager.getSubscription();
      if (subscription) await request('push', 'DELETE', { endpoint: subscription.endpoint });
    } catch {}
  }

  // La rutina en la barra de notificaciones es de la cuenta activa: se quita al salir o cambiar de cuenta.
  async function clearWorkoutNotice() {
    try {
      const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (!registration) return;
      for (const notice of await registration.getNotifications({tag: 'slab-entreno'})) notice.close();
    } catch {
      // Sin permiso o sin service worker no hay nada que quitar.
    }
  }

  async function exit(event) {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      saveBeforeExit();
      await flush();
      if (pending.size && !window.confirm('Hay cambios sin sincronizar. ¿Quieres cerrar sesión y descartarlos?')) return;
      // Al cerrar sesión, este dispositivo deja de recibir los avisos del entrenador o los recordatorios.
      if (user?.role === 'coach') await forgetPushDevice();
      else await forgetReminderDevice();
      await clearWorkoutNotice();
      const {switchedTo} = await request('logout', 'POST');
      accountChanged(switchedTo?.email ?? null);
      lockAndReload(switchedTo ? 'Cambiando a ' + (switchedTo.username || switchedTo.email) + '…' : undefined);
    } catch (error) {
      if (isSessionChange(error)) lockAndReload();
      else button.textContent = 'Reintentar cerrar sesión';
    } finally {
      button.disabled = false;
    }
  }
  logout.addEventListener('click', exit);
  onboardingLogout.addEventListener('click', exit);
  coachLogout.addEventListener('click', exit);
  retry.addEventListener('click', checkSession);
  syncRetry.addEventListener('click', flush);
  window.addEventListener('online', async () => {
    await revalidateSession();
    if (user) flush();
  });
  window.addEventListener('pageshow', () => revalidateSession(true));
  document.addEventListener('visibilitychange', () => revalidateSession(true));
  window.setInterval(revalidateSession, 30_000);
  window.addEventListener('beforeunload', event => {
    if (!viewing && (pending.size || hasAppChanges())) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  window.StrengthLabPilot = {
    auth,
    get,
    set,
    reveal: revealApp,
    catalog: () => sessionCatalog,
    daily: () => (viewing ? null : sessionDaily),
    // Recordatorio diario en el teléfono del cliente.
    push: {
      key: async () => (await request('push')).publicKey,
      save: subscription => request('push', 'PUT', { subscription }),
      forget: endpoint => request('push', 'DELETE', { endpoint }),
    },
    onExitSave(save, hasChanges) {
      saveBeforeExit = save;
      hasAppChanges = hasChanges;
    },
    // La app vuelve a leer y dibujar estas claves: llegó una versión más nueva.
    onRemoteChange(listener) {
      remoteListeners.add(listener);
    },
    // Para las pruebas: une dos versiones de un plan como lo hace la sincronización.
    mergePlans,
  };
  checkSession();
})();
