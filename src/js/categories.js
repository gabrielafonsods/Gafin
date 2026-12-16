// js/categories.js — tela Categorias + ajudantes para os campos de categoria dos formulários
import { openModal, closeModal, showToast, showMessage } from './ui.js';
import { saveCategory, updateCategory, deleteCategory } from './db/repository.js';
import {
    categoriesForKind, findDuplicate, usageCounts, topCategoryNames, defaultMoveTarget,
    CATEGORY_ICONS, CATEGORY_COLORS, KIND_LABEL,
} from './categories-logic.js';

const NEW_OPTION = '__new__';

const state = {
    categories: [], transactions: [], budgets: [],
    onUpdate: async () => {},
    tab: 'despesa',
    onCreated: null,      // chamado com o nome quando a categoria é criada a partir de um formulário
    deleting: null,
};

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeIcon = (i) => (CATEGORY_ICONS.includes(i) ? i : 'fa-tag');
const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#64748b');
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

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

// ======================================================= ajudantes p/ formulários ==

/** Preenche um <select> com as categorias do tipo + "＋ Nova categoria…". */
export function fillCategorySelect(select, { kind = 'despesa', selected = '', placeholder = 'Selecione a categoria', allowNew = true } = {}) {
    if (!select) return;
    const names = categoriesForKind(state.categories, kind).map((c) => c.name);
    let html = `<option value="">${esc(placeholder)}</option>`;
    html += names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
    // categoria antiga que não está mais na lista (ex.: lançamento antigo): mantém visível
    if (selected && !names.includes(selected)) html += `<option value="${esc(selected)}">${esc(selected)}</option>`;
    if (allowNew) html += `<option value="${NEW_OPTION}">＋ Nova categoria…</option>`;
    select.innerHTML = html;
    select.value = selected || '';
    select.dataset.prev = select.value;
}

/** Seleciona uma categoria pelo nome (acrescenta a opção se ainda não existir). */
export function setCategoryValue(select, name) {
    if (!select) return;
    if (name && ![...select.options].some((o) => o.value === name)) {
        const option = new Option(name, name);
        select.insertBefore(option, select.querySelector(`option[value="${NEW_OPTION}"]`));
    }
    select.value = name || '';
    select.dataset.prev = select.value;
}

/** Faz a opção "Nova categoria…" abrir o cadastro; ao salvar, a nova categoria já fica selecionada. */
export function bindNewCategory(select, getKind) {
    if (!select || select.dataset.newBound) return;
    select.dataset.newBound = '1';
    select.addEventListener('change', () => {
        if (select.value !== NEW_OPTION) { select.dataset.prev = select.value; return; }
        select.value = select.dataset.prev || '';
        openCategoryModal({
            kind: getKind(),
            onCreated: (name) => {
                fillCategorySelect(select, { kind: getKind(), selected: name });
            },
        });
    });
}

/** Atalhos (chips) com as categorias mais usadas do tipo. */
export function renderCategoryChips(container, kind, limit = 5) {
    if (!container) return;
    container.innerHTML = topCategoryNames(state.categories, state.transactions, kind, limit)
        .map((name) => `<button type="button" class="category-chip">${esc(name)}</button>`).join('');
}

// ============================================================== inicialização ==

export function initCategories(categories, transactions, budgets, onUpdate) {
    state.categories = categories;
    state.transactions = transactions;
    state.budgets = budgets;
    state.onUpdate = onUpdate;

    $('add-category-btn')?.addEventListener('click', () => openCategoryModal({ kind: state.tab }));
    $('categories-tabs')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tab]');
        if (btn) { state.tab = btn.dataset.tab; render(); }
    });
    $('categories-list')?.addEventListener('click', handleListClick);

    $('category-form')?.addEventListener('submit', handleCategorySubmit);
    $('category-kind-selector')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-value]');
        if (btn) setKind(btn.dataset.value);
    });
    $('category-icon-picker')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-icon]');
        if (btn) selectPicker('category-icon-picker', 'category-icon', btn.dataset.icon, 'icon');
    });
    $('category-color-picker')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-color]');
        if (btn) selectPicker('category-color-picker', 'category-color', btn.dataset.color, 'color');
    });
    $('category-delete-form')?.addEventListener('submit', handleDeleteSubmit);
}

