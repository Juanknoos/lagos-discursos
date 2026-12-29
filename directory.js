const directoryKinds = {
  congregations: { title: 'Congregaciones', newLabel: 'Nueva congregación', icon: 'MapPin' },
  speakers: { title: 'Oradores', newLabel: 'Nuevo orador', icon: 'Mic2' },
  arrangements: { title: 'Arreglos', newLabel: 'Nuevo contacto', icon: 'Clock' },
};
const directoryCols = {
  congregations: ['id,name,location,notes,updated_at', 'name.asc,id.asc'],
  speakers: ['id,name,congregation_id,phone,active,notes,updated_at,repertoire:speaker_outlines(outline_number)', 'name.asc,id.asc'],
  arrangements: ['id,contact_name,congregation_id,phone,raw_meeting_schedule,notes,updated_at,schedule:arrangement_meeting_times(weekday,time)', 'contact_name.asc,id.asc'],
  settings: ['local_congregation_id', 'id.asc'],
};
const weekdays = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const directory = { kind: 'congregations', query: '', records: null, busy: false, error: '', pending: null };

function clearDirectory() {
  Object.assign(directory, { kind: 'congregations', query: '', records: null, busy: false, error: '', pending: null });
}

function directoryError(error) {
  if (error.code === 'PGRST202') return 'Aplica la migración 202612110006_lagos_directory.sql para guardar cambios en el directorio.';
  if (error.code === '40001') return 'El registro cambió. Cierra la ficha y actualiza el directorio.';
  if (error.code === '23503') return 'La congregación o un bosquejo seleccionado ya no está disponible.';
  if (error.code === '22023') return error.details || 'Revisa los campos de la ficha.';
  return error instanceof SupabaseRequestError ? 'Supabase no pudo guardar o consultar el directorio.' : error.message;
}

function refreshDirectory() {
  if (cloud.mode !== 'private') return Promise.resolve();
  if (directory.pending) return directory.pending;
  const generation = cloud.generation;
  directory.error = '';
  directory.busy = true;
  const archive = readCloudRows('directory_archive','kind,item_id','kind.asc,item_id.asc').catch(error => {
    if (['PGRST205','42P01'].includes(error.code)) return [];
    throw error;
  });
  const request = Promise.all([...Object.entries(directoryCols).map(async ([kind, args]) => [kind, await readCloudRows(kind, ...args)]), archive.then(rows => ['archive', rows])])
    .then(records => {
      if (generation === cloud.generation) directory.records = Object.fromEntries(records);
    }).catch(error => {
      if (generation === cloud.generation) directory.error = directoryError(error);
    }).finally(() => {
      if (generation === cloud.generation) {
        directory.busy = false;
        directory.pending = null;
      }
    });
  directory.pending = request;
  return request;
}

async function showDirectory() {
  if (cloud.mode !== 'private') return;
  const generation = cloud.generation;
  const pending = refreshDirectory();
  render();
  await pending;
  if (generation === cloud.generation && state.view === 'directory') render();
}

function directoryName(record) {
  return record.name ?? record.contact_name;
}

function isDirectoryArchived(kind,id) {
  return directory.records?.archive.some(row => row.kind === kind && row.item_id === id) ?? false;
}

function congregationName(id) {
  const row = directory.records?.congregations.find(item => item.id === id);
  return row ? congregationDisplayName(row.name) : 'Sin congregación';
}

function congregationDisplayName(name) {
  return name.replace(/\s+(?:[-–—]\s*)?(?:\((?:oradores|arreglos)\)|oradores|arreglos)\s*$/i, '').trim() || name;
}

function congregationChoices() {
  const choices = new Map();
  for (const row of directory.records?.congregations ?? []) {
    if (isDirectoryArchived('congregations', row.id)) continue;
    const label = congregationDisplayName(row.name);
    const key = keyText(label);
    const previous = choices.get(key);
    if (!previous || (label === row.name && previous.label !== previous.name)) choices.set(key, { ...row, label });
  }
  return [...choices.values()].sort((a,b) => a.label.localeCompare(b.label,'es'));
}

function contactLinks(phone) {
  if (!phone || !/^\+[1-9]\d{7,14}$/.test(phone)) return '';
  return `<div class="toolbar contact-links"><a class="btn" href="tel:${phone}">Llamar</a><a class="btn" href="https://wa.me/${phone.slice(1)}" target="_blank" rel="noopener noreferrer">WhatsApp</a></div>`;
}

