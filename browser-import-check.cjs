const { chromium } = require(process.env.LAGOS_PLAYWRIGHT || 'playwright');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  const [html, workbook] = process.argv.slice(2);
  assert.ok(html && workbook, 'Uso: node browser-import-check.cjs LAGOS.html archivo.xlsx');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LAGOS_CHROME });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1, hasTouch: true });
    const network = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
    await page.goto(pathToFileURL(resolve(html)).href);
    await page.getByRole('button', { name: 'Abrir agenda de ejemplo' }).click();
    const open = async name => {
      await page.getByRole('button', { name: 'Menú principal' }).click();
      await page.getByRole('navigation').getByRole('button', { name, exact: true }).click();
    };
    await open('Importación');
    await page.getByLabel('Selecciona el archivo .xlsx').setInputFiles(resolve(workbook));
    await page.getByText('88 filas · 5 cruces de fecha y orador · 69 sin estado en el Excel').waitFor();
    assert.deepEqual(await page.locator('.import-stats .count').allTextContents(), ['40', '29', '3', '16']);
    const checks = await page.evaluate(() => ({
      counts: Object.fromEntries(['local', 'outgoing', 'event', 'arrangement'].map(kind => [kind, preview.rows.filter(row => row.row_kind === kind).length])),
      partialArrangements: preview.rows.filter(row => row.sheet === 'ARREGLOS' && !row.normalized.congregation).length,
      issues117: preview.rows.filter(row => row.normalized.outline === 117 && row.issues.includes('El bosquejo aparece con más de un título')).length,
      date: preview.rows.find(row => row.sheet === 'LAGOS' && row.row_number === 5).normalized.date,
      storage: localStorage.getItem(STORAGE_KEY),
      viewport: document.documentElement.scrollWidth <= innerWidth,
    }));
    assert.deepEqual(checks.counts, { local: 40, outgoing: 29, event: 3, arrangement: 16 });
    assert.equal(checks.partialArrangements, 3);
    assert.equal(checks.issues117, 6);
    assert.equal(checks.date, '2025-12-07');
    assert.equal(checks.storage, null);
    assert.equal(checks.viewport, true);
    await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
    await page.getByText('Filas 21–40 de 88').waitFor();
    await page.getByLabel('Hoja de origen').selectOption('ARREGLOS');
    await page.getByLabel('Solo filas con avisos').check();
    await page.locator('.import-table tbody tr').first().getByRole('button').click();
    await page.getByRole('dialog').getByText('Valores de origen').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar' }).click();
    await open('Calendario');
    await open('Importación');
    assert.equal(await page.locator('.import-stats').count(), 0);
    await page.getByLabel('Selecciona el archivo .xlsx').setInputFiles({ name: 'invalido.xlsx', mimeType: 'application/zip', buffer: Buffer.alloc(24) });
    await page.getByRole('alert').getByText('El archivo no es un XLSX compatible.').waitFor();
    assert.deepEqual(errors, []);
    assert.deepEqual(network, []);
    console.log('Excel verificado en Chrome: 88 filas, filtros, detalle, privacidad local, navegación y archivo inválido.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
