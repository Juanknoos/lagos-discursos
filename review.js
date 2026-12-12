const review = { open: false, batches: [], batch: null, rows: [], page: 0, busy: false, error: '', message: '', request: 0 };
const reviewPageSize = 15;
const eventKinds = { visit: 'Visita especial', assembly: 'Asamblea', no_talk: 'Fecha sin discurso', other: 'Otro evento' };
const manualImportStates = ['scheduled','presented','cancelled','rescheduled'].map(key => [key, labels[key]]);

function clearReview() {
  Object.assign(review, { open: false, batches: [], batch: null, rows: [], page: 0, busy: false, error: '', message: '', request: review.request + 1 });
}

function reviewError(error) {
  if (['PGRST202', 'PGRST205', 'PGRST200', '42P01'].includes(error.code)) {
    return 'Aplica la migración 202612110002_lagos_review.sql en Supabase y vuelve a abrir el lote.';
  }
  if (['22023', '22007', '22008'].includes(error.code)) return error.details || 'Revisa los campos de la fila.';
  return error instanceof SupabaseRequestError ? 'Supabase no pudo completar la revisión. Inténtalo de nuevo.' : error.message;
}

async function loadReviewBatches(selected) {
  if (cloud.mode !== 'private') return;
  const request = ++review.request;
  Object.assign(review, { open: true, busy: true, batch: null, rows: [], error: '', message: '' });
  render();
  try {
    const batches = await readCloudRows('import_batches', 'id,filename,source_row_count,created_at', 'created_at.desc,id.asc');
    if (request !== review.request) return;
    review.batches = batches;
    const requested = batches.find(batch => batch.id === selected);
    if (requested) {
      await loadReviewRows(requested.id, 0);
      return;
    }
  } catch (error) {
    if (request === review.request) review.error = reviewError(error);
  } finally {
    if (request === review.request) { review.busy = false; render(); }
  }
}

async function loadReviewRows(id, page, message = '') {
  if (cloud.mode !== 'private') return;
  const batch = review.batches.find(item => item.id === id);
  if (!batch) return;
  const request = ++review.request;
  Object.assign(review, { open: true, busy: true, batch, rows: [], page, error: '', message });
  render();
  try {
    const query = new URLSearchParams({
      batch_id: `eq.${batch.id}`, order: 'sheet.asc,row_number.asc', limit: String(reviewPageSize), offset: String(page * reviewPageSize),
      select: 'sheet,row_number,row_kind,original,normalized,issues,resolution:import_resolutions(outcome,reviewed_values)',
    });
    const rows = await cloudRequest(`/rest/v1/import_rows?${query}`);
    if (request !== review.request) return;
    if (!Array.isArray(rows)) throw new Error('Supabase devolvió un lote inesperado.');
    review.rows = rows.map(row => ({ ...row, resolution: Array.isArray(row.resolution) ? row.resolution[0] : row.resolution }));
  } catch (error) {
    if (request === review.request) review.error = reviewError(error);
  } finally {
    if (request === review.request) { review.busy = false; render(); }
  }
}

function renderReview() {
  if (cloud.mode !== 'private' || !review.open) return '';
  const choices = review.batches.map(batch => [batch.id, `${batch.filename} · ${batch.source_row_count} filas · ${formatDate(batch.created_at.slice(0, 10), longDate)}`]);
  const batchSelect = choices.length ? `<label class="field">Lote<select data-control="review-batch"${review.busy ? ' disabled' : ''}>${options([['', 'Selecciona un lote'], ...choices], review.batch?.id ?? '')}</select></label>` : '';
  const summary = review.busy ? '<p role="status">Consultando lotes…</p>' : review.error ? `<p role="alert" class="warning">${escapeHtml(review.error)}</p>` : '';
  const start = review.page * reviewPageSize;
  const table = `<div class="import-table-wrap"><table class="import-table"><thead><tr><th scope="col">Origen</th><th scope="col">Tipo</th><th scope="col">Registro</th><th scope="col">Revisión</th></tr></thead><tbody>${review.rows.map((row, index) => {
    const label = row.normalized.title || row.normalized.speaker || row.normalized.contact || 'Registro incompleto';
    const outcome = row.resolution?.outcome;
    return `<tr><td>${escapeHtml(row.sheet)} · ${row.row_number}</td><td>${escapeHtml(importKinds[row.row_kind])}</td><td>${button(label, { action: 'review-row', value: index, variant: 'flat' })}</td><td>${outcome ? badge(outcome === 'matched' ? 'Vinculado' : 'Incorporado', 'green') : badge('Pendiente', 'amber')}</td></tr>`;
  }).join('')}</tbody></table></div><div class="section-title import-pagination"><p class="meta">Filas ${start + 1}–${start + review.rows.length} de ${review.batch?.source_row_count}</p><div class="toolbar">${start ? button('Anterior', { action: 'review-page', value: '-1' }) : ''}${start + review.rows.length < review.batch?.source_row_count ? button('Siguiente', { action: 'review-page', value: '1' }) : ''}</div></div>`;
  return `<section class="panel padded review-panel" aria-label="Lotes guardados"><div class="section-title"><div><h2>Lotes guardados</h2><p class="meta">Puedes incorporar un grupo sin avisos o revisar una fila.</p></div><div class="toolbar">${review.batch && !review.busy && !review.error ? button('Incorporar por grupo', { action: 'review-group', variant: 'primary' }) : ''}${button('Cerrar lotes', { action: 'review-close' })}</div></div>${batchSelect}${summary}${review.message ? `<p class="import-success" role="status">${escapeHtml(review.message)}</p>` : ''}${review.rows.length ? table : (!review.busy && !review.error && !choices.length ? empty('Aún no hay lotes guardados.') : '')}</section>`;
}

