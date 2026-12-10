// js/goals-logic.js
// Regras dos objetivos financeiros. Funções PURAS (sem DOM e sem IndexedDB).
//
// - Progresso de um objetivo manual = valor inicial + soma dos aportes (retiradas são negativas).
// - Objetivo vinculado a uma conta (poupança/investimento) = saldo atual da conta.
// - Ritmo: compara o que já foi guardado com o que "deveria" ter sido guardado
//   até hoje, se o valor fosse juntado em linha reta entre a criação e o prazo.
// - Previsão: projeta a data de conclusão pelo ritmo REAL de aportes desde a criação.

const DAY_MS = 86400000;
const DAYS_PER_MONTH = 30.4375;

export const PRIORITIES = {
    alta: { label: 'Alta', order: 0 },
    media: { label: 'Média', order: 1 },
    baixa: { label: 'Baixa', order: 2 },
};
export const GOAL_ICONS = [
    'fa-bullseye', 'fa-car', 'fa-plane', 'fa-house', 'fa-graduation-cap', 'fa-ring',
    'fa-laptop', 'fa-umbrella-beach', 'fa-piggy-bank', 'fa-shield-halved', 'fa-gift', 'fa-baby',
];
export const GOAL_COLORS = ['#7c3aed', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#14b8a6', '#64748b'];
export const MILESTONES = [25, 50, 75, 100];
export const DEFAULT_ICON = GOAL_ICONS[0];
export const DEFAULT_COLOR = GOAL_COLORS[0];

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const round2 = (n) => Math.round(n * 100) / 100;

/** "AAAA-MM-DD" -> Date local à meia-noite (sem problema de fuso). */
export function parseDeadline(value) {
    if (!value) return null;
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
}

/** Quanto já foi guardado. */
export function goalSaved(goal, { linkedAccount = null, contributions = [] } = {}) {
    if (linkedAccount) return Math.max(0, round2(linkedAccount.currentBalance || 0));
    const net = contributions.filter((c) => c.goalId === goal.id).reduce((sum, c) => sum + Math.round(c.amount * 100), 0);
    return Math.max(0, round2((Number(goal.currentAmount) || 0) + net / 100));
}

/** Percentual com 1 casa no padrão brasileiro: 12,5% */
export function formatPercent(value) {
    return `${value.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}%`;
}

export function analyzeGoal(goal, saved, now = new Date()) {
    const today = startOfDay(now);
    const target = Number(goal.targetAmount) || 0;
    const base = Number(goal.currentAmount) || 0;

    const completed = target > 0 && saved >= target - 0.004;
    const remaining = Math.max(0, round2(target - saved));
    const percent = target > 0 ? Math.min(100, (saved / target) * 100) : 0;

    const result = {
        saved, target, remaining, percent, completed,
        reachedMilestones: MILESTONES.filter((m) => percent >= m - 1e-9),
        deadline: null, daysLeft: null, overdueDays: 0, monthsLeft: 0,
        monthlyNeeded: null, pace: null, behind: 0, monthlyPace: null,
        forecastDate: null, forecastVsDeadlineDays: null,
    };

    const deadline = parseDeadline(goal.deadline);
    const created = startOfDay(goal.createdAt ? new Date(goal.createdAt) : now);

    if (deadline) {
        result.deadline = deadline;
        result.daysLeft = Math.round((deadline - today) / DAY_MS);
        if (!completed) {
            if (result.daysLeft > 0) {
                result.monthsLeft = Math.max(1, Math.ceil(result.daysLeft / DAYS_PER_MONTH));
                result.monthlyNeeded = round2(remaining / result.monthsLeft);
            } else if (result.daysLeft < 0) {
                result.overdueDays = -result.daysLeft;
            }
        }
    }

    // Ritmo: linha reta entre o dia em que o prazo foi definido (e quanto havia guardado
    // naquele dia) e o prazo. Sem esses dados (objetivos antigos), usa a criação e o valor inicial.
    if (deadline && !completed) {
        const paceStart = startOfDay(goal.paceStartAt ? new Date(goal.paceStartAt) : created);
        const startAmount = goal.paceStartAmount != null ? Number(goal.paceStartAmount) : base;
        const span = deadline - paceStart;
        if (result.daysLeft < 0) {
            result.pace = 'vencido';
        } else if (span > 0) {
            const elapsed = Math.min(1, Math.max(0, (today - paceStart) / span));
            const required = startAmount + (target - startAmount) * elapsed;
            const diff = saved - required;
            result.behind = Math.max(0, round2(required - saved));
            if (diff >= 0.10 * Math.max(1, target - startAmount)) result.pace = 'adiantado';
            else if (diff >= -0.02 * target) result.pace = 'no_ritmo';
            else result.pace = 'atrasado';
        }
    }

    // Previsão pelo ritmo real
    if (!completed) {
        const elapsedMonths = (today - created) / DAY_MS / DAYS_PER_MONTH;
        const net = saved - base;
        if (elapsedMonths >= 0.5 && net > 0) {
            result.monthlyPace = net / elapsedMonths;
            const monthsToGo = remaining / result.monthlyPace;
            if (monthsToGo <= 1200) {
                result.forecastDate = new Date(today.getTime() + monthsToGo * DAYS_PER_MONTH * DAY_MS);
                if (deadline) result.forecastVsDeadlineDays = Math.round((deadline - result.forecastDate) / DAY_MS);
            }
        }
    }

    return result;
}

/** Concluídos sempre por último; dentro de cada grupo, vale o critério escolhido. */
export function sortGoals(items, key) {
    const noDeadline = Number.POSITIVE_INFINITY;
    const dl = (i) => (i.analysis.deadline ? i.analysis.deadline.getTime() : noDeadline);
    const prio = (i) => (PRIORITIES[i.goal.priority] || PRIORITIES.media).order;
    const created = (i) => i.goal.createdAt || 0;

    const comparators = {
        prazo: (a, b) => dl(a) - dl(b) || prio(a) - prio(b),
        progresso: (a, b) => b.analysis.percent - a.analysis.percent,
        prioridade: (a, b) => prio(a) - prio(b) || dl(a) - dl(b),
        recentes: (a, b) => created(b) - created(a),
    };
    const compare = comparators[key] || comparators.prazo;
    return [...items].sort((a, b) =>
        Number(a.analysis.completed) - Number(b.analysis.completed) || compare(a, b));
}

/** Números do resumo no topo (considera só objetivos não arquivados). */
export function summarizeGoals(items) {
    const active = items.filter((i) => !i.goal.archived);
    const totalSaved = round2(active.reduce((s, i) => s + i.analysis.saved, 0));
    const totalTarget = round2(active.reduce((s, i) => s + i.analysis.target, 0));
    const counted = active.reduce((s, i) => s + Math.min(i.analysis.saved, i.analysis.target), 0);
    const pending = active.filter((i) => !i.analysis.completed && i.analysis.deadline);
    const next = pending.sort((a, b) => a.analysis.deadline - b.analysis.deadline)[0] || null;
    return {
        totalSaved, totalTarget,
        percent: totalTarget > 0 ? Math.min(100, (counted / totalTarget) * 100) : 0,
        inProgress: active.filter((i) => !i.analysis.completed).length,
        completed: active.filter((i) => i.analysis.completed).length,
        next,
    };
}
