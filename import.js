const expectedHeaders = {
  LAGOS: { A: 'fecha', B: 'orador', C: 'telefono', D: 'congregacion', E: 'bosquejo' },
  OTRAS: { A: 'fecha', B: 'orador', C: 'congregacion', D: 'bosquejo' },
};
const importKinds = { local: 'Discursos en Lagos', outgoing: 'Salidas', event: 'Eventos', arrangement: 'Arreglos' };
let preview = null;
let importRun = 0;
let importError = '';
let importBusy = false;
let importSheet = '';
let importIssuesOnly = false;
const importPageSize = 20;
let importPage = 0;

function keyText(text) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function excelDay(cell, date1904) {
  if (!cell) return null;
  if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(cell.value)) {
    const day = cell.value.slice(0, 10);
    const parsed = new Date(`${day}T00:00:00Z`);
    return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === day ? day : null;
  }
  if (cell.type !== 'n' || !/^\d+(?:\.\d+)?$/.test(cell.value)) return null;
  const serial = Math.floor(Number(cell.value));
  if (serial > 2958465 || (!date1904 && (serial < 1 || serial === 60))) return null;
  const initial = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30);
  const result = new Date(initial + serial * 86400000).toISOString().split('T')[0];
  return result.length === 10 ? result : null;
}

function parsePhone(raw) {
  if (!raw || !/^[+\d\s().-]+$/.test(raw)) return null;
  const compact = raw.replace(/[\s().-]/g, '');
  if (/^\+?[1-9]\d{7,14}$/.test(compact)) {
    if (compact.startsWith('+')) return compact;
    if (/^[36]\d{9}$/.test(compact)) return `+57${compact}`;
    if (/^57[36]\d{9}$/.test(compact)) return `+${compact}`;
  }
  return null;
}

function parseImport(workbook, filename) {
  const rows = [];
  const titleGroups = new Map();
  const dateGroups = new Map();
  const addToGroup = (groups, key, row) => {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  };
  for (const [sheet, source] of Object.entries(workbook.sheets)) {
    const start = sheet === 'ARREGLOS' ? 2 : 5;
    const header = source.find(row => row.number === start - 1)?.cells ?? {};
    if (sheet === 'ARREGLOS' ? !keyText(header.A?.value ?? '').includes('arreglo') :
      !Object.entries(expectedHeaders[sheet]).every(([column, name]) => keyText(header[column]?.value ?? '') === name)) {
      throw new Error(`No reconocimos los encabezados de ${sheet}. Usa el formato del libro revisado.`);
    }
    const identities = new Map();
    for (const { number, cells } of source.filter(row => row.number >= start)) {
      const row = { sheet, row_number: number, row_kind: '', original: cells, normalized: {}, issues: [] };
      const { normalized, issues } = row;
      const value = column => cells[column]?.value.trim() || '';
      const assignPhone = column => {
        normalized.phone = parsePhone(value(column));
        if (value(column) && !normalized.phone) issues.push('Teléfono por verificar');
      };
      if (Object.values(cells).some(cell => Object.hasOwn(cell, 'formula'))) issues.push('Contiene una fórmula. Revisar el valor de origen');
      if (sheet === 'ARREGLOS') {
        row.row_kind = 'arrangement';
        normalized.congregation = value('A');
        normalized.contact = value('B');
        normalized.schedule = value('D');
        assignPhone('C');
        if (!normalized.congregation || !normalized.contact) issues.push('Falta congregación o encargado');
      } else {
        const local = sheet === 'LAGOS';
        normalized.date = excelDay(cells.A, workbook.date1904);
        if (!normalized.date) issues.push('Fecha no reconocida');
        const eventLabel = keyText(value('B'));
        if (local && !['C', 'D', 'E', 'F'].some(value) && /^(visita|asamblea)\b/.test(eventLabel)) {
          row.row_kind = 'event';
          normalized.event_kind = eventLabel.startsWith('asamblea') ? 'assembly' : 'visit';
          normalized.title = value('B');
        } else {
          row.row_kind = local ? 'local' : 'outgoing';
          normalized.speaker = value('B');
          normalized.congregation = value(local ? 'D' : 'C');
          normalized.title = value(local ? 'F' : 'E');
          normalized.status = null;
          const rawNumber = value(local ? 'E' : 'D');
          normalized.outline = /^\d+$/.test(rawNumber) && Number(rawNumber) >= 1 && Number(rawNumber) <= 194 ? Number(rawNumber) : null;
          if (!normalized.outline) issues.push('Falta un número de bosquejo válido');
          if (!normalized.speaker || !normalized.congregation) issues.push('Falta orador o congregación');
          if (local) assignPhone('C');
          if (normalized.outline && normalized.title) addToGroup(titleGroups, normalized.outline, row);
          if (normalized.date && normalized.speaker) addToGroup(dateGroups, `${normalized.date}:${keyText(normalized.speaker)}`, row);
        }
      }
      const identity = JSON.stringify(Object.keys(cells).sort().map(column => [column, keyText(value(column))]));
      if (identities.has(identity)) {
        issues.push('Posible duplicado en la misma hoja');
        const first = identities.get(identity);
        if (!first.issues.includes('Posible duplicado en la misma hoja')) first.issues.push('Posible duplicado en la misma hoja');
      } else identities.set(identity, row);
      rows.push(row);
    }
  }
  for (const group of titleGroups.values()) {
    if (new Set(group.map(row => keyText(row.normalized.title))).size > 1) {
      group.forEach(row => row.issues.push('El bosquejo aparece con más de un título'));
    }
  }
  let crosses = 0;
  for (const group of dateGroups.values()) {
    if (new Set(group.map(row => row.row_kind)).size < 2) continue;
    crosses++;
    group.forEach(row => row.issues.push('Coinciden fecha y orador entre Lagos y una salida. Falta verificar la hora'));
  }
  if (!rows.length || rows.length > 10000) throw new Error('El libro debe contener entre 1 y 10.000 filas de trabajo.');
  return { rows, filename, digest: workbook.digest, crosses };
}

