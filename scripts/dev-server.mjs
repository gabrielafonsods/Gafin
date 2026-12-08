// scripts/dev-server.mjs — `npm run dev`
// Faz o build, serve `dist/` em http://localhost:8080 e refaz o build quando
// você salva algum arquivo de src/. Serve sem cache HTTP, como o GitHub Pages
// se comportaria com o Service Worker. Para testar o aviso de atualização:
// abra o app, altere qualquer arquivo em src/ e volte para a aba.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { watch } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './build.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const PORT = Number(process.env.PORT) || 8080;

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

let building = false;
let queued = false;
function rebuild() {
    if (building) { queued = true; return; }
    building = true;
    try { build(); } catch (e) { console.error('Erro no build:', e.message); }
    building = false;
    if (queued) { queued = false; rebuild(); }
}

rebuild();
let timer;
watch(join(ROOT, 'src'), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(rebuild, 150);
});

createServer(async (req, res) => {
    try {
        let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
        if (path.endsWith('/')) path += 'index.html';
        const file = normalize(join(DIST, path));
        if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
        if (!(await stat(file)).isFile()) throw new Error('not file');
        res.writeHead(200, {
            'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
        });
        res.end(await readFile(file));
    } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('404');
    }
}).listen(PORT, () => console.log(`Gafin em http://localhost:${PORT}  (Ctrl+C para parar)`));
