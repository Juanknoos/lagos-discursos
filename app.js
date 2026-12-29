const today = todayInBogota();
const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const notice = document.querySelector('#notice');
const navigation = {
  dashboard: ['Panel principal', 'LayoutDashboard'], catalog: ['Bosquejos', 'LibraryBig'],
  calendar: ['Calendario', 'CalendarDays'], local: ['Discursos en Lagos', 'Mic2'], outgoing: ['Salidas', 'Send'],
  import: ['Importación', 'FileText'],
  directory: ['Directorios', 'BookOpen'],
  admin: ['Administración', 'PanelTop'],
};
const typeTones = { local: 'blue', outgoing: 'green', event: 'amber' };
const outlineTones = { unused: 'green', used: 'red', reserved: 'amber', excluded: 'slate' };
const statusTones = { scheduled: 'amber', presented: 'green', cancelled: 'red', rescheduled: 'slate', imported: 'slate' };
const monthFormat = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric' });
const state = { view: 'dashboard', month: today.slice(0, 7), agenda: false, calendarKind: '', query: '', outlineState: '', listStatus: '', menu: false };
let data = { records: [], titles: {}, excluded: [] };
let noticeTimer;

function readLocal() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && Array.isArray(saved.records) && Array.isArray(saved.excluded) && saved.titles) return saved;
  } catch { return null; }
  return null;
}

function persist(next, message, keepDialog = false) {
  if (cloud.mode !== 'demo') return false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    announce('El navegador bloqueó el almacenamiento. No se guardaron los cambios.');
    return false;
  }
  data = next;
  render();
  if (!keepDialog) {
    if (dialog.open) dialog.close();
    announce(message);
  }
  return true;
}

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconShapes[name] ?? ''}</svg>`;
}

function escapeHtml(value = '') {
  const substitutions = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, match => substitutions[match]);
}

function announce(message) {
  const target = dialog.open ? dialog.querySelector('.dialog-notice') : notice;
  notice.textContent = '';
  target.textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { target.textContent = ''; }, 4500);
}

function button(label, { action, symbol, variant = '', value = '', iconOnly = false } = {}) {
  return `<button type="button" class="btn ${variant}${iconOnly ? ' icon' : ''}" data-action="${action}" data-value="${escapeHtml(value)}"${iconOnly ? ` aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}"` : ''}>${symbol ? icon(symbol) : ''}${iconOnly ? '' : escapeHtml(label)}</button>`;
}

function badge(label, tone) {
  return `<span class="badge tone-${tone}">${escapeHtml(label)}</span>`;
}

function heading(title, description, actions = '') {
  return `<header class="heading"><div><h1>${escapeHtml(title)}</h1><p class="muted">${escapeHtml(description)}</p></div>${actions}</header>`;
}

function newRecord(label = 'Nueva programación', value = 'local') {
  return button(label, { action: 'new', symbol: 'Plus', variant: 'primary', value });
}

function recordTitle(record) {
  return record.title || (record.kind === 'event' ? 'Evento' : record.outline ? `Bosquejo ${outlineNumber(record.outline)}` : 'Discurso sin bosquejo');
}

function entry(record, display = 'kind') {
  const tone = display === 'kind' ? typeTones[record.kind] : statusTones[record.status];
  const label = display === 'kind' ? labels[record.kind] : labels[record.status];
  const month = formatDate(record.date, new Intl.DateTimeFormat('es-CO', { month: 'short' })).replace('.', '');
  const detail = [record.speaker, record.time, record.congregation].filter(Boolean).map(escapeHtml).join(' · ');
  return `<button type="button" class="entry" data-action="record" data-value="${escapeHtml(record.id)}"><span class="date-tile"><b>${Number(record.date.slice(-2))}</b>${escapeHtml(month)}</span><span><strong>${escapeHtml(recordTitle(record))}</strong>${detail ? `<span class="meta">${detail}</span>` : ''}</span>${badge(label, tone)}</button>`;
}

function empty(message) {
  return `<p class="empty">${escapeHtml(message)}</p>`;
}

function dashboard(summary) {
  const upcoming = data.records.filter(record => record.status === 'scheduled' && record.date >= today).sort(compareRecord);
  const next = upcoming.find(record => record.kind === 'local');
  const stats = [[194, 'Bosquejos totales', 'Layers', 'blue'], [summary.used, 'Presentados', 'CircleCheck', 'green'], [summary.unused, 'Sin registros', 'BookOpen', 'slate'], [summary.scheduled, 'Programados en Lagos', 'CalendarClock', 'amber']];
  const percent = Math.round(summary.used * 100 / CATALOG_SIZE);
  return `${heading('Panel principal', 'Gestión de discursos públicos', newRecord())}
    <section class="hero" aria-label="Próximo discurso en Lagos"><div class="hero-copy"><p class="eyebrow">${icon('CalendarDays')} Próximo discurso en Lagos</p><h2>${escapeHtml(next ? recordTitle(next) : 'Sin discursos programados')}</h2>
    <p class="meta">${next ? [formatDate(next.date, longDate), next.time, next.speaker].filter(Boolean).map(escapeHtml).join(' · ') : 'Programa una fecha desde la agenda.'}</p>
    ${next ? button('Ver detalles', { action: 'record', value: next.id }) : ''}</div><div class="hero-illustration" aria-hidden="true">${icon('CalendarDays')}</div></section>
    <section class="stats" aria-label="Estadísticas de los bosquejos">${stats.map(([count, label, symbol, tone]) => `<div class="panel stat"><span class="glyph tone-${tone}">${icon(symbol)}</span><div><b class="count">${count}</b><span class="meta">${escapeHtml(label)}</span></div></div>`).join('')}</section>
    <div class="columns"><section class="panel padded"><div class="section-title"><div><h2>Próximas actividades</h2><p class="meta">Discursos, salidas y eventos especiales</p></div>${button('Ver calendario', { action: 'view', value: 'calendar', variant: 'flat' })}</div>
    ${upcoming.length ? upcoming.slice(0, 5).map(record => entry(record)).join('') : empty('No hay actividades programadas.')}</section>
    <div class="stack"><section class="panel padded"><div class="section-title"><h2>Rotación de bosquejos</h2>${icon('Repeat2')}</div><div class="progress-head"><b>${percent}%</b><span class="meta">${summary.used} de ${CATALOG_SIZE} presentados</span></div><progress value="${summary.used}" max="${CATALOG_SIZE}" aria-label="Progreso de rotación"></progress><div class="rotation-footer"><span class="meta">${summary.repeated} ${summary.repeated === 1 ? 'bosquejo repetido' : 'bosquejos repetidos'}</span>${button('Ver catálogo', { action: 'view', value: 'catalog', variant: 'flat' })}</div></section>
    <section class="panel padded"><div class="section-title"><h2>Accesos rápidos</h2></div><div class="quick-grid">${button('Nueva salida', { action: 'new', value: 'outgoing', symbol: 'Send' })}${button('Nuevo evento', { action: 'new', value: 'event', symbol: 'CalendarDays' })}</div></section></div></div>${dashboardInsights(summary)}`;
}

function options(entries, selected) {
  return entries.map(([value, label]) => `<option value="${escapeHtml(value)}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
}

