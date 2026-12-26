// js/money.js
// Núcleo numérico do app. Funções PURAS (sem DOM).
//
// REGRAS:
//  - Somas e subtrações de dinheiro são feitas em CENTAVOS (inteiros). Somar decimais
//    direto acumula erro (0,1 + 0,2 = 0,30000000000000004) e some centavos nos totais.
//  - Todo valor mostrado ao usuário passa por formatCurrency (R$ 1.234,56) e todo
//    percentual por formatPercent (12,5%). Nada de toFixed/“R$ ” montado à mão.

const EPSILON = 1e-9;

/** Reais -> centavos inteiros, com arredondamento correto (1,005 -> 101 centavos). */
export function toCents(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.round((n + Math.sign(n) * EPSILON) * 100);
}

export const fromCents = (cents) => cents / 100;

/** Arredonda para 2 casas (via centavos). */
export const round2 = (value) => fromCents(toCents(value));

/** a + b em reais, sem erro de ponto flutuante. */
export const addMoney = (a, b) => fromCents(toCents(a) + toCents(b));

/** Soma valores em reais sem erro de ponto flutuante. */
export function sumMoney(values) {
    return fromCents(values.reduce((total, v) => total + toCents(v), 0));
}

const CURRENCY_MAP = {
    BRL: { locale: 'pt-BR', currency: 'BRL' },
    USD: { locale: 'en-US', currency: 'USD' },
    EUR: { locale: 'de-DE', currency: 'EUR' },
};

/** Valor como moeda: R$ 1.234,56 (ou -R$ 5,00). */
export function formatCurrency(value, userCurrency = 'BRL') {
    const number = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    const config = CURRENCY_MAP[userCurrency] || CURRENCY_MAP.BRL;
    return new Intl.NumberFormat(config.locale, { style: 'currency', currency: config.currency }).format(number);
}

/** Percentual no padrão brasileiro, até 1 casa: 12,5% */
export function formatPercent(value) {
    const number = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    return `${number.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 1 })}%`;
}

/**
 * Texto digitado em um campo de valor -> centavos (ou null se não há dígitos).
 * Funciona para "R$ 1.234,56", "1234,56" (ignora tudo que não é dígito) e aceita "-" para negativo.
 * O campo funciona como nos apps de banco: os dígitos entram pela direita (5 -> 0,05; 500 -> 5,00).
 */
export const MAX_MONEY_DIGITS = 12;
export function centsFromMaskedText(text, { allowNegative = false } = {}) {
    const raw = String(text ?? '');
    const digits = raw.replace(/\D/g, '').slice(0, MAX_MONEY_DIGITS);
    if (!digits) return null;
    const cents = parseInt(digits, 10);
    return allowNegative && raw.includes('-') ? -cents : cents;
}

/**
 * Texto COLADO -> centavos. Diferente da digitação (onde os dígitos entram pela direita), aqui
 * o separador decimal é respeitado: "1.234,56" e "1234.56" valem 1234,56; "1.234" vale 1234;
 * "12,5" vale 12,50. Devolve null se não houver dígitos.
 */
export function centsFromPastedText(text) {
    const cleaned = String(text ?? '').replace(/[^\d.,]/g, '');
    if (!/\d/.test(cleaned)) return null;
    const lastSep = Math.max(cleaned.lastIndexOf(','), cleaned.lastIndexOf('.'));
    let integer = cleaned;
    let decimal = '';
    if (lastSep !== -1) {
        const after = cleaned.slice(lastSep + 1);
        const hasBoth = cleaned.includes(',') && cleaned.includes('.');
        const single = cleaned.split(cleaned[lastSep]).length === 2;     // só um separador daquele tipo
        // decimal: vem após o último separador com 1-2 dígitos, e (há os dois tipos OU é um só e curto)
        if ((hasBoth || single) && after.length >= 1 && after.length <= 2) {
            integer = cleaned.slice(0, lastSep);
            decimal = after;
        }
    }
    const digits = integer.replace(/\D/g, '').slice(0, MAX_MONEY_DIGITS - 2) || '0';
    return parseInt(digits, 10) * 100 + parseInt((decimal + '00').slice(0, 2), 10);
}

/**
 * Valor em texto (de planilha/CSV) -> reais com sinal, ou null se não for um valor.
 * Entende "1.234,56", "1234.56", "R$ 12,5", "-45,90", "(45,90)" e "45,90-".
 */
export function parseMoneyText(text) {
    const raw = String(text ?? '').trim();
    const cents = centsFromPastedText(raw);
    if (cents === null) return null;
    const negative = /^[\s-−(]/.test(raw.replace(/^R\$\s*/i, '')) || /-\s*$/.test(raw);
    return fromCents(negative ? -cents : cents);
}

/** Divide uma linha de CSV pelo separador, respeitando aspas ("1.234,56"; "a;b"). */
export function splitCsvLine(line, delimiter) {
    const cells = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
            else inQuotes = !inQuotes;
        } else if (ch === delimiter && !inQuotes) {
            cells.push(current);
            current = '';
        } else current += ch;
    }
    cells.push(current);
    return cells.map((c) => c.trim());
}
