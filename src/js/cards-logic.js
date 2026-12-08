// js/cards-logic.js
// Regras de fatura de cartão de crédito. Funções PURAS (sem DOM e sem IndexedDB),
// por isso são fáceis de testar.
//
// CONVENÇÕES:
//  - "Dia de fechamento" é inclusivo: com fechamento no dia 10, compras feitas
//    até o dia 10 entram na fatura que fecha no dia 10; a partir do dia 11, na seguinte.
//  - A fatura é identificada pela chave "AAAA-MM" do mês em que ela FECHA.
//  - Vencimento: se o dia de vencimento é maior que o de fechamento, vence no mesmo
//    mês do fechamento; senão, no mês seguinte (ex.: fecha 25, vence dia 5).
//  - Dias inexistentes (31 em fevereiro) viram o último dia do mês.
//  - Compra parcelada consome o limite pelo valor TOTAL; o limite volta conforme
//    as faturas são pagas.
//  - Dinheiro é somado em centavos (inteiros) para não acumular erro de arredondamento.

const toCents = (value) => Math.round((Number(value) || 0) * 100);

// ------------------------------------------------------------ datas / chaves --

export function dateInMonth(year, monthIndex, day, hours = 0) {
    const first = new Date(year, monthIndex, 1);                         // normaliza meses fora de 0..11
    const lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return new Date(first.getFullYear(), first.getMonth(), Math.min(day, lastDay), hours);
}

