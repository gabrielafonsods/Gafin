// js/cards.js — Cartões de crédito: cadastro, compras (à vista/parceladas), faturas e pagamentos
import { formatCurrency } from './utils.js';
import { openModal, closeModal, showToast, showMessage } from './ui.js';
import {
    saveAccount, deleteAccount, saveCardPayment, deleteCardPayment,
    addTransactionsBatch, updateTransactionsBatch, deleteTransactionsBatch,
} from './db/repository.js';
import { Timestamp, dateInputToTimestamp, timestampToDateInput } from './db/timestamp.js';
import { fillCategorySelect, bindNewCategory } from './categories.js';
import { getMoney, setMoney } from './money-input.js';
import { sumMoney, round2 } from './money.js';
import {
    buildCardSummary, buildPurchaseRows, invoiceKeyForDate, invoiceDates,
    parseKey, addMonthsToKey, splitInstallments,
} from './cards-logic.js';

const MAX_INSTALLMENTS = 24;
const STATUS_LABEL = {
    aberta: 'Aberta', fechada: 'Fechada', parcial: 'Paga em parte', vencida: 'Vencida',
    paga: 'Paga', futura: 'Futura', vazia: 'Sem lançamentos',
};

const state = {
    accounts: [], transactions: [], payments: [],
    onUpdate: async () => {},
    currency: 'BRL',
    cardId: null,        // cartão aberto no detalhe (null = lista)
    invoiceKey: null,    // fatura exibida no detalhe (null = a mais relevante)
};

const $ = (id) => document.getElementById(id);
const money = (value) => formatCurrency(value, state.currency);
const fmtDate = (date) => date.toLocaleDateString('pt-BR');
const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
const getCards = () => state.accounts.filter((a) => a.type === 'cartao_credito');
const getCard = (id) => getCards().find((c) => c.id === id);

function monthLabel(key) {
    const { year, monthIndex } = parseKey(key);
    const text = new Date(year, monthIndex, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return text.charAt(0).toUpperCase() + text.slice(1);
}

function summaryOf(card) {
    return buildCardSummary(card, state.transactions, state.payments);
}

function clearMessage(id) {
    const el = $(id);
    if (el) el.classList.add('hidden');
}

// ============================================================== inicialização ==

export function initCards(accounts, transactions, payments, onUpdate) {
    state.accounts = accounts;
    state.transactions = transactions;
    state.payments = payments;
    state.onUpdate = onUpdate;

    $('add-card-btn')?.addEventListener('click', () => openCardModal());
    $('credit-cards-list')?.addEventListener('click', handleListClick);
    $('credit-cards-list')?.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-card-id]')) {
            e.preventDefault();
            handleListClick(e);
        }
    });
    $('card-detail-view')?.addEventListener('click', handleDetailClick);

    $('card-form')?.addEventListener('submit', handleCardSubmit);
    $('card-purchase-form')?.addEventListener('submit', handlePurchaseSubmit);
    ['purchase-amount', 'purchase-date', 'purchase-installments'].forEach((id) =>
        $(id)?.addEventListener('input', updatePurchasePreview));
    bindNewCategory($('purchase-category'), () => 'despesa');
    $('card-payment-form')?.addEventListener('submit', handlePaymentSubmit);
    $('payment-fill-remaining')?.addEventListener('click', fillRemaining);
}

/** Abre o pagamento de uma fatura a partir de outra tela (ex.: Contas a Pagar). */
export function openInvoicePayment(cardId, invoiceKey, currency) {
    const card = getCard(cardId);
    if (!card) return;
    if (currency) state.currency = currency;
    openPaymentModal(card, summaryOf(card).invoice(invoiceKey));
}

/** Chamado pelo main.js sempre que os dados mudam ou a página abre. */
export function loadCardsData(accounts, transactions, payments, currency) {
    state.accounts = accounts;
    state.transactions = transactions;
    state.payments = payments;
    state.currency = currency || 'BRL';
    render();
}

// ================================================================= renderização ==

function render() {
    const listView = $('cards-list-view');
    const detailView = $('card-detail-view');
    if (!listView || !detailView) return;

    const card = state.cardId ? getCard(state.cardId) : null;
    if (!card) {
        state.cardId = null;
        state.invoiceKey = null;
        detailView.classList.add('hidden');
        listView.classList.remove('hidden');
        renderList();
    } else {
        listView.classList.add('hidden');
        detailView.classList.remove('hidden');
        renderDetail(card);
    }
}

