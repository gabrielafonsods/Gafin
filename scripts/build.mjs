// scripts/build.mjs
// Gera a pasta `dist/` pronta para o GitHub Pages:
//   1. copia `src/` para `dist/`
//   2. calcula o SHA-256 de cada arquivo
//   3. carimba o sw.js com a lista de arquivos (precache) e um BUILD_ID que é
//      derivado do CONTEÚDO: se nada mudou, o sw.js fica idêntico e ninguém
//      recebe aviso de atualização; se algo mudou, o sw.js muda e o iPhone
//      detecta a nova versão.
// Sem dependências: só precisa do Node 18+.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');
const IGNORED = new Set(['.DS_Store', 'Thumbs.db']);

export function build({ quiet = false } = {}) {
    rmSync(DIST, { recursive: true, force: true });
    mkdirSync(DIST, { recursive: true });
    cpSync(SRC, DIST, { recursive: true, filter: (p) => !IGNORED.has(p.split(sep).pop()) });

    // Lista de arquivos (exceto o próprio sw.js), em ordem estável
    const files = [];
    (function walk(dir) {
        for (const name of readdirSync(dir).sort()) {
            const full = join(dir, name);
            if (statSync(full).isDirectory()) walk(full);
            else files.push(full);
        }
    })(DIST);

    const manifest = files
        .map((full) => ({ url: relative(DIST, full).split(sep).join('/'), full }))
        .filter(({ url }) => url !== 'sw.js')
        .map(({ url, full }) => ({
            url,
            hash: createHash('sha256').update(readFileSync(full)).digest('hex'),
        }));

    const buildId = createHash('sha256')
        .update(manifest.map((m) => `${m.url}:${m.hash}`).join('\n'))
        .digest('hex')
        .slice(0, 12);

    const swPath = join(DIST, 'sw.js');
    let sw = readFileSync(swPath, 'utf8');
    for (const token of ["'__BUILD_ID__'", '/*__PRECACHE_MANIFEST__*/']) {
        if (!sw.includes(token)) throw new Error(`sw.js não contém o marcador ${token}`);
    }
    sw = sw
        .replace("'__BUILD_ID__'", JSON.stringify(buildId))
        .replace('/*__PRECACHE_MANIFEST__*/', '\n' + manifest.map((m) => '  ' + JSON.stringify(m)).join(',\n') + '\n');
    writeFileSync(swPath, sw);

    // Garante que o GitHub Pages não passe o site pelo Jekyll
    writeFileSync(join(DIST, '.nojekyll'), '');

    if (!quiet) console.log(`Build ${buildId} — ${manifest.length} arquivos em dist/`);
    return { buildId, files: manifest.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    if (!existsSync(SRC)) throw new Error('Pasta src/ não encontrada');
    build();
}
