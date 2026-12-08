// js/pwa/update-ui.js
// Aviso "Nova versão disponível". Independe do resto do app: mesmo que uma
// versão com bug quebre a interface, este aviso continua podendo aparecer
// e entregar a correção.

let banner = null;

export function showUpdateBanner({ onAccept, onDismiss }) {
    if (banner) return;

    banner = document.createElement('div');
    banner.className = 'update-banner';
    banner.setAttribute('role', 'alertdialog');
    banner.setAttribute('aria-live', 'polite');
    banner.innerHTML = `
        <div class="update-banner__text">
            <strong>Nova versão disponível.</strong>
            <span>Atualizar agora?</span>
        </div>
        <div class="update-banner__actions">
            <button type="button" class="update-banner__btn update-banner__btn--ghost" data-action="later">Depois</button>
            <button type="button" class="update-banner__btn update-banner__btn--primary" data-action="update">Atualizar</button>
        </div>`;

    banner.addEventListener('click', (event) => {
        const action = event.target.closest('[data-action]')?.dataset.action;
        if (action === 'update') {
            banner.querySelector('[data-action="update"]').textContent = 'Atualizando…';
            banner.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            onAccept && onAccept();
        } else if (action === 'later') {
            hideUpdateBanner();
            onDismiss && onDismiss();
        }
    });

    document.body.appendChild(banner);
}

export function hideUpdateBanner() {
    if (banner) {
        banner.remove();
        banner = null;
    }
}
