// js/payables.js — Contas a Pagar/Receber: cadastro, repetição mensal, pagar/receber,
// faturas de cartão, histórico de pagas e selo no menu
import { formatCurrency } from './utils.js';
import { openModal, closeModal, showToast, showMessage } from './ui.js';
import { addTransactionsBatch, updateTransactionsBatch, deleteTransactionsBatch, deleteCardPayment } from './db/repository.js';
import { Timestamp, dateInputToTimestamp, timestampToDateInput } from './db/timestamp.js';
import { getMoney, setMoney } from './money-input.js';
import { toCents, fromCents } from './money.js';
import { openInvoicePayment } from './cards.js';
import { fillCategorySelect, setCategoryValue, bindNewCategory } from './categories.js';
import {
    BUCKETS, buildPayableItems, buildPaidItems, summarizeItems, attentionCount,
    buildBillRows, laterPendingInGroup, dueText,
} from './payables-logic.js';

const TABS = [
    { key: 'overdue', label: 'Vencidas' },
    { key: 'today', label: 'Hoje' },
    { key: 'next7', label: '7 dias' },
    { key: 'next30', label: '30 dias' },
    { key: 'later', label: 'Depois' },
    { key: 'paid', label: 'Pagas' },
];
const EMPTY_TEXT = {
    overdue: 'Nenhuma conta vencida. 🎉',
    today: 'Nada vence hoje.',
    next7: 'Nada vence nos próximos 7 dias.',
    next30: 'Nada vence entre 8 e 30 dias.',
    later: 'Nenhuma conta com vencimento depois de 30 dias.',
    paid: 'Nenhum pagamento registrado por aqui ainda.',
};

const state = {
    accounts: [], transactions: [], cardPayments: [],
    onUpdate: async () => {},
    currency: 'BRL',
    tab: null,          // aba escolhida pelo usuário (null = escolhe a primeira com itens)
};

