/* Caderno Verde — versão independente (estática, sem build)
 * Login Google + Firestore quando o Firebase está configurado;
 * localStorage como fallback quando não está.
 * Layout estilo Evernote (3 colunas), PWA, offline, Kanban, versões,
 * notas com senha, importação/exportação, paleta de comandos e blocos ricos.
 * Nenhuma dependência do Muse aqui: só JS puro + Firebase via CDN.
 * As constantes do Firebase vêm de window.CADERNO_VERDE_CONFIG
 * (firebase-config.js) e são lidas aqui com nomes próprios (FB_CONFIG,
 * FB_ALLOWED_EMAILS) para não colidir com as do arquivo de configuração.
 */
'use strict';

/* ---------------- utilidades ---------------- */
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const nowIso = () => new Date().toISOString();
const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function fmtDate(iso) { try { return dateFmt.format(new Date(iso)); } catch (e) { return ''; } }
function fmtDateTime(iso) { try { return dateTimeFmt.format(new Date(iso)); } catch (e) { return ''; } }
function relDate(iso) {
  const d = new Date(iso); const n = new Date();
  if (d.toDateString() === n.toDateString()) return 'hoje';
  const y = new Date(n); y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'ontem';
  return fmtDate(iso);
}
function plainTextOf(html) {
  const div = document.createElement('div'); div.innerHTML = html || '';
  return (div.textContent || '').replace(/\s+/g, ' ').trim();
}
function snippet(html) {
  if (isEncryptedHtml(html)) return '🔒 Nota protegida por senha';
  return plainTextOf(html).slice(0, 140);
}
function countWords(text) { return (text || '').split(/\s+/).filter(Boolean).length; }
function readingMinutes(words) { return Math.max(1, Math.ceil(words / 200)); }
let toastTimer = null;
/* toast(msg) simples, ou toast(msg, 'Desfazer', fn, 7000) com botão de ação. */
function toast(msg, actionLabel, actionFn, ms) {
  const t = $('#toast'); if (!t) return;
  t.innerHTML = '';
  const span = document.createElement('span'); span.textContent = msg; t.appendChild(span);
  if (actionLabel && actionFn) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-action'; b.textContent = actionLabel;
    b.addEventListener('click', () => { t.classList.add('hidden'); clearTimeout(toastTimer); actionFn(); });
    t.appendChild(b);
  }
  t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms || (actionLabel ? 7000 : 3200));
}
function downloadFile(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: type || 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const loadedScripts = {};
function loadScript(src) {
  if (loadedScripts[src]) return loadedScripts[src];
  loadedScripts[src] = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = () => resolve(true);
    s.onerror = () => reject(new Error('Não foi possível carregar ' + src));
    document.head.appendChild(s);
  });
  return loadedScripts[src];
}

const CFG = (window.CADERNO_VERDE_CONFIG || {});
const FB_CONFIG = CFG.FIREBASE_CONFIG || {};
const FB_ALLOWED_EMAILS = (CFG.ALLOWED_EMAILS || []).map((e) => String(e).toLowerCase());
const FIREBASE_READY = !!CFG.CONFIGURED && typeof firebase !== 'undefined' && FB_CONFIG.apiKey;
const NOTEBOOK_COLORS = ['#00a82d', '#2563eb', '#7c3aed', '#db2777', '#d97706', '#0891b2', '#dc2626', '#4d7c0f'];
const NOTEBOOK_ICONS = ['📗', '📘', '📙', '📕', '💼', '🏠', '📚', '💡', '✈️', '💰', '❤️', '🛒'];
const LOCAL_KEY = 'caderno-verde-local-v1';
const VERSIONS_KEY = 'caderno-verde-versions-v1';
const PIN_KEY = 'caderno-verde-pin-v1';
const SETTINGS_KEY = 'caderno-verde-settings-v1';
const KANBAN_TAGS = { todo: 'kanban/todo', doing: 'kanban/doing', done: 'kanban/done' };
const PRIORITIES = { high: { label: 'Alta', icon: '🔴' }, medium: { label: 'Média', icon: '🟡' }, low: { label: 'Baixa', icon: '🟢' } };
const TEMPLATES = [
  { id: 'tarefas', label: 'Lista de tarefas', desc: 'Checklist com tarefas marcáveis', title: 'Lista de tarefas',
    html: '<ul class="checklist"><li><input type="checkbox"><span>Primeira tarefa</span></li><li><input type="checkbox"><span>Segunda tarefa</span></li><li><input type="checkbox"><span>Terceira tarefa</span></li></ul>' },
  { id: 'reuniao', label: 'Reunião', desc: 'Pauta, participantes e decisões', title: 'Reunião',
    html: '<h2>Pauta</h2><p></p><h2>Participantes</h2><p></p><h2>Decisões</h2><ul><li></li></ul>' },
  { id: 'diario', label: 'Diário', desc: 'Um registro do dia', title: 'Diário — ' + new Date().toLocaleDateString('pt-BR'),
    html: '<p>Hoje…</p>' },
  { id: 'projeto', label: 'Projeto', desc: 'Objetivo, etapas e prazos', title: 'Novo projeto',
    html: '<h2>Objetivo</h2><p></p><h2>Etapas</h2><ul class="checklist"><li><input type="checkbox"><span>Primeira etapa</span></li></ul>' }
];

/* ---------------- estado ---------------- */
const state = {
  mode: FIREBASE_READY ? 'cloud' : 'local', // 'cloud' | 'local'
  user: null,               // {uid, name, email, photo} ou {name:'Modo local'}
  notebooks: [],            // {id, name, color, icon, isPinned, createdAt, updatedAt}
  notes: [],                // {id, notebookId, title, contentHtml, contentText, tags[], isFavorite, isPinned, isArchived, isLocked, priority, dueDate, recurrence, wordGoal, reminderAt, trashedAt, createdAt, updatedAt}
  view: 'home',             // home | inbox | tasks | kanban | favorites | archived | reminders | trash | notebook
  viewNotebookId: null,
  viewTag: null,
  query: '',
  sort: 'updated',
  selectMode: false,            // seleção em lote na lista de notas
  selectedIds: [],              // ids das notas selecionadas no modo lote
  kanbanGroup: 'priority',  // 'priority' | 'status'
  chips: [],                // filtros rápidos ativos na lista (chips)
  cloudLoaded: false,       // true após a 1ª sincronização das notas
  openNoteId: null,
  saveTimer: null,
  unsubscribers: [],
  pinUnlocked: false,
  deferredInstallPrompt: null,
  online: typeof navigator !== 'undefined' ? navigator.onLine !== false : true
};
// Senhas de notas desbloqueadas e conteúdos descriptografados: só em memória, nunca salvos.
const notePasswords = {};
const decryptedCache = {};

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return { backupDays: [2, 5], backupReminder: true, lastBackupAt: null };
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings)); } catch (e) {}
}
state.settings = loadSettings();

/* ---------------- criptografia de notas (Web Crypto, AES-GCM) ---------------- */
const ENC_PREFIX = 'nv-e2e-v1';
function b64encode(bytes) {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function isEncryptedHtml(html) {
  return !!html && String(html).includes('data-nv-enc="v1"');
}
async function deriveAesKey(password, salt) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt, iterations: 120000, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function encryptHtml(plainHtml, password) {
  if (!crypto || !crypto.subtle) throw new Error('Criptografia não suportada neste navegador.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(plainHtml || '<p></p>'));
  return '<div data-nv-enc="v1" data-salt="' + b64encode(salt) + '" data-iv="' + b64encode(iv) + '">' +
    b64encode(new Uint8Array(cipher)) + '</div>';
}
async function decryptHtml(encHtml, password) {
  if (!crypto || !crypto.subtle) throw new Error('Criptografia não suportada neste navegador.');
  const div = document.createElement('div'); div.innerHTML = encHtml;
  const el = div.querySelector('[data-nv-enc="v1"]');
  if (!el) throw new Error('Conteúdo criptografado inválido.');
  const key = await deriveAesKey(password, b64decode(el.dataset.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64decode(el.dataset.iv) }, key, b64decode(el.textContent.trim()));
  return new TextDecoder().decode(plain);
}

/* ---------------- PIN do app (só neste aparelho) ---------------- */
async function hashPin(pin) {
  const data = new TextEncoder().encode('caderno-verde-pin:' + pin);
  if (crypto && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0; for (let i = 0; i < data.length; i++) h = ((h << 5) - h + data[i]) | 0;
  return 'fallback-' + String(h);
}
function pinHash() {
  try { return localStorage.getItem(PIN_KEY) || ''; } catch (e) { return ''; }
}

/* ---------------- armazenamento local ---------------- */
function loadLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return { notebooks: [], notes: [] };
    const data = JSON.parse(raw);
    return { notebooks: (data.notebooks || []).map(normalizeNotebook), notes: (data.notes || []).map(normalizeNote) };
  } catch (e) { return { notebooks: [], notes: [] }; }
}
function saveLocal() {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ notebooks: state.notebooks, notes: state.notes }));
  } catch (e) { /* armazenamento cheio ou bloqueado: o app segue em memória */ }
}
function persist() {
  if (state.mode === 'local') saveLocal();
  // No modo nuvem, cada escrita vai direto ao Firestore (saveDoc/deleteDoc).
}
function loadVersions() {
  try { return JSON.parse(localStorage.getItem(VERSIONS_KEY) || '{}'); } catch (e) { return {}; }
}
function saveVersions(map) {
  try { localStorage.setItem(VERSIONS_KEY, JSON.stringify(map)); } catch (e) {}
}
function recordVersion(note) {
  if (!note || !note.id || note.trashedAt) return;
  const map = loadVersions();
  const list = Array.isArray(map[note.id]) ? map[note.id] : [];
  const last = list[0];
  if (last && last.contentHtml === note.contentHtml && last.title === note.title) return;
  if (last && (Date.now() - new Date(last.savedAt).getTime()) < 5 * 60 * 1000) return; // no máximo 1 versão a cada 5 min
  list.unshift({ id: uid(), savedAt: nowIso(), title: note.title || '', contentHtml: note.contentHtml || '', contentText: note.contentText || '' });
  map[note.id] = list.slice(0, 5); // guarda as 5 versões mais recentes
  saveVersions(map);
}

/* ---------------- Firebase ---------------- */
let db = null, auth = null;
function initFirebase() {
  if (!FIREBASE_READY) return false;
  try {
    if (!firebase.apps.length) firebase.initializeApp(FB_CONFIG);
    auth = firebase.auth();
    db = firebase.firestore();
    // Persistência offline: o Firestore guarda uma cópia local e sincroniza
    // quando a internet volta. Se não der (outra aba, navegador antigo), segue online.
    try {
      db.enablePersistence({ synchronizeTabs: true }).catch((e) => {
        console.warn('Persistência offline do Firestore indisponível:', e && e.code ? e.code : e);
      });
    } catch (e) { console.warn('Persistência offline indisponível:', e); }
    return true;
  } catch (e) {
    console.error('Falha ao iniciar o Firebase:', e);
    return false;
  }
}
function userCollections() {
  const base = db.collection('users').doc(state.user.uid);
  return { notebooks: base.collection('notebooks'), notes: base.collection('notes') };
}
function cleanDoc(obj) {
  const out = {};
  Object.keys(obj).forEach((k) => { if (obj[k] !== undefined) out[k] = obj[k]; });
  return out;
}
async function saveDoc(col, doc) {
  if (state.mode !== 'cloud') { persist(); return; }
  try {
    await userCollections()[col].doc(String(doc.id)).set(cleanDoc(doc), { merge: true });
    setSaveStatus('saved');
  } catch (e) { setSaveStatus('error'); console.error('Erro ao salvar na nuvem:', e); }
}
async function deleteDoc(col, id) {
  if (state.mode !== 'cloud') { persist(); return; }
  try { await userCollections()[col].doc(String(id)).delete(); }
  catch (e) { console.error('Erro ao excluir na nuvem:', e); }
}
function subscribeCloud() {
  if (state.mode !== 'cloud') return;
  subscribeTemplates();
  const cols = userCollections();
  state.unsubscribers.forEach((u) => { try { u(); } catch (e) {} });
  state.unsubscribers = [
    cols.notebooks.orderBy('createdAt').onSnapshot((snap) => {
      state.notebooks = snap.docs.map((d) => normalizeNotebook({ id: d.id, ...d.data() }));
      renderAll();
    }, (e) => console.error('Erro ao ouvir cadernos:', e)),
    cols.notes.orderBy('updatedAt', 'desc').onSnapshot((snap) => {
      state.notes = snap.docs.map((d) => normalizeNote({ id: d.id, ...d.data() }));
      if (!state.cloudLoaded) { state.cloudLoaded = true; restoreSession(); }
      renderAll();
    }, (e) => console.error('Erro ao ouvir notas:', e))
  ];
}

/* ---------------- online / offline ---------------- */
function updateNetStatus() {
  state.online = navigator.onLine !== false;
  const el = $('#net-status');
  if (!el) return;
  el.textContent = state.online ? '● Online' : '● Offline — as notas serão sincronizadas quando a internet voltar';
  el.classList.toggle('offline', !state.online);
  updateSyncStatus();
}
function updateSyncStatus() {
  const sync = $('#sync-status'); if (!sync) return;
  if (state.mode === 'cloud') {
    sync.textContent = state.online
      ? '☁️ Nuvem: sincronizado com o Firebase'
      : '☁️ Nuvem: offline — alterações salvas localmente e enviadas ao voltar';
    sync.className = 'sync-status cloud';
  } else {
    sync.textContent = '💾 Modo local — configure o Firebase para sincronizar na nuvem';
    sync.className = 'sync-status local';
  }
}

/* ---------------- PWA ---------------- */
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return; // file:// não suporta SW
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service Worker não registrado:', e));
  });
}

/* ---------------- auth ---------------- */
function emailAllowed(email) {
  if (!FB_ALLOWED_EMAILS.length) return true;
  return FB_ALLOWED_EMAILS.includes(String(email || '').toLowerCase());
}
async function signInGoogle() {
  const err = $('#login-error'); err.classList.add('hidden');
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    const cred = await auth.signInWithPopup(provider);
    if (!emailAllowed(cred.user.email)) {
      await auth.signOut();
      err.textContent = 'Este e-mail não está autorizado a abrir o Caderno Verde.';
      err.classList.remove('hidden');
      return;
    }
    // onAuthStateChanged assume a partir daqui.
  } catch (e) {
    err.textContent = 'Não foi possível entrar com o Google. Verifique se o login Google está ativo no Firebase e tente de novo.';
    err.classList.remove('hidden');
    console.error(e);
  }
}
async function signOut() {
  state.unsubscribers.forEach((u) => { try { u(); } catch (e) {} });
  state.unsubscribers = [];
  if (auth) { try { await auth.signOut(); } catch (e) {} }
  state.user = null; state.notes = []; state.notebooks = []; state.openNoteId = null;
  state.pinUnlocked = false;
  try { sessionStorage.removeItem('cv-pin-unlocked'); } catch (e) {}
  Object.keys(notePasswords).forEach((k) => delete notePasswords[k]);
  Object.keys(decryptedCache).forEach((k) => delete decryptedCache[k]);
  showLogin();
}
function enterApp(user, mode) {
  state.mode = mode;
  state.user = user;
  $('#login-screen').classList.add('hidden');
  $('#user-name').textContent = user.name || user.email || 'Modo local';
  const photo = $('#user-photo');
  if (user.photo) { photo.src = user.photo; photo.classList.remove('hidden'); }
  else photo.classList.add('hidden');
  updateSyncStatus();
  if (mode === 'local') {
    const data = loadLocal();
    state.notebooks = data.notebooks; state.notes = data.notes;
  }
  state.view = 'home'; state.viewNotebookId = null; state.viewTag = null; state.openNoteId = null;
  if (mode === 'local') restoreSession();
  renderAll();
  checkPinGate();
  checkBackupReminder();
}
function showLogin() {
  $('#app').classList.add('hidden');
  $('#pin-screen').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  $('#firebase-warning').classList.toggle('hidden', FIREBASE_READY);
  $('#btn-local').classList.toggle('hidden', false);
}
/* PIN: se há PIN neste aparelho e a sessão ainda não foi desbloqueada,
 * mostra a tela de PIN em vez do app. O PIN só protege este aparelho. */
function checkPinGate() {
  if (!pinHash()) { $('#app').classList.remove('hidden'); return; }
  let unlocked = false;
  try { unlocked = sessionStorage.getItem('cv-pin-unlocked') === '1'; } catch (e) {}
  if (unlocked) { state.pinUnlocked = true; $('#app').classList.remove('hidden'); return; }
  $('#app').classList.add('hidden');
  $('#pin-screen').classList.remove('hidden');
  const input = $('#pin-input'); input.value = ''; $('#pin-error').classList.add('hidden');
  setTimeout(() => input.focus(), 50);
}
async function unlockWithPin() {
  const input = $('#pin-input');
  const hash = await hashPin(input.value || '');
  if (hash === pinHash()) {
    state.pinUnlocked = true;
    try { sessionStorage.setItem('cv-pin-unlocked', '1'); } catch (e) {}
    $('#pin-screen').classList.add('hidden');
    $('#app').classList.remove('hidden');
    toast('Caderno desbloqueado.');
  } else {
    const err = $('#pin-error');
    err.textContent = 'PIN incorreto. Tente de novo.';
    err.classList.remove('hidden');
    input.value = ''; input.focus();
  }
}

/* ---------------- dados ---------------- */
function normalizeNotebook(nb) {
  return {
    id: nb.id, name: nb.name || 'Sem nome', color: nb.color || NOTEBOOK_COLORS[0],
    icon: nb.icon || '📗', isPinned: !!nb.isPinned,
    createdAt: nb.createdAt || nowIso(), updatedAt: nb.updatedAt || nb.createdAt || nowIso()
  };
}
function normalizeNote(n) {
  // Campos novos têm valor padrão: notas antigas continuam funcionando.
  return {
    id: n.id, notebookId: n.notebookId || null,
    title: n.title || '', contentHtml: n.contentHtml || '', contentText: n.contentText || '',
    tags: Array.isArray(n.tags) ? n.tags : [],
    isFavorite: !!n.isFavorite, isPinned: !!n.isPinned,
    ord: typeof n.ord === 'number' ? n.ord : (Date.parse(n.createdAt || '') || 0),
    isArchived: !!n.isArchived, isLocked: !!n.isLocked,
    hasChecklist: !!n.hasChecklist || String(n.contentHtml || '').includes('checkbox'),
    priority: ['high', 'medium', 'low'].includes(n.priority) ? n.priority : null,
    dueDate: n.dueDate || null,
    recurrence: ['weekly', 'monthly'].includes(n.recurrence) ? n.recurrence : null,
    wordGoal: typeof n.wordGoal === 'number' && n.wordGoal > 0 ? n.wordGoal : null,
    reminderAt: n.reminderAt || null, trashedAt: n.trashedAt || null,
    createdAt: n.createdAt || nowIso(), updatedAt: n.updatedAt || nowIso()
  };
}
const visibleNotes = () => state.notes.filter((n) => !n.trashedAt);
const activeNotes = () => visibleNotes().filter((n) => !n.isArchived);
const trashedNotes = () => state.notes.filter((n) => n.trashedAt);
const archivedNotes = () => visibleNotes().filter((n) => n.isArchived);
const allTags = () => {
  const set = new Set();
  visibleNotes().forEach((n) => (n.tags || []).forEach((t) => set.add(t)));
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
};
function tagCount(tag) { return visibleNotes().filter((n) => (n.tags || []).includes(tag)).length; }
function setSaveStatus(s) {
  const el = $('#save-status'); if (!el) return;
  if (s === 'saving') el.textContent = 'Salvando…';
  else if (s === 'saved') el.textContent = state.mode === 'cloud' ? 'Salvo na nuvem ✓' : 'Salvo neste navegador ✓';
  else if (s === 'error') el.textContent = 'Erro ao salvar — tente de novo';
  else el.textContent = '';
}
function upsertNote(patch) {
  const i = state.notes.findIndex((n) => n.id === patch.id);
  if (i >= 0) state.notes[i] = normalizeNote({ ...state.notes[i], ...patch });
  else state.notes.unshift(normalizeNote(patch));
  if (state.mode === 'local') persist();
}
function upsertNotebook(patch) {
  const i = state.notebooks.findIndex((n) => n.id === patch.id);
  if (i >= 0) state.notebooks[i] = normalizeNotebook({ ...state.notebooks[i], ...patch });
  else state.notebooks.push(normalizeNotebook(patch));
  if (state.mode === 'local') persist();
}
function newNote(overrides) {
  const note = normalizeNote({
    id: uid(), notebookId: state.viewNotebookId || null,
    title: '', contentHtml: '', contentText: '', tags: [],
    ord: (state.notes.length ? Math.min.apply(null, state.notes.map((x) => typeof x.ord === 'number' ? x.ord : 0)) : 0) - 10,
    isFavorite: false, isPinned: false, isArchived: false, isLocked: false,
    priority: null, dueDate: null, recurrence: null, wordGoal: null,
    reminderAt: null, trashedAt: null,
    createdAt: nowIso(), updatedAt: nowIso(), ...overrides
  });
  upsertNote(note);
  if (state.mode === 'cloud') saveDoc('notes', note);
  return note;
}
function newNotebook(name, color, icon) {
  const nb = normalizeNotebook({ id: uid(), name: name.trim(), color: color || NOTEBOOK_COLORS[0], icon: icon || '📗', isPinned: false, createdAt: nowIso(), updatedAt: nowIso() });
  upsertNotebook(nb);
  if (state.mode === 'cloud') saveDoc('notebooks', nb);
  return nb;
}
function matchesQuery(n) {
  const q = norm(state.query.trim());
  if (!q) return true;
  const hay = norm(n.title + ' ' + (n.isLocked ? '' : (n.contentText || '')) + ' ' + (n.tags || []).join(' '));
  return hay.includes(q);
}
function kanbanStatus(n) {
  if ((n.tags || []).includes(KANBAN_TAGS.done)) return 'done';
  if ((n.tags || []).includes(KANBAN_TAGS.doing)) return 'doing';
  if ((n.tags || []).includes(KANBAN_TAGS.todo)) return 'todo';
  return null;
}
const PRIO_ORDER = { high: 0, medium: 1, low: 2 };
function filteredNotes() {
  let list;
  if (state.view === 'trash') list = trashedNotes().filter(matchesQuery);
  else if (state.view === 'archived') list = archivedNotes().filter(matchesQuery);
  else {
    list = activeNotes().filter(matchesQuery);
    if (state.view === 'inbox') list = list.filter((n) => !n.notebookId);
    if (state.view === 'favorites') list = list.filter((n) => n.isFavorite);
    if (state.view === 'reminders') list = list.filter((n) => n.reminderAt);
    if (state.view === 'recent') list = list.filter((n) => Date.now() - new Date(n.updatedAt).getTime() < 30 * 24 * 3600 * 1000);
    if (state.view === 'deadlines') list = list.filter((n) => n.dueDate || n.reminderAt);
    if (state.view === 'tasks') list = list.filter((n) => n.hasChecklist || n.dueDate || n.priority);
    if (state.view === 'notebook') list = list.filter((n) => n.notebookId === state.viewNotebookId);
    if (state.viewTag) list = list.filter((n) => (n.tags || []).includes(state.viewTag));
  }
  if (state.chips && state.chips.length) list = list.filter((n) => state.chips.every((c) => chipMatches(c, n)));
  const sort = state.sort;
  list.sort((a, b) => {
    if (sort === 'title') return (a.title || 'Sem título').localeCompare(b.title || 'Sem título', 'pt-BR');
    if (sort === 'created') return new Date(a.createdAt) - new Date(b.createdAt);
    if (sort === 'length') return (b.contentText || '').length - (a.contentText || '').length;
    if (sort === 'manual') return (a.ord ?? 0) - (b.ord ?? 0); // ordem definida ao arrastar na lista
    if (sort === 'stale') return new Date(a.updatedAt) - new Date(b.updatedAt); // menos recentes primeiro
    return new Date(b.updatedAt) - new Date(a.updatedAt);
  });
  if (state.view === 'tasks' || state.view === 'deadlines') {
    list.sort((a, b) => {
      const da = a.dueDate ? new Date(a.dueDate) : null, dbb = b.dueDate ? new Date(b.dueDate) : null;
      if (da && dbb) return da - dbb;
      if (da) return -1;
      if (dbb) return 1;
      return (PRIO_ORDER[a.priority] ?? 9) - (PRIO_ORDER[b.priority] ?? 9);
    });
  }
  list.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
  return list;
}
function viewTitle() {
  if (state.view === 'home') return 'Início';
  if (state.view === 'inbox') return 'Caixa de entrada';
  if (state.view === 'tasks') return 'Tarefas';
  if (state.view === 'kanban') return 'Kanban';
  if (state.view === 'favorites') return 'Favoritos';
  if (state.view === 'archived') return 'Arquivadas';
  if (state.view === 'reminders') return 'Lembretes';
  if (state.view === 'recent') return 'Recentes';
  if (state.view === 'deadlines') return 'Prazos';
  if (state.view === 'trash') return 'Lixeira';
  if (state.view === 'notebook') {
    const nb = state.notebooks.find((x) => x.id === state.viewNotebookId);
    return nb ? nb.name : 'Caderno';
  }
  return 'Notas';
}
function checkBackupReminder() {
  if (!state.settings.backupReminder) return;
  const today = new Date();
  const day = today.getDay();
  if (!state.settings.backupDays.includes(day)) return;
  const last = state.settings.lastBackupAt ? new Date(state.settings.lastBackupAt) : null;
  if (last && last.toDateString() === today.toDateString()) return;
  toast('📅 Hoje é dia de backup: use “Backup de todas as notas” na barra lateral.');
}