function directoryRows() {
  const rows = directory.kind === 'congregations' ? congregationChoices() : directory.records?.[directory.kind] ?? [];
  const query = keyText(directory.query);
  const matching = rows.filter(row => {
    if (isDirectoryArchived(directory.kind,row.id)) return false;
    const details = [row.label || directoryName(row), row.phone, row.location, row.raw_meeting_schedule, row.congregation_id ? congregationName(row.congregation_id) : ''];
    return keyText(details.filter(Boolean).join(' ')).includes(query);
  });
  if (!matching.length) return empty(query ? 'No encontramos coincidencias.' : 'Todavía no hay registros en este directorio.');
  return `<div class="directory-rows">${matching.map(row => {
    const description = directory.kind === 'congregations' ? row.location : congregationName(row.congregation_id);
    return `<button type="button" class="entry directory-entry" data-action="directory-detail" data-value="${escapeHtml(row.id)}"><span class="glyph tone-blue">${icon(directoryKinds[directory.kind].icon)}</span><span><strong>${escapeHtml(row.label || directoryName(row))}</strong>${description ? `<span class="meta">${escapeHtml(description)}</span>` : ''}</span>${row.active === false ? badge('Inactivo','slate') : ''}</button>`;
  }).join('')}</div>`;
}

function directoryView() {
  return `${heading('Directorios', 'Congregaciones, oradores y contactos de arreglos', directory.kind === 'arrangements' && directory.records ? button('Programar conferencia', {action:'directory-conference',symbol:'CalendarDays',variant:'primary'}) : '')}
    <div class="directory-tabs toolbar" aria-label="Secciones del directorio">${Object.entries(directoryKinds).map(([key, item]) => button(item.title, { action: 'directory-tab', value: key, symbol: item.icon, variant: directory.kind === key ? 'primary' : '' })).join('')}</div>
    <section class="panel padded"><div class="section-title"><h2>${directoryKinds[directory.kind].title}</h2><div class="toolbar">${button('Actualizar', { action: 'directory-refresh' })}${directory.records && !directory.busy ? button(directoryKinds[directory.kind].newLabel, { action: 'directory-new', symbol: 'Plus', variant: 'primary' }) : ''}</div></div>
    ${directory.error ? `<p class="warning" role="alert">${escapeHtml(directory.error)}</p>` : ''}${directory.busy ? '<p role="status" class="meta">Consultando directorios…</p>' : ''}
    ${directory.records ? `<label class="search-wrap">${icon('Search')}<input data-control="directory-search" aria-label="Buscar en el directorio" placeholder="Buscar por nombre, congregación o teléfono" value="${escapeHtml(directory.query)}"></label><div id="directory-rows">${directoryRows()}</div>` : ''}</section>`;
}

function directoryDetail(id, kind = directory.kind) {
  const row = directory.records?.[kind].find(item => item.id === id);
  if (!row) return;
  const sameCongregation = itemId => itemId != null && keyText(congregationName(itemId)) === keyText(congregationName(id));
  const details = [];
  const chips = row.repertoire?.map(item => item.outline_number).sort((a,b) => a-b).map(item => badge(outlineNumber(item), 'blue')).join('') ?? '';
  if (kind === 'congregations') {
    const speakers = directory.records.speakers.filter(item => sameCongregation(item.congregation_id) && !isDirectoryArchived('speakers',item.id));
    const contacts = directory.records.arrangements.filter(item => sameCongregation(item.congregation_id) && !isDirectoryArchived('arrangements',item.id));
    details.push(['Ubicación', row.location], ['Oradores', speakers.map(item => item.name).join(', ')], ['Arreglos', contacts.map(item => item.contact_name).join(', ')]);
  } else {
    details.push(['Congregación',congregationName(row.congregation_id)], ['Teléfono',row.phone]);
    if (kind === 'arrangements') {
      const times = [...(row.schedule ?? [])].sort((a,b) => a.weekday - b.weekday || a.time.localeCompare(b.time));
      details.push(['Horario original',row.raw_meeting_schedule], ['Horarios registrados',times.map(item => `${weekdays[item.weekday - 1]} ${item.time.slice(0,5)}`).join('\n')]);
    } else details.push(['Estado',row.active ? 'Activo' : 'Inactivo']);
  }
  details.push(['Notas',row.notes]);
  const history = kind === 'speakers' || kind === 'congregations' ? data.records.filter(item => kind === 'speakers' ? item.speakerId === id : sameCongregation(item.congregationId)).sort((a,b) => compareRecord(b,a)) : [];
  if (kind === 'speakers') {
    const last = history.find(item => item.status === 'presented');
    const next = history.filter(item => item.status === 'scheduled' && item.date >= today).sort(compareRecord)[0];
    if (last) details.push(['Última presentación', formatDate(last.date,longDate)]);
    if (next) details.push(['Próxima actividad', formatDate(next.date,longDate)]);
  }
  openDialog(kind === 'congregations' ? congregationName(id) : directoryName(row), `<dl class="details">${details.filter(([, value]) => value).map(([label,value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>${contactLinks(row.phone)}
    ${kind === 'speakers' ? `<h3>Repertorio</h3><div class="legend">${chips || '<span class="meta">Sin bosquejos en el repertorio.</span>'}</div>` : ''}
    ${kind !== 'arrangements' ? `<h3>Actividad en la agenda</h3>${history.length ? history.map(item => entry(item,'status')).join('') : empty('Sin actividades registradas.')}` : ''}
    <div class="dialog-actions">${kind === 'congregations' && directory.records.settings[0]?.local_congregation_id === id ? '' : button('Eliminar ficha', { action: 'directory-delete', value: id, symbol: 'Trash2', variant: 'danger' })}${button('Editar ficha', { action: 'directory-edit', value: id, symbol: 'Pencil', variant: 'primary' })}</div>`);
}