function catalogGrid(summary) {
  const query = state.query.trim().toLocaleLowerCase('es');
  const records = summary.catalog.filter(item => (!state.outlineState || item.state === state.outlineState) &&
    (!query || outlineNumber(item.number).includes(query) || String(item.number) === query || item.title.toLocaleLowerCase('es').includes(query)));
  return `<p class="meta" style="margin-bottom:8px" aria-live="polite">${records.length} de ${CATALOG_SIZE} bosquejos</p>${records.length ? `<div class="outline-grid">${records.map(item => `<button type="button" class="tone-${outlineTones[item.state]}" data-action="outline" data-value="${item.number}" aria-label="Bosquejo ${outlineNumber(item.number)}, ${escapeHtml(labels[item.state])}">${outlineNumber(item.number)}</button>`).join('')}</div>` : empty('No encontramos bosquejos con estos filtros.')}`;
}

function catalog(summary) {
  return `${heading('Bosquejos', 'Catálogo y rotación de discursos en Lagos')}
    <section class="panel padded"><div class="catalog-toolbar"><label class="search-wrap">${icon('Search')}<input data-control="query" aria-label="Buscar por número o título" placeholder="Buscar por número o título" value="${escapeHtml(state.query)}"></label>
    <select data-control="outlineState" aria-label="Estado del bosquejo">${options([['', 'Todos los estados'], ...Object.keys(outlineTones).map(key => [key, labels[key]])], state.outlineState)}</select></div><div class="legend">${Object.entries(outlineTones).map(([key, tone]) => badge(labels[key], tone)).join('')}</div><div id="catalog-grid">${catalogGrid(summary)}</div></section>`;
}