function renderImportRows() {
  const rows = preview.rows.filter(row => (!importSheet || row.sheet === importSheet) && (!importIssuesOnly || row.issues.length));
  const start = importPage * importPageSize;
  const visible = rows.slice(start, start + importPageSize);
  if (!visible.length) return empty('No hay filas con estos filtros.');
  const dateLabel = date => date ? formatDate(date, longDate) : '—';
  const displayName = row => row.normalized.title || row.normalized.speaker || row.normalized.contact || 'Sin título';
  return `<div class="import-table-wrap"><table class="import-table"><thead><tr><th scope="col">Origen</th><th scope="col">Tipo</th><th scope="col">Fecha</th><th scope="col">Bosquejo</th><th scope="col">Registro</th><th scope="col">Revisión</th></tr></thead><tbody>${visible.map(row => `<tr>
    <td>${row.sheet} · ${row.row_number}</td><td>${escapeHtml(importKinds[row.row_kind])}</td><td>${dateLabel(row.normalized.date)}</td><td>${row.normalized.outline ? outlineNumber(row.normalized.outline) : '—'}</td>
    <td>${button(displayName(row), { action: 'import-detail', value: preview.rows.indexOf(row), variant: 'flat' })}</td><td>${row.issues.length ? badge(`${row.issues.length} ${row.issues.length === 1 ? 'aviso' : 'avisos'}`, 'amber') : row.normalized.status === null ? badge('Estado por confirmar', 'slate') : '—'}</td></tr>`).join('')}</tbody></table></div>
    <div class="section-title import-pagination"><p class="meta">Filas ${start + 1}–${start + visible.length} de ${rows.length}</p><div class="toolbar">${start ? button('Anterior', { action: 'import-page', value: '-1' }) : ''}${start + visible.length < rows.length ? button('Siguiente', { action: 'import-page', value: '1' }) : ''}</div></div>`;
}

