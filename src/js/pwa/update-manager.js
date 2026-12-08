// js/pwa/update-manager.js
// Registra o Service Worker e detecta novas versões do app.
//
// Por que checar manualmente? No iPhone o app instalado quase nunca é
// "recarregado": ele é suspenso e retomado. O navegador só procuraria um
// sw.js novo ao abrir de novo. Por isso checamos quando o app volta ao primeiro
// plano, quando a internet volta e de tempos em tempos.

const SW_URL = './sw.js';
const PERIODIC_CHECK_MS = 30 * 60 * 1000;   // 30 min enquanto o app está aberto
const MIN_GAP_BETWEEN_CHECKS_MS = 15 * 1000;

export function initPwaUpdates({ onUpdateReady } = {}) {
    const api = {
        supported: false,
        checkForUpdates: async () => 'unsupported',
        applyUpdate: () => window.location.reload(),
        getVersion: async () => null,
    };

    if (!('serviceWorker' in navigator)) return api;
    api.supported = true;

    let registration = null;
    let lastCheck = 0;
    let reloading = false;
    let hadController = !!navigator.serviceWorker.controller;

    function notify(worker, manual = false) {
        if (!worker) return;
        onUpdateReady && onUpdateReady({ worker, manual });
    }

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

    function watch(reg) {
        // Já existe versão esperando (ex.: baixada antes de o app ser reaberto)
        if (reg.waiting && navigator.serviceWorker.controller) notify(reg.waiting);

        reg.addEventListener('updatefound', () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
                if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                    notify(installing);
                }
            });
        });
    }

    // force: ignora o intervalo mínimo | manual: foi o usuário quem pediu (mostra o aviso mesmo "adiado")
    api.checkForUpdates = async ({ force = false, manual = false } = {}) => {
        if (!registration) return 'not-registered';
        const now = Date.now();
        if (!force && now - lastCheck < MIN_GAP_BETWEEN_CHECKS_MS) return 'throttled';
        lastCheck = now;
        try {
            await registration.update();
            if (registration.waiting && navigator.serviceWorker.controller) {
                notify(registration.waiting, manual);
                return 'update-ready';
            }
            return registration.installing ? 'installing' : 'up-to-date';
        } catch (error) {
            // Offline ou servidor indisponível: normal, tenta de novo depois.
            return 'error';
        }
    };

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