function calendar() {
  const start = `${state.month}-01`;
  const weekOffset = (new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7;
  const activities = data.records.filter(record => record.date.startsWith(state.month) && (!state.calendarKind || record.kind === state.calendarKind)).sort(compareRecord);
  const dayCount = new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)), 0)).getUTCDate();
  const dayCells = Array.from({ length: Math.ceil((weekOffset + dayCount) / 7) * 7 }, (_, index) => {
    const date = shiftDate(start, index - weekOffset);
    const day = Number(date.slice(-2));
    if (!date.startsWith(state.month)) return '<div class="day outside"></div>';
    const records = activities.filter(record => record.date === date);
    const number = `<button type="button" class="day-number${date === today ? ' current' : ''}" data-action="day" data-value="${date}" aria-label="Programar el ${escapeHtml(formatDate(date, longDate))}">${day}</button>`;
    return `<div class="day">${number}${records.map(record => {
      const historical = ['cancelled', 'rescheduled'].includes(record.status);
      return `<button class="calendar-entry tone-${historical ? statusTones[record.status] : typeTones[record.kind]}" type="button" data-action="record" data-value="${escapeHtml(record.id)}" title="${escapeHtml(recordTitle(record))}">${historical ? `${escapeHtml(labels[record.status])} · ` : ''}${escapeHtml(recordTitle(record))}</button>`;
    }).join('')}</div>`;
  });
  return `${heading('Calendario', 'Discursos, salidas y eventos en un solo lugar', newRecord())}<section class="panel padded"><div class="calendar-toolbar"><div class="toolbar">
    ${button('Mes anterior', { action: 'month', value: '-1', symbol: 'ChevronLeft', iconOnly: true })}<h2 class="calendar-title">${escapeHtml(formatDate(start, monthFormat))}</h2>${button('Mes siguiente', { action: 'month', value: '1', symbol: 'ChevronRight', iconOnly: true })}${button('Hoy', { action: 'today' })}</div>
    <div class="toolbar"><select data-control="calendarKind" aria-label="Tipo de actividad">${options([['', 'Todas las actividades'], ['local', 'En Lagos'], ['outgoing', 'Salidas'], ['event', 'Eventos']], state.calendarKind)}</select>${button(state.agenda ? 'Ver mes' : 'Ver agenda', { action: 'agenda', symbol: state.agenda ? 'CalendarDays' : 'List' })}</div></div>
    ${state.agenda ? (activities.length ? activities.map(record => entry(record)).join('') : empty('No hay actividades para este mes.')) : `<div class="calendar">${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(day => `<div class="weekday">${day}</div>`).join('')}${dayCells.join('')}</div>`}</section>`;
}

function recordList(kind) {
  const local = kind === 'local';
  const records = data.records.filter(record => record.kind === kind && (!state.listStatus || record.status === state.listStatus)).sort((a, b) => compareRecord(b, a));
  return `${heading(local ? 'Discursos en Lagos' : 'Salidas', local ? 'Programación e historial de la congregación' : 'Programación e historial de salidas a otras congregaciones', newRecord(local ? 'Nuevo discurso' : 'Nueva salida', kind))}
    <section class="panel padded"><div class="section-title"><h2>${records.length} ${records.length === 1 ? 'registro' : 'registros'}</h2><select data-control="listStatus" aria-label="Estado de los registros">${options([['', 'Todos los estados'], ...Object.keys(statusTones).map(key => [key, labels[key]])], state.listStatus)}</select></div>${records.length ? records.map(record => entry(record, 'status')).join('') : empty('No hay registros con este filtro.')}</section>`;
}

