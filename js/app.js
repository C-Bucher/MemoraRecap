import {
  sanitizeText,
  isValidEmail,
  evaluatePasswordStrength,
  validateImageFile,
} from './security.js';
import {
  registerUser,
  loginUser,
  logoutUser,
  fetchCurrentUser,
  uploadPhotosToStorage,
  saveRecap,
  getMyRecaps,
  deleteRecapById,
  updateAccountProfile,
  updateAccountPassword,
  fetchAdminStats,
  fetchAdminUsers,
  updateUserPlan,
  createShareLink,
  revokeShareLink,
  fetchSharedRecap,
} from './storage.js';
import { PLAN_LIST, getEffectivePlan } from './plans.js';
import { analyzeAndOptimizePhoto } from './exif.js';
import { parseMusicLink, resolveMusicLinkPreview } from './music.js';
import {
  buildRecapData,
  createDemoRecap,
  downloadSummaryCard,
  RecapPlayer,
} from './recap.js';

const views = {
  home: document.getElementById('view-home'),
  auth: document.getElementById('view-auth'),
  dashboard: document.getElementById('view-dashboard'),
  settings: document.getElementById('view-settings'),
  shared: document.getElementById('view-shared'),
};

const VIEW_HASHES = {
  home: '#inicio',
  auth: '#entrar',
  dashboard: '#estudio',
  settings: '#configuracoes',
};

const player = new RecapPlayer();
let stagedPhotos = [];
let customAudio = null;
let currentUser = null;
let activeSharedRecap = null;
let savedRecapsCount = 0;

function showToast(message) {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3600);
}

