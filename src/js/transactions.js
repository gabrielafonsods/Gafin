import { formatCurrency } from './utils.js';
import { invoiceKeyForDate } from './cards-logic.js';
import { fillCategorySelect, setCategoryValue, bindNewCategory, renderCategoryChips as renderChips } from './categories.js';
import { openModal, closeModal, showMessage, showToast } from './ui.js';
import { saveTransaction, saveAccount, deleteAccount, deleteTransaction } from './db/repository.js';
import { Timestamp, dateInputToTimestamp, timestampToDateInput } from './db/timestamp.js';
import { getMoney, setMoney } from './money-input.js';

let currentUser, userAccounts, userTransactions, onUpdateCallback;
let currentCurrency = 'BRL';

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Inicializa o módulo de transações, contas e cartões.
 */
export function initTransactions(user, accounts, transactions, onUpdate) {
    currentUser = user;
    userAccounts = accounts;
    userTransactions = transactions;
    onUpdateCallback = onUpdate;

    // Listeners
    document.getElementById('add-transaction-btn')?.addEventListener('click', openNewTransactionModal);
    document.getElementById('quick-add-transaction-btn')?.addEventListener('click', openQuickAddModal);
    document.getElementById('transaction-form')?.addEventListener('submit', handleTransactionFormSubmit);
    document.getElementById('add-account-btn')?.addEventListener('click', openNewAccountModal);
    document.getElementById('account-form')?.addEventListener('submit', handleAccountFormSubmit);
    document.getElementById('accounts-list')?.addEventListener('click', handleAccountActions);
    document.getElementById('export-excel-btn')?.addEventListener('click', exportToCSV);
    document.querySelector('#transactions-table tbody')?.addEventListener('click', handleTransactionActions);
    document.getElementById('transaction-type-selector')?.addEventListener('click', handleTypeSelector);
    document.getElementById('category-chips')?.addEventListener('click', handleCategoryChipClick);
    document.getElementById('save-and-new-btn')?.addEventListener('click', handleSaveAndNew);
    document.getElementById('transaction-account')?.addEventListener('change', refreshTransferDestination);
    bindNewCategory(document.getElementById('transaction-category'), () => document.getElementById('transaction-type').value || 'despesa');
}

function handleTypeSelector(e) {
    if (e.target.tagName !== 'BUTTON') return;
    const selector = document.getElementById('transaction-type-selector');
    selector.querySelector('.active').classList.remove('active');
    e.target.classList.add('active');
    document.getElementById('transaction-type').value = e.target.dataset.value;
    applyTransactionTypeUI(); // campos e listas dependem do tipo (despesa/receita/transferência)
}

/**
 * Ajusta o formulário ao tipo:
 *  - transferência: conta de ORIGEM + conta de DESTINO (sem categoria nem "pago"; cartão não entra);
 *  - despesa/receita: uma conta (ou cartão) + categoria.
 */
function applyTransactionTypeUI() {
    const form = document.getElementById('transaction-form');
    const transfer = (document.getElementById('transaction-type').value || 'despesa') === 'transferencia';
    document.getElementById('transaction-to-account-group').classList.toggle('hidden', !transfer);
    document.getElementById('transaction-category-group').classList.toggle('hidden', transfer);
    document.getElementById('transaction-paid-group').classList.toggle('hidden', transfer);
    document.getElementById('transaction-account-label').textContent = transfer ? 'Conta de origem' : 'Conta';

    const origin = form['transaction-account'];
    const keep = origin.value;
    populateAccountOptions(origin, { includeCards: !transfer });
    if (keep && [...origin.options].some((o) => o.value === keep)) origin.value = keep;
    refreshTransferDestination();
    refreshCategoryField();
}

/** Lista de destinos: contas (sem cartão) exceto a de origem. */
function refreshTransferDestination() {
    const form = document.getElementById('transaction-form');
    const select = form['transaction-to-account'];
    if (!select) return;
    const keep = select.value;
    populateAccountOptions(select, { includeCards: false, exclude: form['transaction-account'].value, placeholder: 'Selecione a conta de destino' });
    if (keep && [...select.options].some((o) => o.value === keep)) select.value = keep;
}

function handleCategoryChipClick(e) {
    if (!e.target.classList.contains('category-chip')) return;
    setCategoryValue(document.getElementById('transaction-category'), e.target.textContent);
}