function render() {
  if (cloud.mode === 'login') { app.innerHTML = loginScreen(); return; }
  const summary = summarize(data);
  const dark = document.documentElement.dataset.theme === 'dark';
  const pages = { dashboard: () => dashboard(summary), catalog: () => catalog(summary), calendar, import: importScreen, directory: directoryView, admin: administrationView };
  const content = pages[state.view] ? pages[state.view]() : recordList(state.view);
  app.innerHTML = `<div class="shell"><aside id="sidebar" class="sidebar${state.menu ? ' open' : ''}"><div class="brand"><span class="brand-mark">${icon('Waves')}</span><div><strong>LAGOS</strong><small>Congregación Lagos</small></div></div>
    <nav class="nav" aria-label="Navegación principal">${Object.entries(navigation).filter(([key]) => !['directory','admin'].includes(key) || cloud.mode === 'private').map(([key, [name, symbol]]) => `<button type="button" data-action="view" data-value="${key}"${state.view === key ? ' aria-current="page"' : ''}>${icon(symbol)}${name}</button>`).join('')}</nav>
    <div class="demo">${icon(cloud.mode === 'demo' ? 'CircleHelp' : 'Check')}<div><strong>${cloud.mode === 'demo' ? 'Vista de prueba' : 'Conectado a Supabase'}</strong><small>${cloud.mode === 'demo' ? 'Datos de ejemplo. Los cambios se guardan en este navegador.' : 'Consulta de agenda y revisión de importaciones.'}</small></div></div></aside>
    ${state.menu ? '<button class="nav-overlay" data-action="menu" aria-label="Cerrar menú"></button>' : ''}<div class="stage"><header class="topbar"><div class="topbar-start"><button class="btn icon mobile-menu" type="button" data-action="menu" aria-label="Menú principal" aria-controls="sidebar" aria-expanded="${state.menu}">${icon('Menu')}</button><b>${navigation[state.view][0]}</b></div><div class="toolbar"><span class="today meta">${icon('CalendarDays')}${escapeHtml(formatDate(today, longDate))}</span>${button(dark ? 'Activar tema claro' : 'Activar tema oscuro', { action: 'theme', symbol: dark ? 'Sun' : 'Moon', iconOnly: true })}${button(cloud.mode === 'demo' ? 'Volver al acceso' : 'Cerrar sesión', { action: 'sign-out', variant: 'flat' })}</div></header><main id="main" class="frame">${content}</main></div></div>`;
}

function openDialog(title, body) {
  dialog.innerHTML = `<div class="dialog-top"><h2 id="dialog-title">${escapeHtml(title)}</h2>${button('Cerrar', { action: 'close', symbol: 'X', iconOnly: true })}</div><div class="dialog-body">${body}<p class="dialog-notice" role="status"></p></div>`;
  if (!dialog.open) dialog.showModal();
  else dialog.querySelector('button').focus();
}

function recordEditor(record = {}, defaults = {}) {
  if (cloud.mode === 'login' || cloud.busy) return;
  const privateMode = cloud.mode === 'private';
  const reprogram = privateMode && defaults.action === 'reschedule';
  const kind = record.kind ?? defaults.kind ?? 'local';
  const value = key => escapeHtml(record[key] ?? defaults[key] ?? '');
  const status = reprogram ? 'scheduled' : record.status ?? 'scheduled';
  const lockType = privateMode && record.id;
  openDialog(reprogram ? 'Reprogramar actividad' : record.id ? 'Editar actividad' : 'Nueva programación', `<form id="record-form" data-id="${escapeHtml(record.id ?? '')}" data-operation="${reprogram ? 'reschedule' : 'save'}"><div class="form-grid">
    <label class="field">Tipo<select name="kind"${lockType ? ' disabled' : ''}>${options([['local', 'Discurso en Lagos'], ['outgoing', 'Salida'], ['event', 'Evento especial']], kind)}</select></label>
    ${privateMode ? `<input type="hidden" name="status" value="${escapeHtml(status)}"><label class="field">Estado<input value="${escapeHtml(labels[status])}" readonly></label>
    <label class="field" data-event>Tipo de evento<select name="event_kind">${options(Object.entries(eventKinds), record.event_kind || 'other')}</select></label>` : `<label class="field">Estado<select name="status">${options(Object.keys(statusTones).map(key => [key, labels[key]]), status)}</select></label>`}
    <label class="field">Fecha<input type="date" name="date" required value="${value('date') || today}"></label>
    <label class="field">Hora opcional<input type="time" name="time" value="${value('time')}"></label>
    <label class="field" data-talk>Orador<input name="speaker" list="agenda-speakers" maxlength="120" value="${value('speaker')}"></label><datalist id="agenda-speakers"></datalist>
    <label class="field" data-talk>Congregación${defaults.directoryConference ? `<select name="congregation" required>${options([['','Elige una congregación'], ...congregationChoices().map(row=>[row.name,row.label])],'')}</select>` : `<input name="congregation" list="agenda-congregations" maxlength="120" value="${value('congregation')}">`}</label><datalist id="agenda-congregations"></datalist>
    <label class="field" data-talk>Bosquejo<input type="number" name="outline" min="1" max="194" step="1" value="${value('outline')}"></label>
    <label class="field">Título<input name="title" maxlength="160" value="${value('title')}"></label>
    <label class="field full">Observaciones<textarea name="notes" rows="3" maxlength="1000">${value('notes')}</textarea></label></div>
    ${reprogram ? '<p class="meta" style="margin-top:12px">La fecha anterior quedará en el historial como reprogramada.</p>' : ''}
    <div id="record-warning" class="warning" hidden role="status"></div><div class="dialog-actions">${button('Volver', { action: 'close' })}<button class="btn primary" type="submit">Guardar</button></div></form>`);
  syncRecordFields();
  void fillAgendaSuggestions(dialog.querySelector('#record-form'));
}