const $ = (id) => document.getElementById(id);
const money = (v) => formatCurrency(v, state.currency);
const fmtDate = (d) => d.toLocaleDateString('pt-BR');
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID() : `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
const plainAccounts = () => state.accounts.filter((a) => a.type !== 'cartao_credito');
const accountName = (id) => state.accounts.find((a) => a.id === id)?.name || '';
const monthYear = (key) => {
    const [y, m] = key.split('-').map(Number);
    const text = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    return text.charAt(0).toUpperCase() + text.slice(1);
};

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
const clearErrors = (formId) => $(formId).querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));

// ============================================================== inicialização ==

export function initPayables(accounts, transactions, cardPayments, onUpdate) {
    state.accounts = accounts;
    state.transactions = transactions;
    state.cardPayments = cardPayments;
    state.onUpdate = onUpdate;

    $('add-bill-btn')?.addEventListener('click', () => openBillModal());
    $('payables-tabs')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tab]');
        if (!btn) return;
        state.tab = btn.dataset.tab;
        render();
    });
    $('payables-list')?.addEventListener('click', handleListClick);

    $('bill-form')?.addEventListener('submit', handleBillSubmit);
    $('bill-type-selector')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-value]');
        if (btn) setBillType(btn.dataset.value);
    });
    $('bill-repeat')?.addEventListener('change', updateRepeatUI);
    ['bill-repeat-count', 'bill-due', 'bill-amount'].forEach((id) => $(id)?.addEventListener('input', updateBillPreview));
    bindNewCategory($('bill-category'), () => $('bill-type').value || 'despesa');
    $('bill-pay-form')?.addEventListener('submit', handlePaySubmit);
}

/** Chamado pelo main.js sempre que os dados mudam ou a página abre. */
export function loadPayablesData(accounts, transactions, cardPayments, currency) {
    state.accounts = accounts;
    state.transactions = transactions;
    state.cardPayments = cardPayments;
    state.currency = currency || 'BRL';
    render();
}

/** Selo vermelho no menu: quantas contas estão vencidas ou vencem hoje. */
export function updatePayablesBadge(accounts, transactions, cardPayments) {
    const link = document.querySelector('.nav-link[data-page="payables"]');
    if (!link) return;
    let badge = link.querySelector('.nav-badge');
    if (!badge) {
        badge = document.createElement('span');
        badge.className = 'nav-badge hidden';
        link.appendChild(badge);
    }
    const { overdue, total } = attentionCount(buildPayableItems({ transactions, accounts, cardPayments }));
    badge.textContent = total;
    badge.classList.toggle('hidden', total === 0);
    badge.classList.toggle('warn', overdue === 0);
    badge.title = overdue > 0 ? `${overdue} vencida(s)` : `${total} vencendo hoje`;
}

// ================================================================= renderização ==

function render() {
    const list = $('payables-list');
    if (!list) return;

    const items = buildPayableItems({ transactions: state.transactions, accounts: state.accounts, cardPayments: state.cardPayments });
    const paid = buildPaidItems({ transactions: state.transactions, accounts: state.accounts, cardPayments: state.cardPayments });
    const byBucket = Object.fromEntries(BUCKETS.map((b) => [b, items.filter((i) => i.bucket === b)]));

    let tab = state.tab;
    if (!tab) tab = BUCKETS.find((b) => byBucket[b].length > 0) || 'overdue';

    renderSummary(items);
    renderTabs(tab, byBucket);
    list.innerHTML = tab === 'paid' ? renderPaid(paid) : renderBucket(tab, byBucket[tab]);
}

function renderSummary(items) {
    const box = $('payables-summary');
    if (!box) return;
    const s = summarizeItems(items);
    const tile = (label, data, cls, hint) => `
        <div class="summary-tile ${cls}">
            <small>${label}</small><strong>${money(data.total)}</strong>
            <div class="sub">${data.count === 0 ? hint : `${data.count} ${data.count === 1 ? 'conta' : 'contas'}`}</div>
        </div>`;
    box.innerHTML =
        tile('Vencidas', s.overdue, s.overdue.count ? 'tile-danger' : '', 'Tudo em dia') +
        tile('A pagar em até 7 dias', s.soon, '', 'Nada nesta semana') +
        tile('A receber em 30 dias', s.toReceive, 'tile-ok', 'Nada a receber');
}

function renderTabs(active, byBucket) {
    $('payables-tabs').innerHTML = TABS.map((t) => {
        const count = t.key === 'paid' ? '' : ` <span class="pay-tab-count">${byBucket[t.key].length}</span>`;
        const danger = t.key === 'overdue' && byBucket.overdue.length > 0 ? ' danger' : '';
        return `<button type="button" role="tab" class="pay-tab${t.key === active ? ' active' : ''}${danger}" data-tab="${t.key}" aria-selected="${t.key === active}">${t.label}${count}</button>`;
    }).join('');
}

function renderBucket(tab, items) {
    if (items.length === 0) return `<p class="empty-line pay-empty">${EMPTY_TEXT[tab]}</p>`;
    return items.map(renderBill).join('');
}

function renderBill(item) {
    const t = item.transaction;
    const receber = item.direction === 'receber';
    const badges = [];
    if (item.kind === 'invoice') badges.push('<span class="chip chip-fatura"><i class="fas fa-credit-card"></i> Fatura</span>');
    if (receber) badges.push('<span class="chip chip-receber">A receber</span>');
    if (t && t.recurrenceCount > 1) badges.push(`<span class="item-badge">${t.recurrenceNumber}/${t.recurrenceCount}</span>`);

    const meta = [`${fmtDate(item.dueDate)} · ${dueText(item.daysDiff)}`];
    if (item.kind === 'bill') {
        if (accountName(t.accountId)) meta.push(esc(accountName(t.accountId)));
        if (t.category) meta.push(esc(t.category));
    } else {
        meta.push(esc(monthYear(item.invoiceKey)));
    }

    const actions = item.kind === 'invoice'
        ? `<button class="btn-primary btn-sm" data-action="pay-invoice" data-id="${esc(item.card.id)}" data-key="${esc(item.invoiceKey)}">Pagar fatura</button>`
        : `<button class="btn-primary btn-sm" data-action="pay" data-id="${esc(item.id)}">${receber ? 'Receber' : 'Pagar'}</button>
           <button class="btn-action" data-action="edit" data-id="${esc(item.id)}" title="Editar"><i class="fas fa-pencil-alt"></i></button>
           <button class="btn-action btn-delete" data-action="delete" data-id="${esc(item.id)}" title="Excluir"><i class="fas fa-trash-alt"></i></button>`;

    return `
    <div class="bill-row${item.daysDiff < 0 ? ' is-overdue' : ''}">
        <div class="bill-main">
            <strong>${esc(item.description)} ${badges.join(' ')}</strong>
            <small>${meta.join(' · ')}</small>
        </div>
        <div class="bill-side">
            <div class="bill-amount ${receber ? 'receber' : ''}">${receber ? '+ ' : ''}${money(item.amount)}</div>
            <div class="bill-actions">${actions}</div>
        </div>
    </div>`;
}

function renderPaid(paid) {
    if (paid.length === 0) return `<p class="empty-line pay-empty">${EMPTY_TEXT.paid}</p>`;
    return paid.map((item) => {
        const receber = item.direction === 'receber';
        const where = item.kind === 'invoice-payment'
            ? `${esc(item.card ? accountName(item.payment.fromAccountId) || item.payment.fromAccountName || 'sem conta' : '')} · ${esc(monthYear(item.invoiceKey))}`
            : esc(accountName(item.transaction.accountId));
        const verb = receber ? 'Recebido' : 'Pago';
        const undoLabel = item.kind === 'invoice-payment' ? 'Desfazer pagamento' : 'Desfazer';
        return `
        <div class="bill-row is-paid">
            <div class="bill-main">
                <strong>${esc(item.description)}</strong>
                <small>${verb} em ${fmtDate(item.paidAt)}${where ? ' · ' + where : ''}</small>
            </div>
            <div class="bill-side">
                <div class="bill-amount ${receber ? 'receber' : 'paid'}">${receber ? '+ ' : ''}${money(item.amount)}</div>
                <div class="bill-actions">
                    <button class="btn-secondary btn-sm" data-action="${item.kind === 'invoice-payment' ? 'undo-invoice-payment' : 'undo'}" data-id="${esc(item.id)}">${undoLabel}</button>
                </div>
            </div>
        </div>`;
    }).join('');
}

// ================================================================== interações ==

async function handleListClick(e) {
    const button = e.target.closest('[data-action]');
    if (!button) return;
    const id = button.dataset.id;
    const transaction = state.transactions.find((t) => t.id === id);

    switch (button.dataset.action) {
        case 'pay': if (transaction) openPayModal(transaction); break;
        case 'edit': if (transaction) openBillModal(transaction); break;
        case 'delete': if (transaction) await removeBill(transaction); break;
        case 'undo': if (transaction) await undoPayment(transaction); break;
        case 'pay-invoice': openInvoicePayment(id, button.dataset.key, state.currency); break;
        case 'undo-invoice-payment': await undoInvoicePayment(id); break;
    }
}

async function removeBill(t) {
    if (!confirm(`Excluir "${t.description}"?`)) return;
    const later = laterPendingInGroup(t, state.transactions);
    let ids = [t.id];
    if (later.length > 0 && confirm(`Esta conta se repete. Excluir também as ${later.length} próximas em aberto?\n\nOK = excluir todas · Cancelar = só esta`)) {
        ids = [t.id, ...later.map((x) => x.id)];
    }
    try {
        await deleteTransactionsBatch(ids);
        await state.onUpdate();
        showToast(ids.length > 1 ? 'Contas excluídas' : 'Conta excluída', t.description, 'success');
    } catch (error) {
        console.error('Erro ao excluir conta:', error);
        showToast('Erro', 'Não foi possível excluir.', 'error');
    }
}

async function undoPayment(t) {
    const verb = t.type === 'receita' ? 'recebimento' : 'pagamento';
    if (!confirm(`Desfazer o ${verb} de "${t.description}"? A conta volta para as pendentes e o valor volta ao saldo da conta.`)) return;
    try {
        const patch = { isPaid: false, paidAt: null };
        if (t.originalAmount != null) { patch.amount = t.originalAmount; patch.originalAmount = null; }
        await updateTransactionsBatch([t.id], patch);
        state.tab = null;
        await state.onUpdate();
        showToast('Pagamento desfeito', t.description, 'success');
    } catch (error) {
        console.error('Erro ao desfazer:', error);
        showToast('Erro', 'Não foi possível desfazer.', 'error');
    }
}

async function undoInvoicePayment(paymentId) {
    if (!confirm('Desfazer este pagamento de fatura? O valor volta para a fatura e para o saldo da conta.')) return;
    try {
        await deleteCardPayment(paymentId);
        state.tab = null;
        await state.onUpdate();
        showToast('Pagamento desfeito', '', 'success');
    } catch (error) {
        console.error('Erro ao desfazer pagamento de fatura:', error);
        showToast('Erro', 'Não foi possível desfazer.', 'error');
    }
}

// ================================================================== modal: conta ==

function setBillType(type) {
    $('bill-type').value = type;
    $('bill-type-selector').querySelectorAll('.sg-btn').forEach((b) => b.classList.toggle('active', b.dataset.value === type));
    $('bill-account-label').textContent = type === 'despesa' ? 'Pagar com a conta' : 'Receber na conta';
    fillCategorySelect($('bill-category'), { kind: type, placeholder: 'Selecione (opcional)' });
}

function fillAccountSelect(selectId, selectedId) {
    const accounts = plainAccounts();
    $(selectId).innerHTML = accounts.length === 0
        ? '<option value="">Nenhuma conta cadastrada</option>'
        : accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
    if (selectedId && accounts.some((a) => a.id === selectedId)) $(selectId).value = selectedId;
}

function updateRepeatUI() {
    const monthly = $('bill-repeat').value === 'monthly';
    $('bill-repeat-count-group').classList.toggle('hidden', !monthly);
    updateBillPreview();
}

function updateBillPreview() {
    const preview = $('bill-preview');
    const due = $('bill-due').value;
    const count = parseInt($('bill-repeat-count').value, 10);
    if ($('bill-repeat').value !== 'monthly' || !due || !Number.isInteger(count) || count < 2) { preview.textContent = ''; return; }
    const first = dateInputToTimestamp(due).toDate();
    const last = buildBillRows({ type: 'despesa', description: '', amount: 0, dueDate: first, category: '', accountId: '', count: Math.min(count, 60), groupId: 'p' }).pop().date;
    const amount = getMoney($('bill-amount'));
    preview.textContent = `Serão criadas ${count} contas, de ${fmtDate(first)} até ${fmtDate(last)}` +
        (Number.isFinite(amount) ? ` (${money(amount)} cada, total ${money(fromCents(toCents(amount) * count))}).` : '.');
}

function openBillModal(transaction = null) {
    $('bill-form').reset();
    clearErrors('bill-form');
    $('bill-message').classList.add('hidden');
    $('bill-id').value = transaction ? transaction.id : '';
    $('bill-modal-title').textContent = transaction ? 'Editar conta' : 'Nova conta';

    setBillType(transaction ? transaction.type : 'despesa');
    fillAccountSelect('bill-account', transaction ? transaction.accountId : null);
    $('bill-due').value = timestampToDateInput(transaction ? transaction.date : Timestamp.now());

    const editing = !!transaction;
    $('bill-repeat-group').classList.toggle('hidden', editing);
    $('bill-type-selector').classList.toggle('hidden', false);
    $('bill-repeat-count-group').classList.add('hidden');
    $('bill-preview').textContent = '';

    const later = transaction ? laterPendingInGroup(transaction, state.transactions) : [];
    $('bill-apply-future-group').classList.toggle('hidden', later.length === 0);
    $('bill-apply-future').checked = false;
    if (later.length) $('bill-apply-future').parentElement.lastChild.textContent = ` Aplicar descrição, valor, categoria e conta às ${later.length} próximas em aberto`;

    if (transaction) {
        $('bill-description').value = transaction.description;
        setMoney($('bill-amount'), transaction.amount);
        setCategoryValue($('bill-category'), transaction.category || '');
    }
    openModal('bill-modal');
}

async function handleBillSubmit(e) {
    e.preventDefault();
    clearErrors('bill-form');
    const id = $('bill-id').value;

    const type = $('bill-type').value;
    const description = $('bill-description').value.trim();
    const amount = getMoney($('bill-amount'));
    const dueValue = $('bill-due').value;
    const category = $('bill-category').value.trim() || 'Outros';
    const accountId = $('bill-account').value;
    const monthly = !id && $('bill-repeat').value === 'monthly';
    const count = monthly ? parseInt($('bill-repeat-count').value, 10) : 1;

    let invalid = false;
    if (!description) { fieldError('bill-description', 'Informe uma descrição'); invalid = true; }
    if (!Number.isFinite(amount) || amount <= 0) { fieldError('bill-amount', 'Informe um valor válido'); invalid = true; }
    if (!dueValue) { fieldError('bill-due', 'Informe o vencimento'); invalid = true; }
    if (!accountId) { fieldError('bill-account', 'Cadastre uma conta na aba Contas primeiro'); invalid = true; }
    if (monthly && (!Number.isInteger(count) || count < 2 || count > 60)) { fieldError('bill-repeat-count', 'Informe de 2 a 60'); invalid = true; }
    if (invalid) return;

    try {
        if (!id) {
            const rows = buildBillRows({
                type, description, amount, category, accountId, count,
                dueDate: dateInputToTimestamp(dueValue).toDate(), groupId: uid(),
            });
            await addTransactionsBatch(rows);
            state.tab = null;
            showToast(count > 1 ? `${count} contas criadas!` : 'Conta criada!', description, 'success');
        } else {
            const original = state.transactions.find((t) => t.id === id);
            await updateTransactionsBatch([id], { type, description, amount, category, accountId, date: dateInputToTimestamp(dueValue) });
            if ($('bill-apply-future').checked && original) {
                const later = laterPendingInGroup(original, state.transactions);
                if (later.length) await updateTransactionsBatch(later.map((t) => t.id), { description, amount, category, accountId });
            }
            showToast('Conta atualizada!', description, 'success');
        }
        closeModal('bill-modal');
        await state.onUpdate();
    } catch (error) {
        console.error('Erro ao salvar conta:', error);
        showMessage('bill-message', 'Não foi possível salvar. Tente novamente.', 'error');
    }
}

// ================================================================ modal: pagar ==

function openPayModal(t) {
    const receber = t.type === 'receita';
    $('bill-pay-form').reset();
    clearErrors('bill-pay-form');
    $('bill-pay-message').classList.add('hidden');
    $('bill-pay-id').value = t.id;
    $('bill-pay-title').textContent = receber ? 'Receber' : 'Pagar conta';
    $('bill-pay-amount-label').textContent = receber ? 'Valor recebido' : 'Valor pago';
    $('bill-pay-account-label').textContent = receber ? 'Receber na conta' : 'Pagar com a conta';
    $('bill-pay-submit').textContent = receber ? 'Confirmar recebimento' : 'Confirmar pagamento';
    $('bill-pay-info').innerHTML = `<strong>${esc(t.description)}</strong><br>Vencimento ${fmtDate(t.date.toDate())} · ${money(t.amount)}`;
    setMoney($('bill-pay-amount'), t.amount);
    $('bill-pay-date').value = timestampToDateInput(Timestamp.now());
    fillAccountSelect('bill-pay-account', t.accountId);
    openModal('bill-pay-modal');
}

async function handlePaySubmit(e) {
    e.preventDefault();
    clearErrors('bill-pay-form');
    const t = state.transactions.find((x) => x.id === $('bill-pay-id').value);
    if (!t) return;

    const amount = getMoney($('bill-pay-amount'));
    const dateValue = $('bill-pay-date').value;
    const accountId = $('bill-pay-account').value;

    let invalid = false;
    if (!Number.isFinite(amount) || amount <= 0) { fieldError('bill-pay-amount', 'Informe um valor válido'); invalid = true; }
    if (!dateValue) { fieldError('bill-pay-date', 'Informe a data'); invalid = true; }
    if (!accountId) { fieldError('bill-pay-account', 'Escolha uma conta'); invalid = true; }
    if (invalid) return;

    const patch = { isPaid: true, paidAt: dateInputToTimestamp(dateValue).toMillis(), accountId };
    if (Math.abs(amount - t.amount) > 0.004) {
        patch.amount = amount;
        patch.originalAmount = t.originalAmount ?? t.amount;
    }
    try {
        await updateTransactionsBatch([t.id], patch);
        closeModal('bill-pay-modal');
        await state.onUpdate();
        showToast(t.type === 'receita' ? 'Recebido!' : 'Conta paga!', `${t.description} · ${money(amount)}`, 'success');
    } catch (error) {
        console.error('Erro ao registrar pagamento:', error);
        showMessage('bill-pay-message', 'Não foi possível registrar. Tente novamente.', 'error');
    }
}