async function handleSaveAndNew(e) {
    e.preventDefault();
    const form = document.getElementById('transaction-form');
    await form.requestSubmit(document.getElementById('save-and-new-btn'));
}

// --- LÓGICA DE TRANSAÇÕES ---
const TX_PAGE_SIZE = 50;       // quantas linhas desenhar de cada vez (lista longa fica leve no iPhone)
let txVisibleCount = TX_PAGE_SIZE;

export function loadTransactionsData(transactions, accounts, currency) {
    currentCurrency = currency || 'BRL';
    const tbody = document.querySelector('#transactions-table tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const sorted = [...transactions].sort((a, b) => b.date.seconds - a.date.seconds);
    const fragment = document.createDocumentFragment();
    sorted.slice(0, txVisibleCount).forEach(t => {
        const account = accounts.find(acc => acc.id === t.accountId);
        const isTransfer = t.type === 'transferencia';
        const destination = isTransfer && t.toAccountId ? accounts.find(acc => acc.id === t.toAccountId) : null;
        let accountCell = esc(account?.name || 'N/A');
        if (isTransfer && destination) accountCell = `${esc(account?.name || 'N/A')} → ${esc(destination.name)}`;
        else if (isTransfer) accountCell += '<span class="transfer-incomplete">sem conta de destino: edite para completar</span>';
        const status = isTransfer ? 'Concluída' : (t.isPaid ? 'Pago' : 'Pendente');
        const statusClass = isTransfer ? 'status-concluida' : (t.isPaid ? 'status-pago' : 'status-pendente');
        const dateText = t.date.toDate().toLocaleDateString('pt-BR');
        const tr = document.createElement('tr');
        // No celular a linha vira um "cartão": descrição + valor, uma linha de detalhes (col-meta) e status + ações.
        // No computador as colunas normais aparecem e col-meta fica escondida (mobile.css / dashboard.css).
        tr.innerHTML = `
            <td class="col-date">${dateText}</td>
            <td class="col-desc">${esc(t.description)}</td>
            <td class="col-cat">${esc(t.category)}</td>
            <td class="col-acc">${accountCell}</td>
            <td class="col-amount ${t.type}">${formatCurrency(t.amount, currency)}</td>
            <td class="col-status ${statusClass}">${status}</td>
            <td class="col-actions transaction-actions">
                <button class="btn-action btn-edit" data-id="${t.id}" title="Editar" aria-label="Editar"><i class="fas fa-pencil-alt"></i></button>
                <button class="btn-action btn-delete" data-id="${t.id}" title="Excluir" aria-label="Excluir"><i class="fas fa-trash-alt"></i></button>
            </td>
            <td class="col-meta">${dateText} · ${esc(t.category)} · ${accountCell}${!isTransfer && !t.isPaid ? ' · <span class="meta-pending">Pendente</span>' : ''}</td>`;
        fragment.appendChild(tr);
    });
    tbody.appendChild(fragment);

    // "Mostrar mais" quando há mais lançamentos do que o desenhado
    const container = tbody.closest('.table-container');
    container?.parentElement?.querySelector('.tx-more')?.remove();
    if (sorted.length > txVisibleCount) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'btn-secondary tx-more';
        more.textContent = `Mostrar mais (${sorted.length - txVisibleCount} restantes)`;
        more.addEventListener('click', () => {
            txVisibleCount += TX_PAGE_SIZE;
            loadTransactionsData(transactions, accounts, currency);
        });
        container.insertAdjacentElement('afterend', more);
    }
}

function openNewTransactionModal() {
    openQuickAddModal();
}

function openQuickAddModal() {
    const form = document.getElementById('transaction-form');
    form.reset();
    form['transaction-id'].value = '';
    form['transaction-date'].value = timestampToDateInput(Timestamp.now());
    form['transaction-paid'].checked = true; // Garante que o checkbox começa marcado
    const selector = document.getElementById('transaction-type-selector');
    if (selector) {
        const currentActive = selector.querySelector('.active');
        if (currentActive) currentActive.classList.remove('active');
        selector.querySelector('[data-value="despesa"]').classList.add('active');
    }
    document.getElementById('transaction-type').value = 'despesa';
    document.getElementById('transaction-modal-title').textContent = 'Lançamento Rápido';
    applyTransactionTypeUI();
    openModal('transaction-modal');
}

