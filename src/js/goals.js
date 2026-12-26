// js/goals.js — Objetivos: criar/editar, aportes com histórico, prazo e ritmo, resumo, ordenação
import { formatCurrency } from './utils.js';
import { openModal, closeModal, showToast, showMessage } from './ui.js';
import { saveGoal, deleteGoal, saveGoalContribution, deleteGoalContribution } from './db/repository.js';
import { Timestamp, dateInputToTimestamp, timestampToDateInput } from './db/timestamp.js';
import { getMoney, setMoney } from './money-input.js';
import {
    goalSaved, analyzeGoal, sortGoals, summarizeGoals, formatPercent,
    GOAL_ICONS, GOAL_COLORS, DEFAULT_ICON, DEFAULT_COLOR, MILESTONES, PRIORITIES,
} from './goals-logic.js';

const SORT_KEY = 'gafin.goalsSort';
const PACE_LABEL = { no_ritmo: 'No ritmo', adiantado: 'Adiantado', atrasado: 'Atrasado', vencido: 'Prazo vencido' };
const DAYS_PER_MONTH = 30.4375;

const state = {
    goals: [], accounts: [], contributions: [],
    onUpdate: async () => {},
    currency: 'BRL',
    sort: 'prazo',
    showArchived: false,
    openHistory: new Set(),
};

const $ = (id) => document.getElementById(id);
const money = (v) => formatCurrency(v, state.currency);
const fmtDate = (d) => d.toLocaleDateString('pt-BR');
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeIcon = (i) => (GOAL_ICONS.includes(i) ? i : DEFAULT_ICON);
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : DEFAULT_COLOR);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function monthYear(date) {
    return date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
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
const clearErrors = (formId) => $(formId).querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));
const hideMessage = (id) => $(id)?.classList.add('hidden');

// ============================================================== inicialização ==

export function initGoals(goals, accounts, contributions, onUpdate) {
    state.goals = goals;
    state.accounts = accounts;
    state.contributions = contributions;
    state.onUpdate = onUpdate;
    try { state.sort = localStorage.getItem(SORT_KEY) || 'prazo'; } catch (_) { /* storage indisponível */ }

    $('add-goal-btn')?.addEventListener('click', () => openGoalModal());
    $('goal-form')?.addEventListener('submit', handleGoalSubmit);
    $('goals-list')?.addEventListener('click', handleListClick);

    $('goals-sort')?.addEventListener('change', (e) => {
        state.sort = e.target.value;
        try { localStorage.setItem(SORT_KEY, state.sort); } catch (_) { /* ignora */ }
        render();
    });
    $('goals-archived-toggle')?.addEventListener('click', () => {
        state.showArchived = !state.showArchived;
        render();
    });

    $('goal-icon-picker')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-icon]');
        if (btn) selectPicker('goal-icon-picker', 'goal-icon', btn.dataset.icon, 'icon');
    });
    $('goal-color-picker')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-color]');
        if (btn) selectPicker('goal-color-picker', 'goal-color', btn.dataset.color, 'color');
    });

    $('contribution-form')?.addEventListener('submit', handleContributionSubmit);
    $('contribution-type-selector')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-value]');
        if (btn) setContributionType(btn.dataset.value);
    });
}

/** Chamado pelo main.js sempre que os dados mudam ou a página abre. */
export function loadGoalsData(goals, accounts, contributions, currency) {
    state.goals = goals;
    state.accounts = accounts;
    state.contributions = contributions;
    state.currency = currency || 'BRL';
    render();
}

// ================================================================= renderização ==

function buildItems() {
    return state.goals.map((goal) => {
        const linkedAccount = goal.linkedAccountId ? state.accounts.find((a) => a.id === goal.linkedAccountId) || null : null;
        const saved = goalSaved(goal, { linkedAccount, contributions: state.contributions });
        return { goal, linkedAccount, saved, analysis: analyzeGoal(goal, saved) };
    });
}