export function keyOf(year, monthIndex) {
    const d = new Date(year, monthIndex, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function parseKey(key) {
    const [year, month] = key.split('-').map(Number);
    return { year, monthIndex: month - 1 };
}

export function addMonthsToKey(key, months) {
    const { year, monthIndex } = parseKey(key);
    return keyOf(year, monthIndex + months);
}

/** Em qual fatura (chave) cai uma compra feita em `date`. */
export function invoiceKeyForDate(card, date) {
    const year = date.getFullYear();
    const month = date.getMonth();
    const closingDay = dateInMonth(year, month, card.closingDay).getDate();
    return date.getDate() <= closingDay ? keyOf(year, month) : keyOf(year, month + 1);
}

export function invoiceDates(card, key) {
    const { year, monthIndex } = parseKey(key);
    const closingDate = dateInMonth(year, monthIndex, card.closingDay);
    const dueOffset = card.dueDay > card.closingDay ? 0 : 1;
    const dueDate = dateInMonth(year, monthIndex + dueOffset, card.dueDay);
    const prevClosing = dateInMonth(year, monthIndex - 1, card.closingDay);
    const startDate = new Date(prevClosing.getFullYear(), prevClosing.getMonth(), prevClosing.getDate() + 1);
    return { startDate, closingDate, dueDate };
}

// --------------------------------------------------------------- lançamentos --

/** Valor com sinal na fatura: compra soma, estorno (receita) subtrai, o resto é ignorado. */
function signedCents(t) {
    if (t.type === 'despesa') return toCents(t.amount);
    if (t.type === 'receita') return -toCents(t.amount);
    return 0;
}

export function isCardItem(t) {
    return t.type === 'despesa' || t.type === 'receita';
}

export function purchaseInvoiceKey(card, t) {
    return t.invoiceKey || invoiceKeyForDate(card, t.date.toDate());
}

/** Divide o total em parcelas somando exatamente o total (centavos que sobram vão para as primeiras). */
export function splitInstallments(totalAmount, count) {
    const totalCents = toCents(totalAmount);
    const base = Math.floor(totalCents / count);
    const extra = totalCents - base * count;
    return Array.from({ length: count }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

export function shiftMonths(date, months) {
    return dateInMonth(date.getFullYear(), date.getMonth() + months, date.getDate(), 12);
}

/**
 * Monta os registros de transação de uma compra no cartão (1 por parcela).
 * Cada parcela guarda `invoiceKey` explícito: assim ela cai em faturas consecutivas
 * mesmo com dias de fechamento "estranhos" e o histórico não muda se o dia de
 * fechamento do cartão for editado depois.
 */
export function buildPurchaseRows({ card, description, category, totalAmount, count, date, groupId }) {
    const amounts = splitInstallments(totalAmount, count);
    const firstKey = invoiceKeyForDate(card, date);
    return amounts.map((amount, index) => {
        const row = {
            type: 'despesa',
            description,
            category,
            amount,
            date: shiftMonths(date, index),
            accountId: card.id,
            isPaid: true,
            invoiceKey: addMonthsToKey(firstKey, index),
        };
        if (count > 1) {
            row.installmentGroupId = groupId;
            row.installmentNumber = index + 1;
            row.installmentCount = count;
        }
        return row;
    });
}

// ------------------------------------------------------------------- faturas --

function statusOf({ totalCents, paidCents, startDate, closingDate, dueDate }, today) {
    const remaining = totalCents - paidCents;
    if (totalCents > 0 && remaining <= 0) return 'paga';
    if (today < startDate) return 'futura';
    if (today <= closingDate) return 'aberta';
    if (totalCents <= 0 && paidCents <= 0) return 'vazia';
    if (remaining <= 0) return 'paga';
    if (today > dueDate) return 'vencida';
    return paidCents > 0 ? 'parcial' : 'fechada';
}

export function buildInvoice(card, key, items, payments, today) {
    const dates = invoiceDates(card, key);
    const totalCents = items.reduce((sum, t) => sum + signedCents(t), 0);
    const paidCents = payments.reduce((sum, p) => sum + toCents(p.amount), 0);
    const remainingCents = totalCents - paidCents;
    return {
        key,
        ...dates,
        items: [...items].sort((a, b) => b.date.toMillis() - a.date.toMillis()),
        payments: [...payments].sort((a, b) => b.date.toMillis() - a.date.toMillis()),
        total: totalCents / 100,
        paid: paidCents / 100,
        remaining: Math.max(0, remainingCents) / 100,
        status: statusOf({ totalCents, paidCents, ...dates }, today),
    };
}

/**
 * Resumo completo de um cartão: limite, usado, disponível e todas as faturas.
 * `summary.invoice(key)` devolve qualquer fatura (inclusive vazia).
 */
export function buildCardSummary(card, transactions, payments, now = new Date()) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const itemsByKey = new Map();
    transactions
        .filter((t) => t.accountId === card.id && isCardItem(t))
        .forEach((t) => {
            const key = purchaseInvoiceKey(card, t);
            if (!itemsByKey.has(key)) itemsByKey.set(key, []);
            itemsByKey.get(key).push(t);
        });

    const paymentsByKey = new Map();
    payments
        .filter((p) => p.cardId === card.id)
        .forEach((p) => {
            if (!paymentsByKey.has(p.invoiceKey)) paymentsByKey.set(p.invoiceKey, []);
            paymentsByKey.get(p.invoiceKey).push(p);
        });

    const currentKey = invoiceKeyForDate(card, today);
    const keys = new Set([...itemsByKey.keys(), ...paymentsByKey.keys(), currentKey]);
    const invoices = [...keys].sort().map((key) =>
        buildInvoice(card, key, itemsByKey.get(key) || [], paymentsByKey.get(key) || [], today));

    const debtCents = invoices.reduce((s, inv) => s + Math.round(inv.total * 100) - Math.round(inv.paid * 100), 0);
    const limit = Number(card.creditLimit) || 0;
    const used = Math.max(0, debtCents) / 100;

    const unpaidClosed = invoices.find((inv) => ['fechada', 'parcial', 'vencida'].includes(inv.status));

    return {
        card,
        invoices,
        currentKey,
        focusKey: unpaidClosed ? unpaidClosed.key : currentKey,
        minKey: invoices[0].key,
        maxKey: invoices[invoices.length - 1].key,
        limit,
        used,
        available: limit - used,
        usedPercent: limit > 0 ? Math.min(100, (used / limit) * 100) : 0,
        invoice: (key) => invoices.find((inv) => inv.key === key)
            || buildInvoice(card, key, [], [], today),
    };
}

/** Faturas que merecem aparecer como "a pagar" (fechadas com saldo + a atual com saldo). */
export function payableInvoices(card, transactions, payments, now = new Date()) {
    const summary = buildCardSummary(card, transactions, payments, now);
    return summary.invoices
        .filter((inv) => inv.remaining > 0 && (inv.key === summary.currentKey || ['fechada', 'parcial', 'vencida'].includes(inv.status)))
        .map((inv) => ({ card, ...inv }));
}