function showView(name, updateHash = true) {
  if ((name === 'dashboard' || name === 'settings') && !currentUser) {
    showAuthTab('login');
    name = 'auth';
  }
  if (name === 'auth' && currentUser) {
    name = 'dashboard';
  }
  if (name === 'settings' && currentUser) {
    populateSettingsView();
  }
  Object.entries(views).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
  });
  if (updateHash && VIEW_HASHES[name] && window.location.hash !== VIEW_HASHES[name]) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${VIEW_HASHES[name]}`);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateNavForUser() {
  const guestEl = document.getElementById('nav-guest');
  const userEl = document.getElementById('nav-user');
  const nameEl = document.getElementById('user-display-name');
  const homeNavBtn = document.getElementById('btn-nav-home');

  if (currentUser) {
    guestEl.classList.add('hidden');
    userEl.classList.remove('hidden');
    homeNavBtn?.classList.add('hidden');
    nameEl.textContent = currentUser.name;
    updatePlanUI();
    populateSettingsView();
    loadAdminPanel();
  } else {
    guestEl.classList.remove('hidden');
    userEl.classList.add('hidden');
    homeNavBtn?.classList.remove('hidden');
    nameEl.textContent = '';
    savedRecapsCount = 0;
    document.getElementById('admin-panel').classList.add('hidden');
  }
  renderPricingCards(document.getElementById('home-pricing-grid'));
}

function updatePlanUI() {
  const plan = getEffectivePlan(currentUser);
  const badgeEl = document.getElementById('plan-status-name');
  const usageEl = document.getElementById('plan-status-usage');
  const upgradeBtn = document.getElementById('btn-plan-upgrade');
  const dropHint = document.getElementById('dropzone-limit-hint');

  if (badgeEl) {
    badgeEl.textContent =
      currentUser?.role === 'admin' ? `${plan.name} (Admin)` : `Plano ${plan.name}`;
    badgeEl.dataset.plan = plan.id;
  }

  const recapText =
    plan.maxRecaps === null
      ? `${savedRecapsCount} Recaps (Ilimitado)`
      : `${savedRecapsCount} / ${plan.maxRecaps} Recaps`;
  const photoText =
    plan.maxPhotosPerRecap === null
      ? 'Fotos ilimitadas por Recap'
      : `Até ${plan.maxPhotosPerRecap} fotos por Recap`;

  if (usageEl) {
    usageEl.textContent = `${recapText} • ${photoText}`;
  }
  if (dropHint) {
    dropHint.textContent =
      plan.maxPhotosPerRecap === null
        ? 'Suporta JPG, PNG e WebP (máx. 15 MB por foto) • Fotos ilimitadas no seu plano.'
        : `Suporta JPG, PNG e WebP (máx. 15 MB por foto) • Seu plano ${plan.name} permite até ${plan.maxPhotosPerRecap} fotos por Recap.`;
  }
  if (upgradeBtn) {
    upgradeBtn.textContent = plan.id === 'unlimited' ? 'Ver Planos' : 'Fazer Upgrade';
  }
  updateSettingsBillingUI();
}

function updateSettingsBillingUI() {
  if (!currentUser) return;
  const plan = getEffectivePlan(currentUser);
  const badge = document.getElementById('settings-plan-badge');
  const nameEl = document.getElementById('settings-plan-name');
  const priceEl = document.getElementById('settings-plan-price');
  const recapEl = document.getElementById('settings-recap-usage');
  const photoEl = document.getElementById('settings-photo-limit');
  const payMethodEl = document.getElementById('settings-payment-method');
  const billStatusEl = document.getElementById('settings-billing-status');

  if (badge) {
    badge.textContent = currentUser.role === 'admin' ? `${plan.name} (Admin)` : `Plano ${plan.name}`;
    badge.dataset.plan = plan.id;
  }
  if (nameEl) nameEl.textContent = plan.name;
  if (priceEl) priceEl.textContent = `${plan.price}${plan.period}`;
  if (recapEl) {
    recapEl.textContent =
      plan.maxRecaps === null ? `${savedRecapsCount} / Ilimitado` : `${savedRecapsCount} / ${plan.maxRecaps}`;
  }
  if (photoEl) {
    photoEl.textContent =
      plan.maxPhotosPerRecap === null
        ? 'Fotos ilimitadas por Recap'
        : `Até ${plan.maxPhotosPerRecap} fotos por Recap`;
  }
  if (payMethodEl) {
    payMethodEl.textContent =
      plan.id === 'essencial'
        ? 'Plano gratuito'
        : currentUser.role === 'admin'
          ? 'Cortesia administrativa'
          : 'Assinatura ativa';
  }
  if (billStatusEl) {
    billStatusEl.textContent =
      plan.id === 'essencial'
        ? 'Sem cobranças ativas'
        : 'Checkout online (Pix/Cartão) pronto para ativação';
  }
}

function setSettingsAlert(msg, type = 'error') {
  const el = document.getElementById('settings-alert');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    el.textContent = '';
    return;
  }
  el.className = `alert ${type}`;
  el.textContent = msg;
}

function populateSettingsView() {
  if (!currentUser) return;
  setSettingsAlert('');
  document.getElementById('settings-billing-note')?.classList.add('hidden');

  const nameInput = document.getElementById('settings-name');
  const emailInput = document.getElementById('settings-email');
  const providerEl = document.getElementById('settings-provider-label');
  const googleBtn = document.getElementById('btn-settings-google');
  const curPwGroup = document.getElementById('settings-current-pw-group');

  if (nameInput) nameInput.value = currentUser.name || '';
  if (emailInput) emailInput.value = currentUser.email || '';

  const isGoogleOnly = currentUser.authProvider === 'google';
  const hasGoogle = Boolean(currentUser.hasGoogle || currentUser.authProvider === 'google' || currentUser.authProvider === 'both');

  if (providerEl) {
    providerEl.textContent =
      currentUser.authProvider === 'both'
        ? 'Google + E-mail e senha'
        : isGoogleOnly
          ? 'Conectado com Google'
          : 'E-mail e senha';
  }
  if (googleBtn) {
    googleBtn.textContent = hasGoogle ? 'Google conectado' : 'Conectar Google';
    googleBtn.classList.toggle('is-connected', hasGoogle);
  }
  if (curPwGroup) {
    curPwGroup.classList.toggle('hidden', isGoogleOnly);
  }
  updateSettingsBillingUI();
}

document.getElementById('settings-new-pw')?.addEventListener('input', (e) => {
  const info = evaluatePasswordStrength(e.target.value);
  const fill = document.getElementById('settings-pw-strength-fill');
  const text = document.getElementById('settings-pw-strength-text');
  if (fill) {
    fill.style.width = `${info.pct}%`;
    fill.style.backgroundColor = info.color;
  }
  if (text) text.textContent = info.label;
});

document.getElementById('form-settings-profile')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  setSettingsAlert('');
  const name = sanitizeText(document.getElementById('settings-name').value, 60);
  const email = document.getElementById('settings-email').value.trim().toLowerCase();

  if (name.length < 2) {
    setSettingsAlert('Informe seu nome (mínimo 2 caracteres).');
    return;
  }
  if (!isValidEmail(email)) {
    setSettingsAlert('Informe um e-mail válido.');
    return;
  }

  try {
    const updatedUser = await updateAccountProfile({ name, email });
    currentUser = updatedUser;
    updateNavForUser();
    setSettingsAlert('Dados do perfil atualizados com sucesso.', 'success');
    showToast('Perfil atualizado!');
  } catch (err) {
    setSettingsAlert(err.message || 'Erro ao atualizar perfil.');
  }
});

document.getElementById('form-settings-password')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  setSettingsAlert('');
  const currentPassword = document.getElementById('settings-current-pw').value;
  const newPassword = document.getElementById('settings-new-pw').value;
  const confirmPassword = document.getElementById('settings-confirm-pw').value;

  const isGoogleOnly = currentUser?.authProvider === 'google';
  if (!isGoogleOnly && !currentPassword) {
    setSettingsAlert('Informe sua senha atual.');
    return;
  }
  if (newPassword.length < 8) {
    setSettingsAlert('A nova senha deve ter pelo menos 8 caracteres.');
    return;
  }
  if (newPassword !== confirmPassword) {
    setSettingsAlert('A confirmação da nova senha não coincide.');
    return;
  }

  try {
    const res = await updateAccountPassword({ currentPassword, newPassword });
    if (res?.authProvider && currentUser) {
      currentUser.authProvider = res.authProvider;
    }
    e.target.reset();
    const fill = document.getElementById('settings-pw-strength-fill');
    const text = document.getElementById('settings-pw-strength-text');
    if (fill) fill.style.width = '0%';
    if (text) text.textContent = 'Força da senha';
    populateSettingsView();
    setSettingsAlert('Senha atualizada com sucesso. Outras sessões foram desconectadas por segurança.', 'success');
    showToast('Senha atualizada!');
  } catch (err) {
    setSettingsAlert(err.message || 'Não foi possível atualizar a senha.');
  }
});

document.getElementById('btn-settings-change-plan')?.addEventListener('click', () => {
  openPlansModal();
});

document.getElementById('btn-settings-payment')?.addEventListener('click', () => {
  const note = document.getElementById('settings-billing-note');
  if (note) {
    note.textContent =
      'O gerenciamento de cartão e Pix será liberado assim que o gateway de pagamento (Stripe ou Mercado Pago) for conectado à sua conta.';
    note.classList.remove('hidden');
  }
});

const plansModal = document.getElementById('plans-modal');
const plansLimitAlert = document.getElementById('plans-limit-alert');
const plansCheckoutNote = document.getElementById('plans-checkout-note');

function openPlansModal(limitMessage = '') {
  if (plansLimitAlert) {
    if (limitMessage) {
      plansLimitAlert.textContent = limitMessage;
      plansLimitAlert.classList.remove('hidden');
    } else {
      plansLimitAlert.classList.add('hidden');
    }
  }
  plansCheckoutNote?.classList.add('hidden');
  renderPricingCards(document.getElementById('plans-modal-grid'), true);
  plansModal?.classList.remove('hidden');
}

function closePlansModal() {
  plansModal?.classList.add('hidden');
}

function handlePlanSelect(plan, inModal) {
  if (!currentUser) {
    closePlansModal();
    showAuthTab('register');
    showView('auth');
    if (plan.id !== 'essencial') {
      showToast(`Crie sua conta primeiro para assinar o ${plan.name}.`);
    }
    return;
  }

  const activePlan = getEffectivePlan(currentUser);
  if (activePlan.id === plan.id) {
    if (inModal) closePlansModal();
    showView('dashboard');
    return;
  }

  if (plan.id === 'essencial') {
    if (!inModal) openPlansModal();
    if (plansCheckoutNote) {
      plansCheckoutNote.textContent =
        'Você já possui um plano superior ativo na sua conta.';
      plansCheckoutNote.classList.remove('hidden');
    }
    return;
  }

  if (!inModal) openPlansModal();
  if (plansCheckoutNote) {
    plansCheckoutNote.textContent =
      `Plano selecionado: ${plan.name} (${plan.price}${plan.period}). O pagamento online (Pix e cartão) será ativado em breve — quando o checkout estiver conectado, seu upgrade será liberado instantaneamente aqui.`;
    plansCheckoutNote.classList.remove('hidden');
  }
}

function renderPricingCards(container, inModal = false) {
  if (!container) return;
  container.replaceChildren();
  const activePlan = currentUser ? getEffectivePlan(currentUser) : null;

  PLAN_LIST.forEach((plan) => {
    const isCurrent = activePlan?.id === plan.id;
    const card = document.createElement('article');
    card.className = `pricing-card${plan.featured ? ' featured' : ''}${isCurrent ? ' current-plan' : ''}`;

    const top = document.createElement('div');
    top.className = 'pricing-card-top';
    const name = document.createElement('h3');
    name.textContent = plan.name;
    const badge = document.createElement('span');
    badge.className = `pricing-badge${plan.featured ? ' badge-featured' : ''}`;
    badge.textContent = isCurrent ? 'Plano atual' : plan.badge;
    top.appendChild(name);
    top.appendChild(badge);
    card.appendChild(top);

    const priceRow = document.createElement('div');
    priceRow.className = 'pricing-price';
    const strong = document.createElement('strong');
    strong.textContent = plan.price;
    const period = document.createElement('span');
    period.textContent = plan.period;
    priceRow.appendChild(strong);
    priceRow.appendChild(period);
    card.appendChild(priceRow);

    const desc = document.createElement('p');
    desc.className = 'pricing-desc';
    desc.textContent = plan.description;
    card.appendChild(desc);

    const ul = document.createElement('ul');
    ul.className = 'pricing-features';
    plan.features.forEach((feat) => {
      const li = document.createElement('li');
      li.textContent = feat;
      ul.appendChild(li);
    });
    card.appendChild(ul);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn btn-full ${plan.featured && !isCurrent ? 'btn-primary' : 'btn-glass'}`;
    if (isCurrent) {
      btn.textContent = 'Seu plano atual';
      btn.disabled = true;
    } else {
      btn.textContent = plan.cta;
      btn.addEventListener('click', () => handlePlanSelect(plan, inModal));
    }
    card.appendChild(btn);

    container.appendChild(card);
  });
}

