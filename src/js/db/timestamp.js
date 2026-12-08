// js/db/timestamp.js
// Substitui o `firebase.firestore.Timestamp` usado no projeto original.
// No IndexedDB a data é guardada como número (milissegundos desde 1970);
// ao ler, ela é "hidratada" nesta classe para que o resto da UI continue
// usando `t.date.toDate()` e `t.date.seconds` sem alterações.

export class Timestamp {
    constructor(ms) {
        this._ms = Number(ms);
    }

    get seconds() {
        return Math.floor(this._ms / 1000);
    }

    get nanoseconds() {
        return (this._ms % 1000) * 1e6;
    }

    toDate() {
        return new Date(this._ms);
    }

    toMillis() {
        return this._ms;
    }

    static now() {
        return new Timestamp(Date.now());
    }

    static fromDate(date) {
        return new Timestamp(date.getTime());
    }

    static fromMillis(ms) {
        return new Timestamp(ms);
    }
}

/**
 * Converte o valor de um <input type="date"> ("2026-12-04") em Timestamp.
 * Usa meio-dia no fuso local para a data nunca "voltar um dia" ao exibir
 * (new Date("2026-12-04") seria meia-noite UTC = 21h do dia 03 no Brasil).
 */
export function dateInputToTimestamp(value) {
    const [y, m, d] = value.split('-').map(Number);
    return Timestamp.fromDate(new Date(y, m - 1, d, 12, 0, 0, 0));
}

/** Converte Timestamp em "YYYY-MM-DD" (fuso local) para <input type="date">. */
export function timestampToDateInput(ts) {
    const d = ts.toDate();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Mês local no formato "YYYY-MM" (o toISOString usa UTC e erra na virada do mês). */
export function currentMonthKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}