/** Preenche a lista de categorias do tipo atual e os atalhos (mais usadas). */
function refreshCategoryField(selected = '') {
    const kind = document.getElementById('transaction-type').value || 'despesa';
    fillCategorySelect(document.getElementById('transaction-category'), { kind, selected });
    renderChips(document.getElementById('category-chips'), kind);
}

async function handleTransactionFormSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const id = form['transaction-id'].value;

    // === VALIDAÇÃO ===
    let hasErrors = false;

    // Limpar erros anteriores
    form.querySelectorAll('.form-group').forEach(g => g.classList.remove('error'));

    const type = form['transaction-type'].value;
    const isTransfer = type === 'transferencia';

    // Validar descrição (transferência tem descrição padrão)
    const description = form['transaction-description'].value.trim() || (isTransfer ? 'Transferência' : '');
    if (!description) {
        markFieldError(form['transaction-description'], 'Informe uma descrição');
        hasErrors = true;
    }

    // Validar valor
    const amount = getMoney(form['transaction-amount']);
    if (!amount || amount <= 0) {
        markFieldError(form['transaction-amount'], 'Informe um valor válido');
        hasErrors = true;
    }

    // Validar conta
    const accountId = form['transaction-account'].value;
    if (!accountId) {
        markFieldError(form['transaction-account'], isTransfer ? 'Selecione a conta de origem' : 'Selecione uma conta');
        hasErrors = true;
    }

    // Transferência: conta de destino diferente da origem
    const toAccountId = isTransfer ? form['transaction-to-account'].value : '';
    if (isTransfer && !toAccountId) {
        markFieldError(form['transaction-to-account'], 'Selecione a conta de destino');
        hasErrors = true;
    } else if (isTransfer && toAccountId === accountId) {
        markFieldError(form['transaction-to-account'], 'A conta de destino deve ser diferente da origem');
        hasErrors = true;
    }

    // Validar categoria (transferência não usa)
    const category = isTransfer ? 'Transferência' : form['transaction-category'].value.trim();
    if (!category) {
        markFieldError(form['transaction-category'], 'Informe uma categoria');
        hasErrors = true;
    }

    if (hasErrors) {
        showToast('Campos obrigatórios', 'Preencha todos os campos destacados', 'warning');
        return;
    }

    const data = {
        type,
        description: description,
        amount: amount,
        date: dateInputToTimestamp(form['transaction-date'].value),
        accountId: accountId,
        toAccountId: isTransfer ? toAccountId : null,   // só transferência tem destino (null limpa ao editar)
        category: category,
        isPaid: isTransfer ? true : form['transaction-paid'].checked   // transferência acontece na hora
    };

    // Lançamento em cartão de crédito: entra na fatura correspondente à data
    const card = userAccounts.find(a => a.id === accountId && a.type === 'cartao_credito');
    if (card) {
        if (data.type === 'transferencia') {
            markFieldError(form['transaction-account'], 'Transferência não vale para cartão');
            showToast('Conta inválida', 'Escolha uma conta (não um cartão) para transferências', 'warning');
            return;
        }
        data.isPaid = true; // a fatura é que fica pendente, não a compra
        const existing = id ? userTransactions.find(t => t.id === id) : null;
        const sameDay = existing && existing.accountId === accountId && existing.invoiceKey &&
            timestampToDateInput(existing.date) === form['transaction-date'].value;
        data.invoiceKey = sameDay ? existing.invoiceKey : invoiceKeyForDate(card, data.date.toDate());
    }

    try {
        await saveTransaction(data, id);

        // Toast de sucesso
        const isEdit = !!id;
        showToast(
            isEdit ? 'Transação atualizada!' : 'Transação adicionada!',
            `${data.type === 'receita' ? '+' : data.type === 'despesa' ? '−' : '↔'} ${formatCurrency(amount, currentCurrency)} • ${category}`,
            'success'
        );

        if (e.submitter && e.submitter.id === 'save-and-new-btn') {
            openQuickAddModal();
        } else {
            closeModal('transaction-modal');
        }
        onUpdateCallback();
    } catch (error) {
        console.error("Erro ao salvar transação:", error);
        showToast('Erro ao salvar', 'Não foi possível salvar a transação. Tente novamente.', 'error');
    }
}