/* ---------------- renderização ---------------- */
function renderAll() {
  renderSidebar();
  $$('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === state.view);
    const count = b.dataset.view === 'trash' ? trashedNotes().length
      : b.dataset.view === 'tasks' ? activeNotes().filter((n) => n.hasChecklist || n.dueDate || n.priority).length
      : b.dataset.view === 'reminders' ? activeNotes().filter((n) => n.reminderAt).length
      : b.dataset.view === 'archived' ? archivedNotes().length
      : b.dataset.view === 'deadlines' ? activeNotes().filter((n) => n.dueDate || n.reminderAt).length : 0;
    let c = b.querySelector('.count');
    if (count > 0) { if (!c) { c = document.createElement('span'); c.className = 'count'; b.appendChild(c); } c.textContent = count; }
    else if (c) c.remove();
  });
  const isKanban = state.view === 'kanban';
  const isHome = state.view === 'home' && !state.openNoteId;
  $('#view-home').classList.toggle('hidden', !isHome);
  $('#view-kanban').classList.toggle('hidden', !isKanban);
  $('#view-editor').classList.toggle('hidden', !(state.openNoteId && !isKanban));
  $('#editor-empty').classList.toggle('hidden', !!(state.openNoteId || isHome || isKanban));
  $('#kanban-toggle').classList.toggle('hidden', !isKanban);
  if (state.openNoteId && !isKanban) renderEditor();
  else if (isHome) renderHome();
  else if (isKanban) renderKanban();
  renderList();
  // Celular: um painel por vez.
  document.body.dataset.mobilePanel = state.openNoteId ? 'editor' : 'list';
  persistSession();
  $('#sidebar').classList.remove('open');
}
function renderSidebar() {
  const ul = $('#notebook-list'); ul.innerHTML = '';
  const sorted = state.notebooks.slice().sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0) || a.name.localeCompare(b.name, 'pt-BR'));
  sorted.forEach((nb) => {
    const count = activeNotes().filter((n) => n.notebookId === nb.id).length;
    const li = document.createElement('li');
    li.innerHTML = '<button type="button" data-nb="' + nb.id + '"' + (state.viewNotebookId === nb.id && state.view === 'notebook' ? ' class="active"' : '') + '>' +
      '<span class="nb-icon">' + esc(nb.icon || '📗') + '</span>' +
      '<span class="dot" style="background:' + esc(nb.color) + '"></span>' +
      '<span class="nb-name">' + esc(nb.name) + '</span>' + (nb.isPinned ? '<span title="Fixado">📌</span>' : '') +
      '<span class="count">' + count + '</span></button>' +
      '<span class="nb-actions"><button type="button" data-config="' + nb.id + '" title="Configurar caderno">⚙️</button></span>';
    li.querySelector('[data-nb]').addEventListener('click', () => {
      state.view = 'notebook'; state.viewNotebookId = nb.id; state.viewTag = null; state.openNoteId = null; renderAll();
    });
    li.querySelector('[data-config]').addEventListener('click', (ev) => { ev.stopPropagation(); openNotebookModal(nb); });
    ul.appendChild(li);
  });
  const tags = $('#tag-list'); tags.innerHTML = '';
  allTags().forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tag-chip' + (state.viewTag === t ? ' active' : '');
    b.textContent = '#' + t;
    b.addEventListener('click', () => {
      state.viewTag = state.viewTag === t ? null : t;
      if (state.viewTag) state.view = 'inbox';
      state.openNoteId = null; renderAll();
    });
    tags.appendChild(b);
  });
  // Contador total de notas na barra lateral: ativas + arquivadas + lixeira.
  const totalEl = $('#notes-total');
  if (totalEl) {
    const total = activeNotes().length;
    const arch = archivedNotes().length;
    const trash = trashedNotes().length;
    if (state.mode === 'cloud' && !state.cloudLoaded) { totalEl.textContent = '🗒️ Carregando notas…'; }
    else totalEl.textContent = '🗒️ ' + total + ' ' + (total === 1 ? 'nota' : 'notas') +
      (arch ? ' · 📦 ' + arch + ' arquivada' + (arch === 1 ? '' : 's') : '') +
      (trash ? ' · 🗑️ ' + trash + ' na lixeira' : '');
  }
  const sum = $('#home-summary');
  if (sum) sum.textContent = activeNotes().length
    ? 'Você tem ' + activeNotes().length + ' ' + (activeNotes().length === 1 ? 'nota' : 'notas') +
      ' em ' + state.notebooks.length + ' ' + (state.notebooks.length === 1 ? 'caderno' : 'cadernos') + '.'
    : 'Seu caderno está pronto. Crie a primeira nota ou comece por um modelo.';
}
function prioBadge(n) {
  if (!n.priority || !PRIORITIES[n.priority]) return '';
  return '<span class="prio prio-' + n.priority + '">' + PRIORITIES[n.priority].icon + ' ' + PRIORITIES[n.priority].label + '</span>';
}
function dueBadge(n) {
  if (!n.dueDate) return '';
  const overdue = new Date(n.dueDate) < new Date(new Date().toDateString());
  return (overdue ? ' ⏰ vencido ' : ' ⏰ ') + esc(fmtDate(n.dueDate));
}
let draggedNoteId = null;
/* Reordenar só vale sem busca/tag e fora da lixeira e de arquivadas (igual ao NotaViva). */
function canReorderList() {
  if (state.selectMode) return false; // não arrastar enquanto seleciona em lote
  return ['home', 'inbox', 'favorites', 'notebook', 'reminders'].includes(state.view) &&
    !state.query.trim() && !state.viewTag && filteredNotes().length > 1;
}
/* Progresso do checklist de uma nota (igual ao NotaViva): null sem checkbox,
 * senão {done, total} contando <input type="checkbox"> e os marcados. */
function getChecklistProgress(html) {
  const s = String(html || '');
  if (!/type\s*=\s*["']?checkbox/i.test(s)) return null;
  const inputs = (s.match(/<input[^>]*>/gi) || []).filter((t) => /type\s*=\s*["']?checkbox/i.test(t));
  if (!inputs.length) return null;
  const done = inputs.filter((t) => /\bchecked\b/i.test(t)).length;
  return { done: done, total: inputs.length };
}
/* Move a nota arrastada para a posição da nota de destino e grava a ordem manual
 * de todas as notas (ord de 10 em 10), como o NotaViva faz com orderIndex. */
function reorderNotes(draggedId, targetId) {
  if (!draggedId || draggedId === targetId) return;
  const list = filteredNotes();
  const from = list.findIndex((x) => x.id === draggedId);
  const to = list.findIndex((x) => x.id === targetId);
  if (from === -1 || to === -1) return;
  if (Boolean(list[from].isPinned) !== Boolean(list[to].isPinned)) {
    toast('Notas fixadas ficam sempre no topo. Desafixe para reordenar com as outras.');
    return;
  }
  const ids = list.map((x) => x.id);
  const [moved] = ids.splice(from, 1);
  ids.splice(to, 0, moved);
  const subset = new Set(ids);
  const allManual = state.notes.filter((x) => !x.trashedAt).slice().sort((a, b) => {
    const ao = typeof a.ord === 'number' ? a.ord : Number.MAX_SAFE_INTEGER;
    const bo = typeof b.ord === 'number' ? b.ord : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return new Date(b.updatedAt) - new Date(a.updatedAt);
  });
  const byId = new Map(allManual.map((x) => [x.id, x]));
  let qi = 0;
  const reordered = allManual.map((x) => subset.has(x.id) ? (byId.get(ids[qi++]) || x) : x);
  reordered.forEach((x, idx) => {
    const nextOrd = idx * 10;
    if (x.ord !== nextOrd) {
      const patch = { ...x, ord: nextOrd };
      upsertNote(patch);
      if (state.mode === 'cloud') saveDoc('notes', patch);
    }
  });
  state.sort = 'manual';
  const sel = $('#sort-select'); if (sel) sel.value = 'manual';
  renderAll();
  toast('Ordem atualizada.');
}
/* Subir/descer uma posição (para o celular, onde não dá para arrastar). */
function moveNoteByOffset(id, offset) {
  const list = filteredNotes();
  const idx = list.findIndex((x) => x.id === id);
  const target = list[idx + offset];
  if (idx === -1 || !target) return;
  reorderNotes(id, target.id);
}
/* Favoritar/fixar direto na nota da lista, sem abrir o editor. */
function toggleNoteFlag(n, key, label) {
  const patch = { ...n, [key]: !n[key], updatedAt: nowIso() };
  upsertNote(patch);
  if (state.mode === 'cloud') saveDoc('notes', patch);
  renderSidebar(); renderList();
  if (state.openNoteId === n.id) {
    $('#btn-favorite').textContent = patch.isFavorite ? '★ Favoritado' : '☆ Favoritar';
    $('#btn-pin').textContent = patch.isPinned ? '📌 Fixado' : '📌 Fixar';
  }
  toast(label + (patch[key] ? ' ativado.' : ' desativado.'));
}
/* Liga/desliga a seleção de uma nota no modo lote e atualiza a lista. */
function toggleBatchSelect(id) {
  const i = state.selectedIds.indexOf(id);
  if (i >= 0) state.selectedIds.splice(i, 1);
  else state.selectedIds.push(id);
  renderList();
}
/* Notas selecionadas no modo lote, ignorando as da lixeira. */
function selectedBatchNotes() {
  return state.selectedIds
    .map((id) => state.notes.find((x) => x.id === id))
    .filter((n) => n && !n.trashedAt);
}
function saveNotePatch(patch) {
  upsertNote(patch);
  if (state.mode === 'cloud') saveDoc('notes', patch);
}
/* Depois de uma ação em lote: limpa a seleção (mantém o modo ligado) e re-renderiza. */
function finishBatchAction(msg) {
  state.selectedIds = [];
  renderAll();
  if (msg) toast(msg);
}
function batchFavorite() {
  const notes = selectedBatchNotes();
  if (!notes.length) { toast('Selecione notas fora da lixeira primeiro.'); return; }
  notes.forEach((n) => saveNotePatch({ ...n, isFavorite: true, updatedAt: nowIso() }));
  finishBatchAction(notes.length + (notes.length === 1 ? ' nota favoritada.' : ' notas favoritadas.'));
}
function batchArchive() {
  const notes = selectedBatchNotes();
  if (!notes.length) { toast('Selecione notas fora da lixeira primeiro.'); return; }
  const archiving = state.view !== 'archived';
  notes.forEach((n) => saveNotePatch({ ...n, isArchived: archiving, updatedAt: nowIso() }));
  if (archiving && notes.some((n) => n.id === state.openNoteId)) state.openNoteId = null;
  finishBatchAction(notes.length + (notes.length === 1 ? (archiving ? ' nota arquivada.' : ' nota desarquivada.') : (archiving ? ' notas arquivadas.' : ' notas desarquivadas.')));
}
function batchTrash() {
  const notes = selectedBatchNotes();
  if (!notes.length) { toast('Selecione notas fora da lixeira primeiro.'); return; }
  const ids = notes.map((n) => n.id);
  notes.forEach((n) => saveNotePatch({ ...n, trashedAt: nowIso(), updatedAt: nowIso() }));
  if (notes.some((n) => n.id === state.openNoteId)) state.openNoteId = null;
  state.selectedIds = [];
  renderAll();
  toast(notes.length + (notes.length === 1 ? ' nota movida para a lixeira.' : ' notas movidas para a lixeira.'),
    'Desfazer', () => undoTrash(ids), 7000);
}
function batchCancel() {
  state.selectMode = false;
  state.selectedIds = [];
  const b = $('#btn-select-mode');
  if (b) { b.classList.remove('active'); b.textContent = '☑ Selecionar'; }
  renderAll();
}
function noteListItem(n, opts) {
  const li = document.createElement('li');
  if (n.isPinned) li.className = 'pinned';
  if (state.openNoteId === n.id) li.classList.add('selected');
  if (state.selectMode && state.selectedIds.includes(n.id)) li.classList.add('batch-selected');
  const reorder = !!(opts && opts.reorder);
  if (opts && opts.draggable) {
    li.draggable = true;
    li.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', n.id);
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
  }
  if (reorder) {
    li.draggable = true;
    li.addEventListener('dragstart', (e) => {
      draggedNoteId = n.id;
      e.dataTransfer.setData('text/plain', n.id);
      e.dataTransfer.effectAllowed = 'move';
      li.classList.add('dragging');
    });
    li.addEventListener('dragover', (e) => {
      if (!draggedNoteId || draggedNoteId === n.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      li.classList.add('drag-over');
    });
    li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      li.classList.remove('drag-over');
      reorderNotes(draggedNoteId, n.id);
    });
    li.addEventListener('dragend', () => {
      draggedNoteId = null;
      li.classList.remove('dragging');
      $$('.note-list li.drag-over').forEach((x) => x.classList.remove('drag-over'));
    });
  }
  const flags = (n.isLocked ? '🔒 ' : '') + (n.isArchived ? '📦 ' : '') +
    (n.reminderAt ? (new Date(n.reminderAt) < new Date() ? '🔔 vencido ' : '🔔 ') : '');
  const showQuickBtns = !n.trashedAt && !n.isArchived;
  const prog = getChecklistProgress(n.contentHtml);
  li.innerHTML = (state.selectMode
    ? '<input type="checkbox" class="batch-check" aria-label="Selecionar nota"' + (state.selectedIds.includes(n.id) ? ' checked' : '') + '>'
    : '') +
    (reorder
    ? '<span class="drag-handle" title="Arraste para mudar a ordem"><span class="grip">⋮⋮</span>' +
      '<button type="button" class="move-btn" data-move="-1" title="Mover para cima">▲</button>' +
      '<button type="button" class="move-btn" data-move="1" title="Mover para baixo">▼</button></span>'
    : '') +
    '<div class="note-item-main"><span class="note-item-title">' + esc(n.title || 'Sem título') + '</span>' +
    '<span class="note-item-snippet' + (prefs.privacyBlur ? ' privacy-blur' : '') + '">' + esc(snippet(n.contentHtml) || 'Sem conteúdo') + '</span>' +
    '<span class="note-item-meta">' + prioBadge(n) + esc(relDate(n.updatedAt)) +
    (n.tags && n.tags.length ? ' · #' + n.tags.map(esc).join(' #') : '') +
    (n.dueDate ? ' · ' + dueBadge(n) : '') +
    (n.reminderAt ? ' · ⏰ ' + esc(fmtDateTime(n.reminderAt)) : '') +
    (prog ? ' · ☑ ' + prog.done + '/' + prog.total : '') + '</span>' +
    (prog ? '<span class="task-progress"><span class="task-progress-fill" style="width:' + Math.round(prog.done / prog.total * 100) + '%"></span></span>' : '') +
    '</div>' +
    '<span class="note-item-flags">' + flags +
    (showQuickBtns
      ? '<button type="button" class="card-btn' + (n.isPinned ? ' active' : '') + '" data-act="pin" title="' + (n.isPinned ? 'Desafixar' : 'Fixar no topo') + '">' + (n.isPinned ? '📌' : '📍') + '</button>' +
        '<button type="button" class="card-btn' + (n.isFavorite ? ' active' : '') + '" data-act="fav" title="' + (n.isFavorite ? 'Remover dos favoritos' : 'Favoritar') + '">' + (n.isFavorite ? '⭐' : '☆') + '</button>'
      : '') +
    '</span>';
  const chk = li.querySelector('.batch-check');
  if (chk) chk.addEventListener('click', (e) => { e.stopPropagation(); toggleBatchSelect(n.id); });
  li.querySelectorAll('.card-btn').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleNoteFlag(n, b.dataset.act === 'pin' ? 'isPinned' : 'isFavorite', b.dataset.act === 'pin' ? 'Fixado' : 'Favorito');
  }));
  li.querySelectorAll('.move-btn').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    moveNoteByOffset(n.id, parseInt(b.dataset.move, 10));
  }));
  li.addEventListener('click', () => {
    if (li.dataset.swiped) { delete li.dataset.swiped; return; }
    if (state.selectMode) { toggleBatchSelect(n.id); return; }
    openNote(n.id);
  });
  attachSwipe(li, n);
  return li;
}
function renderList() {
  const list = filteredNotes();
  $('#list-title').textContent = viewTitle() + (state.viewTag ? ' — #' + state.viewTag : '') +
    (state.query.trim() ? ' — busca: "' + state.query.trim() + '"' : '');
  // Contador da lista atual: quantas notas estão aparecendo nesta visão/filtro.
  const listCount = $('#list-count');
  if (listCount) {
    listCount.textContent = list.length + ' ' + (list.length === 1 ? 'nota' : 'notas');
    listCount.title = canReorderList() ? 'Arraste as notas pela alça ⋮⋮ na lateral para mudar a ordem' : '';
  }
  $('#list-empty').classList.toggle('hidden', list.length > 0);
  renderChips();
  renderListProgress(list);
  const inTrash = state.view === 'trash' && trashedNotes().length > 0;
  $('#btn-empty-trash').classList.toggle('hidden', !inTrash);
  const trashActions = $('#trash-actions');
  if (trashActions) trashActions.classList.toggle('hidden', !inTrash);
  // Barra de ações em lote: só aparece no modo de seleção com notas marcadas.
  const bar = $('#batch-bar');
  if (bar) {
    const selCount = state.selectedIds.length;
    bar.classList.toggle('hidden', !(state.selectMode && selCount > 0));
    $('#batch-count').textContent = selCount + ' selecionada' + (selCount === 1 ? '' : 's');
    $('#btn-batch-archive').textContent = state.view === 'archived' ? '📦 Desarquivar' : '📦 Arquivar';
  }
  const ul = $('#note-list'); ul.innerHTML = '';
  ul.classList.toggle('grid-mode', prefs.listMode === 'grid');
  ul.classList.toggle('compact-mode', prefs.listMode === 'compact');
  const reorder = canReorderList();
  const pinned = list.filter((n) => n.isPinned);
  const others = list.filter((n) => !n.isPinned);
  const addItems = (arr) => arr.forEach((n) => ul.appendChild(noteListItem(n, { draggable: state.view === 'kanban', reorder })));
  if (pinned.length && others.length && prefs.listMode !== 'grid') {
    const h1 = document.createElement('li'); h1.className = 'list-section'; h1.textContent = '📌 Fixadas'; ul.appendChild(h1);
    addItems(pinned);
    const h2 = document.createElement('li'); h2.className = 'list-section'; h2.textContent = 'Outras notas'; ul.appendChild(h2);
    addItems(others);
  } else addItems(list);
}
function noteCard(n) {
  const d = document.createElement('div');
  d.className = 'note-card';
  d.innerHTML = '<span class="note-card-title">' + esc(n.title || 'Sem título') + '</span>' +
    '<span class="note-card-snippet">' + esc(snippet(n.contentHtml) || 'Sem conteúdo') + '</span>' +
    '<span class="note-card-meta">' + (n.isPinned ? '📌 ' : '') + (n.isFavorite ? '⭐ ' : '') + esc(relDate(n.updatedAt)) + '</span>';
  d.addEventListener('click', () => openNote(n.id));
  return d;
}
function renderHome() {
  const favs = activeNotes().filter((n) => n.isFavorite).slice(0, 4);
  const recent = activeNotes().slice().sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)).slice(0, 6);
  const upcoming = activeNotes().filter((n) => n.reminderAt)
    .sort((a, b) => new Date(a.reminderAt) - new Date(b.reminderAt)).slice(0, 4);
  const grid = $('#template-grid'); grid.innerHTML = '';
  TEMPLATES.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'template-card';
    b.innerHTML = '<strong>' + esc(t.label) + '</strong><span>' + esc(t.desc) + '</span>';
    b.addEventListener('click', () => {
      const note = newNote({ title: t.title, contentHtml: t.html, contentText: plainTextOf(t.html) });
      openNote(note.id); toast('Nota criada a partir do modelo.');
    });
    grid.appendChild(b);
  });
  renderPersonalTemplates(grid);
  const rem = $('#home-reminders');
  rem.innerHTML = upcoming.length ? '<div class="home-section"><h3>🔔 Lembretes</h3><div class="note-cards"></div></div>' : '';
  if (upcoming.length) upcoming.forEach((n) => rem.querySelector('.note-cards').appendChild(noteCard(n)));
  const fav = $('#home-favorites');
  fav.innerHTML = favs.length ? '<div class="home-section"><h3>⭐ Favoritos</h3><div class="note-cards"></div></div>' : '';
  if (favs.length) favs.forEach((n) => fav.querySelector('.note-cards').appendChild(noteCard(n)));
  const rec = $('#home-recent');
  rec.innerHTML = '<div class="home-section"><h3>🕒 Notas recentes</h3>' +
    (recent.length ? '<div class="note-cards"></div>' : '<p class="muted">Nenhuma nota ainda.</p></div>');
  if (recent.length) recent.forEach((n) => rec.querySelector('.note-cards').appendChild(noteCard(n)));
}
function renderKanban() {
  const board = $('#kanban-board'); board.innerHTML = '';
  const notes = activeNotes().filter(matchesQuery);
  $$('#kanban-toggle button').forEach((b) => b.classList.toggle('active', b.dataset.kanbanGroup === state.kanbanGroup));
  const groups = state.kanbanGroup === 'priority'
    ? [{ key: 'high', label: '🔴 Alta', test: (n) => n.priority === 'high' },
       { key: 'medium', label: '🟡 Média', test: (n) => n.priority === 'medium' },
       { key: 'low', label: '🟢 Baixa', test: (n) => n.priority === 'low' },
       { key: 'none', label: 'Sem prioridade', test: (n) => !n.priority }]
    : [{ key: 'todo', label: '📝 A fazer', test: (n) => kanbanStatus(n) === 'todo' },
       { key: 'doing', label: '🔨 Fazendo', test: (n) => kanbanStatus(n) === 'doing' },
       { key: 'done', label: '✅ Feito', test: (n) => kanbanStatus(n) === 'done' },
       { key: 'none', label: 'Sem status', test: (n) => !kanbanStatus(n) }];
  groups.forEach((g) => {
    const col = document.createElement('div');
    col.className = 'kanban-col';
    col.dataset.group = g.key;
    const items = notes.filter(g.test);
    col.innerHTML = '<h3>' + esc(g.label) + '</h3><div class="kanban-count">' + items.length + ' ' + (items.length === 1 ? 'nota' : 'notas') + '</div>';
    items.forEach((n) => {
      const card = document.createElement('div');
      card.className = 'kanban-card'; card.draggable = true;
      card.innerHTML = '<span class="kanban-title">' + esc(n.title || 'Sem título') + '</span>' +
        '<span class="kanban-snippet">' + esc(snippet(n.contentHtml) || 'Sem conteúdo') + '</span>' +
        '<span class="note-item-meta">' + prioBadge(n) + esc(relDate(n.updatedAt)) + '</span>';
      card.addEventListener('click', () => openNote(n.id));
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', n.id); });
      col.appendChild(card);
    });
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', (e) => {
      e.preventDefault(); col.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      const n = state.notes.find((x) => x.id === id);
      if (!n) return;
      applyKanbanDrop(n, g.key);
    });
    board.appendChild(col);
  });
}
function applyKanbanDrop(n, groupKey) {
  let patch = { ...n, updatedAt: nowIso() };
  if (state.kanbanGroup === 'priority') {
    patch.priority = groupKey === 'none' ? null : groupKey;
  } else {
    const tags = (n.tags || []).filter((t) => !Object.values(KANBAN_TAGS).includes(t));
    if (groupKey !== 'none') tags.push(KANBAN_TAGS[groupKey]);
    patch.tags = tags;
  }
  upsertNote(patch);
  if (state.mode === 'cloud') saveDoc('notes', patch);
  renderAll(); toast('Nota movida no Kanban.');
}