export function loadCategoriesData(categories, transactions, budgets) {
    state.categories = categories;
    state.transactions = transactions;
    state.budgets = budgets;
    render();
}

// ================================================================= renderização ==

function render() {
    const list = $('categories-list');
    if (!list) return;

    const counts = usageCounts(state.categories, state.transactions, state.budgets);
    const tabs = [
        { key: 'despesa', label: 'Despesas' },
        { key: 'receita', label: 'Receitas' },
    ];
    $('categories-tabs').innerHTML = tabs.map((t) => {
        const n = categoriesForKind(state.categories, t.key).length;
        return `<button type="button" role="tab" class="pay-tab${t.key === state.tab ? ' active' : ''}" data-tab="${t.key}" aria-selected="${t.key === state.tab}">${t.label} <span class="pay-tab-count">${n}</span></button>`;
    }).join('');

    const items = categoriesForKind(state.categories, state.tab);
    if (items.length === 0) {
        list.innerHTML = '<p class="empty-line pay-empty">Nenhuma categoria aqui ainda. Toque em "Nova categoria".</p>';
        return;
    }
    list.innerHTML = items.map((c) => {
        const use = counts.get(c.id) || { transactions: 0, budgets: 0 };
        const usage = use.transactions === 0 && use.budgets === 0
            ? 'Sem uso ainda'
            : [use.transactions ? plural(use.transactions, 'lançamento', 'lançamentos') : '', use.budgets ? plural(use.budgets, 'orçamento', 'orçamentos') : ''].filter(Boolean).join(' · ');
        const both = c.kind === 'ambas' ? ' <span class="chip chip-futura">Despesa e receita</span>' : '';
        return `
        <div class="cat-row">
            <span class="cat-icon" style="--cat-color:${safeColor(c.color)}"><i class="fas ${safeIcon(c.icon)}"></i></span>
            <div class="cat-main"><strong>${esc(c.name)}${both}</strong><small>${usage}</small></div>
            <div class="cat-actions">
                <button class="btn-action" data-action="edit" data-id="${esc(c.id)}" title="Editar"><i class="fas fa-pencil-alt"></i></button>
                <button class="btn-action btn-delete" data-action="delete" data-id="${esc(c.id)}" title="Excluir"><i class="fas fa-trash-alt"></i></button>
            </div>
        </div>`;
    }).join('');
}

function handleListClick(e) {
    const button = e.target.closest('[data-action]');
    if (!button) return;
    const category = state.categories.find((c) => c.id === button.dataset.id);
    if (!category) return;
    if (button.dataset.action === 'edit') openCategoryModal({ category });
    else if (button.dataset.action === 'delete') startDelete(category);
}

// ============================================================ modal: categoria ==

function selectPicker(pickerId, hiddenId, value, attr) {
    $(hiddenId).value = value;
    $(pickerId).querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset[attr] === value)));
}

function setKind(kind) {
    $('category-kind').value = kind;
    $('category-kind-selector').querySelectorAll('.sg-btn').forEach((b) => b.classList.toggle('active', b.dataset.value === kind));
}

function openCategoryModal({ category = null, kind = 'despesa', onCreated = null } = {}) {
    $('category-form').reset();
    $('category-form').querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));
    $('category-message').classList.add('hidden');
    state.onCreated = category ? null : onCreated;

    $('category-id').value = category ? category.id : '';
    $('category-modal-title').textContent = category ? 'Editar categoria' : 'Nova categoria';
    setKind(category ? category.kind : (kind === 'receita' ? 'receita' : kind === 'transferencia' ? 'ambas' : 'despesa'));

    $('category-icon-picker').innerHTML = CATEGORY_ICONS.map((i) =>
        `<button type="button" data-icon="${i}" aria-label="Ícone ${i.replace('fa-', '')}" aria-pressed="false"><i class="fas ${i}"></i></button>`).join('');
    const colors = $('category-color-picker');
    colors.classList.add('colors');
    colors.innerHTML = CATEGORY_COLORS.map((c) =>
        `<button type="button" data-color="${c}" style="background:${c}" aria-label="Cor ${c}" aria-pressed="false"></button>`).join('');
    selectPicker('category-icon-picker', 'category-icon', category ? safeIcon(category.icon) : 'fa-tag', 'icon');
    selectPicker('category-color-picker', 'category-color', category ? safeColor(category.color) : CATEGORY_COLORS[0], 'color');

    if (category) $('category-name').value = category.name;
    openModal('category-modal');
}

