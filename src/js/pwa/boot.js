// js/pwa/boot.js
// Ponto de entrada do PWA: registra o Service Worker e liga o aviso de atualização.
// Fica num módulo separado de main.js de propósito (ver update-ui.js).
import { initPwaUpdates } from './update-manager.js';
import { showUpdateBanner, hideUpdateBanner } from './update-ui.js';

const SNOOZE_MS = 10 * 60 * 1000;   // depois de "Depois", não insiste por 10 min
let snoozeUntil = 0;

const pwa = initPwaUpdates({
    onUpdateReady: ({ manual }) => {
        if (!manual && Date.now() < snoozeUntil) return;
        showUpdateBanner({
            onAccept: () => pwa.applyUpdate(),
            // "Depois": o aviso volta após o intervalo, ao reabrir o app ou
            // quando o usuário tocar em "Verificar atualizações" no Perfil.
            onDismiss: () => {
                snoozeUntil = Date.now() + SNOOZE_MS;
                hideUpdateBanner();
            },
        });
    },
});

// Exposto para a tela de Perfil (versão atual + "Verificar atualizações").
window.GafinPWA = pwa;
export default pwa;