function scheduleRow(row = {}) {
  return `<div class="directory-time"><label class="field">Día<select name="weekday" required>${options(weekdays.map((day,index) => [String(index+1),day]),String(row.weekday ?? 1))}</select></label><label class="field">Hora<input type="time" name="meeting_time" value="${escapeHtml(row.time?.slice(0,5) ?? '')}" required></label>${button('Quitar horario', { action: 'directory-remove-time', symbol: 'X', iconOnly: true })}</div>`;
}

function directoryEditor(id = '') {
  const kind = directory.kind;
  const row = directory.records?.[kind].find(item => item.id === id);
  if (!directory.records || (id && !row)) return;
  const field = (label, name, value = '', attrs = '') => `<label class="field">${label}<input name="${name}" value="${escapeHtml(value)}" ${attrs}></label>`;
  const existingId = row?.congregation_id;
  const congregations = congregationChoices().map(item => [existingId && keyText(congregationName(existingId)) === keyText(item.label) ? existingId : item.id,item.label]);
  const localId = directory.records.settings[0]?.local_congregation_id;
  if (kind === 'speakers' && localId && !congregations.some(([id]) => id === localId)) congregations.push([localId,'Lagos (oradores locales)']);
  if (existingId && !congregations.some(([id]) => id === existingId)) congregations.push([existingId,congregationName(existingId)]);
  const groups = kind === 'congregations' ? '' : `<label class="field">Congregación<select name="congregation_id"${kind === 'speakers' ? ' required' : ''}>${options([['', kind === 'speakers' ? 'Elige una congregación' : 'Sin congregación'], ...congregations], row?.congregation_id ?? '')}</select></label>`;
  openDialog(id ? 'Editar ficha' : directoryKinds[kind].newLabel, `<form id="directory-form" data-id="${escapeHtml(id)}" data-kind="${kind}"><div class="form-grid">
    ${field(kind === 'arrangements' ? 'Encargado' : 'Nombre','name',row ? directoryName(row) : '', 'required maxlength="120"')}${groups}
    ${kind === 'congregations' ? field('Ubicación','location',row?.location,'maxlength="160"') : field('Teléfono','phone',row?.phone,'type="tel" placeholder="+573001234567" maxlength="26"')}
    ${kind === 'speakers' ? `<label class="field">Estado<select name="active">${options([['true','Activo'],['false','Inactivo']],String(row?.active ?? true))}</select></label><label class="field full">Bosquejos del repertorio<input name="outlines" placeholder="001, 025, 103" value="${escapeHtml((row?.repertoire ?? []).map(item => outlineNumber(item.outline_number)).join(', '))}"></label>` : ''}
    ${kind === 'arrangements' ? `<label class="field full">Horario original<textarea name="raw_meeting_schedule" maxlength="500" rows="2">${escapeHtml(row?.raw_meeting_schedule)}</textarea></label><div class="full"><div id="directory-times">${(row?.schedule ?? []).map(scheduleRow).join('')}</div>${button('Añadir horario', { action: 'directory-add-time', symbol: 'Plus' })}</div>` : ''}
    <label class="field full">Notas<textarea name="notes" maxlength="1000" rows="3">${escapeHtml(row?.notes)}</textarea></label></div>
    <div class="dialog-actions">${button('Cancelar', { action: 'close' })}<button class="btn primary" type="submit">Guardar ficha</button></div></form>`);
}