/* ---------------- editor ---------------- */
function currentNote() { return state.notes.find((n) => n.id === state.openNoteId) || null; }
function openNote(id) {
  readMode = false;
  state.openNoteId = id;
  renderAll();
  if (window.innerWidth > 900) {
    const ed = $('#note-editor');
    if (ed && !$('#editor-body').classList.contains('hidden')) { ed.focus(); placeCaretAtEnd(ed); }
  }
}
function placeCaretAtEnd(el) {
  try {
    const range = document.createRange(); range.selectNodeContents(el); range.collapse(false);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  } catch (e) {}
}
function renderEditor() {
  const n = currentNote(); if (!n) return;
  const locked = n.isLocked && !decryptedCache[n.id];
  $('#note-locked').classList.toggle('hidden', !locked);
  $('#editor-body').classList.toggle('hidden', locked);
  if (locked) { $('#lock-password').value = ''; $('#lock-error').classList.add('hidden'); refreshBiometricButtons(); return; }
  $('#note-title').value = n.title || '';
  const sel = $('#note-notebook');
  sel.innerHTML = '<option value="">Caixa de entrada</option>' +
    state.notebooks.map((nb) => '<option value="' + nb.id + '"' +
      (n.notebookId === nb.id ? ' selected' : '') + '>' + esc(nb.name) + '</option>').join('');
  $('#note-priority').value = n.priority || '';
  $('#note-due').value = n.dueDate || '';
  $('#note-recurrence').value = n.recurrence || '';
  $('#note-goal').value = n.wordGoal || '';
  const rem = $('#note-reminder');
  rem.value = n.reminderAt ? toLocalInputValue(new Date(n.reminderAt)) : '';
  const badge = $('#reminder-badge');
  if (n.reminderAt) {
    badge.classList.remove('hidden');
    const overdue = new Date(n.reminderAt) < new Date();
    badge.classList.toggle('overdue', overdue);
    badge.textContent = (overdue ? 'Lembrete vencido: ' : 'Lembrete: ') + fmtDateTime(n.reminderAt);
  } else badge.classList.add('hidden');
  const ed = $('#note-editor');
  const html = decryptedCache[n.id] !== undefined ? decryptedCache[n.id] : (n.contentHtml || '');
  if (ed.innerHTML !== html) ed.innerHTML = html;
  renderRichBlocks(ed);
  updateWordStats();
  $('#btn-favorite').textContent = n.isFavorite ? '★ Favoritado' : '☆ Favoritar';
  $('#btn-pin').textContent = n.isPinned ? '📌 Fixado' : '📌 Fixar';
  $('#btn-archive').textContent = n.isArchived ? '📦 Arquivada — Desarquivar' : '📦 Arquivar';
  $('#btn-lock').textContent = n.isLocked ? '🔓 Remover senha' : '🔒 Proteger com senha';
  const trashed = !!n.trashedAt;
  $('#btn-trash').classList.toggle('hidden', trashed);
  $('#btn-restore').classList.toggle('hidden', !trashed);
  $('#btn-delete-forever').classList.toggle('hidden', !trashed);
  $('#btn-duplicate').disabled = trashed;
  $('#btn-move').disabled = trashed;
  $('#btn-export').disabled = trashed;
  $('#btn-export-pdf').disabled = trashed;
  renderNoteTags(n);
  renderEditorExtras(n);
  setSaveStatus('idle');
}
function updateWordStats() {
  const ed = $('#note-editor');
  const words = countWords(ed ? ed.textContent : '');
  $('#word-count').textContent = words + (words === 1 ? ' palavra' : ' palavras');
  $('#reading-time').textContent = '· ~' + readingMinutes(words) + ' min de leitura';
  const n = currentNote();
  const wrap = $('#goal-wrap');
  if (n && n.wordGoal) {
    wrap.hidden = false;
    const pct = Math.min(100, Math.round((words / n.wordGoal) * 100));
    $('#goal-label').textContent = 'Meta: ' + words + ' / ' + n.wordGoal + ' palavras (' + pct + '%)';
    $('#goal-progress').style.width = pct + '%';
  } else wrap.hidden = true;
}
function renderNoteTags(n) {
  const wrap = $('#note-tags'); wrap.innerHTML = '';
  (n.tags || []).forEach((t) => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.innerHTML = '#' + esc(t) + ' <button type="button" aria-label="Remover tag">✕</button>';
    chip.querySelector('button').addEventListener('click', () => {
      const patch = { ...n, tags: n.tags.filter((x) => x !== t), updatedAt: nowIso() };
      upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
      renderEditor(); renderSidebar();
    });
    wrap.appendChild(chip);
  });
}
/* Blocos ricos: fórmulas KaTeX, diagramas Mermaid e áudio.
 * As bibliotecas vêm por CDN e só carregam quando há uma nota com o bloco;
 * sem internet, o código original continua visível (fallback gracioso). */
function renderRichBlocks(root) {
  if (!root) return;
  decorateCodeBlocks(root);
  root.querySelectorAll('.math-block[data-katex]').forEach((el) => {
    if (el.dataset.rendered) return;
    const tex = el.dataset.katex || el.textContent.replace(/\$/g, '');
    loadScript('https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js').then(() => {
      try { window.katex.render(tex, el, { throwOnError: false }); el.dataset.rendered = '1'; }
      catch (e) { el.textContent = '$$' + tex + '$$'; }
    }).catch(() => { el.textContent = '$$' + tex + '$$'; });
  });
  const mermaidBlocks = root.querySelectorAll('pre.mermaid');
  if (mermaidBlocks.length) {
    loadScript('https://cdn.jsdelivr.net/npm/mermaid@10.9.3/dist/mermaid.min.js').then(() => {
      try {
        window.mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict' });
        mermaidBlocks.forEach((el) => {
          if (el.dataset.rendered) return;
          window.mermaid.run({ nodes: [el] }).then(() => { el.dataset.rendered = '1'; }).catch(() => {});
        });
      } catch (e) {}
    }).catch(() => {});
  }
}
function scheduleSave() {
  setSaveStatus('saving');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveOpenNote, 600);
}
async function saveOpenNote() {
  const n = currentNote(); if (!n) return;
  // Nota com senha ainda bloqueada: não há o que salvar (o editor está oculto).
  if (n.isLocked && decryptedCache[n.id] === undefined) return;
  const ed = $('#note-editor');
  syncCheckboxAttrs(ed);
  const cleanHtml = cleanEditorHtml(ed);
  const text = plainTextOf(cleanHtml);
  let contentHtml = cleanHtml;
  let contentText = text;
  // Nota com senha: salva sempre criptografada, com a senha da sessão.
  if (n.isLocked) {
    const pw = notePasswords[n.id];
    if (!pw) { setSaveStatus('error'); toast('Digite a senha da nota para salvar.'); return; }
    try { contentHtml = await encryptHtml(contentHtml, pw); }
    catch (e) { setSaveStatus('error'); toast('Não foi possível criptografar a nota.'); return; }
    contentText = '🔒 Nota protegida por senha';
    decryptedCache[n.id] = cleanHtml;
  }
  if (contentHtml.length > 900000 && state.mode === 'cloud') {
    toast('Atenção: esta nota é muito grande (áudio embutido, por exemplo) e pode não caber no Firestore.');
  }
  const patch = {
    ...n, title: $('#note-title').value.trim(),
    contentHtml: contentHtml, contentText: contentText,
    notebookId: $('#note-notebook').value || null,
    priority: $('#note-priority').value || null,
    dueDate: $('#note-due').value || null,
    recurrence: $('#note-recurrence').value || null,
    wordGoal: $('#note-goal').value ? parseInt($('#note-goal').value, 10) : null,
    reminderAt: $('#note-reminder').value ? new Date($('#note-reminder').value).toISOString() : null,
    hasChecklist: cleanHtml.includes('type="checkbox"') || cleanHtml.includes("type='checkbox'"),
    updatedAt: nowIso()
  };
  recordVersion(n); // guarda a versão anterior antes de sobrescrever
  upsertNote(patch);
  if (state.mode === 'cloud') saveDoc('notes', patch); else setSaveStatus('saved');
  updateWordStats();
}
function htmlToMarkdown(html) {
  const div = document.createElement('div'); div.innerHTML = html || '';
  const lines = [];
  const walk = (node) => {
    if (node.nodeType === 3) { lines.push(node.textContent); return; }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (tag === 'h1') lines.push('\n# ' + node.textContent.trim() + '\n');
    else if (tag === 'h2') lines.push('\n## ' + node.textContent.trim() + '\n');
    else if (tag === 'h3') lines.push('\n### ' + node.textContent.trim() + '\n');
    else if (tag === 'li') {
      const cb = node.querySelector('input[type="checkbox"]');
      const txt = node.textContent.trim();
      if (cb) lines.push('- [' + (cb.checked || node.classList.contains('done') ? 'x' : ' ') + '] ' + txt);
      else lines.push('- ' + txt);
    }
    else if (tag === 'blockquote') lines.push('> ' + node.textContent.trim());
    else if (tag === 'pre') lines.push('```\n' + node.textContent + '\n```');
    else if (tag === 'b' || tag === 'strong') lines.push('**' + node.textContent + '**');
    else if (tag === 'i' || tag === 'em') lines.push('*' + node.textContent + '*');
    else if (tag === 'a') lines.push('[' + node.textContent + '](' + (node.getAttribute('href') || '') + ')');
    else if (tag === 'audio') lines.push('\n[áudio gravado]\n');
    else if (tag === 'p' || tag === 'div') { Array.from(node.childNodes).forEach(walk); lines.push('\n'); }
    else Array.from(node.childNodes).forEach(walk);
  };
  Array.from(div.childNodes).forEach(walk);
  return lines.join('').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
function exportMarkdown(n) {
  const md = '# ' + (n.title || 'Sem título') + '\n\n' + htmlToMarkdown(n.contentHtml) +
    (n.tags && n.tags.length ? '\n\nTags: ' + n.tags.map((t) => '#' + t).join(' ') + '\n' : '');
  downloadFile((n.title || 'nota').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) + '.md', md, 'text/markdown;charset=utf-8');
  toast('Nota exportada em Markdown.');
}

/* ---------------- ações sobre notas ---------------- */
function toggleFlag(key, label) {
  const n = currentNote(); if (!n) return;
  const patch = { ...n, [key]: !n[key], updatedAt: nowIso() };
  upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
  renderAll(); toast(label + (patch[key] ? ' ativado.' : ' desativado.'));
}
function trashNote(n) {
  const patch = { ...n, trashedAt: nowIso(), updatedAt: nowIso() };
  upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
  state.openNoteId = null; renderAll();
  toast('Nota movida para a lixeira.', 'Desfazer', () => undoTrash([n.id]), 7000);
}
function restoreNote(n) {
  const patch = { ...n, trashedAt: null, updatedAt: nowIso() };
  upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
  renderAll(); toast('Nota restaurada da lixeira.');
}
function deleteForever(n) {
  if (!confirm('Excluir esta nota para sempre? Não dá para desfazer.')) return;
  state.notes = state.notes.filter((x) => x.id !== n.id);
  if (state.mode === 'cloud') deleteDoc('notes', n.id); else persist();
  state.openNoteId = null; renderAll(); toast('Nota excluída para sempre.');
}
function archiveNote(n) {
  const patch = { ...n, isArchived: !n.isArchived, updatedAt: nowIso() };
  upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
  if (patch.isArchived) state.openNoteId = null;
  renderAll(); toast(patch.isArchived ? 'Nota arquivada.' : 'Nota desarquivada.');
}

/* ---------------- exportar / importar / backup ---------------- */
function backupData() {
  return {
    app: 'Caderno Verde', version: 2, exportedAt: nowIso(),
    notebooks: state.notebooks, notes: state.notes
  };
}
async function exportBackupZip() {
  const data = backupData();
  const stamp = new Date().toISOString().slice(0, 10);
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
    const zip = new window.JSZip();
    zip.file('backup.json', JSON.stringify(data, null, 2));
    const mdFolder = zip.folder('notas-markdown');
    state.notes.filter((n) => !n.trashedAt).forEach((n) => {
      if (n.isLocked) return; // notas com senha não entram em texto no ZIP
      mdFolder.file(((n.title || 'nota').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'nota') + '.md',
        '# ' + (n.title || 'Sem título') + '\n\n' + htmlToMarkdown(n.contentHtml));
    });
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadFile('caderno-verde-backup-' + stamp + '.zip', blob, 'application/zip');
    state.settings.lastBackupAt = nowIso(); saveSettings();
    toast('Backup em ZIP baixado. Guarde esse arquivo com cuidado.');
  } catch (e) {
    // Sem internet para o JSZip: baixa o backup em JSON, que também pode ser importado depois.
    downloadFile('caderno-verde-backup-' + stamp + '.json', JSON.stringify(data, null, 2), 'application/json');
    state.settings.lastBackupAt = nowIso(); saveSettings();
    toast('Backup em JSON baixado (o ZIP precisa de internet para carregar a biblioteca).');
  }
}
function emailBackup() {
  // Sem servidor não dá para enviar o e-mail com anexo de verdade.
  // O mais próximo num site estático: baixar o backup e abrir o e-mail
  // com o assunto e o texto prontos, para anexar o arquivo baixado.
  exportBackupZip();
  const subject = encodeURIComponent('Backup Caderno Verde — ' + new Date().toLocaleDateString('pt-BR'));
  const body = encodeURIComponent('Olá,\n\nSegue em anexo o backup do Caderno Verde (' + new Date().toLocaleDateString('pt-BR') + ').\n\nAnexe o arquivo ZIP que acabou de baixar antes de enviar.\n\n— Caderno Verde');
  window.location.href = 'mailto:' + encodeURIComponent(state.user && state.user.email ? state.user.email : '') +
    '?subject=' + subject + '&body=' + body;
  toast('Backup baixado. Anexe o arquivo ZIP no e-mail que abriu.');
}
function parseEnex(xmlText, fileName) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const noteNodes = Array.from(doc.querySelectorAll('en-export > note, note'));
  const now = nowIso();
  const nbName = (fileName || '').replace(/\.enex$/i, '').trim() || 'Importado Evernote';
  const notebook = { id: 'nb-enex-' + uid().slice(0, 8), name: nbName.slice(0, 100), color: '#16a34a', icon: '🐘', isPinned: false, createdAt: now, updatedAt: now };
  const parseTs = (raw) => {
    const m = String(raw || '').trim().match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
    return m ? m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + '.000Z' : now;
  };
  const notes = noteNodes.slice(0, 200).map((node) => {
    const title = (node.querySelector('title') ? node.querySelector('title').textContent : 'Nota Evernote').trim().slice(0, 300);
    let contentRaw = node.querySelector('content') ? node.querySelector('content').textContent : '<p></p>';
    const bodyMatch = String(contentRaw).match(/<en-note[^>]*>([\s\S]*?)<\/en-note>/i);
    if (bodyMatch) contentRaw = bodyMatch[1];
    contentRaw = contentRaw.replace(/<en-todo\b([^>]*)?\/?>/gi, (_f, attrs) => {
      const checked = /checked\s*=\s*["']?true["']?/i.test(attrs || '');
      return '<input type="checkbox"' + (checked ? ' checked="checked"' : '') + ' /> ';
    }).replace(/<\/?en-media[^>]*>/gi, '');
    const tags = Array.from(node.querySelectorAll('tag')).map((t) => (t.textContent || '').trim().slice(0, 40)).filter(Boolean);
    return normalizeNote({
      id: uid(), notebookId: notebook.id, title: title,
      contentHtml: contentRaw || '<p></p>', contentText: plainTextOf(contentRaw),
      tags: tags, isFavorite: false, isPinned: false, isArchived: false, isLocked: false,
      priority: null, dueDate: null, recurrence: null, wordGoal: null,
      reminderAt: null, trashedAt: null,
      hasChecklist: contentRaw.includes('type="checkbox"'),
      createdAt: parseTs(node.querySelector('created') ? node.querySelector('created').textContent : null),
      updatedAt: parseTs(node.querySelector('updated') ? node.querySelector('updated').textContent : null)
    });
  });
  return { notebooks: [notebook], notes: notes };
}
async function importFile(file) {
  const name = file.name.toLowerCase();
  if (await importFileExtras(file)) return;
  try {
    if (name.endsWith('.enex') || name.endsWith('.xml')) {
      const data = parseEnex(await file.text(), file.name);
      data.notebooks.forEach((nb) => { upsertNotebook(nb); if (state.mode === 'cloud') saveDoc('notebooks', nb); });
      data.notes.forEach((n) => { upsertNote(n); if (state.mode === 'cloud') saveDoc('notes', n); });
      renderAll();
      toast(data.notes.length + ' nota(s) importada(s) do Evernote no caderno “' + data.notebooks[0].name + '”.');
      return;
    }
    if (name.endsWith('.zip')) {
      await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
      const zip = await window.JSZip.loadAsync(file);
      const entry = zip.file('backup.json');
      if (!entry) { await importZipNotes(zip); return; }
      importBackupJson(JSON.parse(await entry.async('string')));
      return;
    }
    if (name.endsWith('.json')) {
      importBackupJson(JSON.parse(await file.text()));
      return;
    }
    toast('Formato não reconhecido. Use .enex (Evernote), .json ou .zip (backup).');
  } catch (e) {
    console.error(e);
    toast('Não foi possível importar este arquivo. Verifique se ele é um .enex, .json ou .zip válido.');
  }
}
function importBackupJson(data) {
  if (!data || !Array.isArray(data.notes)) { toast('Backup inválido: não encontrei as notas.'); return; }
  let added = 0, skipped = 0;
  (data.notebooks || []).forEach((nb) => {
    if (state.notebooks.some((x) => x.id === nb.id)) { skipped++; return; }
    upsertNotebook(nb); if (state.mode === 'cloud') saveDoc('notebooks', nb); added++;
  });
  data.notes.forEach((n) => {
    const existing = state.notes.find((x) => x.id === n.id);
    if (existing && new Date(existing.updatedAt) >= new Date(n.updatedAt || 0)) { skipped++; return; }
    upsertNote(n); if (state.mode === 'cloud') saveDoc('notes', n); added++;
  });
  renderAll();
  toast('Backup importado: ' + added + ' item(ns) adicionado(s)/atualizado(s), ' + skipped + ' já estavam iguais.');
}

