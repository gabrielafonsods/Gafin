// js/ui.js
// CORREÇÃO: Arquivo refatorado para corrigir navegação, modais e menu mobile.

// --- Estado e Callbacks do Módulo ---
let currentUser = null;
let pageLoaderCallback = null;

// --- Elementos do DOM ---
const sidebar = document.querySelector('.sidebar');
const sidebarOverlay = document.getElementById('sidebar-overlay');
const pages = document.querySelectorAll('.page');
const navLinks = document.querySelectorAll('.nav-link');
const authContainer = document.getElementById('auth-container');
const appContainer = document.getElementById('app-container');

// --- Funções Exportadas ---

/**
 * Exibe uma mensagem temporária em um elemento da UI.
 * @param {string} elementId - O ID do elemento onde a mensagem será exibida.
 * @param {string} message - A mensagem a ser exibida.
 * @param {string} type - O tipo de mensagem ('success', 'error', 'info').
 */
export function showMessage(elementId, message, type = 'info') {
    const messageElement = document.getElementById(elementId);
    if (messageElement) {
        messageElement.textContent = message;
        messageElement.className = `message ${type}`; // Reset classes and apply new one
        messageElement.classList.remove('hidden');

        // Esconde a mensagem após 5 segundos
        setTimeout(() => {
            messageElement.classList.add('hidden');
        }, 5000);
    }
}

/**
 * Exibe uma notificação toast (popup) que desaparece automaticamente.
 * @param {string} title - Título da notificação.
 * @param {string} message - Mensagem da notificação.
 * @param {string} type - Tipo: 'success', 'error', 'warning', 'info'.
 * @param {number} duration - Duração em ms (padrão: 4000).
 */
