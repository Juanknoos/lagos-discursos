const { chromium } = require(process.env.LAGOS_PLAYWRIGHT || 'playwright');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LAGOS_CHROME });
  try {
    const path = pathToFileURL(resolve(process.argv[2] || 'LAGOS.html')).href;
    const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(path);
    await page.getByRole('button', { name: 'Abrir agenda de ejemplo' }).click();
    await page.getByRole('heading', { name: 'Panel principal' }).waitFor();
    const nav = page.getByRole('navigation');
    const modal = page.getByRole('dialog');
    await nav.getByRole('button', { name: 'Bosquejos', exact: true }).click();
    assert.equal(await page.locator('.outline-grid button').count(), 194);
    await page.getByRole('textbox', { name: 'Buscar por número o título' }).fill('194');
    assert.equal(await page.locator('.outline-grid button').count(), 1);
    await page.getByRole('button', { name: 'Bosquejo 194, Sin registros' }).click();
    await modal.getByLabel('Título opcional').fill('Bosquejo de prueba');
    await modal.getByRole('button', { name: 'Guardar título' }).click();
    await modal.getByRole('button', { name: 'Excluir temporalmente' }).click();
    await modal.getByRole('button', { name: 'Cerrar' }).click();
    assert.equal(await page.getByRole('button', { name: 'Bosquejo 194, Excluido' }).count(), 1);

    await page.getByRole('textbox', { name: 'Buscar por número o título' }).fill('004');
    await page.getByRole('button', { name: 'Bosquejo 004, Presentado' }).click();
    await modal.getByRole('button', { name: 'Programar' }).click();
    await modal.getByLabel('Orador').fill('Orador de prueba');
    await modal.getByLabel('Congregación').fill('Congregación de prueba');
    await modal.getByLabel('Título').fill('Presentación de prueba');
    await modal.getByRole('button', { name: 'Guardar', exact: true }).click();
    await modal.getByText('ya se presentó', { exact: false }).waitFor();
    await modal.getByRole('button', { name: 'Guardar de todos modos' }).click();
    await nav.getByRole('button', { name: 'Discursos en Lagos', exact: true }).click();
    await page.getByRole('button', { name: /Presentación de prueba/ }).click();
    await modal.getByRole('button', { name: 'Confirmar presentación' }).click();
    await modal.getByRole('button', { name: 'Confirmar', exact: true }).click();

    await nav.getByRole('button', { name: 'Calendario', exact: true }).click();
    assert.equal(await page.locator('.calendar .weekday').count(), 7);
    await page.getByRole('button', { name: 'Mes siguiente' }).click();
    await page.getByRole('button', { name: 'Hoy', exact: true }).click();
    await page.getByRole('button', { name: 'Ver agenda' }).click();
    await page.getByRole('button', { name: /Presentación de prueba/ }).click();
    await modal.getByText('Presentado', { exact: true }).waitFor();
    await modal.getByRole('button', { name: 'Eliminar' }).click();
    await modal.getByRole('button', { name: 'Sí, eliminar' }).click();
    assert.equal(await page.getByRole('button', { name: /Presentación de prueba/ }).count(), 0);

    await page.getByRole('button', { name: 'Activar tema oscuro' }).click();
    await page.reload();
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await page.getByRole('button', { name: 'Abrir agenda de ejemplo' }).click();
    await nav.getByRole('button', { name: 'Bosquejos', exact: true }).click();
    await page.getByRole('textbox', { name: 'Buscar por número o título' }).fill('Bosquejo de prueba');
    assert.equal(await page.getByRole('button', { name: 'Bosquejo 194, Excluido' }).count(), 1);
    assert.deepEqual(errors, []);

    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1, hasTouch: true });
    await mobile.goto(path);
    await mobile.getByRole('button', { name: 'Abrir agenda de ejemplo' }).click();
    await mobile.getByRole('button', { name: 'Menú principal' }).click();
    await mobile.getByRole('navigation').getByRole('button', { name: 'Salidas', exact: true }).click();
    await mobile.getByRole('heading', { name: 'Salidas', exact: true }).waitFor();
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await mobile.getByRole('button', { name: 'Nueva salida' }).click();
    await mobile.getByRole('dialog').getByLabel('Tipo').selectOption('event');
    assert.equal(await mobile.getByRole('dialog').getByLabel('Orador').isVisible(), false);
    await mobile.getByRole('dialog').getByLabel('Título').fill('Evento móvil');
    await mobile.getByRole('dialog').getByRole('button', { name: 'Guardar', exact: true }).click();
    await mobile.getByRole('button', { name: 'Menú principal' }).click();
    await mobile.getByRole('navigation').getByRole('button', { name: 'Calendario', exact: true }).click();
    await mobile.getByRole('button', { name: 'Ver agenda' }).click();
    await mobile.getByRole('button', { name: /Evento móvil/ }).waitFor();
    console.log('Chrome: catálogo, avisos, guardado, confirmación, eliminación, calendario, tema y vista móvil comprobados.');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