function render() {
    const list = $('goals-list');
    if (!list) return;
    const items = buildItems();

    renderSummary(items);

    const sortSelect = $('goals-sort');
    if (sortSelect) sortSelect.value = state.sort;

    const archivedCount = items.filter((i) => i.goal.archived).length;
    const toggle = $('goals-archived-toggle');
    if (toggle) {
        toggle.classList.toggle('hidden', archivedCount === 0);
        toggle.textContent = state.showArchived ? 'Ocultar arquivados' : `Mostrar arquivados (${archivedCount})`;
    }

    const visible = sortGoals(items.filter((i) => state.showArchived || !i.goal.archived), state.sort);
    if (items.length === 0) {
        list.innerHTML = '<div class="cards-empty" style="grid-column: 1 / -1"><i class="fas fa-bullseye"></i><p><strong>Nenhum objetivo ainda</strong></p><p>Crie um objetivo, defina um prazo e acompanhe quanto falta para chegar lá.</p></div>';
    } else if (visible.length === 0) {
        list.innerHTML = '<div class="cards-empty" style="grid-column: 1 / -1"><p>Todos os seus objetivos estão arquivados.</p></div>';
    } else {
        list.innerHTML = visible.map(renderGoal).join('');
    }
}

function renderSummary(items) {
    const box = $('goals-summary');
    if (!box) return;
    const active = items.filter((i) => !i.goal.archived);
    if (active.length === 0) { box.innerHTML = ''; return; }
    const s = summarizeGoals(items);

    let nextHtml = '<strong>—</strong><div class="sub">Nenhum objetivo com prazo</div>';
    if (s.next) {
        const d = s.next.analysis.daysLeft;
        const when = d < 0 ? `venceu há ${plural(-d, 'dia', 'dias')}` : d === 0 ? 'vence hoje' : `em ${plural(d, 'dia', 'dias')}`;
        nextHtml = `<strong>${fmtDate(s.next.analysis.deadline)}</strong><div class="sub">${esc(s.next.goal.name)} · ${when}</div>`;
    }

    box.innerHTML = `
        <div class="summary-tile">
            <small>Total guardado</small><strong>${money(s.totalSaved)}</strong>
            <div class="sub">de ${money(s.totalTarget)} · ${formatPercent(s.percent)}</div>
            <div class="goal-bar"><div class="goal-bar-fill" style="width:${s.percent.toFixed(1)}%"></div></div>
        </div>
        <div class="summary-tile">
            <small>Objetivos</small><strong>${s.inProgress}</strong>
            <div class="sub">em andamento · ${plural(s.completed, 'concluído', 'concluídos')}</div>
        </div>
        <div class="summary-tile"><small>Próximo prazo</small>${nextHtml}</div>`;
}

