// js/main.js — ponto de entrada do app (dados 100% locais em IndexedDB)
import './money-input.js';
import { setMoneyCurrency } from './money-input.js';
import { initUI, navigateTo } from './ui.js';
import { openDatabase, onDatabaseEvent, requestPersistentStorage, DatabaseTooNewError } from './db/database.js';
import { fetchAllData, calculateAllBalances, getProfile, updateProfile, importBackup, validateBackup } from './db/repository.js';
import { loadDashboardData } from './dashboard.js';
import { initTransactions, loadTransactionsData, loadAccountsData } from './transactions.js';
import { initCards, loadCardsData } from './cards.js';
import { initPayables, loadPayablesData, updatePayablesBadge } from './payables.js';
import { initCategories, loadCategoriesData } from './categories.js';
import { loadReportsData } from './reports.js';
import { initProfile, applyProfileToUI } from './profile.js';
import { initTools } from './tools.js';
import { initBudgetsAndGoals, loadBudgetsData } from './budgets-goals.js';
import { initGoals, loadGoalsData } from './goals.js';

// --- Estado Global da Aplicação ---
// Os arrays são mantidos SEMPRE os mesmos objetos (esvaziados e preenchidos de novo),
// porque os módulos guardam referência a eles.
const AppState = {
    profile: null,
    accounts: [],
    transactions: [],
    budgets: [],
    goals: [],
    cardPayments: [],
    goalContributions: [],
    categories: [],
    currency: 'BRL',
};

function replaceContents(target, items) {
    target.splice(0, target.length, ...items);
}

// --- Ponto de Entrada ---
document.addEventListener('DOMContentLoaded', () => {
    // Gráficos com a mesma fonte do resto do app (o padrão do Chart.js é Helvetica)
    if (window.Chart) Chart.defaults.font.family = "'Poppins', sans-serif";
    start();
});

async function start() {
    try {
        await openDatabase();
    } catch (error) {
        showFatal(error);
        return;
    }

    // Pede ao iOS/Safari para não despejar os dados (não é garantido, por isso existe o backup).
    requestPersistentStorage();

    // Outra aba/versão pediu para atualizar o banco: recarrega para reabrir limpo.
    onDatabaseEvent((type) => {
        if (type === 'versionchange') window.location.reload();
    });

    const profile = await getProfile();
    if (profile._exists && profile.name) {
        startApp(profile);
    } else {
        showWelcome();
    }
}

// --- Primeiro acesso ---
function showWelcome() {
    document.getElementById('loader').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    document.getElementById('main-content').classList.add('hidden');
    document.getElementById('auth-container').classList.remove('hidden');

    const error = document.getElementById('welcome-error');

    document.getElementById('welcome-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('welcome-name').value.trim();
        if (!name) return;
        const profile = await updateProfile({ name });
        startApp(profile);
    });

    const fileInput = document.getElementById('welcome-restore-input');
    document.getElementById('welcome-restore-link').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
        const file = fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        try {
            const backup = JSON.parse(await file.text());
            validateBackup(backup);
            await importBackup(backup);
            startApp(await getProfile());
        } catch (err) {
            error.textContent = err.message || 'Arquivo de backup inválido.';
        }
    });
}

