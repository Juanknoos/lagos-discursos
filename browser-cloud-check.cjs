const { chromium } = require(process.env.LAGOS_PLAYWRIGHT || 'playwright');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');

async function run() {
  const [html, workbook] = process.argv.slice(2);
  assert.ok(html && workbook, 'Uso: node browser-cloud-check.cjs LAGOS.html archivo.xlsx');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.LAGOS_CHROME });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let authorized = false;
    let uploads = 0;
    let logout = false;
    let recoveryRequested = false;
    let passwordChanged = false;
    let approved = null;
    const activities = [];
    const directoryItems = {
      congregations: [{ id: 'congregacion-ficticia', name: 'Congregación ficticia', updated_at: '2026-12-11T12:00:00Z' }], speakers: [], arrangements: [],
    };
    const session = { access_token: 'token-de-prueba', refresh_token: 'renovacion-de-prueba', expires_in: 3600 };
    await page.route('https://*.supabase.co/**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'apikey, authorization, content-type' } });
      const headers = { 'access-control-allow-origin': '*' };
      if (url.pathname === '/auth/v1/token') {
        assert.equal(request.postDataJSON().email, 'prueba@example.invalid');
        return route.fulfill({ status: 200, json: session, headers });
      }
      if (url.pathname === '/auth/v1/recover') {
        assert.equal(url.searchParams.get('redirect_to'),'https://lagos.example.invalid/lagos-discursos/');
        assert.equal(request.postDataJSON().email,'prueba@example.invalid');
        recoveryRequested = true;
        return route.fulfill({ status: 200, json: {}, headers });
      }
      if (url.pathname === '/auth/v1/user') {
        assert.equal(request.headers().authorization,`Bearer ${session.access_token}`);
        assert.equal(request.postDataJSON().password,'prueba-nueva-2026');
        passwordChanged = true;
        return route.fulfill({ status: 200, json: {}, headers });
      }
      assert.equal(request.headers().authorization, `Bearer ${session.access_token}`);
      if (url.pathname === '/rest/v1/outlines') {
        const offset = Number(url.searchParams.get('offset'));
        const outlines = Array.from({ length: 194 }, (_, index) => ({ number: index + 1, title: null, excluded: false }));
        return route.fulfill({ status: 200, json: authorized ? outlines.slice(offset, offset + 100) : [], headers });
      }
      if (url.pathname === '/rest/v1/rpc/lagos_import_workbook') {
        const input = request.postDataJSON();
        assert.equal(input.p_rows.length, 88);
        assert.match(input.p_sha256, /^[0-9a-f]{64}$/);
        assert.equal(input.p_rows.find(row => row.row_kind === 'local').normalized.status, null);
        uploads++;
        return route.fulfill({ status: 200, json: { batch_id: 'lote-prueba', created: uploads === 1 ? 88 : 0, matched: 0, already: uploads === 1 ? 0 : 88, failed: [] }, headers });
      }
      if (url.pathname === '/rest/v1/import_batches') {
        return route.fulfill({ status: 200, json: [{ id: 'lote-prueba', filename: 'Prueba.xlsx', source_row_count: 1, created_at: '2026-12-11T12:00:00Z' }], headers });
      }
      if (url.pathname === '/rest/v1/import_rows') {
        return route.fulfill({ status: 200, json: [{ sheet: 'LAGOS', row_number: 5, row_kind: 'local', normalized: { date: '2025-12-07', outline: 1, speaker: 'Orador ficticio', congregation: 'Visita ficticia', status: null }, original: { E: { value: '001' } }, issues: ['Aviso de prueba'], resolution: approved }], headers });
      }
      if (url.pathname === '/rest/v1/rpc/lagos_approve_import_row') {
        const input = request.postDataJSON();
        assert.equal(input.p_batch, 'lote-prueba');
        assert.equal(input.p_row, 5);
        assert.equal(input.p_values.status, 'presented');
        assert.equal(input.p_values.outline, '1');
        approved = { outcome: 'created', reviewed_values: input.p_values };
        return route.fulfill({ status: 200, json: approved, headers });
      }
      if (url.pathname === '/rest/v1/rpc/lagos_approve_import_group') {
        const input = request.postDataJSON();
        assert.equal(input.p_batch, 'lote-prueba');
        assert.equal(input.p_kind, 'local');
        assert.equal(input.p_status, 'presented');
        return route.fulfill({ status: 200, json: { created: 2, matched: 1, pending: 1, with_issues: 1, failed: [] }, headers });
      }
      if (url.pathname === '/rest/v1/rpc/lagos_save_activity') {
        const { p_action, p_id, p_expected, p_request, p_kind, p_values } = request.postDataJSON();
        assert.match(p_request, /^[a-f\d-]{36}$/);
        assert.equal(p_kind, 'local');
        const current = activities.find(item => item.id === p_id);
        assert.equal(p_expected, current?.updated_at ?? null);
        const fields = { date: p_values.date, title: p_values.title, outline_number: p_values.outline,
          speaker: { name: p_values.speaker }, congregation: { name: p_values.congregation } };
        const updatedAt = `2026-12-11T12:00:0${activities.length}Z`;
        if (p_action === 'save' && !current || p_action === 'reschedule') {
          if (p_action === 'reschedule') current.status = 'rescheduled';
          const item = { id: `nueva-actividad-${activities.length + 1}`, updated_at: updatedAt, ...fields, status: 'scheduled' };
          activities.push(item);
          return route.fulfill({ status: 200, json: item.id, headers });
        }
        assert.ok(current);
        if (p_action === 'save') Object.assign(current, fields, { updated_at: updatedAt });
        if (p_action === 'cancel') current.status = 'cancelled';
        if (p_action === 'present') current.status = 'presented';
        return route.fulfill({ status: 200, json: current.id, headers });
      }
      if (url.pathname === '/rest/v1/rpc/lagos_change_activity') {
        const { p_id, p_expected, p_status, p_delete } = request.postDataJSON();
        const current = activities.find(item => item.id === p_id);
        assert.ok(current);
        assert.equal(p_expected, current.updated_at);
        if (p_delete) current.deleted = true;
        else current.status = p_status;
        return route.fulfill({ status: 200, json: p_id, headers });
      }
      if (url.pathname === '/rest/v1/rpc/lagos_save_directory') {
        const { p_kind, p_values, p_id, p_expected } = request.postDataJSON();
        const existing = directoryItems[p_kind].find(item => item.id === p_id);
        assert.equal(p_expected, existing?.updated_at ?? null);
        const record = { ...p_values, id: p_id || `${p_kind}-nuevo`, updated_at: '2026-12-11T13:00:00Z' };
        if (p_kind === 'speakers') {
          record.repertoire = p_values.outlines.map(number => ({ outline_number: number }));
          record.active = p_values.active === 'true';
        }
        if (p_kind === 'arrangements') {
          record.contact_name = p_values.name;
          delete record.name;
          record.schedule = p_values.meeting_times;
        }
        if (existing) Object.assign(existing,record);
        else directoryItems[p_kind].push(record);
        return route.fulfill({ status: 200, json: record.id, headers });
      }
      const resource = url.pathname.split('/').at(-1);
      if (Object.hasOwn(directoryItems, resource)) return route.fulfill({ status: 200, json: directoryItems[resource], headers });
      if (url.pathname === '/rest/v1/talks' && approved) {
        return route.fulfill({ status: 200, json: [{ id: 'acto-ficticio', date: '2025-12-07', outline_number: 1, status: 'presented', speaker: { name: 'Orador ficticio' }, congregation: { name: 'Visita ficticia' } }, ...activities.filter(item => !item.deleted)], headers });
      }
      if (url.pathname === '/auth/v1/logout') {
        logout = true;
        return route.fulfill({ status: 204, headers });
      }
      return route.fulfill({ status: 200, json: [], headers });
    });
    await page.goto(pathToFileURL(resolve(html)).href);
    const login = async () => {
      await page.getByLabel('Correo').fill('prueba@example.invalid');
      await page.getByLabel('Contraseña').fill('contraseña-ficticia');
      await page.getByRole('button', { name: 'Entrar a LAGOS' }).click();
    };
    await login();
    await page.getByRole('alert').getByText(/todavía no tiene acceso/).waitFor();
    authorized = true;
    await login();
    await page.getByText('Conectado a Supabase').waitFor();
    assert.deepEqual(await page.locator('.stats .count').allTextContents(), ['194', '0', '194', '0']);
    await page.getByRole('navigation').getByRole('button', { name: 'Importación' }).click();
    await page.getByLabel('Selecciona el archivo .xlsx').setInputFiles(resolve(workbook));
    await page.getByText('88 filas · 5 cruces de fecha y orador · 69 sin estado en el Excel').waitFor();
    assert.equal(uploads, 0);
    await page.getByRole('button', { name: 'Importar Excel completo' }).click();
    await page.getByText('Agregadas 88 · Ya registradas 0 · Pendientes 0').waitFor();
    await page.getByRole('button', { name: 'Importar Excel completo' }).click();
    await page.getByText('Agregadas 0 · Ya registradas 88 · Pendientes 0').waitFor();
    assert.equal(uploads, 2);
    await page.getByRole('button', { name: 'Ver filas de origen' }).click();
    await page.getByRole('button', { name: 'Orador ficticio' }).click();
    const dialog = page.getByRole('dialog');
    assert.equal(await dialog.locator('select[name="status"]').inputValue(), '');
    await dialog.getByRole('button', { name: 'Incorporar fila' }).click();
    assert.equal(approved, null);
    await dialog.locator('select[name="status"]').selectOption('presented');
    await dialog.getByRole('button', { name: 'Incorporar fila' }).click();
    await page.getByText('Fila incorporada.', { exact: true }).waitFor();
    await page.getByText('Incorporado', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Incorporar por grupo' }).click();
    await dialog.locator('select[name="kind"]').selectOption('event');
    assert.equal(await dialog.getByLabel('Estado para todo el grupo').isVisible(), false);
    await dialog.locator('select[name="kind"]').selectOption('local');
    await dialog.getByLabel('Estado para todo el grupo').selectOption('presented');
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Incorporar grupo', exact: true }).click();
    await page.getByText('Incorporadas 2 · Vinculadas 1 · Pendientes 1 (1 con avisos).').waitFor();
    await page.getByRole('navigation').getByRole('button', { name: 'Discursos en Lagos' }).click();
    await page.getByRole('button', { name: /Orador ficticio/ }).waitFor();
    await page.getByRole('button', { name: 'Nuevo discurso' }).click();
    await dialog.getByLabel('Fecha', { exact: true }).fill('2025-12-14');
    await dialog.getByLabel('Orador').fill('Otro orador');
    await dialog.getByLabel('Congregación').fill('Congregación de prueba');
    await dialog.getByLabel('Bosquejo').fill('1');
    await dialog.getByLabel('Título').fill('Discurso nuevo');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.getByText(/ya se presentó/).waitFor();
    assert.equal(activities.length, 0);
    await dialog.getByRole('button', { name: 'Guardar de todos modos' }).click();
    await page.getByRole('button', { name: /Discurso nuevo.*Programado/ }).click();
    await dialog.getByRole('button', { name: 'Editar', exact: true }).click();
    await dialog.getByLabel('Título').fill('Discurso editado');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.getByRole('button', { name: 'Guardar de todos modos' }).click();
    await page.getByRole('button', { name: /Discurso editado.*Programado/ }).click();
    await dialog.getByRole('button', { name: 'Reprogramar', exact: true }).click();
    await dialog.getByLabel('Fecha', { exact: true }).fill('2025-12-21');
    await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
    await dialog.getByRole('button', { name: 'Guardar de todos modos' }).click();
    await page.getByRole('button', { name: /Discurso editado.*Reprogramado/ }).waitFor();
    await page.getByRole('button', { name: /Discurso editado.*Programado/ }).click();
    await dialog.getByRole('button', { name: 'Cancelar actividad' }).click();
    await dialog.getByRole('button', { name: 'Confirmar cancelación' }).click();
    await page.getByRole('button', { name: /Discurso editado.*Cancelado/ }).waitFor();
    assert.deepEqual(activities.map(item => item.status), ['rescheduled', 'cancelled']);
    await page.getByRole('button', { name: /Discurso editado.*Cancelado/ }).click();
    await dialog.getByRole('button', { name: 'Cambiar estado' }).click();
    await dialog.locator('select[name="status"]').selectOption('scheduled');
    await dialog.getByRole('button', { name: 'Guardar estado' }).click();
    await page.getByRole('button', { name: /Discurso editado.*Programado/ }).click();
    await dialog.getByRole('button', { name: 'Eliminar', exact: true }).click();
    await dialog.getByRole('button', { name: 'Sí, eliminar' }).click();
    await page.getByText('Actividad eliminada de la agenda.').waitFor();
    assert.equal(await page.getByRole('button', { name: /Discurso editado.*Programado/ }).count(), 0);
    await page.getByRole('navigation').getByRole('button', { name: 'Directorios' }).click();
    await page.getByRole('button', { name: 'Congregación ficticia', exact: true }).click();
    await dialog.getByRole('button', { name: 'Editar ficha' }).click();
    await dialog.getByLabel('Ubicación').fill('Zona de prueba');
    await dialog.getByRole('button', { name: 'Guardar ficha' }).click();
    await page.getByRole('button', { name: /Congregación ficticia.*Zona de prueba/ }).waitFor();
    await page.getByRole('button', { name: 'Oradores', exact: true }).click();
    await page.getByRole('button', { name: 'Nuevo orador' }).click();
    await dialog.getByLabel('Nombre').fill('Orador nuevo');
    await dialog.locator('[name="congregation_id"]').selectOption('congregacion-ficticia');
    await dialog.getByLabel('Teléfono').fill('3001234567');
    await dialog.getByLabel('Bosquejos del repertorio').fill('001, 103');
    await dialog.getByRole('button', { name: 'Guardar ficha' }).click();
    await page.getByLabel('Buscar en el directorio').fill('orador nuevo');
    await page.getByRole('button', { name: /Orador nuevo.*Congregación ficticia/ }).click();
    assert.equal(await dialog.getByRole('link', { name: 'WhatsApp' }).getAttribute('href'), 'https://wa.me/573001234567');
    await dialog.getByText('103', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await page.getByRole('button', { name: 'Arreglos', exact: true }).click();
    await page.getByRole('button', { name: 'Nuevo contacto' }).click();
    await dialog.getByLabel('Encargado').fill('Contacto ficticio');
    await dialog.locator('[name="congregation_id"]').selectOption('congregacion-ficticia');
    await dialog.getByLabel('Horario original').fill('Horario heredado del Excel');
    for (const time of ['19:00','20:00']) {
      await dialog.getByRole('button', { name: 'Añadir horario' }).click();
      await dialog.locator('input[name="meeting_time"]').last().fill(time);
    }
    await dialog.getByRole('button', { name: 'Guardar ficha' }).click();
    await page.getByRole('button', { name: /Contacto ficticio.*Congregación ficticia/ }).click();
    await dialog.getByText(/Lunes 19:00/).waitFor();
    await dialog.getByText('Horario heredado del Excel').waitFor();
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await page.getByRole('navigation').getByRole('button', { name: 'Discursos en Lagos' }).click();
    await page.getByRole('button', { name: 'Nuevo discurso' }).click();
    await dialog.locator('#agenda-speakers option[value="Orador nuevo"]').waitFor({ state: 'attached' });
    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await page.getByRole('navigation').getByRole('button', { name: 'Administración' }).click();
    const [exported] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Descargar Excel'}).click()]);
    assert.match(exported.suggestedFilename(),/^LAGOS_.*\.xlsx$/);
    if (process.env.LAGOS_EXPORT_TEST) await exported.saveAs(process.env.LAGOS_EXPORT_TEST);
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await page.getByRole('heading', { name: 'Iniciar sesión' }).waitFor();
    assert.equal(await page.evaluate(() => cloud.session), null);
    await page.waitForFunction(() => document.querySelector('#login-form'));
    assert.ok(logout);
    await page.route('https://lagos.example.invalid/lagos-discursos/**', route => route.fulfill({path: resolve(html), contentType:'text/html; charset=utf-8'}));
    await page.goto('https://lagos.example.invalid/lagos-discursos/');
    await page.getByRole('button',{name:'Olvidé mi contraseña'}).click();
    await page.getByLabel('Correo').fill('prueba@example.invalid');
    await page.getByRole('button',{name:'Enviar enlace'}).click();
    await page.getByText(/revisa la bandeja de entrada/).waitFor();
    assert.ok(recoveryRequested);
    await page.goto(`https://lagos.example.invalid/lagos-discursos/?test=recovery#type=recovery&access_token=${session.access_token}`);
    await page.getByLabel('Nueva contraseña',{exact:true}).fill('prueba-nueva-2026');
    assert.ok(!page.url().includes('access_token'));
    await page.getByRole('button',{name:'Guardar contraseña'}).click();
    await page.getByText('Contraseña actualizada. Ya puedes iniciar sesión.').waitFor();
    assert.ok(passwordChanged);
    assert.deepEqual(errors, []);
    console.log('Chrome con API simulada: agenda, importación, directorios, exportación y recuperación de contraseña.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1; });
