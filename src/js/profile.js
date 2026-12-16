// js/profile.js — perfil, backup, versão do app e "apagar tudo" (100% local)
import { getProfile, updateProfile, exportBackup, importBackup, validateBackup, deleteAllUserData } from './db/repository.js';
import { showMessage, openModal, closeModal } from './ui.js';

const DEFAULT_PHOTO = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><circle cx='50' cy='50' r='45' fill='%23e2e8f0'/><text x='50' y='55' text-anchor='middle' font-size='30' fill='%2394a3b8'>👤</text></svg>";
const DELETE_WORD = 'APAGAR';

let hooks = { onCurrencyChange: () => {}, onDataReplaced: async () => {} };

/** Aplica nome/foto do perfil nos elementos da barra lateral e da página de perfil. */
export function applyProfileToUI(profile) {
    const nameEl = document.getElementById('user-name-display');
    if (nameEl) nameEl.textContent = profile.name || '';

    const url = profile.photo || DEFAULT_PHOTO;
    const preview = document.getElementById('profile-photo-preview');
    const sidebarPhoto = document.getElementById('sidebar-user-photo');
    if (preview) preview.src = url;
    if (sidebarPhoto) sidebarPhoto.src = url;
    document.getElementById('remove-photo-btn')?.classList.toggle('hidden', !profile.photo);
}

export async function initProfile(profile, callbacks = {}) {
    hooks = { ...hooks, ...callbacks };

    document.getElementById('profile-name').value = profile.name || '';
    document.getElementById('default-currency').value = profile.currency || 'BRL';
    applyProfileToUI(profile);

    document.getElementById('profile-form')?.addEventListener('submit', handleProfileUpdate);
    document.getElementById('default-currency')?.addEventListener('change', handleCurrencyChange);
    document.getElementById('change-photo-btn')?.addEventListener('click', () => document.getElementById('profile-photo-input').click());
    document.getElementById('profile-photo-input')?.addEventListener('change', handlePhotoUpload);
    document.getElementById('remove-photo-btn')?.addEventListener('click', handlePhotoRemove);

    document.getElementById('export-backup-btn')?.addEventListener('click', handleExportBackup);
    document.getElementById('import-backup-btn')?.addEventListener('click', () => document.getElementById('import-backup-input').click());
    document.getElementById('import-backup-input')?.addEventListener('change', handleImportBackup);

    document.getElementById('check-update-btn')?.addEventListener('click', handleCheckUpdate);
    showInstalledVersion();
    showLastUpdateProblem();
    document.getElementById('repair-app-btn')?.addEventListener('click', handleRepair);

    document.getElementById('delete-account-btn')?.addEventListener('click', openDeleteModal);
    document.getElementById('cancel-delete-btn')?.addEventListener('click', () => closeModal('delete-account-modal'));
    document.getElementById('confirm-email')?.addEventListener('input', validateDeleteWord);
    document.getElementById('confirm-delete-btn')?.addEventListener('click', handleDeleteAll);
}

// ------------------------------------------------------------------ perfil --

async function handleProfileUpdate(e) {
    e.preventDefault();
    const name = document.getElementById('profile-name').value.trim();
    if (!name) return;
    try {
        const profile = await updateProfile({ name });
        applyProfileToUI(profile);
        showMessage('profile-message', 'Nome atualizado com sucesso!', 'success');
    } catch (error) {
        console.error('Erro ao atualizar nome:', error);
        showMessage('profile-message', 'Não foi possível atualizar o perfil. Tente novamente.', 'error');
    }
}

async function handleCurrencyChange(e) {
    try {
        await updateProfile({ currency: e.target.value });
        hooks.onCurrencyChange(e.target.value);
        showMessage('personalization-message', 'Moeda atualizada!', 'success');
    } catch (error) {
        console.error('Erro ao salvar moeda:', error);
        showMessage('personalization-message', 'Não foi possível salvar a moeda.', 'error');
    }
}