function limitBar(summary) {
    const cls = summary.usedPercent >= 90 ? 'danger' : summary.usedPercent >= 70 ? 'warn' : '';
    return `<div class="limit-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(summary.usedPercent)}">
        <div class="${cls}" style="width:${summary.usedPercent.toFixed(1)}%"></div></div>`;
}

function renderList() {
    const list = $('credit-cards-list');
    const cards = getCards();
    if (cards.length === 0) {
        list.innerHTML = `
            <div class="cards-empty" style="grid-column: 1 / -1">
                <i class="fas fa-credit-card"></i>
                <p><strong>Nenhum cartão cadastrado</strong></p>
                <p>Cadastre um cartão com apelido, limite e dia de fechamento para acompanhar suas faturas.</p>
            </div>`;
        return;
    }

    list.innerHTML = cards.map((card) => {
        const summary = summaryOf(card);
        const current = summary.invoice(summary.currentKey);
        const closed = summary.invoices.find((inv) => ['fechada', 'parcial', 'vencida'].includes(inv.status));
        return `
        <article class="card-tile" data-card-id="${esc(card.id)}" tabindex="0" role="button" aria-label="Abrir ${esc(card.name)}">
            <div class="card-tile-head">
                <h3><i class="fas fa-credit-card"></i><span>${esc(card.name)}</span></h3>
                <i class="fas fa-chevron-right" style="color:var(--text-light)"></i>
            </div>
            <div class="card-tile-available">Limite disponível <strong>${money(summary.available)}</strong></div>
            ${limitBar(summary)}
            <div class="limit-caption"><span>Usado ${money(summary.used)}</span><span>Limite ${money(summary.limit)}</span></div>
            <div class="card-tile-meta">
                <div><span>Fatura atual</span><strong>${money(current.total)}</strong></div>
                ${closed ? `<div><span>${esc(monthLabel(closed.key))} · vence ${fmtDate(closed.dueDate)}</span>
                    <span><span class="chip chip-${closed.status}">${STATUS_LABEL[closed.status]}</span> <strong>${money(closed.remaining)}</strong></span></div>` : ''}
                <div><span>Fecha dia ${card.closingDay}</span><span>Vence dia ${card.dueDay}</span></div>
            </div>
        </article>`;
    }).join('');
}

