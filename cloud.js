const cloud = { mode: 'login', session: null, busy: false, error: '', staged: null, generation: 0 };
let refreshRequest = null;
let rememberCloudSession = false;
const cloudSessionKey = `lagos.session:${supabaseProject.url}`;

class SupabaseRequestError extends Error {
  constructor(status, code, details) {
    super('La solicitud a Supabase falló.');
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function supabaseRequest(path, { method = 'GET', payload, token, prefer } = {}) {
  const headers = { apikey: supabaseProject.publishableKey, Accept: 'application/json' };
  if (prefer) headers.Prefer = prefer;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (payload !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(`${supabaseProject.url}${path}`, {
      method, headers, body: payload === undefined ? undefined : JSON.stringify(payload),
      cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error('No se pudo comunicar con Supabase. Revisa tu conexión e inténtalo de nuevo.');
  }
  const result = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw new SupabaseRequestError(response.status, result?.code ?? result?.error_code, result?.message);
  return result;
}

function setCloudSession(result) {
  if (!result?.access_token || !result.refresh_token || !Number.isFinite(result.expires_in)) throw new Error('Supabase no devolvió una sesión válida.');
  cloud.session = { access: result.access_token, refresh: result.refresh_token, expires: Date.now() + result.expires_in * 1000 };
  if (rememberCloudSession) {
    try { sessionStorage.setItem(cloudSessionKey, JSON.stringify(cloud.session)); } catch { /* Continue in memory. */ }
  }
}

async function restoreCloudSession() {
  if (recoveryOpen || cloud.error) return;
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(cloudSessionKey)); } catch { return; }
  if (!saved?.access || !saved.refresh || !Number.isFinite(saved.expires)) return;
  rememberCloudSession = true;
  cloud.session = saved;
  cloud.busy = true;
  render();
  try {
    data = await loadCloudData();
    cloud.mode = 'private';
    void refreshDashboard();
  } catch (error) {
    if (error instanceof SupabaseRequestError || error.message.includes('acceso al catálogo')) {
      leaveCloud('Vuelve a iniciar sesión para acceder a LAGOS.');
    } else {
      cloud.session = null;
      cloud.error = 'No se pudo restaurar la sesión. Comprueba la conexión y recarga la página.';
    }
  } finally {
    cloud.busy = false;
    render();
  }
}

async function cloudToken(force = false, rejectedToken = '') {
  if (!cloud.session) throw new Error('Inicia sesión para continuar.');
  if (force && cloud.session.access !== rejectedToken) return cloud.session.access;
  if (!force && cloud.session.expires > Date.now() + 30000) return cloud.session.access;
  if (!refreshRequest) {
    const session = cloud.session;
    refreshRequest = supabaseRequest('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', payload: { refresh_token: session.refresh },
    }).then(result => {
      if (cloud.session !== session) throw new Error('La sesión se cerró.');
      setCloudSession(result);
      return cloud.session.access;
    }).finally(() => { refreshRequest = null; });
  }
  return refreshRequest;
}

async function cloudRequest(path, options = {}) {
  try {
    const token = await cloudToken();
    try {
      return await supabaseRequest(path, { ...options, token });
    } catch (error) {
      if (error.status !== 401) throw error;
      return await supabaseRequest(path, { ...options, token: await cloudToken(true, token) });
    }
  } catch (error) {
    if (cloud.mode === 'private' && [400, 401, 403].includes(error.status) && (error.status !== 400 || error.code === 'refresh_token_not_found')) {
      leaveCloud('La sesión terminó o tu cuenta ya no tiene acceso. Vuelve a iniciar sesión.');
    }
    throw error;
  }
}

async function readCloudRows(resource, columns, order) {
  const rows = [];
  const size = 100;
  for (let offset = 0; ; offset += size) {
    const query = new URLSearchParams({ select: columns, order, limit: String(size), offset: String(offset) });
    const page = await cloudRequest(`/rest/v1/${resource}?${query}`);
    if (!Array.isArray(page)) throw new Error('Supabase devolvió una respuesta de datos inesperada.');
    rows.push(...page);
    if (page.length < size) return rows;
  }
}

async function loadCloudData() {
  const outlines = await readCloudRows('outlines', 'number,title,notes,excluded', 'number.asc');
  if (!outlines.length) throw new Error('Esta cuenta todavía no tiene acceso al catálogo. Comprueba el User UID autorizado en Supabase.');
  if (outlines.length !== CATALOG_SIZE) throw new Error('El catálogo de Supabase está incompleto. Debe contener 194 bosquejos.');
  const columns = 'id,date,time,title,status,outline_number,notes,updated_at,speaker_id,speaker:speakers(name)';
  const [local, outgoing, events] = await Promise.all([
    readCloudRows('talks', `${columns},congregation_id,congregation:congregations!talks_congregation_id_fkey(name)`, 'date.asc,id.asc'),
    readCloudRows('outgoing_talks', `${columns},destination_id,congregation:congregations!outgoing_talks_destination_id_fkey(name)`, 'date.asc,id.asc'),
    readCloudRows('calendar_events', '*', 'date.asc,id.asc'),
  ]);
  const kinds = { local, outgoing, event: events };
  return {
    titles: Object.fromEntries(outlines.filter(item => item.title).map(item => [item.number, item.title])),
    outlineNotes: Object.fromEntries(outlines.filter(item => item.notes).map(item => [item.number, item.notes])),
    excluded: outlines.filter(item => item.excluded).map(item => item.number),
    records: Object.entries(kinds).flatMap(([kind, rows]) => rows.map(row => ({
      id: `${kind}:${row.id}`, kind, date: row.date, time: row.time?.slice(0, 5) ?? '',
      cloudId: row.id, updatedAt: row.updated_at ?? null, event_kind: kind === 'event' ? row.kind : '',
      speakerId: row.speaker_id ?? null, congregationId: row.congregation_id ?? row.destination_id ?? null,
      title: row.title ?? '', notes: row.notes ?? '', outline: row.outline_number ?? null,
      speaker: row.speaker?.name ?? '', congregation: row.congregation?.name ?? '',
      status: kind === 'event' ? (row.rescheduled ? 'rescheduled' : row.cancelled ? 'cancelled' : 'scheduled') : row.status,
    }))),
  };
}

async function saveCloudActivity(action, original, draft, control) {
  if (cloud.mode !== 'private' || cloud.busy) return;
  const generation = cloud.generation;
  const currentDialog = dialog.querySelector('.dialog-body');
  const values = draft ? Object.fromEntries(['date', 'time', 'title', 'notes', 'outline', 'speaker', 'congregation', 'event_kind'].map(key => [key, draft[key] ?? ''])) : {};
  const requestKey = JSON.stringify([action, original?.cloudId, values]);
  if (control.dataset.requestKey !== requestKey) {
    control.dataset.requestKey = requestKey;
    control.dataset.requestId = crypto.randomUUID();
  }
  const button = control.matches('form') ? control.querySelector('[type="submit"]') : control;
  button.disabled = true;
  cloud.busy = true;
  try {
    const changesState = action === 'delete' || action === 'status';
    const payload = changesState ? { p_kind: original.kind, p_id: original.cloudId, p_expected: original.updatedAt, p_status: draft?.status ?? null, p_delete: action === 'delete' }
      : {
        p_request: control.dataset.requestId, p_kind: draft?.kind ?? original?.kind,
        p_id: original?.cloudId ?? null, p_expected: original?.updatedAt ?? null, p_action: action, p_values: values,
      };
    const id = await cloudRequest(`/rest/v1/rpc/${changesState ? 'lagos_change_activity' : 'lagos_save_activity'}`, {
      method: 'POST', payload,
    });
    if (typeof id !== 'string' || !id) throw new Error('Supabase no confirmó la operación. Puedes volver a intentar el mismo envío.');
    if (cloud.generation !== generation) return;
    if (dialog.open && dialog.querySelector('.dialog-body') === currentDialog) dialog.close();
    const messages = { cancel: 'Actividad cancelada.', present: 'Presentación confirmada.', reschedule: 'Actividad reprogramada.', save: 'Actividad guardada.', status: 'Estado actualizado.', delete: 'Actividad eliminada de la agenda.' };
    try {
      const refreshed = await loadCloudData();
      if (cloud.generation === generation) {
        data = refreshed;
        render();
        announce(messages[action]);
      }
    } catch {
      if (cloud.generation === generation) announce(`${messages[action]} Vuelve a iniciar sesión para actualizar la agenda.`);
    }
  } catch (error) {
    if (cloud.generation === generation) {
      const message = ['PGRST202', 'PGRST205', '42P01'].includes(error.code) ? (action === 'delete' || action === 'status' ? 'Aplica la migración 202612110005_lagos_direct_import.sql para eliminar actividades o cambiar su estado.' : 'Aplica la migración 202612110003_lagos_agenda.sql en Supabase para editar la agenda.') :
        ['22023', '40001', '22007', '22008'].includes(error.code) ? error.details || 'Revisa los datos de la actividad.' : error.message;
      if (error.code === '40001') {
        try {
          const refreshed = await loadCloudData();
          if (cloud.generation === generation) {
            data = refreshed;
            if (dialog.open && dialog.querySelector('.dialog-body') === currentDialog) dialog.close();
            render();
          }
        } catch { /* Keep the previous view when the reload fails. */ }
      }
      if (cloud.generation === generation) announce(message);
    }
  } finally {
    if (cloud.generation === generation) cloud.busy = false;
    button.disabled = false;
  }
}

function leaveCloud(message = '') {
  rememberCloudSession = false;
  try { sessionStorage.removeItem(cloudSessionKey); } catch { /* The in-memory session is also cleared. */ }
  cloud.generation++;
  cloud.session = null;
  cloud.staged = null;
  cloud.mode = 'login';
  cloud.error = message;
  cloud.busy = false;
  clearImport();
  clearReview();
  clearDirectory();
  recentAudit.records = [];
  recentAudit.failed = false;
  data = { records: [], titles: {}, excluded: [] };
  state.menu = false;
  state.view = 'dashboard';
  notice.textContent = '';
  if (dialog.open) dialog.close();
  render();
}

async function signInCloud(form) {
  if (cloud.busy) return;
  const email = form.elements.email.value.trim();
  const password = form.elements.password.value;
  rememberCloudSession = form.elements.remember.checked;
  form.elements.password.value = '';
  cloud.busy = true;
  cloud.error = '';
  render();
  try {
    const result = await supabaseRequest('/auth/v1/token?grant_type=password', { method: 'POST', payload: { email, password } });
    setCloudSession(result);
    data = await loadCloudData();
    cloud.mode = 'private';
    state.view = 'dashboard';
    void refreshDashboard();
  } catch (error) {
    const message = error.status === 400 ? 'Comprueba el correo y la contraseña de tu cuenta de LAGOS.' :
      error.status === 429 ? 'Demasiados intentos. Espera un momento antes de volver a ingresar.' :
      error.status === 403 ? 'Supabase no autorizó el acceso. Comprueba los permisos de la cuenta.' :
      error.status === 404 ? 'Comprueba que la migración de LAGOS se haya aplicado en el proyecto.' : error.message;
    leaveCloud(message);
  } finally {
    cloud.busy = false;
    render();
  }
}

async function signOutCloud() {
  const token = cloud.session?.access;
  leaveCloud();
  if (!token) return;
  try {
    await supabaseRequest('/auth/v1/logout?scope=local', { method: 'POST', token });
  } catch {
    if (cloud.mode === 'login' && !cloud.busy) {
      cloud.error = 'La sesión se cerró en esta página. Supabase no confirmó el cierre remoto.';
      render();
    }
  }
}

async function importCloudWorkbook() {
  if (cloud.mode !== 'private' || !preview || cloud.busy) return;
  const selected = preview;
  const generation = cloud.generation;
  cloud.busy = true;
  cloud.staged = null;
  if (dialog.open) dialog.close();
  render();
  try {
    const result = await cloudRequest('/rest/v1/rpc/lagos_import_workbook', {
      method: 'POST', payload: { p_filename: selected.filename, p_sha256: selected.digest, p_rows: selected.rows },
    });
    if (!result?.batch_id || !Array.isArray(result.failed)) throw new Error('Supabase no confirmó la importación. Puedes volver a intentar con el mismo archivo.');
    if (cloud.generation === generation && preview === selected) cloud.staged = result;
    try {
      const refreshed = await loadCloudData();
      if (cloud.generation === generation) data = refreshed;
    } catch {
      if (cloud.generation === generation && preview === selected) cloud.staged = { ...result, reload: true };
    }
  } catch (error) {
    if (cloud.generation === generation && preview === selected) cloud.staged = { error: error.code === 'PGRST202' ? 'Aplica la migración 202612110005_lagos_direct_import.sql para importar el Excel.' : error instanceof SupabaseRequestError ? 'Supabase rechazó la importación. Comprueba los permisos y la migración.' : error.message };
  } finally {
    if (cloud.generation === generation) {
      cloud.busy = false;
      render();
    }
  }
}

function loginScreen() {
  return `<main class="login-shell"><div class="login-art"><span class="brand-mark">${icon('Waves')}</span><h1>LAGOS</h1><p>Gestión de discursos públicos</p></div><section class="login-panel" aria-labelledby="login-title">${recoveryOpen ? recoveryContent() : `<h2 id="login-title">Iniciar sesión</h2><p class="meta">Usa la cuenta autorizada de la congregación.</p>
    <form id="login-form"><label class="field">Correo<input type="email" name="email" autocomplete="username" required${cloud.busy ? ' disabled' : ''}></label><label class="field">Contraseña<input type="password" name="password" autocomplete="current-password" required${cloud.busy ? ' disabled' : ''}></label><label class="import-check"><input type="checkbox" name="remember" checked> Mantener sesión al recargar</label><button type="submit" class="btn primary"${cloud.busy ? ' disabled' : ''}>${cloud.busy ? 'Conectando…' : 'Entrar a LAGOS'}</button></form>
    ${cloud.error ? `<p class="warning" role="alert">${escapeHtml(cloud.error)}</p>` : ''}${cloud.busy ? '' : `<div class="toolbar">${button('Olvidé mi contraseña', { action: 'recovery-open', variant: 'flat' })}${button('Abrir agenda de ejemplo', { action: 'open-demo', variant: 'flat' })}</div>`}`}</section></main>`;
}
