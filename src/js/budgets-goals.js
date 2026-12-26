import { formatCurrency } from './utils.js';
import { saveBudget, deleteBudget } from './db/repository.js';
import { currentMonthKey } from './db/timestamp.js';
import { openModal, closeModal, showMessage } from './ui.js';
import { fillCategorySelect, bindNewCategory } from './categories.js';
import { getMoney } from './money-input.js';
import { sumMoney, round2 } from './money.js';

let currentUser, userAccounts, onUpdateCallback;

export function initBudgetsAndGoals(user, accounts, onUpdate) {
    currentUser = user;
    userAccounts = accounts;
    onUpdateCallback = onUpdate;

    // Listeners
    document.getElementById('add-budget-btn')?.addEventListener('click', openNewBudgetModal);
    document.getElementById('budget-form')?.addEventListener('submit', handleBudgetFormSubmit);
    bindNewCategory(document.getElementById('budget-category'), () => 'despesa');
    document.getElementById('budgets-list')?.addEventListener('click', handleBudgetListClick);
}

// --- LÓGICA DE ORÇAMENTOS ---

export function loadBudgetsData(userBudgets, userTransactions, currency) {
    const budgetsList = document.getElementById('budgets-list');
    if (!budgetsList) return;

    budgetsList.innerHTML = '';
    const currentMonth = currentMonthKey();
    const monthlyBudgets = userBudgets.filter(b => b.month === currentMonth);

    if (monthlyBudgets.length === 0) {
        budgetsList.innerHTML = '<div class="empty-state"><p>Nenhum orçamento definido para este mês. Adicione um para começar a acompanhar!</p></div>';
        return;
    }

    monthlyBudgets.forEach(budget => {
        const spentAmount = sumMoney(userTransactions
            .filter(t => t.category === budget.category && t.type === 'despesa' && currentMonthKey(t.date.toDate()) === currentMonth)
            .map(t => t.amount));
        
        const remaining = round2(budget.amount - spentAmount);
        const progress = Math.min((spentAmount / budget.amount) * 100, 100);
        const isOverBudget = remaining < 0;

        const card = document.createElement('div');
        card.className = 'budget-card';
        card.innerHTML = `
            <div class="budget-card-header">
                <h3>${budget.category}</h3>
                <button class="btn-action delete-budget-btn" data-id="${budget.id}" title="Excluir Orçamento"><i class="fas fa-trash-alt"></i></button>
            </div>
            <div class="budget-card-body">
                <div class="progress-bar-container">
                    <div class="progress-bar" style="width: ${progress}%; background-color: ${isOverBudget ? 'var(--danger-color)' : 'var(--primary-color)'};"></div>
                </div>
                <div class="budget-values">
                    <span class="spent">Gasto: ${formatCurrency(spentAmount, currency)}</span>
                    <span class="total">Total: ${formatCurrency(budget.amount, currency)}</span>
                </div>
                <p class="budget-remaining ${isOverBudget ? 'over-budget' : ''}">
                    ${isOverBudget 
                        ? `Você ultrapassou o orçamento em ${formatCurrency(Math.abs(remaining), currency)}` 
                        : `Restam ${formatCurrency(remaining, currency)}`
                    }
                </p>
            </div>
        `;
        budgetsList.appendChild(card);
    });
}

function openNewBudgetModal() {
    const form = document.getElementById('budget-form');
    form.reset();
    form['budget-id'].value = '';
    document.getElementById('budget-modal-title').textContent = 'Novo Orçamento';
    fillCategorySelect(form['budget-category'], { kind: 'despesa' });
    openModal('budget-modal');
}

async function handleBudgetFormSubmit(e) {
    e.preventDefault();
    const form = e.target;
    const amount = getMoney(form['budget-amount']);

    if (!form['budget-category'].value) {
        showMessage('budget-message', 'Selecione uma categoria.', 'error');
        return;
    }

    if (!Number.isFinite(amount) || amount <= 0) {
        showMessage('budget-message', 'O valor do orçamento deve ser um número maior que zero.', 'error');
        return;
    }

    const data = {
        category: form['budget-category'].value,
        amount: amount,
        month: currentMonthKey()
    };

    try {
        await saveBudget(data, form['budget-id'].value || null);
        closeModal('budget-modal');
        onUpdateCallback();
    } catch (error) {
        console.error("Erro ao salvar orçamento:", error);
        showMessage('budget-message', 'Não foi possível salvar o orçamento. Tente novamente.', 'error');
    }
}

async function handleBudgetListClick(e) {
    const deleteButton = e.target.closest('.delete-budget-btn');
    if (deleteButton) {
        const id = deleteButton.dataset.id;
        if (confirm('Tem certeza que deseja excluir este orçamento?')) {
            try {
                await deleteBudget(id);
                onUpdateCallback();
            } catch (error) {
                console.error("Erro ao excluir orçamento:", error);
                alert('Não foi possível excluir o orçamento. Tente novamente.');
            }
        }
    }
}