function syncRecordFields() {
  const form = dialog.querySelector('#record-form');
  const event = form.elements.kind.value === 'event';
  const eventType = form.querySelector('[data-event]');
  if (eventType) {
    eventType.hidden = !event;
    form.elements.event_kind.disabled = !event;
  }
  for (const field of form.querySelectorAll('[data-talk]')) field.hidden = event;
  for (const field of ['speaker', 'congregation', 'outline']) {
    form.elements[field].required = !event;
    form.elements[field].disabled = event;
  }
  form.elements.title.required = event;
}

function recordDetail(record) {
  const detail = [['Tipo', eventKinds[record.event_kind] || labels[record.kind]], ['Estado', labels[record.status]], ['Fecha', formatDate(record.date, longDate)], ['Hora', record.time], ['Orador', record.speaker], ['Congregación', record.congregation], ['Bosquejo', record.outline ? outlineNumber(record.outline) : ''], ['Observaciones', record.notes]];
  const actions = [];
  actions.push(button('Eliminar', { action: 'remove', value: record.id, symbol: 'Trash2', variant: 'danger' }));
  if (cloud.mode === 'demo' || record.status !== 'rescheduled') actions.push(button('Editar', { action: 'edit', value: record.id, symbol: 'Pencil' }));
  if (cloud.mode === 'private' && record.status !== 'rescheduled') actions.push(button('Cambiar estado', { action: 'change-status', value: record.id }));
  if (record.status === 'scheduled') {
    if (cloud.mode === 'private') actions.push(button('Cancelar actividad', { action: 'cancel-activity', value: record.id, variant: 'danger' }), button('Reprogramar', { action: 'reschedule', value: record.id, symbol: 'CalendarClock' }));
    if (record.kind !== 'event' && record.date <= today) actions.push(button('Confirmar presentación', { action: 'present', value: record.id, symbol: 'Check', variant: 'primary' }));
  }
  openDialog(recordTitle(record), `<dl class="details">${detail.filter(([, value]) => value).map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>${actions.length ? `<div class="dialog-actions">${actions.join('')}</div>` : ''}`);
}

function outlineDetail(number) {
  const item = summarize(data).catalog[number - 1];
  if (!item) return;
  const recordLinks = list => list.length ? `<ul class="detail-list">${list.map(record => `<li>${escapeHtml(formatDate(record.date, longDate))}</li>`).join('')}</ul>` : '<p class="meta">Sin registros</p>';
  openDialog(`Bosquejo ${outlineNumber(item.number)}`, `${badge(labels[item.state], outlineTones[item.state])}
    <form id="outline-form" data-number="${item.number}"><label class="field" style="margin-top:12px">Título opcional<input name="title" maxlength="160" value="${escapeHtml(item.title)}"></label>
    ${cloud.mode === 'private' ? `<label class="field">Observaciones<textarea name="notes" maxlength="1000" rows="3">${escapeHtml(data.outlineNotes?.[number])}</textarea></label>` : ''}
    <div class="dialog-actions"><button type="submit" class="btn">${cloud.mode === 'private' ? 'Guardar cambios' : 'Guardar título'}</button></div></form>
    <h3>Presentaciones en Lagos (${item.past.length})</h3>${recordLinks(item.past)}<h3 style="margin-top:10px">Fechas programadas</h3>${recordLinks(item.planned)}
    <div class="dialog-actions">${button(item.state === 'excluded' ? 'Reincorporar' : 'Excluir temporalmente', { action: 'exclude', value: item.number })}${button('Programar', { action: 'plan-outline', value: item.number, variant: 'primary', symbol: 'CalendarDays' })}</div>`);
}

