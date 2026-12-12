const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const domain = readFileSync(join(__dirname, 'domain.js'), 'utf8');
const { summarize, warningsFor, sampleData, shiftDate } = runInNewContext(`${domain}\n({ summarize, warningsFor, sampleData, shiftDate });`);
const blank = () => ({ records: [], titles: {}, excluded: [] });
const record = overrides => ({ id: 'a', kind: 'local', date: '2026-12-03', time: '10:00', outline: 1, speaker: 'Prueba', status: 'scheduled', ...overrides });

test('el catálogo abarca los 194 bosquejos', () => {
  const { catalog, unused } = summarize(blank());
  assert.equal(catalog.length, 194);
  assert.equal(catalog[0].number, 1);
  assert.equal(catalog.at(-1).number, 194);
  assert.equal(unused, 194);
});

test('solo las presentaciones confirmadas en Lagos cuentan para la rotación', () => {
  const data = { ...blank(), records: [
    record({ status: 'presented' }), record({ id: 'b', status: 'presented' }),
    record({ id: 'c', kind: 'outgoing', status: 'presented', outline: 2 }),
    record({ id: 'd', status: 'scheduled', outline: 3 }), record({ id: 'e', status: 'cancelled', outline: 4 }),
    record({ id: 'f', kind: 'event', status: 'presented', outline: null }),
  ] };
  const result = summarize(data);
  assert.equal(result.used, 1);
  assert.equal(result.repeated, 1);
  assert.equal(result.scheduled, 1);
  assert.equal(result.catalog[1].state, 'unused');
  assert.equal(result.catalog[2].state, 'reserved');
  assert.equal(result.catalog[3].state, 'unused');
});

test('advierte por repetición, reserva, exclusión y conflicto de orador', () => {
  const data = { ...blank(), excluded: [1], records: [
    record({ status: 'presented', date: '2026-11-29' }),
    record({ id: 'b', date: '2026-12-05', speaker: 'Otro orador' }),
    record({ id: 'c', kind: 'outgoing', time: '', outline: 2 }),
  ] };
  assert.equal(warningsFor(data, record({ id: 'new' })).length, 4);
  assert.equal(warningsFor(data, record({ id: 'c', kind: 'outgoing' })).length, 0);
  assert.equal(summarize(data).catalog[0].state, 'excluded');
});

test('las fechas de ejemplo se calculan sin desfase de zona y cruzan el año', () => {
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01');
  const data = sampleData('2026-12-27');
  assert.equal(data.records.find(item => item.id === 'demo-next').date, '2027-01-03');
});