function renderGoal({ goal, linkedAccount, saved, analysis: a }) {
    const color = safeColor(goal.color);
    const icon = safeIcon(goal.icon);
    const isManual = !linkedAccount;
    const goalContribs = state.contributions.filter((c) => c.goalId === goal.id)
        .sort((x, y) => y.date.toMillis() - x.date.toMillis());

    // etiquetas
    const chips = [];
    if (a.completed) chips.push('<span class="chip chip-concluido"><i class="fas fa-check"></i> Concluído</span>');
    else if (a.pace) chips.push(`<span class="chip chip-${a.pace}">${PACE_LABEL[a.pace]}</span>`);
    if (goal.priority === 'alta') chips.push('<span class="chip chip-prio-alta">Prioridade alta</span>');
    if (goal.priority === 'baixa') chips.push('<span class="chip chip-prio-baixa">Prioridade baixa</span>');
    if (goal.archived) chips.push('<span class="chip chip-futura">Arquivado</span>');

    // barra e marcos
    const ticks = [25, 50, 75].map((m) => `<div class="goal-bar-tick" style="left:${m}%"></div>`).join('');
    const milestones = MILESTONES.map((m) => `<span class="${a.reachedMilestones.includes(m) ? 'reached' : ''}">${m}%</span>`).join('');

    // fatos
    const facts = [];
    if (linkedAccount) {
        facts.push(`<li><i class="fas fa-link"></i><span>Acompanha o saldo de <b>${esc(linkedAccount.name)}</b></span></li>`);
    }
    if (a.completed) {
        facts.push('<li><i class="fas fa-trophy"></i><span><b>Meta atingida!</b> Você pode arquivar este objetivo.</span></li>');
    } else {
        facts.push(`<li><i class="fas fa-flag-checkered"></i><span>Faltam <b>${money(a.remaining)}</b></span></li>`);
        if (a.deadline) {
            if (a.daysLeft > 0) facts.push(`<li><i class="fas fa-calendar-day"></i><span>Prazo: <b>${fmtDate(a.deadline)}</b> (em ${plural(a.daysLeft, 'dia', 'dias')})</span></li>`);
            else if (a.daysLeft === 0) facts.push('<li><i class="fas fa-calendar-day"></i><span>O prazo é <b>hoje</b></span></li>');
            else facts.push(`<li><i class="fas fa-calendar-day"></i><span>O prazo era <b>${fmtDate(a.deadline)}</b> (há ${plural(a.overdueDays, 'dia', 'dias')})</span></li>`);
            if (a.monthlyNeeded != null) {
                facts.push(`<li><i class="fas fa-piggy-bank"></i><span>Guarde <b>${money(a.monthlyNeeded)}</b> por mês (${plural(a.monthsLeft, 'mês', 'meses')})</span></li>`);
            }
            if (a.pace === 'atrasado' && a.behind > 0) {
                facts.push(`<li><i class="fas fa-triangle-exclamation"></i><span>Você está <b>${money(a.behind)}</b> abaixo do esperado para hoje</span></li>`);
            }
        }
        if (a.forecastDate) {
            let vs = '';
            if (a.forecastVsDeadlineDays != null) {
                const days = a.forecastVsDeadlineDays;
                const months = Math.max(1, Math.round(Math.abs(days) / DAYS_PER_MONTH));
                if (days >= 15) vs = ` · ${plural(months, 'mês', 'meses')} antes do prazo`;
                else if (days <= -15) vs = ` · ${plural(months, 'mês', 'meses')} depois do prazo`;
                else vs = ' · perto do prazo';
            }
            facts.push(`<li><i class="fas fa-chart-line"></i><span>Previsão no seu ritmo: <b>${esc(monthYear(a.forecastDate))}</b>${vs}</span></li>`);
        } else {
            facts.push('<li><i class="fas fa-chart-line"></i><span>Previsão: aparece depois de algumas semanas de progresso</span></li>');
        }
    }

    // ações
    const actions = [];
    if (isManual && !goal.archived) {
        actions.push(`<button class="btn-primary" data-action="contribute" data-id="${esc(goal.id)}"><i class="fas fa-plus"></i> Guardar dinheiro</button>`);
    }
    if (isManual && (goalContribs.length > 0 || goal.currentAmount > 0)) {
        const open = state.openHistory.has(goal.id);
        actions.push(`<button class="btn-secondary" data-action="history" data-id="${esc(goal.id)}"><i class="fas fa-clock-rotate-left"></i> ${open ? 'Ocultar histórico' : `Histórico (${goalContribs.length})`}</button>`);
    }

    // histórico
    let history = '';
    if (isManual && state.openHistory.has(goal.id)) {
        const rows = goalContribs.map((c) => {
            const deposit = c.amount >= 0;
            const where = c.accountName ? ` · ${deposit ? 'saiu de' : 'voltou para'} ${esc(c.accountName)}` : '';
            return `
            <div class="item-row">
                <div class="item-main">
                    <strong>${deposit ? 'Guardou' : 'Retirou'}${c.note ? ` · ${esc(c.note)}` : ''}</strong>
                    <small>${fmtDate(c.date.toDate())}${where}</small>
                </div>
                <div class="item-amount ${deposit ? 'plus' : 'minus'}">${deposit ? '+' : '−'} ${money(Math.abs(c.amount))}</div>
                <div class="item-actions"><button class="btn-action btn-delete" data-action="delete-contribution" data-id="${esc(c.id)}" title="Excluir"><i class="fas fa-trash-alt"></i></button></div>
            </div>`;
        }).join('');
        const initial = goal.currentAmount > 0
            ? `<div class="item-row"><div class="item-main"><strong>Valor inicial</strong><small>Antes dos aportes</small></div><div class="item-amount">${money(goal.currentAmount)}</div></div>` : '';
        history = `<div class="goal-history">${rows || '<p class="empty-line">Nenhum aporte ainda.</p>'}${initial}</div>`;
    }

    return `
    <article class="goal-item ${a.completed ? 'is-completed' : ''} ${goal.archived ? 'is-archived' : ''}" style="--goal-color:${color}">
        <header class="goal-item-head">
            <span class="goal-icon"><i class="fas ${icon}"></i></span>
            <div class="goal-title"><h3>${esc(goal.name)}</h3><div class="goal-chips">${chips.join('')}</div></div>
            <div class="goal-head-actions">
                <button class="btn-action" data-action="edit" data-id="${esc(goal.id)}" title="Editar"><i class="fas fa-pencil-alt"></i></button>
                <button class="btn-action" data-action="archive" data-id="${esc(goal.id)}" title="${goal.archived ? 'Desarquivar' : 'Arquivar'}"><i class="fas ${goal.archived ? 'fa-box-open' : 'fa-box-archive'}"></i></button>
                <button class="btn-action btn-delete" data-action="delete" data-id="${esc(goal.id)}" title="Excluir"><i class="fas fa-trash-alt"></i></button>
            </div>
        </header>
        <div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(a.percent)}">
            <div class="goal-bar-fill" style="width:${a.percent.toFixed(1)}%"></div>${ticks}
        </div>
        <div class="goal-milestones">${milestones}</div>
        <div class="goal-values"><strong>${money(saved)}</strong> de ${money(a.target)}<span class="goal-percent">${formatPercent(a.percent)}</span></div>
        <ul class="goal-facts">${facts.join('')}</ul>
        ${actions.length ? `<div class="goal-actions">${actions.join('')}</div>` : ''}
        ${history}
    </article>`;
}