function importScreen() {
  const statData = preview ? Object.entries(importKinds).map(([key, label]) => [preview.rows.filter(row => row.row_kind === key).length, label]) : [];
  const canSend = cloud.mode === 'private' && preview;
  const outcome = cloud.staged;
  const resultMessage = outcome?.error ? `<p class="warning" role="alert">${escapeHtml(outcome.error)}</p>` : outcome ? `<p class="import-success" role="status">Agregadas ${escapeHtml(outcome.created)} · Ya registradas ${escapeHtml(outcome.already + outcome.matched)} · Pendientes ${outcome.failed.length}</p>
    ${outcome.failed.length ? `<p class="warning">Filas conservadas en el lote: ${escapeHtml(outcome.failed.map(row => `${row.sheet} ${row.row}`).join(', '))}.</p>` : ''}
    ${outcome.reload ? '<p class="meta">Vuelve a iniciar sesión para actualizar la agenda.</p>' : ''}${button('Ver filas de origen', { action: 'review-open', value: outcome.batch_id })}` : '';
  return `${heading('Importación de Excel', 'Carga las tres hojas del archivo en una sola operación', cloud.mode === 'private' ? button('Lotes guardados', { action: 'review-open', symbol: 'List' }) : '')}
    ${renderReview()}
    <section class="panel padded import-picker"><div><h2>Archivo de origen</h2><p class="meta">Los discursos y las salidas sin estado en el Excel quedan como Sin estado.</p></div>
    <label class="field">Selecciona el archivo .xlsx<input type="file" data-control="import-file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
    ${preview || importBusy || importError ? button('Limpiar vista previa', { action: 'import-clear', symbol: 'X' }) : ''}
    ${importBusy ? '<p role="status">Leyendo el archivo…</p>' : importError ? `<p class="warning" role="alert">${escapeHtml(importError)}</p>` : ''}
    ${canSend ? (cloud.busy ? '<p role="status">Importando el Excel…</p>' : button('Importar Excel completo', { action: 'direct-import', symbol: 'Check', variant: 'primary' })) + resultMessage : ''}</section>
    ${preview ? `<section class="stats import-stats" aria-label="Resumen de importación">${statData.map(([count, label]) => `<div class="panel stat"><span class="glyph tone-blue">${icon('FileText')}</span><div><b class="count">${count}</b><span class="meta">${escapeHtml(label)}</span></div></div>`).join('')}</section>
    <section class="panel padded"><div class="section-title"><div><h2>${escapeHtml(preview.filename)}</h2><p class="meta">${preview.rows.length} filas · ${preview.crosses} cruces de fecha y orador · ${preview.rows.filter(row => row.normalized.status === null).length} sin estado en el Excel</p></div></div>
    <div class="catalog-toolbar import-filters"><select data-control="import-sheet" aria-label="Hoja de origen">${options([['', 'Todas las hojas'], ...['LAGOS', 'OTRAS', 'ARREGLOS'].map(sheet => [sheet, sheet])], importSheet)}</select><label class="import-check"><input type="checkbox" data-control="import-issues"${importIssuesOnly ? ' checked' : ''}> Solo filas con avisos</label></div>
    <div id="import-rows">${renderImportRows()}</div></section>` : ''}`;
}

function showImportDetail(index) {
  const row = preview?.rows[index];
  if (!row) return;
  const normalized = Object.entries(row.normalized).filter(([key, value]) => key !== 'status' && value !== null && value !== '');
  const normalizedLabels = { date: 'Fecha', speaker: 'Orador', congregation: 'Congregación', outline: 'Bosquejo', title: 'Título', phone: 'Teléfono', contact: 'Encargado', schedule: 'Horario', event_kind: 'Clase de evento' };
  const eventLabels = { assembly: 'Asamblea', visit: 'Visita' };
  const displayValue = (key, value) => key === 'date' ? formatDate(value, longDate) : key === 'event_kind' ? eventLabels[value] : value;
  openDialog(`${row.sheet} · Fila ${row.row_number}`, `${row.normalized.status === null ? '<p class="meta">Estado por confirmar</p>' : ''}
    <dl class="details">${normalized.map(([key, value]) => `<dt>${escapeHtml(normalizedLabels[key])}</dt><dd>${escapeHtml(displayValue(key, value))}</dd>`).join('')}</dl>
    ${row.issues.length ? `<div class="warning"><ul>${row.issues.map(issue => `<li>${escapeHtml(issue)}</li>`).join('')}</ul></div>` : ''}
    <details class="import-original"><summary>Valores de origen</summary><dl class="details">${Object.entries(row.original).map(([column, cell]) => `<dt>${column}${row.row_number}</dt><dd>${escapeHtml(cell.value)}${Object.hasOwn(cell, 'formula') ? ` (${escapeHtml(cell.formula)})` : ''}</dd>`).join('')}</dl></details>`);
}

function clearImport() {
  importRun++;
  cloud.staged = null;
  preview = null;
  importError = '';
  importBusy = false;
  importSheet = '';
  importIssuesOnly = false;
  importPage = 0;
}

async function previewImportFile(file) {
  if (!file) return;
  clearImport();
  const run = importRun;
  importBusy = true;
  render();
  try {
    const result = parseImport(await readLagosWorkbook(file), file.name);
    if (run === importRun) preview = result;
  } catch (error) {
    if (run === importRun) importError = error instanceof Error ? error.message : 'No se pudo leer el libro.';
  } finally {
    if (run === importRun) {
      importBusy = false;
      render();
    }
  }
}