// Função auxiliar para marcar campo com erro
function markFieldError(input, message) {
    const formGroup = input.closest('.form-group');
    if (formGroup) {
        formGroup.classList.add('error');
        // Adiciona mensagem de erro se não existir
        let errorText = formGroup.querySelector('.error-text');
        if (!errorText) {
            errorText = document.createElement('span');
            errorText.className = 'error-text';
            formGroup.appendChild(errorText);
        }
        errorText.textContent = message;
    }
}

async function handleTransactionActions(e) {
    const target = e.target.closest('button');
    if (!target) return;
    const transactionId = target.dataset.id;
    if (!transactionId) return;

    if (target.classList.contains('btn-delete')) {
        if (confirm('Tem certeza que deseja excluir esta transação?')) {
            try {
                await deleteTransaction(transactionId);
                onUpdateCallback();
            } catch (error) {
                console.error('Erro ao excluir transação:', error);
                alert('Não foi possível excluir a transação. Tente novamente.'); // Alert is ok for a confirmation action
            }
        }
    } else if (target.classList.contains('btn-edit')) {
        const transaction = userTransactions.find(t => t.id === transactionId);
        if (transaction && transaction.installmentGroupId) {
            showToast('Compra parcelada', 'Para editar, abra o cartão na tela Cartões.', 'warning');
            return;
        }
        if (transaction) {
            openQuickAddModal();
            const form = document.getElementById('transaction-form');
            form['transaction-id'].value = transaction.id;
            form['transaction-description'].value = transaction.description;
            setMoney(form['transaction-amount'], transaction.amount);
            form['transaction-date'].value = timestampToDateInput(transaction.date);
            form['transaction-paid'].checked = transaction.isPaid; // Define o estado do checkbox
            const typeSelector = document.getElementById('transaction-type-selector');
            if (typeSelector) {
                typeSelector.querySelector('.active').classList.remove('active');
                const btnToActivate = typeSelector.querySelector(`[data-value="${transaction.type}"]`);
                if (btnToActivate) btnToActivate.classList.add('active');
            }
            form['transaction-type'].value = transaction.type;
            applyTransactionTypeUI();
            refreshCategoryField(transaction.category);
            form['transaction-account'].value = transaction.accountId;
            refreshTransferDestination();
            if (transaction.type === 'transferencia') form['transaction-to-account'].value = transaction.toAccountId || '';
            document.getElementById('transaction-modal-title').textContent = 'Editar Transação';
        }
    }
}

// --- LÓGICA DE CONTAS E CARTÕES ---
export function loadAccountsData(accounts, currency) {
    currentCurrency = currency || 'BRL';
    const list = document.getElementById('accounts-list');
    if (!list) return;
    list.innerHTML = '';
    accounts.filter(acc => acc.type !== 'cartao_credito').forEach(acc => {
        const card = document.createElement('div');
        card.className = 'account-card';
        const typeName = acc.type.replace('_', ' ');
        card.innerHTML = `
            <div class="account-card-header"><h3>${acc.name}</h3></div>
            <p class="account-card-balance">${formatCurrency(acc.currentBalance, currency)}</p>
            <p class="account-card-type">${typeName}</p>
            <div class="account-card-actions">
                <button class="btn-action btn-edit" data-id="${acc.id}" title="Editar"><i class="fas fa-pencil-alt"></i></button>
                <button class="btn-action btn-delete" data-id="${acc.id}" title="Excluir"><i class="fas fa-trash-alt"></i></button>
            </div>`;
        list.appendChild(card);
    });
}

function openNewAccountModal() {
    const form = document.getElementById('account-form');
    form.reset();
    form['account-id'].value = '';
    document.getElementById('account-modal-title').textContent = 'Nova Conta';
    openModal('account-modal');
}

async function handleAccountFormSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const id = form['account-id'].value;
    const type = form['account-type'].value;
    const name = form['account-name'].value.trim();
    if (!name) {
        showMessage('account-message', 'Informe o nome da conta.', 'error');
        return;
    }
    const data = {
        name,
        type: type,
        initialBalance: getMoney(form['account-initial-balance']) || 0
    };

    try {
        await saveAccount(data, id);
        closeModal('account-modal');
        onUpdateCallback();
    } catch (error) {
        console.error("Erro ao salvar conta:", error);
        showMessage('account-message', 'Não foi possível salvar a conta. Tente novamente.', 'error');
    }
}