function renderDetail(card) {
    const summary = summaryOf(card);
    const key = state.invoiceKey || summary.focusKey;
    const inv = summary.invoice(key);
    const view = $('card-detail-view');

    const itemRows = inv.items.length === 0
        ? '<p class="empty-line">Nenhuma compra nesta fatura.</p>'
        : inv.items.map((t) => {
            const isCredit = t.type === 'receita';
            const badge = t.installmentCount > 1 ? `<span class="item-badge">${t.installmentNumber}/${t.installmentCount}</span>` : '';
            return `
            <div class="item-row">
                <div class="item-main">
                    <strong>${esc(t.description)}${badge}</strong>
                    <small>${fmtDate(t.date.toDate())} · ${esc(isCredit ? 'Estorno' : t.category)}</small>
                </div>
                <div class="item-amount ${isCredit ? 'credit' : ''}">${isCredit ? '− ' : ''}${money(t.amount)}</div>
                <div class="item-actions">
                    ${isCredit ? '' : `<button class="btn-action" data-action="edit-purchase" data-id="${esc(t.id)}" title="Editar"><i class="fas fa-pencil-alt"></i></button>`}
                    <button class="btn-action btn-delete" data-action="delete-purchase" data-id="${esc(t.id)}" title="Excluir"><i class="fas fa-trash-alt"></i></button>
                </div>
            </div>`;
        }).join('');

    const paymentRows = inv.payments.length === 0
        ? '<p class="empty-line">Nenhum pagamento registrado.</p>'
        : inv.payments.map((p) => {
            const source = state.accounts.find((a) => a.id === p.fromAccountId)?.name || p.fromAccountName || 'Sem conta de origem';
            return `
            <div class="item-row">
                <div class="item-main"><strong>Pagamento</strong><small>${fmtDate(p.date.toDate())} · ${esc(source)}</small></div>
                <div class="item-amount payment">− ${money(p.amount)}</div>
                <div class="item-actions">
                    <button class="btn-action btn-delete" data-action="delete-payment" data-id="${esc(p.id)}" title="Excluir pagamento"><i class="fas fa-trash-alt"></i></button>
                </div>
            </div>`;
        }).join('');

    const datesText = inv.status === 'aberta'
        ? `Aceita compras até ${fmtDate(inv.closingDate)} · Vence em ${fmtDate(inv.dueDate)}`
        : `Fechou em ${fmtDate(inv.closingDate)} · Vence em ${fmtDate(inv.dueDate)}`;
    const futureText = inv.status === 'futura' ? `Começa em ${fmtDate(inv.startDate)} · Vence em ${fmtDate(inv.dueDate)}` : datesText;

    view.innerHTML = `
        <div class="card-detail-top">
            <button class="btn-link" data-action="back"><i class="fas fa-arrow-left"></i> Cartões</button>
        </div>
        <div class="card-detail-title">
            <h2>${esc(card.name)}</h2>
            <div>
                <button class="btn-action" data-action="edit-card" title="Editar cartão"><i class="fas fa-pencil-alt"></i></button>
                <button class="btn-action btn-delete" data-action="delete-card" title="Excluir cartão"><i class="fas fa-trash-alt"></i></button>
            </div>
        </div>

        <div class="card-panel">
            <div class="card-stats">
                <div><small>Limite</small><strong>${money(summary.limit)}</strong></div>
                <div><small>Usado</small><strong>${money(summary.used)}</strong></div>
                <div><small>Disponível</small><strong>${money(summary.available)}</strong></div>
            </div>
            ${limitBar(summary)}
        </div>

        <div class="card-panel">
            <div class="invoice-nav">
                <button data-action="prev-invoice" aria-label="Fatura anterior" ${key <= summary.minKey ? 'disabled' : ''}><i class="fas fa-chevron-left"></i></button>
                <div class="invoice-nav-label">
                    <small style="color:var(--text-light)">Fatura</small><strong>${esc(monthLabel(key))}</strong>
                    <span class="chip chip-${inv.status}">${STATUS_LABEL[inv.status]}</span>
                </div>
                <button data-action="next-invoice" aria-label="Próxima fatura" ${key >= summary.maxKey ? 'disabled' : ''}><i class="fas fa-chevron-right"></i></button>
            </div>
            <div class="invoice-dates">${futureText}</div>
            <div class="invoice-totals">
                <div><small>Total</small><strong>${money(inv.total)}</strong></div>
                <div><small>Pago</small><strong>${money(inv.paid)}</strong></div>
                <div class="remaining"><small>Restante</small><strong>${money(inv.remaining)}</strong></div>
            </div>
            <div class="invoice-actions">
                <button class="btn-secondary" data-action="new-purchase"><i class="fas fa-plus"></i> Nova compra</button>
                <button class="btn-primary" data-action="pay-invoice" ${inv.remaining <= 0 ? 'disabled' : ''}><i class="fas fa-dollar-sign"></i> Pagar fatura</button>
            </div>
            <h4 class="card-section-title">Compras desta fatura</h4>
            ${itemRows}
            <h4 class="card-section-title">Pagamentos</h4>
            ${paymentRows}
        </div>`;
}

// ================================================================== interações ==

function handleListClick(e) {
    const tile = e.target.closest('[data-card-id]');
    if (!tile) return;
    state.cardId = tile.dataset.cardId;
    state.invoiceKey = null;
    render();
    window.scrollTo({ top: 0 });
}

async function handleDetailClick(e) {
    const button = e.target.closest('[data-action]');
    if (!button || button.disabled) return;
    const card = getCard(state.cardId);
    if (!card) return;
    const summary = summaryOf(card);
    const key = state.invoiceKey || summary.focusKey;
    const id = button.dataset.id;

    switch (button.dataset.action) {
        case 'back':
            state.cardId = null;
            state.invoiceKey = null;
            render();
            break;
        case 'prev-invoice':
            state.invoiceKey = addMonthsToKey(key, -1);
            render();
            break;
        case 'next-invoice':
            state.invoiceKey = addMonthsToKey(key, 1);
            render();
            break;
        case 'edit-card':
            openCardModal(card);
            break;
        case 'delete-card':
            await removeCard(card);
            break;
        case 'new-purchase':
            openPurchaseModal(card, null);
            break;
        case 'edit-purchase':
            openPurchaseModal(card, state.transactions.find((t) => t.id === id));
            break;
        case 'delete-purchase':
            await removePurchase(state.transactions.find((t) => t.id === id));
            break;
        case 'pay-invoice':
            openPaymentModal(card, summary.invoice(key));
            break;
        case 'delete-payment':
            await removePayment(id);
            break;
    }
}