function openReviewGroup() {
  if (cloud.mode !== 'private' || review.busy || !review.batch) return;
  openDialog('Incorporar por grupo', `<p class="meta">Se incorporan las filas pendientes sin avisos del grupo seleccionado. Las demás quedan disponibles para revisión individual.</p>
    <form id="review-group-form"><fieldset class="form-grid review-fields" style="margin-top:12px">
      <label class="field full">Grupo<select name="kind" required>${options(Object.entries(importKinds), 'local')}</select></label>
      <label class="field full" data-group-status>Estado para todo el grupo<select name="status" required>${options([['', 'Elige el estado'], ...manualImportStates], '')}</select></label>
      <label class="import-check full" data-group-status><input type="checkbox" name="confirm" required> Confirmo que este estado corresponde a las filas sin avisos del grupo.</label>
    </fieldset><div class="dialog-actions">${button('Volver', { action: 'close' })}<button class="btn primary" type="submit">Incorporar grupo</button></div></form>`);
}

function syncReviewGroup(form) {
  const requiresStatus = ['local', 'outgoing'].includes(form.elements.kind.value);
  for (const field of form.querySelectorAll('[data-group-status]')) field.hidden = !requiresStatus;
  for (const name of ['status', 'confirm']) form.elements[name].disabled = !requiresStatus;
  form.elements.status.value = '';
  form.elements.confirm.checked = false;
}

async function approveReviewGroup(form) {
  if (cloud.mode !== 'private' || review.busy || !review.batch) return;
  const request = review.request;
  const batchId = review.batch.id;
  const page = review.page;
  const submit = form.querySelector('[type="submit"]');
  review.busy = true;
  submit.disabled = true;
  try {
    const result = await cloudRequest('/rest/v1/rpc/lagos_approve_import_group', {
      method: 'POST', payload: { p_batch: batchId, p_kind: form.elements.kind.value, p_status: form.elements.status.disabled ? null : form.elements.status.value },
    });
    if (request !== review.request) return;
    if (!Number.isInteger(result?.created) || !Array.isArray(result.failed)) throw new Error('Supabase no confirmó el resultado. Vuelve a abrir el lote para comprobarlo.');
    if (dialog.open && dialog.querySelector('#review-group-form') === form) dialog.close();
    const failedRows = result.failed.map(row => `${row.sheet} ${row.row}`).join(', ');
    let message = `Incorporadas ${result.created} · Vinculadas ${result.matched} · Pendientes ${result.pending} (${result.with_issues} con avisos).`;
    if (failedRows) message += ` Revisa estas filas: ${failedRows}.`;
    try {
      const latest = await loadCloudData();
      if (request === review.request) data = latest;
    } catch {
      message += ' Vuelve a iniciar sesión para actualizar la agenda.';
    }
    if (request === review.request) await loadReviewRows(batchId, page, message);
  } catch (error) {
    if (request === review.request) {
      const message = error.code === 'PGRST202' ? 'Aplica la migración 202612110004_lagos_bulk_review.sql para incorporar por grupo.' : reviewError(error);
      if (dialog.open && dialog.querySelector('#review-group-form') === form) announce(message);
      else { review.error = message; render(); }
    }
  } finally {
    if (request === review.request) { review.busy = false; render(); }
    submit.disabled = false;
  }
}