async function savePrivateOutline(number, changes, control, message) {
  if (cloud.busy) return;
  const generation = cloud.generation;
  const owner = dialog.querySelector('.dialog-body');
  cloud.busy = true;
  control.disabled = true;
  try {
    const rows = await cloudRequest(`/rest/v1/outlines?number=eq.${number}&select=number,title,notes,excluded`, {method:'PATCH',payload:changes,prefer:'return=representation'});
    const row = rows?.[0];
    if (row?.number !== number) throw new Error('Supabase no confirmó el cambio del bosquejo.');
    if (cloud.generation !== generation) return;
    data = { ...data, titles:{...data.titles,[number]:row.title}, outlineNotes:{...data.outlineNotes,[number]:row.notes}, excluded:[...data.excluded.filter(item=>item!==number), ...(row.excluded ? [number] : [])] };
    render();
    if (dialog.open && dialog.querySelector('.dialog-body') === owner) outlineDetail(number);
    announce(message);
  } catch (error) {
    if (cloud.generation === generation) announce(error.message);
  } finally {
    if (cloud.generation === generation) cloud.busy = false;
    control.disabled = false;
  }
}

function showConfirmation(record, isDelete) {
  openDialog(isDelete ? 'Eliminar actividad' : 'Confirmar presentación', `<p>${isDelete ? '¿Quieres quitar esta actividad de la agenda y de los conteos?' : 'Confirma únicamente si el discurso se presentó.'}</p><div class="dialog-actions">${button('Volver', { action: 'record', value: record.id })}${button(isDelete ? 'Sí, eliminar' : 'Confirmar', { action: isDelete ? 'confirm-remove' : 'confirm-present', value: record.id, variant: 'primary' })}</div>`);
}

function changeStatusDialog(record) {
  const states = record.kind === 'event' ? ['scheduled', 'cancelled'] : ['scheduled', 'presented', 'cancelled', 'imported'];
  openDialog('Cambiar estado', `<form id="activity-status-form" data-id="${escapeHtml(record.id)}"><label class="field">Nuevo estado<select name="status" required>${options(states.map(key => [key, labels[key]]), record.status)}</select></label><div class="dialog-actions">${button('Volver', { action: 'record', value: record.id })}<button class="btn primary" type="submit">Guardar estado</button></div></form>`);
}

function visit(view) {
  if (!navigation[view]) return;
  if (['directory','admin'].includes(view) && cloud.mode !== 'private') return;
  if (state.view === 'import' && view !== 'import') {
    clearImport();
    clearReview();
  }
  state.view = view;
  state.menu = false;
  state.listStatus = '';
  if (view === 'directory') void showDirectory();
  else render();
  if (view === 'dashboard') void refreshDashboard();
}

function openRecordAction(action, id, control) {
  const record = data.records.find(item => item.id === id);
  if (!record) return;
  if (action === 'record') recordDetail(record);
  if (action === 'edit') recordEditor(record);
  if (action === 'change-status' && cloud.mode === 'private') changeStatusDialog(record);
  if (action === 'reschedule' && cloud.mode === 'private' && record.status === 'scheduled') recordEditor(record, { action: 'reschedule' });
  if (action === 'cancel-activity' && cloud.mode === 'private') {
    openDialog('Cancelar actividad', `<p>La actividad se conservará en el historial como cancelada.</p><div class="dialog-actions">${button('Volver', { action: 'record', value: id })}${button('Confirmar cancelación', { action: 'confirm-cancel', value: id, variant: 'primary' })}</div>`);
  }
  if (action === 'confirm-cancel' && cloud.mode === 'private') void saveCloudActivity('cancel', record, null, control);
  if (action === 'remove' || action === 'present') showConfirmation(record, action === 'remove');
  if (action === 'confirm-remove' || action === 'confirm-present') {
    const removing = action === 'confirm-remove';
    if (removing && cloud.mode === 'private') { void saveCloudActivity('delete', record, null, control); return; }
    if (!removing && (record.kind === 'event' || record.date > today || record.status !== 'scheduled')) return;
    if (!removing && cloud.mode === 'private') { void saveCloudActivity('present', record, null, control); return; }
    const records = removing ? data.records.filter(item => item.id !== id) : data.records.map(item => item.id === id ? { ...item, status: 'presented' } : item);
    persist({ ...data, records }, removing ? 'Actividad eliminada.' : 'Presentación confirmada.');
  }
}

function toggleTheme() {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('lagos.theme', theme); } catch { /* The selected theme still applies to this page. */ }
  render();
}