async function removeCard(card) {
    if (!confirm(`Excluir o cartão "${card.name}"?\n\nTodas as compras e pagamentos de fatura dele também serão apagados. Esta ação não pode ser desfeita.`)) return;
    try {
        await deleteAccount(card.id);
        state.cardId = null;
        await state.onUpdate();
        showToast('Cartão excluído', card.name, 'success');
    } catch (error) {
        console.error('Erro ao excluir cartão:', error);
        showToast('Erro', 'Não foi possível excluir o cartão.', 'error');
    }
}

async function removePurchase(t) {
    if (!t) return;
    const group = t.installmentGroupId
        ? state.transactions.filter((x) => x.installmentGroupId === t.installmentGroupId && x.accountId === t.accountId)
        : [t];
    const message = group.length > 1
        ? `Excluir a compra "${t.description}" e todas as ${group.length} parcelas?`
        : `Excluir a compra "${t.description}"?`;
    if (!confirm(message)) return;
    try {
        await deleteTransactionsBatch(group.map((x) => x.id));
        await state.onUpdate();
        showToast('Compra excluída', t.description, 'success');
    } catch (error) {
        console.error('Erro ao excluir compra:', error);
        showToast('Erro', 'Não foi possível excluir a compra.', 'error');
    }
}

async function removePayment(id) {
    if (!confirm('Excluir este pagamento? O valor volta para a fatura e para o saldo da conta.')) return;
    try {
        await deleteCardPayment(id);
        await state.onUpdate();
        showToast('Pagamento excluído', '', 'success');
    } catch (error) {
        console.error('Erro ao excluir pagamento:', error);
        showToast('Erro', 'Não foi possível excluir o pagamento.', 'error');
    }
}

// ============================================================ modal: cartão ==

function openCardModal(card = null) {
    const form = $('card-form');
    form.reset();
    clearMessage('card-message');
    form.querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));
    $('card-id').value = card ? card.id : '';
    $('card-modal-title').textContent = card ? 'Editar Cartão' : 'Novo Cartão';
    if (card) {
        $('card-name').value = card.name;
        setMoney($('card-limit'), card.creditLimit);
        $('card-closing-day').value = card.closingDay;
        $('card-due-day').value = card.dueDay;
    }
    openModal('card-modal');
}

function fieldError(inputId, message) {
    const group = $(inputId).closest('.form-group');
    group.classList.add('error');
    let text = group.querySelector('.error-text');
    if (!text) {
        text = document.createElement('span');
        text.className = 'error-text';
        group.appendChild(text);
    }
    text.textContent = message;
}

function validDay(value) {
    return Number.isInteger(value) && value >= 1 && value <= 31;
}

async function handleCardSubmit(e) {
    e.preventDefault();
    const form = e.target;
    form.querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));

    const id = $('card-id').value;
    const name = $('card-name').value.trim();
    const limit = getMoney($('card-limit'));
    const closingDay = parseInt($('card-closing-day').value, 10);
    const dueDay = parseInt($('card-due-day').value, 10);

    let invalid = false;
    if (!name) { fieldError('card-name', 'Informe o apelido do cartão'); invalid = true; }
    if (!Number.isFinite(limit) || limit <= 0) { fieldError('card-limit', 'Informe o limite do cartão'); invalid = true; }
    if (!validDay(closingDay)) { fieldError('card-closing-day', 'Informe um dia entre 1 e 31'); invalid = true; }
    if (!validDay(dueDay)) { fieldError('card-due-day', 'Informe um dia entre 1 e 31'); invalid = true; }
    if (invalid) return;

    try {
        const savedId = await saveAccount({ name, type: 'cartao_credito', creditLimit: limit, closingDay, dueDay }, id || null);
        closeModal('card-modal');
        if (!id) {
            state.cardId = savedId;      // cartão novo: já abre o detalhe para lançar compras
            state.invoiceKey = null;
        }
        await state.onUpdate();
        showToast(id ? 'Cartão atualizado!' : 'Cartão adicionado!', name, 'success');
    } catch (error) {
        console.error('Erro ao salvar cartão:', error);
        showMessage('card-message', 'Não foi possível salvar o cartão. Tente novamente.', 'error');
    }
}

// =========================================================== modal: compra ==

let purchaseContext = { card: null, editing: null, group: null };