/** Reduz a foto para 256px (JPEG) e devolve uma data URL — leve e segura para guardar no IndexedDB. */
function resizeImage(file, maxSize = 256) {
    return new Promise((resolve, reject) => {
        const objectUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(objectUrl);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => { URL.revokeObjectURL(objectUrl); reject(new Error('Imagem inválida')); };
        img.src = objectUrl;
    });
}

async function handlePhotoUpload(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
        const photo = await resizeImage(file);
        const profile = await updateProfile({ photo });
        applyProfileToUI(profile);
        showMessage('personalization-message', 'Foto de perfil atualizada!', 'success');
    } catch (error) {
        console.error('Erro ao salvar a foto:', error);
        showMessage('personalization-message', 'Não foi possível salvar a foto. Tente outra imagem.', 'error');
    } finally {
        e.target.value = '';
    }
}

async function handlePhotoRemove() {
    if (!confirm('Tem certeza que deseja remover sua foto de perfil?')) return;
    try {
        const profile = await updateProfile({ photo: null });
        applyProfileToUI(profile);
        showMessage('personalization-message', 'Foto removida com sucesso!', 'success');
    } catch (error) {
        console.error('Erro ao remover a foto:', error);
        showMessage('personalization-message', 'Não foi possível remover a foto.', 'error');
    }
}

// ------------------------------------------------------------------ backup --

async function handleExportBackup() {
    try {
        const backup = await exportBackup();
        const json = JSON.stringify(backup);
        const fileName = `gafin-backup-${new Date().toISOString().slice(0, 10)}.json`;
        const file = new File([json], fileName, { type: 'application/json' });

        // No iPhone, o menu "Compartilhar" permite "Salvar em Arquivos" / AirDrop / e-mail.
        if (navigator.canShare && navigator.canShare({ files: [file] })) {
            try {
                await navigator.share({ files: [file], title: 'Backup do Gafin' });
                showMessage('backup-message', 'Backup exportado!', 'success');
                return;
            } catch (error) {
                if (error.name === 'AbortError') return;   // usuário fechou o menu
            }
        }
        const url = URL.createObjectURL(file);
        const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        showMessage('backup-message', 'Backup exportado!', 'success');
    } catch (error) {
        console.error('Erro ao exportar backup:', error);
        showMessage('backup-message', 'Não foi possível gerar o backup.', 'error');
    }
}

async function handleImportBackup(e) {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
        const backup = JSON.parse(await file.text());
        validateBackup(backup);   // valida antes de mexer em qualquer dado
        const n = backup.data.transactions.length;
        if (!confirm(`Restaurar este backup (${n} transações)? Os dados atuais deste aparelho serão SUBSTITUÍDOS.`)) return;
        await importBackup(backup);
        await hooks.onDataReplaced();
        showMessage('backup-message', 'Backup restaurado com sucesso!', 'success');
    } catch (error) {
        console.error('Erro ao restaurar backup:', error);
        showMessage('backup-message', error.message || 'Arquivo de backup inválido.', 'error');
    }
}

// ----------------------------------------------------------- versão do app --

async function showInstalledVersion() {
    const el = document.getElementById('app-version-display');
    if (!el) return;
    const info = window.GafinPWA ? await window.GafinPWA.getVersion() : null;
    el.textContent = info?.buildId || 'não instalado como app (sem cache offline)';
}

const UPDATE_ERROR_HINT = ' Tente de novo com a tela ligada e uma boa conexão. Se continuar, toque em "Reparar aplicativo" (seus dados não são apagados).';

function describeFailure(report) {
    const first = report && report.failed && report.failed[0];
    return first ? ` Arquivo: ${first.url} — ${first.reason}.` : '';
}