async function handleCategorySubmit(e) {
    e.preventDefault();
    $('category-form').querySelectorAll('.form-group').forEach((g) => g.classList.remove('error'));
    const id = $('category-id').value;
    const name = $('category-name').value.trim().replace(/\s+/g, ' ');

    if (!name) { fieldError('category-name', 'Informe o nome da categoria'); return; }
    const duplicate = findDuplicate(state.categories, name, id || null);
    if (duplicate) { fieldError('category-name', `Já existe a categoria "${duplicate.name}"`); return; }

    const data = {
        name,
        kind: $('category-kind').value,
        icon: safeIcon($('category-icon').value),
        color: safeColor($('category-color').value),
    };
    const onCreated = state.onCreated;
    try {
        let moved = 0;
        if (id) moved = await updateCategory(id, data);
        else await saveCategory(data);
        closeModal('category-modal');
        await state.onUpdate();
        if (id) showToast('Categoria atualizada!', moved ? `${name} · ${plural(moved, 'item ajustado', 'itens ajustados')}` : name, 'success');
        else showToast('Categoria criada!', name, 'success');
        if (!id && onCreated) onCreated(name);
        state.onCreated = null;
    } catch (error) {
        console.error('Erro ao salvar categoria:', error);
        showMessage('category-message', 'Não foi possível salvar a categoria. Tente novamente.', 'error');
    }
}

// ================================================================== excluir ==

async function startDelete(category) {
    const use = usageCounts(state.categories, state.transactions, state.budgets).get(category.id) || { transactions: 0, budgets: 0 };
    const used = use.transactions + use.budgets;

    if (used === 0) {
        if (!confirm(`Excluir a categoria "${category.name}"?`)) return;
        try {
            await deleteCategory(category.id, null);
            await state.onUpdate();
            showToast('Categoria excluída', category.name, 'success');
        } catch (error) {
            console.error('Erro ao excluir categoria:', error);
            showToast('Erro', 'Não foi possível excluir a categoria.', 'error');
        }
        return;
    }

    const target = defaultMoveTarget(state.categories, category.id);
    if (!target) {
        showToast('Crie outra categoria', 'Para excluir esta, os lançamentos precisam ir para outra categoria.', 'warning');
        return;
    }
    state.deleting = category;
    $('category-delete-message').classList.add('hidden');
    $('category-delete-info').innerHTML = `<strong>${esc(category.name)}</strong><br>${[use.transactions ? plural(use.transactions, 'lançamento', 'lançamentos') : '', use.budgets ? plural(use.budgets, 'orçamento', 'orçamentos') : ''].filter(Boolean).join(' e ')} usam esta categoria.`;
    const others = state.categories.filter((c) => c.id !== category.id)
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    $('category-delete-target').innerHTML = others.map((c) => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
    $('category-delete-target').value = target.name;
    openModal('category-delete-modal');
}

async function handleDeleteSubmit(e) {
    e.preventDefault();
    const category = state.deleting;
    if (!category) return;
    try {
        const moved = await deleteCategory(category.id, $('category-delete-target').value);
        closeModal('category-delete-modal');
        state.deleting = null;
        await state.onUpdate();
        showToast('Categoria excluída', `${category.name} · ${plural(moved, 'item movido', 'itens movidos')} para ${$('category-delete-target').value}`, 'success');
    } catch (error) {
        console.error('Erro ao excluir categoria:', error);
        showMessage('category-delete-message', 'Não foi possível excluir. Tente novamente.', 'error');
    }
}
