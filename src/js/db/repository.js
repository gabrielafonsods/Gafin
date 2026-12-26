// js/db/repository.js
// Camada de dados local (IndexedDB). Mantém a mesma "forma" do antigo
// firestore.js para que o restante do app mude o mínimo possível.
import { withTransaction, reqToPromise } from './database.js';
import { LATEST_VERSION, upgradeAccountRecordV2 } from './migrations.js';
import { Timestamp } from './timestamp.js';
import { toCents, fromCents, round2 } from '../money.js';
import { deriveCategories } from './category-seed.js';

const DEFAULT_PROFILE = {
    key: 'profile',
    name: '',
    currency: 'BRL',
    photo: null,          // data URL (já reduzida) ou null
    hasCompletedTour: false,
};

// ---------- helpers de (de)serialização ----------

function newId() {
    if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/** Objeto da UI -> registro do banco (Timestamp vira número). */
// Campos em reais: sempre gravados com 2 casas (nada de 0,30000000000000004 no banco)
const MONEY_FIELDS = ['amount', 'initialBalance', 'creditLimit', 'targetAmount', 'currentAmount', 'paceStartAmount', 'originalAmount'];

function serialize(data) {
    const out = { ...data };
    MONEY_FIELDS.forEach((field) => {
        if (typeof out[field] === 'number' && Number.isFinite(out[field])) out[field] = round2(out[field]);
    });
    if (out.date instanceof Timestamp) out.date = out.date.toMillis();
    else if (out.date instanceof Date) out.date = out.date.getTime();
    return out;
}

/** Registro do banco -> objeto da UI (número vira Timestamp). */
function hydrate(row) {
    if (row && typeof row.date === 'number') return { ...row, date: Timestamp.fromMillis(row.date) };
    return row;
}

// ---------- leitura ----------

export async function fetchAllData() {
    return withTransaction(['accounts', 'transactions', 'budgets', 'goals', 'cardPayments', 'goalContributions', 'categories'], 'readonly', async (tx) => {
        const [accounts, transactions, budgets, goals, cardPayments, goalContributions, categories] = await Promise.all([
            reqToPromise(tx.objectStore('accounts').getAll()),
            reqToPromise(tx.objectStore('transactions').getAll()),
            reqToPromise(tx.objectStore('budgets').getAll()),
            reqToPromise(tx.objectStore('goals').getAll()),
            reqToPromise(tx.objectStore('cardPayments').getAll()),
            reqToPromise(tx.objectStore('goalContributions').getAll()),
            reqToPromise(tx.objectStore('categories').getAll()),
        ]);
        return {
            userAccounts: accounts,
            userTransactions: transactions.map(hydrate),
            userBudgets: budgets,
            userGoals: goals,
            userCardPayments: cardPayments.map(hydrate),
            userGoalContributions: goalContributions.map(hydrate),
            userCategories: categories,
        };
    });
}

// ---------- escrita genérica ----------

async function saveRecord(storeName, data, docId) {
    return withTransaction([storeName], 'readwrite', async (tx) => {
        const store = tx.objectStore(storeName);
        if (docId) {
            // update: mescla com o registro existente (como o update() do Firestore)
            const existing = await reqToPromise(store.get(docId));
            if (!existing) throw new Error(`Registro ${docId} não encontrado em ${storeName}`);
            const merged = { ...existing, ...serialize(data), id: docId, updatedAt: Date.now() };
            await reqToPromise(store.put(merged));
            return docId;
        }
        const id = newId();
        await reqToPromise(store.add({ ...serialize(data), id, createdAt: Date.now() }));
        return id;
    });
}

async function deleteRecord(storeName, docId) {
    return withTransaction([storeName], 'readwrite', (tx) =>
        reqToPromise(tx.objectStore(storeName).delete(docId)));
}

export const saveTransaction = (data, docId) => saveRecord('transactions', data, docId);
export const saveAccount = (data, docId) => saveRecord('accounts', data, docId);
export const saveBudget = (data, docId) => saveRecord('budgets', data, docId);
export const saveGoal = (data, docId) => saveRecord('goals', data, docId);

export const deleteTransaction = (docId) => deleteRecord('transactions', docId);
export const deleteBudget = (docId) => deleteRecord('budgets', docId);
/** Exclui o objetivo e seus aportes (o dinheiro que saiu de contas volta para o saldo delas). */
export async function deleteGoal(goalId) {
    return withTransaction(['goals', 'goalContributions'], 'readwrite', async (tx) => {
        const store = tx.objectStore('goalContributions');
        const keys = await reqToPromise(store.index('goalId').getAllKeys(goalId));
        keys.forEach((key) => store.delete(key));
        tx.objectStore('goals').delete(goalId);
    });
}

// ---------- categorias ----------

export const saveCategory = (data, docId) => saveRecord('categories', data, docId);

/**
 * Salva a categoria; se o nome mudou, atualiza (na mesma transação) todos os
 * lançamentos e orçamentos que usavam o nome antigo. Devolve quantos foram ajustados.
 */
export async function updateCategory(categoryId, patch) {
    return withTransaction(['categories', 'transactions', 'budgets'], 'readwrite', async (tx) => {
        const store = tx.objectStore('categories');
        const existing = await reqToPromise(store.get(categoryId));
        if (!existing) throw new Error('Categoria não encontrada');
        await reqToPromise(store.put({ ...existing, ...patch, id: categoryId, updatedAt: Date.now() }));

        let moved = 0;
        if (patch.name && patch.name !== existing.name) {
            moved = await renameUsage(tx, existing.name, patch.name);
        }
        return moved;
    });
}

/** Exclui a categoria; os lançamentos/orçamentos dela passam para `moveToName` (ou ficam como estão se null). */
export async function deleteCategory(categoryId, moveToName = null) {
    return withTransaction(['categories', 'transactions', 'budgets'], 'readwrite', async (tx) => {
        const store = tx.objectStore('categories');
        const existing = await reqToPromise(store.get(categoryId));
        if (!existing) return 0;
        let moved = 0;
        if (moveToName) moved = await renameUsage(tx, existing.name, moveToName);
        store.delete(categoryId);
        return moved;
    });
}

async function renameUsage(tx, fromName, toName) {
    let count = 0;
    const txStore = tx.objectStore('transactions');
    const keys = await reqToPromise(txStore.index('category').getAllKeys(fromName));
    for (const key of keys) {
        const row = await reqToPromise(txStore.get(key));
        if (row) { txStore.put({ ...row, category: toName }); count++; }
    }
    const budgetStore = tx.objectStore('budgets');
    const budgets = await reqToPromise(budgetStore.getAll());
    budgets.filter((b) => b.category === fromName).forEach((b) => { budgetStore.put({ ...b, category: toName }); count++; });
    return count;
}

export const saveGoalContribution = (data, docId) => saveRecord('goalContributions', data, docId);
export const deleteGoalContribution = (docId) => deleteRecord('goalContributions', docId);

// ---------- cartões de crédito ----------

export const saveCardPayment = (data, docId) => saveRecord('cardPayments', data, docId);
export const deleteCardPayment = (docId) => deleteRecord('cardPayments', docId);

/** Grava várias transações de uma vez (todas ou nenhuma). Ex.: as parcelas de uma compra. */
export async function addTransactionsBatch(rows) {
    return withTransaction(['transactions'], 'readwrite', (tx) => {
        const store = tx.objectStore('transactions');
        const now = Date.now();
        return rows.map((row) => {
            const id = newId();
            store.add({ ...serialize(row), id, createdAt: now });
            return id;
        });
    });
}

/** Aplica o mesmo ajuste (ex.: nova descrição/categoria) a várias transações, atomicamente. */
export async function updateTransactionsBatch(ids, patch) {
    return withTransaction(['transactions'], 'readwrite', async (tx) => {
        const store = tx.objectStore('transactions');
        for (const id of ids) {
            const existing = await reqToPromise(store.get(id));
            if (existing) store.put({ ...existing, ...serialize(patch), id, updatedAt: Date.now() });
        }
    });
}

export async function deleteTransactionsBatch(ids) {
    return withTransaction(['transactions'], 'readwrite', (tx) => {
        const store = tx.objectStore('transactions');
        ids.forEach((id) => store.delete(id));
    });
}

/**
 * Exclui a conta/cartão e, na mesma transação, o que depende dela:
 *  - suas transações e (se for cartão) seus pagamentos de fatura;
 *  - metas vinculadas ficam sem vínculo e aportes que saíram da conta perdem a origem (valem no objetivo);
 *  - pagamentos de fatura que saíram desta conta continuam valendo para a fatura,
 *    só perdem o vínculo com a conta (guardamos o nome para o histórico).
 */
export async function deleteAccount(accountId) {
    return withTransaction(['accounts', 'transactions', 'goals', 'cardPayments', 'goalContributions'], 'readwrite', async (tx) => {
        const accountsStore = tx.objectStore('accounts');
        const account = await reqToPromise(accountsStore.get(accountId));

        const txStore = tx.objectStore('transactions');

        // Transferências que envolvem esta conta viram entrada/saída na OUTRA ponta, para o saldo
        // das outras contas não mudar ao excluir esta. Ficam marcadas (fromTransfer) e NÃO contam
        // como receita/despesa do mês nos relatórios: nunca foram renda nem gasto.
        if (account && account.type !== 'cartao_credito') {
            const allTransfers = (await reqToPromise(txStore.getAll())).filter((t) => t.type === 'transferencia');
            for (const t of allTransfers) {
                if (t.accountId === accountId && t.toAccountId && t.toAccountId !== accountId) {
                    txStore.put({ ...t, type: 'receita', fromTransfer: true, accountId: t.toAccountId, toAccountId: null, toAccountName: null, category: 'Transferência', description: `${t.description} (de ${account.name})` });
                } else if (t.toAccountId === accountId && t.accountId !== accountId) {
                    txStore.put({ ...t, type: 'despesa', fromTransfer: true, toAccountId: null, toAccountName: null, category: 'Transferência', description: `${t.description} (para ${account.name})` });
                }
            }
        }

        const keys = await reqToPromise(txStore.index('accountId').getAllKeys(accountId));
        keys.forEach((key) => txStore.delete(key));

        const goalsStore = tx.objectStore('goals');
        const goals = await reqToPromise(goalsStore.getAll());
        goals.filter((g) => g.linkedAccountId === accountId)
            .forEach((g) => goalsStore.put({ ...g, linkedAccountId: null }));

        const paymentsStore = tx.objectStore('cardPayments');
        const payments = await reqToPromise(paymentsStore.getAll());
        if (account && account.type === 'cartao_credito') {
            payments.filter((p) => p.cardId === accountId).forEach((p) => paymentsStore.delete(p.id));
        } else {
            payments.filter((p) => p.fromAccountId === accountId)
                .forEach((p) => paymentsStore.put({ ...p, fromAccountId: null }));
        }

        const contribStore = tx.objectStore('goalContributions');
        const contributions = await reqToPromise(contribStore.getAll());
        contributions.filter((c) => c.accountId === accountId)
            .forEach((c) => contribStore.put({ ...c, accountId: null }));

        accountsStore.delete(accountId);
    });
}

// ---------- perfil / preferências ----------

export async function getProfile() {
    return withTransaction(['settings'], 'readonly', async (tx) => {
        const row = await reqToPromise(tx.objectStore('settings').get('profile'));
        return { ...DEFAULT_PROFILE, ...(row || {}), _exists: !!row };
    });
}

export async function updateProfile(patch) {
    return withTransaction(['settings'], 'readwrite', async (tx) => {
        const store = tx.objectStore('settings');
        const existing = (await reqToPromise(store.get('profile'))) || DEFAULT_PROFILE;
        const next = { ...existing, ...patch, key: 'profile' };
        await reqToPromise(store.put(next));
        return next;
    });
}

// ---------- saldos (lógica original, sem alterações) ----------

/**
 * Saldo atual de cada conta, calculado do zero a cada vez e SEMPRE em centavos.
 *  - receita soma, despesa subtrai (só se já paga: conta pendente não mexe no saldo);
 *  - transferência tira da conta de origem e põe na de destino (não é receita nem despesa);
 *    transferências antigas, sem conta de destino, continuam sem efeito (precisam ser editadas);
 *  - pagamento de fatura e aporte em objetivo saem da conta escolhida (retirada de objetivo devolve);
 *  - cartão de crédito não tem saldo (o que vale é a fatura).
 */
export function calculateAllBalances(userAccounts, userTransactions, cardPayments = [], goalContributions = []) {
    const balances = new Map();
    userAccounts.forEach((account) => {
        if (account.type !== 'cartao_credito') balances.set(account.id, toCents(account.initialBalance || 0));
    });
    const add = (accountId, cents) => {
        if (balances.has(accountId)) balances.set(accountId, balances.get(accountId) + cents);
    };

    userTransactions.forEach((t) => {
        if (t.isPaid === false) return;
        const cents = toCents(t.amount);
        if (t.type === 'receita') add(t.accountId, cents);
        else if (t.type === 'despesa') add(t.accountId, -cents);
        else if (t.type === 'transferencia' && t.toAccountId && balances.has(t.accountId) && balances.has(t.toAccountId)) {   // só vale com as duas pontas existentes: nunca "some" dinheiro
            add(t.accountId, -cents);
            add(t.toAccountId, cents);
        }
    });
    cardPayments.forEach((p) => add(p.fromAccountId, -toCents(p.amount)));
    goalContributions.forEach((c) => add(c.accountId, -toCents(c.amount)));

    userAccounts.forEach((account) => {
        account.currentBalance = balances.has(account.id) ? fromCents(balances.get(account.id)) : 0;
    });
    return userAccounts;
}

// ---------- backup / restauração ----------

const BACKUP_FORMAT = 'gafin-backup';
const DATA_STORES = ['accounts', 'transactions', 'budgets', 'goals', 'settings', 'cardPayments', 'goalContributions', 'categories'];
// Stores que já existiam em cada versão do schema (backup antigo não tem as novas).
const STORES_BY_SCHEMA = {
    1: ['accounts', 'transactions', 'budgets', 'goals', 'settings'],
    2: ['accounts', 'transactions', 'budgets', 'goals', 'settings', 'cardPayments'],
    3: ['accounts', 'transactions', 'budgets', 'goals', 'settings', 'cardPayments', 'goalContributions'],
    4: DATA_STORES,
};
const storesForSchema = (version) => STORES_BY_SCHEMA[version] || DATA_STORES;

export async function exportBackup() {
    const data = await withTransaction(DATA_STORES, 'readonly', async (tx) => {
        const result = {};
        for (const name of DATA_STORES) {
            result[name] = await reqToPromise(tx.objectStore(name).getAll());
        }
        return result;
    });
    return {
        format: BACKUP_FORMAT,
        schemaVersion: LATEST_VERSION,
        exportedAt: new Date().toISOString(),
        data,
    };
}

/** Valida o arquivo ANTES de tocar em qualquer dado. */
export function validateBackup(backup) {
    if (!backup || backup.format !== BACKUP_FORMAT || typeof backup.data !== 'object') {
        throw new Error('Arquivo inválido: não é um backup do Gafin.');
    }
    if (typeof backup.schemaVersion !== 'number' || backup.schemaVersion > LATEST_VERSION) {
        throw new Error('Este backup foi criado por uma versão mais nova do Gafin. Atualize o app primeiro.');
    }
    for (const name of storesForSchema(backup.schemaVersion)) {
        if (!Array.isArray(backup.data[name])) throw new Error(`Backup incompleto (faltando "${name}").`);
    }
    return true;
}

/** Substitui todos os dados pelo conteúdo do backup, numa única transação (tudo ou nada). */
export async function importBackup(backup) {
    validateBackup(backup);
    // Backups de schemas antigos são convertidos aqui antes de gravar.
    const data = { ...backup.data };
    if (backup.schemaVersion < 2) data.accounts = data.accounts.map(upgradeAccountRecordV2);
    // Backups sem categorias: monta a lista a partir do que os lançamentos já usam
    if (backup.schemaVersion < 4) data.categories = deriveCategories({ transactions: data.transactions, budgets: data.budgets });
    return withTransaction(DATA_STORES, 'readwrite', async (tx) => {
        for (const name of DATA_STORES) {
            const store = tx.objectStore(name);
            store.clear();
            (data[name] || []).forEach((row) => store.put(row));
        }
    });
}

/** Apaga TODOS os dados. Só deve ser chamado por ação explícita e confirmada do usuário. */
export async function deleteAllUserData() {
    return withTransaction(DATA_STORES, 'readwrite', async (tx) => {
        DATA_STORES.forEach((name) => tx.objectStore(name).clear());
        // O app precisa das categorias padrão para os formulários funcionarem
        deriveCategories().forEach((record) => tx.objectStore('categories').put(record));
    });
}
