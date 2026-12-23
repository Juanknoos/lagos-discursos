const recentAudit = { records: [], failed: false, request: 0 };
let recoveryAccess = '';
let recoveryOpen = false;
let recoveryMessage = '';

function detectRecovery() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('type') !== 'recovery' && !hash.has('error_code')) return;
  recoveryAccess = hash.get('type') === 'recovery' ? hash.get('access_token') ?? '' : '';
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  if (recoveryAccess) recoveryOpen = true;
  else cloud.error = 'El enlace de recuperación expiró o no es válido. Solicita otro.';
}

function recoveryContent() {
  const resetting = Boolean(recoveryAccess);
  return `<h2 id="login-title">${resetting ? 'Elige una nueva contraseña' : 'Recuperar contraseña'}</h2><p class="meta">${resetting ? 'La nueva contraseña se guardará en tu cuenta de LAGOS.' : 'Escribe el correo de tu cuenta autorizada.'}</p><form id="password-recovery-form">
    ${resetting ? '<label class="field">Nueva contraseña<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>' : '<label class="field">Correo<input name="email" type="email" autocomplete="email" required></label>'}
    <button class="btn primary" type="submit"${cloud.busy ? ' disabled' : ''}>${resetting ? 'Guardar contraseña' : 'Enviar enlace'}</button></form>
    ${recoveryMessage ? `<p class="meta" role="status">${escapeHtml(recoveryMessage)}</p>` : ''}${button('Volver a iniciar sesión', { action: 'recovery-close', variant: 'flat' })}`;
}

async function submitRecovery(form) {
  if (cloud.busy) return;
  const resetting = Boolean(recoveryAccess);
  const field = resetting ? 'password' : 'email';
  const value = form.elements[field].value;
  if (!resetting && location.protocol !== 'https:' && !['localhost','127.0.0.1'].includes(location.hostname)) {
    recoveryMessage = 'Abre la dirección publicada de LAGOS para solicitar el enlace.';
    render();
    return;
  }
  if (resetting) form.elements.password.value = '';
  cloud.busy = true;
  recoveryMessage = '';
  render();
  try {
    if (resetting) {
      const recovered = recoveryAccess;
      await supabaseRequest('/auth/v1/user', { method: 'PUT', token: recovered, payload: { password: value } });
      recoveryAccess = '';
      recoveryOpen = false;
      cloud.error = 'Contraseña actualizada. Ya puedes iniciar sesión.';
      await supabaseRequest('/auth/v1/logout?scope=local', { method: 'POST', token: recovered }).catch(() => {});
    } else {
      const redirect = new URL('./', location.href).href;
      await supabaseRequest(`/auth/v1/recover?redirect_to=${encodeURIComponent(redirect)}`, { method: 'POST', payload: { email: value.trim() } });
      recoveryMessage = 'Si la cuenta puede recibir el enlace, revisa la bandeja de entrada.';
    }
  } catch (error) {
    recoveryMessage = error.status === 429 ? 'Espera un momento antes de solicitar otro enlace.' : resetting ? 'No se pudo guardar la contraseña. Puedes solicitar un enlace nuevo.' : 'No se pudo solicitar el enlace. Revisa la configuración de correo de Supabase.';
  } finally {
    cloud.busy = false;
    render();
  }
}

async function refreshDashboard() {
  if (cloud.mode !== 'private') return;
  const index = ++recentAudit.request;
  const generation = cloud.generation;
  try {
    const rows = await cloudRequest('/rest/v1/audit_logs?select=entity,operation,created_at&order=created_at.desc,id.desc&limit=6');
    if (recentAudit.request === index && generation === cloud.generation) {
      recentAudit.records = Array.isArray(rows) ? rows : [];
      recentAudit.failed = false;
    }
  } catch {
    if (recentAudit.request === index && generation === cloud.generation) recentAudit.failed = true;
  }
  if (generation === cloud.generation && state.view === 'dashboard') render();
}

function dashboardInsights(summary) {
  const { items: suggestions, repeat } = recommendOutlines(summary.catalog);
  const visitors = [...new Map(data.records.filter(item => item.kind === 'local' && item.status === 'presented' && item.speaker && keyText(item.congregation || '') !== 'lagos').sort((a,b) => compareRecord(a,b)).map(item=>[item.speakerId || keyText(item.speaker),item])).values()].sort((a,b)=>compareRecord(b,a)).slice(0,5);
  const entities = { talks: 'Discursos', outgoing_talks: 'Salidas', calendar_events: 'Eventos', import_batches: 'Importación', import_resolutions: 'Importación', speakers: 'Oradores', congregations: 'Congregaciones', arrangements: 'Arreglos', outlines: 'Bosquejos', speaker_outlines: 'Repertorio', arrangement_meeting_times: 'Horarios', congregation_aliases: 'Alias', settings: 'Ajustes' };
  const verbs = { INSERT: 'Alta', UPDATE: 'Cambio', DELETE: 'Eliminación' };
  return `<div class="columns release-insights"><section class="panel padded"><div class="section-title"><h2>Bosquejos sugeridos</h2></div><p class="meta">${repeat ? 'Disponibles, del que lleva más tiempo sin presentarse al más reciente.' : 'Disponibles y sin presentaciones confirmadas en Lagos.'}</p><div class="toolbar release-list">${suggestions.length ? suggestions.map(item=>button(outlineNumber(item.number), { action:'outline', value:item.number })).join('') : 'Sin sugerencias disponibles.'}</div></section>
    <section class="panel padded"><div class="section-title"><h2>Visitas recientes</h2></div>${visitors.length ? visitors.map(item=>`<div class="release-line"><strong>${escapeHtml(item.speaker)}</strong><span class="meta">${escapeHtml(item.congregation)} · ${escapeHtml(formatDate(item.date,longDate))}</span></div>`).join('') : '<p class="meta">Sin visitas confirmadas.</p>'}</section>
    ${cloud.mode === 'private' ? `<section class="panel padded"><div class="section-title"><h2>Actividad reciente</h2>${button('Actualizar', { action:'dashboard-refresh', variant:'flat' })}</div>${recentAudit.records.length ? recentAudit.records.map(row=>`<div class="release-line"><strong>${escapeHtml(entities[row.entity] || row.entity)}</strong><span class="meta">${escapeHtml(verbs[row.operation] || row.operation)} · ${escapeHtml(formatDate(row.created_at.slice(0,10),longDate))}</span></div>`).join('') : `<p class="meta">${recentAudit.failed ? 'No se pudo cargar la actividad reciente.' : 'Sin actividad para mostrar.'}</p>`}</section>` : ''}</div>`;
}

function administrationView() {
  return `${heading('Administración','Exportación y acceso a LAGOS')}<div class="columns"><section class="panel padded"><div class="section-title"><h2>Exportar a Excel</h2></div><p class="meta">Discursos, salidas, arreglos, oradores, congregaciones, bosquejos y eventos en un solo archivo.</p><div class="release-list">${button('Descargar Excel',{action:'export-lagos',variant:'primary',symbol:'FileText'})}</div></section><section class="panel padded"><div class="section-title"><h2>Respaldo y acceso</h2></div><p class="meta">La exportación sirve para consultar los registros. Para restaurar el proyecto, guarda también un respaldo de Supabase. La guía de despliegue incluye el respaldo y la transferencia de encargado.</p></section></div>`;
}