// ================================================================== interações ==

async function handleListClick(e) {
    const button = e.target.closest('[data-action]');
    if (!button) return;
    const id = button.dataset.id;
    const goal = state.goals.find((g) => g.id === id);

    switch (button.dataset.action) {
        case 'edit': if (goal) openGoalModal(goal); break;
        case 'contribute': if (goal) openContributionModal(goal); break;
        case 'history':
            if (state.openHistory.has(id)) state.openHistory.delete(id); else state.openHistory.add(id);
            render();
            break;
        case 'archive': if (goal) await toggleArchive(goal); break;
        case 'delete': if (goal) await removeGoal(goal); break;
        case 'delete-contribution': await removeContribution(id); break;
    }
}

async function toggleArchive(goal) {
    try {
        await saveGoal({ archived: !goal.archived }, goal.id);
        await state.onUpdate();
        showToast(goal.archived ? 'Objetivo desarquivado' : 'Objetivo arquivado', goal.name, 'success');
    } catch (error) {
        console.error('Erro ao arquivar objetivo:', error);
        showToast('Erro', 'Não foi possível atualizar o objetivo.', 'error');
    }
}

async function removeGoal(goal) {
    const withAccount = state.contributions.some((c) => c.goalId === goal.id && c.accountId);
    const extra = withAccount ? '\n\nOs valores que saíram de contas para este objetivo voltam para o saldo delas.' : '';
    if (!confirm(`Excluir o objetivo "${goal.name}" e todo o histórico de aportes?${extra}`)) return;
    try {
        await deleteGoal(goal.id);
        state.openHistory.delete(goal.id);
        await state.onUpdate();
        showToast('Objetivo excluído', goal.name, 'success');
    } catch (error) {
        console.error('Erro ao excluir objetivo:', error);
        showToast('Erro', 'Não foi possível excluir o objetivo.', 'error');
    }
}

async function removeContribution(id) {
    const c = state.contributions.find((x) => x.id === id);
    if (!c) return;
    const extra = c.accountId ? ' O valor volta para o saldo da conta de origem.' : '';
    if (!confirm(`Excluir este lançamento do histórico?${extra}`)) return;
    try {
        await deleteGoalContribution(id);
        await state.onUpdate();
        showToast('Lançamento excluído', '', 'success');
    } catch (error) {
        console.error('Erro ao excluir aporte:', error);
        showToast('Erro', 'Não foi possível excluir o lançamento.', 'error');
    }
}