document.addEventListener('click', event => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const { action, value } = trigger.dataset;
  switch (action) {
    case 'dashboard-refresh': void refreshDashboard(); break;
    case 'export-lagos': void exportLagos(); break;
    case 'recovery-open': recoveryOpen = true; recoveryMessage = ''; render(); break;
    case 'recovery-close':
      if (cloud.busy) break;
      recoveryOpen = false; recoveryAccess = ''; recoveryMessage = ''; render(); break;
    case 'open-demo':
      cloud.mode = 'demo';
      data = readLocal() ?? sampleData(today);
      render();
      break;
    case 'sign-out': void signOutCloud(); break;
    case 'direct-import': void importCloudWorkbook(); break;
    case 'review-open': void loadReviewBatches(value); break;
    case 'directory-tab':
      if (!directoryKinds[value]) break;
      directory.kind = value;
      directory.query = '';
      render();
      break;
    case 'directory-refresh': void showDirectory(); break;
    case 'directory-conference': recordEditor({}, {kind:'outgoing',directoryConference:true}); break;
    case 'directory-detail': directoryDetail(value); break;
    case 'directory-new': directoryEditor(); break;
    case 'directory-edit': directoryEditor(value); break;
    case 'directory-add-time': document.querySelector('#directory-times').insertAdjacentHTML('beforeend', scheduleRow()); break;
    case 'directory-remove-time': trigger.closest('.directory-time').remove(); break;
    case 'review-group': openReviewGroup(); break;
    case 'review-close': clearReview(); render(); break;
    case 'review-row': openReviewRow(Number(value)); break;
    case 'review-page':
      if (review.batch && !review.busy) void loadReviewRows(review.batch.id, review.page + Number(value));
      break;
    case 'view': visit(value); break;
    case 'close': dialog.close(); break;
    case 'new': recordEditor({}, { kind: value }); break;
    case 'day': recordEditor({}, { date: value }); break;
    case 'record': case 'edit': case 'present': case 'remove': case 'confirm-remove': case 'confirm-present': case 'reschedule': case 'cancel-activity': case 'confirm-cancel': case 'change-status': openRecordAction(action, value, trigger); break;
    case 'outline': outlineDetail(Number(value)); break;
    case 'plan-outline': recordEditor({}, { outline: Number(value) }); break;
    case 'exclude': {
      const number = Number(value);
      const wasExcluded = data.excluded.includes(number);
      if (cloud.mode === 'private') {
        void savePrivateOutline(number,{excluded:!wasExcluded},trigger,wasExcluded?'Bosquejo reincorporado.':'Bosquejo excluido temporalmente.');
        break;
      }
      const excluded = wasExcluded ? data.excluded.filter(item => item !== number) : [...data.excluded, number];
      const message = wasExcluded ? 'Bosquejo reincorporado.' : 'Bosquejo excluido temporalmente.';
      if (persist({ ...data, excluded }, message, true)) {
        outlineDetail(number);
        announce(message);
      }
      break;
    }
    case 'agenda': state.agenda = !state.agenda; render(); break;
    case 'today': state.month = today.slice(0, 7); render(); break;
    case 'month': {
      const [year, month] = state.month.split('-').map(Number);
      state.month = new Date(Date.UTC(year, month - 1 + Number(value), 1)).toISOString().slice(0, 7);
      render();
      break;
    }
    case 'menu': {
      state.menu = !state.menu;
      render();
      if (state.menu) app.querySelector('.nav [aria-current]').focus();
      else app.querySelector('.mobile-menu').focus();
      break;
    }
    case 'theme': toggleTheme(); break;
    case 'import-clear': clearImport(); render(); break;
    case 'import-detail': showImportDetail(Number(value)); break;
    case 'import-page':
      importPage += Number(value);
      document.querySelector('#import-rows').innerHTML = renderImportRows();
      document.querySelector('.import-table-wrap').scrollIntoView({ block: 'nearest' });
      break;
  }
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !state.menu || dialog.open) return;
  state.menu = false;
  render();
  app.querySelector('.mobile-menu').focus();
});

document.addEventListener('input', event => {
  if (event.target.dataset.control === 'directory-search') {
    directory.query = event.target.value;
    document.querySelector('#directory-rows').innerHTML = directoryRows();
  }
  if (event.target.matches('#record-form [name="congregation"]')) void fillAgendaSuggestions(event.target.form);
  if (event.target.dataset.control === 'query') {
    state.query = event.target.value;
    document.querySelector('#catalog-grid').innerHTML = catalogGrid(summarize(data));
  }
  const form = event.target.closest('#record-form');
  if (form) {
    const warning = form.querySelector('#record-warning');
    warning.hidden = true;
    form.querySelector('[type="submit"]').textContent = 'Guardar';
    delete form.dataset.confirmed;
  }
});