// --- App principal ---
async function startApp(profile) {
    AppState.profile = profile;
    AppState.currency = profile.currency || 'BRL';
    setMoneyCurrency(AppState.currency);

    document.getElementById('loader').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    document.getElementById('main-content').classList.remove('hidden');
    document.getElementById('auth-container').classList.add('hidden');

    await refreshAllData();

    initCategories(AppState.categories, AppState.transactions, AppState.budgets, refreshAllData);
    initUI(profile, loadPageData);
    initTransactions(profile, AppState.accounts, AppState.transactions, refreshAllData);
    initCards(AppState.accounts, AppState.transactions, AppState.cardPayments, refreshAllData);
    initPayables(AppState.accounts, AppState.transactions, AppState.cardPayments, refreshAllData);
    initProfile(profile, {
        onCurrencyChange: (currency) => {
            AppState.currency = currency;
            setMoneyCurrency(currency);
            refreshAllData();
        },
        onDataReplaced: async () => {
            AppState.profile = await getProfile();
            AppState.currency = AppState.profile.currency || 'BRL';
            setMoneyCurrency(AppState.currency);
            applyProfileToUI(AppState.profile);
            await refreshAllData();
        },
    });
    initTools(AppState.transactions);
    initBudgetsAndGoals(profile, AppState.accounts, refreshAllData);
    initGoals(AppState.goals, AppState.accounts, AppState.goalContributions, refreshAllData);

    navigateTo(localStorage.getItem('lastVisitedPage') || 'dashboard');
}

/** Lê tudo do IndexedDB e atualiza o estado global. */
async function refreshAllData() {
    const data = await fetchAllData();
    replaceContents(AppState.transactions, data.userTransactions || []);
    replaceContents(AppState.accounts, data.userAccounts || []);
    replaceContents(AppState.budgets, data.userBudgets || []);
    replaceContents(AppState.goals, data.userGoals || []);
    replaceContents(AppState.cardPayments, data.userCardPayments || []);
    replaceContents(AppState.goalContributions, data.userGoalContributions || []);
    replaceContents(AppState.categories, data.userCategories || []);

    calculateAllBalances(AppState.accounts, AppState.transactions, AppState.cardPayments, AppState.goalContributions);
    updatePayablesBadge(AppState.accounts, AppState.transactions, AppState.cardPayments);

    const activePageId = document.querySelector('.page:not(.hidden)')?.id;
    if (activePageId) loadPageData(activePageId.replace('-page', ''));
}

function loadPageData(pageName) {
    switch (pageName) {
        case 'dashboard':
            loadDashboardData(AppState.accounts, AppState.transactions, AppState.budgets, AppState.currency, AppState.cardPayments);
            break;
        case 'transactions':
            loadTransactionsData(AppState.transactions, AppState.accounts, AppState.currency);
            break;
        case 'accounts':
            loadAccountsData(AppState.accounts, AppState.currency);
            break;
        case 'cards':
            loadCardsData(AppState.accounts, AppState.transactions, AppState.cardPayments, AppState.currency);
            break;
        case 'budgets':
            loadBudgetsData(AppState.budgets, AppState.transactions, AppState.currency);
            break;
        case 'goals':
            loadGoalsData(AppState.goals, AppState.accounts, AppState.goalContributions, AppState.currency);
            break;
        case 'reports':
            loadReportsData(AppState.transactions, AppState.accounts, AppState.currency, AppState.cardPayments);
            break;
        case 'categories':
            loadCategoriesData(AppState.categories, AppState.transactions, AppState.budgets);
            break;
        case 'payables':
            loadPayablesData(AppState.accounts, AppState.transactions, AppState.cardPayments, AppState.currency);
            break;
    }
}

// --- Erro fatal (nunca apaga nada; só informa) ---
function showFatal(error) {
    console.error('[app] Falha ao abrir o banco de dados:', error);
    const loader = document.getElementById('loader');
    const tooNew = error instanceof DatabaseTooNewError;
    loader.classList.remove('hidden');
    loader.innerHTML = `
        <div style="max-width:340px;margin:auto;padding:24px;text-align:center;font-family:system-ui,sans-serif">
            <h2>Não foi possível abrir seus dados</h2>
            <p>${tooNew
                ? 'Seus dados foram criados por uma versão mais nova do Gafin. Feche o app por completo e abra de novo para atualizar.'
                : 'Feche o app por completo e abra de novo. Seus dados não foram apagados.'}</p>
            <p style="color:#64748b;font-size:.85rem">${String(error && error.message || error)}</p>
        </div>`;
}
