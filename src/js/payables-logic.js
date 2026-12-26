// js/payables-logic.js
// Regras de Contas a Pagar/Receber. Funções PURAS (sem DOM e sem IndexedDB).
//
// Uma "conta a pagar/receber" é uma transação com isPaid === false.
//  - despesa pendente  => a pagar;  receita pendente => a receber.
//  - compras feitas no cartão NÃO aparecem aqui: o que vence é a FATURA do cartão,
//    que entra na lista como item próprio (pelo valor que ainda falta pagar).
//  - o vencimento é a data da transação.
import { payableInvoices, shiftMonths } from './cards-logic.js';
import { toCents, fromCents } from './money.js';

const DAY_MS = 86400000;
export const BUCKETS = ['overdue', 'today', 'next7', 'next30', 'later'];

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const round2 = (n) => Math.round(n * 100) / 100;

/** Em qual grupo cai uma conta, pela diferença de dias até o vencimento. */
export function bucketOf(daysDiff) {
    if (daysDiff < 0) return 'overdue';
    if (daysDiff === 0) return 'today';
    if (daysDiff <= 7) return 'next7';
    if (daysDiff <= 30) return 'next30';
    return 'later';
}

/** Texto relativo do vencimento: "venceu há 3 dias", "vence hoje", "vence amanhã", "vence em 12 dias". */
export function dueText(daysDiff) {
    const days = (n) => `${n} ${n === 1 ? 'dia' : 'dias'}`;
    if (daysDiff < 0) return `venceu há ${days(-daysDiff)}`;
    if (daysDiff === 0) return 'vence hoje';
    if (daysDiff === 1) return 'vence amanhã';
    return `vence em ${days(daysDiff)}`;
}

/** Pendências (contas avulsas + faturas de cartão), ordenadas por vencimento. */
export function buildPayableItems({ transactions, accounts, cardPayments = [], now = new Date() }) {
    const today = startOfDay(now);
    const cards = accounts.filter((a) => a.type === 'cartao_credito');
    const cardIds = new Set(cards.map((c) => c.id));
    const items = [];

    transactions.forEach((t) => {
        if (t.isPaid !== false) return;
        if (cardIds.has(t.accountId)) return;
        if (t.type !== 'despesa' && t.type !== 'receita') return;
        const dueDate = startOfDay(t.date.toDate());
        const daysDiff = Math.round((dueDate - today) / DAY_MS);
        items.push({
            kind: 'bill',
            id: t.id,
            direction: t.type === 'despesa' ? 'pagar' : 'receber',
            description: t.description,
            amount: t.amount,
            dueDate, daysDiff,
            bucket: bucketOf(daysDiff),
            transaction: t,
        });
    });

    cards.forEach((card) => {
        payableInvoices(card, transactions, cardPayments, now).forEach((inv) => {
            const dueDate = startOfDay(inv.dueDate);
            const daysDiff = Math.round((dueDate - today) / DAY_MS);
            items.push({
                kind: 'invoice',
                id: `${card.id}:${inv.key}`,
                direction: 'pagar',
                description: `Fatura ${card.name}`,
                amount: inv.remaining,
                dueDate, daysDiff,
                bucket: bucketOf(daysDiff),
                card, invoiceKey: inv.key, invoice: inv,
            });
        });
    });

    return items.sort((a, b) => a.dueDate - b.dueDate || a.description.localeCompare(b.description, 'pt-BR'));
}

/** Itens já pagos/recebidos (mais recentes primeiro): contas marcadas como pagas + pagamentos de fatura. */
export function buildPaidItems({ transactions, accounts, cardPayments = [], limit = 60 }) {
    const items = [];
    transactions.forEach((t) => {
        if (typeof t.paidAt !== 'number' || t.isPaid === false) return;
        items.push({
            kind: 'bill', id: t.id,
            direction: t.type === 'despesa' ? 'pagar' : 'receber',
            description: t.description, amount: t.amount,
            paidAt: new Date(t.paidAt), transaction: t,
        });
    });
    cardPayments.forEach((p) => {
        const card = accounts.find((a) => a.id === p.cardId);
        items.push({
            kind: 'invoice-payment', id: p.id, direction: 'pagar',
            description: `Fatura ${card ? card.name : 'do cartão'}`, amount: p.amount,
            paidAt: p.date.toDate(), payment: p, card, invoiceKey: p.invoiceKey,
        });
    });
    return items.sort((a, b) => b.paidAt - a.paidAt).slice(0, limit);
}

/** Totais para o resumo no topo. */
export function summarizeItems(items) {
    const sum = (list) => round2(list.reduce((s, i) => s + i.amount, 0));
    const pagar = items.filter((i) => i.direction === 'pagar');
    const receber = items.filter((i) => i.direction === 'receber');
    const overdue = pagar.filter((i) => i.daysDiff < 0);
    const soon = pagar.filter((i) => i.daysDiff >= 0 && i.daysDiff <= 7);
    const toReceive = receber.filter((i) => i.daysDiff <= 30);
    return {
        overdue: { total: sum(overdue), count: overdue.length },
        soon: { total: sum(soon), count: soon.length },
        toReceive: { total: sum(toReceive), count: toReceive.length },
    };
}

/** Quantas pendências pedem atenção agora (vencidas + vencendo hoje) — usado no selo do menu. */
export function attentionCount(items) {
    const overdue = items.filter((i) => i.bucket === 'overdue').length;
    const today = items.filter((i) => i.bucket === 'today').length;
    return { overdue, today, total: overdue + today };
}

/**
 * Gera as ocorrências de uma conta (mensal). O dia do vencimento é sempre calculado
 * a partir da data original: 31/01 -> 28/02 -> 31/03 (e não 28/02 -> 28/03).
 */
export function buildBillRows({ type, description, amount, dueDate, category, accountId, count = 1, groupId }) {
    return Array.from({ length: count }, (_, index) => {
        const row = {
            type, description, amount, category, accountId,
            date: shiftMonths(dueDate, index),
            isPaid: false,
        };
        if (count > 1) {
            row.recurrenceGroupId = groupId;
            row.recurrenceNumber = index + 1;
            row.recurrenceCount = count;
        }
        return row;
    });
}

/** Próximas ocorrências em aberto do mesmo grupo de repetição (depois da data de `transaction`). */
export function laterPendingInGroup(transaction, transactions) {
    if (!transaction.recurrenceGroupId) return [];
    return transactions
        .filter((t) => t.recurrenceGroupId === transaction.recurrenceGroupId
            && t.id !== transaction.id && t.isPaid === false
            && t.date.toMillis() > transaction.date.toMillis())
        .sort((a, b) => a.date.toMillis() - b.date.toMillis());
}

/**
 * Projeção do saldo dia a dia (dias 0 .. days-1, onde 0 é hoje), em centavos.
 * Usa as pendências de buildPayableItems: contas a pagar/receber e FATURAS de cartão.
 * O que já venceu e não foi pago cai no primeiro dia (é dinheiro que ainda vai sair/entrar).
 */
export function projectBalances({ startBalance, items, days }) {
    let balance = toCents(startBalance);
    const result = [];
    for (let day = 0; day < days; day++) {
        items
            .filter((item) => item.daysDiff === day || (day === 0 && item.daysDiff < 0))
            .forEach((item) => { balance += (item.direction === 'receber' ? 1 : -1) * toCents(item.amount); });
        result.push(fromCents(balance));
    }
    return result;
}