async function handleCheckUpdate() {
    const status = document.getElementById('app-update-status');
    const detail = document.getElementById('app-update-detail');
    const pwa = window.GafinPWA;
    detail.textContent = '';
    if (!pwa || !pwa.supported) {
        status.textContent = 'Este navegador não suporta atualização automática.';
        return;
    }
    status.textContent = 'Verificando…';
    const result = await pwa.checkForUpdates({ force: true, manual: true });

    if (result === 'installing') {
        status.textContent = 'Baixando a nova versão… (mantenha o app aberto e a tela ligada)';
        const outcome = await pwa.waitForInstall(60000);
        if (outcome.state === 'ready') status.textContent = 'Nova versão pronta! Toque em "Atualizar" no aviso.';
        else if (outcome.state === 'failed') {
            status.textContent = 'Não foi possível baixar a nova versão.';
            detail.textContent = describeFailure(outcome.report) + UPDATE_ERROR_HINT;
        } else if (outcome.state === 'timeout') {
            status.textContent = 'A atualização está demorando mais que o normal.';
            detail.textContent = UPDATE_ERROR_HINT.trim();
        } else status.textContent = 'Você já está na versão mais recente.';
    } else {
        const messages = {
            'update-ready': 'Há uma nova versão pronta para instalar.',
            'up-to-date': 'Você já está na versão mais recente.',
            'error': 'Não foi possível verificar agora (sem internet?).',
        };
        status.textContent = messages[result] || 'Verificação concluída.';
    }
    showInstalledVersion();
}

/** Mostra, se houver, a falha da última tentativa de atualização (guardada pelo Service Worker). */
async function showLastUpdateProblem() {
    const detail = document.getElementById('app-update-detail');
    const pwa = window.GafinPWA;
    if (!detail || !pwa || !pwa.supported) return;
    const report = await pwa.getLastReport();
    if (report && report.ok === false && Date.now() - report.at < 24 * 60 * 60 * 1000) {
        detail.textContent = `A última tentativa de atualização falhou (${new Date(report.at).toLocaleString('pt-BR')}).${describeFailure(report)}${UPDATE_ERROR_HINT}`;
    }
}

async function handleRepair() {
    if (!confirm('Reparar o aplicativo?\n\nO app descarta uma instalação travada e instala a versão mais recente agora, recarregando em seguida. Seus dados financeiros NÃO são apagados.')) return;
    const pwa = window.GafinPWA;
    if (!pwa || !pwa.supported) { window.location.reload(); return; }

    const status = document.getElementById('app-update-status');
    const detail = document.getElementById('app-update-detail');
    const button = document.getElementById('repair-app-btn');
    button.disabled = true;
    detail.textContent = '';
    status.textContent = 'Reparando… baixando a versão mais recente (mantenha o app aberto e a tela ligada)';

    const outcome = await pwa.repair();   // se der certo, a página recarrega e esta linha nem chega a rodar
    button.disabled = false;
    status.textContent = 'Não foi possível concluir o reparo agora.';
    detail.textContent = (outcome.error ? ` ${outcome.error}.` : describeFailure(outcome.report)) +
        ' Verifique a conexão e tente de novo. Se continuar, exporte um backup, remova o app da Tela de Início, adicione de novo pelo Safari e use "Restaurar backup".';
}

// -------------------------------------------------------- apagar tudo (LGPD) --

function openDeleteModal() {
    document.getElementById('confirm-email').value = '';
    document.getElementById('confirm-delete-btn').disabled = true;
    openModal('delete-account-modal');
}

function validateDeleteWord(e) {
    document.getElementById('confirm-delete-btn').disabled = e.target.value.trim().toUpperCase() !== DELETE_WORD;
}

async function handleDeleteAll() {
    const button = document.getElementById('confirm-delete-btn');
    button.disabled = true;
    try {
        await deleteAllUserData();
        alert('Todos os dados foram apagados deste aparelho.');
        window.location.reload();
    } catch (error) {
        console.error('Erro ao apagar dados:', error);
        showMessage('delete-account-message', 'Não foi possível apagar os dados. Tente novamente.', 'error');
        button.disabled = false;
    }
}