/* ---------------- modal genérico ---------------- */
function openModal(title, bodyEl, wide) {
  $('#modal-title').textContent = title;
  const body = $('#modal-body'); body.innerHTML = ''; body.appendChild(bodyEl);
  $('.modal-box').classList.toggle('wide', !!wide);
  $('#modal-overlay').classList.remove('hidden');
}
function closeModal() {
  $('#modal-overlay').classList.add('hidden');
  $('.modal-box').classList.remove('wide');
}
function modalRow(label, rightEl) {
  const row = document.createElement('div'); row.className = 'modal-row';
  const span = document.createElement('span'); span.textContent = label;
  row.appendChild(span); row.appendChild(rightEl);
  return row;
}
function openNotebookModal(nb) {
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<label>Nome do caderno<input id="m-nb-name" type="text" maxlength="60" value="' + esc(nb.name) + '"></label>' +
    '<label>Ícone<select id="m-nb-icon">' + NOTEBOOK_ICONS.map((i) => '<option value="' + i + '"' + (nb.icon === i ? ' selected' : '') + '>' + i + '</option>').join('') + '</select></label>' +
    '<label>Cor<select id="m-nb-color">' + NOTEBOOK_COLORS.map((c) => '<option value="' + c + '"' + (nb.color === c ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label>';
  const pinBtn = document.createElement('button'); pinBtn.type = 'button'; pinBtn.className = 'btn-ghost';
  pinBtn.textContent = nb.isPinned ? '📌 Desafixar do topo' : '📌 Fixar no topo';
  pinBtn.addEventListener('click', () => {
    const patch = { ...nb, isPinned: !nb.isPinned, updatedAt: nowIso() };
    upsertNotebook(patch); if (state.mode === 'cloud') saveDoc('notebooks', patch);
    closeModal(); renderAll(); toast(patch.isPinned ? 'Caderno fixado no topo.' : 'Caderno desafixado.');
  });
  const dupBtn = document.createElement('button'); dupBtn.type = 'button'; dupBtn.className = 'btn-ghost';
  dupBtn.textContent = '⧉ Duplicar caderno (com as notas)';
  dupBtn.addEventListener('click', () => {
    const copy = newNotebook(nb.name + ' (cópia)', nb.color, nb.icon);
    // Notas com senha não são copiadas: o conteúdo criptografado não pode ser lido sem a senha.
    state.notes.filter((n) => n.notebookId === nb.id && !n.trashedAt && !n.isLocked).forEach((n) => {
      newNote({
        notebookId: copy.id, title: n.title, contentHtml: n.contentHtml, contentText: n.contentText,
        tags: [...(n.tags || [])], isFavorite: n.isFavorite, isPinned: false, isArchived: !!n.isArchived,
        isLocked: false, priority: n.priority, dueDate: n.dueDate, recurrence: n.recurrence,
        wordGoal: n.wordGoal, reminderAt: null
      });
    });
    closeModal(); renderAll(); toast('Caderno duplicado.');
  });
  const saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.className = 'btn-primary';
  saveBtn.textContent = 'Salvar';
  saveBtn.addEventListener('click', () => {
    const name = wrap.querySelector('#m-nb-name').value.trim();
    if (!name) { toast('Dê um nome ao caderno.'); return; }
    const patch = { ...nb, name: name, icon: wrap.querySelector('#m-nb-icon').value, color: wrap.querySelector('#m-nb-color').value, updatedAt: nowIso() };
    upsertNotebook(patch); if (state.mode === 'cloud') saveDoc('notebooks', patch);
    closeModal(); renderAll(); toast('Caderno atualizado.');
  });
  const delBtn = document.createElement('button'); delBtn.type = 'button'; delBtn.className = 'btn-danger';
  delBtn.textContent = '🗑️ Excluir caderno';
  delBtn.addEventListener('click', () => {
    if (!confirm('Excluir o caderno "' + nb.name + '"? As notas dele vão para a Caixa de entrada.')) return;
    state.notes.filter((n) => n.notebookId === nb.id).forEach((n) => {
      const p = { ...n, notebookId: null, updatedAt: nowIso() };
      upsertNote(p); if (state.mode === 'cloud') saveDoc('notes', p);
    });
    state.notebooks = state.notebooks.filter((x) => x.id !== nb.id);
    if (state.mode === 'cloud') deleteDoc('notebooks', nb.id); else persist();
    if (state.viewNotebookId === nb.id) { state.view = 'home'; state.viewNotebookId = null; }
    closeModal(); renderAll(); toast('Caderno excluído.');
  });
  wrap.appendChild(pinBtn); wrap.appendChild(dupBtn); wrap.appendChild(saveBtn); wrap.appendChild(delBtn);
  openModal('Configurar caderno', wrap);
}
/* Mover nota(s) para outro caderno (igual ao NotaViva).
 * Sem ids: move só a nota aberta (botão do editor). Com ids: move as notas
 * selecionadas no modo lote. Notas com senha podem ser movidas: só muda o
 * metadado, nunca o conteúdo. */
function openMoveModal(ids) {
  const batch = Array.isArray(ids) && ids.length > 0;
  const notes = batch
    ? ids.map((id) => state.notes.find((x) => x.id === id)).filter((x) => x && !x.trashedAt)
    : (currentNote() ? [currentNote()] : []);
  if (!notes.length) { toast('Selecione notas fora da lixeira primeiro.'); return; }
  const wrap = document.createElement('div');
  const targets = [{ id: null, name: '📥 Caixa de entrada', icon: '' }].concat(
    state.notebooks.slice().sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  );
  if (!targets.length) { toast('Crie um caderno primeiro.'); return; }
  wrap.innerHTML = batch
    ? '<p class="muted">Escolha para onde vão as ' + notes.length + ' notas selecionadas.</p>'
    : '<p class="muted">Escolha para onde vai a nota “' + esc(notes[0].title || 'Sem título') + '”.</p>';
  targets.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost btn-block';
    b.style.textAlign = 'left';
    const allHere = notes.every((x) => x.notebookId === t.id);
    b.textContent = (t.icon ? t.icon + ' ' : '') + t.name +
      (allHere ? '  ✓ (atual)' : '') +
      ' — ' + activeNotes().filter((x) => x.notebookId === t.id).length + ' nota(s)';
    b.disabled = allHere;
    b.addEventListener('click', async () => {
      // Salva o conteúdo da nota aberta antes de mover, se ela estiver no lote.
      if (!batch || notes.some((x) => x.id === state.openNoteId)) await saveOpenNote();
      notes.forEach((x) => {
        const fresh = state.notes.find((y) => y.id === x.id) || x;
        const patch = { ...fresh, notebookId: t.id, updatedAt: nowIso() };
        upsertNote(patch);
        if (state.mode === 'cloud') saveDoc('notes', patch); else persist();
      });
      closeModal();
      if (batch) state.selectedIds = []; // mantém o modo de seleção ligado
      renderAll();
      toast(batch
        ? notes.length + (notes.length === 1 ? ' nota movida para ' : ' notas movidas para ') + t.name + '.'
        : 'Nota movida para ' + t.name + '.');
    });
    wrap.appendChild(b);
  });
  openModal(batch ? 'Mover notas' : 'Mover nota', wrap);
}
/* ---------------- grafo de conhecimento ---------------- */
/* Links internos dentro do HTML de uma nota: data-note-id="..." ou #nv-note:xxx. */
function graphLinkIds(html) {
  const ids = [];
  const s = String(html || '');
  let m;
  const re1 = /data-note-id="([^"]+)"/g;
  while ((m = re1.exec(s))) ids.push(m[1]);
  const re2 = /#nv-note:([A-Za-z0-9_-]+)/g;
  while ((m = re2.exec(s))) ids.push(m[1]);
  return ids;
}
function openGraphModal() {
  const all = activeNotes().slice(0, 60);
  if (!all.length) { toast('Crie algumas notas primeiro para ver o grafo.'); return; }
  const wrap = document.createElement('div');
  wrap.className = 'graph-wrap';
  wrap.innerHTML =
    '<div class="graph-controls">' +
      '<input id="graph-filter" type="search" placeholder="Filtrar por título ou #etiqueta…" aria-label="Filtrar grafo">' +
      '<label><input id="graph-tags" type="checkbox" checked> Conectar por #etiqueta</label>' +
      '<button type="button" id="graph-zoom-out" class="btn-ghost btn-small" title="Diminuir zoom">−</button>' +
      '<button type="button" id="graph-zoom-in" class="btn-ghost btn-small" title="Aumentar zoom">+</button>' +
    '</div>' +
    '<p id="graph-head" class="muted graph-head"></p>' +
    '<div class="graph-scroll"><svg id="graph-svg" viewBox="0 0 720 480" role="img" aria-label="Grafo de notas"></svg></div>' +
    '<p class="muted graph-legend">Linha verde grossa: link dentro de uma nota apontando para outra · Linha cinza tracejada: notas com a mesma #etiqueta · Clique num nó para abrir a nota.</p>';
  const W = 720, H = 480, CX = 360, CY = 240, R = 177;
  let zoom = 1;
  const nbColor = (n) => {
    const nb = state.notebooks.find((x) => x.id === n.notebookId);
    return (nb && nb.color) || '#00a82d';
  };
  function draw() {
    const q = norm(wrap.querySelector('#graph-filter').value.trim());
    const byTags = wrap.querySelector('#graph-tags').checked;
    const visible = q
      ? all.filter((n) => norm((n.title || '') + ' ' + (n.tags || []).join(' ')).includes(q))
      : all.slice();
    const pos = new Map();
    visible.forEach((n, i) => {
      const a = (i / Math.max(visible.length, 1)) * Math.PI * 2 - Math.PI / 2;
      const r = visible.length > 20 && i % 2 === 1 ? R * 0.68 : R;
      pos.set(n.id, { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) });
    });
    const linkEdges = new Map();
    visible.forEach((n) => {
      graphLinkIds(n.contentHtml).forEach((targetId) => {
        if (!pos.has(targetId) || targetId === n.id) return;
        const key = [n.id, targetId].sort().join('|');
        linkEdges.set(key, { a: n.id, b: targetId });
      });
    });
    const tagEdges = new Map();
    if (byTags) {
      const byTag = {};
      visible.forEach((n) => (n.tags || []).forEach((t) => { (byTag[t] = byTag[t] || []).push(n.id); }));
      Object.keys(byTag).forEach((t) => {
        const ids = byTag[t];
        for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
          const key = [ids[i], ids[j]].sort().join('|');
          if (!linkEdges.has(key)) tagEdges.set(key, { a: ids[i], b: ids[j] });
        }
      });
    }
    const edges = Array.from(linkEdges.values()).concat(Array.from(tagEdges.values()));
    wrap.querySelector('#graph-head').textContent = visible.length + (visible.length === 1 ? ' nota' : ' notas') + ' · ' + edges.length + (edges.length === 1 ? ' conexão' : ' conexões');
    let svg = '<g transform="translate(' + CX + ' ' + CY + ') scale(' + zoom + ') translate(' + (-CX) + ' ' + (-CY) + ')">';
    Array.from(tagEdges.values()).forEach((e) => {
      const pa = pos.get(e.a), pb = pos.get(e.b);
      svg += '<line x1="' + pa.x.toFixed(1) + '" y1="' + pa.y.toFixed(1) + '" x2="' + pb.x.toFixed(1) + '" y2="' + pb.y.toFixed(1) + '" stroke="#9aa79e" stroke-width="1" stroke-dasharray="5 4" />';
    });
    Array.from(linkEdges.values()).forEach((e) => {
      const pa = pos.get(e.a), pb = pos.get(e.b);
      svg += '<line x1="' + pa.x.toFixed(1) + '" y1="' + pa.y.toFixed(1) + '" x2="' + pb.x.toFixed(1) + '" y2="' + pb.y.toFixed(1) + '" stroke="#00a82d" stroke-width="3" />';
    });
    visible.forEach((n) => {
      const p = pos.get(n.id);
      svg += '<g class="graph-node" data-id="' + esc(n.id) + '">' +
        '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="14" fill="' + esc(nbColor(n)) + '" stroke="#fff" stroke-width="2" />' +
        '<text x="' + p.x.toFixed(1) + '" y="' + (p.y + 30).toFixed(1) + '" text-anchor="middle">' + esc((n.title || 'Sem título').slice(0, 20)) + '</text></g>';
    });
    svg += '</g>';
    const svgEl = wrap.querySelector('#graph-svg');
    svgEl.innerHTML = svg;
    svgEl.querySelectorAll('.graph-node').forEach((g) => g.addEventListener('click', () => {
      const id = g.getAttribute('data-id');
      closeModal();
      openNote(id);
    }));
  }
  wrap.querySelector('#graph-filter').addEventListener('input', draw);
  wrap.querySelector('#graph-tags').addEventListener('change', draw);
  wrap.querySelector('#graph-zoom-out').addEventListener('click', () => { zoom = Math.max(0.6, +(zoom - 0.15).toFixed(2)); draw(); });
  wrap.querySelector('#graph-zoom-in').addEventListener('click', () => { zoom = Math.min(1.8, +(zoom + 0.15).toFixed(2)); draw(); });
  draw();
  openModal('🕸️ Grafo de notas', wrap, true);
}
function openTagsModal() {
  const wrap = document.createElement('div');
  const tags = allTags();
  if (!tags.length) { wrap.innerHTML = '<p class="muted">Nenhuma etiqueta ainda. Adicione tags nas notas para gerenciá-las aqui.</p>'; }
  tags.forEach((t) => {
    const row = document.createElement('div'); row.className = 'modal-row';
    const input = document.createElement('input'); input.type = 'text'; input.value = t;
    input.style.width = '55%';
    const count = document.createElement('span'); count.className = 'muted'; count.textContent = tagCount(t) + ' nota(s)';
    const renameBtn = document.createElement('button'); renameBtn.type = 'button'; renameBtn.className = 'btn-ghost btn-small';
    renameBtn.textContent = 'Renomear';
    renameBtn.addEventListener('click', () => {
      const next = input.value.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
      if (!next || next === t) return;
      state.notes.forEach((n) => {
        if ((n.tags || []).includes(t)) {
          const patch = { ...n, tags: n.tags.map((x) => (x === t ? next : x)), updatedAt: nowIso() };
          upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
        }
      });
      closeModal(); renderAll(); toast('Etiqueta renomeada em todas as notas.');
    });
    const delBtn = document.createElement('button'); delBtn.type = 'button'; delBtn.className = 'btn-danger btn-small';
    delBtn.textContent = 'Excluir';
    delBtn.addEventListener('click', () => {
      if (!confirm('Remover a etiqueta #' + t + ' de todas as notas?')) return;
      state.notes.forEach((n) => {
        if ((n.tags || []).includes(t)) {
          const patch = { ...n, tags: n.tags.filter((x) => x !== t), updatedAt: nowIso() };
          upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
        }
      });
      closeModal(); renderAll(); toast('Etiqueta removida de todas as notas.');
    });
    row.appendChild(input); row.appendChild(count); row.appendChild(renameBtn); row.appendChild(delBtn);
    wrap.appendChild(row);
  });
  openModal('Gerenciar etiquetas (' + tags.length + ')', wrap);
}
function openVersionsModal() {
  const n = currentNote(); if (!n) return;
  const wrap = document.createElement('div');
  const versions = (loadVersions()[n.id] || []);
  if (!versions.length) {
    wrap.innerHTML = '<p class="muted">Ainda não há versões salvas desta nota. As versões são guardadas automaticamente quando você edita (no máximo 1 a cada 5 minutos, até 5 versões).</p>';
  }
  versions.forEach((v) => {
    const item = document.createElement('div'); item.className = 'version-item';
    item.innerHTML = '<strong>' + esc(fmtDateTime(v.savedAt)) + '</strong><p>' + esc((v.title || 'Sem título') + ' — ' + plainTextOf(v.contentHtml).slice(0, 120)) + '</p>';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn-primary btn-small';
    btn.textContent = 'Restaurar esta versão';
    btn.addEventListener('click', () => {
      recordVersion(currentNote());
      const patch = { ...n, title: v.title, contentHtml: v.contentHtml, contentText: v.contentText, updatedAt: nowIso() };
      delete decryptedCache[n.id];
      upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
      closeModal(); renderAll(); toast('Versão restaurada.');
    });
    item.appendChild(btn);
    wrap.appendChild(item);
  });
  openModal('Versões de “' + (n.title || 'Sem título') + '”', wrap);
}
async function openLockModal() {
  const n = currentNote(); if (!n) return;
  const wrap = document.createElement('div');
  if (n.isLocked) {
    wrap.innerHTML = '<p>Esta nota está protegida por senha. Para remover a proteção, digite a senha atual.</p>' +
      '<label>Senha atual<input id="m-lock-pw" type="password" autocomplete="off"></label>';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn-danger';
    btn.textContent = 'Remover a senha da nota';
    btn.addEventListener('click', async () => {
      const pw = wrap.querySelector('#m-lock-pw').value;
      try {
        const plain = await decryptHtml(n.contentHtml, pw);
        const patch = { ...n, isLocked: false, contentHtml: plain, contentText: plainTextOf(plain), updatedAt: nowIso() };
        delete notePasswords[n.id]; delete decryptedCache[n.id];
        upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
        closeModal(); renderAll(); toast('Senha removida da nota.');
      } catch (e) { toast('Senha incorreta.'); }
    });
    wrap.appendChild(btn);
  } else {
    wrap.innerHTML = '<p>A nota será criptografada com a senha (AES-GCM, igual ao NotaViva). Sem a senha, ninguém consegue ler o conteúdo — nem no Firestore. Guarde a senha com cuidado: <strong>não há como recuperar</strong>.</p>' +
      '<label>Senha<input id="m-lock-pw" type="password" autocomplete="off"></label>' +
      '<label>Repita a senha<input id="m-lock-pw2" type="password" autocomplete="off"></label>';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn-primary';
    btn.textContent = 'Proteger nota com senha';
    btn.addEventListener('click', async () => {
      const pw = wrap.querySelector('#m-lock-pw').value;
      const pw2 = wrap.querySelector('#m-lock-pw2').value;
      if (!pw || pw.length < 4) { toast('A senha precisa ter pelo menos 4 caracteres.'); return; }
      if (pw !== pw2) { toast('As senhas não são iguais.'); return; }
      try {
        const html = $('#note-editor').innerHTML;
        const enc = await encryptHtml(html, pw);
        notePasswords[n.id] = pw; decryptedCache[n.id] = html;
        const patch = { ...n, isLocked: true, contentHtml: enc, contentText: '🔒 Nota protegida por senha', updatedAt: nowIso() };
        upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
        closeModal(); renderAll(); toast('Nota protegida com senha.');
      } catch (e) { toast('Não foi possível criptografar a nota neste navegador.'); }
    });
    wrap.appendChild(btn);
  }
  openModal('Proteger nota com senha', wrap);
}
function openSettingsModal() {
  const wrap = document.createElement('div');
  const s = state.settings;
  wrap.innerHTML =
    '<p class="muted">Modo: <strong>' + (state.mode === 'cloud' ? 'Nuvem (Firebase)' : 'Local') + '</strong> · ' +
    state.notebooks.length + ' caderno(s) · ' + state.notes.length + ' nota(s) · ' +
    (state.online ? 'Online' : 'Offline') + '</p>' +
    '<label><input id="m-set-reminder" type="checkbox"' + (s.backupReminder ? ' checked' : '') + '> Lembrar de fazer backup nos dias abaixo</label>' +
    '<label>Dias de backup (segure Ctrl para escolher vários)<select id="m-set-days" multiple size="7">' +
    ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'].map((d, i) =>
      '<option value="' + i + '"' + (s.backupDays.includes(i) ? ' selected' : '') + '>' + d + '</option>').join('') +
    '</select></label>' +
    '<p class="muted">Último backup: ' + (s.lastBackupAt ? fmtDateTime(s.lastBackupAt) : 'nunca') + '</p>';
  const pinSection = document.createElement('div');
  pinSection.innerHTML = '<h3>PIN deste aparelho</h3><p class="muted">O PIN pede a senha toda vez que o app abre neste aparelho. Ele não viaja para a nuvem e não protege as notas no Firestore — para proteger uma nota, use “Proteger com senha” na nota.</p>' +
    '<label>Novo PIN (4 a 12 dígitos)<input id="m-set-pin" type="password" inputmode="numeric" maxlength="12" autocomplete="off"></label>';
  const pinBtn = document.createElement('button'); pinBtn.type = 'button'; pinBtn.className = 'btn-primary';
  pinBtn.textContent = pinHash() ? 'Trocar PIN' : 'Ativar PIN';
  pinBtn.addEventListener('click', async () => {
    const pin = pinSection.querySelector('#m-set-pin').value;
    if (!/^\d{4,12}$/.test(pin)) { toast('O PIN precisa ter de 4 a 12 dígitos.'); return; }
    try { localStorage.setItem(PIN_KEY, await hashPin(pin)); } catch (e) {}
    closeModal(); toast('PIN ativado neste aparelho.');
  });
  const pinRemove = document.createElement('button'); pinRemove.type = 'button'; pinRemove.className = 'btn-ghost';
  pinRemove.textContent = 'Remover PIN';
  pinRemove.addEventListener('click', () => {
    try { localStorage.removeItem(PIN_KEY); } catch (e) {}
    closeModal(); toast('PIN removido deste aparelho.');
  });
  pinSection.appendChild(pinBtn); pinSection.appendChild(pinRemove);
  const backupBtn = document.createElement('button'); backupBtn.type = 'button'; backupBtn.className = 'btn-primary';
  backupBtn.textContent = '💾 Fazer backup agora (ZIP)';
  backupBtn.addEventListener('click', () => { exportBackupZip(); });
  const emailBtn = document.createElement('button'); emailBtn.type = 'button'; emailBtn.className = 'btn-ghost';
  emailBtn.textContent = '✉️ Enviar backup por e-mail (baixa o ZIP e abre o e-mail)';
  emailBtn.addEventListener('click', () => { emailBackup(); });
  const saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.className = 'btn-primary';
  saveBtn.textContent = 'Salvar configurações';
  saveBtn.addEventListener('click', () => {
    state.settings.backupReminder = wrap.querySelector('#m-set-reminder').checked;
    state.settings.backupDays = Array.from(wrap.querySelector('#m-set-days').selectedOptions).map((o) => parseInt(o.value, 10));
    saveSettings(); closeModal(); toast('Configurações salvas.');
  });
  wrap.appendChild(pinSection); wrap.appendChild(backupBtn); wrap.appendChild(emailBtn); wrap.appendChild(saveBtn);
  appendSettingsExtras(wrap);
  openModal('Configurações', wrap, true);
}

/* ---------------- paleta de comandos (Ctrl+K) ---------------- */
let paletteIndex = 0;
let paletteItems = [];
function paletteCommands() {
  const cmds = [
    { kind: 'Ação', label: 'Nova nota', hint: 'Alt+N', run: () => { const n = newNote(); openNote(n.id); } },
    { kind: 'Ação', label: 'Ir para Início', run: () => goView('home') },
    { kind: 'Ação', label: 'Ir para Caixa de entrada', run: () => goView('inbox') },
    { kind: 'Ação', label: 'Ir para Tarefas', run: () => goView('tasks') },
    { kind: 'Ação', label: 'Ir para Kanban', run: () => goView('kanban') },
    { kind: 'Ação', label: 'Ir para Favoritos', run: () => goView('favorites') },
    { kind: 'Ação', label: 'Ir para Arquivadas', run: () => goView('archived') },
    { kind: 'Ação', label: 'Ir para Lembretes', run: () => goView('reminders') },
    { kind: 'Ação', label: 'Ir para Lixeira', run: () => goView('trash') },
    { kind: 'Ação', label: 'Backup de todas as notas (ZIP)', run: () => exportBackupZip() },
    { kind: 'Ação', label: 'Importar (Evernote / backup)', run: () => $('#import-file').click() },
    { kind: 'Ação', label: 'Gerenciar etiquetas', run: () => openTagsModal() },
    { kind: 'Ação', label: 'Configurações', run: () => openSettingsModal() },
    { kind: 'Ação', label: 'Instalar aplicativo (PWA)', run: () => installPwa() }
  ];
  state.notebooks.forEach((nb) => cmds.push({ kind: 'Caderno', label: (nb.icon || '📗') + ' ' + nb.name, run: () => { state.view = 'notebook'; state.viewNotebookId = nb.id; state.viewTag = null; state.openNoteId = null; renderAll(); } }));
  activeNotes().slice(0, 50).forEach((n) => cmds.push({ kind: 'Nota', label: n.title || 'Sem título', hint: snippet(n.contentHtml).slice(0, 40), run: () => openNote(n.id) }));
  return cmds.concat(extraPaletteCommands());
}
function goView(view) { state.view = view; state.viewNotebookId = null; state.viewTag = null; state.openNoteId = null; renderAll(); }
function openPalette() {
  $('#palette-overlay').classList.remove('hidden');
  const input = $('#palette-input'); input.value = '';
  renderPalette('');
  setTimeout(() => input.focus(), 30);
}
function closePalette() { $('#palette-overlay').classList.add('hidden'); }
function renderPalette(q) {
  const query = norm(q.trim());
  paletteItems = paletteCommands().filter((c) => !query || norm(c.label + ' ' + (c.hint || '')).includes(query)).slice(0, 30);
  paletteIndex = 0;
  const ul = $('#palette-list'); ul.innerHTML = '';
  if (!paletteItems.length) { ul.innerHTML = '<li class="muted">Nada encontrado.</li>'; return; }
  paletteItems.forEach((item, i) => {
    const li = document.createElement('li');
    if (i === paletteIndex) li.className = 'selected';
    li.innerHTML = '<span class="p-kind">' + esc(item.kind) + '</span><span>' + esc(item.label) + '</span>' +
      (item.hint ? '<span class="muted">' + esc(item.hint) + '</span>' : '');
    li.addEventListener('click', () => { closePalette(); item.run(); });
    ul.appendChild(li);
  });
}
function paletteMove(delta) {
  if (!paletteItems.length) return;
  paletteIndex = (paletteIndex + delta + paletteItems.length) % paletteItems.length;
  $$('#palette-list li').forEach((li, i) => li.classList.toggle('selected', i === paletteIndex));
}

/* ---------------- PWA: instalar ---------------- */
function installPwa() {
  if (state.deferredInstallPrompt) {
    state.deferredInstallPrompt.prompt();
    state.deferredInstallPrompt.userChoice.then(() => { state.deferredInstallPrompt = null; $('#btn-install').classList.add('hidden'); });
  } else {
    toast('Para instalar: no navegador, use o menu ⋮ → “Instalar Caderno Verde” (ou o ícone de instalar na barra de endereço).');
  }
}

/* ---------------- gravação de áudio ---------------- */
let mediaRecorder = null, audioChunks = [];
async function toggleAudioRecording(btn) {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
    btn.classList.remove('recording'); btn.textContent = '🎙️ Áudio';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size) audioChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      if (blob.size > 2 * 1024 * 1024) { toast('Áudio muito longo (limite ~2 MB por gravação). Grave em trechos menores.'); return; }
      const reader = new FileReader();
      reader.onload = () => {
        const ed = $('#note-editor');
        ed.focus();
        document.execCommand('insertHTML', false, '<p><audio controls src="' + reader.result + '"></audio></p><p></p>');
        scheduleSave();
        toast('Áudio inserido na nota.');
      };
      reader.readAsDataURL(blob);
    };
    mediaRecorder.start();
    btn.classList.add('recording'); btn.textContent = '⏹️ Parar gravação';
    toast('Gravando áudio… toque de novo para parar.');
  } catch (e) {
    toast('Não foi possível acessar o microfone. Verifique a permissão do navegador.');
  }
}