document.getElementById('btn-close-plans')?.addEventListener('click', closePlansModal);
document.getElementById('plans-modal-backdrop')?.addEventListener('click', closePlansModal);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && plansModal && !plansModal.classList.contains('hidden')) {
    closePlansModal();
  }
});
document.getElementById('btn-plan-upgrade')?.addEventListener('click', () => openPlansModal());
document.getElementById('btn-dash-plans')?.addEventListener('click', () => openPlansModal());
document.getElementById('btn-nav-plans')?.addEventListener('click', () => {
  if (views.home.classList.contains('active')) {
    document.getElementById('home-pricing')?.scrollIntoView({ behavior: 'smooth' });
  } else {
    openPlansModal();
  }
});

async function loadAdminPanel() {
  const panel = document.getElementById('admin-panel');
  const grid = document.getElementById('admin-stats-grid');
  const usersList = document.getElementById('admin-users-list');
  if (!currentUser || currentUser.role !== 'admin') {
    panel.classList.add('hidden');
    return;
  }
  try {
    const [stats, users] = await Promise.all([fetchAdminStats(), fetchAdminUsers()]);
    grid.replaceChildren();
    const items = [
      { label: 'Contas', value: stats.totalUsers },
      { label: 'Recaps', value: stats.totalRecaps },
      { label: 'Sessões', value: stats.activeSessions },
    ];
    items.forEach((it) => {
      const box = document.createElement('div');
      box.className = 'admin-stat';
      const strong = document.createElement('strong');
      strong.textContent = String(it.value);
      const span = document.createElement('span');
      span.textContent = it.label;
      box.appendChild(strong);
      box.appendChild(span);
      grid.appendChild(box);
    });

    if (usersList) {
      usersList.replaceChildren();
      users.forEach((u) => {
        const row = document.createElement('div');
        row.className = 'admin-user-row';

        const info = document.createElement('div');
        info.className = 'admin-user-info';
        const nm = document.createElement('strong');
        nm.textContent = `${u.name}${u.role === 'admin' ? ' (Admin)' : ''}`;
        const sub = document.createElement('span');
        sub.textContent = `${u.email} • ${u.recapCount} recap${u.recapCount === 1 ? '' : 's'}`;
        info.appendChild(nm);
        info.appendChild(sub);

        const sel = document.createElement('select');
        sel.className = 'admin-plan-select';
        sel.disabled = u.role === 'admin';
        PLAN_LIST.forEach((p) => {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = p.name;
          if (u.plan === p.id) opt.selected = true;
          sel.appendChild(opt);
        });
        sel.addEventListener('change', async (e) => {
          const nextPlan = e.target.value;
          try {
            await updateUserPlan(u.email, nextPlan);
            showToast(`Plano de ${u.name} atualizado para ${nextPlan}.`);
          } catch (err) {
            showToast(err.message || 'Erro ao atualizar plano.');
            loadAdminPanel();
          }
        });

        row.appendChild(info);
        row.appendChild(sel);
        usersList.appendChild(row);
      });
    }

    panel.classList.remove('hidden');
  } catch {
    panel.classList.add('hidden');
  }
}

