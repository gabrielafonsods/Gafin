// js/db/repository.js
// Camada de dados local (IndexedDB). Mantém a mesma "forma" do antigo
// firestore.js para que o restante do app mude o mínimo possível.
import { withTransaction, reqToPromise } from './database.js';
import { LATEST_VERSION } from './migrations.js';
import { Timestamp } from './timestamp.js';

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
function serialize(data) {
    const out = { ...data };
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
    return withTransaction(['accounts', 'transactions', 'budgets', 'goals'], 'readonly', async (tx) => {
        const [accounts, transactions, budgets, goals] = await Promise.all([
            reqToPromise(tx.objectStore('accounts').getAll()),
            reqToPromise(tx.objectStore('transactions').getAll()),
            reqToPromise(tx.objectStore('budgets').getAll()),
            reqToPromise(tx.objectStore('goals').getAll()),
        ]);
        return {
            userAccounts: accounts,
            userTransactions: transactions.map(hydrate),
            userBudgets: budgets,
            userGoals: goals,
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
export const deleteGoal = (docId) => deleteRecord('goals', docId);

/** Exclui a conta e, na mesma transação, suas transações (e desvincula metas). */
export async function deleteAccount(accountId) {
    return withTransaction(['accounts', 'transactions', 'goals'], 'readwrite', async (tx) => {
        const txStore = tx.objectStore('transactions');
        const keys = await reqToPromise(txStore.index('accountId').getAllKeys(accountId));
        keys.forEach((key) => txStore.delete(key));

        const goalsStore = tx.objectStore('goals');
        const goals = await reqToPromise(goalsStore.getAll());
        goals.filter((g) => g.linkedAccountId === accountId)
            .forEach((g) => goalsStore.put({ ...g, linkedAccountId: null }));

        tx.objectStore('accounts').delete(accountId);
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

export function calculateAllBalances(userAccounts, userTransactions) {
    userAccounts.forEach((account) => {
        if (account.type === 'cartao_credito') {
            account.currentBalance = 0;
        } else {
            let currentBalance = account.initialBalance || 0;
            userTransactions
                .filter((t) => t.accountId === account.id)
                .forEach((t) => {
                    if (t.type === 'receita') currentBalance += t.amount;
                    else if (t.type === 'despesa') currentBalance -= t.amount;
                });
            account.currentBalance = currentBalance;
        }
    });
    return userAccounts;
}

// ---------- backup / restauração ----------

const BACKUP_FORMAT = 'gafin-backup';
const DATA_STORES = ['accounts', 'transactions', 'budgets', 'goals', 'settings'];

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
    for (const name of DATA_STORES) {
        if (!Array.isArray(backup.data[name])) throw new Error(`Backup incompleto (faltando "${name}").`);
    }
    return true;
}

/** Substitui todos os dados pelo conteúdo do backup, numa única transação (tudo ou nada). */
export async function importBackup(backup) {
    validateBackup(backup);
    // Importante: se algum dia houver backups de schemas antigos, converta aqui
    // (backup.schemaVersion < LATEST_VERSION) antes de gravar.
    return withTransaction(DATA_STORES, 'readwrite', async (tx) => {
        for (const name of DATA_STORES) {
            const store = tx.objectStore(name);
            store.clear();
            backup.data[name].forEach((row) => store.put(row));
        }
    });
}

/** Apaga TODOS os dados. Só deve ser chamado por ação explícita e confirmada do usuário. */
export async function deleteAllUserData() {
    return withTransaction(DATA_STORES, 'readwrite', async (tx) => {
        DATA_STORES.forEach((name) => tx.objectStore(name).clear());
    });
}