/* ---------------- eventos ---------------- */
function bindEvents() {
  $('#btn-google').addEventListener('click', signInGoogle);
  $('#btn-local').addEventListener('click', () => enterApp({ name: 'Modo local', email: '' }, 'local'));
  $('#btn-logout').addEventListener('click', signOut);
  $('#btn-pin-unlock').addEventListener('click', unlockWithPin);
  $('#pin-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlockWithPin(); });
  $('#btn-pin-forgot').addEventListener('click', () => {
    if (!confirm('Remover o PIN deste aparelho? As notas não são apagadas.')) return;
    try { localStorage.removeItem(PIN_KEY); } catch (e) {}
    $('#pin-screen').classList.add('hidden');
    $('#app').classList.remove('hidden');
    toast('PIN removido deste aparelho.');
  });
  $('#btn-menu').addEventListener('click', () => {
    $('#sidebar').classList.add('open');
    document.body.dataset.mobilePanel = 'sidebar';
  });
  $('#btn-close-menu').addEventListener('click', () => {
    $('#sidebar').classList.remove('open');
    document.body.dataset.mobilePanel = state.openNoteId ? 'editor' : 'list';
  });
  $$('.nav-item').forEach((b) => b.addEventListener('click', () => {
    goView(b.dataset.view);
    $('#search-input').value = ''; state.query = '';
  }));
  $('#search-input').addEventListener('input', (e) => {
    state.query = e.target.value;
    if (state.view === 'home') state.view = 'inbox';
    renderList();
    $('#view-home').classList.add('hidden');
    document.body.dataset.mobilePanel = 'list';
  });
  $('#search-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); openPalette(); } });
  $('#sort-select').addEventListener('change', (e) => { state.sort = e.target.value; renderList(); });
  $('#btn-select-mode').addEventListener('click', () => {
    state.selectMode = !state.selectMode;
    if (!state.selectMode) state.selectedIds = [];
    const b = $('#btn-select-mode');
    b.classList.toggle('active', state.selectMode);
    b.textContent = state.selectMode ? '✓ Selecionando' : '☑ Selecionar';
    renderList();
  });
  $('#btn-batch-fav').addEventListener('click', batchFavorite);
  $('#btn-batch-move').addEventListener('click', () => openMoveModal(state.selectedIds.slice()));
  $('#btn-batch-archive').addEventListener('click', batchArchive);
  $('#btn-batch-trash').addEventListener('click', batchTrash);
  $('#btn-batch-cancel').addEventListener('click', batchCancel);
  $$('#kanban-toggle button').forEach((b) => b.addEventListener('click', () => {
    state.kanbanGroup = b.dataset.kanbanGroup; renderKanban();
    $$('#kanban-toggle button').forEach((x) => x.classList.toggle('active', x === b));
  }));
  const makeNote = () => { const n = newNote(); openNote(n.id); };
  $('#btn-new-note').addEventListener('click', makeNote);
  $('#btn-new-note-2').addEventListener('click', makeNote);
  $('#btn-new-note-3').addEventListener('click', makeNote);
  $('#btn-new-notebook').addEventListener('click', () => {
    $('#notebook-form').classList.remove('hidden');
    const picker = $('#color-picker'); picker.innerHTML = '';
    NOTEBOOK_COLORS.forEach((c, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'color-swatch' + (i === 0 ? ' selected' : '');
      b.style.background = c; b.dataset.color = c; b.setAttribute('aria-label', 'Cor ' + c);
      b.addEventListener('click', () => {
        $$('.color-swatch').forEach((x) => x.classList.remove('selected'));
        b.classList.add('selected');
      });
      picker.appendChild(b);
    });
    $('#notebook-name').focus();
  });
  $('#btn-cancel-notebook').addEventListener('click', () => {
    $('#notebook-form').classList.add('hidden'); $('#notebook-name').value = '';
  });
  $('#notebook-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#notebook-name').value;
    const color = ($('.color-swatch.selected') || {}).dataset?.color || NOTEBOOK_COLORS[0];
    const icon = $('#notebook-icon').value || '📗';
    if (!name.trim()) return;
    const nb = newNotebook(name, color, icon);
    $('#notebook-form').classList.add('hidden'); $('#notebook-name').value = '';
    state.view = 'notebook'; state.viewNotebookId = nb.id; state.openNoteId = null;
    renderAll(); toast('Caderno criado.');
  });
  $('#btn-manage-tags').addEventListener('click', openTagsModal);
  $('#btn-scratch-to-note').addEventListener('click', () => {
    const txt = $('#scratchpad').value.trim();
    if (!txt) { toast('Escreva algo no rascunho primeiro.'); return; }
    const firstLine = txt.split('\n')[0];
    const note = newNote({ title: firstLine.slice(0, 60), contentHtml: '<p>' + esc(txt).replace(/\n/g, '</p><p>') + '</p>', contentText: txt });
    $('#scratchpad').value = '';
    openNote(note.id); toast('Rascunho transformado em nota.');
  });
  $('#btn-back').addEventListener('click', () => {
    if (state.openNoteId) saveOpenNote();
    state.openNoteId = null; renderAll();
    document.body.dataset.mobilePanel = 'list';
  });
  $('#note-title').addEventListener('input', scheduleSave);
  $('#note-notebook').addEventListener('change', scheduleSave);
  $('#note-priority').addEventListener('change', scheduleSave);
  $('#note-due').addEventListener('change', scheduleSave);
  $('#note-recurrence').addEventListener('change', scheduleSave);
  $('#note-goal').addEventListener('change', scheduleSave);
  $('#note-reminder').addEventListener('change', scheduleSave);
  const ed = $('#note-editor');
  ed.addEventListener('input', scheduleSave);
  ed.addEventListener('click', (e) => {
    if (e.target.matches('input[type="checkbox"]')) {
      const li = e.target.closest('li');
      if (li) li.classList.toggle('done', e.target.checked);
      if (e.target.checked) e.target.setAttribute('checked', 'checked');
      else e.target.removeAttribute('checked');
      scheduleSave();
    }
  });
  ed.addEventListener('paste', handlePaste);
  $$('.toolbar button[data-cmd]').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); ed.focus();
    const cmd = b.dataset.cmd;
    if (cmd === 'checklist') {
      document.execCommand('insertHTML', false, '<ul class="checklist"><li><input type="checkbox"><span>Nova tarefa</span></li></ul><p></p>');
    } else if (cmd === 'createLink') {
      const url = prompt('Endereço do link (https://…):');
      if (url) document.execCommand('createLink', false, url);
    } else if (cmd === 'math') {
      const tex = prompt('Fórmula (ex.: E=mc^2):');
      if (tex) document.execCommand('insertHTML', false, '<div class="math-block" data-katex="' + esc(tex) + '">$$' + esc(tex) + '$$</div><p></p>');
    } else if (cmd === 'mermaid') {
      document.execCommand('insertHTML', false, '<pre class="mermaid">graph TD\n  A[Início] --> B[Fim]</pre><p></p>');
      toast('Edite o texto do diagrama dentro do bloco; ele é renderizado ao abrir a nota.');
    } else if (cmd === 'highlight') {
      applyColor('hiliteColor', $('#tb-highlight-color').value);
    } else if (cmd === 'textColor') {
      applyColor('foreColor', $('#tb-text-color').value);
    } else if (cmd === 'table') {
      insertTable();
    } else if (cmd === 'image') {
      $('#tb-image-file').click();
    } else if (cmd === 'noteLink') {
      openNoteLinkModal();
    } else if (cmd === 'blocks') {
      openSlashMenu('');
    } else if (cmd === 'checklistTools') {
      openChecklistTools();
    } else if (cmd === 'emoji') {
      openEmojiPicker();
    } else if (cmd.startsWith('formatBlock:')) {
      document.execCommand('formatBlock', false, cmd.split(':')[1]);
    } else if (cmd === 'removeFormat') {
      document.execCommand('removeFormat', false, null);
    } else {
      document.execCommand(cmd, false, null);
    }
    scheduleSave();
  }));
  // ---- Barra de formatação: cores, tabela, imagem e estado ativo ----
  let savedRange = null;
  document.addEventListener('selectionchange', () => {
    const s = window.getSelection();
    if (s && s.rangeCount && ed.contains(s.anchorNode)) {
      savedRange = s.getRangeAt(0).cloneRange();
      updateToolbarState();
    }
  });
  function restoreSelection() {
    ed.focus();
    if (savedRange) {
      const s = window.getSelection();
      s.removeAllRanges(); s.addRange(savedRange);
    }
  }
  function applyColor(command, color) {
    restoreSelection();
    try { document.execCommand('styleWithCSS', false, true); } catch (err) {}
    if (!document.execCommand(command, false, color) && command === 'hiliteColor') {
      document.execCommand('backColor', false, color);
    }
    scheduleSave();
  }
  $('#tb-highlight-color').addEventListener('input', (e) => applyColor('hiliteColor', e.target.value));
  $('#tb-text-color').addEventListener('input', (e) => applyColor('foreColor', e.target.value));
  function insertTable() {
    const answer = prompt('Tabela: linhas x colunas (ex.: 3x3)', '3x3');
    if (!answer) return;
    const m = answer.toLowerCase().match(/(\d+)\s*x\s*(\d+)/);
    const rows = Math.min(30, Math.max(1, m ? parseInt(m[1], 10) : 3));
    const cols = Math.min(10, Math.max(1, m ? parseInt(m[2], 10) : 3));
    let html = '<table><tbody>';
    for (let r = 0; r < rows; r++) {
      html += '<tr>';
      for (let c = 0; c < cols; c++) html += (r === 0 ? '<th>Coluna ' + (c + 1) + '</th>' : '<td></td>');
      html += '</tr>';
    }
    html += '</tbody></table><p></p>';
    restoreSelection();
    document.execCommand('insertHTML', false, html);
    scheduleSave();
  }
  $('#tb-image-file').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1200;
        const scale = Math.min(1, maxW / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        restoreSelection();
        document.execCommand('insertHTML', false, '<p><img src="' + dataUrl + '" alt=""></p><p></p>');
        scheduleSave();
        if (dataUrl.length > 700000) toast('Imagem grande: ela pode não sincronizar na nuvem.');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  const stateCmds = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList', 'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull', 'subscript', 'superscript'];
  function updateToolbarState() {
    stateCmds.forEach((c) => {
      const btn = document.querySelector('.toolbar button[data-cmd="' + c + '"]');
      if (!btn) return;
      let on = false;
      try { on = document.queryCommandState(c); } catch (err) {}
      btn.classList.toggle('active', !!on);
    });
  }
  $('#btn-record-audio').addEventListener('click', (e) => toggleAudioRecording(e.currentTarget));
  $('#tag-input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const n = currentNote(); if (!n) return;
    const tag = e.target.value.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
    if (tag && !(n.tags || []).includes(tag)) {
      const patch = { ...n, tags: [...(n.tags || []), tag], updatedAt: nowIso() };
      upsertNote(patch); if (state.mode === 'cloud') saveDoc('notes', patch);
      renderEditor(); renderSidebar();
    }
    e.target.value = '';
  });
  $('#btn-favorite').addEventListener('click', () => toggleFlag('isFavorite', 'Favorito'));
  $('#btn-pin').addEventListener('click', () => toggleFlag('isPinned', 'Fixado'));
  $('#btn-archive').addEventListener('click', () => { const n = currentNote(); if (n) archiveNote(n); });
  $('#btn-lock').addEventListener('click', openLockModal);
  $('#btn-versions').addEventListener('click', openVersionsModal);
  $('#btn-unlock-note').addEventListener('click', async () => {
    const n = currentNote(); if (!n) return;
    const pw = $('#lock-password').value;
    const err = $('#lock-error');
    try {
      const plain = await decryptHtml(n.contentHtml, pw);
      notePasswords[n.id] = pw; decryptedCache[n.id] = plain;
      err.classList.add('hidden');
      renderEditor();
      const ed2 = $('#note-editor'); if (ed2) ed2.focus();
    } catch (e) {
      err.textContent = 'Senha incorreta.';
      err.classList.remove('hidden');
    }
  });
  $('#lock-password').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-unlock-note').click(); });
  $('#btn-duplicate').addEventListener('click', () => {
    const n = currentNote(); if (!n) return;
    saveOpenNote();
    const copy = newNote({
      title: (n.title || 'Sem título') + ' (cópia)', contentHtml: $('#note-editor').innerHTML,
      contentText: $('#note-editor').textContent || '', tags: [...(n.tags || [])],
      notebookId: n.notebookId, isFavorite: false, isPinned: false, isArchived: false, isLocked: false,
      priority: n.priority, dueDate: n.dueDate, recurrence: n.recurrence, reminderAt: null
    });
    openNote(copy.id); toast('Nota duplicada.');
  });
  $('#btn-move').addEventListener('click', openMoveModal);
  $('#btn-export').addEventListener('click', () => { const n = currentNote(); if (n) { saveOpenNote(); exportMarkdown({ ...n, contentHtml: $('#note-editor').innerHTML }); } });
  $('#btn-export-pdf').addEventListener('click', () => { saveOpenNote(); preparePrint(); window.print(); });
  $('#btn-trash').addEventListener('click', () => { const n = currentNote(); if (n) trashNote(n); });
  $('#btn-restore').addEventListener('click', () => { const n = currentNote(); if (n) restoreNote(n); });
  $('#btn-delete-forever').addEventListener('click', () => { const n = currentNote(); if (n) deleteForever(n); });
  $('#btn-empty-trash').addEventListener('click', () => {
    if (!confirm('Esvaziar a lixeira? Todas as notas da lixeira serão excluídas para sempre.')) return;
    const trashed = trashedNotes();
    trashed.forEach((n) => { if (state.mode === 'cloud') deleteDoc('notes', n.id); });
    state.notes = state.notes.filter((n) => !n.trashedAt);
    if (state.mode === 'local') persist();
    renderAll(); toast('Lixeira esvaziada.');
  });
  $('#btn-backup').addEventListener('click', exportBackupZip);
  $('#btn-graph').addEventListener('click', openGraphModal);
  $('#btn-import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    for (const file of files) await importFile(file);
  });
  $('#btn-settings').addEventListener('click', openSettingsModal);
  $('#btn-install').addEventListener('click', installPwa);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('#btn-install').classList.remove('hidden');
  });
  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    $('#btn-install').classList.add('hidden');
    toast('Caderno Verde instalado.');
  });
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal-overlay').addEventListener('click', (e) => { if (e.target === $('#modal-overlay')) closeModal(); });
  $('#palette-input').addEventListener('input', (e) => renderPalette(e.target.value));
  $('#palette-input').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); paletteMove(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); paletteMove(-1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const item = paletteItems[paletteIndex];
      if (item) { closePalette(); item.run(); }
    }
  });
  $('#palette-overlay').addEventListener('click', (e) => { if (e.target === $('#palette-overlay')) closePalette(); });
  window.addEventListener('online', updateNetStatus);
  window.addEventListener('offline', updateNetStatus);
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); return; }
    if (e.key === 'Escape') { closePalette(); closeModal(); closeOverlays(); return; }
    if ($('#app').classList.contains('hidden')) return;
    if (e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); const n = newNote(); openNote(n.id); return; }
    if (e.altKey && e.key.toLowerCase() === 'b') { e.preventDefault(); $('#search-input').focus(); return; }
    if (mod && e.key.toLowerCase() === 'f' && state.openNoteId) { e.preventDefault(); openFindBar(); return; }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (state.openNoteId) saveOpenNote(); }
  });
  window.addEventListener('beforeunload', () => { if (state.openNoteId) saveOpenNote(); });
}

/* ---------------- boot ---------------- */
function boot() {
  // Mostra a tela de login imediatamente: antes, a página ficava em branco
  // (as duas telas nascem ocultas) enquanto aguardava o Firebase confirmar
  // se já havia um usuário logado — e se essa confirmação demorasse ou não
  // chegasse, o login nunca aparecia. Com o login já visível, o Firebase
  // apenas troca para o app quando confirma um usuário logado.
  try { bindEvents(); initExtras(); } catch (e) { console.error('Falha ao ligar os botões:', e); }
  updateNetStatus();
  registerServiceWorker();
  showLogin();
  if (FIREBASE_READY && initFirebase()) {
    auth.onAuthStateChanged((user) => {
      if (user) {
        if (!emailAllowed(user.email)) {
          signOut();
          const err = $('#login-error');
          err.textContent = 'Este e-mail não está autorizado a abrir o Caderno Verde.';
          err.classList.remove('hidden');
          return;
        }
        enterApp({ uid: user.uid, name: user.displayName, email: user.email, photo: user.photoURL }, 'cloud');
        subscribeCloud();
      } else {
        showLogin();
      }
    });
  } else {
    // Sem Firebase: o login com Google não funciona; o modo local é o caminho.
    $('#btn-google').disabled = true;
    $('#btn-google').title = 'Configure o Firebase para ativar o login com Google';
  }
}
document.addEventListener('DOMContentLoaded', boot);

/* =====================================================================
 * Extras aproveitados da comparação com o NotaViva (2026-12-11):
 * filtros rápidos, nota de hoje, desfazer, localizar, links internos,
 * aparência, foco/leitura, slides, estatísticas, exportar/importar,
 * modelos pessoais, atalhos de escrita, segurança no aparelho etc.
 * Tudo em JS puro, sem servidor, funcionando no celular (APK = site).
 * ===================================================================== */
const PREFS_KEY = 'caderno-verde-prefs-v1';
const SESSION_KEY = 'caderno-verde-session-v1';
const TEMPLATES_KEY = 'caderno-verde-templates-v1';
const WEBAUTHN_KEY = 'caderno-verde-webauthn-v1';
const prefs = Object.assign({
  theme: 'auto',            // auto | light | dark | sepia | contrast
  accent: '',               // cor de destaque (vazio = verde padrão)
  editorFont: 'sans',       // sans | serif | mono
  fontSize: 16.5,
  lineHeight: 1.75,
  spellcheck: true,
  compactToolbar: false,
  privacyBlur: false,
  simpleMode: false,
  typewriter: false,
  autoLockMin: 0,           // 0 = desligado; 5/15/30
  listMode: 'list',         // list | grid | compact
  sidebarWidth: 280,
  listWidth: 340,
  printTags: true,
  printDate: true,
  printHideDone: false
}, (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch (e) { return {}; } })());
function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {} }
function applyPrefs() {
  const root = document.documentElement;
  if (prefs.theme && prefs.theme !== 'auto') root.dataset.theme = prefs.theme;
  else delete root.dataset.theme;
  if (prefs.accent) {
    root.style.setProperty('--accent', prefs.accent);
    root.style.setProperty('--accent-dark', prefs.accent);
  } else {
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-dark');
  }
  root.style.setProperty('--sidebar-width', (prefs.sidebarWidth || 280) + 'px');
  root.style.setProperty('--list-width', (prefs.listWidth || 340) + 'px');
  document.body.classList.toggle('simple-mode', !!prefs.simpleMode);
  document.body.classList.toggle('compact-toolbar', !!prefs.compactToolbar);
  const ed = $('#note-editor');
  if (ed) {
    ed.style.fontFamily = prefs.editorFont === 'serif' ? 'Georgia, "Times New Roman", serif'
      : prefs.editorFont === 'mono' ? 'ui-monospace, Menlo, Consolas, monospace' : '';
    ed.style.fontSize = (prefs.fontSize || 16.5) + 'px';
    ed.style.lineHeight = String(prefs.lineHeight || 1.75);
    ed.spellcheck = prefs.spellcheck !== false;
  }
}

/* ---------------- reabrir onde parou ---------------- */
let sessionTimer = null;
function persistSession() {
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({
        view: state.view, viewNotebookId: state.viewNotebookId, viewTag: state.viewTag,
        openNoteId: state.openNoteId, sort: state.sort
      }));
    } catch (e) {}
  }, 300);
}
function restoreSession() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) {}
  if (!s) return;
  const views = ['home', 'inbox', 'tasks', 'kanban', 'favorites', 'archived', 'reminders', 'recent', 'deadlines', 'trash', 'notebook'];
  if (views.includes(s.view)) state.view = s.view;
  if (s.viewNotebookId && state.notebooks.some((nb) => nb.id === s.viewNotebookId)) state.viewNotebookId = s.viewNotebookId;
  else if (state.view === 'notebook') state.view = 'home';
  state.viewTag = s.viewTag || null;
  if (s.sort) { state.sort = s.sort; const sel = $('#sort-select'); if (sel) sel.value = s.sort; }
  if (s.openNoteId && state.notes.some((n) => n.id === s.openNoteId && !n.trashedAt)) state.openNoteId = s.openNoteId;
}

/* ---------------- filtros rápidos (chips) ---------------- */
const CHIP_DEFS = [
  { id: 'priority', label: '🔴 Prioridade', test: (n) => !!n.priority },
  { id: 'image', label: '🖼 Imagem', test: (n) => /<img[\s>]/i.test(n.contentHtml || '') },
  { id: 'link', label: '🔗 Link', test: (n) => /<a[\s>]/i.test(n.contentHtml || '') },
  { id: 'notag', label: '🏷️ Sem tag', test: (n) => !(n.tags && n.tags.length) },
  { id: 'today', label: '📅 Hoje', test: (n) => {
      const t = new Date().toDateString();
      return new Date(n.updatedAt).toDateString() === t ||
        (n.dueDate && new Date(n.dueDate + 'T12:00:00').toDateString() === t);
    } },
  { id: 'overdue', label: '⏰ Atrasada', test: (n) => !!n.dueDate && new Date(n.dueDate) < new Date(new Date().toDateString()) }
];
function chipMatches(id, n) {
  const def = CHIP_DEFS.find((c) => c.id === id);
  return def ? def.test(n) : true;
}
function renderChips() {
  const wrap = $('#filter-chips'); if (!wrap) return;
  if (!wrap.dataset.built) {
    wrap.dataset.built = '1';
    CHIP_DEFS.forEach((def) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'filter-chip'; b.dataset.chip = def.id; b.textContent = def.label;
      b.addEventListener('click', () => {
        const i = state.chips.indexOf(def.id);
        if (i >= 0) state.chips.splice(i, 1); else state.chips.push(def.id);
        renderList();
      });
      wrap.appendChild(b);
    });
    const clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'filter-chip clear'; clear.id = 'chips-clear'; clear.textContent = '✕ Limpar filtros';
    clear.addEventListener('click', () => { state.chips = []; renderList(); });
    wrap.appendChild(clear);
  }
  wrap.querySelectorAll('.filter-chip[data-chip]').forEach((b) => {
    b.classList.toggle('active', state.chips.includes(b.dataset.chip));
  });
  const clear = $('#chips-clear');
  if (clear) clear.classList.toggle('hidden', !state.chips.length);
}

/* Progresso geral das tarefas da lista atual. */
function renderListProgress(list) {
  const el = $('#list-progress'); if (!el) return;
  let done = 0, total = 0;
  (list || []).forEach((n) => {
    const p = getChecklistProgress(n.contentHtml);
    if (p) { done += p.done; total += p.total; }
  });
  if (!total) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.classList.remove('hidden');
  el.innerHTML = '<span>☑ Tarefas desta lista: ' + done + '/' + total + '</span>' +
    '<span class="task-progress"><span class="task-progress-fill" style="width:' + Math.round(done / total * 100) + '%"></span></span>';
}

/* Arrastar para o lado no celular: → fixar/restaurar, ← lixeira. */
function attachSwipe(li, n) {
  let startX = null, startY = null;
  li.addEventListener('touchstart', (e) => {
    if (state.selectMode) return;
    startX = e.touches[0].clientX; startY = e.touches[0].clientY;
  }, { passive: true });
  li.addEventListener('touchend', (e) => {
    if (startX === null || state.selectMode) return;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    startX = null;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    li.dataset.swiped = '1';
    setTimeout(() => { delete li.dataset.swiped; }, 400);
    if (dx > 0) {
      if (n.trashedAt) restoreNote(n);
      else toggleNoteFlag(n, 'isPinned', 'Fixado');
    } else if (!n.trashedAt) {
      trashNote(n);
    }
  }, { passive: true });
}

/* ---------------- nota de hoje ---------------- */
function dailyTitle(d) {
  return 'Diário — ' + d.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
function openDailyNote() {
  const today = new Date();
  const title = dailyTitle(today);
  const existing = activeNotes().find((n) => (n.tags || []).includes('diario') && n.title === title);
  if (existing) { openNote(existing.id); return; }
  // Herda as tarefas não concluídas da nota diária anterior mais recente.
  const previous = activeNotes()
    .filter((n) => (n.tags || []).includes('diario') && n.title !== title)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0];
  let inherited = '';
  let notebookId = null;
  if (previous) {
    notebookId = previous.notebookId || null;
    const div = document.createElement('div');
    div.innerHTML = previous.isLocked ? '' : (previous.contentHtml || '');
    const pending = [];
    div.querySelectorAll('li').forEach((li) => {
      const cb = li.querySelector('input[type="checkbox"]');
      if (cb && !cb.hasAttribute('checked') && !li.classList.contains('done')) {
        const clone = li.cloneNode(true);
        const c = clone.querySelector('input[type="checkbox"]');
        if (c) c.removeAttribute('checked');
        clone.classList.remove('done');
        pending.push('<li>' + clone.innerHTML + '</li>');
      }
    });
    if (pending.length) {
      inherited = '<h2>Tarefas que ficaram de antes</h2><ul class="checklist">' + pending.join('') + '</ul>';
    }
  }
  const note = newNote({
    title: title, notebookId: notebookId, tags: ['diario'],
    contentHtml: '<h2>Hoje</h2><p></p>' + inherited + '<h2>Tarefas de hoje</h2>' +
      '<ul class="checklist"><li><input type="checkbox"><span></span></li></ul>',
    contentText: ''
  });
  note.contentText = plainTextOf(note.contentHtml);
  saveNotePatch(note);
  openNote(note.id);
  toast(inherited ? 'Nota de hoje criada, com as tarefas que ficaram da anterior.' : 'Nota de hoje criada.');
}

/* ---------------- desfazer lixeira / lixeira completa / mesclar ---------------- */
function undoTrash(ids) {
  ids.forEach((id) => {
    const n = state.notes.find((x) => x.id === id);
    if (n && n.trashedAt) saveNotePatch({ ...n, trashedAt: null, updatedAt: nowIso() });
  });
  renderAll();
  toast(ids.length === 1 ? 'Nota restaurada.' : ids.length + ' notas restauradas.');
}
function restoreAllTrash() {
  const trashed = trashedNotes();
  if (!trashed.length) return;
  trashed.forEach((n) => saveNotePatch({ ...n, trashedAt: null, updatedAt: nowIso() }));
  renderAll();
  toast(trashed.length + (trashed.length === 1 ? ' nota restaurada.' : ' notas restauradas.'));
}
function deleteOldTrash() {
  const limit = Date.now() - 30 * 24 * 3600 * 1000;
  const old = trashedNotes().filter((n) => new Date(n.trashedAt).getTime() < limit);
  if (!old.length) { toast('Nenhuma nota com mais de 30 dias na lixeira.'); return; }
  if (!confirm('Apagar para sempre ' + old.length + ' nota(s) com mais de 30 dias na lixeira?')) return;
  const ids = new Set(old.map((n) => n.id));
  old.forEach((n) => { if (state.mode === 'cloud') deleteDoc('notes', n.id); });
  state.notes = state.notes.filter((n) => !ids.has(n.id));
  if (state.mode === 'local') persist();
  if (ids.has(state.openNoteId)) state.openNoteId = null;
  renderAll();
  toast(old.length + ' nota(s) apagada(s) para sempre.');
}
function batchMerge() {
  const notes = selectedBatchNotes();
  if (notes.length < 2) { toast('Selecione pelo menos 2 notas para juntar.'); return; }
  if (notes.some((n) => n.isLocked)) { toast('Notas com senha não podem ser juntadas. Desmarque a nota protegida.'); return; }
  if (!confirm('Juntar ' + notes.length + ' notas em uma só? As originais vão para a lixeira (dá para desfazer).')) return;
  const tags = Array.from(new Set(notes.flatMap((n) => n.tags || [])));
  const html = notes.map((n) =>
    '<h2>' + esc(n.title || 'Sem título') + '</h2>' + (n.contentHtml || '<p></p>')).join('<hr>');
  const merged = newNote({
    title: (notes[0].title || 'Sem título') + ' (juntadas)',
    notebookId: notes[0].notebookId, tags: tags,
    contentHtml: html, contentText: plainTextOf(html),
    isFavorite: notes.some((n) => n.isFavorite), isPinned: notes.some((n) => n.isPinned)
  });
  const ids = notes.map((n) => n.id);
  notes.forEach((n) => saveNotePatch({ ...n, trashedAt: nowIso(), updatedAt: nowIso() }));
  state.selectedIds = [];
  openNote(merged.id);
  toast('Notas juntadas em uma só.', 'Desfazer', () => undoTrash(ids), 7000);
}