/* ==================== AUTH ==================== */
const authAlert = document.getElementById('auth-alert');
const formLogin = document.getElementById('form-login');
const formRegister = document.getElementById('form-register');
const tabLogin = document.getElementById('tab-login');
const tabRegister = document.getElementById('tab-register');

function setAuthAlert(msg, type = 'error') {
  if (!msg) {
    authAlert.classList.add('hidden');
    authAlert.textContent = '';
    return;
  }
  authAlert.className = `alert ${type}`;
  authAlert.textContent = msg;
}

function showAuthTab(mode) {
  setAuthAlert('');
  const isLogin = mode === 'login';
  tabLogin.classList.toggle('active', isLogin);
  tabRegister.classList.toggle('active', !isLogin);
  tabLogin.setAttribute('aria-selected', String(isLogin));
  tabRegister.setAttribute('aria-selected', String(!isLogin));
  formLogin.classList.toggle('hidden', !isLogin);
  formRegister.classList.toggle('hidden', isLogin);
}

tabLogin.addEventListener('click', () => showAuthTab('login'));
tabRegister.addEventListener('click', () => showAuthTab('register'));

document.querySelectorAll('.toggle-pw').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    btn.textContent = isHidden ? 'Ocultar' : 'Mostrar';
  });
});

document.getElementById('reg-password').addEventListener('input', (e) => {
  const info = evaluatePasswordStrength(e.target.value);
  const fill = document.getElementById('pw-strength-fill');
  const text = document.getElementById('pw-strength-text');
  fill.style.width = `${info.pct}%`;
  fill.style.backgroundColor = info.color;
  text.textContent = info.label;
});

formRegister.addEventListener('submit', async (e) => {
  e.preventDefault();
  setAuthAlert('');

  const name = sanitizeText(document.getElementById('reg-name').value, 50);
  const email = document.getElementById('reg-email').value.trim().toLowerCase();
  const password = document.getElementById('reg-password').value;
  const pwConfirm = document.getElementById('reg-password-confirm').value;

  if (name.length < 2) {
    setAuthAlert('Informe seu nome (mínimo 2 caracteres).');
    return;
  }
  if (!isValidEmail(email)) {
    setAuthAlert('Informe um e-mail válido.');
    return;
  }
  if (password.length < 8) {
    setAuthAlert('A senha deve ter pelo menos 8 caracteres.');
    return;
  }
  if (password !== pwConfirm) {
    setAuthAlert('As senhas não coincidem.');
    return;
  }

  try {
    currentUser = await registerUser({ name, email, password });
    updateNavForUser();
    formRegister.reset();
    showToast(`Conta criada! Bem-vindo, ${currentUser.name}.`);
    await loadSavedRecaps();
    showView('dashboard');
  } catch (err) {
    setAuthAlert(err.message);
  }
});

formLogin.addEventListener('submit', async (e) => {
  e.preventDefault();
  setAuthAlert('');

  const email = document.getElementById('login-email').value.trim().toLowerCase();
  const password = document.getElementById('login-password').value;

  if (!isValidEmail(email) || !password) {
    setAuthAlert('Preencha e-mail e senha válidos.');
    return;
  }

  try {
    currentUser = await loginUser({ email, password });
    updateNavForUser();
    formLogin.reset();
    showToast(`Bem-vindo de volta, ${currentUser.name}.`);
    await loadSavedRecaps();
    showView('dashboard');
  } catch (err) {
    setAuthAlert(err.message);
  }
});

