// js/money-input.js
// Máscara de valor em reais para os campos marcados com data-money.
//
// Funciona como nos apps de banco: os dígitos entram pela direita.
//   digitar 5 -> "R$ 0,05" · 500 -> "R$ 5,00" · 123456 -> "R$ 1.234,56"
// O campo é texto (inputmode="numeric" abre o teclado de números no iPhone), então o valor
// NUNCA deve ser lido com parseFloat(input.value): use getMoney()/setMoney().
// A máscara é aplicada por delegação de eventos (captura), antes de qualquer outro ouvinte.
import { centsFromMaskedText, centsFromPastedText, formatCurrency, fromCents, toCents } from './money.js';

let currency = 'BRL';

/** Moeda usada na formatação dos campos (vem do Perfil). */
export function setMoneyCurrency(code) {
    currency = code || 'BRL';
}

const asElement = (target) => (typeof target === 'string' ? document.getElementById(target) : target);
const allowsNegative = (el) => el.hasAttribute('data-allow-negative');

/** Reformata o texto do campo. `deleting` = o usuário está apagando (apagar até zero esvazia o campo). */
function applyMask(el, deleting = false) {
    const negative = allowsNegative(el) && el.value.includes('-');
    const cents = centsFromMaskedText(el.value);
    let text;
    if (cents === null || (deleting && cents === 0)) text = negative ? '-' : '';
    else text = formatCurrency(fromCents(negative ? -cents : cents), currency);
    if (el.value !== text) el.value = text;
    try { el.setSelectionRange(text.length, text.length); } catch (_) { /* tipos sem seleção */ }
}

/** Valor do campo em reais (número) ou null se estiver vazio. */
export function getMoney(target) {
    const el = asElement(target);
    if (!el) return null;
    const cents = centsFromMaskedText(el.value, { allowNegative: allowsNegative(el) });
    return cents === null ? null : fromCents(cents);
}

/** Preenche o campo com um valor em reais (null/undefined/'' limpa o campo). */
export function setMoney(target, value) {
    const el = asElement(target);
    if (!el) return;
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) {
        el.value = '';
        return;
    }
    el.value = formatCurrency(fromCents(toCents(value)), currency);
}

document.addEventListener('input', (event) => {
    const el = event.target;
    if (el instanceof HTMLInputElement && el.matches('input[data-money]')) {
        applyMask(el, typeof event.inputType === 'string' && event.inputType.startsWith('delete'));
    }
}, true);

// Colar "1.234,56", "1234.56" ou "R$ 12,5": entende o separador decimal em vez de juntar todos os dígitos.
document.addEventListener('paste', (event) => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement) || !el.matches('input[data-money]')) return;
    const cents = centsFromPastedText(event.clipboardData?.getData('text'));
    if (cents === null) return;
    event.preventDefault();
    el.value = formatCurrency(fromCents(cents), currency);
    el.dispatchEvent(new Event('input', { bubbles: true }));
}, true);

// Campos que aceitam saldo negativo (ex.: cheque especial) ganham um botão ± (o teclado numérico do iPhone não tem "-").
function addSignButtons(root = document) {
    root.querySelectorAll('input[data-money][data-allow-negative]').forEach((input) => {
        if (input.parentElement?.classList.contains('money-wrap')) return;
        const wrap = document.createElement('div');
        wrap.className = 'money-wrap';
        input.parentNode.insertBefore(wrap, input);
        wrap.appendChild(input);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'money-sign';
        button.textContent = '±';
        button.title = 'Alternar entre positivo e negativo';
        button.setAttribute('aria-label', 'Alternar entre positivo e negativo');
        button.addEventListener('click', () => {
            input.value = input.value.includes('-') ? input.value.replace('-', '') : `-${input.value}`;
            applyMask(input);
            input.focus();
        });
        wrap.appendChild(button);
    });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => addSignButtons());
else addSignButtons();
