// Minimal XLSX reader for the local preview. It reads worksheet cells and never executes formulas.
const XLSX_LIMIT = 10 * 1024 * 1024;
const xlsxDecoder = new TextDecoder('utf-8', { fatal: true });

function zipEntries(buffer) {
  const view = new DataView(buffer);
  const entries = new Map();
  let end = view.byteLength - 22;
  const minimum = Math.max(0, end - 65535);
  for (; end >= minimum; end--) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === view.byteLength) break;
  }
  if (end < minimum || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) throw new Error('El archivo no es un XLSX compatible.');
  const count = view.getUint16(end + 10, true);
  let pointer = view.getUint32(end + 16, true);
  if (count > 1000 || pointer + view.getUint32(end + 12, true) !== end) throw new Error('El archivo XLSX supera los límites de lectura.');
  for (let index = 0; index < count; index++) {
    if (pointer + 46 > end || view.getUint32(pointer, true) !== 0x02014b50) throw new Error('El directorio del archivo está dañado.');
    const nameSize = view.getUint16(pointer + 28, true);
    const next = pointer + 46 + nameSize + view.getUint16(pointer + 30, true) + view.getUint16(pointer + 32, true);
    if (next > end) throw new Error('El directorio del archivo está incompleto.');
    const name = xlsxDecoder.decode(new Uint8Array(buffer, pointer + 46, nameSize));
    if (entries.has(name)) throw new Error('El archivo contiene partes duplicadas.');
    entries.set(name, { method: view.getUint16(pointer + 10, true), encrypted: view.getUint16(pointer + 8, true) & 1,
      size: view.getUint32(pointer + 24, true), compressed: view.getUint32(pointer + 20, true), offset: view.getUint32(pointer + 42, true) });
    pointer = next;
  }
  return { view, entries, directoryOffset: view.getUint32(end + 16, true), remaining: XLSX_LIMIT * 3 };
}

async function readZipXml(zip, name) {
  const entry = zip.entries.get(name);
  const { view, directoryOffset } = zip;
  if (!entry) throw new Error('Falta una parte necesaria del libro.');
  if (entry.encrypted || ![0, 8].includes(entry.method) || entry.size > XLSX_LIMIT || entry.size > zip.remaining) throw new Error('El libro tiene una parte cifrada o demasiado grande.');
  const offset = entry.offset;
  if (offset + 30 > directoryOffset || view.getUint32(offset, true) !== 0x04034b50) throw new Error('Una parte del libro está dañada.');
  const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
  if (start + entry.compressed > directoryOffset) throw new Error('Una parte del libro está incompleta.');
  const compressed = new Uint8Array(view.buffer, start, entry.compressed);
  let bytes = compressed;
  if (entry.method === 8) {
    bytes = new Uint8Array(entry.size);
    const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    let position = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (position + value.length > bytes.length) throw new Error('Una parte excede el tamaño declarado.');
        bytes.set(value, position);
        position += value.length;
      }
      if (position !== entry.size) throw new Error('Una parte del libro está incompleta.');
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  if (bytes.length !== entry.size) throw new Error('Una parte del libro tiene un tamaño inválido.');
  zip.remaining -= bytes.length;
  const xml = xlsxDecoder.decode(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('El libro contiene XML incompatible.');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new Error('El XML del libro está dañado.');
  return document;
}

function nodeList(node, name) {
  return Array.from(node.getElementsByTagNameNS('*', name));
}

function textRuns(node) {
  return nodeList(node, 't').filter(item => item.parentNode.localName !== 'rPh').map(item => item.textContent).join('');
}

function relationshipPath(target) {
  const parts = [];
  for (const part of (target.startsWith('/') ? target.slice(1) : `xl/${target}`).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function workbookRows(xml, strings) {
  const rows = [];
  for (const row of nodeList(xml, 'row')) {
    const number = Number(row.getAttribute('r'));
    if (!Number.isInteger(number) || number < 1) continue;
    const cells = {};
    for (const cell of nodeList(row, 'c')) {
      const ref = cell.getAttribute('r') ?? '';
      const column = ref.match(/^([A-Z]{1,3})\d+$/)?.[1];
      if (!column) continue;
      const type = cell.getAttribute('t') || 'n';
      let value = nodeList(cell, 'v')[0]?.textContent ?? '';
      const formula = nodeList(cell, 'f')[0];
      if (type === 's' && value !== '') {
        if (!/^\d+$/.test(value) || strings[Number(value)] === undefined) throw new Error('Una celda apunta a texto que falta en el libro.');
        value = strings[Number(value)];
      }
      if (type === 'inlineStr') value = textRuns(cell);
      if (value !== '' || formula) cells[column] = { type, value, ...(formula ? { formula: formula.textContent } : {}) };
    }
    if (Object.keys(cells).length) rows.push({ number, cells });
  }
  return rows;
}

async function readLagosWorkbook(file) {
  if (!file || !/\.xlsx$/i.test(file.name) || file.size > XLSX_LIMIT || file.size < 22) throw new Error('Selecciona un archivo .xlsx válido de hasta 10 MB.');
  const bytes = await file.arrayBuffer();
  const zip = zipEntries(bytes);
  const book = await readZipXml(zip, 'xl/workbook.xml');
  const links = await readZipXml(zip, 'xl/_rels/workbook.xml.rels');
  const relations = new Map(nodeList(links, 'Relationship').filter(item => item.getAttribute('TargetMode') !== 'External').map(item => [item.getAttribute('Id'), item]));
  const shared = [...relations.values()].find(item => item.getAttribute('Type')?.endsWith('/sharedStrings'));
  const strings = shared ? nodeList(await readZipXml(zip, relationshipPath(shared.getAttribute('Target'))), 'si').map(textRuns) : [];
  const sheets = {};
  for (const sheet of nodeList(book, 'sheet')) {
    const name = sheet.getAttribute('name').trim().toUpperCase();
    if (!['LAGOS', 'OTRAS', 'ARREGLOS'].includes(name)) continue;
    if (sheets[name]) throw new Error(`Hay más de una hoja que coincide con ${name}.`);
    const relationship = Array.from(sheet.attributes).find(attr => attr.localName === 'id');
    const target = relations.get(relationship?.value);
    if (!target?.getAttribute('Type')?.endsWith('/worksheet')) throw new Error(`No se pudo identificar la hoja ${name}.`);
    sheets[name] = workbookRows(await readZipXml(zip, relationshipPath(target.getAttribute('Target'))), strings);
  }
  const missing = ['LAGOS', 'OTRAS', 'ARREGLOS'].filter(name => !sheets[name]);
  if (missing.length) throw new Error(`Faltan hojas requeridas: ${missing.join(', ')}.`);
  const epoch = nodeList(book, 'workbookPr')[0]?.getAttribute('date1904');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
  return { sheets, date1904: epoch === '1' || epoch === 'true', digest };
}