export function showToast(title, message, type = 'success', duration = 4000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const icons = {
        success: 'fas fa-check-circle',
        error: 'fas fa-times-circle',
        warning: 'fas fa-exclamation-triangle',
        info: 'fas fa-info-circle'
    };

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
        <i class="toast-icon ${icons[type] || icons.info}"></i>
        <div class="toast-content">
            <div class="toast-title">${title}</div>
            <div class="toast-message">${message}</div>
        </div>
        <button class="toast-close"><i class="fas fa-times"></i></button>
    `;

    // Botão de fechar
    toast.querySelector('.toast-close').addEventListener('click', () => {
        removeToast(toast);
    });

    container.appendChild(toast);

    // Auto-remove após duration
    setTimeout(() => {
        removeToast(toast);
    }, duration);
}

function removeToast(toast) {
    if (!toast || toast.classList.contains('toast-exit')) return;
    toast.classList.add('toast-exit');
    setTimeout(() => {
        toast.remove();
    }, 300);
}

/**
 * Inicializa a UI principal da aplicação após o login.
 * @param {object} user - Perfil local do usuário.
 * @param {function} loaderCallback - A função a ser chamada para carregar dados da página.
 */
export function initUI(user, loaderCallback) {
    currentUser = user;
    pageLoaderCallback = loaderCallback;

    // Mostra o app e esconde a tela de autenticação
    if (authContainer) authContainer.classList.add('hidden');
    if (appContainer) appContainer.classList.remove('hidden');

    setupMobileMenu();
    setupNavigation();
    setupModalClosers();
    setupTour();
}

/**
 * Abre um modal específico.
 * @param {string} modalId - O ID do modal a ser aberto.
 */
export function openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.remove('hidden');
        modal.classList.add('active');
        document.body.classList.add('modal-open');
    }
}

/**
 * Fecha um modal específico.
 * @param {string} modalId - O ID do modal a ser fechado.
 */
export function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
        modal.classList.add('hidden');
        modal.classList.remove('active');
        document.body.classList.remove('modal-open');
    }
}

/**
 * CORREÇÃO: A função 'showPage' foi renomeada para 'navigateTo' e exportada conforme solicitado.
 * Esta função agora é o ponto central para a navegação de páginas.
 * @param {string} pageId - O ID da página a ser exibida (ex: 'dashboard').
 */
export function navigateTo(pageId) {
    const targetPageId = `${pageId}-page`;
    pages.forEach(page => {
        // Adiciona 'hidden' se não for a página de destino, remove se for.
        page.classList.toggle('hidden', page.id !== targetPageId);
    });

    navLinks.forEach(link => {
        link.classList.toggle('active', link.getAttribute('data-page') === pageId);
    });

    // CORREÇÃO: Atualiza o título do header com o nome da página atual
    const pageTitles = {
        'dashboard': 'Dashboard',
        'transactions': 'Transações',
        'accounts': 'Contas',
        'cards': 'Cartões',
        'budgets': 'Orçamentos',
        'categories': 'Categorias',
        'goals': 'Objetivos',
        'reports': 'Relatórios',
        'tools': 'Ferramentas',
        'profile': 'Perfil',
        'payables': 'Contas a Pagar'
    };
    const headerTitle = document.getElementById('current-page-title');
    if (headerTitle) {
        headerTitle.textContent = pageTitles[pageId] || 'Gafin';
    }

    // Salva a última página visitada
    localStorage.setItem('lastVisitedPage', pageId);

    // Fecha a sidebar automaticamente ao navegar em modo mobile
    const closeMenu = () => {
        if (sidebar) sidebar.classList.remove('open');
        if (sidebarOverlay) sidebarOverlay.classList.remove('open');
    };
    if (sidebar && sidebar.classList.contains('open')) {
        closeMenu();
    }

    // Carrega os dados da página, se necessário
    if (pageLoaderCallback) {
        pageLoaderCallback(pageId, currentUser);
    }
}

// --- Funções Internas ---

/**
 * CORREÇÃO: A lógica do menu mobile foi refeita para ser mais robusta.
 * Usa funções explícitas de abrir/fechar em vez de 'toggle' para evitar inconsistências de estado.
 */
function setupMobileMenu() {
    const menuToggle = document.getElementById('menu-toggle-btn'); // CORREÇÃO: ID correto

    const openMenu = () => {
        if (sidebar) sidebar.classList.add('open');
        if (sidebarOverlay) sidebarOverlay.classList.add('open');
    };

    const closeMenu = () => {
        if (sidebar) sidebar.classList.remove('open');
        if (sidebarOverlay) sidebarOverlay.classList.remove('open');
    };

    if (menuToggle) {
        menuToggle.addEventListener('click', (e) => {
            e.stopPropagation();
            if (sidebar && sidebar.classList.contains('open')) {
                closeMenu();
            } else {
                openMenu();
            }
        });
    }

    if (sidebarOverlay) {
        // Clicar no overlay sempre fecha o menu.
        sidebarOverlay.addEventListener('click', closeMenu);
    }

    // Botão "X" dentro do menu (celular)
    document.getElementById('sidebar-close-btn')?.addEventListener('click', closeMenu);

    // Mantém o estado "aberto/fechado" acessível, qualquer que seja o jeito de abrir/fechar o menu
    if (sidebar && menuToggle) {
        const sync = () => {
            const open = sidebar.classList.contains('open');
            menuToggle.setAttribute('aria-expanded', String(open));
            document.body.classList.toggle('menu-open', open);   // esconde o botão "+" enquanto o menu está aberto
        };
        new MutationObserver(sync).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
    }
}

/**
 * Configura os links de navegação principal.
 */
function setupNavigation() {
    navLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            e.preventDefault();
            const pageId = link.getAttribute('data-page');
            if (pageId) {
                // CORREÇÃO: Chama a função 'navigateTo' renomeada.
                navigateTo(pageId);
            }
        });
    });
}

/**
 * CORREÇÃO: A lógica para fechar modais foi melhorada.
 * Agora, usa delegação de eventos no 'document' para garantir que todos os modais,
 * mesmo os criados dinamicamente, possam ser fechados de forma confiável.
 */
function setupModalClosers() {
    document.addEventListener('click', (e) => {
        const target = e.target;
        // Fecha o modal se o clique for no overlay (modal-container) ou no botão de fechar.
        if (target.classList.contains('modal-container') || target.closest('.modal-close-btn')) {
            const modal = target.closest('.modal-container');
            if (modal && modal.id) {
                closeModal(modal.id);
            }
        }
    });
}

function setupTour() {
    // Lógica do tour (se houver) pode ser mantida ou adicionada aqui.
    // Exemplo: verificar se o usuário precisa ver o tour e iniciá-lo.
}