function groupOf(t) {
    if (!t || !t.installmentGroupId) return null;
    return state.transactions.filter((x) => x.installmentGroupId === t.installmentGroupId && x.accountId === t.accountId);
}

function openPurchaseModal(card, editing) {
    const form = $('card-purchase-form');
    form.reset();
    clearMessage('card-purchase-message');
    form.querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));

    const group = groupOf(editing);
    purchaseContext = { card, editing, group };

    $('purchase-card-id').value = card.id;
    $('purchase-id').value = editing ? editing.id : '';
    $('card-purchase-title').textContent = editing
        ? (group ? 'Editar compra parcelada' : 'Editar compra')
        : `Nova compra · ${card.name}`;

    const select = $('purchase-installments');
    select.innerHTML = Array.from({ length: MAX_INSTALLMENTS }, (_, i) =>
        `<option value="${i + 1}">${i === 0 ? 'À vista (1x)' : `${i + 1}x`}</option>`).join('');

    $('purchase-date').value = timestampToDateInput(Timestamp.now());
    fillCategorySelect($('purchase-category'), { kind: 'despesa', selected: editing ? (editing.category || '') : '', placeholder: 'Selecione (opcional)' });

    const lockStructure = !!editing && !!group;   // parcelas: só descrição/categoria
    if (editing) {
        const total = group ? sumMoney(group.map((t) => t.amount)) : editing.amount;
        $('purchase-description').value = editing.description;
        setMoney($('purchase-amount'), total);
        $('purchase-date').value = timestampToDateInput(group ? group[0].date : editing.date);
        $('purchase-category').value = editing.category || '';
        select.value = String(group ? group.length : 1);
    }
    $('purchase-amount').disabled = lockStructure;
    $('purchase-date').disabled = lockStructure;
    select.disabled = !!editing;      // não converte compra existente em parcelada (exclua e lance de novo)

    updatePurchasePreview();
    openModal('card-purchase-modal');
}

function updatePurchasePreview() {
    const preview = $('purchase-preview');
    const { card, editing, group } = purchaseContext;
    if (!card) return;
    const amount = getMoney($('purchase-amount'));
    const dateValue = $('purchase-date').value;
    const count = parseInt($('purchase-installments').value, 10) || 1;
    preview.classList.remove('warn');
    if (!Number.isFinite(amount) || amount <= 0 || !dateValue) { preview.textContent = ''; return; }

    const date = dateInputToTimestamp(dateValue).toDate();
    const firstKey = editing && group ? group[0].invoiceKey : (editing && !group && editing.invoiceKey && dateValue === timestampToDateInput(editing.date)
        ? editing.invoiceKey : invoiceKeyForDate(card, date));
    const parts = splitInstallments(amount, count);
    const firstDue = invoiceDates(card, firstKey).dueDate;

    let text = count > 1
        ? `${count}x de ${money(parts[0])} · 1ª parcela na fatura de ${monthLabel(firstKey)} (vence ${fmtDate(firstDue)}), última em ${monthLabel(addMonthsToKey(firstKey, count - 1))}.`
        : `Entra na fatura de ${monthLabel(firstKey)} (vence ${fmtDate(firstDue)}).`;

    // Aviso (não bloqueia) se passar do limite disponível
    const summary = summaryOf(card);
    const oldTotal = editing ? (group ? sumMoney(group.map((t) => t.amount)) : editing.amount) : 0;
    const available = summary.available + oldTotal;
    if (amount > available + 0.004) {
        text += ` Atenção: passa do limite disponível (${money(Math.max(0, available))}).`;
        preview.classList.add('warn');
    }
    preview.textContent = text;
}