// ================================================================ modal: objetivo ==

function selectPicker(pickerId, hiddenId, value, attr) {
    $(hiddenId).value = value;
    $(pickerId).querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === value)));
}

function buildPickers(icon, color) {
    $('goal-icon-picker').innerHTML = GOAL_ICONS.map((i) =>
        `<button type="button" data-icon="${i}" aria-label="Ícone ${i.replace('fa-', '')}" aria-pressed="false"><i class="fas ${i}"></i></button>`).join('');
    const colors = $('goal-color-picker');
    colors.classList.add('colors');
    colors.innerHTML = GOAL_COLORS.map((c) =>
        `<button type="button" data-color="${c}" style="background:${c}" aria-label="Cor ${c}" aria-pressed="false"></button>`).join('');
    selectPicker('goal-icon-picker', 'goal-icon', icon, 'icon');
    selectPicker('goal-color-picker', 'goal-color', color, 'color');
}

function openGoalModal(goal = null) {
    const form = $('goal-form');
    form.reset();
    clearErrors('goal-form');
    hideMessage('goal-message');
    $('goal-id').value = goal ? goal.id : '';
    $('goal-modal-title').textContent = goal ? 'Editar Objetivo' : 'Novo Objetivo';

    buildPickers(goal ? safeIcon(goal.icon) : DEFAULT_ICON, goal ? safeColor(goal.color) : DEFAULT_COLOR);

    const select = $('goal-linked-account');
    let options = state.accounts.filter((a) => a.type === 'poupanca' || a.type === 'investimento');
    const linked = goal && goal.linkedAccountId ? state.accounts.find((a) => a.id === goal.linkedAccountId) : null;
    if (linked && !options.includes(linked)) options = [...options, linked];
    select.innerHTML = '<option value="">Nenhuma (aportes manuais)</option>' +
        options.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');

    if (goal) {
        $('goal-name').value = goal.name;
        setMoney($('goal-target-amount'), goal.targetAmount);
        $('goal-deadline').value = goal.deadline || '';
        $('goal-priority').value = goal.priority || 'media';
        setMoney($('goal-current-amount'), goal.currentAmount || null);
        select.value = goal.linkedAccountId || '';
    } else {
        $('goal-priority').value = 'media';
    }
    openModal('goal-modal');
}

async function handleGoalSubmit(e) {
    e.preventDefault();
    clearErrors('goal-form');
    const id = $('goal-id').value;

    const name = $('goal-name').value.trim();
    const target = getMoney($('goal-target-amount'));
    const deadline = $('goal-deadline').value || null;
    const initial = getMoney($('goal-current-amount')) || 0;

    let invalid = false;
    if (!name) { fieldError('goal-name', 'Informe o nome do objetivo'); invalid = true; }
    if (!Number.isFinite(target) || target <= 0) { fieldError('goal-target-amount', 'O valor alvo deve ser maior que zero'); invalid = true; }
    if (initial < 0) { fieldError('goal-current-amount', 'O valor inicial não pode ser negativo'); invalid = true; }
    if (!id && deadline && deadline < timestampToDateInput(Timestamp.now())) {
        fieldError('goal-deadline', 'Escolha uma data futura'); invalid = true;
    }
    if (invalid) return;

    const data = {
        name,
        targetAmount: target,
        currentAmount: initial,
        deadline,
        priority: $('goal-priority').value,
        icon: safeIcon($('goal-icon').value),
        color: safeColor($('goal-color').value),
        linkedAccountId: $('goal-linked-account').value || null,
    };
    if (!id) data.archived = false;

    // O ritmo conta a partir do dia em que o prazo foi definido (ou alterado)
    const previous = id ? state.goals.find((g) => g.id === id) : null;
    if (deadline && (!previous || previous.deadline !== deadline)) {
        const linkedAccount = data.linkedAccountId ? state.accounts.find((a) => a.id === data.linkedAccountId) : null;
        data.paceStartAt = Date.now();
        data.paceStartAmount = goalSaved({ ...data, id }, { linkedAccount, contributions: state.contributions });
    } else if (!deadline) {
        data.paceStartAt = null;
        data.paceStartAmount = null;
    }

    try {
        await saveGoal(data, id || null);
        closeModal('goal-modal');
        await state.onUpdate();
        showToast(id ? 'Objetivo atualizado!' : 'Objetivo criado!', name, 'success');
    } catch (error) {
        console.error('Erro ao salvar objetivo:', error);
        showMessage('goal-message', 'Não foi possível salvar o objetivo. Tente novamente.', 'error');
    }
}