/* ==================== NAVIGATION ==================== */
document.querySelectorAll('[data-nav]').forEach((el) => {
  el.addEventListener('click', () => showView(el.dataset.nav));
});

document.getElementById('nav-brand').addEventListener('click', (e) => {
  e.preventDefault();
  showView(currentUser ? 'dashboard' : 'home');
});

document.getElementById('btn-nav-login').addEventListener('click', () => {
  showAuthTab('login');
  showView('auth');
});

document.getElementById('btn-nav-register').addEventListener('click', () => {
  showAuthTab('register');
  showView('auth');
});

document.getElementById('btn-hero-start').addEventListener('click', () => {
  if (currentUser) {
    showView('dashboard');
  } else {
    showAuthTab('register');
    showView('auth');
  }
});

document.getElementById('btn-hero-demo').addEventListener('click', () => {
  player.open(createDemoRecap());
});

document.getElementById('btn-dash-demo').addEventListener('click', () => {
  player.open(createDemoRecap());
});

document.getElementById('btn-logout').addEventListener('click', async () => {
  await logoutUser();
  currentUser = null;
  stagedPhotos = [];
  customAudio = null;
  renderStagedPhotos();
  updateNavForUser();
  showToast('Sessão encerrada.');
  showView('home');
});

/* ==================== AUDIO & PHOTO UPLOAD ==================== */
const audioInput = document.getElementById('recap-audio-input');
audioInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) {
    customAudio = null;
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showToast('O arquivo de música deve ter no máximo 15 MB.');
    audioInput.value = '';
    customAudio = null;
    return;
  }
  const url = URL.createObjectURL(file);
  customAudio = { url, name: file.name.replace(/\.[^.]+$/, '') };
  showToast(`Música carregada: ${customAudio.name}`);
});

const dropzone = document.getElementById('photo-dropzone');
const photoInput = document.getElementById('photo-input');
const uploadStatus = document.getElementById('upload-status');
const stagingWrap = document.getElementById('photos-staging');
const stagingGrid = document.getElementById('staging-grid');
const stagingCount = document.getElementById('staging-count');

dropzone.addEventListener('click', () => photoInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    photoInput.click();
  }
});

dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  if (e.dataTransfer?.files?.length) {
    handleSelectedFiles(e.dataTransfer.files);
  }
});

photoInput.addEventListener('change', (e) => {
  if (e.target.files?.length) {
    handleSelectedFiles(e.target.files);
    photoInput.value = '';
  }
});

async function handleSelectedFiles(fileList) {
  const plan = getEffectivePlan(currentUser);
  const maxPhotos = plan.maxPhotosPerRecap !== null ? plan.maxPhotosPerRecap : 150;
  const remaining = Math.max(0, maxPhotos - stagedPhotos.length);

  if (remaining <= 0) {
    const msg =
      plan.maxPhotosPerRecap !== null
        ? `Seu plano ${plan.name} permite até ${plan.maxPhotosPerRecap} fotos por Recap. Faça upgrade para adicionar mais fotos.`
        : 'Limite máximo técnico de fotos por Recap atingido.';
    showToast(msg);
    if (plan.maxPhotosPerRecap !== null) openPlansModal(msg);
    return;
  }

  const incoming = Array.from(fileList);
  const clipped = incoming.length > remaining;
  const files = incoming.slice(0, remaining);
  const defaultLoc = sanitizeText(document.getElementById('recap-default-location').value, 60);

  uploadStatus.classList.remove('hidden');
  uploadStatus.textContent = `Analisando ${files.length} foto(s)...`;

  let added = 0;
  let rejected = 0;

  for (const file of files) {
    const check = await validateImageFile(file);
    if (!check.valid) {
      rejected++;
      showToast(check.reason);
      continue;
    }
    try {
      const analyzed = await analyzeAndOptimizePhoto(file, defaultLoc);
      stagedPhotos.push(analyzed);
      added++;
    } catch {
      rejected++;
    }
  }

  uploadStatus.classList.add('hidden');
  renderStagedPhotos();
  if (added > 0) {
    showToast(`${added} foto(s) analisada(s).${rejected ? ` (${rejected} ignorada(s))` : ''}`);
  }
  if (clipped && plan.maxPhotosPerRecap !== null) {
    const msg = `Limite do plano ${plan.name} atingido (${plan.maxPhotosPerRecap} fotos por Recap). Faça upgrade para enviar até 20 fotos ou ilimitadas.`;
    showToast(msg);
    openPlansModal(msg);
  }
}

function toLocalDateInputValue(ts) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getDateSourceLabel(photo) {
  const base =
    photo.dateSource === 'exif' || photo.dateSource === 'xmp'
      ? 'Data original'
      : photo.dateSource === 'filename'
        ? 'Data pelo nome'
        : photo.dateSource === 'manual'
          ? 'Data ajustada'
          : 'Data do arquivo';
  return photo.hasGps ? `${base} • GPS` : base;
}