document.addEventListener('change', event => {
  if (event.target.matches('#review-group-form [name="kind"]')) syncReviewGroup(event.target.form);
  if (event.target.matches('#review-group-form [name="status"]')) event.target.form.elements.confirm.checked = false;
  if (event.target.matches('#record-form [name="kind"]')) {
    syncRecordFields();
    void fillAgendaSuggestions(event.target.form);
  }
  const key = event.target.dataset.control;
  if (key === 'import-file') { void previewImportFile(event.target.files[0]); return; }
  if (key === 'review-batch') {
    if (event.target.value) void loadReviewRows(event.target.value, 0);
    else { review.batch = null; review.rows = []; review.error = ''; review.message = ''; render(); }
    return;
  }
  if (key === 'import-sheet' || key === 'import-issues') {
    if (key === 'import-sheet') importSheet = event.target.value;
    else importIssuesOnly = event.target.checked;
    importPage = 0;
    document.querySelector('#import-rows').innerHTML = renderImportRows();
    return;
  }
  if (!['outlineState', 'calendarKind', 'listStatus'].includes(key)) return;
  state[key] = event.target.value;
  if (key === 'outlineState') document.querySelector('#catalog-grid').innerHTML = catalogGrid(summarize(data));
  else render();
});

document.addEventListener('submit', event => {
  const form = event.target;
  if (form.id === 'login-form') { event.preventDefault(); void signInCloud(form); return; }
  if (form.id === 'password-recovery-form') { event.preventDefault(); void submitRecovery(form); return; }
  if (form.id === 'directory-form') { event.preventDefault(); void saveDirectory(form); return; }
  if (form.id === 'activity-status-form') {
    event.preventDefault();
    const original = data.records.find(item => item.id === form.dataset.id);
    if (original) void saveCloudActivity('status', original, { status: form.elements.status.value }, form);
    return;
  }
  if (form.id === 'review-form') { event.preventDefault(); void approveReviewRow(form); return; }
  if (form.id === 'review-group-form') { event.preventDefault(); void approveReviewGroup(form); return; }
  if (!['record-form', 'outline-form'].includes(form.id)) return;
  event.preventDefault();
  const fields = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
  if (form.id === 'outline-form') {
    if (cloud.mode === 'private') {
      void savePrivateOutline(Number(form.dataset.number),{title:fields.title || null,notes:fields.notes || null},form.querySelector('[type="submit"]'),'Cambios guardados.');
      return;
    }
    const titles = { ...data.titles, [form.dataset.number]: fields.title };
    if (persist({ ...data, titles }, 'Título guardado.', true)) {
      outlineDetail(Number(form.dataset.number));
      announce('Título guardado.');
    }
    return;
  }
  const kind = form.elements.kind.value;
  if ((kind === 'event' && !fields.title) || (kind !== 'event' && (!fields.speaker || !fields.congregation))) {
    announce(kind === 'event' ? 'Escribe el título del evento.' : 'Escribe el orador y la congregación.');
    return;
  }
  const record = { ...fields, kind, id: form.dataset.id, outline: kind === 'event' ? null : Number(fields.outline), speaker: fields.speaker ?? '', congregation: fields.congregation ?? '' };
  if (record.status === 'presented' && record.date > today) {
    announce('La fecha de una presentación confirmada no puede estar en el futuro.');
    return;
  }
  const warnings = warningsFor(data, record);
  if (warnings.length && !form.dataset.confirmed) {
    const warning = form.querySelector('#record-warning');
    warning.hidden = false;
    warning.innerHTML = `<strong>Revisa antes de guardar</strong><ul>${warnings.map(message => `<li>${escapeHtml(message)}</li>`).join('')}</ul>`;
    form.dataset.confirmed = 'yes';
    form.querySelector('[type="submit"]').textContent = 'Guardar de todos modos';
    return;
  }
  if (cloud.mode === 'private') {
    const original = data.records.find(item => item.id === record.id);
    if (record.id && !original) { announce('La actividad ya no está disponible.'); return; }
    void saveCloudActivity(form.dataset.operation, original, record, form);
    return;
  }
  const records = record.id ? data.records.map(item => item.id === record.id ? record : item) : [...data.records, { ...record, id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}` }];
  persist({ ...data, records }, 'Actividad guardada en este navegador.');
});

try {
  if (localStorage.getItem('lagos.theme') === 'dark') document.documentElement.dataset.theme = 'dark';
} catch { /* Use the initial theme if storage is unavailable. */ }
detectRecovery();
render();
void restoreCloudSession();