// ========================================================== modal: guardar/retirar ==

let contributionGoal = null;

function currentSaved(goal) {
    return goalSaved(goal, { contributions: state.contributions });
}

function setContributionType(type) {
    $('contribution-type').value = type;
    $('contribution-type-selector').querySelectorAll('.sg-btn').forEach((b) => b.classList.toggle('active', b.dataset.value === type));
    const deposit = type === 'deposit';
    $('contribution-title').textContent = deposit ? 'Guardar dinheiro' : 'Retirar dinheiro';
    $('contribution-account-label').textContent = deposit ? 'Tirar da conta' : 'Devolver para a conta';
    $('contribution-account-help').textContent = deposit
        ? 'O valor sai do saldo da conta e passa a contar só no objetivo.'
        : 'O valor volta para o saldo da conta escolhida.';
}

function openContributionModal(goal) {
    contributionGoal = goal;
    $('contribution-form').reset();
    clearErrors('contribution-form');
    hideMessage('contribution-message');
    $('contribution-goal-id').value = goal.id;
    setContributionType('deposit');

    const saved = currentSaved(goal);
    $('contribution-info').innerHTML = `<strong>${esc(goal.name)}</strong><br>Guardado ${money(saved)} de ${money(goal.targetAmount)} · faltam ${money(Math.max(0, goal.targetAmount - saved))}`;
    $('contribution-date').value = timestampToDateInput(Timestamp.now());

    const accounts = state.accounts.filter((a) => a.type !== 'cartao_credito');
    $('contribution-account').innerHTML = '<option value="">Não movimentar nenhuma conta</option>' +
        accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${money(a.currentBalance || 0)})</option>`).join('');
    openModal('goal-contribution-modal');
}

async function handleContributionSubmit(e) {
    e.preventDefault();
    clearErrors('contribution-form');
    const goal = contributionGoal;
    if (!goal) return;

    const type = $('contribution-type').value;
    const amount = getMoney($('contribution-amount'));
    const dateValue = $('contribution-date').value;
    const savedBefore = currentSaved(goal);

    let invalid = false;
    if (!Number.isFinite(amount) || amount <= 0) { fieldError('contribution-amount', 'Informe um valor válido'); invalid = true; }
    else if (type === 'withdraw' && amount > savedBefore + 0.004) {
        fieldError('contribution-amount', `Você só tem ${money(savedBefore)} guardado`); invalid = true;
    }
    if (!dateValue) { fieldError('contribution-date', 'Informe a data'); invalid = true; }
    if (invalid) return;

    const account = state.accounts.find((a) => a.id === $('contribution-account').value);
    const signed = type === 'withdraw' ? -amount : amount;
    try {
        await saveGoalContribution({
            goalId: goal.id,
            amount: signed,
            date: dateInputToTimestamp(dateValue),
            accountId: account ? account.id : null,
            accountName: account ? account.name : null,
            note: $('contribution-note').value.trim() || null,
        });
        state.openHistory.add(goal.id);
        closeModal('goal-contribution-modal');
        await state.onUpdate();

        const justCompleted = savedBefore < goal.targetAmount - 0.004 && savedBefore + signed >= goal.targetAmount - 0.004;
        if (justCompleted) showToast('Objetivo concluído! 🎉', `${goal.name} — meta de ${money(goal.targetAmount)} atingida`, 'success', 7000);
        else showToast(type === 'withdraw' ? 'Retirada registrada' : 'Valor guardado!', `${money(amount)} · ${goal.name}`, 'success');
    } catch (error) {
        console.error('Erro ao registrar aporte:', error);
        showMessage('contribution-message', 'Não foi possível registrar. Tente novamente.', 'error');
    }
}
