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
const SCOPE = self.registration.scope;               // ex.: https://usuario.github.io/gafin/
const INDEX_URL = new URL('index.html', SCOPE).href;

// ---------------------------------------------------------------- precache --

async function sha256Hex(buffer) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Baixa o arquivo ignorando o cache HTTP (o GitHub Pages usa max-age=600, o que
 * poderia nos entregar arquivos de 10 minutos atrás) e confere o hash. Se o hash
 * não bater (CDN ainda servindo arquivo antigo), tenta de novo uma vez com um
 * parâmetro extra na URL. Se continuar errado, a instalação falha e a versão
 * antiga segue funcionando; o navegador tenta de novo mais tarde.
 */
async function fetchVerified(url, expectedHash) {
    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) {
        const requestUrl = attempt === 0 ? url : `${url}${url.includes('?') ? '&' : '?'}__gafin=${BUILD_ID}`;
        try {
            const response = await fetch(new Request(requestUrl, { cache: 'reload', credentials: 'same-origin' }));
            if (!response.ok) throw new Error(`HTTP ${response.status} em ${url}`);
            const hash = await sha256Hex(await response.clone().arrayBuffer());
            if (hash === expectedHash) return response;
            throw new Error(`Hash divergente em ${url}`);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError;
}

async function precacheAll() {
    const cache = await caches.open(CACHE_NAME);
    try {
        await Promise.all(PRECACHE.map(async ({ url, hash }) => {
            const absolute = new URL(url, SCOPE).href;
            if (await cache.match(absolute)) return;      // já baixado (instalação retomada)
            await cache.put(absolute, await fetchVerified(absolute, hash));
        }));
    } catch (error) {
        await caches.delete(CACHE_NAME);                   // não deixa cache pela metade
        throw error;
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
        event.waitUntil(precacheAll().catch(() => {}));    // cache foi despejado pelo iOS? reconstrói
        return fetch(request);
    }

    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;

    return fetch(request);
}
