const { readFileSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');

const read = name => readFileSync(join(__dirname, name), 'utf8');
const projectUrl = process.env.VITE_SUPABASE_URL;
const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
let projectConfig = read('supabase-config.js');
if (projectUrl || publishableKey) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(projectUrl ?? '') || !/^sb_publishable_[\w-]+$/.test(publishableKey ?? '')) {
    throw new Error('Indica una URL de Supabase y su clave publicable válidas.');
  }
  projectConfig = `const supabaseProject = Object.freeze(${JSON.stringify({ url: projectUrl, publishableKey })});\n`;
}
const html = read('index.html')
  .replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${read('styles.css')}</style>`)
  .replace(/<script src="(icons|domain|xlsx|import|supabase-config|cloud|review|directory|export|release|app)\.js" defer><\/script>/g, (_match, name) => `<script>\n${name === 'supabase-config' ? projectConfig : read(`${name}.js`)}</script>`);
const license = read('LICENSE-lucide.txt');
const destination = resolve(process.argv[2] || join(__dirname, 'LAGOS.html'));
writeFileSync(destination, html.replace('</head>', () => `<!--\n${license}\n-->\n</head>`));
