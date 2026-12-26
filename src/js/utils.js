// js/utils.js
// O formatador de moeda vive em money.js (núcleo numérico); este arquivo só o reexporta
// para os módulos que já importam daqui.
export { formatCurrency, formatPercent } from './money.js';