function renderStagedPhotos() {
  stagingCount.textContent = String(stagedPhotos.length);
  stagingWrap.classList.toggle('hidden', stagedPhotos.length === 0);
  stagingGrid.replaceChildren();

  stagedPhotos.forEach((photo, idx) => {
    const card = document.createElement('div');
    card.className = 'photo-item';

    const thumb = document.createElement('div');
    thumb.className = 'photo-thumb-wrap';

    const img = document.createElement('img');
    img.src = photo.dataUrl;
    img.alt = photo.name;
    img.style.objectPosition = `${photo.focalX ?? 50}% ${photo.focalY ?? 20}%`;
    thumb.appendChild(img);

    const themeBtn = document.createElement('button');
    themeBtn.type = 'button';
    themeBtn.className = `photo-theme-btn ${photo.isTheme ? 'active' : ''}`;
    themeBtn.textContent = photo.isTheme ? 'Tema ativo' : 'Usar tema';
    themeBtn.addEventListener('click', () => {
      const nextState = !photo.isTheme;
      stagedPhotos.forEach((p) => { p.isTheme = false; });
      photo.isTheme = nextState;
      renderStagedPhotos();
    });
    thumb.appendChild(themeBtn);

    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = `photo-star-btn ${photo.starred ? 'starred' : ''}`;
    starBtn.textContent = photo.starred ? 'Favorita' : 'Destacar';
    starBtn.addEventListener('click', () => {
      photo.starred = !photo.starred;
      starBtn.classList.toggle('starred', photo.starred);
      starBtn.textContent = photo.starred ? 'Favorita' : 'Destacar';
    });
    thumb.appendChild(starBtn);

    const score = document.createElement('span');
    score.className = 'photo-score-badge';
    score.textContent = `Nota ${photo.qualityScore}`;
    thumb.appendChild(score);

    const meta = document.createElement('div');
    meta.className = 'photo-meta-edit';

    const dateLbl = document.createElement('span');
    dateLbl.className = `photo-date-label ${photo.dateSource === 'file' ? 'is-fallback' : ''}`;
    dateLbl.textContent = getDateSourceLabel(photo);
    meta.appendChild(dateLbl);

    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.className = 'photo-date-input';
    dateInput.value = toLocalDateInputValue(photo.timestamp);
    dateInput.title = 'Ajuste a data se o arquivo perdeu os metadados originais';
    dateInput.addEventListener('change', (e) => {
      const parts = e.target.value.split('-').map(Number);
      if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
        const updated = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
        stagedPhotos[idx].timestamp = updated.getTime();
        stagedPhotos[idx].dateIso = updated.toISOString();
        stagedPhotos[idx].monthIndex = updated.getMonth();
        stagedPhotos[idx].year = updated.getFullYear();
        stagedPhotos[idx].dateSource = 'manual';
        dateLbl.classList.remove('is-fallback');
        dateLbl.textContent = getDateSourceLabel(stagedPhotos[idx]);
      }
    });
    meta.appendChild(dateInput);

    const locInput = document.createElement('input');
    locInput.type = 'text';
    locInput.className = 'photo-loc-input';
    locInput.maxLength = 50;
    locInput.value = photo.location;
    locInput.placeholder = 'Local da foto...';
    locInput.addEventListener('input', (e) => {
      stagedPhotos[idx].location = sanitizeText(e.target.value, 50) || 'Local não informado';
    });
    meta.appendChild(locInput);

    card.appendChild(thumb);
    card.appendChild(meta);
    stagingGrid.appendChild(card);
  });
}

document.getElementById('btn-clear-photos').addEventListener('click', () => {
  stagedPhotos = [];
  renderStagedPhotos();
});

