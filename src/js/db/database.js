// js/db/database.js
// Abre o IndexedDB aplicando as migrations pendentes, sem nunca apagar dados.
import { DB_NAME, MIGRATIONS, LATEST_VERSION } from './migrations.js';

let dbPromise = null;
const listeners = new Set();

/** Registra um callback para eventos do banco: 'blocked' | 'versionchange' | 'closed'. */
export function onDatabaseEvent(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function emit(type) {
    listeners.forEach((fn) => {
        try { fn(type); } catch (e) { console.error(e); }
    });
}

export class DatabaseTooNewError extends Error {
    constructor() {
        super('Os dados foram criados por uma versão mais nova do app.');
        this.name = 'DatabaseTooNewError';
    }
}

export function openDatabase() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) {
            reject(new Error('IndexedDB não disponível neste navegador.'));
            return;
        }

        const request = indexedDB.open(DB_NAME, LATEST_VERSION);

        request.onupgradeneeded = (event) => {
            const db = request.result;
            const tx = request.transaction;
            const from = event.oldVersion;
            try {
                MIGRATIONS.filter((m) => m.version > from).forEach((migration) => {
                    console.info(`[db] migration v${migration.version}: ${migration.name}`);
                    migration.up(db, tx);
                });
                // Registro de auditoria de cada migration aplicada
                const meta = tx.objectStore('meta');
                MIGRATIONS.filter((m) => m.version > from).forEach((m) => {
                    meta.put({ key: `migration:${m.version}`, name: m.name, at: Date.now() });
                });
                if (from === 0) meta.put({ key: 'createdAt', at: Date.now() });
            } catch (error) {
                console.error('[db] migration falhou, desfazendo:', error);
                tx.abort(); // o banco volta exatamente como estava
            }
        };

        request.onblocked = () => emit('blocked');

        request.onsuccess = () => {
            const db = request.result;
            // Outra aba/versão quer atualizar o banco: fecha a conexão para não travar.
            db.onversionchange = () => {
                db.close();
                dbPromise = null;
                emit('versionchange');
            };
            db.onclose = () => {
                dbPromise = null;
                emit('closed');
            };
            resolve(db);
        };

        request.onerror = () => {
            dbPromise = null;
            const err = request.error;
            reject(err && err.name === 'VersionError' ? new DatabaseTooNewError() : err);
        };
    });

    return dbPromise;
}

/** Utilitário: executa uma transação e resolve quando ela COMMITA de verdade. */
export async function withTransaction(storeNames, mode, work) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Transação abortada'));
        Promise.resolve(work(tx))
            .then((value) => { result = value; })
            .catch((error) => {
                try { tx.abort(); } catch (_) { /* já finalizada */ }
                reject(error);
            });
    });
}

export function reqToPromise(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

/** Pede ao navegador para não despejar os dados sob pressão de armazenamento. */
export async function requestPersistentStorage() {
    try {
        if (navigator.storage && navigator.storage.persist) {
            const already = await navigator.storage.persisted();
            if (!already) return await navigator.storage.persist();
            return true;
        }
    } catch (e) {
        console.warn('[db] persist() indisponível:', e);
    }
    return false;
}
