// js/categories-logic.js
// Regras de categorias. Funções PURAS (sem DOM e sem IndexedDB).
//
// Lançamentos e orçamentos guardam o NOME da categoria (texto). Por isso:
//  - renomear uma categoria atualiza o nome em todos os lançamentos (feito no repositório);
//  - a comparação de duplicados ignora acento e maiúsculas ("alimentacao" = "Alimentação").
import { normalizeName } from './db/category-seed.js';
import { GOAL_COLORS } from './goals-logic.js';

export { normalizeName };
export const CATEGORY_COLORS = GOAL_COLORS;
export const CATEGORY_ICONS = [
    'fa-tag', 'fa-utensils', 'fa-cart-shopping', 'fa-house', 'fa-car', 'fa-bus', 'fa-gas-pump',
    'fa-heart-pulse', 'fa-graduation-cap', 'fa-gamepad', 'fa-film', 'fa-music', 'fa-shirt', 'fa-bag-shopping',
    'fa-mobile-screen-button', 'fa-wifi', 'fa-bolt', 'fa-droplet', 'fa-file-invoice-dollar', 'fa-paw', 'fa-baby',
    'fa-dumbbell', 'fa-plane', 'fa-gift', 'fa-wrench', 'fa-book', 'fa-briefcase', 'fa-money-bill-wave',
    'fa-laptop-code', 'fa-chart-line', 'fa-piggy-bank', 'fa-right-left', 'fa-ellipsis',
];
export const KIND_LABEL = { despesa: 'Despesa', receita: 'Receita', ambas: 'Despesa e receita' };

const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');

/** Categorias que valem para o tipo do lançamento (transferência aceita todas). */
export function categoriesForKind(categories, kind) {
    const list = kind === 'despesa' || kind === 'receita'
        ? categories.filter((c) => c.kind === kind || c.kind === 'ambas')
        : categories;
    return [...list].sort(byName);
}

/** Categoria com o mesmo nome (sem acento/maiúsculas), diferente de `ignoreId`. */
export function findDuplicate(categories, name, ignoreId = null) {
    const key = normalizeName(name);
    return categories.find((c) => c.id !== ignoreId && normalizeName(c.name) === key) || null;
}

/** id -> { transactions, budgets } (quantos lançamentos/orçamentos usam cada categoria). */
export function usageCounts(categories, transactions, budgets = []) {
    const byNameCount = new Map();
    const bump = (name, field) => {
        if (!byNameCount.has(name)) byNameCount.set(name, { transactions: 0, budgets: 0 });
        byNameCount.get(name)[field]++;
    };
    transactions.forEach((t) => bump(t.category, 'transactions'));
    budgets.forEach((b) => bump(b.category, 'budgets'));
    const result = new Map();
    categories.forEach((c) => result.set(c.id, byNameCount.get(c.name) || { transactions: 0, budgets: 0 }));
    return result;
}

/** Nomes mais usados para o tipo (atalhos "chips" do formulário). Completa com ordem alfabética. */
export function topCategoryNames(categories, transactions, kind, limit = 5) {
    const allowed = categoriesForKind(categories, kind);
    const allowedNames = new Set(allowed.map((c) => c.name));
    const freq = new Map();
    transactions.forEach((t) => {
        if (allowedNames.has(t.category) && (kind === 'transferencia' || t.type === kind)) {
            freq.set(t.category, (freq.get(t.category) || 0) + 1);
        }
    });
    const used = [...freq.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR')).map(([n]) => n);
    const rest = allowed.map((c) => c.name).filter((n) => !freq.has(n));
    return [...used, ...rest].slice(0, limit);
}

/** Para onde mover os lançamentos ao excluir: "Outros" se existir; senão a primeira outra. */
export function defaultMoveTarget(categories, excludingId) {
    const others = categories.filter((c) => c.id !== excludingId);
    return others.find((c) => normalizeName(c.name) === 'outros') || others.sort(byName)[0] || null;
}
