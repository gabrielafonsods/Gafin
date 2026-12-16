// js/db/migrations.js
// =============================================================================
// MIGRATIONS DO INDEXEDDB
// =============================================================================
// REGRAS (não quebre estas regras, elas protegem os dados do usuário):
//
//  1. O nome do banco (DB_NAME) NUNCA muda.
//  2. A versão do banco = número da última migration. Para mudar a estrutura,
//     ADICIONE uma migration nova no FINAL da lista. Nunca edite nem reordene
//     migrations antigas (usuários já passaram por elas).
//  3. NUNCA apague object stores que têm dados e nunca chame deleteDatabase
//     aqui. Se precisar mudar o formato de um dado, leia com cursor e regrave.
//  4. Toda migration roda dentro da transação "versionchange": se der erro,
//     o navegador desfaz TUDO e o banco continua na versão anterior, intacto.
//  5. Dentro de `up` só use requisições do IndexedDB (cursor/get/put). Não use
//     `await` em outras coisas (fetch, setTimeout...), senão a transação fecha.
//
// EXEMPLO de uma futura migration v2 (adiciona campo + índice):
//
//   {
//     version: 2,
//     name: 'transactions: adiciona campo "tags" e índice por tipo',
//     up(db, tx) {
//       const store = tx.objectStore('transactions');
//       if (!store.indexNames.contains('type')) store.createIndex('type', 'type');
//       store.openCursor().onsuccess = (e) => {
//         const cursor = e.target.result;
//         if (!cursor) return;
//         const row = cursor.value;
//         if (!Array.isArray(row.tags)) { row.tags = []; cursor.update(row); }
//         cursor.continue();
//       };
//     },
//   },
// =============================================================================

import { deriveCategories } from './category-seed.js';

export const DB_NAME = 'gafin';

/**
 * v2: cartões usam creditLimit/closingDay/dueDay. Converte os nomes antigos
 * (limit/closeDay) do esqueleto original. Usada na migration e na importação
 * de backups feitos na v1.
 */
export function upgradeAccountRecordV2(row) {
    if (row.type !== 'cartao_credito') return row;
    const next = { ...row };
    if (next.creditLimit === undefined && next.limit !== undefined) next.creditLimit = Number(next.limit) || 0;
    if (next.closingDay === undefined && next.closeDay !== undefined) next.closingDay = Number(next.closeDay) || null;
    delete next.limit;
    delete next.closeDay;
    return next;
}

export const MIGRATIONS = [
    {
        version: 1,
        name: 'estrutura inicial',
        up(db) {
            const accounts = db.createObjectStore('accounts', { keyPath: 'id' });
            accounts.createIndex('type', 'type');

            const transactions = db.createObjectStore('transactions', { keyPath: 'id' });
            transactions.createIndex('date', 'date');
            transactions.createIndex('accountId', 'accountId');
            transactions.createIndex('category', 'category');

            db.createObjectStore('budgets', { keyPath: 'id' });
            db.createObjectStore('goals', { keyPath: 'id' });

            // Perfil e preferências (chave única 'profile')
            db.createObjectStore('settings', { keyPath: 'key' });

            // Metadados técnicos (histórico de migrations, datas de criação)
            db.createObjectStore('meta', { keyPath: 'key' });
        },
    },
    {
        version: 2,
        name: 'cartões de crédito: pagamentos de fatura e campos novos',
        up(db, tx) {
            const payments = db.createObjectStore('cardPayments', { keyPath: 'id' });
            payments.createIndex('cardId', 'cardId');

            // Converte cartões criados com os nomes antigos de campos (sem perder nada)
            tx.objectStore('accounts').openCursor().onsuccess = (event) => {
                const cursor = event.target.result;
                if (!cursor) return;
                const next = upgradeAccountRecordV2(cursor.value);
                if (next !== cursor.value) cursor.update(next);
                cursor.continue();
            };
        },
    },
    {
        version: 3,
        name: 'objetivos: aportes e retiradas',
        up(db) {
            const contributions = db.createObjectStore('goalContributions', { keyPath: 'id' });
            contributions.createIndex('goalId', 'goalId');
        },
    },
    {
        version: 4,
        name: 'categorias cadastráveis (a partir das já usadas)',
        up(db, tx) {
            const store = db.createObjectStore('categories', { keyPath: 'id' });
            store.createIndex('name', 'name');

            // Lê o que já existe para nenhuma categoria usada "sumir" da lista
            const used = { transactions: [], budgets: [] };
            tx.objectStore('transactions').openCursor().onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    used.transactions.push({ type: cursor.value.type, category: cursor.value.category });
                    cursor.continue();
                    return;
                }
                tx.objectStore('budgets').openCursor().onsuccess = (event2) => {
                    const c2 = event2.target.result;
                    if (c2) {
                        used.budgets.push({ category: c2.value.category });
                        c2.continue();
                        return;
                    }
                    deriveCategories(used).forEach((record) => store.put(record));
                };
            };
        },
    },
];

export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