const btnGenerateRecap = document.getElementById('btn-generate-recap');
btnGenerateRecap.addEventListener('click', async () => {
  if (!currentUser || stagedPhotos.length === 0) return;

  const plan = getEffectivePlan(currentUser);
  if (plan.maxRecaps !== null && savedRecapsCount >= plan.maxRecaps) {
    const msg = `Você atingiu o limite de ${plan.maxRecaps} Recaps salvos do plano ${plan.name}. Faça upgrade ou exclua um Recap antigo.`;
    showToast(msg);
    openPlansModal(msg);
    return;
  }
  if (plan.maxPhotosPerRecap !== null && stagedPhotos.length > plan.maxPhotosPerRecap) {
    const msg = `Seu plano ${plan.name} permite até ${plan.maxPhotosPerRecap} fotos por Recap. Remova fotos extras ou faça upgrade.`;
    showToast(msg);
    openPlansModal(msg);
    return;
  }

  const titleInput = document.getElementById('recap-title');
  const title = sanitizeText(titleInput.value, 60);
  if (title.length < 2) {
    showToast('Informe um título para o seu Recap.');
    titleInput.focus();
    titleInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  const year = Number(document.getElementById('recap-year').value) || 2026;
  const category = 'auto';
  const vibeId = 'auto';
  const rawMusicLink = document.getElementById('recap-music-link').value.trim();
  const closingMessage = sanitizeText(document.getElementById('recap-closing-message').value, 220);

  let musicLink = null;
  if (rawMusicLink) {
    musicLink = parseMusicLink(rawMusicLink);
    if (!musicLink) {
      showToast('Link inválido. Cole um link de música do YouTube ou Spotify.');
      return;
    }
    const resolved = await resolveMusicLinkPreview(musicLink.originalUrl);
    if (resolved?.previewUrl) {
      musicLink.previewUrl = resolved.previewUrl;
      musicLink.resolvedTitle = resolved.title || '';
    }
  }

  const originalLabel = btnGenerateRecap.textContent;
  btnGenerateRecap.disabled = true;
  btnGenerateRecap.textContent = 'Preparando seu Recap...';

  try {
    const uploadedPhotos = await uploadPhotosToStorage(stagedPhotos);
    uploadedPhotos.forEach((p, idx) => {
      if (stagedPhotos[idx] && p.dataUrl !== stagedPhotos[idx].dataUrl) {
        stagedPhotos[idx].dataUrl = p.dataUrl;
      }
    });

    const recap = buildRecapData({
      title,
      year,
      category,
      vibeId,
      photos: uploadedPhotos,
      ownerEmail: currentUser.email,
      customAudio,
      musicLink,
      closingMessage,
    });

    try {
      await saveRecap(recap);
      await loadSavedRecaps();
      player.open(recap);
    } catch (err) {
      showToast(err.message);
      if (err.code === 'PLAN_RECAP_LIMIT' || err.code === 'PLAN_PHOTO_LIMIT') {
        openPlansModal(err.message);
      }
    }
  } finally {
    btnGenerateRecap.disabled = false;
    btnGenerateRecap.textContent = originalLabel;
  }
});

async function copyTextToClipboard(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

async function shareRecap(recap) {
  if (!recap) return;
  try {
    let token = recap.shareToken || null;
    if (!token && recap.id) {
      const res = await createShareLink(recap.id);
      token = res?.shareToken || null;
      if (token) {
        recap.shareToken = token;
        if (currentUser) loadSavedRecaps();
      }
    }
    if (!token) {
      showToast('Salve o Recap antes de compartilhar.');
      return;
    }

    const shareUrl = `${window.location.origin}/?r=${encodeURIComponent(token)}`;
    const copied = await copyTextToClipboard(shareUrl);

    if (navigator.share && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try {
        await navigator.share({
          title: `${recap.title} (${recap.year}) — Memora Recap`,
          text: 'Veja o Recap que preparei para você:',
          url: shareUrl,
        });
        return;
      } catch {
        // User canceled native share; fall back to copied toast
      }
    }

    if (copied) {
      showToast('Link de compartilhamento copiado! Envie para quem quiser assistir.');
    } else {
      window.prompt('Copie o link para compartilhar seu Recap:', shareUrl);
    }
  } catch (err) {
    showToast(err.message || 'Não foi possível gerar o link de compartilhamento.');
  }
}

player.setShareHandler((recap) => shareRecap(recap));

document.getElementById('btn-shared-play')?.addEventListener('click', () => {
  if (activeSharedRecap) {
    player.open(activeSharedRecap);
  }
});

document.getElementById('btn-shared-download')?.addEventListener('click', () => {
  if (activeSharedRecap) {
    downloadSummaryCard(activeSharedRecap);
  }
});

document.getElementById('btn-shared-create')?.addEventListener('click', () => {
  const cleanUrl = window.location.pathname;
  window.history.replaceState({}, '', cleanUrl);
  if (currentUser) {
    showView('dashboard');
  } else {
    showView('home');
  }
});

async function openSharedViewFromToken(token) {
  const titleEl = document.getElementById('shared-title');
  const metaEl = document.getElementById('shared-meta');
  const badgeEl = document.getElementById('shared-badge');
  const bgEl = document.getElementById('shared-bg');
  const thumbWrap = document.getElementById('shared-thumb');
  const thumbImg = document.getElementById('shared-thumb-img');
  const actionsEl = document.getElementById('shared-actions');
  const errorEl = document.getElementById('shared-error');

  titleEl.textContent = 'Carregando Recap...';
  metaEl.textContent = '';
  errorEl.classList.add('hidden');
  thumbWrap.classList.add('hidden');
  actionsEl.classList.add('hidden');
  showView('shared');

  try {
    const recap = await fetchSharedRecap(token);
    if (!recap) {
      throw new Error('Recap não encontrado.');
    }
    activeSharedRecap = recap;
    badgeEl.textContent = `RETROSPECTIVA ${recap.year}`;
    titleEl.textContent = recap.title;
    metaEl.textContent = `${recap.totalPhotos} foto${recap.totalPhotos > 1 ? 's' : ''} • ${recap.vibeLabel}`;

    const cover = recap.themePhoto || recap.bestPhotos?.[0] || recap.photos?.[0];
    if (cover?.dataUrl) {
      bgEl.style.backgroundImage = `url("${cover.dataUrl}")`;
      thumbImg.src = cover.dataUrl;
      thumbImg.style.objectPosition = `${cover.focalX ?? 50}% ${cover.focalY ?? 30}%`;
      thumbWrap.classList.remove('hidden');
    }
    document.getElementById('btn-shared-play').classList.remove('hidden');
    document.getElementById('btn-shared-download').classList.remove('hidden');
    actionsEl.classList.remove('hidden');
  } catch (err) {
    activeSharedRecap = null;
    titleEl.textContent = 'Recap indisponível';
    metaEl.textContent = '';
    errorEl.textContent = err.message || 'Este link de compartilhamento não existe ou foi removido.';
    errorEl.classList.remove('hidden');
    document.getElementById('btn-shared-play').classList.remove('hidden');
    document.getElementById('btn-shared-download').classList.remove('hidden');
    actionsEl.classList.remove('hidden');
    document.getElementById('btn-shared-play').classList.add('hidden');
    document.getElementById('btn-shared-download').classList.add('hidden');
  }
}

async function loadSavedRecaps() {
  if (!currentUser) return;
  const listEl = document.getElementById('saved-recaps-list');
  const recaps = await getMyRecaps();
  savedRecapsCount = recaps.length;
  updatePlanUI();
  listEl.replaceChildren();

  if (recaps.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const p = document.createElement('p');
    p.textContent = 'Você ainda não salvou nenhum Recap. Suba suas fotos ao lado para começar.';
    empty.appendChild(p);
    listEl.appendChild(empty);
    return;
  }

  recaps.forEach((r) => {
    const card = document.createElement('div');
    card.className = 'saved-card';

    const top = document.createElement('div');
    top.className = 'saved-card-top';

    const info = document.createElement('div');
    const h4 = document.createElement('h4');
    h4.textContent = `${r.title} (${r.year})`;
    const meta = document.createElement('div');
    meta.className = 'saved-card-meta';
    meta.textContent = `${r.totalPhotos} fotos • ${r.vibeLabel}${r.shareToken ? ' • Link público ativo' : ''}`;
    info.appendChild(h4);
    info.appendChild(meta);
    top.appendChild(info);

    const actions = document.createElement('div');
    actions.className = 'saved-card-actions';

    const btnPlay = document.createElement('button');
    btnPlay.type = 'button';
    btnPlay.className = 'btn btn-primary btn-sm';
    btnPlay.textContent = 'Assistir';
    btnPlay.addEventListener('click', () => player.open(r));

    const btnShare = document.createElement('button');
    btnShare.type = 'button';
    btnShare.className = 'btn btn-glass btn-sm';
    btnShare.textContent = r.shareToken ? 'Copiar link' : 'Compartilhar';
    btnShare.addEventListener('click', () => shareRecap(r));

    const btnCard = document.createElement('button');
    btnCard.type = 'button';
    btnCard.className = 'btn btn-glass btn-sm';
    btnCard.textContent = 'Baixar Card';
    btnCard.addEventListener('click', () => downloadSummaryCard(r));

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'btn btn-outline-sm';
    btnDel.textContent = 'Excluir';
    btnDel.addEventListener('click', async () => {
      await deleteRecapById(r.id);
      await loadSavedRecaps();
      showToast('Recap removido.');
    });

    actions.appendChild(btnPlay);
    actions.appendChild(btnShare);
    if (r.shareToken) {
      const btnRevoke = document.createElement('button');
      btnRevoke.type = 'button';
      btnRevoke.className = 'btn btn-outline-sm';
      btnRevoke.textContent = 'Desativar link';
      btnRevoke.addEventListener('click', async () => {
        try {
          await revokeShareLink(r.id);
          await loadSavedRecaps();
          showToast('Link de compartilhamento desativado.');
        } catch (err) {
          showToast(err.message || 'Não foi possível desativar o link.');
        }
      });
      actions.appendChild(btnRevoke);
    }
    actions.appendChild(btnCard);
    actions.appendChild(btnDel);

    card.appendChild(top);
    card.appendChild(actions);
    listEl.appendChild(card);
  });
}

/* ==================== COOKIES & INIT ==================== */
function initCookieBanner() {
  const banner = document.getElementById('cookie-banner');
  const accepted = document.cookie.split(';').some((c) => c.trim().startsWith('memora_cookie_consent=1'));
  if (!accepted) {
    banner.classList.remove('hidden');
  }
  document.getElementById('btn-accept-cookies').addEventListener('click', () => {
    document.cookie = 'memora_cookie_consent=1; Max-Age=31536000; Path=/; SameSite=Lax';
    banner.classList.add('hidden');
  });
}

window.addEventListener('hashchange', () => {
  const h = window.location.hash;
  if (h === '#configuracoes' && currentUser) showView('settings', false);
  else if (h === '#estudio' && currentUser) showView('dashboard', false);
  else if (h === '#entrar' && !currentUser) showView('auth', false);
  else if (h === '#inicio' && !currentUser) showView('home', false);
});

(async function init() {
  initCookieBanner();
  renderPricingCards(document.getElementById('home-pricing-grid'));
  const params = new URLSearchParams(window.location.search);
  const sharedToken = params.get('r');
  const authNotice = params.get('auth_notice');

  const user = await fetchCurrentUser();
  if (user) {
    currentUser = user;
    updateNavForUser();
    await loadSavedRecaps();
  }

  if (sharedToken) {
    await openSharedViewFromToken(sharedToken);
    return;
  }

  if (authNotice) {
    const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
    window.history.replaceState({}, '', cleanUrl);
    if (!currentUser) {
      showAuthTab('login');
      showView('auth', false);
      if (authNotice === 'google_unconfigured') {
        setAuthAlert('Login com Google ainda precisa das chaves GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET na Vercel.');
      } else {
        setAuthAlert('Não foi possível concluir o login com o Google. Tente novamente.');
      }
      return;
    }
  }

  if (currentUser) {
    if (window.location.hash === '#configuracoes') {
      showView('settings');
    } else {
      showView('dashboard');
    }
  } else if (window.location.hash === '#entrar' || window.location.hash === '#auth') {
    showAuthTab('login');
    showView('auth');
  }
})();