function openReviewRow(index) {
  if (cloud.mode !== 'private' || review.busy) return;
  const row = review.rows[index];
  if (!row) return;
  const values = row.resolution?.reviewed_values ?? row.normalized;
  const resolved = Boolean(row.resolution);
  const activity = ['local', 'outgoing'].includes(row.row_kind);
  const arrangement = row.row_kind === 'arrangement';
  const event = row.row_kind === 'event';
  const field = (label, name, type = 'text', attrs = '') => `<label class="field">${label}<input type="${type}" name="${name}" value="${escapeHtml(values[name] ?? '')}" ${attrs}></label>`;
  const body = `<form id="review-form" data-index="${index}"><fieldset class="form-grid review-fields"${resolved ? ' disabled' : ''}><legend>${escapeHtml(importKinds[row.row_kind])}</legend>
    ${!arrangement ? `${field('Fecha','date','date','required')}${field('Hora opcional','time','time')}${field(event ? 'Título del evento' : 'Título opcional','title','text',event ? 'required maxlength="160"' : 'maxlength="160"')}` : ''}
    ${!event ? field(row.row_kind === 'outgoing' ? 'Congregación de destino' : 'Congregación','congregation','text','required maxlength="120"') : ''}
    ${activity ? `${field('Orador','speaker','text','required maxlength="120"')}${field('Bosquejo','outline','number','min="1" max="194" step="1" required')}<label class="field">Estado<select name="status" required>${options([['', 'Elige el estado'], ...manualImportStates, ...(resolved ? [['imported', labels.imported]] : [])], values.status ?? '')}</select></label>` : ''}
    ${event ? `<label class="field">Tipo de evento<select name="event_kind" required>${options([['', 'Elige el tipo'], ...Object.entries(eventKinds)], values.event_kind ?? '')}</select></label>` : ''}
    ${arrangement ? `${field('Encargado','contact','text','required maxlength="120"')}${field('Horario original','schedule','text','maxlength="300"')}` : ''}
    ${arrangement || row.row_kind === 'local' ? field('Teléfono internacional opcional','phone','tel','maxlength="16"') : ''}</fieldset>
    ${row.issues.length ? `<div class="warning"><ul>${row.issues.map(issue => `<li>${escapeHtml(issue)}</li>`).join('')}</ul></div>` : ''}
    <details class="import-original"><summary>Valores de origen</summary><dl class="details">${Object.entries(row.original).map(([column, cell]) => `<dt>${escapeHtml(column)}${row.row_number}</dt><dd>${escapeHtml(cell.value)}</dd>`).join('')}</dl></details>
    ${resolved ? `<p class="import-success">${row.resolution.outcome === 'matched' ? 'Vinculado a un registro existente.' : 'Registro incorporado.'}</p>` : '<div class="dialog-actions"><button type="submit" class="btn primary">Incorporar fila</button></div>'}</form>`;
  openDialog(`${row.sheet} · Fila ${row.row_number}`, body);
}

async function approveReviewRow(form) {
  if (cloud.mode !== 'private' || review.busy || !review.batch) return;
  const row = review.rows[Number(form.dataset.index)];
  if (!row || row.resolution) return;
  const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, value.trim()]));
  if (values.date && values.status === 'presented' && values.date > today) {
    announce('Una fecha futura no se puede confirmar como presentada.');
    return;
  }
  const request = review.request;
  review.busy = true;
  form.querySelector('[type="submit"]').disabled = true;
  try {
    const saved = await cloudRequest('/rest/v1/rpc/lagos_approve_import_row', {
      method: 'POST', payload: { p_batch: review.batch.id, p_sheet: row.sheet, p_row: row.row_number, p_values: values },
    });
    const result = Array.isArray(saved) ? saved[0] : saved;
    if (!['created', 'matched'].includes(result?.outcome)) throw new Error('Supabase no confirmó el resultado. Vuelve a abrir el lote para verificarlo.');
    if (request !== review.request || cloud.mode !== 'private') return;
    row.resolution = result;
    if (dialog.open && dialog.querySelector('#review-form') === form) dialog.close();
    review.message = result.outcome === 'matched' ? 'Fila vinculada a un registro existente.' : 'Fila incorporada.';
    try {
      const latest = await loadCloudData();
      if (request === review.request && cloud.mode === 'private') data = latest;
    } catch {
      if (request === review.request) review.message += ' Vuelve a iniciar sesión para refrescar la agenda.';
    }
  } catch (error) {
    if (request === review.request) {
      if (dialog.open && dialog.querySelector('#review-form') === form) announce(reviewError(error));
      else review.error = reviewError(error);
    }
  } finally {
    if (request === review.request) {
      review.busy = false;
      form.querySelector('[type="submit"]').disabled = false;
      render();
    }
  }
}
