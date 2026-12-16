/* =============================================================================
 * Gafin — Service Worker
 * -----------------------------------------------------------------------------
 * ESTE ARQUIVO É UM MODELO. O `scripts/build.mjs` preenche BUILD_ID e
 * a lista PRECACHE (com o hash SHA-256 de cada arquivo) a cada deploy. Como o
 * conteúdo do sw.js muda sempre que qualquer arquivo do app muda, o navegador
 * (inclusive o Safari do iPhone) detecta a nova versão automaticamente.
 *
 * GARANTIAS:
 *  - Cada versão tem o próprio cache ("gafin-app-<BUILD_ID>"): nunca mistura
 *    arquivos de versões diferentes.
 *  - A nova versão NÃO assume o controle sozinha: espera o usuário aceitar
 *    ("Nova versão disponível. Atualizar agora?").
 *  - Este arquivo NUNCA toca no IndexedDB nem em localStorage. Só apaga caches
 *    cujo nome começa com "gafin-app-" e que sejam de versões antigas.
 * ========================================================================== */

const BUILD_ID = '__BUILD_ID__';
const PRECACHE = [/*__PRECACHE_MANIFEST__*/];

const CACHE_PREFIX = 'gafin-app-';
const CACHE_NAME = CACHE_PREFIX + BUILD_ID;
const DIAG_CACHE = 'gafin-diag';                     // não começa com "gafin-app-": o activate nunca apaga
const SCOPE = self.registration.scope;               // ex.: https://usuario.github.io/gafin/
const INDEX_URL = new URL('index.html', SCOPE).href;
const DIAG_URL = new URL('__gafin_diag__.json', SCOPE).href;

const FETCH_TIMEOUT_MS = 25000;   // um download que trava não pode prender a instalação
const MAX_ATTEMPTS = 3;
const CONCURRENCY = 6;            // poucos downloads ao mesmo tempo (rede móvel do iPhone)
// Código do app: sem ele a nova versão não funciona, então a instalação falha se não baixar.
// O resto (fontes, imagens, ícones) é opcional: se falhar, é baixado depois, quando for usado.
const CRITICAL = /\.(?:html|js|css|webmanifest)$/i;
const KNOWN = new Set(PRECACHE.map((entry) => new URL(entry.url, SCOPE).href));

// ---------------------------------------------------------------- precache --

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function sha256Hex(buffer) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Um download completo (cabeçalho + corpo) com tempo-limite. Ignora o cache HTTP do GitHub Pages (max-age=600). */
async function fetchOnce(requestUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
        const response = await fetch(new Request(requestUrl, { cache: 'reload', credentials: 'same-origin', signal: controller.signal }));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return {
            body: await response.arrayBuffer(),
            contentType: response.headers.get('content-type') || 'application/octet-stream',
        };
    } catch (error) {
        if (error && error.name === 'AbortError') throw new Error('tempo esgotado');
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Baixa e confere o hash. Se vier errado (CDN ainda servindo arquivo antigo logo após o deploy)
 * ou der erro de rede, tenta de novo com um parâmetro extra na URL (fura o cache do CDN).
 */
async function fetchVerified(url, expectedHash) {
    let lastError;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        if (attempt > 0) await sleep(400 * attempt);
        const requestUrl = attempt === 0 ? url : `${url}${url.includes('?') ? '&' : '?'}__gafin=${BUILD_ID}${attempt}`;
        try {
            const result = await fetchOnce(requestUrl);
            if ((await sha256Hex(result.body)) !== expectedHash) throw new Error('arquivo diferente do esperado (versão antiga no servidor?)');
            return result;
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

async function saveReport(report) {
    try {
        const cache = await caches.open(DIAG_CACHE);
        await cache.put(DIAG_URL, new Response(JSON.stringify(report), { headers: { 'content-type': 'application/json' } }));
    } catch (_) { /* diagnóstico é só um extra */ }
    try {
        const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
        clients.forEach((client) => client.postMessage({ type: 'INSTALL_REPORT', report }));
    } catch (_) { /* idem */ }
}

async function precacheAll({ report: reportResult = true } = {}) {
    const cache = await caches.open(CACHE_NAME);
    const failed = [];     // arquivos do código que não baixaram -> instalação falha
    const warnings = [];   // opcionais que não baixaram -> instalação segue
    const queue = [];
    for (const entry of PRECACHE) {
        const absolute = new URL(entry.url, SCOPE).href;
        if (!(await cache.match(absolute))) queue.push({ absolute, entry });   // retoma instalação interrompida
    }

    const worker = async () => {
        while (queue.length) {
            const { absolute, entry } = queue.shift();
            try {
                const { body, contentType } = await fetchVerified(absolute, entry.hash);
                await cache.put(absolute, new Response(body, { status: 200, headers: { 'content-type': contentType } }));
            } catch (error) {
                const item = { url: entry.url, reason: String((error && error.message) || error) };
                (CRITICAL.test(entry.url) ? failed : warnings).push(item);
            }
        }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    const report = { buildId: BUILD_ID, at: Date.now(), ok: failed.length === 0, failed: failed.slice(0, 8), warnings: warnings.slice(0, 8), total: PRECACHE.length };
    if (reportResult) await saveReport(report);
    if (failed.length > 0) {
        await caches.delete(CACHE_NAME);                  // não deixa cache pela metade
        throw new Error(`Falha ao baixar ${failed.length} arquivo(s): ${failed[0].url} (${failed[0].reason})`);
    }
}

// ------------------------------------------------------------ ciclo de vida --

self.addEventListener('install', (event) => {
    // Sem skipWaiting() aqui, de propósito: a troca de versão só acontece
    // quando o usuário confirma (mensagem SKIP_WAITING abaixo).
    event.waitUntil(precacheAll());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const names = await caches.keys();
        await Promise.all(
            names
                .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
                .map((name) => caches.delete(name))
        );
        await self.clients.claim();
    })());
});

self.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    } else if (data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
        event.ports[0].postMessage({ buildId: BUILD_ID });
    }
});

// -------------------------------------------------------------------- fetch --

self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;

    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;       // tudo é local; deixa passar o resto

    event.respondWith(respond(event, request));
});

async function respond(event, request) {
    const cache = await caches.open(CACHE_NAME);

    // Navegação (abrir o app / recarregar): sempre o index.html desta versão.
    if (request.mode === 'navigate') {
        const page = await cache.match(INDEX_URL);
        if (page) return page;
        event.waitUntil(precacheAll({ report: false }).catch(() => {}));    // cache foi despejado pelo iOS? reconstrói (sem sujar o relatório de instalação)
        return fetch(request);
    }

    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;

    // Arquivo opcional que não foi pré-baixado: busca na rede e guarda para a próxima vez
    const response = await fetch(request);
    const url = new URL(request.url);
    const key = url.origin + url.pathname;
    if (response.ok && KNOWN.has(key)) event.waitUntil(cache.put(key, response.clone()).catch(() => {}));
    return response;
}