/* ---------------- recorrência: avançar o prazo ---------------- */
function advanceDueDate() {
  const n = currentNote(); if (!n || !n.dueDate || !n.recurrence) return;
  const d = new Date(n.dueDate + 'T12:00:00');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let guard = 0;
  do {
    if (n.recurrence === 'weekly') d.setDate(d.getDate() + 7);
    else d.setMonth(d.getMonth() + 1);
    guard++;
  } while (d < today && guard < 60);
  const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  $('#note-due').value = iso;
  saveOpenNote();
  toast('Prazo avançado para ' + fmtDate(iso) + ' (' + (n.recurrence === 'weekly' ? 'semanal' : 'mensal') + ').');
}

/* datetime-local em hora LOCAL (não UTC). */
function toLocalInputValue(d) {
  const pad = (v) => String(v).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

/* Checkbox: o estado marcado precisa ir para o HTML salvo. */
function syncCheckboxAttrs(root) {
  root.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    if (cb.checked) cb.setAttribute('checked', 'checked');
    else cb.removeAttribute('checked');
    const li = cb.closest('li');
    if (li) li.classList.toggle('done', cb.checked);
  });
}
/* HTML limpo para salvar: sem botões de enfeite do editor. */
function cleanEditorHtml(ed) {
  const clone = ed.cloneNode(true);
  clone.querySelectorAll('.no-save').forEach((el) => el.remove());
  clone.querySelectorAll('pre').forEach((pre) => pre.classList.remove('has-copy'));
  return clone.innerHTML;
}

/* ---------------- colar mantendo a formatação ---------------- */
const PASTE_ALLOWED = {
  P: 1, BR: 1, DIV: 1, SPAN: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, STRIKE: 1,
  H1: 1, H2: 1, H3: 1, H4: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, PRE: 1, CODE: 1,
  A: 1, IMG: 1, TABLE: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1, HR: 1, SUB: 1, SUP: 1, INPUT: 1
};
function sanitizeHtml(html) {
  const div = document.createElement('div');
  div.innerHTML = String(html || '');
  const walk = (node) => {
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === 8) { child.remove(); return; } // comentários
      if (child.nodeType !== 1) return;
      const tag = child.tagName;
      if (!PASTE_ALLOWED[tag]) {
        // Desembrulha mantendo o texto (scripts/estilos somem com o conteúdo perigoso).
        if (['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'LINK', 'META', 'TITLE'].includes(tag)) {
          child.remove(); return;
        }
        walk(child);
        child.replaceWith(...Array.from(child.childNodes));
        return;
      }
      // Atributos: só os seguros.
      Array.from(child.attributes).forEach((attr) => {
        const name = attr.name.toLowerCase();
        const keep =
          (tag === 'A' && name === 'href' && /^(https?:|mailto:|#nv-note:)/i.test(attr.value)) ||
          (tag === 'A' && (name === 'data-note-id' || name === 'class')) ||
          (tag === 'IMG' && name === 'src' && /^(data:image\/|https?:)/i.test(attr.value)) ||
          (tag === 'IMG' && name === 'alt') ||
          (tag === 'INPUT' && (name === 'type' || name === 'checked')) ||
          (name === 'class' && /^(checklist|done|callout|accordion|note-link|math-block|mermaid)/.test(attr.value)) ||
          (tag === 'DIV' && name === 'data-katex');
        if (!keep) child.removeAttribute(attr.name);
      });
      if (tag === 'INPUT' && child.getAttribute('type') !== 'checkbox') { child.remove(); return; }
      walk(child);
    });
  };
  walk(div);
  return div.innerHTML;
}
function insertImageDataUrl(dataUrl) {
  const ed = $('#note-editor');
  ed.focus();
  document.execCommand('insertHTML', false, '<p><img src="' + dataUrl + '" alt=""></p><p></p>');
  scheduleSave();
  if (dataUrl.length > 700000) toast('Imagem grande: ela pode não sincronizar na nuvem.');
}
function insertImageFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1200 / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      insertImageDataUrl(canvas.toDataURL('image/jpeg', 0.82));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}
function handlePaste(e) {
  const cd = e.clipboardData || window.clipboardData;
  if (!cd) return;
  // Imagem colada (print, foto copiada).
  const items = Array.from(cd.items || []);
  const imgItem = items.find((i) => i.type && i.type.indexOf('image/') === 0);
  if (imgItem) {
    e.preventDefault();
    const file = imgItem.getAsFile();
    if (file) insertImageFile(file);
    return;
  }
  const html = cd.getData('text/html');
  if (html && /<[a-z][\s\S]*>/i.test(html)) {
    e.preventDefault();
    const clean = sanitizeHtml(html);
    if (clean.trim()) {
      document.execCommand('insertHTML', false, clean);
      scheduleSave();
      return;
    }
  }
  e.preventDefault();
  document.execCommand('insertText', false, cd.getData('text/plain'));
}

/* ---------------- editor: rodapé, backlinks, tags sugeridas ---------------- */
function renderEditorExtras(n) {
  // Datas e caracteres no rodapé.
  const dates = $('#note-dates');
  if (dates) {
    const chars = ($('#note-editor').textContent || '').length;
    dates.textContent = '· Criada em ' + fmtDate(n.createdAt) + ' · Atualizada em ' + fmtDateTime(n.updatedAt) +
      ' · ' + chars + (chars === 1 ? ' caractere' : ' caracteres');
  }
  // Botão avançar prazo só faz sentido com vencimento + repetição.
  const adv = $('#btn-advance-due');
  if (adv) adv.classList.toggle('hidden', !(n.dueDate && n.recurrence));
  renderBacklinks(n);
  renderTagSuggestions(n);
  updateReadModeUi();
}
function renderBacklinks(n) {
  const wrap = $('#backlinks'); if (!wrap) return;
  const mentioning = activeNotes().filter((x) => x.id !== n.id && graphLinkIds(x.contentHtml).includes(n.id));
  if (!mentioning.length) { wrap.innerHTML = ''; return; }
  wrap.innerHTML = '<h3>🔗 Notas que mencionam esta</h3>';
  const list = document.createElement('div'); list.className = 'backlinks-list';
  mentioning.forEach((x) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost btn-small';
    b.textContent = x.title || 'Sem título';
    b.addEventListener('click', () => openNote(x.id));
    list.appendChild(b);
  });
  wrap.appendChild(list);
}
const PT_STOPWORDS = new Set(('para com uma que não por mais como mas foi ser são está estão isso esse essa este esta ' +
  'dos das nos nas pelo pela pelos pelas sobre entre depois antes quando onde muito pouco também já só se ao aos ' +
  'um uns umas meu minha seu sua dele dela eles elas você nós dia hoje ontem amanhã nota notas caderno').split(' '));
function suggestTags(n) {
  const current = new Set(n.tags || []);
  const text = norm((n.title || '') + ' ' + ($('#note-editor').textContent || ''));
  const suggestions = [];
  // Etiquetas que já existem e aparecem no texto.
  allTags().forEach((t) => {
    if (!current.has(t) && text.includes(norm(t.replace(/-/g, ' ')))) suggestions.push(t);
  });
  // Palavras frequentes do texto viram sugestão.
  const freq = {};
  text.split(/[^a-z0-9]+/).forEach((w) => {
    if (w.length >= 4 && !PT_STOPWORDS.has(w) && !/^\d+$/.test(w)) freq[w] = (freq[w] || 0) + 1;
  });
  Object.keys(freq).sort((a, b) => freq[b] - freq[a]).forEach((w) => {
    if (suggestions.length >= 6) return;
    if (freq[w] >= 2 && !current.has(w) && !suggestions.includes(w)) suggestions.push(w);
  });
  return suggestions.slice(0, 6);
}
function renderTagSuggestions(n) {
  const wrap = $('#tag-suggestions'); if (!wrap) return;
  const suggestions = n.isLocked ? [] : suggestTags(n);
  if (!suggestions.length) { wrap.innerHTML = ''; return; }
  wrap.innerHTML = '<span class="muted">Etiquetas sugeridas:</span> ';
  suggestions.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tag-chip suggest'; b.textContent = '+ #' + t;
    b.addEventListener('click', () => {
      const fresh = currentNote(); if (!fresh) return;
      const patch = { ...fresh, tags: Array.from(new Set([...(fresh.tags || []), t])), updatedAt: nowIso() };
      saveNotePatch(patch);
      renderEditor(); renderSidebar();
    });
    wrap.appendChild(b);
  });
}

/* ---------------- links entre notas ---------------- */
function openNoteLinkModal() {
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Escolha a nota para onde o link vai apontar. Clicando no link dentro do texto, a nota abre.</p>' +
    '<input id="m-notelink-search" type="search" placeholder="Buscar nota pelo título…" aria-label="Buscar nota">';
  const list = document.createElement('div'); list.className = 'notelink-list';
  wrap.appendChild(list);
  const draw = () => {
    const q = norm(wrap.querySelector('#m-notelink-search').value.trim());
    list.innerHTML = '';
    activeNotes()
      .filter((x) => x.id !== state.openNoteId && (!q || norm(x.title).includes(q)))
      .slice(0, 40)
      .forEach((x) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn-ghost btn-block'; b.style.textAlign = 'left';
        b.textContent = '🔗 ' + (x.title || 'Sem título');
        b.addEventListener('click', () => {
          closeModal();
          const ed = $('#note-editor'); ed.focus();
          document.execCommand('insertHTML', false,
            '<a href="#nv-note:' + x.id + '" data-note-id="' + x.id + '" class="note-link" contenteditable="false">' +
            esc(x.title || 'Sem título') + '</a>&nbsp;');
          scheduleSave();
        });
        list.appendChild(b);
      });
    if (!list.children.length) list.innerHTML = '<p class="muted">Nenhuma nota encontrada.</p>';
  };
  wrap.querySelector('#m-notelink-search').addEventListener('input', draw);
  draw();
  openModal('Inserir link para outra nota', wrap);
}

/* ---------------- localizar e substituir na nota ---------------- */
const findState = { hits: [], index: -1, query: '' };
function editorTextNodes() {
  const ed = $('#note-editor');
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let node;
  while ((node = walker.nextNode())) nodes.push(node);
  return nodes;
}
function computeFindHits(q) {
  findState.hits = [];
  findState.query = q;
  if (!q) return;
  const needle = q.toLowerCase();
  editorTextNodes().forEach((node) => {
    const hay = node.textContent.toLowerCase();
    let i = hay.indexOf(needle);
    while (i !== -1) {
      findState.hits.push({ node: node, start: i, end: i + needle.length });
      i = hay.indexOf(needle, i + Math.max(needle.length, 1));
    }
  });
}
function paintFindHighlights() {
  try {
    if (!window.CSS || !CSS.highlights || typeof Highlight === 'undefined') return;
    const ranges = findState.hits.map((h) => {
      const r = document.createRange();
      r.setStart(h.node, h.start); r.setEnd(h.node, h.end);
      return r;
    });
    CSS.highlights.set('cv-find', new Highlight(...ranges));
  } catch (e) {}
}
function clearFindHighlights() {
  try { if (window.CSS && CSS.highlights) CSS.highlights.delete('cv-find'); } catch (e) {}
}
function updateFindCount() {
  const el = $('#find-count');
  if (el) el.textContent = findState.query
    ? (findState.hits.length ? (findState.index + 1) + ' de ' + findState.hits.length : 'nenhum resultado')
    : '';
}
function gotoFindHit(index) {
  if (!findState.hits.length) { updateFindCount(); return; }
  findState.index = ((index % findState.hits.length) + findState.hits.length) % findState.hits.length;
  const hit = findState.hits[findState.index];
  const range = document.createRange();
  range.setStart(hit.node, hit.start); range.setEnd(hit.node, hit.end);
  const sel = window.getSelection();
  sel.removeAllRanges(); sel.addRange(range);
  const rect = range.getBoundingClientRect();
  const pane = $('#editor-pane');
  if (pane && rect.height) pane.scrollTop += rect.top - pane.getBoundingClientRect().top - pane.clientHeight / 3;
  updateFindCount();
}
function refreshFind(keepIndex) {
  computeFindHits($('#find-input').value);
  paintFindHighlights();
  if (findState.hits.length) gotoFindHit(keepIndex ? Math.min(findState.index, findState.hits.length - 1) : 0);
  else { findState.index = -1; updateFindCount(); }
}
function openFindBar() {
  if (!state.openNoteId) return;
  $('#find-bar').classList.remove('hidden');
  const input = $('#find-input');
  const sel = String(window.getSelection() || '').trim();
  if (sel && sel.length < 80) input.value = sel;
  input.focus(); input.select();
  refreshFind(false);
}
function closeFindBar() {
  $('#find-bar').classList.add('hidden');
  clearFindHighlights();
  findState.hits = []; findState.index = -1;
}
function replaceCurrent() {
  if (findState.index < 0 || !findState.hits.length) { refreshFind(false); return; }
  const replacement = $('#replace-input').value;
  gotoFindHit(findState.index);
  document.execCommand('insertText', false, replacement);
  scheduleSave();
  refreshFind(true);
}
function replaceAllInNote() {
  const q = $('#find-input').value;
  if (!q) return;
  const replacement = $('#replace-input').value;
  let count = 0;
  editorTextNodes().forEach((node) => {
    const parts = node.textContent.split(q);
    if (parts.length > 1) { count += parts.length - 1; node.textContent = parts.join(replacement); }
  });
  if (count) scheduleSave();
  refreshFind(false);
  toast(count ? count + ' ocorrência(s) substituída(s).' : 'Nada para substituir.');
}

/* ---------------- índice da nota e voltar ao topo ---------------- */
function openTocModal() {
  const ed = $('#note-editor');
  const heads = Array.from(ed.querySelectorAll('h1, h2, h3'));
  const wrap = document.createElement('div');
  if (!heads.length) {
    wrap.innerHTML = '<p class="muted">Esta nota ainda não tem títulos (H1, H2, H3). Use os botões H1/H2/H3 da barra para criar seções.</p>';
  }
  heads.forEach((h) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost btn-block toc-item toc-' + h.tagName.toLowerCase();
    b.textContent = h.textContent.trim() || '(título vazio)';
    b.addEventListener('click', () => {
      closeModal();
      h.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    wrap.appendChild(b);
  });
  openModal('☰ Índice da nota', wrap);
}

/* ---------------- ouvir a nota (voz do aparelho) ---------------- */
let speaking = false;
function toggleSpeak() {
  const btn = $('#btn-speak');
  if (!('speechSynthesis' in window)) { toast('Este aparelho não tem leitura em voz alta.'); return; }
  if (speaking) {
    speechSynthesis.cancel(); speaking = false;
    if (btn) btn.textContent = '🔊 Ouvir';
    return;
  }
  const n = currentNote(); if (!n) return;
  const text = ((n.title ? n.title + '. ' : '') + ($('#note-editor').textContent || '')).trim();
  if (!text) { toast('A nota está vazia.'); return; }
  speechSynthesis.cancel();
  const chunks = text.match(/[^.!?\n]+[.!?\n]*/g) || [text];
  const voice = speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith('pt'));
  speaking = true;
  if (btn) btn.textContent = '⏹️ Parar';
  chunks.forEach((chunk, i) => {
    const u = new SpeechSynthesisUtterance(chunk.trim());
    u.lang = 'pt-BR';
    if (voice) u.voice = voice;
    if (i === chunks.length - 1) u.onend = () => { speaking = false; if (btn) btn.textContent = '🔊 Ouvir'; };
    speechSynthesis.speak(u);
  });
}

/* ---------------- ferramentas de checklist ---------------- */
function checklistItems() {
  return Array.from($('#note-editor').querySelectorAll('ul.checklist > li'));
}
function openChecklistTools() {
  const items = checklistItems();
  const wrap = document.createElement('div');
  if (!items.length) {
    wrap.innerHTML = '<p class="muted">Esta nota ainda não tem lista de tarefas. Use o botão “☑ Tarefas” da barra para criar uma.</p>';
    openModal('☑ Ferramentas de tarefas', wrap);
    return;
  }
  const actions = [
    ['☐ Desmarcar todas', () => items.forEach((li) => {
      const cb = li.querySelector('input[type="checkbox"]');
      if (cb) { cb.checked = false; cb.removeAttribute('checked'); }
      li.classList.remove('done');
    })],
    ['🧹 Remover as concluídas', () => items.forEach((li) => {
      const cb = li.querySelector('input[type="checkbox"]');
      if (cb && cb.checked) li.remove();
    })],
    ['⬇ Mover concluídas para o final', () => {
      const lists = new Set(items.map((li) => li.parentElement));
      lists.forEach((ul) => {
        Array.from(ul.children)
          .filter((li) => { const cb = li.querySelector('input[type="checkbox"]'); return cb && cb.checked; })
          .forEach((li) => ul.appendChild(li));
      });
    }],
    ['☑ Transformar linhas selecionadas em tarefas', () => selectionToChecklist()],
    ['▲ Subir a tarefa do cursor', () => moveCurrentTask(-1)],
    ['▼ Descer a tarefa do cursor', () => moveCurrentTask(1)]
  ];
  actions.forEach(([label, fn]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost btn-block'; b.style.textAlign = 'left';
    b.textContent = label;
    b.addEventListener('click', () => { fn(); closeModal(); scheduleSave(); });
    wrap.appendChild(b);
  });
  openModal('☑ Ferramentas de tarefas', wrap);
}
function selectionToChecklist() {
  const sel = window.getSelection();
  const text = sel ? String(sel) : '';
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lines.length) { toast('Selecione as linhas primeiro.'); return; }
  const html = '<ul class="checklist">' + lines.map((l) =>
    '<li><input type="checkbox"><span>' + esc(l) + '</span></li>').join('') + '</ul><p></p>';
  $('#note-editor').focus();
  document.execCommand('insertHTML', false, html);
}
function moveCurrentTask(dir) {
  const sel = window.getSelection();
  if (!sel || !sel.anchorNode) return;
  const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
  const li = el && el.closest ? el.closest('ul.checklist > li') : null;
  if (!li) { toast('Coloque o cursor numa tarefa primeiro.'); return; }
  const sibling = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
  if (!sibling) return;
  if (dir < 0) li.parentElement.insertBefore(li, sibling);
  else li.parentElement.insertBefore(sibling, li);
}

/* ---------------- blocos, menu "/", emojis ---------------- */
const BLOCK_DEFS = [
  { label: 'Título grande (H1)', html: '<h1></h1>' },
  { label: 'Título (H2)', html: '<h2></h2>' },
  { label: 'Subtítulo (H3)', html: '<h3></h3>' },
  { label: 'Texto normal', html: '<p></p>' },
  { label: 'Lista com marcadores', cmd: 'insertUnorderedList' },
  { label: 'Lista numerada', cmd: 'insertOrderedList' },
  { label: 'Lista de tarefas', html: '<ul class="checklist"><li><input type="checkbox"><span>Nova tarefa</span></li></ul><p></p>' },
  { label: 'Citação', html: '<blockquote></blockquote><p></p>' },
  { label: 'Código', html: '<pre></pre><p></p>' },
  { label: 'Caixa de destaque', html: '<div class="callout">💡 Destaque aqui…</div><p></p>' },
  { label: 'Bloco expansível', html: '<details class="accordion"><summary>Título do bloco</summary><p>Conteúdo escondido…</p></details><p></p>' },
  { label: 'Tabela', action: 'table' },
  { label: 'Linha horizontal', html: '<hr><p></p>' },
  { label: 'Fórmula (KaTeX)', action: 'math' },
  { label: 'Diagrama (Mermaid)', action: 'mermaid' },
  { label: 'Link para outra nota', action: 'noteLink' },
  { label: 'Data e hora de agora', action: 'datetime' }
];
let slashState = { open: false, filter: '' };
function insertBlock(def) {
  const ed = $('#note-editor');
  ed.focus();
  if (def.action === 'table') { document.querySelector('.toolbar button[data-cmd="table"]').click(); return; }
  if (def.action === 'math') { document.querySelector('.toolbar button[data-cmd="math"]').click(); return; }
  if (def.action === 'mermaid') { document.querySelector('.toolbar button[data-cmd="mermaid"]').click(); return; }
  if (def.action === 'noteLink') { openNoteLinkModal(); return; }
  if (def.action === 'datetime') { insertDateTime(); return; }
  if (def.cmd) document.execCommand(def.cmd, false, null);
  else document.execCommand('insertHTML', false, def.html);
  scheduleSave();
}
function insertDateTime() {
  const now = new Date();
  const text = now.toLocaleDateString('pt-BR') + ' ' +
    now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  $('#note-editor').focus();
  document.execCommand('insertText', false, text);
  scheduleSave();
}
function openSlashMenu(filter) {
  const menu = $('#slash-menu'); if (!menu) return;
  slashState = { open: true, filter: filter || '' };
  const q = norm(slashState.filter);
  menu.innerHTML = '';
  BLOCK_DEFS.filter((d) => !q || norm(d.label).includes(q)).forEach((def) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'slash-item'; b.textContent = def.label;
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      closeSlashMenu(true);
      insertBlock(def);
    });
    menu.appendChild(b);
  });
  if (!menu.children.length) { closeSlashMenu(false); return; }
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 260)) + 'px';
    menu.style.top = Math.min(rect.bottom + 6, window.innerHeight - 320) + 'px';
  }
  menu.classList.remove('hidden');
}
function closeSlashMenu(removeSlash) {
  const menu = $('#slash-menu');
  if (menu) menu.classList.add('hidden');
  if (slashState.open && removeSlash) {
    // Apaga o "/" e o filtro digitados antes de inserir o bloco.
    const sel = window.getSelection();
    if (sel && sel.anchorNode && sel.anchorNode.nodeType === 3) {
      const node = sel.anchorNode;
      const upto = node.textContent.slice(0, sel.anchorOffset);
      const m = upto.match(/\/[^\s/]*$/);
      if (m) {
        const range = document.createRange();
        range.setStart(node, sel.anchorOffset - m[0].length);
        range.setEnd(node, sel.anchorOffset);
        sel.removeAllRanges(); sel.addRange(range);
        document.execCommand('delete', false, null);
      }
    }
  }
  slashState = { open: false, filter: '' };
}
const EMOJIS = ['😀','😂','😍','🤔','👍','👏','🙏','💪','🎉','⭐','❤️','🔥','💡','📌','📅','⏰','✅','❌','⚠️','📚','💼','🏠','✈️','💰','🛒','🍎','☕','🌱','📗','🔒','📷','🎵','⚽','🚗','💻','📱','✏️','🧠','👀','🙌'];
function openEmojiPicker() {
  const picker = $('#emoji-picker'); if (!picker) return;
  if (!picker.dataset.built) {
    picker.dataset.built = '1';
    EMOJIS.forEach((emoji) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'emoji-btn'; b.textContent = emoji;
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        picker.classList.add('hidden');
        $('#note-editor').focus();
        document.execCommand('insertText', false, emoji);
        scheduleSave();
      });
      picker.appendChild(b);
    });
  }
  const rect = $('#note-editor').getBoundingClientRect();
  picker.style.left = Math.max(8, Math.min(rect.left + 16, window.innerWidth - 300)) + 'px';
  picker.style.top = Math.min(rect.top + 48, window.innerHeight - 260) + 'px';
  picker.classList.toggle('hidden');
}
/* Botão copiar nos blocos de código (não vai para o HTML salvo: classe no-save). */
function decorateCodeBlocks(root) {
  root.querySelectorAll('pre:not(.mermaid)').forEach((pre) => {
    if (pre.querySelector('.code-copy-btn')) return;
    pre.classList.add('has-copy');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'code-copy-btn no-save'; b.textContent = 'Copiar';
    b.contentEditable = 'false';
    b.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const text = pre.textContent.replace(/Copiar$/, '');
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Código copiado.'));
    });
    pre.appendChild(b);
  });
}