async function saveDirectory(form) {
  if (cloud.mode !== 'private' || directory.busy) return;
  const kind = form.dataset.kind;
  const original = directory.records[kind].find(item => item.id === form.dataset.id);
  const values = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key,value.trim()]));
  if (values.phone) {
    const phone = parsePhone(values.phone);
    if (!phone) { announce('Escribe un teléfono con indicativo, por ejemplo +573001234567.'); return; }
    values.phone = phone;
  }
  if (kind === 'speakers') {
    const parts = values.outlines.split(/[\s,]+/).filter(Boolean);
    if (parts.some(value => !/^\d{1,3}$/.test(value) || Number(value) < 1 || Number(value) > CATALOG_SIZE)) {
      announce('Escribe números de bosquejo entre 001 y 194, separados por comas.');
      return;
    }
    values.outlines = [...new Set(parts.map(Number))];
  }
  if (kind === 'arrangements') {
    values.meeting_times = [...form.querySelectorAll('.directory-time')].map(line => ({ weekday: Number(line.querySelector('select').value), time: line.querySelector('input').value }));
    delete values.weekday;
    delete values.meeting_time;
  }
  const signature = JSON.stringify(values);
  if (form.dataset.signature !== signature) {
    form.dataset.signature = signature;
    form.dataset.request = crypto.randomUUID();
  }
  const generation = cloud.generation;
  const submit = form.querySelector('button[type="submit"]');
  directory.busy = true;
  submit.disabled = true;
  try {
    const id = await cloudRequest('/rest/v1/rpc/lagos_save_directory', { method: 'POST', payload: {
      p_request: form.dataset.request, p_kind: kind, p_id: original?.id ?? null, p_expected: original?.updated_at ?? null, p_values: values,
    } });
    if (!id || typeof id !== 'string') throw new Error('Supabase no confirmó el guardado. Puedes reintentar el mismo envío.');
    if (generation !== cloud.generation) return;
    if (dialog.open && dialog.querySelector('#directory-form') === form) dialog.close();
    await showDirectory();
    if (generation === cloud.generation) {
      announce('Ficha guardada.');
      try {
        const updated = await loadCloudData();
        if (generation === cloud.generation) data = updated;
      } catch { /* The directory was saved independently of the agenda refresh. */ }
    }
  } catch (error) {
    if (generation === cloud.generation) announce(directoryError(error));
  } finally {
    if (generation === cloud.generation) directory.busy = false;
    submit.disabled = false;
  }
}

async function fillAgendaSuggestions(form) {
  if (cloud.mode !== 'private') return;
  if (!directory.records) await refreshDirectory();
  if (!directory.records || dialog.querySelector('#record-form') !== form) return;
  const kind = form.elements.kind.value;
  const congregation = keyText(form.elements.congregation.value);
  const localId = directory.records.settings[0]?.local_congregation_id;
  const speakerRoster = directory.records.speakers.filter(speaker => {
    if (!speaker.active || isDirectoryArchived('speakers',speaker.id)) return false;
    if (speaker.congregation_id !== localId && isDirectoryArchived('congregations',speaker.congregation_id)) return false;
    if (kind === 'outgoing' && localId) return speaker.congregation_id === localId;
    return kind !== 'local' || !congregation || keyText(congregationName(speaker.congregation_id)) === congregation;
  });
  form.querySelector('#agenda-congregations').innerHTML = directory.records.congregations.filter(row => !isDirectoryArchived('congregations',row.id)).map(row => `<option value="${escapeHtml(row.name)}"></option>`).join('');
  form.querySelector('#agenda-speakers').innerHTML = [...new Set(speakerRoster.map(row => row.name))].map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
}

document.addEventListener('click', async event => {
  const control = event.target.closest('[data-action="directory-delete"], [data-action="directory-confirm-delete"]');
  if (!control || cloud.mode !== 'private' || directory.busy) return;
  const id = control.dataset.value;
  if (control.dataset.action === 'directory-delete') {
    openDialog('Eliminar ficha', `<p>La ficha saldrá del directorio. Las actividades asociadas se conservarán en la agenda y el historial.</p><div class="dialog-actions">${button('Volver', {action:'directory-detail',value:id})}${button('Sí, eliminar', {action:'directory-confirm-delete',value:id,variant:'danger'})}</div>`);
    return;
  }
  const generation = cloud.generation;
  directory.busy = true;
  control.disabled = true;
  try {
    const saved = await cloudRequest('/rest/v1/rpc/lagos_archive_directory', {method:'POST',payload:{p_kind:directory.kind,p_id:id}});
    if (saved !== id) throw new Error('Supabase no confirmó la eliminación.');
    if (generation !== cloud.generation) return;
    dialog.close();
    await showDirectory();
    if (generation === cloud.generation) announce('Ficha eliminada del directorio.');
  } catch (error) {
    if (generation === cloud.generation) announce(error.code === 'PGRST202' ? 'Aplica el SQL de eliminación de fichas en Supabase.' : directoryError(error));
  } finally {
    if (generation === cloud.generation) directory.busy = false;
    control.disabled = false;
  }
});
