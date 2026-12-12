const { chromium } = require(process.env.LAGOS_PLAYWRIGHT || 'playwright');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { resolve, extname } = require('node:path');
const assert = require('node:assert/strict');

const folder = resolve(process.argv[2] || 'dist');
const routes = new Set(['index.html','register.js','sw.js','manifest.webmanifest','offline.html','icons/lagos-192.png','icons/lagos-512.png','icons/lagos-maskable-512.png']);
const types = { '.js':'text/javascript', '.html':'text/html; charset=utf-8', '.webmanifest':'application/manifest+json', '.png':'image/png' };
const server = createServer(async (req,res) => {
  const pathname = new URL(req.url,'http://localhost').pathname;
  const name = pathname.startsWith('/lagos-discursos/') ? pathname.slice('/lagos-discursos/'.length) || 'index.html' : '';
  if (!routes.has(name)) { res.writeHead(404).end(); return; }
  try { res.writeHead(200,{'Content-Type': types[extname(name)], 'Cache-Control':'no-store'}).end(await readFile(resolve(folder,name))); }
  catch { res.end(); }
});

async function run() {
  await new Promise((ready, reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',ready); });
  const browser = await chromium.launch({headless:true,executablePath:process.env.LAGOS_CHROME});
  try {
    const context = await browser.newContext({viewport:{width:390,height:844}});
    const page = await context.newPage();
    const base = `http://127.0.0.1:${server.address().port}/lagos-discursos/`;
    await page.goto(base);
    await page.getByRole('heading',{name:'Iniciar sesión'}).waitFor();
    const manifest = await (await context.request.get(`${base}manifest.webmanifest`)).json();
    assert.equal(manifest.scope,'./');
    assert.equal(manifest.display,'standalone');
    for (const icon of manifest.icons) assert.ok((await context.request.get(new URL(icon.src,base).href)).ok());
    await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active));
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async name => (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname)))).flat());
    assert.deepEqual(cached,['/lagos-discursos/offline.html']);
    await context.setOffline(true);
    await page.reload();
    await page.getByRole('heading',{name:'Sin conexión'}).waitFor();
    console.log('PWA: subruta, manifiesto, iconos, service worker y pantalla sin conexión verificados.');
  } finally {
    await browser.close();
  }
}
run().catch(error=>{ console.error(error.message); process.exitCode=1; }).finally(()=>server.close());