/* Atalhos de escrita: Markdown ao dar espaço, Tab, Ctrl+;, código em linha. */
function editorKeydown(e) {
  const ed = $('#note-editor');
  if (e.ctrlKey && e.key === ';') { e.preventDefault(); insertDateTime(); return; }
  if (e.key === 'Tab') {
    e.preventDefault();
    document.execCommand(e.shiftKey ? 'outdent' : 'indent', false, null);
    scheduleSave();
    return;
  }
  if (slashState.open) {
    if (e.key === 'Escape') { closeSlashMenu(false); return; }
    if (e.key === 'Enter') {
      const first = $('#slash-menu .slash-item');
      if (first) { e.preventDefault(); first.dispatchEvent(new MouseEvent('mousedown')); }
      return;
    }
  }
  if (e.key === ' ' || e.key === 'Enter') {
    const sel = window.getSelection();
    if (!sel || !sel.anchorNode || sel.anchorNode.nodeType !== 3) return;
    const node = sel.anchorNode;
    const before = node.textContent.slice(0, sel.anchorOffset);
    const block = node.parentElement ? node.parentElement.closest('p, div, li, h1, h2, h3, blockquote') : null;
    const blockText = block ? block.textContent : before;
    if (e.key === 'Enter' && blockText.trim() === '---') {
      e.preventDefault();
      block.textContent = '';
      document.execCommand('insertHTML', false, '<hr><p></p>');
      scheduleSave();
      return;
    }
    if (e.key !== ' ') return;
    const m = before.match(/^(#{1,3}|-|\*|1\.|\[ ?\]|>)$/);
    if (m && block && blockText.trim() === m[1]) {
      e.preventDefault();
      block.textContent = '';
      const sel2 = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(block); range.collapse(true);
      sel2.removeAllRanges(); sel2.addRange(range);
      if (m[1].startsWith('#')) document.execCommand('formatBlock', false, 'h' + m[1].length);
      else if (m[1] === '-' || m[1] === '*') document.execCommand('insertUnorderedList', false, null);
      else if (m[1] === '1.') document.execCommand('insertOrderedList', false, null);
      else if (m[1] === '>') document.execCommand('formatBlock', false, 'blockquote');
      else document.execCommand('insertHTML', false, '<ul class="checklist"><li><input type="checkbox"><span></span></li></ul>');
      scheduleSave();
      return;
    }
    // `código` em linha ao fechar a crase e dar espaço.
    const code = before.match(/`([^`]+)`$/);
    if (code) {
      e.preventDefault();
      const range = document.createRange();
      range.setStart(node, sel.anchorOffset - code[0].length);
      range.setEnd(node, sel.anchorOffset);
      sel.removeAllRanges(); sel.addRange(range);
      document.execCommand('insertHTML', false, '<code>' + esc(code[1]) + '</code>&nbsp;');
      scheduleSave();
    }
  }
}
function editorInputExtras() {
  // Menu "/" : barra no início da linha ou depois de espaço.
  const sel = window.getSelection();
  if (sel && sel.anchorNode && sel.anchorNode.nodeType === 3) {
    const upto = sel.anchorNode.textContent.slice(0, sel.anchorOffset);
    const m = upto.match(/(^|\s)\/([^\s/]*)$/);
    if (m) openSlashMenu(m[2]);
    else if (slashState.open) closeSlashMenu(false);
  }
  // Máquina de escrever: mantém a linha do cursor no meio da tela.
  if (prefs.typewriter && sel && sel.rangeCount) {
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    const pane = $('#editor-pane');
    if (pane && rect.height) {
      const target = pane.getBoundingClientRect().top + pane.clientHeight / 2;
      pane.scrollTop += rect.top - target;
    }
  }
  // Rodapé e sugestões acompanham a digitação (sem exagero).
  clearTimeout(editorInputExtras.timer);
  editorInputExtras.timer = setTimeout(() => {
    const n = currentNote();
    if (n) { renderEditorExtras(n); }
  }, 1200);
}

/* ---------------- modo leitura e modo foco + Pomodoro ---------------- */
let readMode = false;
function setReadMode(on) {
  readMode = !!on;
  updateReadModeUi();
}
function updateReadModeUi() {
  const view = $('#view-editor'); if (!view) return;
  view.classList.toggle('read-mode', readMode);
  const ed = $('#note-editor');
  if (ed) ed.contentEditable = readMode ? 'false' : 'true';
  const title = $('#note-title');
  if (title) title.readOnly = readMode;
  const btn = $('#btn-read-mode');
  if (btn) btn.textContent = readMode ? '✏️ Editar' : '✓ Concluir';
}
let focusMode = false;
function setFocusMode(on) {
  focusMode = !!on;
  document.body.classList.toggle('focus-mode', focusMode);
  const bar = $('#pomodoro-bar');
  if (bar) bar.classList.toggle('hidden', !focusMode);
  if (focusMode && !state.openNoteId) toast('Abra uma nota para usar o modo foco.');
}
const pomodoro = { secondsLeft: 25 * 60, timer: null, resting: false };
function pomodoroRender() {
  const el = $('#pomodoro-time'); if (!el) return;
  const m = Math.floor(pomodoro.secondsLeft / 60), s = pomodoro.secondsLeft % 60;
  el.textContent = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') +
    (pomodoro.resting ? ' (descanso)' : '');
  const btn = $('#btn-pomodoro-toggle');
  if (btn) btn.textContent = pomodoro.timer ? 'Pausar' : 'Começar';
}
function pomodoroBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(); const gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.value = 880; gain.gain.value = 0.15;
    osc.start(); osc.stop(ctx.currentTime + 0.6);
  } catch (e) {}
}
function pomodoroToggle() {
  if (pomodoro.timer) {
    clearInterval(pomodoro.timer); pomodoro.timer = null; pomodoroRender(); return;
  }
  pomodoro.timer = setInterval(() => {
    pomodoro.secondsLeft--;
    if (pomodoro.secondsLeft <= 0) {
      pomodoroBeep();
      pomodoro.resting = !pomodoro.resting;
      pomodoro.secondsLeft = (pomodoro.resting ? 5 : 25) * 60;
      toast(pomodoro.resting ? '🍅 Tempo de foco acabou. Descanse 5 minutos.' : '🍅 Descanso acabou. Bora focar de novo?');
    }
    pomodoroRender();
  }, 1000);
  pomodoroRender();
}
function pomodoroReset() {
  clearInterval(pomodoro.timer); pomodoro.timer = null;
  pomodoro.resting = false; pomodoro.secondsLeft = 25 * 60;
  pomodoroRender();
}

/* ---------------- apresentar como slides ---------------- */
const slidesState = { slides: [], index: 0, dark: false };
function openSlides() {
  const n = currentNote(); if (!n) return;
  const div = document.createElement('div');
  div.innerHTML = cleanEditorHtml($('#note-editor'));
  const slides = [];
  let current = { title: n.title || 'Sem título', html: '' };
  Array.from(div.childNodes).forEach((node) => {
    if (node.nodeType === 1 && (node.tagName === 'H1' || node.tagName === 'H2')) {
      if (current.html.trim() || slides.length === 0) slides.push(current);
      current = { title: node.textContent.trim() || 'Sem título', html: '' };
    } else {
      current.html += node.nodeType === 1 ? node.outerHTML : esc(node.textContent);
    }
  });
  slides.push(current);
  slidesState.slides = slides.filter((s) => s.title || s.html.trim());
  slidesState.index = 0;
  $('#slides-overlay').classList.remove('hidden');
  try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); } catch (e) {}
  renderSlide();
}
function renderSlide() {
  const overlay = $('#slides-overlay');
  overlay.classList.toggle('slides-dark', slidesState.dark);
  const slide = slidesState.slides[slidesState.index];
  if (!slide) return;
  $('#slides-body').innerHTML = '<h1>' + esc(slide.title) + '</h1><div class="slide-content">' + slide.html + '</div>';
  $('#slides-count').textContent = 'Slide ' + (slidesState.index + 1) + ' de ' + slidesState.slides.length;
}
function moveSlide(delta) {
  slidesState.index = Math.max(0, Math.min(slidesState.slides.length - 1, slidesState.index + delta));
  renderSlide();
}
function closeSlides() {
  $('#slides-overlay').classList.add('hidden');
  try { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); } catch (e) {}
}

/* ---------------- estatísticas e calendário de prazos ---------------- */
function openStatsModal() {
  const wrap = document.createElement('div');
  const actives = activeNotes();
  const totalWords = actives.reduce((sum, n) => sum + countWords(n.contentText || ''), 0);
  let checkDone = 0, checkTotal = 0;
  actives.forEach((n) => {
    const p = getChecklistProgress(n.contentHtml);
    if (p) { checkDone += p.done; checkTotal += p.total; }
  });
  const rows = [
    ['🗒️ Notas ativas', actives.length],
    ['📚 Cadernos', state.notebooks.length],
    ['🏷️ Etiquetas', allTags().length],
    ['✍️ Palavras no total', totalWords.toLocaleString('pt-BR')],
    ['☑ Tarefas concluídas', checkDone + ' de ' + checkTotal],
    ['⭐ Favoritas', actives.filter((n) => n.isFavorite).length],
    ['🔒 Com senha', actives.filter((n) => n.isLocked).length],
    ['📦 Arquivadas', archivedNotes().length],
    ['🗑️ Na lixeira', trashedNotes().length]
  ];
  wrap.innerHTML = '<div class="stats-grid">' + rows.map(([label, value]) =>
    '<div class="stat-card"><strong>' + esc(String(value)) + '</strong><span>' + esc(label) + '</span></div>').join('') + '</div>' +
    '<h3>📅 Calendário de prazos</h3>';
  const calWrap = document.createElement('div');
  wrap.appendChild(calWrap);
  let cursor = new Date(); cursor.setDate(1);
  const drawCal = () => {
    const year = cursor.getFullYear(), month = cursor.getMonth();
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const byDay = {};
    actives.forEach((n) => {
      const marks = [];
      if (n.dueDate) marks.push(n.dueDate);
      if (n.reminderAt) marks.push(toLocalInputValue(new Date(n.reminderAt)).slice(0, 10));
      marks.forEach((iso) => {
        const d = new Date(iso + 'T12:00:00');
        if (d.getFullYear() === year && d.getMonth() === month) {
          (byDay[d.getDate()] = byDay[d.getDate()] || []).push(n);
        }
      });
    });
    let html = '<div class="cal-head"><button type="button" class="btn-ghost btn-small" data-cal="-1">←</button>' +
      '<strong>' + cursor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) + '</strong>' +
      '<button type="button" class="btn-ghost btn-small" data-cal="1">→</button></div>' +
      '<div class="cal-grid">' + ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d) => '<span class="cal-dow">' + d + '</span>').join('');
    for (let i = 0; i < firstDay; i++) html += '<span></span>';
    const today = new Date();
    for (let day = 1; day <= daysInMonth; day++) {
      const isToday = today.getFullYear() === year && today.getMonth() === month && today.getDate() === day;
      html += '<button type="button" class="cal-day' + (isToday ? ' today' : '') + (byDay[day] ? ' has' : '') +
        '" data-day="' + day + '">' + day + (byDay[day] ? '<i>' + byDay[day].length + '</i>' : '') + '</button>';
    }
    html += '</div><div class="cal-day-notes"></div>';
    calWrap.innerHTML = html;
    calWrap.querySelectorAll('[data-cal]').forEach((b) => b.addEventListener('click', () => {
      cursor.setMonth(cursor.getMonth() + parseInt(b.dataset.cal, 10));
      drawCal();
    }));
    calWrap.querySelectorAll('.cal-day').forEach((b) => b.addEventListener('click', () => {
      const day = parseInt(b.dataset.day, 10);
      const notes = byDay[day] || [];
      const box = calWrap.querySelector('.cal-day-notes');
      box.innerHTML = notes.length ? '' : '<p class="muted">Nenhum prazo neste dia.</p>';
      notes.forEach((n) => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn-ghost btn-block'; btn.style.textAlign = 'left';
        btn.textContent = '⏰ ' + (n.title || 'Sem título');
        btn.addEventListener('click', () => { closeModal(); openNote(n.id); });
        box.appendChild(btn);
      });
    }));
  };
  drawCal();
  openModal('📊 Estatísticas e calendário', wrap, true);
}

/* ---------------- comparar com outra nota ---------------- */
function openCompareModal() {
  const current = currentNote(); if (!current) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = '<label>Comparar com<select id="m-compare-select">' +
    activeNotes().filter((x) => x.id !== current.id)
      .map((x) => '<option value="' + x.id + '">' + esc(x.title || 'Sem título') + '</option>').join('') +
    '</select></label><div class="compare-grid">' +
    '<div class="compare-col"><h3>' + esc(current.title || 'Sem título') + '</h3><div class="compare-body">' +
    cleanEditorHtml($('#note-editor')) + '</div></div>' +
    '<div class="compare-col"><h3 id="m-compare-title"></h3><div class="compare-body" id="m-compare-body"></div></div></div>';
  const draw = () => {
    const other = state.notes.find((x) => x.id === wrap.querySelector('#m-compare-select').value);
    if (!other) return;
    wrap.querySelector('#m-compare-title').textContent = other.title || 'Sem título';
    wrap.querySelector('#m-compare-body').innerHTML = other.isLocked
      ? '<p class="muted">🔒 Nota protegida por senha.</p>' : sanitizeHtml(other.contentHtml || '');
  };
  wrap.querySelector('#m-compare-select').addEventListener('change', draw);
  draw();
  openModal('◫ Comparar notas', wrap, true);
}

/* ---------------- exportações extras ---------------- */
function noteFileName(n, ext) {
  return ((n.title || 'nota').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'nota') + ext;
}
function styledNoteHtml(n, html) {
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8">' +
    '<title>' + esc(n.title || 'Sem título') + ' — Caderno Verde</title>' +
    '<style>body{font-family:Georgia,serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.7;color:#1d2420}' +
    'h1{color:#123528}img{max-width:100%}table{border-collapse:collapse}th,td{border:1px solid #ccc;padding:6px 10px}' +
    'blockquote{border-left:3px solid #00a82d;padding-left:1em;color:#555;font-style:italic}' +
    'pre{background:#f3efe6;padding:1em;border-radius:8px;overflow:auto}.callout{background:#e8f5e9;padding:12px;border-radius:8px}' +
    '.meta{color:#777;font-size:14px}</style></head><body>' +
    '<h1>' + esc(n.title || 'Sem título') + '</h1>' +
    '<p class="meta">Caderno Verde · ' + new Date().toLocaleDateString('pt-BR') +
    (n.tags && n.tags.length ? ' · ' + n.tags.map((t) => '#' + esc(t)).join(' ') : '') + '</p>' +
    html + '</body></html>';
}
async function exportNotesZip(notes, fileName) {
  const usable = notes.filter((n) => !n.isLocked);
  if (!usable.length) { toast('Nenhuma nota exportável (notas com senha ficam de fora).'); return; }
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
    const zip = new window.JSZip();
    const used = {};
    usable.forEach((n) => {
      let name = noteFileName(n, '.md');
      if (used[name]) name = name.replace(/\.md$/, '') + '-' + n.id.slice(0, 4) + '.md';
      used[name] = 1;
      zip.file(name, '# ' + (n.title || 'Sem título') + '\n\n' + htmlToMarkdown(n.contentHtml));
      zip.file(name.replace(/\.md$/, '.html'), styledNoteHtml(n, sanitizeHtml(n.contentHtml || '')));
    });
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadFile(fileName, blob, 'application/zip');
    toast('ZIP baixado com ' + usable.length + ' nota(s).');
  } catch (e) {
    toast('O ZIP precisa de internet para carregar a biblioteca. Tente de novo conectado.');
  }
}
async function exportNotePng() {
  const n = currentNote(); if (!n) return;
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js');
    const holder = document.createElement('div');
    holder.className = 'png-export';
    holder.innerHTML = '<h1>' + esc(n.title || 'Sem título') + '</h1>' + cleanEditorHtml($('#note-editor'));
    document.body.appendChild(holder);
    const canvas = await window.html2canvas(holder, { backgroundColor: '#fffdf8', scale: 2 });
    holder.remove();
    canvas.toBlob((blob) => {
      if (blob) { downloadFile(noteFileName(n, '.png'), blob, 'image/png'); toast('Imagem PNG da nota baixada.'); }
    }, 'image/png');
  } catch (e) {
    toast('A imagem PNG precisa de internet para carregar a biblioteca.');
  }
}
function openExportMenu() {
  const n = currentNote(); if (!n) return;
  const html = cleanEditorHtml($('#note-editor'));
  const wrap = document.createElement('div');
  const actions = [
    ['⬇ Markdown (.md)', () => exportMarkdown({ ...n, contentHtml: html })],
    ['🌐 HTML estilizado (.html)', () => {
      downloadFile(noteFileName(n, '.html'), styledNoteHtml(n, sanitizeHtml(html)), 'text/html;charset=utf-8');
      toast('HTML da nota baixado.');
    }],
    ['🖼 Imagem PNG da nota', () => exportNotePng()],
    ['🖨️ PDF / Imprimir', () => { preparePrint(); window.print(); }],
    ['✉️ Enviar nota por e-mail', () => {
      const subject = encodeURIComponent(n.title || 'Nota do Caderno Verde');
      const body = encodeURIComponent(plainTextOf(html).slice(0, 6000));
      window.location.href = 'mailto:?subject=' + subject + '&body=' + body;
    }],
    ['📋 Copiar com formatação', async () => {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plainTextOf(html)], { type: 'text/plain' })
        })]);
        toast('Nota copiada com formatação.');
      } catch (e) { toast('Este navegador não permite copiar com formatação.'); }
    }],
    ['📋 Copiar texto simples', async () => {
      try { await navigator.clipboard.writeText(plainTextOf(html)); toast('Texto copiado.'); }
      catch (e) { toast('Não foi possível copiar.'); }
    }],
    ['📦 ZIP deste caderno', () => {
      const notes = n.notebookId
        ? activeNotes().filter((x) => x.notebookId === n.notebookId)
        : activeNotes().filter((x) => !x.notebookId);
      const nb = state.notebooks.find((x) => x.id === n.notebookId);
      exportNotesZip(notes, 'caderno-' + ((nb && nb.name) || 'caixa-de-entrada').replace(/[\\/:*?"<>|]/g, '-') + '.zip');
    }]
  ];
  actions.forEach(([label, fn]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost btn-block'; b.style.textAlign = 'left';
    b.textContent = label;
    b.addEventListener('click', () => { closeModal(); fn(); });
    wrap.appendChild(b);
  });
  openModal('⬇ Exportar nota', wrap);
}

/* ---------------- importações extras ---------------- */
function markdownToHtml(md) {
  const lines = String(md || '').split('\n');
  let html = '', inList = null, inCode = false;
  const inline = (t) => esc(t)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const closeList = () => { if (inList) { html += inList === 'check' ? '</ul>' : '</' + inList + '>'; inList = null; } };
  lines.forEach((line) => {
    if (/^```/.test(line)) {
      if (inCode) { html += '</pre>'; inCode = false; } else { closeList(); html += '<pre>'; inCode = true; }
      return;
    }
    if (inCode) { html += esc(line) + '\n'; return; }
    let m;
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) { closeList(); html += '<h' + m[1].length + '>' + inline(m[2]) + '</h' + m[1].length + '>'; }
    else if ((m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/))) {
      if (inList !== 'check') { closeList(); html += '<ul class="checklist">'; inList = 'check'; }
      const done = m[1].toLowerCase() === 'x';
      html += '<li' + (done ? ' class="done"' : '') + '><input type="checkbox"' + (done ? ' checked="checked"' : '') +
        '><span>' + inline(m[2]) + '</span></li>';
    }
    else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      if (inList !== 'ul') { closeList(); html += '<ul>'; inList = 'ul'; }
      html += '<li>' + inline(m[1]) + '</li>';
    }
    else if ((m = line.match(/^\s*\d+\.\s+(.*)$/))) {
      if (inList !== 'ol') { closeList(); html += '<ol>'; inList = 'ol'; }
      html += '<li>' + inline(m[1]) + '</li>';
    }
    else if ((m = line.match(/^>\s?(.*)$/))) { closeList(); html += '<blockquote>' + inline(m[1]) + '</blockquote>'; }
    else if (/^---+$/.test(line.trim())) { closeList(); html += '<hr>'; }
    else if (line.trim()) { closeList(); html += '<p>' + inline(line) + '</p>'; }
  });
  closeList();
  if (inCode) html += '</pre>';
  return html || '<p></p>';
}
async function importFileExtras(file) {
  const name = file.name.toLowerCase();
  if (/\.(md|markdown|txt|html|htm)$/.test(name)) {
    const text = await file.text();
    const baseTitle = file.name.replace(/\.[^.]+$/, '');
    let title = baseTitle, html;
    if (/\.html?$/.test(name)) {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      title = (doc.title || baseTitle).trim() || baseTitle;
      html = sanitizeHtml(doc.body ? doc.body.innerHTML : text);
    } else if (/\.txt$/.test(name)) {
      html = text.split(/\n{2,}/).map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
    } else {
      const h1 = text.match(/^#\s+(.+)$/m);
      if (h1) title = h1[1].trim();
      html = markdownToHtml(text);
    }
    const note = newNote({ title: title.slice(0, 140), contentHtml: html, contentText: plainTextOf(html) });
    renderAll();
    toast('Nota importada: “' + note.title + '”.');
    return true;
  }
  return false;
}
/* ZIP do Obsidian/Notion: .md/.html viram notas, pastas viram cadernos,
 * links [[Título]] viram links internos do Caderno Verde. */
async function importZipNotes(zip) {
  const entries = Object.values(zip.files).filter((f) => !f.dir && /\.(md|markdown|txt|html|htm)$/i.test(f.name));
  if (!entries.length) {
    toast('Este ZIP não tem notas (.md, .txt ou .html) nem é backup do Caderno Verde.');
    return;
  }
  const notebookByFolder = {};
  const created = [];
  for (const entry of entries.slice(0, 300)) {
    const parts = entry.name.split('/');
    const fileName = parts[parts.length - 1];
    const folder = parts.length > 1 ? parts[parts.length - 2] : '';
    let notebookId = null;
    if (folder) {
      if (!notebookByFolder[folder]) {
        const existing = state.notebooks.find((nb) => norm(nb.name) === norm(folder));
        notebookByFolder[folder] = existing ? existing.id : newNotebook(folder.slice(0, 60)).id;
      }
      notebookId = notebookByFolder[folder];
    }
    const text = await entry.async('string');
    const baseTitle = fileName.replace(/\.[^.]+$/, '').replace(/ [0-9a-f]{32}$/i, ''); // Notion põe um código no nome
    let title = baseTitle, html;
    if (/\.html?$/i.test(fileName)) {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      title = ((doc.title || baseTitle).trim() || baseTitle);
      html = sanitizeHtml(doc.body ? doc.body.innerHTML : text);
    } else if (/\.txt$/i.test(fileName)) {
      html = text.split(/\n{2,}/).map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
    } else {
      const h1 = text.match(/^#\s+(.+)$/m);
      if (h1) title = h1[1].trim();
      html = markdownToHtml(text);
    }
    const note = newNote({
      title: title.slice(0, 140), notebookId: notebookId,
      contentHtml: html, contentText: plainTextOf(html)
    });
    created.push(note);
  }
  // Segunda passada: [[Título]] vira link interno clicável.
  const byTitle = {};
  state.notes.forEach((n) => { if (!n.trashedAt) byTitle[norm(n.title)] = n; });
  created.forEach((note) => {
    if (!/\[\[/.test(note.contentHtml)) return;
    const html = note.contentHtml.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (full, target, label) => {
      const dest = byTitle[norm(target.trim())];
      if (!dest) return esc(label || target);
      return '<a href="#nv-note:' + dest.id + '" data-note-id="' + dest.id + '" class="note-link" contenteditable="false">' +
        esc(label || target) + '</a>';
    });
    saveNotePatch({ ...note, contentHtml: html, contentText: plainTextOf(html) });
  });
  renderAll();
  toast(created.length + ' nota(s) importada(s) do ZIP.');
}
async function noteFromClipboard() {
  let text = '';
  try { text = await navigator.clipboard.readText(); } catch (e) {}
  if (!text) text = prompt('Cole o texto da nota aqui:') || '';
  if (!text.trim()) { toast('Área de transferência vazia.'); return; }
  const firstLine = text.trim().split('\n')[0];
  const html = text.split(/\n{2,}/).map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
  const note = newNote({ title: firstLine.slice(0, 80), contentHtml: html, contentText: text });
  openNote(note.id);
  toast('Nota criada da área de transferência.');
}

/* ---------------- modelos pessoais (sincronizam na nuvem) ---------------- */
let personalTemplates = (() => {
  try { return JSON.parse(localStorage.getItem(TEMPLATES_KEY) || '[]'); } catch (e) { return []; }
})();
function savePersonalTemplatesLocal() {
  try { localStorage.setItem(TEMPLATES_KEY, JSON.stringify(personalTemplates)); } catch (e) {}
}
function subscribeTemplates() {
  if (state.mode !== 'cloud' || !db || !state.user) return;
  try {
    const unsub = db.collection('users').doc(state.user.uid).collection('templates')
      .onSnapshot((snap) => {
        personalTemplates = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        savePersonalTemplatesLocal();
        if (state.view === 'home' && !state.openNoteId) renderHome();
      }, (e) => console.warn('Modelos pessoais: usando cópia local.', e && e.code));
    state.unsubscribers.push(unsub);
  } catch (e) { /* sem nuvem: fica só neste aparelho */ }
}
function persistTemplate(tpl) {
  savePersonalTemplatesLocal();
  if (state.mode === 'cloud' && db && state.user) {
    db.collection('users').doc(state.user.uid).collection('templates').doc(tpl.id)
      .set(cleanDoc(tpl)).catch((e) => console.warn('Não foi possível sincronizar o modelo:', e && e.code));
  }
}
function saveAsTemplate() {
  const n = currentNote(); if (!n) return;
  if (n.isLocked) { toast('Nota com senha não pode virar modelo.'); return; }
  if (personalTemplates.length >= 15) { toast('Você já tem 15 modelos pessoais (o limite). Exclua um na tela inicial.'); return; }
  const name = prompt('Nome do modelo:', n.title || 'Meu modelo');
  if (!name || !name.trim()) return;
  const tpl = {
    id: uid(), label: name.trim().slice(0, 60), title: n.title || name.trim(),
    html: cleanEditorHtml($('#note-editor')), tags: [...(n.tags || [])], createdAt: nowIso()
  };
  personalTemplates.push(tpl);
  persistTemplate(tpl);
  toast('Modelo pessoal salvo. Ele aparece na tela inicial.');
}
function renderPersonalTemplates(grid) {
  if (!grid) return;
  personalTemplates.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'template-card personal';
    b.innerHTML = '<strong>' + esc(t.label) + '</strong><span>Modelo pessoal</span>';
    const del = document.createElement('span');
    del.className = 'template-del'; del.textContent = '✕'; del.title = 'Excluir modelo';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!confirm('Excluir o modelo “' + t.label + '”?')) return;
      personalTemplates = personalTemplates.filter((x) => x.id !== t.id);
      savePersonalTemplatesLocal();
      if (state.mode === 'cloud' && db && state.user) {
        db.collection('users').doc(state.user.uid).collection('templates').doc(t.id).delete().catch(() => {});
      }
      renderHome();
    });
    b.appendChild(del);
    b.addEventListener('click', () => {
      const note = newNote({
        title: t.title || t.label, contentHtml: t.html || '<p></p>',
        contentText: plainTextOf(t.html || ''), tags: [...(t.tags || [])]
      });
      openNote(note.id);
      toast('Nota criada a partir do seu modelo.');
    });
    grid.appendChild(b);
  });
}

