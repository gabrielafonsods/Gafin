// js/db/category-seed.js
// Categorias iniciais e conversão do que já existe nos lançamentos/orçamentos.
// Usado pela migration v4 (usuários que já têm dados), por backups antigos e ao apagar tudo.
// Sem dependência de DOM nem de IndexedDB.

export const DEFAULT_CATEGORIES = [
    // despesas
    { name: 'Alimentação', kind: 'despesa', icon: 'fa-utensils', color: '#f59e0b' },
    { name: 'Mercado', kind: 'despesa', icon: 'fa-cart-shopping', color: '#10b981' },
    { name: 'Moradia', kind: 'despesa', icon: 'fa-house', color: '#3b82f6' },
    { name: 'Contas e serviços', kind: 'despesa', icon: 'fa-file-invoice-dollar', color: '#64748b' },
    { name: 'Transporte', kind: 'despesa', icon: 'fa-car', color: '#14b8a6' },
    { name: 'Saúde', kind: 'despesa', icon: 'fa-heart-pulse', color: '#ef4444' },
    { name: 'Educação', kind: 'despesa', icon: 'fa-graduation-cap', color: '#7c3aed' },
    { name: 'Lazer', kind: 'despesa', icon: 'fa-gamepad', color: '#ec4899' },
    { name: 'Roupas', kind: 'despesa', icon: 'fa-shirt', color: '#f59e0b' },
    // receitas
    { name: 'Salário', kind: 'receita', icon: 'fa-money-bill-wave', color: '#10b981' },
    { name: 'Freelance', kind: 'receita', icon: 'fa-laptop-code', color: '#3b82f6' },
    { name: 'Investimentos', kind: 'receita', icon: 'fa-chart-line', color: '#7c3aed' },
    // valem para os dois
    { name: 'Transferência', kind: 'ambas', icon: 'fa-right-left', color: '#64748b' },
    { name: 'Outros', kind: 'ambas', icon: 'fa-ellipsis', color: '#64748b' },
];

/** Chave de comparação: sem acento, sem maiúsculas e sem espaços nas pontas. */
export function normalizeName(name) {
    return String(name ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function newId() {
    if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'cat-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/**
 * Monta a lista inicial: categorias padrão + qualquer categoria já usada em
 * lançamentos/orçamentos (para nada "sumir" da lista depois de atualizar).
 * @param {{transactions?: Array<{type?: string, category?: string}>, budgets?: Array<{category?: string}>}} used
 */
export function deriveCategories({ transactions = [], budgets = [] } = {}, now = Date.now()) {
    const seen = new Map(); // chave normalizada -> registro
    const add = (rec) => {
        const key = normalizeName(rec.name);
        if (!key || seen.has(key)) return seen.get(key);
        const created = { id: newId(), createdAt: now, ...rec, name: rec.name.trim() };
        seen.set(key, created);
        return created;
    };

    DEFAULT_CATEGORIES.forEach((c) => add(c));

    // tipos em que cada nome apareceu
    const kinds = new Map(); // chave -> { name, despesa, receita }
    const mark = (name, kind) => {
        const key = normalizeName(name);
        if (!key) return;
        if (!kinds.has(key)) kinds.set(key, { name: String(name).trim(), despesa: false, receita: false });
        kinds.get(key)[kind] = true;
    };
    transactions.forEach((t) => {
        if (t.type === 'receita') mark(t.category, 'receita');
        else mark(t.category, 'despesa');
    });
    budgets.forEach((b) => mark(b.category, 'despesa'));

    kinds.forEach((info, key) => {
        if (seen.has(key)) return; // já existe (padrão)
        const kind = info.despesa && info.receita ? 'ambas' : info.receita ? 'receita' : 'despesa';
        add({ name: info.name, kind, icon: 'fa-tag', color: '#64748b' });
    });

    return [...seen.values()];
}
