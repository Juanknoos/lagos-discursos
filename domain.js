const CATALOG_SIZE = 194;

function recommendOutlines(catalog) {
  const unused = catalog.filter(item => item.state === 'unused');
  if (unused.length) return { items: unused.slice(0,8), repeat: false };
  const oldest = catalog.filter(item => item.state === 'used').sort((a,b) => compareRecord(a.past[0],b.past[0]) || a.number-b.number);
  return { items: oldest.slice(0,8), repeat: oldest.length > 0 };
}
const STORAGE_KEY = 'lagos.demo.programacion.v1';
const labels = {
  scheduled: 'Programado', presented: 'Presentado', cancelled: 'Cancelado', rescheduled: 'Reprogramado', imported: 'Sin estado',
  local: 'En Lagos', outgoing: 'Salida', event: 'Evento',
  unused: 'Sin registros', used: 'Presentado', reserved: 'Programado', excluded: 'Excluido',
};
const shortDate = new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'short' });
const longDate = new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' });

function todayInBogota() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function shiftDate(date, days) {
  const utc = new Date(`${date}T00:00:00Z`);
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

function formatDate(date, formatter = shortDate) {
  const [year, month, day] = date.split('-').map(Number);
  return formatter.format(new Date(year, month - 1, day, 12));
}

function outlineNumber(value) {
  return String(value).padStart(3, '0');
}

function sampleData(today) {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  const sunday = shiftDate(today, (7 - weekday) % 7 || 7);
  const history = [4, 9, 11, 19, 23, 28, 35, 38, 46, 52, 61, 74, 82, 93, 101, 117, 134, 158];
  const records = history.map((outline, index) => ({
    id: `demo-h-${outline}`, kind: 'local', date: shiftDate(sunday, -(index + 1) * 7), time: '10:00',
    title: '', outline, speaker: 'Orador de ejemplo', congregation: 'Congregación invitada', status: 'presented', notes: '',
  }));
  records.push(
    { id: 'demo-next', kind: 'local', date: sunday, time: '10:00', title: '', outline: 27, speaker: 'Orador invitado', congregation: 'Congregación de ejemplo', status: 'scheduled', notes: '' },
    { id: 'demo-out', kind: 'outgoing', date: shiftDate(sunday, 7), time: '09:30', title: '', outline: 64, speaker: 'Orador local', congregation: 'Congregación de ejemplo', status: 'scheduled', notes: '' },
    { id: 'demo-event', kind: 'event', date: shiftDate(sunday, 14), time: '', title: 'Asamblea de circuito', outline: null, speaker: '', congregation: '', status: 'scheduled', notes: '' },
    { id: 'demo-later', kind: 'local', date: shiftDate(sunday, 21), time: '10:00', title: '', outline: 71, speaker: 'Orador invitado', congregation: 'Congregación de ejemplo', status: 'scheduled', notes: '' },
  );
  return { records, excluded: [15, 54], titles: {} };
}

function compareRecord(a, b) {
  return a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.id.localeCompare(b.id);
}

function summarize(data) {
  const history = new Map();
  const scheduled = new Map();
  for (const record of data.records) {
    if (record.kind !== 'local' || !record.outline) continue;
    const target = record.status === 'presented' ? history : record.status === 'scheduled' ? scheduled : null;
    if (!target) continue;
    const records = target.get(record.outline) ?? [];
    records.push(record);
    target.set(record.outline, records);
  }
  const catalog = Array.from({ length: CATALOG_SIZE }, (_, index) => {
    const number = index + 1;
    const past = (history.get(number) ?? []).sort((a, b) => compareRecord(b, a));
    const planned = (scheduled.get(number) ?? []).sort(compareRecord);
    const state = data.excluded.includes(number) ? 'excluded' : planned.length ? 'reserved' : past.length ? 'used' : 'unused';
    return { number, state, past, planned, title: data.titles[number] ?? '' };
  });
  return {
    catalog,
    used: history.size,
    unused: CATALOG_SIZE - history.size,
    scheduled: scheduled.size,
    repeated: [...history.values()].filter(records => records.length > 1).length,
  };
}

function warningsFor(data, record) {
  if (record.status !== 'scheduled' || record.kind === 'event') return [];
  const others = data.records.filter(item => item.id !== record.id);
  const result = [];
  if (record.kind === 'local') {
    const same = others.filter(item => item.kind === 'local' && item.outline === record.outline);
    const previous = same.filter(item => item.status === 'presented').sort((a, b) => compareRecord(b, a));
    const planned = same.filter(item => item.status === 'scheduled').sort(compareRecord);
    if (previous.length) result.push(`El bosquejo ${outlineNumber(record.outline)} ya se presentó ${previous.length} ${previous.length === 1 ? 'vez' : 'veces'}. Última presentación: ${formatDate(previous[0].date, longDate)}.`);
    if (planned.length) result.push(`Este bosquejo ya está programado para el ${formatDate(planned[0].date, longDate)}.`);
    if (data.excluded.includes(record.outline)) result.push('Este bosquejo está excluido temporalmente.');
  }
  const conflicts = others.filter(item => item.status === 'scheduled' && item.kind !== 'event' && item.date === record.date &&
    item.speaker.trim().toLocaleLowerCase('es') === record.speaker.trim().toLocaleLowerCase('es') &&
    (!item.time || !record.time || item.time === record.time));
  if (conflicts.length) result.push('El orador tiene otro compromiso ese día a la misma hora o con hora pendiente.');
  return result;
}
