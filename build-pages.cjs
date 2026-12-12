const { createHash } = require('node:crypto');
const { mkdirSync, readFileSync, writeFileSync, cpSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join, resolve } = require('node:path');

const destination = resolve(process.argv[2] || join(__dirname,'dist'));
mkdirSync(destination,{recursive:true});
const index = join(destination,'index.html');
execFileSync(process.execPath,[join(__dirname,'build.cjs'),index]);
cpSync(join(__dirname,'pages'),destination,{recursive:true});
const html = readFileSync(index,'utf8').replace('</head>',`<meta name="referrer" content="no-referrer">
<link rel="manifest" href="./manifest.webmanifest">
<link rel="apple-touch-icon" href="./icons/lagos-192.png">
<script src="./register.js" defer></script>
</head>`);
writeFileSync(index,html);
const sw = join(destination,'sw.js');
const revision = createHash('sha256').update(html).update(readFileSync(join(destination,'offline.html'))).digest('hex').slice(0,16);
writeFileSync(sw,readFileSync(sw,'utf8').replace('__RELEASE_ID__',revision));
