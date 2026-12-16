// js/pwa/update-manager.js
// Registra o Service Worker e detecta novas versões do app.
//
// Por que checar manualmente? No iPhone o app instalado quase nunca é
// "recarregado": ele é suspenso e retomado. O navegador só procuraria um
// sw.js novo ao abrir de novo. Por isso checamos quando o app volta ao primeiro
// plano, quando a internet volta e de tempos em tempos.
//
// Também acompanhamos a instalação da nova versão até o fim (pronta, falhou ou
// demorou demais), para a tela nunca ficar "baixando" sem explicação.

const SW_URL = './sw.js';
const PERIODIC_CHECK_MS = 30 * 60 * 1000;   // 30 min enquanto o app está aberto
const MIN_GAP_BETWEEN_CHECKS_MS = 15 * 1000;
const MANUAL_WINDOW_MS = 2 * 60 * 1000;     // depois de "Verificar atualizações", o aviso ignora o "Depois"
const DIAG_CACHE = 'gafin-diag';

export function initPwaUpdates({ onUpdateReady } = {}) {
    const api = {
        supported: false,
        checkForUpdates: async () => 'unsupported',
        waitForInstall: async () => ({ state: 'none' }),
        applyUpdate: () => window.location.reload(),
        getVersion: async () => null,
        getLastReport: async () => null,
        repair: async () => { window.location.reload(); return { state: 'none' }; },
    };

    if (!('serviceWorker' in navigator)) return api;
    api.supported = true;

    let registration = null;
    let lastCheck = 0;
    let reloading = false;
    let manualUntil = 0;
    let lastReport = null;                 // último relatório de instalação enviado pelo Service Worker
    let hadController = !!navigator.serviceWorker.controller;
    const tracked = new WeakSet();         // workers que já estamos acompanhando
    const waiters = new Set();             // funções que esperam o resultado da instalação

    function notify(worker, manual = false) {
        if (!worker) return;
        onUpdateReady && onUpdateReady({ worker, manual: manual || Date.now() < manualUntil });
    }

    function settle(outcome) {
        waiters.forEach((resolve) => resolve(outcome));
        waiters.clear();
    }

    // O Service Worker avisa o resultado da instalação (inclusive qual arquivo falhou).
    navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'INSTALL_REPORT') lastReport = event.data.report;
    });

    // Quando uma nova versão assume o controle, recarrega UMA vez para o app
    // passar a usar os arquivos novos. Na primeira instalação (sem controller
    // anterior) não recarrega.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController) {
            hadController = true;
            return;
        }
        if (reloading) return;
        reloading = true;
        window.location.reload();
    });

    /** Acompanha um worker em instalação até ficar pronto ou falhar. */
    function track(worker) {
        if (!worker || tracked.has(worker)) return;
        tracked.add(worker);
        const onState = () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                notify(worker);
                settle({ state: 'ready' });
            } else if (worker.state === 'activated') {
                settle({ state: 'ready' });          // primeira instalação: ativou direto
            } else if (worker.state === 'redundant') {
                // dá um instante para o relatório do Service Worker chegar
                setTimeout(() => settle({ state: 'failed', report: lastReport }), 300);
            }
        };
        worker.addEventListener('statechange', onState);
        onState();
    }

    function watch(reg) {
        // Já existe versão esperando (ex.: baixada antes de o app ser reaberto)
        if (reg.waiting && navigator.serviceWorker.controller) notify(reg.waiting);
        // Instalação que começou ANTES de a página ligar os ouvintes (o navegador checa ao abrir o app)
        if (reg.installing) track(reg.installing);
        reg.addEventListener('updatefound', () => track(reg.installing));
    }

    // force: ignora o intervalo mínimo | manual: foi o usuário quem pediu (mostra o aviso mesmo "adiado")
    api.checkForUpdates = async ({ force = false, manual = false } = {}) => {
        if (!registration) return 'not-registered';
        const now = Date.now();
        if (!force && now - lastCheck < MIN_GAP_BETWEEN_CHECKS_MS) return 'throttled';
        lastCheck = now;
        if (manual) manualUntil = now + MANUAL_WINDOW_MS;
        try {
            await registration.update();
            if (registration.waiting && navigator.serviceWorker.controller) {
                notify(registration.waiting, manual);
                return 'update-ready';
            }
            if (registration.installing) {
                track(registration.installing);
                return 'installing';
            }
            return 'up-to-date';
        } catch (error) {
            // Offline ou servidor indisponível: normal, tenta de novo depois.
            return 'error';
        }
    };

    /**
     * Espera a instalação em andamento terminar.
     * Resolve com { state: 'ready' | 'failed' | 'timeout' | 'none', report? }.
     */
    api.waitForInstall = (timeoutMs = 60000) => new Promise((resolve) => {
        if (!registration) return resolve({ state: 'none' });
        // Uma instalação em andamento (versão mais nova) tem prioridade sobre uma versão já esperando.
        if (!registration.installing) {
            return resolve(registration.waiting && navigator.serviceWorker.controller ? { state: 'ready' } : { state: 'none' });
        }
        track(registration.installing);
        const timer = setTimeout(() => { waiters.delete(done); resolve({ state: 'timeout', report: lastReport }); }, timeoutMs);
        const done = (outcome) => { clearTimeout(timer); resolve(outcome); };
        waiters.add(done);
    });

    api.applyUpdate = () => {
        const waiting = registration && registration.waiting;
        if (waiting) {
            waiting.postMessage({ type: 'SKIP_WAITING' });   // -> controllerchange -> reload
            // Plano B: se por algum motivo o controllerchange não vier, recarrega.
            setTimeout(() => { if (!reloading) { reloading = true; window.location.reload(); } }, 4000);
        } else {
            window.location.reload();
        }
    };

    api.getVersion = () => new Promise((resolve) => {
        const controller = navigator.serviceWorker.controller;
        if (!controller) return resolve(null);
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(event.data || null);
        controller.postMessage({ type: 'GET_VERSION' }, [channel.port2]);
        setTimeout(() => resolve(null), 2000);
    });

    /** Último relatório de instalação guardado pelo Service Worker (mesmo de execuções anteriores). */
    api.getLastReport = async () => {
        if (lastReport) return lastReport;
        try {
            const cache = await caches.open(DIAG_CACHE);
            const response = await cache.match(new URL('__gafin_diag__.json', new URL('./', window.location.href)).href);
            return response ? await response.json() : null;
        } catch (_) {
            return null;
        }
    };

    /**
     * Reparo: descarta workers travados (desregistra), registra de novo e instala a versão
     * mais recente, trocando para ela assim que estiver pronta (a página recarrega sozinha).
     * NÃO mexe no IndexedDB nem apaga o cache da versão em uso: seus dados ficam intactos.
     * Só volta (sem recarregar) se NÃO conseguir: { state: 'failed' | 'timeout', report?, error? }.
     */
    api.repair = async () => {
        try {
            const registrations = await navigator.serviceWorker.getRegistrations();
            await Promise.all(registrations.map((r) => r.unregister()));
            registration = await navigator.serviceWorker.register(SW_URL, { scope: './', updateViaCache: 'none' });
            watch(registration);
            await registration.update();
        } catch (error) {
            return { state: 'failed', error: String((error && error.message) || error) };
        }
        const outcome = await api.waitForInstall(75000);
        if (outcome.state === 'ready' || outcome.state === 'none') {
            if (registration.waiting) api.applyUpdate();   // troca e recarrega
            else { reloading = true; window.location.reload(); }
        }
        return outcome;
    };

    // Registro (depois do load para não competir com a abertura do app)
    const register = async () => {
        try {
            registration = await navigator.serviceWorker.register(SW_URL, {
                scope: './',
                updateViaCache: 'none',   // o sw.js nunca vem do cache HTTP
            });
            watch(registration);
            api.checkForUpdates({ force: true });
        } catch (error) {
            console.warn('[pwa] Falha ao registrar o Service Worker:', error);
        }
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });

    // Gatilhos de verificação
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') api.checkForUpdates();
    });
    window.addEventListener('pageshow', (event) => { if (event.persisted) api.checkForUpdates(); });
    window.addEventListener('online', () => api.checkForUpdates({ force: true }));
    setInterval(() => {
        if (document.visibilityState === 'visible') api.checkForUpdates();
    }, PERIODIC_CHECK_MS);

    return api;
}