async function handlePurchaseSubmit(e) {
    e.preventDefault();
    const form = e.target;
    form.querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));
    const { card, editing, group } = purchaseContext;

    const description = $('purchase-description').value.trim();
    const amount = getMoney($('purchase-amount'));
    const dateValue = $('purchase-date').value;
    const count = parseInt($('purchase-installments').value, 10) || 1;
    const category = $('purchase-category').value.trim() || 'Outros';

    let invalid = false;
    if (!description) { fieldError('purchase-description', 'Informe uma descrição'); invalid = true; }
    if (!Number.isFinite(amount) || amount <= 0) { fieldError('purchase-amount', 'Informe um valor válido'); invalid = true; }
    if (!dateValue) { fieldError('purchase-date', 'Informe a data'); invalid = true; }
    if (invalid) return;

    try {
        let focusKey;
        if (!editing) {
            const rows = buildPurchaseRows({
                card, description, category, totalAmount: amount, count,
                date: dateInputToTimestamp(dateValue).toDate(), groupId: uid(),
            });
            await addTransactionsBatch(rows);
            focusKey = rows[0].invoiceKey;
        } else if (group) {
            await updateTransactionsBatch(group.map((t) => t.id), { description, category });
            focusKey = editing.invoiceKey;
        } else {
            const patch = { description, category, amount };
            const dateChanged = dateValue !== timestampToDateInput(editing.date);
            if (dateChanged) {
                patch.date = dateInputToTimestamp(dateValue);
                patch.invoiceKey = invoiceKeyForDate(card, patch.date.toDate());
            }
            await updateTransactionsBatch([editing.id], patch);
            focusKey = patch.invoiceKey || editing.invoiceKey;
        }
        state.invoiceKey = focusKey || state.invoiceKey;
        closeModal('card-purchase-modal');
        await state.onUpdate();
        showToast(editing ? 'Compra atualizada!' : 'Compra adicionada!',
            count > 1 && !editing ? `${count}x de ${money(splitInstallments(amount, count)[0])} · ${description}` : `${money(amount)} · ${description}`, 'success');
    } catch (error) {
        console.error('Erro ao salvar compra:', error);
        showMessage('card-purchase-message', 'Não foi possível salvar a compra. Tente novamente.', 'error');
    }
}

// ========================================================== modal: pagamento ==

function openPaymentModal(card, invoice) {
    clearMessage('card-payment-message');
    $('card-payment-form').querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));
    $('payment-card-id').value = card.id;
    $('payment-invoice-key').value = invoice.key;
    $('payment-invoice-info').innerHTML =
        `<strong>${esc(card.name)} · ${esc(monthLabel(invoice.key))}</strong><br>` +
        `Total ${money(invoice.total)} · Pago ${money(invoice.paid)} · <strong>Restante ${money(invoice.remaining)}</strong>`;
    setMoney($('payment-amount'), invoice.remaining);
    $('payment-date').value = timestampToDateInput(Timestamp.now());

    const accounts = state.accounts.filter((a) => a.type !== 'cartao_credito');
    $('payment-source-account').innerHTML =
        accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${money(a.currentBalance || 0)})</option>`).join('') +
        '<option value="">Sem debitar de nenhuma conta</option>';
    openModal('card-payment-modal');
}

function fillRemaining() {
    const card = getCard($('payment-card-id').value);
    if (!card) return;
    setMoney($('payment-amount'), summaryOf(card).invoice($('payment-invoice-key').value).remaining);
}

async function handlePaymentSubmit(e) {
    e.preventDefault();
    $('card-payment-form').querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));

    const card = getCard($('payment-card-id').value);
    if (!card) return;
    const key = $('payment-invoice-key').value;
    const invoice = summaryOf(card).invoice(key);

    const amount = getMoney($('payment-amount'));
    const dateValue = $('payment-date').value;

    let invalid = false;
    if (!Number.isFinite(amount) || amount <= 0) { fieldError('payment-amount', 'Informe um valor válido'); invalid = true; }
    else if (amount > invoice.remaining + 0.004) { fieldError('payment-amount', `Maior que o restante da fatura (${money(invoice.remaining)})`); invalid = true; }
    if (!dateValue) { fieldError('payment-date', 'Informe a data'); invalid = true; }
    if (invalid) return;

    const sourceId = $('payment-source-account').value;
    const source = state.accounts.find((a) => a.id === sourceId);
    try {
        await saveCardPayment({
            cardId: card.id,
            invoiceKey: key,
            amount,
            date: dateInputToTimestamp(dateValue),
            fromAccountId: source ? source.id : null,
            fromAccountName: source ? source.name : null,
        });
        state.invoiceKey = key;
        closeModal('card-payment-modal');
        await state.onUpdate();
        const left = Math.max(0, Math.round((invoice.remaining - amount) * 100) / 100);
        showToast(left === 0 ? 'Fatura paga!' : 'Pagamento registrado!',
            left === 0 ? `${card.name} · ${monthLabel(key)}` : `${money(amount)} pagos · restam ${money(left)}`, 'success');
    } catch (error) {
        console.error('Erro ao registrar pagamento:', error);
        showMessage('card-payment-message', 'Não foi possível registrar o pagamento. Tente novamente.', 'error');
    }
}