/* ---------------- impressão com opções ---------------- */
function preparePrint() {
  const n = currentNote();
  const head = $('#print-header');
  if (head && n) {
    head.innerHTML = '<h1>' + esc(n.title || 'Sem título') + '</h1>' +
      (prefs.printDate ? '<p>Impresso em ' + new Date().toLocaleDateString('pt-BR') + ' · Caderno Verde</p>' : '') +
      (prefs.printTags && n.tags && n.tags.length ? '<p>' + n.tags.map((t) => '#' + esc(t)).join(' ') + '</p>' : '');
  }
  document.body.classList.toggle('print-hide-done', !!prefs.printHideDone);
}

/* ---------------- guia de atalhos ---------------- */
function openShortcutsModal() {
  const wrap = document.createElement('div');
  const rows = [
    ['Alt+N', 'Nova nota'],
    ['Alt+B', 'Buscar notas'],
    ['Ctrl+K', 'Paleta de comandos'],
    ['Ctrl+F', 'Localizar e substituir na nota aberta'],
    ['Ctrl+S', 'Salvar agora'],
    ['Ctrl+B / Ctrl+I / Ctrl+U', 'Negrito / itálico / sublinhado'],
    ['Ctrl+Z / Ctrl+Y', 'Desfazer / refazer'],
    ['Ctrl+;', 'Inserir data e hora'],
    ['/ no início da linha', 'Menu de blocos'],
    ['# , ## , ### + espaço', 'Título grande / título / subtítulo'],
    ['- + espaço', 'Lista com marcadores'],
    ['1. + espaço', 'Lista numerada'],
    ['[] + espaço', 'Lista de tarefas'],
    ['> + espaço', 'Citação'],
    ['--- + Enter', 'Linha horizontal'],
    ['`texto` + espaço', 'Código em linha'],
    ['Tab / Shift+Tab', 'Aumentar / diminuir recuo'],
    ['Esc', 'Fechar janelas e menus']
  ];
  wrap.innerHTML = rows.map(([k, v]) =>
    '<div class="modal-row"><span>' + esc(v) + '</span><kbd>' + esc(k) + '</kbd></div>').join('');
  openModal('⌨️ Guia de atalhos', wrap);
}

/* ---------------- segurança no aparelho: digital/rosto (WebAuthn) ---------------- */
function webAuthnData() {
  try { return JSON.parse(localStorage.getItem(WEBAUTHN_KEY) || 'null'); } catch (e) { return null; }
}
function saveWebAuthnData(data) {
  try { localStorage.setItem(WEBAUTHN_KEY, JSON.stringify(data)); } catch (e) {}
}
async function biometricAvailable() {
  try {
    return !!(window.PublicKeyCredential &&
      await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch (e) { return false; }
}
async function registerBiometric() {
  if (!(await biometricAvailable())) {
    toast('Este aparelho/navegador não tem desbloqueio por digital ou rosto.');
    return false;
  }
  try {
    const cred = await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'Caderno Verde' },
        user: {
          id: crypto.getRandomValues(new Uint8Array(16)),
          name: (state.user && state.user.email) || 'caderno-verde',
          displayName: (state.user && state.user.name) || 'Caderno Verde'
        },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        timeout: 60000
      }
    });
    const data = webAuthnData() || {};
    data.credentialId = b64encode(new Uint8Array(cred.rawId));
    if (!data.deviceSecret) data.deviceSecret = b64encode(crypto.getRandomValues(new Uint8Array(32)));
    saveWebAuthnData(data);
    toast('Digital/rosto ativado neste aparelho.');
    refreshBiometricButtons();
    return true;
  } catch (e) {
    toast('Não foi possível ativar a digital/rosto neste aparelho.');
    return false;
  }
}
async function verifyBiometric() {
  const data = webAuthnData();
  if (!data || !data.credentialId) return false;
  try {
    await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: b64decode(data.credentialId) }],
        userVerification: 'required',
        timeout: 60000
      }
    });
    return true;
  } catch (e) { return false; }
}
/* Senha da nota lembrada neste aparelho: guardada criptografada com uma
 * chave do aparelho e só liberada depois da digital/rosto. Protege contra
 * quem pega o aparelho desbloqueado sem a sua digital; não substitui a
 * senha da nota, que continua valendo em qualquer outro aparelho. */
async function rememberNotePassword(noteId, password) {
  const data = webAuthnData();
  if (!data || !data.deviceSecret) return;
  try {
    const enc = await encryptHtml(password, data.deviceSecret);
    data.notePasswords = data.notePasswords || {};
    data.notePasswords[noteId] = enc;
    saveWebAuthnData(data);
  } catch (e) {}
}
async function recallNotePassword(noteId) {
  const data = webAuthnData();
  if (!data || !data.notePasswords || !data.notePasswords[noteId]) return null;
  try { return await decryptHtml(data.notePasswords[noteId], data.deviceSecret); }
  catch (e) { return null; }
}
async function refreshBiometricButtons() {
  const available = await biometricAvailable();
  const data = webAuthnData();
  const pinBtn = $('#btn-pin-biometric');
  if (pinBtn) pinBtn.classList.toggle('hidden', !(available && data && data.credentialId));
  const noteBtn = $('#btn-unlock-biometric');
  const n = currentNote();
  const hasSaved = !!(data && data.notePasswords && n && data.notePasswords[n.id]);
  if (noteBtn) noteBtn.classList.toggle('hidden', !(available && data && data.credentialId && hasSaved));
}

/* Trava automática depois de um tempo parado (se houver PIN). */
let autoLockTimer = null;
function armAutoLock() {
  clearTimeout(autoLockTimer);
  if (!prefs.autoLockMin) return;
  autoLockTimer = setTimeout(() => {
    if (!pinHash()) return;
    if ($('#app').classList.contains('hidden')) return;
    try { sessionStorage.removeItem('cv-pin-unlocked'); } catch (e) {}
    state.pinUnlocked = false;
    if (state.openNoteId) saveOpenNote();
    checkPinGate();
    toast('Caderno travado por inatividade.');
  }, prefs.autoLockMin * 60 * 1000);
}

/* ---------------- configurações: aparência, segurança, impressão ---------------- */
function settingsSection(title) {
  const div = document.createElement('div');
  div.className = 'settings-section';
  div.innerHTML = '<h3>' + esc(title) + '</h3>';
  return div;
}
function appendSettingsExtras(wrap) {
  // Aparência
  const ap = settingsSection('🎨 Aparência');
  ap.innerHTML +=
    '<label>Tema<select id="m-pref-theme">' +
    [['auto', 'Automático (segue o aparelho)'], ['light', 'Claro'], ['dark', 'Escuro'], ['sepia', 'Sépia'], ['contrast', 'Alto contraste']]
      .map(([v, l]) => '<option value="' + v + '"' + (prefs.theme === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
    '<label>Cor de destaque<input id="m-pref-accent" type="color" value="' + esc(prefs.accent || '#00a82d') + '"></label>' +
    '<label>Fonte do editor<select id="m-pref-font">' +
    [['sans', 'Sem serifa (padrão)'], ['serif', 'Com serifa (livro)'], ['mono', 'Monoespaçada']]
      .map(([v, l]) => '<option value="' + v + '"' + (prefs.editorFont === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
    '<label>Tamanho da letra do editor (' + prefs.fontSize + 'px)<input id="m-pref-size" type="range" min="14" max="22" step="0.5" value="' + prefs.fontSize + '"></label>' +
    '<label>Espaçamento de linha<select id="m-pref-line">' +
    [[1.5, 'Justo'], [1.75, 'Normal'], [2, 'Espaçado']]
      .map(([v, l]) => '<option value="' + v + '"' + (Number(prefs.lineHeight) === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
    '<label class="check-row"><input id="m-pref-spell" type="checkbox"' + (prefs.spellcheck ? ' checked' : '') + '> Corretor ortográfico no editor</label>' +
    '<label class="check-row"><input id="m-pref-compact" type="checkbox"' + (prefs.compactToolbar ? ' checked' : '') + '> Barra de formatação compacta</label>' +
    '<label class="check-row"><input id="m-pref-blur" type="checkbox"' + (prefs.privacyBlur ? ' checked' : '') + '> Embaçar os trechos das notas na lista (privacidade)</label>' +
    '<label class="check-row"><input id="m-pref-simple" type="checkbox"' + (prefs.simpleMode ? ' checked' : '') + '> Modo simples (esconde recursos avançados)</label>' +
    '<label class="check-row"><input id="m-pref-typewriter" type="checkbox"' + (prefs.typewriter ? ' checked' : '') + '> Rolagem máquina de escrever (linha do cursor no meio da tela)</label>';
  const applyBtn = document.createElement('button');
  applyBtn.type = 'button'; applyBtn.className = 'btn-primary'; applyBtn.textContent = 'Aplicar aparência';
  applyBtn.addEventListener('click', () => {
    prefs.theme = ap.querySelector('#m-pref-theme').value;
    prefs.accent = ap.querySelector('#m-pref-accent').value;
    prefs.editorFont = ap.querySelector('#m-pref-font').value;
    prefs.fontSize = parseFloat(ap.querySelector('#m-pref-size').value);
    prefs.lineHeight = parseFloat(ap.querySelector('#m-pref-line').value);
    prefs.spellcheck = ap.querySelector('#m-pref-spell').checked;
    prefs.compactToolbar = ap.querySelector('#m-pref-compact').checked;
    prefs.privacyBlur = ap.querySelector('#m-pref-blur').checked;
    prefs.simpleMode = ap.querySelector('#m-pref-simple').checked;
    prefs.typewriter = ap.querySelector('#m-pref-typewriter').checked;
    savePrefs(); applyPrefs(); renderList();
    toast('Aparência aplicada.');
  });
  const resetAccent = document.createElement('button');
  resetAccent.type = 'button'; resetAccent.className = 'btn-ghost'; resetAccent.textContent = 'Voltar à cor verde padrão';
  resetAccent.addEventListener('click', () => {
    prefs.accent = ''; savePrefs(); applyPrefs();
    ap.querySelector('#m-pref-accent').value = '#00a82d';
    toast('Cor padrão restaurada.');
  });
  ap.appendChild(applyBtn); ap.appendChild(resetAccent);
  wrap.appendChild(ap);

  // Segurança no aparelho
  const sec = settingsSection('👆 Segurança neste aparelho');
  const hasBio = !!(webAuthnData() && webAuthnData().credentialId);
  sec.innerHTML += '<p class="muted">Desbloqueie o PIN e as notas com senha usando a digital ou o rosto deste aparelho. ' +
    'A senha da nota continua valendo em qualquer aparelho.</p>' +
    '<label>Travar automaticamente depois de parado<select id="m-pref-autolock">' +
    [[0, 'Nunca'], [5, '5 minutos'], [15, '15 minutos'], [30, '30 minutos']]
      .map(([v, l]) => '<option value="' + v + '"' + (Number(prefs.autoLockMin) === v ? ' selected' : '') + '>' + l + '</option>').join('') +
    '</select></label><p class="muted">A trava automática usa o PIN deste aparelho (ative o PIN acima).</p>';
  const bioBtn = document.createElement('button');
  bioBtn.type = 'button'; bioBtn.className = 'btn-primary';
  bioBtn.textContent = hasBio ? '👆 Digital/rosto já ativado (reativar)' : '👆 Ativar digital / rosto';
  bioBtn.addEventListener('click', async () => { await registerBiometric(); });
  const bioOff = document.createElement('button');
  bioOff.type = 'button'; bioOff.className = 'btn-ghost'; bioOff.textContent = 'Remover digital/rosto deste aparelho';
  bioOff.addEventListener('click', () => {
    try { localStorage.removeItem(WEBAUTHN_KEY); } catch (e) {}
    refreshBiometricButtons();
    toast('Digital/rosto removido deste aparelho.');
  });
  const lockSave = document.createElement('button');
  lockSave.type = 'button'; lockSave.className = 'btn-primary'; lockSave.textContent = 'Salvar trava automática';
  lockSave.addEventListener('click', () => {
    prefs.autoLockMin = parseInt(sec.querySelector('#m-pref-autolock').value, 10);
    savePrefs(); armAutoLock();
    toast(prefs.autoLockMin ? 'Trava automática em ' + prefs.autoLockMin + ' minutos.' : 'Trava automática desligada.');
  });
  sec.appendChild(bioBtn); sec.appendChild(bioOff); sec.appendChild(lockSave);
  wrap.appendChild(sec);

  // Impressão
  const pr = settingsSection('🖨️ Impressão / PDF');
  pr.innerHTML +=
    '<label class="check-row"><input id="m-pref-print-tags" type="checkbox"' + (prefs.printTags ? ' checked' : '') + '> Incluir as etiquetas no topo</label>' +
    '<label class="check-row"><input id="m-pref-print-date" type="checkbox"' + (prefs.printDate ? ' checked' : '') + '> Incluir a data no topo</label>' +
    '<label class="check-row"><input id="m-pref-print-done" type="checkbox"' + (prefs.printHideDone ? ' checked' : '') + '> Esconder tarefas já concluídas</label>';
  const prSave = document.createElement('button');
  prSave.type = 'button'; prSave.className = 'btn-primary'; prSave.textContent = 'Salvar opções de impressão';
  prSave.addEventListener('click', () => {
    prefs.printTags = pr.querySelector('#m-pref-print-tags').checked;
    prefs.printDate = pr.querySelector('#m-pref-print-date').checked;
    prefs.printHideDone = pr.querySelector('#m-pref-print-done').checked;
    savePrefs();
    toast('Opções de impressão salvas.');
  });
  pr.appendChild(prSave);
  wrap.appendChild(pr);
}

/* ---------------- comandos extras da paleta ---------------- */
function extraPaletteCommands() {
  return [
    { kind: 'Ação', label: 'Nota de Hoje', run: () => openDailyNote() },
    { kind: 'Ação', label: 'Ir para Recentes', run: () => goView('recent') },
    { kind: 'Ação', label: 'Ir para Prazos', run: () => goView('deadlines') },
    { kind: 'Ação', label: 'Estatísticas e calendário', run: () => openStatsModal() },
    { kind: 'Ação', label: 'Guia de atalhos', run: () => openShortcutsModal() },
    { kind: 'Ação', label: 'Nova nota da área de transferência', run: () => noteFromClipboard() },
    { kind: 'Ação', label: 'Modo foco', run: () => setFocusMode(true) },
    { kind: 'Ação', label: 'Modo leitura (Concluir/Editar)', run: () => setReadMode(!readMode) },
    { kind: 'Ação', label: 'Localizar na nota (Ctrl+F)', run: () => openFindBar() },
    { kind: 'Ação', label: 'Ouvir a nota', run: () => toggleSpeak() },
    { kind: 'Ação', label: 'Apresentar como slides', run: () => openSlides() }
  ];
}
function closeOverlays() {
  closeFindBar();
  closeSlashMenu(false);
  const picker = $('#emoji-picker'); if (picker) picker.classList.add('hidden');
  if (!$('#slides-overlay').classList.contains('hidden')) closeSlides();
  if (focusMode) setFocusMode(false);
}

/* ---------------- colunas redimensionáveis ---------------- */
function bindResize(handleId, prefKey, min, max, baseEl) {
  const handle = $(handleId); if (!handle) return;
  handle.addEventListener('pointerdown', (e) => {
    if (window.innerWidth <= 900) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = prefs[prefKey];
    const move = (ev) => {
      prefs[prefKey] = Math.max(min, Math.min(max, startW + (ev.clientX - startX)));
      applyPrefs();
    };
    const up = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      savePrefs();
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
  });
}

/* ---------------- ligação dos extras ---------------- */
function initExtras() {
  applyPrefs();
  const on = (id, event, fn) => { const el = $(id); if (el) el.addEventListener(event, fn); };
  on('#btn-daily-note', 'click', openDailyNote);
  on('#btn-stats', 'click', openStatsModal);
  on('#btn-shortcuts', 'click', openShortcutsModal);
  on('#btn-clipboard-note', 'click', noteFromClipboard);
  on('#btn-batch-merge', 'click', batchMerge);
  on('#btn-batch-zip', 'click', () => exportNotesZip(selectedBatchNotes(), 'notas-selecionadas.zip'));
  on('#btn-restore-all', 'click', restoreAllTrash);
  on('#btn-delete-old-trash', 'click', deleteOldTrash);
  on('#btn-advance-due', 'click', advanceDueDate);
  on('#btn-read-mode', 'click', () => setReadMode(!readMode));
  on('#btn-focus', 'click', () => setFocusMode(true));
  on('#btn-focus-exit', 'click', () => setFocusMode(false));
  on('#btn-pomodoro-toggle', 'click', pomodoroToggle);
  on('#btn-pomodoro-reset', 'click', pomodoroReset);
  pomodoroRender();
  on('#btn-find', 'click', openFindBar);
  on('#btn-find-close', 'click', closeFindBar);
  on('#btn-find-next', 'click', () => gotoFindHit(findState.index + 1));
  on('#btn-find-prev', 'click', () => gotoFindHit(findState.index - 1));
  on('#btn-replace-one', 'click', replaceCurrent);
  on('#btn-replace-all', 'click', replaceAllInNote);
  on('#find-input', 'input', () => refreshFind(false));
  on('#find-input', 'keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); gotoFindHit(findState.index + (e.shiftKey ? -1 : 1)); }
    if (e.key === 'Escape') closeFindBar();
  });
  on('#replace-input', 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); replaceCurrent(); } });
  on('#btn-toc', 'click', openTocModal);
  on('#btn-speak', 'click', toggleSpeak);
  on('#btn-slides', 'click', openSlides);
  on('#btn-slides-close', 'click', closeSlides);
  on('#btn-slides-next', 'click', () => moveSlide(1));
  on('#btn-slides-prev', 'click', () => moveSlide(-1));
  on('#btn-slides-theme', 'click', () => { slidesState.dark = !slidesState.dark; renderSlide(); });
  on('#btn-compare', 'click', openCompareModal);
  on('#btn-export-menu', 'click', openExportMenu);
  on('#btn-save-template', 'click', saveAsTemplate);
  on('#btn-list-mode', 'click', () => {
    prefs.listMode = prefs.listMode === 'list' ? 'grid' : prefs.listMode === 'grid' ? 'compact' : 'list';
    savePrefs();
    const b = $('#btn-list-mode');
    if (b) b.textContent = prefs.listMode === 'grid' ? '▦' : prefs.listMode === 'compact' ? '☰' : '▤';
    renderList();
    toast('Lista em modo ' + (prefs.listMode === 'grid' ? 'grade de cartões' : prefs.listMode === 'compact' ? 'compacto (só títulos)' : 'normal') + '.');
  });
  const listModeBtn = $('#btn-list-mode');
  if (listModeBtn) listModeBtn.textContent = prefs.listMode === 'grid' ? '▦' : prefs.listMode === 'compact' ? '☰' : '▤';

  // Editor: atalhos de escrita, links internos, voltar ao topo.
  const ed = $('#note-editor');
  if (ed) {
    ed.addEventListener('keydown', editorKeydown);
    ed.addEventListener('input', editorInputExtras);
    ed.addEventListener('click', (e) => {
      const link = e.target.closest ? e.target.closest('a[data-note-id]') : null;
      if (link) {
        e.preventDefault();
        const target = state.notes.find((x) => x.id === link.dataset.noteId && !x.trashedAt);
        if (target) { saveOpenNote(); openNote(target.id); }
        else toast('Essa nota não existe mais (pode estar na lixeira).');
      }
    });
  }
  const pane = $('#editor-pane');
  if (pane) pane.addEventListener('scroll', () => {
    const top = $('#btn-top');
    if (top) top.classList.toggle('hidden', pane.scrollTop < 400);
  });
  on('#btn-top', 'click', () => { if (pane) pane.scrollTo({ top: 0, behavior: 'smooth' }); });

  // Slides: setas do teclado e toque.
  document.addEventListener('keydown', (e) => {
    if ($('#slides-overlay').classList.contains('hidden')) return;
    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); moveSlide(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); moveSlide(-1); }
  });
  let slideTouchX = null;
  const slidesBody = $('#slides-body');
  if (slidesBody) {
    slidesBody.addEventListener('touchstart', (e) => { slideTouchX = e.touches[0].clientX; }, { passive: true });
    slidesBody.addEventListener('touchend', (e) => {
      if (slideTouchX === null) return;
      const dx = e.changedTouches[0].clientX - slideTouchX;
      slideTouchX = null;
      if (Math.abs(dx) > 50) moveSlide(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  // Digital/rosto: PIN e nota com senha.
  on('#btn-pin-biometric', 'click', async () => {
    if (await verifyBiometric()) {
      state.pinUnlocked = true;
      try { sessionStorage.setItem('cv-pin-unlocked', '1'); } catch (e) {}
      $('#pin-screen').classList.add('hidden');
      $('#app').classList.remove('hidden');
      toast('Caderno desbloqueado com a digital/rosto.');
      armAutoLock();
    } else toast('Digital/rosto não reconhecido. Use o PIN.');
  });
  on('#btn-unlock-biometric', 'click', async () => {
    const n = currentNote(); if (!n) return;
    if (!(await verifyBiometric())) { toast('Digital/rosto não reconhecido. Use a senha da nota.'); return; }
    const pw = await recallNotePassword(n.id);
    if (!pw) { toast('Senha não lembrada neste aparelho. Digite a senha da nota.'); return; }
    try {
      const plain = await decryptHtml(n.contentHtml, pw);
      notePasswords[n.id] = pw; decryptedCache[n.id] = plain;
      renderEditor();
      toast('Nota desbloqueada com a digital/rosto.');
    } catch (e) { toast('Não foi possível desbloquear. Use a senha da nota.'); }
  });
  // Ao desbloquear com senha, oferece lembrar neste aparelho (se a digital estiver ativa).
  const unlockBtn = $('#btn-unlock-note');
  if (unlockBtn) unlockBtn.addEventListener('click', async () => {
    const n = currentNote();
    const pw = $('#lock-password').value;
    setTimeout(async () => {
      if (n && pw && decryptedCache[n.id] !== undefined && webAuthnData() && webAuthnData().credentialId) {
        await rememberNotePassword(n.id, pw);
        refreshBiometricButtons();
      }
    }, 300);
  });
  refreshBiometricButtons();

  // Trava automática: qualquer atividade rearma o relógio.
  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) =>
    document.addEventListener(ev, armAutoLock, { passive: true }));
  armAutoLock();

  bindResize('#resize-sidebar', 'sidebarWidth', 200, 420);
  bindResize('#resize-list', 'listWidth', 240, 560);
}