async function handleAccountActions(e) {
    const button = e.target.closest('button');
    if (!button) return;
    const id = button.dataset.id;
    if (!id) return;

    if (button.classList.contains('btn-edit')) {
        const acc = userAccounts.find(a => a.id === id);
        if (acc) {
            const form = document.getElementById('account-form');
            form.reset();
            form['account-id'].value = acc.id;
            form['account-name'].value = acc.name;
            form['account-type'].value = acc.type;

            setMoney(form['account-initial-balance'], acc.initialBalance);

            document.getElementById('account-modal-title').textContent = 'Editar Conta';
            openModal('account-modal');
        }
    } else if (button.classList.contains('btn-delete')) {
        const linked = userTransactions.filter(t => t.type === 'transferencia' && (t.accountId === id || t.toAccountId === id)).length;
        const transferNote = linked ? `\n\n${linked} transferência(s) ligada(s) a esta conta ficam no histórico das outras contas como "Transferência" (entrada ou saída), para o saldo delas não mudar.` : '';
        if (confirm('Tem certeza que deseja excluir esta conta? Todas as transações associadas a ela também serão removidas.' + transferNote)) {
            try {
                await deleteAccount(id);
                onUpdateCallback();
            } catch (error) {
                console.error("Erro ao excluir conta:", error);
                alert("Não foi possível excluir a conta. Verifique se existem transações associadas.");
            }
        }
    }
}



function populateAccountOptions(selectElement, { includeCards = true, exclude = null, placeholder = 'Selecione' } = {}) {
    if (!selectElement) return;
    const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const accounts = userAccounts.filter(a => a.type !== 'cartao_credito' && a.id !== exclude);
    const cards = includeCards ? userAccounts.filter(a => a.type === 'cartao_credito') : [];
    let html = `<option value="">${esc(placeholder)}</option>`;
    if (accounts.length) {
        html += '<optgroup label="Contas">' + accounts.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('') + '</optgroup>';
    }
    if (cards.length) {
        html += '<optgroup label="Cartões de crédito">' + cards.map(c => `<option value="${esc(c.id)}">${esc(c.name)} (cartão)</option>`).join('') + '</optgroup>';
    }
    selectElement.innerHTML = html;
}


/** Campo de CSV: aspas quando preciso e proteção contra "injeção de fórmula" (=, +, -, @ no começo). */
function csvField(value, isText = true) {
    let text = String(value ?? '');
    if (isText && /^[=+\-@]/.test(text)) text = `'${text}`;   // só em texto: o valor (-11,29) precisa continuar sendo número
    return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Exporta TODOS os lançamentos em CSV no padrão brasileiro (";" e vírgula decimal, UTF-8 com BOM):
 * abre direto no Excel, Numbers e Planilhas. No iPhone usa a folha de compartilhamento.
 * Despesa sai negativa; transferência mostra "Origem → Destino".
 */
async function exportToCSV() {
    const accountName = (id) => userAccounts.find(a => a.id === id)?.name || '';
    const header = ['Data', 'Descrição', 'Categoria', 'Conta', 'Tipo', 'Valor', 'Situação'];
    const rows = [...userTransactions]
        .sort((a, b) => a.date.seconds - b.date.seconds)
        .map(t => {
            const isTransfer = t.type === 'transferencia';
            const account = isTransfer
                ? `${accountName(t.accountId)} → ${accountName(t.toAccountId) || '(sem destino)'}`
                : accountName(t.accountId);
            const signed = t.type === 'despesa' ? -t.amount : t.amount;
            const type = { despesa: 'Despesa', receita: 'Receita', transferencia: 'Transferência' }[t.type] || t.type;
            return [
                t.date.toDate().toLocaleDateString('pt-BR'), t.description, t.category, account, type,
                signed.toFixed(2).replace('.', ','),
                isTransfer ? 'Concluída' : (t.isPaid ? 'Pago' : 'Pendente'),
            ];
        });
    const csv = '\uFEFF' + [header, ...rows].map(row => row.map((value, col) => csvField(value, col !== 5)).join(';')).join('\r\n');
    const name = `gafin-transacoes-${new Date().toISOString().slice(0, 10)}.csv`;
    const file = new File([csv], name, { type: 'text/csv;charset=utf-8' });

    try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: 'Transações do Gafin' });
            return;
        }
    } catch (error) {
        if (error.name === 'AbortError') return;   // fechou a folha de compartilhamento
    }
    const url = URL.createObjectURL(file);
    const link = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast('CSV exportado', `${rows.length} lançamentos`, 'success');
}

