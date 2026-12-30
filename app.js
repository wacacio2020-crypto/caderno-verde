/* Caderno Verde — versão independente (estática, sem build)
 * Abre sempre na tela de bloqueio (PIN/biometria). O mesmo PIN vale
 * em todos os aparelhos (sincroniza só o verificador seguro); a
 * digital/rosto é de cada aparelho. O Google serve só para
 * sincronizar (Firestore), depois de desbloquear;
 * localStorage como fallback quando não está.
 * Layout estilo Evernote (3 colunas), PWA, offline, Kanban, versões,
 * notas com senha, importação/exportação, paleta de comandos e blocos ricos.
 * Nenhuma dependência do Muse aqui: só JS puro + Firebase via CDN.
 * As constantes do Firebase vêm de window.CADERNO_VERDE_CONFIG
 * (firebase-config.js) e são lidas aqui com nomes próprios (FB_CONFIG,
 * FB_ALLOWED_HASHES) para não colidir com as do arquivo de configuração.
 */
'use strict';
/* Versão do app: igual ao APP_VERSION do sw.js e ao ?v= do index.html. */
const APP_VERSION = '2026-12-29-6';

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
/* Trecho da nota usando o texto já salvo (contentText): não recalcula do
 * HTML a cada desenho da lista — bem mais rápido com muitas notas. */
function snippetOf(n) {
  if (!n) return '';
  if (n.isLocked) return '🔒 Nota protegida por senha';
  if (n.contentText) return n.contentText.slice(0, 140);
  return snippet(n.contentHtml);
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
/* Grava no localStorage avisando quando não couber (nada de falha silenciosa).
 * O aviso aparece no máximo 1 vez a cada 30 segundos para não virar spam. */
let lastQuotaWarnAt = 0;
let quotaWarnClosed = false;
/* Aviso de espaço cheio: fica na tela até tocar no ✕ (à esquerda). */
function showQuotaWarning(msg) {
  if (quotaWarnClosed) return;
  toast(msg, null, null, 3600000);
  const t = $('#toast'); if (!t) return;
  const x = document.createElement('button');
  x.type = 'button'; x.textContent = '✕'; x.title = 'Fechar';
  x.setAttribute('aria-label', 'Fechar aviso');
  x.style.cssText = 'order:-1;flex:none;background:transparent;border:0;color:inherit;font-size:20px;cursor:pointer;padding:2px 6px;pointer-events:auto';
  x.addEventListener('click', () => { quotaWarnClosed = true; clearTimeout(toastTimer); t.classList.add('hidden'); });
  t.style.pointerEvents = 'auto';
  t.prepend(x);
}
/* Chaves grandes que moram na gaveta maior (IndexedDB, ver store.js). */
const GAVETA_KEYS = ['caderno-verde-local-v1', 'caderno-verde-versions-v1',
  'caderno-verde-draft-v1', 'caderno-verde-templates-v1', 'caderno-verde-scratchpad-v1'];
window.__gavetaStoreError = function () {
  showQuotaWarning('⚠️ Não coube salvar neste aparelho (armazenamento cheio). ' +
    'Faça um backup e libere espaço — o que você digitou pode se perder ao fechar.');
};
function safeSetItem(key, value, what) {
  if (window.CvStore && GAVETA_KEYS.includes(key)) {
    try { CvStore.set(key, value); quotaWarnClosed = false; return true; }
    catch (e) { console.error('Não foi possível gravar ' + (what || key) + ':', e); return false; }
  }
  try {
    localStorage.setItem(key, value);
    quotaWarnClosed = false;
    return true;
  } catch (e) {
    console.error('Não foi possível gravar ' + (what || key) + ':', e);
    if (Date.now() - lastQuotaWarnAt > 30000) {
      lastQuotaWarnAt = Date.now();
      if (window.CvStore && CvStore.usingIdb && CvStore.hasOldCopy()) {
        showQuotaWarning('⚠️ Suas notas já estão na gaveta maior, mas a cópia antiga ainda ocupa o espaço dividido. ' +
          'Confira as notas e toque em “Apagar cópia antiga e liberar espaço” nas Configurações.');
      } else {
        showQuotaWarning('⚠️ Não coube salvar ' + (what || 'os dados') + ' neste aparelho (armazenamento cheio). ' +
          'Faça um backup e libere espaço — o que você digitou pode se perder ao fechar.');
      }
    }
    return false;
  }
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


/* Conta dona: guardada só como impressão digital (SHA-256), sem o e-mail
 * escrito no código público (privacidade, 2026-12-29). Mesmo padrão do
 * Meu Caderno/Anotaí: compara a impressão do e-mail que entrou. */
function sha256Hex(text) {
  var K = [], H = [], n = 2, found = 0, i, j;
  function frac(x) { return ((x - Math.floor(x)) * 4294967296) | 0; }
  while (found < 64) {
    for (i = 2; i * i <= n; i++) if (n % i === 0) break;
    if (i * i > n) {
      if (found < 8) H[found] = frac(Math.pow(n, 1 / 2));
      K[found++] = frac(Math.pow(n, 1 / 3));
    }
    n++;
  }
  var bytes = Array.from(new TextEncoder().encode(text)), bits = bytes.length * 8;
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (i = 7; i >= 0; i--) bytes.push(Math.floor(bits / Math.pow(2, i * 8)) % 256);
  function rot(x, r) { return (x >>> r) | (x << (32 - r)); }
  for (var o = 0; o < bytes.length; o += 64) {
    var w = [], v = H.slice();
    for (i = 0; i < 64; i++) {
      j = o + i * 4;
      w[i] = i < 16
        ? (bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]
        : (w[i - 16] + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3)) +
           w[i - 7] + (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10))) | 0;
      var t1 = (v[7] + (rot(v[4], 6) ^ rot(v[4], 11) ^ rot(v[4], 25)) + ((v[4] & v[5]) ^ (~v[4] & v[6])) + K[i] + w[i]) | 0;
      var t2 = ((rot(v[0], 2) ^ rot(v[0], 13) ^ rot(v[0], 22)) + ((v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]))) | 0;
      v.pop(); v.unshift((t1 + t2) | 0); v[4] = (v[4] + t1) | 0;
    }
    for (i = 0; i < 8; i++) H[i] = (H[i] + v[i]) | 0;
  }
  return H.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
}

const CFG = (window.CADERNO_VERDE_CONFIG || {});
const FB_CONFIG = CFG.FIREBASE_CONFIG || {};
/* Impressões digitais das contas autorizadas. ALLOWED_EMAILS (formato
 * antigo, usado só pelo server.js via variável de ambiente) é convertido
 * para impressão na hora, sem guardar o endereço. */
const FB_ALLOWED_HASHES = (CFG.ALLOWED_EMAIL_HASHES || []).map((h) => String(h).toLowerCase())
  .concat((CFG.ALLOWED_EMAILS || []).map((e) => sha256Hex(String(e).trim().toLowerCase())));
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
  { id: 'diario', label: 'Diário', desc: 'Um registro do dia', title: 'Diário — {{data}}',
    html: '<p><strong>{{dia da semana}}, {{data}} — {{hora}}</strong></p><p>Hoje…</p>' },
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
/* Estado do editor para nunca perder texto:
 * - dirty: há digitação ainda não salva;
 * - baseUpdatedAt: updatedAt da nota quando abrimos/salvamos por último
 *   (se chegar da nuvem um updatedAt diferente enquanto digita, é conflito);
 * - conflict: versão que chegou de outro aparelho, esperando a escolha. */
const editorState = { noteId: null, dirty: false, baseUpdatedAt: null, conflict: null, saving: false, saveQueued: false };
const DRAFT_KEY = 'caderno-verde-draft-v1';
let draftTimer = null;
/* Rascunho de emergência: cópia do que está no editor, neste aparelho.
 * Se a aba fechar no meio da digitação, ao reabrir a nota o texto volta.
 * Nota com senha nunca entra aqui em texto legível. */
function writeDraft() {
  const n = currentNote();
  if (!n || n.isLocked) return;
  const ed = $('#note-editor');
  if (!ed || $('#editor-body').classList.contains('hidden')) return;
  safeSetItem(DRAFT_KEY, JSON.stringify({
    noteId: n.id, title: $('#note-title').value, html: cleanEditorHtml(ed),
    notebookId: $('#note-notebook').value || null,
    priority: $('#note-priority').value || null,
    dueDate: $('#note-due').value || null,
    recurrence: $('#note-recurrence').value || null,
    wordGoal: $('#note-goal').value || null,
    reminderAt: $('#note-reminder').value || null,
    baseUpdatedAt: n.updatedAt || null,
    at: nowIso()
  }), 'o rascunho de emergência');
}
function readDraft() {
  try { return JSON.parse(CvStore.get(DRAFT_KEY) || 'null'); } catch (e) { return null; }
}
function clearDraft(noteId) {
  const d = readDraft();
  if (d && (!noteId || d.noteId === noteId)) {
    try { CvStore.remove(DRAFT_KEY); } catch (e) {}
  }
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return { backupDays: [2, 5], backupReminder: true, lastBackupAt: null, autoBackupEnabled: true, autoBackupDays: 7, trashAutoDelete: false, backupEncrypted: false };
}
function saveSettings() {
  safeSetItem(SETTINGS_KEY, JSON.stringify(state.settings), 'as configurações');
}
state.settings = Object.assign({ backupDays: [2, 5], backupReminder: true, lastBackupAt: null, autoBackupEnabled: true, autoBackupDays: 7, trashAutoDelete: false, backupEncrypted: false }, loadSettings());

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

/* ---------------- PIN do app (o mesmo em todos os aparelhos) ----------------
 * Guardado com PBKDF2 (120 mil voltas) + salt aleatório: mesmo que alguém
 * pegue o valor guardado, testar PINs um a um fica bem mais lento.
 * Formato novo: JSON {v:2, salt, hash, iterations}. O formato antigo
 * (SHA-256 puro em hexadecimal) continua sendo aceito e é migrado
 * automaticamente no primeiro desbloqueio certo. */
async function hashPin(pin) {
  const data = new TextEncoder().encode('caderno-verde-pin:' + pin);
  if (crypto && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0; for (let i = 0; i < data.length; i++) h = ((h << 5) - h + data[i]) | 0;
  return 'fallback-' + String(h);
}
async function makePinRecord(pin) {
  if (!(crypto && crypto.subtle)) return hashPin(pin);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 120000;
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt, iterations: iterations, hash: 'SHA-256' }, baseKey, 256);
  return JSON.stringify({ v: 2, salt: b64encode(salt), hash: b64encode(new Uint8Array(bits)), iterations: iterations });
}
async function verifyPin(pin, stored) {
  if (!stored) return false;
  if (stored.charAt(0) === '{') {
    try {
      const rec = JSON.parse(stored);
      const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: b64decode(rec.salt), iterations: rec.iterations || 120000, hash: 'SHA-256' }, baseKey, 256);
      return b64encode(new Uint8Array(bits)) === rec.hash;
    } catch (e) { return false; }
  }
  // Formato antigo: confere e migra para o formato novo.
  const ok = (await hashPin(pin)) === stored;
  if (ok) { try { safeSetItem(PIN_KEY, await makePinRecord(pin), 'o PIN'); } catch (e) {} }
  return ok;
}
function pinHash() {
  try { return localStorage.getItem(PIN_KEY) || ''; } catch (e) { return ''; }
}

/* ---------------- PIN sincronizado + aparelhos com biometria ----------------
 * O mesmo PIN vale em todos os aparelhos: na nuvem vai só o verificador
 * seguro (sal + PBKDF2, o mesmo formato guardado aqui), nunca o PIN em
 * si, no documento meta/security do próprio usuário. Trocar num aparelho
 * atualiza os outros ao sincronizar; offline vale o último conhecido.
 * A digital/rosto é de cada aparelho e NÃO viaja: o que sincroniza é a
 * lista de aparelhos (nome, biometria ativa ou não, datas), para dar
 * para desligar a digital de um aparelho perdido a partir de outro. */
const PIN_META_KEY = 'caderno-verde-pin-meta-v1';
const PIN_PREV_KEY = 'caderno-verde-pin-prev-v1';
const DEVICE_KEY = 'caderno-verde-device-v1';
const SECURITY_CACHE_KEY = 'caderno-verde-security-cache-v1';
let securityCloudChecked = false;   // já ouvimos a nuvem nesta abertura?
let securityUnsub = null;
let securityUnsubUid = null;
let pinPublishInFlight = 0;         // carimbo da publicação em andamento
let offerBiometricAfterUnlock = false; // aparelho novo: oferecer a digital
let lockBiometricNewDevice = false;    // texto do passo da biometria
function pinMeta() {
  try {
    const m = JSON.parse(localStorage.getItem(PIN_META_KEY) || 'null');
    if (m && typeof m === 'object') return m;
  } catch (e) {}
  return { updatedAtMs: 0, updatedBy: '', everSynced: false, pending: false, baseUpdatedAtMs: 0, changedElsewhereAtMs: 0 };
}
function savePinMeta(m) {
  try { localStorage.setItem(PIN_META_KEY, JSON.stringify(m)); } catch (e) {}
}
function securityCache() {
  try {
    const c = JSON.parse(localStorage.getItem(SECURITY_CACHE_KEY) || 'null');
    if (c && typeof c === 'object') return c;
  } catch (e) {}
  return { pinUpdatedAtMs: 0, pinUpdatedBy: '', devices: {} };
}
function saveSecurityCache(c) {
  try { localStorage.setItem(SECURITY_CACHE_KEY, JSON.stringify(c)); } catch (e) {}
}
function deviceNameGuess() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (/Android/i.test(ua)) return 'Celular Android';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Windows/i.test(ua)) return 'Computador Windows';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Computador Mac';
  if (/Linux/i.test(ua)) return 'Computador Linux';
  return 'Este aparelho';
}
function thisDevice() {
  try {
    const d = JSON.parse(localStorage.getItem(DEVICE_KEY) || 'null');
    if (d && d.id) return d;
  } catch (e) {}
  const d = { id: uid(), name: deviceNameGuess() };
  try { localStorage.setItem(DEVICE_KEY, JSON.stringify(d)); } catch (e) {}
  return d;
}
function saveThisDevice(d) {
  try { localStorage.setItem(DEVICE_KEY, JSON.stringify(d)); } catch (e) {}
}
/* Digital ativa NESTE aparelho (cadastrada e não desligada). */
function biometricActiveHere() {
  const data = (typeof webAuthnData === 'function') ? webAuthnData() : null;
  return !!(data && data.credentialId && !data.disabled);
}
function securityDocRef() {
  if (state.mode !== 'cloud' || !db || !state.user || !state.user.uid) return null;
  return db.collection('users').doc(state.user.uid).collection('meta').doc('security');
}
function ownDeviceEntry(biometric, atMs) {
  const dev = thisDevice();
  const entry = {
    name: dev.name || deviceNameGuess(),
    biometric: !!biometric,
    updatedAt: new Date(atMs || Date.now()).toISOString(),
    updatedAtMs: atMs || Date.now(),
    lastSeenAt: nowIso()
  };
  if (biometric) entry.biometricAt = entry.updatedAt;
  return entry;
}
/* Decisão pura da sincronização do PIN (testável sem nuvem):
 * - sem PIN na nuvem e com PIN aqui: publicar o daqui;
 * - sem PIN aqui e com PIN na nuvem: adotar o da conta (aparelho novo);
 * - iguais: marcar sincronizado;
 * - diferentes e este aparelho nunca sincronizou: vale o da conta
 *   (não criar PIN diferente num aparelho novo já conectado);
 * - diferentes e já sincronizou: vale o mais recente (conflito de
 *   troca simultânea/offline resolve pelo carimbo mais novo). */
function decidePinSync(local, cloud) {
  const hasLocal = !!(local && local.record);
  const hasCloud = !!(cloud && cloud.record);
  if (!hasLocal && !hasCloud) return { action: 'none' };
  if (hasLocal && !hasCloud) return { action: 'publish-local' };
  if (!hasLocal && hasCloud) return { action: 'adopt-cloud', reason: 'new-device' };
  if (local.record === cloud.record) return { action: 'mark-synced' };
  if (!local.everSynced) return { action: 'adopt-cloud', reason: 'never-synced' };
  const lt = local.updatedAtMs || 0;
  const ct = cloud.updatedAtMs || 0;
  if (ct > lt) return { action: 'adopt-cloud', reason: local.pending ? 'conflict-cloud-newer' : 'cloud-newer' };
  if (lt > ct) return { action: 'push-local', reason: ct > (local.baseUpdatedAtMs || 0) ? 'conflict-local-newer' : 'local-newer' };
  // Mesmo carimbo, registros diferentes: desempate estável pelo aparelho.
  return String(cloud.updatedBy || '') > String(local.updatedBy || '')
    ? { action: 'adopt-cloud', reason: 'tie-cloud' }
    : { action: 'push-local', reason: 'tie-local' };
}
function publishPinToCloud() {
  const ref = securityDocRef();
  const record = pinHash();
  if (!ref || !record) return Promise.resolve(false);
  const meta = pinMeta();
  const ts = meta.updatedAtMs || Date.now();
  if (pinPublishInFlight === ts) return Promise.resolve(false);
  pinPublishInFlight = ts;
  const dev = thisDevice();
  const payload = {
    pinRecord: record,
    pinUpdatedAt: new Date(ts).toISOString(),
    pinUpdatedAtMs: ts,
    pinUpdatedBy: meta.updatedBy || dev.id,
    updatedAt: nowIso(),
    devices: {}
  };
  payload.devices[dev.id] = ownDeviceEntry(biometricActiveHere(), ts);
  return ref.set(payload, { merge: true }).then(() => {
    if (pinPublishInFlight === ts) pinPublishInFlight = 0;
    const m = pinMeta();
    if ((m.updatedAtMs || 0) === ts) {
      m.everSynced = true; m.pending = false; m.baseUpdatedAtMs = ts;
      savePinMeta(m);
    }
    return true;
  }).catch((e) => {
    if (pinPublishInFlight === ts) pinPublishInFlight = 0;
    console.warn('PIN ainda não sincronizou:', e && e.code ? e.code : e);
    return false;
  });
}
/* Trocar/criar o PIN: vale já neste aparelho e vai para os outros ao
 * sincronizar (agora, se estiver conectado; depois, quando conectar). */
async function setPinEverywhere(pin) {
  const prev = pinHash();
  const record = await makePinRecord(pin);
  if (!safeSetItem(PIN_KEY, record, 'o PIN')) return false;
  if (prev && prev !== record) {
    try { localStorage.setItem(PIN_PREV_KEY, prev); } catch (e) {}
  }
  const meta = pinMeta();
  meta.updatedAtMs = Date.now();
  meta.updatedBy = thisDevice().id;
  meta.pending = true;
  meta.changedElsewhereAtMs = 0;
  savePinMeta(meta);
  publishPinToCloud();
  return true;
}
function publishDeviceState(biometric) {
  const dev = thisDevice();
  const cache = securityCache();
  cache.devices = cache.devices || {};
  cache.devices[dev.id] = ownDeviceEntry(biometric, Date.now());
  saveSecurityCache(cache);
  const ref = securityDocRef();
  if (!ref) return Promise.resolve(false);
  const payload = { updatedAt: nowIso(), devices: {} };
  payload.devices[dev.id] = cache.devices[dev.id];
  return ref.set(payload, { merge: true }).then(() => true).catch((e) => {
    console.warn('Aparelho ainda não sincronizou:', e && e.code ? e.code : e);
    return false;
  });
}
/* Desligar a digital deste aparelho (aqui ou a pedido de outro aparelho).
 * O cadastro fica guardado mas recusado; reativar pede a digital de novo. */
function disableBiometricHere(fromOtherDevice) {
  const data = (typeof webAuthnData === 'function') ? webAuthnData() : null;
  if (!data || !data.credentialId || data.disabled) return false;
  data.disabled = true;
  data.bioStateAt = Date.now();
  if (typeof saveWebAuthnData === 'function') saveWebAuthnData(data);
  try { prfSecretMemory = null; } catch (e) {}
  if (typeof refreshBiometricButtons === 'function') refreshBiometricButtons();
  if (fromOtherDevice) {
    if (state.pinUnlocked) toast('👆 A digital/rosto deste aparelho foi desligada em outro aparelho. Para abrir, use o PIN.');
    else setLockError('A digital/rosto deste aparelho foi desligada em outro aparelho. Entre com o PIN.');
  }
  return true;
}
function removeBiometricHere() {
  const data = (typeof webAuthnData === 'function') ? webAuthnData() : null;
  if (data) {
    delete data.credentialId;
    data.disabled = false;
    data.prf = false;
    delete data.prfSalt;
    data.notePasswords = {};
    data.bioStateAt = Date.now();
    if (typeof saveWebAuthnData === 'function') saveWebAuthnData(data);
  }
  try { prfSecretMemory = null; } catch (e) {}
  if (typeof refreshBiometricButtons === 'function') refreshBiometricButtons();
  publishDeviceState(false);
}
/* Desligar a digital de OUTRO aparelho a partir daqui: ele para de
 * aceitar aquela digital na próxima sincronização dele. */
async function disableDeviceBiometric(deviceId) {
  const cache = securityCache();
  const entry = (cache.devices || {})[deviceId];
  if (!entry) return false;
  if (deviceId === thisDevice().id) {
    disableBiometricHere(false);
    await publishDeviceState(false);
    return true;
  }
  entry.biometric = false;
  entry.updatedAt = nowIso();
  entry.updatedAtMs = Date.now();
  entry.disabledAt = entry.updatedAt;
  entry.disabledBy = thisDevice().id;
  cache.devices[deviceId] = entry;
  saveSecurityCache(cache);
  const ref = securityDocRef();
  if (!ref) return false;
  const payload = { updatedAt: nowIso(), devices: {} };
  payload.devices[deviceId] = entry;
  try {
    await ref.set(payload, { merge: true });
    return true;
  } catch (e) {
    console.warn('Não foi possível desligar a digital do outro aparelho:', e && e.code ? e.code : e);
    return false;
  }
}
function adoptCloudPin(cloud, reason) {
  const prev = pinHash();
  const hadLocal = !!prev;
  const wasUnlocked = !!state.pinUnlocked;
  const metaBefore = pinMeta();
  if (prev && prev !== cloud.record) {
    try { localStorage.setItem(PIN_PREV_KEY, prev); } catch (e) {}
  }
  safeSetItem(PIN_KEY, cloud.record, 'o PIN');
  const meta = pinMeta();
  meta.updatedAtMs = cloud.updatedAtMs || Date.now();
  meta.updatedBy = cloud.updatedBy || '';
  meta.everSynced = true;
  meta.pending = false;
  meta.baseUpdatedAtMs = meta.updatedAtMs;
  meta.changedElsewhereAtMs = hadLocal ? meta.updatedAtMs : 0;
  savePinMeta(meta);
  savePinAttempts({ count: 0, until: 0 });
  if (!hadLocal) offerBiometricAfterUnlock = true;
  const when = fmtDateTime(new Date(meta.updatedAtMs).toISOString());
  if (!hadLocal) {
    // Aparelho novo já conectado: pede o PIN existente da conta.
    if (!wasUnlocked) {
      showLockScreen();
      setLockError('Este aparelho é novo por aqui: digite o PIN da sua conta, o mesmo dos outros aparelhos.');
    }
  } else if (reason === 'never-synced' && wasUnlocked) {
    // Criou um PIN diferente antes de conectar e já havia um na conta:
    // vale o da conta; pede ele agora para confirmar que é o dono.
    lockAppNow('Já havia um PIN na sua conta: ele passou a valer neste aparelho. Digite esse PIN para entrar.');
  } else if (wasUnlocked) {
    toast('🔐 O PIN foi trocado em outro aparelho (' + when + ') e já vale aqui também. Na próxima abertura, use o PIN novo.');
  } else {
    showLockScreen();
    setLockError('O PIN foi trocado em outro aparelho (' + when + '). Digite o PIN novo para entrar.');
  }
  return metaBefore;
}
function applyCloudSecurity(data) {
  securityCloudChecked = true;
  const cloud = data && data.pinRecord
    ? { record: data.pinRecord, updatedAtMs: data.pinUpdatedAtMs || Date.parse(data.pinUpdatedAt || '') || 0, updatedBy: data.pinUpdatedBy || '' }
    : null;
  const cache = securityCache();
  if (data && data.devices && typeof data.devices === 'object') cache.devices = data.devices;
  if (cloud) { cache.pinUpdatedAtMs = cloud.updatedAtMs; cache.pinUpdatedBy = cloud.updatedBy; }
  saveSecurityCache(cache);

  // Aparelhos: se desligaram a digital DESTE aparelho em outro lugar,
  // ela para de valer aqui; se o estado daqui é mais novo, publica.
  const dev = thisDevice();
  const ownRemote = (cache.devices || {})[dev.id];
  const bioData = (typeof webAuthnData === 'function') ? webAuthnData() : null;
  const localBioAt = (bioData && bioData.bioStateAt) || 0;
  if (ownRemote && ownRemote.biometric === false && biometricActiveHere() &&
      (ownRemote.updatedAtMs || 0) >= localBioAt) {
    disableBiometricHere(true);
  } else if (!ownRemote || ownRemote.name !== dev.name ||
      !!ownRemote.biometric !== biometricActiveHere()) {
    if (!ownRemote || localBioAt >= (ownRemote.updatedAtMs || 0) || ownRemote.name !== dev.name) {
      publishDeviceState(biometricActiveHere());
    }
  }

  // PIN: recuperar identidade em andamento não é atropelado pela nuvem.
  if (typeof lockSetupRecovery !== 'undefined' && lockSetupRecovery) {
    refreshSecuritySettings();
    return;
  }
  const meta = pinMeta();
  const decision = decidePinSync(
    { record: pinHash(), updatedAtMs: meta.updatedAtMs, updatedBy: meta.updatedBy, everSynced: meta.everSynced, pending: meta.pending, baseUpdatedAtMs: meta.baseUpdatedAtMs },
    cloud);
  if (decision.action === 'adopt-cloud') {
    adoptCloudPin(cloud, decision.reason);
  } else if (decision.action === 'publish-local' || decision.action === 'push-local') {
    if (decision.reason === 'conflict-local-newer' && state.pinUnlocked) {
      toast('🔐 O PIN tinha sido trocado em dois aparelhos: valeu a troca mais recente, a deste aparelho.');
    }
    if (!meta.updatedAtMs) { meta.updatedAtMs = Date.now(); meta.updatedBy = dev.id; savePinMeta(meta); }
    publishPinToCloud();
  } else if (decision.action === 'mark-synced') {
    meta.everSynced = true;
    meta.baseUpdatedAtMs = cloud.updatedAtMs || meta.baseUpdatedAtMs;
    if (!meta.updatedAtMs) meta.updatedAtMs = cloud.updatedAtMs || 0;
    if ((meta.updatedAtMs || 0) <= (cloud.updatedAtMs || 0)) meta.pending = false;
    savePinMeta(meta);
  }
  if (!state.pinUnlocked && typeof updateLockScreen === 'function') updateLockScreen();
  refreshSecuritySettings();
}
function subscribeSecurityCloud() {
  const ref = securityDocRef();
  if (!ref) return;
  if (securityUnsub && securityUnsubUid === state.user.uid) return;
  if (securityUnsub) { try { securityUnsub(); } catch (e) {} securityUnsub = null; }
  securityUnsubUid = state.user.uid;
  try {
    securityUnsub = ref.onSnapshot((doc) => {
      applyCloudSecurity(doc.exists ? (doc.data() || {}) : null);
    }, (e) => {
      // Sem ouvir a nuvem, não trava o dono: vale o PIN conhecido aqui.
      securityCloudChecked = true;
      console.warn('Segurança na nuvem indisponível:', e && e.code ? e.code : e);
      if (!state.pinUnlocked && typeof updateLockScreen === 'function') updateLockScreen();
    });
    state.unsubscribers.push(() => {
      if (securityUnsub) { try { securityUnsub(); } catch (e) {} securityUnsub = null; securityUnsubUid = null; }
    });
  } catch (e) { securityCloudChecked = true; }
}
function pinSyncStatusText() {
  if (!pinHash()) return 'Sem PIN neste aparelho ainda.';
  const meta = pinMeta();
  const when = meta.updatedAtMs ? ' Última troca: ' + fmtDateTime(new Date(meta.updatedAtMs).toISOString()) + '.' : '';
  if (meta.pending && state.mode === 'cloud') return '☁️ PIN sincronizando com os outros aparelhos…' + when;
  if (meta.pending && meta.everSynced) return '☁️ PIN trocado neste aparelho, aguardando conectar para ir aos outros.' + when;
  if (meta.everSynced) return '☁️ PIN sincronizado: o mesmo PIN vale em todos os aparelhos.' + when;
  return '💾 PIN só neste aparelho por enquanto. Conecte o Google para sincronizar e ele passa a valer em todos.' + when;
}
function securityDevicesList() {
  const cache = securityCache();
  const devices = { ...(cache.devices || {}) };
  const dev = thisDevice();
  if (!devices[dev.id]) devices[dev.id] = ownDeviceEntry(biometricActiveHere(), Date.now());
  return Object.keys(devices).map((id) => ({ id: id, ...devices[id] }))
    .sort((a, b) => (b.biometric === a.biometric)
      ? String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR')
      : (a.biometric ? -1 : 1));
}
function renderSecurityDevices(container) {
  if (!container) return;
  const dev = thisDevice();
  const list = securityDevicesList();
  container.innerHTML = '';
  const intro = document.createElement('p');
  intro.className = 'muted';
  intro.textContent = 'A digital/rosto é de cada aparelho e não vai de um para o outro: cada um ativa a sua. ' +
    'Aqui você vê quais aparelhos têm a digital ativa e pode desligar a de um aparelho perdido — ' +
    'ele para de aceitar aquela digital na próxima sincronização.';
  container.appendChild(intro);
  if (!list.some((d) => d.biometric)) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Nenhum aparelho com digital/rosto ativo ainda.';
    container.appendChild(p);
  }
  list.forEach((d) => {
    const row = document.createElement('div');
    row.className = 'modal-row';
    const label = document.createElement('span');
    const when = d.biometric && (d.biometricAt || d.updatedAt)
      ? ' desde ' + fmtDateTime(d.biometricAt || d.updatedAt)
      : (!d.biometric && d.disabledAt ? ' (desligada em ' + fmtDateTime(d.disabledAt) + ')' : '');
    label.textContent = (d.biometric ? '👆 ' : '📱 ') + (d.name || 'Aparelho') +
      (d.id === dev.id ? ' (este aparelho)' : '') + ' — digital ' +
      (d.biometric ? 'ativa' + when : 'desligada' + when);
    row.appendChild(label);
    if (d.biometric) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn-ghost';
      btn.textContent = 'Desligar digital';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const ok = await disableDeviceBiometric(d.id);
        toast(ok
          ? 'Digital desligada em ' + (d.name || 'aparelho') + '. Ele para de aceitá-la na próxima sincronização.'
          : 'Não foi possível desligar agora. Verifique a conexão e tente de novo.');
        renderSecurityDevices(container);
        const status = document.querySelector('#security-pin-status');
        if (status) status.textContent = pinSyncStatusText();
      });
      row.appendChild(btn);
    }
    container.appendChild(row);
  });
}
function refreshSecuritySettings() {
  const status = document.querySelector('#security-pin-status');
  if (status) status.textContent = pinSyncStatusText();
  const list = document.querySelector('#security-devices-list');
  if (list) renderSecurityDevices(list);
}
async function testBiometricHere() {
  if (!(await biometricAvailable())) {
    toast('Este aparelho/navegador não tem desbloqueio por digital ou rosto.');
    return false;
  }
  if (!biometricActiveHere()) {
    toast('A digital/rosto não está ativa neste aparelho. Ative primeiro, aqui nas configurações.');
    return false;
  }
  const ok = await verifyBiometric();
  toast(ok ? '👆 Digital/rosto reconhecido: está funcionando neste aparelho.'
           : 'Digital/rosto não reconhecido ou cancelado. O PIN continua valendo.');
  return ok;
}

/* ---------------- armazenamento local ---------------- */
function loadLocal() {
  try {
    const raw = CvStore.get(LOCAL_KEY);
    if (!raw) return { notebooks: [], notes: [] };
    const data = JSON.parse(raw);
    return { notebooks: (data.notebooks || []).map(normalizeNotebook), notes: (data.notes || []).map(normalizeNote) };
  } catch (e) { return { notebooks: [], notes: [] }; }
}
function saveLocal() {
  safeSetItem(LOCAL_KEY, JSON.stringify({ notebooks: state.notebooks, notes: state.notes }), 'as notas deste aparelho');
}
function persist() {
  if (state.mode === 'local') saveLocal();
  // No modo nuvem, cada escrita vai direto ao Firestore (saveDoc/deleteDoc).
}
function loadVersions() {
  try { return JSON.parse(CvStore.get(VERSIONS_KEY) || '{}'); } catch (e) { return {}; }
}
function saveVersions(map) {
  safeSetItem(VERSIONS_KEY, JSON.stringify(map), 'o histórico de versões');
}
function recordVersion(note) {
  if (!note || !note.id || note.trashedAt) return;
  if (note.isLocked) return; // versão de nota com senha não guarda texto legível
  recordCloudVersion(note);
  const map = loadVersions();
  const list = Array.isArray(map[note.id]) ? map[note.id] : [];
  const last = list[0];
  if (last && last.contentHtml === note.contentHtml && last.title === note.title) return;
  if (last && (Date.now() - new Date(last.savedAt).getTime()) < 5 * 60 * 1000) return; // no máximo 1 versão a cada 5 min
  const entry = { id: uid(), savedAt: nowIso(), title: note.title || '', contentHtml: note.contentHtml || '', contentText: note.contentText || '' };
  if (byteLengthOf(JSON.stringify(entry)) > VERSIONS_LOCAL_MAX_BYTES) {
    warnVersionsTooBigOnce();
    return;
  }
  list.unshift(entry);
  map[note.id] = trimVersionsBySize(list.slice(0, 5), VERSIONS_LOCAL_MAX_BYTES);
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
  // Não espera a confirmação do servidor para liberar a digitação: o
  // Firestore guarda localmente (persistência offline) e o indicador
  // "enviando alterações" acompanha pelo hasPendingWrites do snapshot.
  setSaveStatus('pending');
  userCollections()[col].doc(String(doc.id)).set(cleanDoc(doc), { merge: true })
    .then(() => { if (!state.pendingWrites) setSaveStatus('saved'); })
    .catch((e) => {
      setSaveStatus('error');
      console.error('Erro ao salvar na nuvem:', e);
      const msg = e && e.code === 'invalid-argument'
        ? 'A nota ficou grande demais para a nuvem (limite de 1 MB por nota). Tire fotos/áudios embutidos ou mova os arquivos para o seu Google Drive nas configurações.'
        : 'Não foi possível salvar na nuvem agora. O texto continua neste aparelho e será enviado quando der.';
      toast('⚠️ ' + msg);
    });
}
async function deleteDoc(col, id) {
  if (state.mode !== 'cloud') { persist(); return; }
  try { await userCollections()[col].doc(String(id)).delete(); }
  catch (e) { console.error('Erro ao excluir na nuvem:', e); }
}
function subscribeCloud() {
  if (state.mode !== 'cloud') return;
  subscribeTemplates();
  subscribePrefsCloud();
  subscribeScratchpadCloud();
  const cols = userCollections();
  state.unsubscribers.forEach((u) => { try { u(); } catch (e) {} });
  state.unsubscribers = [
    cols.notebooks.orderBy('createdAt').onSnapshot((snap) => { state.syncError = null;
      state.notebooks = snap.docs.map((d) => normalizeNotebook({ id: d.id, ...d.data() }));
      scheduleRenderAll();
    }, (e) => onCloudReadError('cadernos', e)),
    cols.notes.orderBy('updatedAt', 'desc').onSnapshot((snap) => { state.syncError = null;
      // Indicador honesto de envio: há alterações ainda não confirmadas?
      state.pendingWrites = !!(snap.metadata && snap.metadata.hasPendingWrites);
      updateSyncStatus();
      if (!state.pendingWrites && !editorState.dirty) setSaveStatus('saved');
      let incoming = snap.docs.map((d) => normalizeNote({ id: d.id, ...d.data() }));
      // Conflito: a nota aberta mudou em outro aparelho enquanto digita aqui.
      // Não sobrescreve o editor: guarda a versão que chegou e pergunta.
      const openId = state.openNoteId;
      if (openId && editorState.noteId === openId && !snap.metadata.hasPendingWrites) {
        const inc = incoming.find((x) => x.id === openId);
        const local = state.notes.find((x) => x.id === openId);
        const editing = editorState.dirty || editorHasFocus();
        if (inc && local && editing && inc.updatedAt !== editorState.baseUpdatedAt &&
            (inc.contentHtml !== local.contentHtml || inc.title !== local.title)) {
          editorState.conflict = inc;
          incoming = incoming.map((x) => (x.id === openId ? local : x));
          showConflictBanner();
        }
      }
      state.notes = incoming;
      if (!state.cloudLoaded) {
        state.cloudLoaded = true;
        restoreSession();
        onFirstCloudLoad();
      }
      scheduleRenderAll();
      updateAppBadge();
    }, (e) => onCloudReadError('notas', e))
  ];
  // PIN sincronizado e aparelhos com biometria: ouve mesmo bloqueado,
  // para aparelho novo pedir o PIN da conta e troca feita em outro
  // aparelho valer aqui assim que sincronizar.
  subscribeSecurityCloud();
}
function editorHasFocus() {
  const a = document.activeElement;
  return !!a && (a.id === 'note-editor' || a.id === 'note-title');
}
function showConflictBanner() {
  const banner = $('#conflict-banner');
  if (banner) banner.classList.remove('hidden');
}
function hideConflictBanner() {
  const banner = $('#conflict-banner');
  if (banner) banner.classList.add('hidden');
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
    sync.textContent = state.pendingWrites
      ? '☁️ Nuvem: enviando alterações ainda não confirmadas…'
      : state.online
        ? '☁️ Nuvem: sincronizado'
        : '☁️ Nuvem: offline — alterações salvas neste aparelho e enviadas ao voltar';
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
  /* Registra já (sem esperar o load) e sem cache HTTP do sw.js:
   * antes o registro só acontecia no load e o vigia de atualização
   * perguntava antes de existir registro, desistia, e a versão nova
   * nunca era anunciada — o aparelho ficava preso na versão antiga. */
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => reg.update().catch(() => {}))
    .catch((e) => console.warn('Service Worker não registrado:', e));
}

/* ---------------- auth ---------------- */
function emailAllowed(email) {
  // Falha fechado: sem e-mail autorizado configurado, ninguém entra.
  // (Antes, lista vazia liberava qualquer conta Google.)
  if (!FB_ALLOWED_HASHES.length) return false;
  return FB_ALLOWED_HASHES.includes(sha256Hex(String(email || '').trim().toLowerCase()));
}
function emailDeniedMessage() {
  return FB_ALLOWED_HASHES.length
    ? 'Este e-mail não está autorizado a abrir o Caderno Verde.'
    : 'O Caderno Verde ainda não tem nenhum e-mail autorizado configurado, então o login está fechado por segurança. Configure o e-mail do dono e tente de novo.';
}
/* ---- janelinha do Google bloqueada: reserva automática ----
 * A janelinha (signInWithPopup) é chamada direto no clique, sem nenhum
 * await antes — é o gesto do clique que autoriza o navegador a abri-la.
 * Mesmo assim alguns navegadores/aparelhos bloqueiam a janelinha. Nesse
 * caso NÃO pedimos para a pessoa mexer em configuração: a mesma aba vai
 * ao Google (signInWithRedirect) e volta para cá, e o retorno é tratado
 * ao carregar (handleMainGoogleRedirectReturn / ponteHandleRedirectReturn).
 * A marca abaixo diz qual conectar saiu (principal ou ponte); vale por
 * 2 horas e é apagada ao tratar o retorno. Ela nunca desbloqueia nada:
 * ao voltar, a tela de bloqueio pede o PIN/biometria como sempre, e o
 * aviso do resultado aparece nela e de novo depois de desbloquear. */
const GOOGLE_REDIRECT_KEY = 'caderno-verde-google-redirect-v1';
let googleRedirectNotice = null; // {kind, ok, message} esperando o desbloqueio
function googlePopupBlocked(e) {
  return !!e && ['auth/popup-blocked',
    'auth/operation-not-supported-in-this-environment',
    'auth/web-storage-unsupported'].includes(String(e.code || ''));
}
function markGoogleRedirect(kind) {
  try { localStorage.setItem(GOOGLE_REDIRECT_KEY, JSON.stringify({ kind: kind, at: Date.now() })); } catch (e) {}
}
function readGoogleRedirect() {
  try {
    const raw = JSON.parse(localStorage.getItem(GOOGLE_REDIRECT_KEY) || 'null');
    if (!raw || !raw.kind) return null;
    if (Date.now() - Number(raw.at || 0) > 2 * 60 * 60 * 1000) {
      localStorage.removeItem(GOOGLE_REDIRECT_KEY);
      return null;
    }
    return raw;
  } catch (e) { return null; }
}
function clearGoogleRedirect(kind) {
  const cur = readGoogleRedirect();
  if (cur && (!kind || cur.kind === kind)) {
    try { localStorage.removeItem(GOOGLE_REDIRECT_KEY); } catch (e) {}
  }
}
function googleAuthErrorText(e) {
  const code = e && e.code ? String(e.code) : '';
  if (code.includes('popup-closed') || code.includes('cancelled')) {
    return 'A janela do Google foi fechada antes de terminar. Toque em conectar de novo quando quiser.';
  }
  if (code.includes('network')) {
    return 'Sem conexão com o Google agora. Confira a internet e toque em conectar de novo.';
  }
  if (code.includes('unauthorized-domain')) {
    return 'O Google recusou a conexão neste endereço do site. Avise quem cuida do Caderno Verde para liberar este domínio no Firebase.';
  }
  if (code.includes('too-many-requests')) {
    return 'O Google pediu para esperar um pouco (muitas tentativas seguidas). Aguarde alguns minutos e tente de novo.';
  }
  if (googlePopupBlocked(e)) {
    return 'O navegador bloqueou a janelinha do Google e também não deixou ir pela mesma aba. Confira a internet e toque em conectar de novo.';
  }
  return 'Não foi possível conectar o Google agora. Confira a internet e toque em conectar de novo.';
}
/* Resultado do retorno do Google: visível já na tela de bloqueio (o
 * aviso comum fica atrás dela) e repetido depois de desbloquear —
 * na ponte, reabrindo o painel para continuar o backup/ensaio. */
function queueGoogleRedirectNotice(kind, ok, message) {
  googleRedirectNotice = { kind: kind, ok: !!ok, message: message };
  if (state.pinUnlocked) { showGoogleRedirectNotice(); return; }
  applyGoogleRedirectNoticeToLock();
}
/* A tela de bloqueio pode redesenhar depois do aviso (a conta que já
 * estava conectada avisa por trás dela): o aviso é reaplicado a cada
 * redesenho enquanto espera o desbloqueio, para nunca sumir em silêncio. */
function applyGoogleRedirectNoticeToLock() {
  if (!googleRedirectNotice || state.pinUnlocked) return;
  if (typeof lockScreenMode === 'function' && lockScreenMode() !== 'unlock') return;
  if (googleRedirectNotice.ok) {
    const sub = $('#lock-sub');
    if (sub) sub.textContent = '✅ ' + googleRedirectNotice.message +
      ' Agora digite o PIN ou use a digital/rosto para continuar.';
  } else if (!pinWaitSeconds()) {
    setLockError('⚠️ ' + googleRedirectNotice.message);
  }
}
function showGoogleRedirectNotice() {
  if (!googleRedirectNotice || !state.pinUnlocked) return;
  const notice = googleRedirectNotice;
  googleRedirectNotice = null;
  toast((notice.ok ? '✅ ' : '⚠️ ') + notice.message, null, null, 9000);
  if (notice.kind === 'ponte' && typeof openPontePanel === 'function') openPontePanel();
}
/* O Google é só sincronização, nunca porta de entrada: este botão só
 * existe dentro do aplicativo, depois de desbloquear com PIN/biometria.
 * Sem async/await antes da janelinha: ela abre direto no clique. */
function signInGoogle() {
  if (!state.pinUnlocked) { showLockScreen(); return; }
  if (!FIREBASE_READY || !auth) {
    toast('A nuvem não está disponível agora. Suas notas continuam neste aparelho; tente sincronizar quando a internet voltar.');
    return;
  }
  const provider = new firebase.auth.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  auth.signInWithPopup(provider).then(async (cred) => {
    if (!cred || !cred.user) {
      toast('⚠️ O Google não confirmou a conta. Toque em Conectar Google e tente de novo.', null, null, 9000);
      return;
    }
    if (!emailAllowed(cred.user.email)) {
      await auth.signOut();
      toast(emailDeniedMessage(), null, null, 9000);
      return;
    }
    toast('☁️ Sincronização com o Google ligada.');
    // onAuthStateChanged assume a partir daqui.
  }).catch(async (e) => {
    if (googlePopupBlocked(e)) {
      // Reserva automática: mesma aba vai ao Google e volta.
      markGoogleRedirect('principal');
      toast('O navegador bloqueou a janelinha do Google. Sem problema: vou abrir o Google nesta mesma aba e já volto para cá.', null, null, 9000);
      try {
        await auth.signInWithRedirect(provider);
        return; // a página sai para o Google; o retorno é tratado ao carregar
      } catch (e2) {
        clearGoogleRedirect('principal');
        console.error(e2);
        toast('⚠️ ' + googleAuthErrorText(e2), null, null, 9000);
        return;
      }
    }
    console.error(e);
    toast('⚠️ ' + googleAuthErrorText(e), null, null, 9000);
  });
}
/* Volta do Google pela mesma aba (reserva da janelinha bloqueada) no
 * conectar principal. Só age se foi este conectar que saiu; a conta
 * continua travada no e-mail autorizado e nada desbloqueia sozinho. */
async function handleMainGoogleRedirectReturn() {
  const pending = readGoogleRedirect();
  if (!pending || pending.kind !== 'principal') return;
  clearGoogleRedirect('principal');
  if (!FIREBASE_READY || !auth) {
    queueGoogleRedirectNotice('principal', false,
      'Você voltou do Google, mas a nuvem não está disponível agora para confirmar a conta. Confira a internet, recarregue a página e toque em Conectar Google de novo.');
    return;
  }
  try {
    const result = await auth.getRedirectResult();
    const user = (result && result.user) || auth.currentUser || null;
    if (!user) {
      queueGoogleRedirectNotice('principal', false,
        'O Google não confirmou a conta ao voltar para o Caderno Verde. Desbloqueie e toque em Conectar Google para tentar de novo.');
      return;
    }
    if (!emailAllowed(user.email)) {
      try { await auth.signOut(); } catch (e) {}
      queueGoogleRedirectNotice('principal', false, emailDeniedMessage());
      return;
    }
    queueGoogleRedirectNotice('principal', true,
      'Google conectado para sincronizar (' + user.email + ').');
    // onAuthStateChanged assume a sincronização a partir daqui.
  } catch (e) {
    console.error('Retorno do Google (principal) falhou:', e);
    queueGoogleRedirectNotice('principal', false, googleAuthErrorText(e));
  }
}
function updateGoogleSyncButton() {
  const btn = $('#btn-google-sync');
  if (!btn) return;
  if (state.mode === 'cloud' && state.user && state.user.email) {
    btn.textContent = '☁ Sincronizar';
    btn.title = 'Sincronizar agora (' + state.user.email + ')';
  } else {
    btn.textContent = '☁ Conectar Google';
    btn.title = 'Conectar a conta Google só para sincronizar na nuvem';
  }
  btn.disabled = !FIREBASE_READY;
  if (!FIREBASE_READY) btn.title = 'A nuvem não está disponível agora';
  const logout = $('#btn-logout');
  if (logout) logout.classList.toggle('hidden', !(state.mode === 'cloud' && state.user));
}
async function signOut() {
  if (!(state.mode === 'cloud' && state.user)) return; // sem conta, nada a desconectar
  state.unsubscribers.forEach((u) => { try { u(); } catch (e) {} });
  state.unsubscribers = [];
  if (auth) { try { await auth.signOut(); } catch (e) {} }
  state.user = null; state.notes = []; state.notebooks = []; state.openNoteId = null;
  state.mode = 'local';
  readMode = true;
  state.pinUnlocked = false;
  Object.keys(notePasswords).forEach((k) => delete notePasswords[k]);
  Object.keys(decryptedCache).forEach((k) => delete decryptedCache[k]);
  clearDriveCaches();
  updateGoogleSyncButton();
  showLockScreen();
}
function enterApp(user, mode) {
  state.mode = mode;
  state.user = user;
  $('#user-name').textContent = user.name || user.email || 'Modo local';
  const photo = $('#user-photo');
  if (user.photo) { photo.src = user.photo; photo.classList.remove('hidden'); }
  else photo.classList.add('hidden');
  updateSyncStatus();
  updateGoogleSyncButton();
  if (mode === 'local') {
    const data = loadLocal();
    state.notebooks = data.notebooks; state.notes = data.notes;
  }
  state.view = 'home'; state.viewNotebookId = null; state.viewTag = null; state.openNoteId = null;
  if (mode === 'local') restoreSession();
  renderAll();
  checkPinGate();
  if (state.pinUnlocked) checkBackupReminder();
}

/* ---------------- tela de bloqueio (PIN + biometria) ----------------
 * É a primeira coisa ao abrir, sempre, em qualquer aparelho — web,
 * aplicativo ou computador. Sem PIN cadastrado neste aparelho, o
 * primeiro passo é criar o PIN (e, se quiser, a biometria). O
 * desbloqueio vale só enquanto o aplicativo está aberto: fechar e
 * abrir pede de novo. Nada de nota, título ou conteúdo atrás dela. */
const PIN_ATTEMPTS_KEY = 'caderno-verde-pin-attempts-v1';
let lockSetupRecovery = false;  // identidade confirmada: criar PIN novo
let lockBiometricStep = false;  // PIN criado: oferecer a biometria
let pinLockoutTimer = null;
function lockScreenMode() {
  if (lockBiometricStep) return 'biometric';
  if (!pinHash() && !lockSetupRecovery && state.mode === 'cloud' && !securityCloudChecked) return 'waiting';
  if (!pinHash() || lockSetupRecovery) return 'setup';
  return 'unlock';
}
function pinAttempts() {
  try {
    const a = JSON.parse(localStorage.getItem(PIN_ATTEMPTS_KEY) || 'null');
    if (a && typeof a.count === 'number') return a;
  } catch (e) {}
  return { count: 0, until: 0 };
}
function savePinAttempts(a) {
  try { localStorage.setItem(PIN_ATTEMPTS_KEY, JSON.stringify(a)); } catch (e) {}
}
function pinWaitSeconds() {
  return Math.max(0, Math.ceil((pinAttempts().until - Date.now()) / 1000));
}
function setLockError(msg) {
  const err = $('#pin-error');
  if (!err) return;
  err.textContent = msg || '';
  err.classList.toggle('hidden', !msg);
}
function updateLockScreen() {
  const mode = lockScreenMode();
  const show = (id, on) => { const el = $(id); if (el) el.classList.toggle('hidden', !on); };
  $('#lock-title').textContent = 'Caderno Verde';
  const pinChangedElsewhere = pinMeta().changedElsewhereAtMs;
  $('#lock-sub').textContent =
    mode === 'waiting'
      ? 'Conferindo o PIN da sua conta…'
      : mode === 'setup'
      ? (lockSetupRecovery
        ? 'Identidade confirmada. Crie um PIN novo: ele passa a valer em todos os aparelhos.'
        : 'Primeira vez neste aparelho: crie um PIN. Use o mesmo dos outros aparelhos — ao conectar a nuvem, ele fica igual em todos.')
      : mode === 'biometric'
        ? (lockBiometricNewDevice
          ? 'PIN certo. Quer abrir também com a digital ou o rosto deste aparelho? A digital é só deste aparelho e não vai para os outros.'
          : 'PIN criado. Quer abrir também com a digital ou o rosto deste aparelho? A digital é só deste aparelho e não vai para os outros.')
        : pinChangedElsewhere
          ? 'O PIN foi trocado em outro aparelho. Digite o PIN novo ou use a digital/rosto deste aparelho.'
          : 'Digite o PIN (o mesmo em todos os aparelhos) ou use a digital/rosto deste aparelho.';
  show('#pin-input', mode === 'unlock');
  show('#pin-new', mode === 'setup');
  show('#pin-new-confirm', mode === 'setup');
  show('#btn-pin-unlock', mode === 'unlock');
  show('#btn-pin-create', mode === 'setup');
  show('#btn-biometric-setup', mode === 'biometric');
  show('#btn-biometric-skip', mode === 'biometric');
  show('#btn-pin-forgot', mode === 'unlock');
  if (mode !== 'unlock') show('#btn-pin-biometric', false);
  else if (typeof refreshBiometricButtons === 'function') refreshBiometricButtons();
  // Espera crescente depois de PIN errado: botão e campo travados,
  // com a contagem na tela. Nenhum dado é apagado.
  clearInterval(pinLockoutTimer);
  const applyWait = () => {
    const wait = mode === 'unlock' ? pinWaitSeconds() : 0;
    const input = $('#pin-input'), btn = $('#btn-pin-unlock');
    if (input) input.disabled = wait > 0;
    if (btn) btn.disabled = wait > 0;
    if (wait > 0) {
      setLockError('PIN incorreto várias vezes. Aguarde ' + wait + ' segundo' + (wait === 1 ? '' : 's') + ' para tentar de novo. Suas notas estão guardadas.');
    }
    return wait;
  };
  if (applyWait() > 0) {
    pinLockoutTimer = setInterval(() => {
      if (applyWait() <= 0) {
        clearInterval(pinLockoutTimer);
        setLockError('');
        applyGoogleRedirectNoticeToLock();
        const input = $('#pin-input'); if (input) input.focus();
      }
    }, 500);
  }
  applyGoogleRedirectNoticeToLock();
}
function showLockScreen() {
  const app = $('#app');
  app.classList.add('hidden');
  app.setAttribute('aria-hidden', 'true');
  try { app.inert = true; } catch (e) {}
  $('#pin-screen').classList.remove('hidden');
  updateLockScreen();
  const mode = lockScreenMode();
  const focusId = mode === 'setup' ? '#pin-new' : mode === 'unlock' ? '#pin-input' : '#btn-biometric-setup';
  setTimeout(() => { const el = $(focusId); if (el && !el.disabled) el.focus(); }, 50);
}
/* Nome antigo mantido: "mostrar login" hoje é mostrar o bloqueio.
 * Não existe mais tela de entrar com o Google. */
function showLogin() { showLockScreen(); }
function checkPinGate() {
  if (state.pinUnlocked && pinHash() && !lockSetupRecovery && !lockBiometricStep) {
    $('#pin-screen').classList.add('hidden');
    const app = $('#app');
    app.classList.remove('hidden');
    app.removeAttribute('aria-hidden');
    try { app.inert = false; } catch (e) {}
    return;
  }
  state.pinUnlocked = false;
  showLockScreen();
}
async function finishUnlock(msg) {
  state.pinUnlocked = true;
  lockSetupRecovery = false;
  lockBiometricStep = false;
  lockBiometricNewDevice = false;
  offerBiometricAfterUnlock = false;
  const metaAfterUnlock = pinMeta();
  if (metaAfterUnlock.changedElsewhereAtMs) {
    metaAfterUnlock.changedElsewhereAtMs = 0;
    savePinMeta(metaAfterUnlock);
  }
  savePinAttempts({ count: 0, until: 0 });
  clearInterval(pinLockoutTimer);
  setLockError('');
  ['#pin-input', '#pin-new', '#pin-new-confirm'].forEach((id) => { const el = $(id); if (el) el.value = ''; });
  if (!state.user) enterApp({ name: 'Modo local', email: '' }, 'local');
  else checkPinGate();
  readMode = true; // nota aberta volta em leitura depois do desbloqueio
  if (state.openNoteId) renderEditor();
  updateGoogleSyncButton();
  if (typeof armAutoLock === 'function') armAutoLock();
  if (typeof applyUrlParams === 'function') applyUrlParams();
  if (state.mode === 'local' && typeof maybeShowWelcome === 'function') maybeShowWelcome();
  checkBackupReminder();
  if (typeof checkRemindersNow === 'function') checkRemindersNow();
  if (typeof ponteOnUnlock === 'function') ponteOnUnlock();
  if (msg) toast(msg);
  // Voltou do Google pela mesma aba: mostra o resultado e, na ponte,
  // reabre o painel para continuar de onde parou (backup/ensaio/ligar).
  showGoogleRedirectNotice();
}
async function unlockWithPin() {
  if (pinWaitSeconds() > 0) { updateLockScreen(); return; }
  const input = $('#pin-input');
  if (await verifyPin(input.value || '', pinHash())) {
    if (offerBiometricAfterUnlock && !biometricActiveHere() &&
        typeof biometricAvailable === 'function' && await biometricAvailable()) {
      offerBiometricAfterUnlock = false;
      lockBiometricNewDevice = true;
      lockBiometricStep = true;
      input.value = '';
      savePinAttempts({ count: 0, until: 0 });
      showLockScreen();
      return;
    }
    await finishUnlock('Caderno desbloqueado.');
    return;
  }
  // PIN antigo (trocado em outro aparelho): aviso claro, sem punição.
  let prevRecord = '';
  try { prevRecord = localStorage.getItem(PIN_PREV_KEY) || ''; } catch (e) {}
  if (prevRecord && await verifyPin(input.value || '', prevRecord)) {
    input.value = '';
    setLockError('Esse é o PIN antigo. O PIN foi trocado em outro aparelho e o novo já vale aqui — digite o PIN novo.');
    input.focus();
    return;
  }
  const a = pinAttempts();
  a.count += 1;
  // 1ª e 2ª vez: só avisa. Da 3ª em diante, espera que dobra:
  // 30s, 1min, 2min… até 15 minutos. Sem apagar nada.
  const wait = a.count < 3 ? 0 : Math.min(900, 30 * Math.pow(2, a.count - 3));
  a.until = Date.now() + wait * 1000;
  savePinAttempts(a);
  input.value = '';
  if (wait > 0) updateLockScreen();
  else {
    setLockError('PIN incorreto. Tente de novo.' +
      (a.count === 2 ? ' Na próxima tentativa errada, haverá uma espera.' : ''));
    input.focus();
  }
}
async function createPinFromLock() {
  const pin = ($('#pin-new').value || '').trim();
  const again = ($('#pin-new-confirm').value || '').trim();
  if (!/^\d{4,12}$/.test(pin)) { setLockError('O PIN precisa ter de 4 a 12 dígitos (só números).'); return; }
  if (pin !== again) { setLockError('Os dois PINs não são iguais. Digite de novo.'); return; }
  const wasRecovery = lockSetupRecovery;
  if (!(await setPinEverywhere(pin))) {
    setLockError('Não foi possível guardar o PIN neste aparelho (armazenamento cheio). Libere espaço e tente de novo.');
    return;
  }
  lockSetupRecovery = false;
  if (wasRecovery) toast('PIN novo criado: ele passa a valer em todos os aparelhos ao sincronizar.');
  savePinAttempts({ count: 0, until: 0 });
  setLockError('');
  const hasBio = biometricActiveHere();
  const bioOk = !hasBio && typeof biometricAvailable === 'function' && await biometricAvailable();
  if (bioOk) {
    lockBiometricStep = true;
    showLockScreen();
  } else {
    await finishUnlock('PIN criado. Caderno desbloqueado.');
  }
}
/* Esqueci o PIN: a saída exige provar que é o dono entrando na conta
 * Google dele (o Google pede a senha da conta — não é um clique só,
 * porque pedimos login de novo). Confirmado, cria um PIN novo.
 * Sem conta Google/internet não há como provar: o PIN continua. */
async function forgotPin() {
  if (!FIREBASE_READY || !auth) {
    setLockError('Para recuperar, é preciso confirmar sua identidade com a sua conta Google, e a nuvem não está disponível agora. Verifique a internet e tente de novo — o PIN continua valendo.');
    return;
  }
  setLockError('Abrindo o Google para você confirmar que é você (ele vai pedir a senha da sua conta)…');
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'login' });
    let user = null;
    if (auth.currentUser) {
      const cred = await auth.currentUser.reauthenticateWithPopup(provider);
      user = cred.user;
    } else {
      const cred = await auth.signInWithPopup(provider);
      user = cred.user;
    }
    if (!user || !emailAllowed(user.email)) {
      if (auth.currentUser) { try { await auth.signOut(); } catch (e) {} }
      setLockError(emailDeniedMessage() + ' O PIN continua valendo.');
      return;
    }
    lockSetupRecovery = true;
    setLockError('');
    showLockScreen();
    toast('Identidade confirmada. Crie um PIN novo.');
  } catch (e) {
    console.error(e);
    setLockError('Não foi possível confirmar sua identidade no Google. O PIN continua valendo — tente de novo quando der.');
  }
}
/* Bloquear agora / trava automática: salva o que estiver aberto,
 * fecha as notas com senha e volta para a tela de bloqueio. */
async function lockAppNow(msg) {
  if (!pinHash()) { showLockScreen(); return; }
  if (state.openNoteId) { try { await saveOpenNote(); } catch (e) {} }
  if (typeof ponteOnLock === 'function') ponteOnLock();
  readMode = true; // bloquear fecha a edição: ao desbloquear, leitura
  state.pinUnlocked = false;
  lockBiometricStep = false;
  Object.keys(notePasswords).forEach((k) => delete notePasswords[k]);
  Object.keys(decryptedCache).forEach((k) => delete decryptedCache[k]);
  try { prfSecretMemory = null; } catch (e) {}
  closeModal(); closePalette();
  showLockScreen();
  if (state.openNoteId) renderEditor();
  if (msg) toast(msg);
}

/* ---------------- dados ---------------- */
function normalizeNotebook(nb) {
  return {
    id: nb.id, name: nb.name || 'Sem nome', color: nb.color || NOTEBOOK_COLORS[0],
    icon: nb.icon || '📗', isPinned: !!nb.isPinned,
    parentId: nb.parentId || null, // subcaderno (pilha): um nível de aninhamento
    ord: typeof nb.ord === 'number' ? nb.ord : null,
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
    // Situação de verdade (A fazer/Fazendo/Feita): aceita os valores dos
    // outros cadernos e as etiquetas antigas do Kanban.
    status: ['fazer', 'fazendo', 'feito'].includes(n.status) ? n.status
      : n.status === 'doing' ? 'fazendo'
      : ['done', 'concluida', 'concluída', 'completed'].includes(n.status) ? 'feito'
      : (n.tags || []).includes(KANBAN_TAGS.done) ? 'feito'
      : (n.tags || []).includes(KANBAN_TAGS.doing) ? 'fazendo' : 'fazer',
    dueDate: n.dueDate || null,
    recurrence: ['weekly', 'monthly'].includes(n.recurrence) ? n.recurrence : null,
    wordGoal: typeof n.wordGoal === 'number' && n.wordGoal > 0 ? n.wordGoal : null,
    reminderAt: n.reminderAt || null,
    reminderRepeat: ['daily', 'weekdays', 'weekly', 'monthly'].includes(n.reminderRepeat) ? n.reminderRepeat : null,
    reminderEarlyMin: [10, 30, 60, 1440].includes(Number(n.reminderEarlyMin)) ? Number(n.reminderEarlyMin) : 0,
    trashedAt: n.trashedAt || null,
    bgColor: /^#[0-9a-f]{6}$/i.test(n.bgColor || '') ? n.bgColor : '',
    localOnly: !!n.localOnly, syncError: n.syncError || '',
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
  else if (s === 'pending') el.textContent = '☁️ Enviando alterações…';
  else if (s === 'saved') el.textContent = state.mode === 'cloud' ? 'Salvo na nuvem ✓' : 'Salvo neste navegador ✓';
  else if (s === 'error') el.textContent = 'Erro ao salvar — tente de novo';
  else el.textContent = 'Salvo';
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
/* Notas recém-criadas neste aparelho nascem editando; a marca é
 * consumida na primeira abertura e expira sozinha (importar várias
 * notas não deixa as outras abrindo em edição depois). Nota que já
 * existia abre sempre em leitura. */
const justCreatedNoteIds = new Set();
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
  justCreatedNoteIds.add(note.id);
  setTimeout(() => justCreatedNoteIds.delete(note.id), 10000);
  return note;
}
function newNotebook(name, color, icon, parentId) {
  const nb = normalizeNotebook({ id: uid(), name: name.trim(), color: color || NOTEBOOK_COLORS[0], icon: icon || '📗', isPinned: false, parentId: parentId || null, createdAt: nowIso(), updatedAt: nowIso() });
  upsertNotebook(nb);
  if (state.mode === 'cloud') saveDoc('notebooks', nb);
  return nb;
}
/* Busca de verdade: várias palavras em qualquer ordem (sem acentos) e
 * operadores em português — tag:, caderno:, tem:imagem, tem:tarefa,
 * tem:link, tem:audio, tem:anexo, tem:senha, tem:favorita,
 * prioridade:alta, antes:AAAA-MM-DD, depois:AAAA-MM-DD. */
function parseQuery(raw) {
  const parsed = { words: [], tags: [], notebooks: [], has: [], priority: null, before: null, after: null };
  String(raw || '').trim().split(/\s+/).filter(Boolean).forEach((token) => {
    const m = token.match(/^([a-zç]+):(.+)$/i);
    if (m) {
      const key = norm(m[1]);
      const value = m[2];
      if (key === 'tag' || key === 'etiqueta') { parsed.tags.push(norm(value.replace(/^#/, ''))); return; }
      if (key === 'caderno') { parsed.notebooks.push(norm(value)); return; }
      if (key === 'tem') { parsed.has.push(norm(value)); return; }
      if (key === 'prioridade') { parsed.priority = norm(value); return; }
      if (key === 'antes') { parsed.before = value; return; }
      if (key === 'depois') { parsed.after = value; return; }
    }
    parsed.words.push(norm(token.replace(/^#/, '')));
  });
  return parsed;
}
function noteMatchesParsed(n, parsed) {
  const hay = norm(n.title + ' ' + (n.isLocked ? '' : (n.contentText || '')) + ' ' + (n.tags || []).join(' '));
  if (!parsed.words.every((w) => hay.includes(w))) return false;
  if (parsed.tags.length) {
    const tags = (n.tags || []).map((t) => norm(t));
    if (!parsed.tags.every((t) => tags.some((x) => x === t || x.startsWith(t + '/')))) return false;
  }
  if (parsed.notebooks.length) {
    const nb = state.notebooks.find((x) => x.id === n.notebookId);
    const nbName = norm(nb ? nb.name : 'caixa de entrada');
    if (!parsed.notebooks.every((name) => nbName.includes(name))) return false;
  }
  for (const has of parsed.has) {
    const html = n.contentHtml || '';
    if (has === 'imagem' && !/<img[\s>]/i.test(html)) return false;
    if (has === 'tarefa' && !n.hasChecklist) return false;
    if (has === 'link' && !/<a[\s>]/i.test(html)) return false;
    if (has === 'audio' && !/<audio[\s>]/i.test(html)) return false;
    if (has === 'anexo' && !/class="attachment"/i.test(html)) return false;
    if (has === 'senha' && !n.isLocked) return false;
    if (has === 'favorita' && !n.isFavorite) return false;
    if (has === 'arquivada' && !n.isArchived) return false;
  }
  if (parsed.priority) {
    const map = { alta: 'high', media: 'medium', baixa: 'low', high: 'high', medium: 'medium', low: 'low' };
    if (n.priority !== (map[parsed.priority] || parsed.priority)) return false;
  }
  const updatedDay = String(n.updatedAt || '').slice(0, 10);
  if (parsed.before && !(updatedDay < parsed.before)) return false;
  if (parsed.after && !(updatedDay > parsed.after)) return false;
  return true;
}
function matchesQuery(n) {
  if (!state.query.trim()) return true;
  return noteMatchesParsed(n, parseQuery(state.query));
}
/* Destaca as palavras buscadas num texto (sem diferenciar acentos/caixa). */
function highlightTerms(text) {
  const words = parseQuery(state.query).words.filter((w) => w.length >= 2);
  let out = esc(text);
  if (!words.length) return out;
  const accentClass = { a: '[aáàâãä]', e: '[eéèêë]', i: '[iíìîï]', o: '[oóòôõö]', u: '[uúùûü]', c: '[cç]', n: '[nñ]' };
  words.forEach((w) => {
    const pattern = w.split('').map((ch) =>
      accentClass[ch] || ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('');
    try {
      out = out.replace(new RegExp('(' + pattern + ')', 'gi'), '<mark>$1</mark>');
    } catch (e) {}
  });
  return out;
}
function kanbanStatus(n) {
  if (n.status === 'feito') return 'done';
  if (n.status === 'fazendo') return 'doing';
  return 'todo';
}
const PRIO_ORDER = { high: 0, medium: 1, low: 2 };
/* Caderno + subcadernos dele (um nível de aninhamento). */
function notebookAndChildrenIds(id) {
  const ids = [id];
  state.notebooks.forEach((nb) => { if (nb.parentId === id) ids.push(nb.id); });
  return ids;
}
function tagMatchesFilter(n, filter) {
  if (!filter) return true;
  // Filtro terminando em "/" é o grupo inteiro (ex.: "casa/" pega casa/cozinha).
  if (filter.endsWith('/')) return (n.tags || []).some((t) => t.startsWith(filter));
  return (n.tags || []).includes(filter);
}
function filteredNotes() {
  let list;
  const searching = !!state.query.trim();
  if (state.view === 'trash') list = trashedNotes().filter(matchesQuery);
  else if (searching) {
    // Busca é global: acha também nas arquivadas (elas aparecem com 📦).
    list = visibleNotes().filter(matchesQuery);
    if (state.viewTag) list = list.filter((n) => tagMatchesFilter(n, state.viewTag));
  } else if (state.view === 'archived') list = archivedNotes();
  else {
    list = activeNotes();
    if (state.view === 'inbox') list = list.filter((n) => !n.notebookId);
    if (state.view === 'favorites') list = list.filter((n) => n.isFavorite);
    if (state.view === 'locked') list = list.filter((n) => n.isLocked);
    if (state.view === 'reminders') list = list.filter((n) => n.reminderAt);
    if (state.view === 'recent') list = list.filter((n) => Date.now() - new Date(n.updatedAt).getTime() < 30 * 24 * 3600 * 1000);
    if (state.view === 'deadlines') list = list.filter((n) => n.dueDate || n.reminderAt);
    if (state.view === 'tasks') list = list.filter((n) => n.hasChecklist || n.dueDate || n.priority);
    if (state.view === 'notebook') {
      const ids = notebookAndChildrenIds(state.viewNotebookId);
      list = list.filter((n) => ids.includes(n.notebookId));
    }
    if (state.viewTag) list = list.filter((n) => tagMatchesFilter(n, state.viewTag));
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
  if (state.view === 'alltasks') return 'Todas as tarefas';
  if (state.view === 'kanban') return 'Kanban';
  if (state.view === 'favorites') return 'Favoritos';
  if (state.view === 'locked') return 'Notas com senha';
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
  if (!state.pinUnlocked) return; // bloqueado: nenhum aviso por cima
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
  const navCounts = { home: 0, inbox: 0, trash: 0, tasks: 0, reminders: 0, archived: 0,
    recent: 0, deadlines: 0, favorites: 0, kanban: 0, alltasks: 0, locked: 0 };
  const recentLimit = Date.now() - 30 * 24 * 3600 * 1000;
  state.notes.forEach((n) => {
    if (n.trashedAt) { navCounts.trash++; return; }
    if (n.isArchived) { navCounts.archived++; return; }
    navCounts.home++; navCounts.kanban++;
    if (!n.notebookId) navCounts.inbox++;
    if (n.hasChecklist || n.dueDate || n.priority) navCounts.tasks++;
    if (n.reminderAt) navCounts.reminders++;
    if (new Date(n.updatedAt).getTime() >= recentLimit) navCounts.recent++;
    if (n.dueDate || n.reminderAt) navCounts.deadlines++;
    if (n.isFavorite) navCounts.favorites++;
    if (n.isLocked) navCounts.locked++;
  });
  navCounts.alltasks = countOpenTasks();
  $$('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === state.view);
    const count = navCounts[b.dataset.view] || 0;
    let c = b.querySelector('.count');
    if (!c) { c = document.createElement('span'); c.className = 'count'; b.appendChild(c); }
    c.textContent = count;
    c.classList.toggle('hidden', !count);
  });
  const isKanban = state.view === 'kanban';
  const isHome = state.view === 'home' && !state.openNoteId;
  $('#view-home').classList.toggle('hidden', !isHome);
  $('#view-kanban').classList.toggle('hidden', !isKanban);
  $('#view-editor').classList.toggle('hidden', !(state.openNoteId && !isKanban));
  // Ações da nota na barra lateral: só com uma nota aberta.
  const noteActions = $('#note-actions-section');
  if (noteActions) noteActions.classList.toggle('hidden', !(state.openNoteId && !isKanban));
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
  // Contagens numa passada só (não varre todas as notas para cada caderno/tag).
  const active = activeNotes();
  const countByNotebook = {};
  const countByTag = {};
  active.forEach((n) => {
    if (n.notebookId) countByNotebook[n.notebookId] = (countByNotebook[n.notebookId] || 0) + 1;
  });
  visibleNotes().forEach((n) => (n.tags || []).forEach((t) => {
    countByTag[t] = (countByTag[t] || 0) + 1;
  }));
  const notebookCount = (nb) =>
    notebookAndChildrenIds(nb.id).reduce((sum, id) => sum + (countByNotebook[id] || 0), 0);

  const ul = $('#notebook-list'); ul.innerHTML = '';
  const nbOrder = prefs.notebookOrder || [];
  const byName = (a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0) ||
    ((nbOrder.indexOf(a.id) === -1 ? 9999 : nbOrder.indexOf(a.id)) -
     (nbOrder.indexOf(b.id) === -1 ? 9999 : nbOrder.indexOf(b.id))) ||
    a.name.localeCompare(b.name, 'pt-BR');
  const roots = state.notebooks.filter((nb) => !nb.parentId || !state.notebooks.some((x) => x.id === nb.parentId)).sort(byName);
  const collapsed = prefs.collapsedNotebooks || {};
  const addNotebookItem = (nb, isChild, hasChildren) => {
    const li = document.createElement('li');
    if (isChild) li.className = 'sub-notebook';
    li.innerHTML =
      (hasChildren
        ? '<button type="button" class="nb-toggle" data-toggle="' + nb.id + '" title="' +
          (collapsed[nb.id] ? 'Mostrar subcadernos' : 'Esconder subcadernos') + '">' +
          (collapsed[nb.id] ? '▸' : '▾') + '</button>'
        : '<span class="nb-toggle" aria-hidden="true"></span>') +
      '<button type="button" data-nb="' + nb.id + '"' + (state.viewNotebookId === nb.id && state.view === 'notebook' ? ' class="active"' : '') + '>' +
      '<span class="nb-icon">' + esc(nb.icon || '📗') + '</span>' +
      '<span class="dot" style="background:' + esc(nb.color) + '"></span>' +
      '<span class="nb-name">' + esc(nb.name) + '</span>' + (nb.isPinned ? '<span title="Fixado">📌</span>' : '') +
      (notebookCount(nb) ? '<span class="count">' + notebookCount(nb) + '</span>' : '') + '</button>' +
      '<span class="nb-actions"><button type="button" data-config="' + nb.id + '" title="Configurar caderno">⚙️</button></span>';
    li.querySelector('[data-nb]').addEventListener('click', () => {
      state.view = 'notebook'; state.viewNotebookId = nb.id; state.viewTag = null; state.openNoteId = null; renderAll();
    });
    li.querySelector('[data-config]').addEventListener('click', (ev) => { ev.stopPropagation(); openNotebookModal(nb); });
    const toggle = li.querySelector('[data-toggle]');
    if (toggle) toggle.addEventListener('click', (ev) => {
      ev.stopPropagation();
      prefs.collapsedNotebooks = prefs.collapsedNotebooks || {};
      prefs.collapsedNotebooks[nb.id] = !prefs.collapsedNotebooks[nb.id];
      savePrefs(); renderSidebar();
    });
    ul.appendChild(li);
  };
  roots.forEach((nb) => {
    const children = state.notebooks.filter((x) => x.parentId === nb.id).sort(byName);
    addNotebookItem(nb, false, children.length > 0);
    if (!collapsed[nb.id]) children.forEach((child) => addNotebookItem(child, true, false));
  });

  // Etiquetas em hierarquia: "casa/cozinha" aparece dentro do grupo "casa".
  // As etiquetas internas do Kanban (kanban/*) não poluem a lista.
  const tags = $('#tag-list'); tags.innerHTML = '';
  const tagOrder = prefs.tagOrder || [];
  const visibleTags = Object.keys(countByTag)
    .filter((t) => !t.startsWith('kanban/'))
    .sort((a, b) =>
      ((tagOrder.indexOf(a) === -1 ? 9999 : tagOrder.indexOf(a)) -
       (tagOrder.indexOf(b) === -1 ? 9999 : tagOrder.indexOf(b))) ||
      a.localeCompare(b, 'pt-BR'));
  const tagButton = (t, label) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tag-chip' + (state.viewTag === t ? ' active' : '');
    b.textContent = label;
    b.title = countByTag[t] ? countByTag[t] + ' nota(s)' : '';
    b.addEventListener('click', () => {
      state.viewTag = state.viewTag === t ? null : t;
      if (state.viewTag) state.view = 'inbox';
      state.openNoteId = null; renderAll();
    });
    return b;
  };
  const groups = {};
  const singles = [];
  visibleTags.forEach((t) => {
    const slash = t.indexOf('/');
    if (slash > 0) {
      const parent = t.slice(0, slash);
      (groups[parent] = groups[parent] || []).push(t);
    } else singles.push(t);
  });
  singles.forEach((t) => tags.appendChild(tagButton(t, '#' + t)));
  Object.keys(groups).sort((a, b) => Math.min.apply(null, groups[a].map((t) => tagOrder.indexOf(t) === -1 ? 9999 : tagOrder.indexOf(t))) - Math.min.apply(null, groups[b].map((t) => tagOrder.indexOf(t) === -1 ? 9999 : tagOrder.indexOf(t))) || a.localeCompare(b, 'pt-BR')).forEach((parent) => {
    const group = document.createElement('div');
    group.className = 'tag-group';
    const parentBtn = tagButton(parent + '/', '#' + parent + '/…');
    parentBtn.title = 'Todas as etiquetas de ' + parent;
    group.appendChild(parentBtn);
    const children = document.createElement('span');
    children.className = 'tag-children';
    groups[parent].forEach((t) => children.appendChild(tagButton(t, '#' + t)));
    group.appendChild(children);
    tags.appendChild(group);
  });
  renderSavedSearches();

  // Contador total de notas na barra lateral: ativas + arquivadas + lixeira.
  const totalEl = $('#notes-total');
  if (totalEl) {
    const total = active.length;
    const arch = archivedNotes().length;
    const trash = trashedNotes().length;
    if (state.mode === 'cloud' && !state.cloudLoaded) { totalEl.textContent = '🗒️ Carregando notas…'; }
    else totalEl.textContent = '🗒️ ' + total + ' ' + (total === 1 ? 'nota' : 'notas') +
      (arch ? ' · 📦 ' + arch + ' arquivada' + (arch === 1 ? '' : 's') : '') +
      (trash ? ' · 🗑️ ' + trash + ' na lixeira' : '');
  }
  const sum = $('#home-summary');
  if (sum) sum.textContent = active.length
    ? 'Você tem ' + active.length + ' ' + (active.length === 1 ? 'nota' : 'notas') +
      ' em ' + state.notebooks.length + ' ' + (state.notebooks.length === 1 ? 'caderno' : 'cadernos') + '.'
    : 'Seu caderno está pronto. Crie a primeira nota ou comece por um modelo.';
}
function prioBadge(n) {
  if (!n.priority || !PRIORITIES[n.priority]) return '';
  return '<span class="prio prio-' + n.priority + '">' + PRIORITIES[n.priority].icon + ' ' + PRIORITIES[n.priority].label + '</span>';
}
/* Data de hoje no formato AAAA-MM-DD, no fuso local (para comparar com dueDate). */
function todayIsoLocal() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function dueBadge(n) {
  if (!n.dueDate) return '';
  // Comparação por texto de data local: vence HOJE não é vencido.
  // (new Date('AAAA-MM-DD') é meia-noite UTC e adiantava o vencimento no Brasil.)
  const overdue = n.dueDate < todayIsoLocal();
  const isToday = n.dueDate === todayIsoLocal();
  return (overdue ? ' ⏰ vencido ' : isToday ? ' ⏰ vence hoje ' : ' ⏰ ') + esc(fmtDate(n.dueDate + 'T12:00:00'));
}
let draggedNoteId = null;
/* Reordenar só vale sem busca/tag e fora da lixeira e de arquivadas (igual ao NotaViva). */
function canReorderList() {
  if (state.selectMode) return false; // não arrastar enquanto seleciona em lote
  return ['home', 'inbox', 'favorites', 'locked', 'notebook', 'reminders'].includes(state.view) &&
    !state.query.trim() && !state.viewTag && filteredNotes().length > 1;
}
/* Progresso do checklist de uma nota (igual ao NotaViva): null sem checkbox,
 * senão {done, total} contando <input type="checkbox"> e os marcados. */
const checklistCache = new Map();
function getChecklistProgress(html, cacheKey) {
  if (cacheKey && checklistCache.has(cacheKey)) return checklistCache.get(cacheKey);
  const result = computeChecklistProgress(html);
  if (cacheKey) {
    if (checklistCache.size > 500) checklistCache.clear();
    checklistCache.set(cacheKey, result);
  }
  return result;
}
function computeChecklistProgress(html) {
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
      saveNotePatch(patch);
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
  saveNotePatch(patch);
  renderSidebar(); renderList();
  if (state.openNoteId === n.id) {
    updateEditorFlagButtons(patch);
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
  const before = state.notes.find((x) => x.id === patch.id);
  upsertNote(patch);
  if (state.mode === 'cloud') {
    // Só os campos que mudaram vão para a nuvem: editar etiqueta aqui
    // não sobrescreve o prazo que mudou em outro aparelho, e vice-versa.
    saveDoc('notes', before ? diffNoteFields(before, patch) : patch);
  }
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
  li.dataset.noteId = n.id;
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
  const prog = getChecklistProgress(n.contentHtml, n.id + '|' + n.updatedAt);
  li.innerHTML = (state.selectMode
    ? '<input type="checkbox" class="batch-check" aria-label="Selecionar nota"' + (state.selectedIds.includes(n.id) ? ' checked' : '') + '>'
    : '') +
    (reorder
    ? '<span class="drag-handle" title="Arraste para mudar a ordem"><span class="grip">⋮⋮</span>' +
      '<span class="move-btns"><button type="button" class="move-btn" data-move="-1" title="Mover para cima" aria-label="Mover nota para cima">▲</button>' +
      '<button type="button" class="move-btn" data-move="1" title="Mover para baixo" aria-label="Mover nota para baixo">▼</button></span></span>'
    : '') +
    '<div class="note-item-main"><span class="note-item-title">' + highlightTerms(n.title || 'Sem título') + '</span>' +
    '<span class="note-item-snippet' + (prefs.privacyBlur ? ' privacy-blur' : '') + '">' + highlightTerms(snippetOf(n) || 'Sem conteúdo') + '</span>' +
    '<span class="note-item-meta">' + prioBadge(n) + esc(relDate(n.updatedAt)) +
    (n.tags && n.tags.length ? ' · #' + n.tags.map(esc).join(' #') : '') +
    (n.dueDate ? ' · ' + dueBadge(n) : '') +
    (n.reminderAt ? ' · ⏰ ' + esc(fmtDateTime(n.reminderAt)) : '') +
    (prog ? ' · ☑ ' + prog.done + '/' + prog.total : '') + '</span>' +
    (prog ? '<span class="task-progress"><span class="task-progress-fill" style="width:' + Math.round(prog.done / prog.total * 100) + '%"></span></span>' : '') +
    '</div>' +
    '<span class="note-item-flags">' + flags +
    (showQuickBtns
      ? '<button type="button" class="card-btn' + (n.isPinned ? ' active' : '') + '" data-act="pin" title="' + (n.isPinned ? 'Desafixar' : 'Fixar no topo') + '" aria-label="' + (n.isPinned ? 'Desafixar nota' : 'Fixar nota no topo') + '" aria-pressed="' + !!n.isPinned + '">' + (n.isPinned ? '📌' : '📍') + '</button>' +
        '<button type="button" class="card-btn' + (n.isFavorite ? ' active' : '') + '" data-act="fav" title="' + (n.isFavorite ? 'Remover dos favoritos' : 'Favoritar') + '" aria-label="' + (n.isFavorite ? 'Remover nota dos favoritos' : 'Favoritar nota') + '" aria-pressed="' + !!n.isFavorite + '">' + (n.isFavorite ? '⭐' : '☆') + '</button>'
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
  li.tabIndex = 0;
  li.setAttribute('role', 'button');
  li.setAttribute('aria-label', 'Abrir nota ' + (n.title || 'Sem título'));
  li.addEventListener('click', () => {
    if (li.dataset.swiped) { delete li.dataset.swiped; return; }
    if (state.selectMode) { toggleBatchSelect(n.id); return; }
    openNote(n.id);
  });
  li.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.target !== li) return;
      e.preventDefault();
      if (state.selectMode) toggleBatchSelect(n.id); else openNote(n.id);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const items = Array.from(document.querySelectorAll('#note-list > li[tabindex]'));
      const idx = items.indexOf(li);
      const next = items[idx + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) next.focus();
    }
  });
  attachSwipe(li, n);
  return li;
}
function renderList() {
  if (state.view === 'alltasks' && !state.query.trim()) { renderAllTasks(); return; }
  const list = filteredNotes();
  $('#list-title').textContent = viewTitle() + (state.viewTag ? ' — #' + state.viewTag : '') +
    (state.query.trim() ? ' — busca: "' + state.query.trim() + '"' : '');
  // Contador da lista atual: quantas notas estão aparecendo nesta visão/filtro.
  const listCount = $('#list-count');
  if (listCount) {
    listCount.textContent = list.length + ' ' + (list.length === 1 ? 'nota' : 'notas');
    listCount.classList.toggle('hidden', !list.length);
    listCount.title = (canReorderList() && state.sort === 'manual') ? 'Arraste as notas pela alça ⋮⋮ na lateral para mudar a ordem' : '';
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
    bar.classList.toggle('hidden', false); // sempre visível: "Excluir todas as notas" mora aqui
    $('#batch-count').textContent = selCount + ' selecionada' + (selCount === 1 ? '' : 's');
    $('#btn-batch-archive').textContent = state.view === 'archived' ? '📦 Desarquivar' : '📦 Arquivar';
  }
  const ul = $('#note-list'); ul.innerHTML = '';
  ul.classList.toggle('grid-mode', prefs.listMode === 'grid');
  ul.classList.toggle('compact-mode', prefs.listMode === 'compact');
  const reorder = canReorderList() && state.sort === 'manual';
  const reorderBtn = $('#btn-reorder');
  if (reorderBtn) {
    reorderBtn.classList.toggle('active', state.sort === 'manual');
    reorderBtn.textContent = state.sort === 'manual' ? '⇅ Reordenando — tocar para sair' : '⇅ Reordenar';
    reorderBtn.title = canReorderList()
      ? 'Reordenar arrastando as notas pela alça ⋮⋮ (ou pelas setinhas ▲▼)'
      : 'Para reordenar, limpe a busca/filtros e saia da lixeira e das arquivadas';
  }
  const pinned = list.filter((n) => n.isPinned);
  const others = list.filter((n) => !n.isPinned);
  // Monta a lista em lotes de 80: com muitas notas, a tela abre rápido
  // e o restante entra ao rolar (ou pelo botão "Mostrar mais").
  const queue = [];
  if (pinned.length && others.length && prefs.listMode !== 'grid') {
    queue.push({ header: '📌 Fixadas' });
    pinned.forEach((n) => queue.push({ note: n }));
    queue.push({ header: 'Outras notas' });
    others.forEach((n) => queue.push({ note: n }));
  } else list.forEach((n) => queue.push({ note: n }));
  let rendered = 0;
  const renderBatch = () => {
    const end = Math.min(queue.length, rendered + 80);
    const frag = document.createDocumentFragment();
    for (; rendered < end; rendered++) {
      const item = queue[rendered];
      if (item.header) {
        const h = document.createElement('li');
        h.className = 'list-section'; h.textContent = item.header;
        frag.appendChild(h);
      } else {
        frag.appendChild(noteListItem(item.note, { draggable: state.view === 'kanban', reorder }));
      }
    }
    const more = ul.querySelector('.list-more');
    if (more) more.remove();
    ul.appendChild(frag);
    if (rendered < queue.length) {
      const li = document.createElement('li');
      li.className = 'list-more';
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'btn-ghost btn-block';
      btn.textContent = 'Mostrar mais notas (' + (queue.length - rendered) + ' restantes)';
      btn.addEventListener('click', renderBatch);
      li.appendChild(btn);
      ul.appendChild(li);
      if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) { io.disconnect(); renderBatch(); }
        }, { rootMargin: '400px' });
        io.observe(li);
      }
    }
  };
  renderBatch();
}
function noteCard(n) {
  const d = document.createElement('div');
  d.className = 'note-card';
  d.innerHTML = '<span class="note-card-title">' + esc(n.title || 'Sem título') + '</span>' +
    '<span class="note-card-snippet">' + esc(snippetOf(n) || 'Sem conteúdo') + '</span>' +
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
      const tplHtml = applyTemplateVars(t.html); const note = newNote({ title: applyTemplateVars(t.title), contentHtml: tplHtml, contentText: plainTextOf(tplHtml) });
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
       { key: 'done', label: '✅ Feita', test: (n) => kanbanStatus(n) === 'done' }];
  groups.forEach((g) => {
    const col = document.createElement('div');
    col.className = 'kanban-col';
    col.dataset.group = g.key;
    const items = notes.filter(g.test);
    col.innerHTML = '<h3>' + esc(g.label) + '</h3><div class="kanban-count">' + items.length + ' ' + (items.length === 1 ? 'nota' : 'notas') + '</div>';
    const groupIndex = groups.indexOf(g);
    items.forEach((n) => {
      const card = document.createElement('div');
      card.className = 'kanban-card'; card.draggable = true;
      card.innerHTML = '<span class="kanban-title">' + esc(n.title || 'Sem título') + '</span>' +
        '<span class="kanban-snippet">' + esc(snippetOf(n) || 'Sem conteúdo') + '</span>' +
        '<span class="note-item-meta">' + prioBadge(n) + esc(relDate(n.updatedAt)) + '</span>' +
        '<span class="kanban-move">' +
        '<button type="button" data-dir="-1" title="Mover para a coluna anterior" aria-label="Mover para a coluna anterior">◀</button>' +
        '<button type="button" data-dir="1" title="Mover para a próxima coluna" aria-label="Mover para a próxima coluna">▶</button>' +
        '</span>';
      card.addEventListener('click', () => openNote(n.id));
      card.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', n.id); });
      // No celular não dá para arrastar: os botões ◀ ▶ mudam de coluna.
      card.querySelectorAll('.kanban-move button').forEach((b) => {
        const target = groups[groupIndex + parseInt(b.dataset.dir, 10)];
        b.disabled = !target;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          if (target) applyKanbanDrop(n, target.key);
        });
      });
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
    // Situação de verdade + etiqueta antiga em sincronia (compatibilidade).
    patch.status = groupKey === 'done' ? 'feito' : groupKey === 'doing' ? 'fazendo' : 'fazer';
    const tags = (n.tags || []).filter((t) => !Object.values(KANBAN_TAGS).includes(t));
    tags.push(KANBAN_TAGS[groupKey] || KANBAN_TAGS.todo);
    patch.tags = tags;
  }
  saveNotePatch(patch);
  renderAll(); toast('Nota movida no Kanban.');
}

/* ---------------- editor ---------------- */
function currentNote() { return state.notes.find((n) => n.id === state.openNoteId) || null; }
function openNote(id) {
  // Salva o que estava sendo digitado na nota anterior antes de trocar.
  if (state.openNoteId && state.openNoteId !== id && editorState.dirty) saveOpenNote();
  // Nota existente abre sempre em leitura (edição fechada); só a nota
  // recém-criada, na primeira abertura, nasce editando.
  readMode = !justCreatedNoteIds.delete(id);
  state.openNoteId = id;
  editorState.noteId = id;
  editorState.dirty = false;
  editorState.conflict = null;
  hideConflictBanner();
  const n = currentNote();
  editorState.baseUpdatedAt = n ? n.updatedAt : null;
  renderAll();
  maybeRestoreDraft(id);
  pushHistoryState();
  if (!readMode && window.innerWidth > 900) {
    const ed = $('#note-editor');
    if (ed && !$('#editor-body').classList.contains('hidden')) { ed.focus(); placeCaretAtEnd(ed); }
  }
}
/* Se a aba fechou no meio da digitação, o rascunho de emergência volta. */
function maybeRestoreDraft(id) {
  const draft = readDraft();
  const n = currentNote();
  if (!draft || !n || draft.noteId !== id || n.isLocked) return;
  const ed = $('#note-editor');
  if (!ed || $('#editor-body').classList.contains('hidden')) return;
  if (draft.html === cleanEditorHtml(ed) && draft.title === $('#note-title').value) { clearDraft(id); return; }
  const draftAt = new Date(draft.at).getTime();
  const noteAt = new Date(n.updatedAt).getTime();
  // A nota mudou na nuvem depois que o rascunho nasceu (outro aparelho),
  // ou o relógio deste aparelho está adiantado: em dúvida, NUNCA
  // sobrescreve — o rascunho vira uma cópia separada, sem perder nada.
  const cloudMoved = draft.baseUpdatedAt && draft.baseUpdatedAt !== n.updatedAt;
  const clockAhead = Number.isFinite(draftAt) && draftAt > Date.now() + 5 * 60 * 1000;
  if (cloudMoved || clockAhead) {
    clearDraft(id);
    const copy = newNote({
      title: ((draft.title || n.title || 'Sem título') + ' (rascunho recuperado)').slice(0, 140),
      notebookId: draft.notebookId || n.notebookId,
      tags: ['rascunho-recuperado'],
      contentHtml: draft.html || '<p></p>',
      contentText: plainTextOf(draft.html || '')
    });
    toast('↩ A nota mudou em outro aparelho, então guardei seu rascunho como cópia separada: “' +
      copy.title + '”. Nada foi sobrescrito.', 'Abrir a cópia', () => openNote(copy.id), 12000);
    return;
  }
  if (Number.isFinite(draftAt) && Number.isFinite(noteAt) && draftAt <= noteAt) { clearDraft(id); return; }
  $('#note-title').value = draft.title || '';
  ed.innerHTML = draft.html || '';
  renderRichBlocks(ed);
  editorState.dirty = true;
  scheduleSave();
  toast('↩ Recuperei o texto que você estava escrevendo nesta nota.');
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
  // Nota com senha: a barra superior não pode exportar/favoritar/mover
  // nada antes do desbloqueio (antes essas ações ficavam escondidas
  // junto com o corpo do editor).
  $$('.editor-top-tools button').forEach((b) => { b.disabled = locked; });
  const nbSelLocked = $('#note-notebook');
  if (nbSelLocked) nbSelLocked.disabled = locked;
  if (locked) {
    updateEditorFlagButtons(n);
    const banner = $('#read-mode-banner');
    if (banner) banner.classList.add('hidden');
    setSaveStatus('idle');
    const status = $('#save-status');
    if (status) status.textContent = 'Protegida 🔒';
    $('#lock-password').value = ''; $('#lock-error').classList.add('hidden'); refreshBiometricButtons(); return;
  }
  updateReadModeUi();
  // Digitando nesta nota: não sobrescreve título, campos nem conteúdo.
  // (Snapshot da nuvem ou outra renderização não pode apagar o que está
  // sendo escrito; conflito de verdade é tratado pelo banner.)
  const keepTyping = editorState.dirty && editorState.noteId === n.id;
  if (!keepTyping) $('#note-title').value = n.title || '';
  const sel = $('#note-notebook');
  const nbOptions = notebookOptionsHtml(n.notebookId);
  if (sel.innerHTML !== nbOptions) sel.innerHTML = nbOptions;
  if (!keepTyping) {
    sel.value = n.notebookId || '';
    $('#note-priority').value = n.priority || '';
    $('#note-status').value = n.status || 'fazer';
    $('#note-due').value = n.dueDate || '';
    $('#note-recurrence').value = n.recurrence || '';
    $('#note-goal').value = n.wordGoal || '';
    $('#note-reminder').value = n.reminderAt ? toLocalInputValue(new Date(n.reminderAt)) : '';
    $('#note-reminder-repeat').value = n.reminderRepeat || '';
    $('#note-reminder-early').value = String(n.reminderEarlyMin || 0);
  }
  const badge = $('#reminder-badge');
  if (n.reminderAt) {
    badge.classList.remove('hidden');
    const overdue = new Date(n.reminderAt) < new Date();
    badge.classList.toggle('overdue', overdue);
    badge.textContent = (overdue ? 'Lembrete vencido: ' : 'Lembrete: ') + fmtDateTime(n.reminderAt) +
      (n.reminderRepeat ? ' ↻' : '') +
      (n.reminderEarlyMin ? ' (avisa ' + (n.reminderEarlyMin >= 1440 ? '1 dia' : n.reminderEarlyMin >= 60 ? '1 hora' : n.reminderEarlyMin + ' min') + ' antes)' : '');
  } else badge.classList.add('hidden');
  const ed = $('#note-editor');
  if (!keepTyping) {
    const html = decryptedCache[n.id] !== undefined ? decryptedCache[n.id] : (n.contentHtml || '');
    if (ed.innerHTML !== html && cleanEditorHtml(ed) !== html) ed.innerHTML = html;
    renderRichBlocks(ed);
  }
  updateWordStats();
  updateEditorFlagButtons(n);
  $('#btn-archive').textContent = n.isArchived ? '📦 Arquivada — Desarquivar' : '📦 Arquivar';
  const tbArchive = document.querySelector('.toolbar > button[data-click-target="btn-archive"]');
  if (tbArchive) {
    tbArchive.title = n.isArchived ? 'Arquivada — desarquivar' : 'Arquivar';
    tbArchive.setAttribute('aria-label', tbArchive.title);
    tbArchive.classList.toggle('active', !!n.isArchived);
  }
  const lockBtn = $('#btn-lock');
  lockBtn.textContent = n.isLocked ? '🔓' : '🔒';
  lockBtn.title = n.isLocked ? 'Remover a senha da nota' : 'Proteger com senha';
  lockBtn.setAttribute('aria-label', lockBtn.title);
  const tbLock = document.querySelector('.toolbar > button[data-click-target="btn-lock"]');
  if (tbLock) {
    tbLock.textContent = n.isLocked ? '🔓' : '🔒';
    tbLock.title = lockBtn.title;
    tbLock.setAttribute('aria-label', lockBtn.title);
  }
  const details = $('#note-details');
  // No celular os detalhes nascem fechados: abertos comiam metade da tela.
  if (details && !keepTyping) details.open = window.innerWidth > 900 && !!(n.recurrence || n.reminderAt || n.wordGoal);
  const trashed = !!n.trashedAt;
  $('#btn-trash').classList.toggle('hidden', trashed);
  const proxyTrash = $('#menu-proxy-trash');
  if (proxyTrash) proxyTrash.classList.toggle('hidden', trashed);
  $('#btn-restore').classList.toggle('hidden', !trashed);
  $('#btn-delete-forever').classList.toggle('hidden', !trashed);
  // Os mesmos estados valem para os atalhos na fileira da barra.
  const tbTrash = $('#menu-toolbar-trash');
  if (tbTrash) tbTrash.classList.toggle('hidden', trashed);
  const tbRestore = $('#menu-toolbar-restore');
  if (tbRestore) tbRestore.classList.toggle('hidden', !trashed);
  const tbDelete = $('#menu-toolbar-delete-forever');
  if (tbDelete) tbDelete.classList.toggle('hidden', !trashed);
  $('#btn-duplicate').disabled = trashed;
  $('#btn-move').disabled = trashed;
  $('#btn-export').disabled = trashed;
  $('#btn-export-pdf').disabled = trashed;
  const exportTrigger = $('#btn-export-dropdown');
  if (exportTrigger) exportTrigger.disabled = trashed;
  $$('.toolbar > button[data-click-target]').forEach((proxy) => {
    const target = document.getElementById(proxy.dataset.clickTarget);
    if (target) proxy.disabled = !!target.disabled;
  });
  renderNoteTags(n);
  renderEditorExtras(n);
  if (!keepTyping && !state.pendingWrites) setSaveStatus('idle');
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
      saveNotePatch(patch);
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
  hydrateDriveFiles(root);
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
        const cs = getComputedStyle(document.documentElement);
        const v = (name) => cs.getPropertyValue(name).trim();
        window.mermaid.initialize({
          startOnLoad: false, theme: 'base', securityLevel: 'strict',
          themeVariables: {
            primaryColor: v('--surface'), primaryTextColor: v('--text'),
            primaryBorderColor: v('--accent'), lineColor: v('--dim'),
            secondaryColor: v('--surface-2'), tertiaryColor: v('--bg'),
            textColor: v('--text'), mainBkg: v('--surface'),
            nodeBorder: v('--accent'), clusterBkg: v('--bg'),
            clusterBorder: v('--border'), titleColor: v('--text'),
            edgeLabelBackground: v('--surface-2')
          }
        });
        mermaidBlocks.forEach((el) => {
          if (el.dataset.rendered) return;
          // Guarda o código original ANTES de desenhar: o desenho (SVG)
          // substitui o texto, e sem isso salvar a nota apagava o código.
          if (!el.dataset.source) el.dataset.source = el.textContent;
          window.mermaid.run({ nodes: [el] }).then(() => { el.dataset.rendered = '1'; }).catch(() => {});
        });
      } catch (e) {}
    }).catch(() => {});
  }
}
function scheduleSave() {
  // Conflito aberto: o salvamento automático pausa até a escolha, para
  // não sobrescrever a versão do outro aparelho. O rascunho acompanha.
  if (editorState.conflict && editorState.conflict.id === state.openNoteId) {
    editorState.dirty = true;
    editorState.noteId = state.openNoteId;
    clearTimeout(state.saveTimer);
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, 500);
    setSaveStatus('error');
    return;
  }
  setSaveStatus('saving');
  editorState.dirty = true;
  editorState.noteId = state.openNoteId;
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveOpenNote, 600);
  // Rascunho de emergência acompanha a digitação (sem exagero).
  clearTimeout(draftTimer);
  draftTimer = setTimeout(writeDraft, 1000);
}
async function saveOpenNote() {
  const n = currentNote(); if (!n) return;
  if (editorState.conflict && editorState.conflict.id === n.id) {
    // Esperando a escolha do conflito: não salva por cima do outro aparelho.
    writeDraft();
    return;
  }
  // Nota com senha ainda bloqueada: não há o que salvar (o editor está oculto).
  if (n.isLocked && decryptedCache[n.id] === undefined) return;
  if (editorState.saving) { editorState.saveQueued = true; return; }
  editorState.saving = true;
  try {
    // Captura tudo da tela ANTES de qualquer espera (criptografia etc.):
    // trocar de nota no meio não mistura o conteúdo de uma com a outra.
    const ed = $('#note-editor');
    syncCheckboxAttrs(ed);
    const cleanHtml = cleanEditorHtml(ed);
    const captured = {
      title: $('#note-title').value.trim(),
      notebookId: $('#note-notebook').value || null,
      priority: $('#note-priority').value || null,
      status: $('#note-status').value || 'fazer',
      dueDate: $('#note-due').value || null,
      recurrence: $('#note-recurrence').value || null,
      wordGoal: $('#note-goal').value ? parseInt($('#note-goal').value, 10) : null,
      reminderAt: $('#note-reminder').value ? new Date($('#note-reminder').value).toISOString() : null,
      reminderRepeat: $('#note-reminder-repeat').value || null,
      reminderEarlyMin: parseInt($('#note-reminder-early').value, 10) || 0
    };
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
    const patch = {
      ...n, ...captured,
      contentHtml: contentHtml, contentText: contentText,
      hasChecklist: cleanHtml.includes('type="checkbox"') || cleanHtml.includes("type='checkbox'"),
      updatedAt: nowIso()
    };
    // Tamanho estimado do documento: acima do limite da nuvem (1 MB),
    // NÃO tenta salvar em silêncio — avisa com clareza e mantém o texto
    // no editor + rascunho de emergência neste aparelho.
    const approxBytes = noteByteSize(patch);
    if (state.mode === 'cloud' && approxBytes > NOTE_CLOUD_LIMIT_BYTES) {
      // Grande demais para a nuvem: fica visível SÓ neste aparelho, com
      // marca na lista e caminho de saída — nunca some em silêncio.
      patch.localOnly = true;
      patch.syncError = 'grande-demais';
      upsertNote(patch);
      registerLocalOnlyNote(patch);
      editorState.dirty = false;
      editorState.baseUpdatedAt = patch.updatedAt;
      writeDraft();
      setSaveStatus('error');
      renderSidebar(); renderList();
      toast('⚠️ Esta nota ficou grande demais para a nuvem (' + Math.round(approxBytes / 1024) +
        ' KB; o limite é cerca de 1 MB por nota). Arquivo guardado dentro da nota ocupa espaço nela; ' +
        'no seu Google Drive ele não pesa. Ela continua visível só neste aparelho, com a marca ' +
        '“só neste aparelho”. Mova os arquivos para o Drive nas configurações ou divida em partes.',
        'Dividir em partes', () => splitNoteIntoParts(patch.id), 20000);
      return;
    }
    if (patch.localOnly) { patch.localOnly = false; patch.syncError = ''; unregisterLocalOnlyNote(patch.id); }
    if (state.mode === 'cloud' && approxBytes > 700000) {
      toast('Atenção: esta nota está grande (' + Math.round(approxBytes / 1024) +
        ' KB) e perto do limite da nuvem. Fotos e áudios novos vão para a pasta Caderno Verde do seu Google Drive.');
    }
    recordVersion(n); // guarda a versão anterior antes de sobrescrever
    upsertNote(patch);
    editorState.dirty = false;
    editorState.baseUpdatedAt = patch.updatedAt;
    clearDraft(n.id);
    recordWritingDay();
    if (state.mode === 'cloud') saveDoc('notes', diffNoteFields(n, patch)); else setSaveStatus('saved');
    updateWordStats();
  } finally {
    editorState.saving = false;
    if (editorState.saveQueued) {
      editorState.saveQueued = false;
      saveOpenNote();
    }
  }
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
  saveNotePatch(patch);
  renderAll(); toast(label + (patch[key] ? ' ativado.' : ' desativado.'));
}
function trashNote(n) {
  const patch = { ...n, trashedAt: nowIso(), updatedAt: nowIso() };
  saveNotePatch(patch);
  state.openNoteId = null; renderAll();
  toast('Nota movida para a lixeira.', 'Desfazer', () => undoTrash([n.id]), 7000);
}
function restoreNote(n) {
  const patch = { ...n, trashedAt: null, updatedAt: nowIso() };
  saveNotePatch(patch);
  renderAll(); toast('Nota restaurada da lixeira.');
}
async function deleteForever(n) {
  if (!(await appConfirm('Excluir esta nota para sempre? Não dá para desfazer.', { title: 'Excluir para sempre', okText: 'Excluir para sempre', danger: true }))) return;
  state.notes = state.notes.filter((x) => x.id !== n.id);
  if (state.mode === 'cloud') deleteDoc('notes', n.id); else persist();
  state.openNoteId = null; renderAll(); toast('Nota excluída para sempre.');
}
function archiveNote(n) {
  const patch = { ...n, isArchived: !n.isArchived, updatedAt: nowIso() };
  saveNotePatch(patch);
  if (patch.isArchived) state.openNoteId = null;
  renderAll(); toast(patch.isArchived ? 'Nota arquivada.' : 'Nota desarquivada.');
}

/* ---------------- exportar / importar / backup ---------------- */
function backupData() {
  return {
    app: 'Caderno Verde', version: 3, exportedAt: nowIso(),
    notebooks: state.notebooks, notes: state.notes,
    personalTemplates: personalTemplates, prefs: prefs, settings: state.settings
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
  const notes = noteNodes.map((node) => { // todas: a importação anda em partes de 200
    const title = (node.querySelector('title') ? node.querySelector('title').textContent : 'Nota Evernote').trim().slice(0, 300);
    let contentRaw = node.querySelector('content') ? node.querySelector('content').textContent : '<p></p>';
    const bodyMatch = String(contentRaw).match(/<en-note[^>]*>([\s\S]*?)<\/en-note>/i);
    if (bodyMatch) contentRaw = bodyMatch[1];
    contentRaw = contentRaw.replace(/<en-todo\b([^>]*)?\/?>/gi, (_f, attrs) => {
      const checked = /checked\s*=\s*["']?true["']?/i.test(attrs || '');
      return '<input type="checkbox"' + (checked ? ' checked="checked"' : '') + ' /> ';
    }).replace(/<\/?en-media[^>]*>/gi, '');
    const tags = Array.from(node.querySelectorAll('tag')).map((t) => (t.textContent || '').trim().slice(0, 40)).filter(Boolean);
    const cleanContent = sanitizeHtml(contentRaw || '<p></p>');
    return normalizeNote({
      id: uid(), notebookId: notebook.id, title: title,
      contentHtml: cleanContent, contentText: plainTextOf(cleanContent),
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
    // Backup de fora passa pela mesma limpeza do colar (menos nota com senha,
    // cujo conteúdo criptografado não pode ser mexido).
    const safe = isEncryptedHtml(n.contentHtml) ? n : { ...n, contentHtml: sanitizeHtml(n.contentHtml || '') };
    upsertNote(safe); if (state.mode === 'cloud') saveDoc('notes', safe); added++;
  });
  // Backup completo também traz modelos, aparência e configurações.
  if (Array.isArray(data.personalTemplates) && data.personalTemplates.length) {
    data.personalTemplates.forEach((t) => {
      if (!personalTemplates.some((x) => x.id === t.id)) { personalTemplates.push(t); persistTemplate(t); }
    });
    savePersonalTemplatesLocal();
  }
  if (data.prefs && typeof data.prefs === 'object') {
    Object.assign(prefs, data.prefs);
    savePrefs(); applyPrefs();
  }
  if (data.settings && typeof data.settings === 'object') {
    state.settings = { ...state.settings, ...data.settings };
    saveSettings();
  }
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
/* Opções de caderno para os seletores, com subcaderno indentado (↳). */
function notebookOptionsHtml(selectedId) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
  const roots = state.notebooks.filter((nb) => !nb.parentId || !state.notebooks.some((x) => x.id === nb.parentId)).sort(byName);
  let html = '<option value=""' + (!selectedId ? ' selected' : '') + '>Caixa de entrada</option>';
  roots.forEach((nb) => {
    html += '<option value="' + nb.id + '"' + (selectedId === nb.id ? ' selected' : '') + '>' +
      esc((nb.icon || '📗') + ' ' + nb.name) + '</option>';
    state.notebooks.filter((x) => x.parentId === nb.id).sort(byName).forEach((child) => {
      html += '<option value="' + child.id + '"' + (selectedId === child.id ? ' selected' : '') + '>↳ ' +
        esc((child.icon || '📗') + ' ' + child.name) + '</option>';
    });
  });
  return html;
}
function openNotebookModal(nb) {
  const wrap = document.createElement('div');
  const hasChildren = state.notebooks.some((x) => x.parentId === nb.id);
  const parentOptions = '<option value="">Nenhum (caderno principal)</option>' +
    state.notebooks
      .filter((x) => x.id !== nb.id && !x.parentId)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
      .map((x) => '<option value="' + x.id + '"' + (nb.parentId === x.id ? ' selected' : '') + '>' +
        esc((x.icon || '📗') + ' ' + x.name) + '</option>').join('');
  wrap.innerHTML =
    '<label>Nome do caderno<input id="m-nb-name" type="text" maxlength="60" value="' + esc(nb.name) + '"></label>' +
    '<label>Ícone<select id="m-nb-icon">' + NOTEBOOK_ICONS.map((i) => '<option value="' + i + '"' + (nb.icon === i ? ' selected' : '') + '>' + i + '</option>').join('') + '</select></label>' +
    '<label>Cor<select id="m-nb-color">' + NOTEBOOK_COLORS.map((c) => '<option value="' + c + '"' + (nb.color === c ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></label>' +
    (hasChildren
      ? '<p class="muted">Este caderno tem subcadernos, então ele fica como caderno principal.</p>'
      : '<label>Dentro de qual caderno (subcaderno)<select id="m-nb-parent">' + parentOptions + '</select></label>');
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
    const parentSel = wrap.querySelector('#m-nb-parent');
    const patch = { ...nb, name: name, icon: wrap.querySelector('#m-nb-icon').value,
      color: wrap.querySelector('#m-nb-color').value,
      parentId: parentSel ? (parentSel.value || null) : (nb.parentId || null),
      updatedAt: nowIso() };
    upsertNotebook(patch); if (state.mode === 'cloud') saveDoc('notebooks', patch);
    closeModal(); renderAll(); toast('Caderno atualizado.');
  });
  const delBtn = document.createElement('button'); delBtn.type = 'button'; delBtn.className = 'btn-danger';
  delBtn.textContent = '🗑️ Excluir caderno';
  delBtn.addEventListener('click', async () => {
    if (!(await appConfirm('Excluir o caderno "' + nb.name + '"? As notas dele vão para a Caixa de entrada.', { title: 'Excluir caderno', okText: 'Excluir caderno', danger: true }))) return;
    state.notes.filter((n) => n.notebookId === nb.id).forEach((n) => {
      const p = { ...n, notebookId: null, updatedAt: nowIso() };
      saveNotePatch(p);
    });
    state.notebooks.filter((x) => x.parentId === nb.id).forEach((child) => {
      const p = { ...child, parentId: null, updatedAt: nowIso() };
      upsertNotebook(p); if (state.mode === 'cloud') saveDoc('notebooks', p);
    });
    state.notebooks = state.notebooks.filter((x) => x.id !== nb.id);
    if (state.mode === 'cloud') deleteDoc('notebooks', nb.id); else persist();
    if (state.viewNotebookId === nb.id) { state.view = 'home'; state.viewNotebookId = null; }
    closeModal(); renderAll(); toast('Caderno excluído.');
  });
  const printBtn = document.createElement('button'); printBtn.type = 'button'; printBtn.className = 'btn-ghost';
  printBtn.textContent = '🖨️ Imprimir caderno inteiro';
  printBtn.addEventListener('click', () => { closeModal(); printNotebook(nb.id); });
  const enexBtn = document.createElement('button'); enexBtn.type = 'button'; enexBtn.className = 'btn-ghost';
  enexBtn.textContent = '🐘 Exportar caderno (.enex, volta ao Evernote)';
  enexBtn.addEventListener('click', () => { closeModal(); exportNotebookEnex(nb.id); });
  wrap.appendChild(pinBtn); wrap.appendChild(dupBtn); wrap.appendChild(printBtn);
  wrap.appendChild(enexBtn); wrap.appendChild(saveBtn); wrap.appendChild(delBtn);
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
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
  const ordered = [];
  state.notebooks.filter((nb) => !nb.parentId || !state.notebooks.some((x) => x.id === nb.parentId))
    .sort(byName).forEach((nb) => {
      ordered.push(nb);
      state.notebooks.filter((x) => x.parentId === nb.id).sort(byName)
        .forEach((child) => ordered.push({ ...child, name: '↳ ' + child.name }));
    });
  const targets = [{ id: null, name: '📥 Caixa de entrada', icon: '' }].concat(ordered);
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
        saveNotePatch(patch);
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
  const totalNotes = activeNotes().length;
  const all = activeNotes()
    .slice().sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)).slice(0, 60);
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
    '<p class="muted graph-legend">Linha verde grossa: link dentro de uma nota apontando para outra · Linha cinza tracejada: notas com a mesma #etiqueta · Clique num nó para abrir a nota.</p>' +
    (totalNotes > 60 ? '<p class="muted graph-legend">⚠️ Você tem ' + totalNotes + ' notas: o grafo mostra as 60 mais recentes para não virar uma bagunça. Use o filtro para achar as outras.</p>' : '') +
    '<div class="graph-legend-nb" id="graph-legend-nb"></div>';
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
    // Agrupa por caderno: cada caderno ganha um pedaço do círculo.
    const groups = new Map();
    visible.forEach((n) => {
      const key = n.notebookId || '__inbox';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    });
    const groupKeys = Array.from(groups.keys());
    const pos = new Map();
    groupKeys.forEach((key, gi) => {
      const members = groups.get(key);
      const centerAngle = (gi / Math.max(groupKeys.length, 1)) * Math.PI * 2 - Math.PI / 2;
      const spread = Math.min(1.6, (members.length / Math.max(visible.length, 1)) * Math.PI * 2);
      members.forEach((n, i) => {
        const a = members.length === 1 ? centerAngle
          : centerAngle - spread / 2 + (i / (members.length - 1)) * spread;
        const r = members.length > 8 && i % 2 === 1 ? R * 0.66 : R;
        pos.set(n.id, { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) });
      });
    });
    const legend = wrap.querySelector('#graph-legend-nb');
    if (legend) {
      legend.innerHTML = groupKeys.map((key) => {
        const nb = state.notebooks.find((x) => x.id === key);
        const name = nb ? nb.name : 'Caixa de entrada';
        const color = nb ? nb.color : '#00a82d';
        return '<span class="graph-legend-item"><i style="background:' + esc(color) + '"></i>' +
          esc(name) + ' (' + groups.get(key).length + ')</span>';
      }).join('');
    }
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
      svg += '<line class="graph-edge-tag" x1="' + pa.x.toFixed(1) + '" y1="' + pa.y.toFixed(1) + '" x2="' + pb.x.toFixed(1) + '" y2="' + pb.y.toFixed(1) + '" stroke-width="1" stroke-dasharray="5 4" />';
    });
    Array.from(linkEdges.values()).forEach((e) => {
      const pa = pos.get(e.a), pb = pos.get(e.b);
      svg += '<line class="graph-edge-link" x1="' + pa.x.toFixed(1) + '" y1="' + pa.y.toFixed(1) + '" x2="' + pb.x.toFixed(1) + '" y2="' + pb.y.toFixed(1) + '" stroke-width="3" />';
    });
    visible.forEach((n) => {
      const p = pos.get(n.id);
      svg += '<g class="graph-node" data-id="' + esc(n.id) + '">' +
        '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="14" fill="' + esc(nbColor(n)) + '" stroke-width="2" />' +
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
          saveNotePatch(patch);
        }
      });
      closeModal(); renderAll(); toast('Etiqueta renomeada em todas as notas.');
    });
    const delBtn = document.createElement('button'); delBtn.type = 'button'; delBtn.className = 'btn-danger btn-small';
    delBtn.textContent = 'Excluir';
    delBtn.addEventListener('click', async () => {
      if (!(await appConfirm('Remover a etiqueta #' + t + ' de todas as notas?', { title: 'Remover etiqueta', okText: 'Remover', danger: true }))) return;
      state.notes.forEach((n) => {
        if ((n.tags || []).includes(t)) {
          const patch = { ...n, tags: n.tags.filter((x) => x !== t), updatedAt: nowIso() };
          saveNotePatch(patch);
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
      saveNotePatch(patch);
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
        saveNotePatch(patch);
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
        const edEl = $('#note-editor');
        syncCheckboxAttrs(edEl);
        const html = cleanEditorHtml(edEl);
        const enc = await encryptHtml(html, pw);
        // As versões antigas guardavam o texto legível: apaga todas ao proteger.
        deleteLocalVersions(n.id);
        deleteCloudVersions(n.id);
        notePasswords[n.id] = pw; decryptedCache[n.id] = html;
        const patch = { ...n, isLocked: true, contentHtml: enc, contentText: '🔒 Nota protegida por senha', updatedAt: nowIso() };
        saveNotePatch(patch);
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
  pinSection.innerHTML = '<h3>🔒 Bloqueio (PIN e biometria)</h3><p class="muted">O Caderno Verde abre sempre na tela de bloqueio, pedindo PIN ou digital/rosto. O Google serve só para sincronizar na nuvem, depois de desbloquear — ninguém entra só clicando nele. O mesmo PIN vale em todos os aparelhos: trocar aqui atualiza os outros ao sincronizar (na nuvem vai só a prova segura do PIN, nunca o PIN em si).</p>' +
    '<p class="muted" id="security-pin-status">' + esc(pinSyncStatusText()) + '</p>' +
    '<label>Novo PIN (4 a 12 dígitos)<input id="m-set-pin" type="password" inputmode="numeric" maxlength="12" autocomplete="off"></label>' +
    '<label>Nome deste aparelho<input id="m-device-name" type="text" maxlength="40" value="' + esc(thisDevice().name || '') + '"></label>' +
    '<div id="security-devices-list"></div>';
  const pinBtn = document.createElement('button'); pinBtn.type = 'button'; pinBtn.className = 'btn-primary';
  pinBtn.textContent = pinHash() ? 'Trocar PIN' : 'Ativar PIN';
  pinBtn.addEventListener('click', async () => {
    const pin = pinSection.querySelector('#m-set-pin').value;
    if (!/^\d{4,12}$/.test(pin)) { toast('O PIN precisa ter de 4 a 12 dígitos.'); return; }
    if (!(await setPinEverywhere(pin))) { toast('Não foi possível guardar o PIN (armazenamento cheio).'); return; }
    closeModal();
    toast(state.mode === 'cloud'
      ? 'PIN trocado: já vale aqui e vai para os outros aparelhos ao sincronizar.'
      : 'PIN trocado neste aparelho. Ao conectar o Google, ele passa a valer em todos.');
  });
  const syncBtn = document.createElement('button'); syncBtn.type = 'button'; syncBtn.className = 'btn-ghost';
  syncBtn.textContent = state.mode === 'cloud'
    ? '☁️ Sincronização com o Google ligada (reconectar)'
    : '☁️ Conectar Google para sincronizar';
  syncBtn.addEventListener('click', () => { closeModal(); signInGoogle(); });
  const lockNowBtn = document.createElement('button'); lockNowBtn.type = 'button'; lockNowBtn.className = 'btn-ghost';
  lockNowBtn.textContent = '🔒 Bloquear agora';
  lockNowBtn.addEventListener('click', () => { closeModal(); lockAppNow('Caderno bloqueado.'); });
  const deviceNameBtn = document.createElement('button'); deviceNameBtn.type = 'button'; deviceNameBtn.className = 'btn-ghost';
  deviceNameBtn.textContent = 'Salvar nome deste aparelho';
  deviceNameBtn.addEventListener('click', () => {
    const dev = thisDevice();
    dev.name = (pinSection.querySelector('#m-device-name').value || '').trim() || deviceNameGuess();
    saveThisDevice(dev);
    publishDeviceState(biometricActiveHere());
    renderSecurityDevices(pinSection.querySelector('#security-devices-list'));
    toast('Nome do aparelho salvo: ' + dev.name + '.');
  });
  const testBioBtn = document.createElement('button'); testBioBtn.type = 'button'; testBioBtn.className = 'btn-ghost';
  testBioBtn.textContent = '👆 Testar a digital/rosto deste aparelho';
  testBioBtn.addEventListener('click', () => { testBiometricHere(); });
  pinSection.appendChild(pinBtn); pinSection.appendChild(deviceNameBtn); pinSection.appendChild(testBioBtn);
  pinSection.appendChild(syncBtn); pinSection.appendChild(lockNowBtn);
  renderSecurityDevices(pinSection.querySelector('#security-devices-list'));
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
  const gavetaBtn = document.createElement('button'); gavetaBtn.type = 'button'; gavetaBtn.className = 'btn-ghost';
  gavetaBtn.textContent = '🧹 Apagar cópia antiga e liberar espaço';
  gavetaBtn.title = 'Depois de conferir as notas na gaveta maior';
  gavetaBtn.addEventListener('click', () => {
    if (!window.CvStore || !CvStore.hasOldCopy()) { toast('Não há cópia antiga para apagar neste aparelho.'); return; }
    if (!confirm('Suas notas já estão na gaveta maior. Apagar a cópia antiga deste aparelho e liberar espaço? Faça isso só depois de conferir que as notas estão todas aqui.')) return;
    toast(CvStore.removeOldCopy()
      ? 'Cópia antiga apagada e espaço liberado. Suas notas continuam na gaveta maior.'
      : 'Não consegui apagar a cópia antiga agora. Nada foi apagado.');
  });
  wrap.appendChild(pinSection); wrap.appendChild(backupBtn); wrap.appendChild(emailBtn); wrap.appendChild(gavetaBtn); wrap.appendChild(saveBtn);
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
    { kind: 'Ação', label: 'Bloquear agora (PIN/biometria)', run: () => lockAppNow('Caderno bloqueado.') },
    { kind: 'Ação', label: 'Conectar Google para sincronizar', run: () => signInGoogle() },
    { kind: 'Ação', label: 'Instalar aplicativo (PWA)', run: () => installPwa() }
  ];
  state.notebooks.forEach((nb) => cmds.push({ kind: 'Caderno', label: (nb.icon || '📗') + ' ' + nb.name, run: () => { state.view = 'notebook'; state.viewNotebookId = nb.id; state.viewTag = null; state.openNoteId = null; renderAll(); } }));
  activeNotes().forEach((n) => cmds.push({ kind: 'Nota', label: n.title || 'Sem título', hint: snippetOf(n).slice(0, 40), run: () => openNote(n.id) }));
  return cmds.concat(extraPaletteCommands());
}
function goView(view) { state.view = view; state.viewNotebookId = null; state.viewTag = null; state.openNoteId = null; renderAll(); pushHistoryState(); }
function openPalette() {
  $('#palette-overlay').classList.remove('hidden');
  const input = $('#palette-input'); input.value = '';
  renderPalette('');
  setTimeout(() => input.focus(), 30);
}
function closePalette() { $('#palette-overlay').classList.add('hidden'); }
function renderPalette(q) {
  const query = norm(q.trim());
  const all = paletteCommands().filter((c) => !query || norm(c.label + ' ' + (c.hint || '')).includes(query));
  paletteItems = all.slice(0, 30);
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
  if (all.length > paletteItems.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = '… e mais ' + (all.length - paletteItems.length) + ' resultado(s). Continue digitando para filtrar.';
    ul.appendChild(li);
  }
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
let audioRecognition = null, audioTranscript = '';
async function toggleAudioRecording(btn) {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    if (audioRecognition) { try { audioRecognition.stop(); } catch (e) {} }
    mediaRecorder.stop();
    btn.classList.remove('recording'); btn.textContent = '🎙️'; btn.title = 'Gravar áudio'; btn.setAttribute('aria-label', 'Gravar áudio');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size) audioChunks.push(e.data); };
    mediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      if (blob.size > 25 * 1024 * 1024) { toast('Áudio muito longo (limite de 25 MB por gravação). Grave em trechos menores.'); return; }
      const transcriptHtml = audioTranscript.trim()
        ? '<p class="audio-transcript">📝 <em>Texto do áudio:</em> ' + esc(audioTranscript.trim()) + '</p>'
        : '';
      const insertAudio = (src) => {
        insertHtmlInEditor('<p><audio controls src="' + src + '"></audio></p>' + transcriptHtml + '<p></p>');
      };
      captureDriveEditorRange();
      const ext = (mediaRecorder.mimeType || '').includes('mp4') ? 'm4a' : 'webm';
      const stored = await storeFilePreferDrive(blob, 'audio-' + Date.now() + '.' + ext,
        blob.type || mediaRecorder.mimeType, 'audio', 'Guardando áudio no seu Drive…');
      if (stored.cancelled) {
        toast('Áudio não inserido. A gravação foi descartada — grave de novo quando quiser.');
        return;
      }
      if (stored.ref) {
        insertHtmlInEditor(driveMediaHtml(stored.ref, 'audio', 'Áudio gravado').replace(/<p><\/p>$/, '') +
          transcriptHtml + '<p></p>');
        hydrateDriveFiles($('#note-editor'));
        toast(transcriptHtml
          ? 'Áudio guardado no Drive, com o texto transcrito embaixo (dá para buscar por ele).'
          : 'Áudio guardado no seu Google Drive e inserido na nota.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => { insertAudio(reader.result); embeddedInsertToast('O áudio'); };
      reader.readAsDataURL(blob);
    };
    // Transcrição ao mesmo tempo, onde o navegador reconhece voz.
    audioTranscript = '';
    audioRecognition = null;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (SR) {
      try {
        audioRecognition = new SR();
        audioRecognition.lang = 'pt-BR';
        audioRecognition.continuous = true;
        audioRecognition.interimResults = false;
        audioRecognition.onresult = (ev) => {
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            if (ev.results[i].isFinal) audioTranscript += ev.results[i][0].transcript + ' ';
          }
        };
        audioRecognition.onerror = () => {};
        audioRecognition.start();
      } catch (e) { audioRecognition = null; }
    }
    mediaRecorder.start();
    btn.classList.add('recording'); btn.textContent = '⏹️'; btn.title = 'Parar gravação'; btn.setAttribute('aria-label', 'Parar gravação');
    toast(audioRecognition ? 'Gravando áudio e escrevendo o texto junto… toque de novo para parar.' : 'Gravando áudio… (este navegador não transcreve; vai só o áudio). Toque de novo para parar.');
  } catch (e) {
    toast('Não foi possível acessar o microfone. Verifique a permissão do navegador.');
  }
}

/* ---------------- eventos ---------------- */
function bindEvents() {
  $('#btn-google-sync').addEventListener('click', signInGoogle);
  $('#btn-lock-now').addEventListener('click', () => lockAppNow('Caderno bloqueado.'));
  $('#btn-logout').addEventListener('click', signOut);
  $('#btn-pin-unlock').addEventListener('click', unlockWithPin);
  $('#pin-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlockWithPin(); });
  $('#btn-pin-create').addEventListener('click', createPinFromLock);
  $('#pin-new-confirm').addEventListener('keydown', (e) => { if (e.key === 'Enter') createPinFromLock(); });
  $('#btn-biometric-setup').addEventListener('click', async () => {
    const ok = await registerBiometric();
    if (ok) await finishUnlock('Digital/rosto ativado. Caderno desbloqueado.');
    else setLockError('Não deu para ativar a digital/rosto agora. Você pode entrar só com o PIN e ativar depois nas configurações.');
  });
  $('#btn-biometric-skip').addEventListener('click', () => finishUnlock('Caderno desbloqueado.'));
  $('#btn-pin-forgot').addEventListener('click', forgotPin);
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
  let searchTimer = null;
  $('#search-input').addEventListener('input', (e) => {
    const value = e.target.value;
    const saveBtn = $('#btn-save-search');
    if (saveBtn) saveBtn.classList.toggle('hidden', !value.trim());
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.query = value;
      if (state.view === 'home' && value.trim()) state.view = 'inbox';
      renderAll();
      document.body.dataset.mobilePanel = 'list';
    }, 180);
  });
  $('#search-input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    // Enter na busca abre a primeira nota do resultado (não a paleta).
    const first = filteredNotes()[0];
    if (first) openNote(first.id);
    else toast('Nenhuma nota encontrada para essa busca.');
  });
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
  $('#btn-back').addEventListener('click', () => { goBackInApp(); });
  $('#note-title').addEventListener('input', scheduleSave);
  $('#note-notebook').addEventListener('change', scheduleSave);
  $('#note-priority').addEventListener('change', scheduleSave);
  $('#note-due').addEventListener('change', scheduleSave);
  $('#note-recurrence').addEventListener('change', scheduleSave);
  $('#note-goal').addEventListener('change', scheduleSave);
  $('#note-reminder').addEventListener('change', scheduleSave);
  $('#note-status').addEventListener('change', scheduleSave);
  $('#note-reminder-repeat').addEventListener('change', scheduleSave);
  $('#note-reminder-early').addEventListener('change', scheduleSave);
  $$('[data-reminder-preset]').forEach((b) => b.addEventListener('click', () => {
    const when = new Date();
    if (b.dataset.reminderPreset === '1h') when.setHours(when.getHours() + 1);
    else if (b.dataset.reminderPreset === 'today20') { when.setHours(20, 0, 0, 0); if (when <= new Date()) when.setDate(when.getDate() + 1); }
    else if (b.dataset.reminderPreset === 'tomorrow9') { when.setDate(when.getDate() + 1); when.setHours(9, 0, 0, 0); }
    else { when.setDate(when.getDate() + 7); when.setHours(9, 0, 0, 0); }
    $('#note-reminder').value = toLocalInputValue(when);
    scheduleSave();
    toast('⏰ Lembrete marcado para ' + fmtDateTime(when.toISOString()) + '.');
  }));
  const ed = $('#note-editor');
  ed.addEventListener('input', scheduleSave);
  ed.addEventListener('click', (e) => {
    if (e.target.matches('input[type="checkbox"]')) {
      if (readMode) { e.preventDefault(); return; } // corpo travado em leitura
      const li = e.target.closest('li');
      if (li) li.classList.toggle('done', e.target.checked);
      if (e.target.checked) e.target.setAttribute('checked', 'checked');
      else e.target.removeAttribute('checked');
      scheduleSave();
    }
  });
  ed.addEventListener('paste', handlePaste);
  $$('.toolbar button[data-cmd]').forEach((b) => b.addEventListener('click', async (e) => {
    e.preventDefault();
    if (readMode) return; // em leitura a formatação fica travada
    ed.focus();
    const cmd = b.dataset.cmd;
    if (cmd === 'checklist') {
      document.execCommand('insertHTML', false, '<ul class="checklist"><li><input type="checkbox"><span>Nova tarefa</span></li></ul><p></p>');
    } else if (cmd === 'createLink') {
      captureSelection();
      const url = await appPrompt('Endereço do link (https://…):', '', { title: 'Inserir link', okText: 'Inserir link', inputType: 'url', placeholder: 'https://…' });
      restoreSelection();
      if (url) document.execCommand('createLink', false, url);
    } else if (cmd === 'math') {
      captureSelection();
      const tex = await appPrompt('Fórmula (ex.: E=mc^2):', '', { title: 'Inserir fórmula', okText: 'Inserir fórmula' });
      restoreSelection();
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
    } else if (cmd === 'dictate') {
      toggleDictation(b);
    } else if (cmd === 'draw') {
      openDrawingModal();
    } else if (cmd === 'attach') {
      $('#tb-attach-file').click();
    } else if (cmd === 'ocr') {
      $('#tb-ocr-file').click();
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
      if (typeof refreshTextSize === 'function') refreshTextSize();
    }
  });
  // Guarda a seleção atual antes de abrir um painel (fórmula, link,
  // tabela): sem isto o clique nesses botões morria com erro e nada
  // abria. Se a seleção já saiu do editor (clique no botão), mantém a
  // última guardada pelo selectionchange.
  function captureSelection() {
    const s = window.getSelection();
    if (s && s.rangeCount && ed.contains(s.anchorNode)) {
      savedRange = s.getRangeAt(0).cloneRange();
    }
  }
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
  async function insertTable() {
    captureSelection();
    const answer = await appPrompt('Tabela: linhas x colunas (ex.: 3x3)', '3x3', { title: 'Inserir tabela', okText: 'Inserir tabela' });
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
    if (file) insertImageFile(file);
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

  /* ---- Tamanho da letra por número, igual ao Excel ---- */
  const selTextSize = $('#sel-text-size');
  let pendingTextSize = null; // escolhido com o cursor parado: vale para o que for digitado
  const FONT_TAG_PT = { 1: 8, 2: 10, 3: 12, 4: 14, 5: 18, 6: 24, 7: 36 };
  function convertFontTags(pt) {
    ed.querySelectorAll('span[style*="xxx-large"]').forEach((sp) => { sp.style.fontSize = (pt || 36) + 'pt'; });
    ed.querySelectorAll('font[size]').forEach((f) => {
      const size = pt && f.getAttribute('size') === '7' ? pt : FONT_TAG_PT[f.getAttribute('size')];
      if (!size) return;
      f.querySelectorAll('[style*="font-size"]').forEach((el) => {
        el.style.removeProperty('font-size');
        if (!el.getAttribute('style')) el.removeAttribute('style');
      });
      const span = document.createElement('span');
      span.style.fontSize = size + 'pt';
      if (f.getAttribute('color')) span.style.color = f.getAttribute('color');
      while (f.firstChild) span.appendChild(f.firstChild);
      f.replaceWith(span);
    });
  }
  function sizePtOf(el) {
    if (!el || el.nodeType !== 1) return null;
    return Math.round(parseFloat(getComputedStyle(el).fontSize) * 0.75);
  }
  function refreshTextSize() {
    if (!selTextSize || document.activeElement === selTextSize) return;
    if (pendingTextSize) { selTextSize.value = String(pendingTextSize.pt); return; }
    const sel = window.getSelection();
    const range = sel && sel.rangeCount && ed.contains(sel.anchorNode) ? sel.getRangeAt(0) : savedRange;
    const sizes = new Set();
    if (range && ed.contains(range.commonAncestorContainer)) {
      if (range.collapsed) {
        const n = range.startContainer;
        const el = n.nodeType === 1
          ? (n.childNodes[range.startOffset] && n.childNodes[range.startOffset].nodeType === 1 ? n.childNodes[range.startOffset] : n)
          : n.parentElement;
        const pt = sizePtOf(el); if (pt) sizes.add(pt);
      } else {
        const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
        let tn;
        while ((tn = walker.nextNode())) {
          if (tn.nodeValue && range.intersectsNode(tn)) { const pt = sizePtOf(tn.parentElement); if (pt) sizes.add(pt); }
        }
      }
    }
    if (!sizes.size) { const pt = sizePtOf(ed); if (pt) sizes.add(pt); }
    if (sizes.size !== 1) { selTextSize.value = ''; return; } // tamanhos misturados: em branco, igual ao Excel
    const pt = [...sizes][0];
    selTextSize.querySelectorAll('option[data-temp]').forEach((o) => { if (Number(o.value) !== pt) o.remove(); });
    if (!selTextSize.querySelector('option[value="' + pt + '"]')) {
      const o = document.createElement('option');
      o.value = String(pt); o.textContent = String(pt); o.dataset.temp = '1';
      const next = [...selTextSize.options].find((x) => x.value && Number(x.value) > pt);
      selTextSize.insertBefore(o, next || null);
    }
    selTextSize.value = String(pt);
  }
  if (selTextSize) selTextSize.addEventListener('change', () => {
    const pt = Number(selTextSize.value);
    if (!pt) { refreshTextSize(); return; }
    restoreSelection();
    const sel = window.getSelection();
    if (!sel.rangeCount || !ed.contains(sel.anchorNode)) {
      const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false);
      sel.removeAllRanges(); sel.addRange(r);
    }
    convertFontTags(null);
    try { document.execCommand('styleWithCSS', false, false); } catch (err) {}
    document.execCommand('fontSize', false, '7');
    try { document.execCommand('styleWithCSS', false, true); } catch (err) {}
    convertFontTags(pt);
    const sel2 = window.getSelection();
    pendingTextSize = sel2.isCollapsed && ed.contains(sel2.anchorNode)
      ? { pt: pt, node: sel2.anchorNode, offset: sel2.anchorOffset } : null;
    if (sel2.rangeCount && ed.contains(sel2.anchorNode)) savedRange = sel2.getRangeAt(0).cloneRange();
    selTextSize.value = String(pt);
    scheduleSave();
  });
  ed.addEventListener('input', () => {
    if (pendingTextSize && ed.querySelector('font[size="7"], span[style*="xxx-large"]')) {
      convertFontTags(pendingTextSize.pt);
      pendingTextSize = null;
    }
  });
  document.addEventListener('selectionchange', () => {
    if (!pendingTextSize) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ed.contains(sel.anchorNode) &&
        (sel.anchorNode !== pendingTextSize.node || sel.anchorOffset !== pendingTextSize.offset)) {
      if (ed.querySelector('font[size="7"], span[style*="xxx-large"]')) convertFontTags(pendingTextSize.pt);
      pendingTextSize = null;
    }
  });
  $('#btn-record-audio').addEventListener('click', (e) => toggleAudioRecording(e.currentTarget));
  $('#tag-input').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const n = currentNote(); if (!n) return;
    const tag = e.target.value.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
    if (tag && !(n.tags || []).includes(tag)) {
      const patch = { ...n, tags: [...(n.tags || []), tag], updatedAt: nowIso() };
      saveNotePatch(patch);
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
      readMode = true; // nota existente desbloqueada abre em leitura
      renderEditor();
    } catch (e) {
      err.textContent = 'Senha incorreta.';
      err.classList.remove('hidden');
    }
  });
  $('#lock-password').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-unlock-note').click(); });
  $('#btn-duplicate').addEventListener('click', async () => {
    const n = currentNote(); if (!n) return;
    await saveOpenNote();
    const edEl = $('#note-editor');
    syncCheckboxAttrs(edEl);
    const copy = newNote({
      title: (n.title || 'Sem título') + ' (cópia)', contentHtml: cleanEditorHtml(edEl),
      contentText: plainTextOf(cleanEditorHtml(edEl)), tags: [...(n.tags || [])],
      notebookId: n.notebookId, isFavorite: false, isPinned: false, isArchived: false, isLocked: false,
      priority: n.priority, dueDate: n.dueDate, recurrence: n.recurrence, reminderAt: null
    });
    openNote(copy.id); toast('Nota duplicada.');
  });
  $('#btn-move').addEventListener('click', openMoveModal);
  $('#btn-export').addEventListener('click', async () => {
    const n = currentNote(); if (!n) return;
    await saveOpenNote();
    const edEl = $('#note-editor'); syncCheckboxAttrs(edEl);
    exportMarkdown({ ...n, contentHtml: cleanEditorHtml(edEl) });
  });
  $('#btn-export-pdf').addEventListener('click', async () => { await saveOpenNote(); await preparePrint(); window.print(); });
  $('#btn-trash').addEventListener('click', () => { const n = currentNote(); if (n) trashNote(n); });
  $('#btn-restore').addEventListener('click', () => { const n = currentNote(); if (n) restoreNote(n); });
  $('#btn-delete-forever').addEventListener('click', () => { const n = currentNote(); if (n) deleteForever(n); });
  $('#btn-empty-trash').addEventListener('click', () => emptyTrashForever());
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
    if (!state.pinUnlocked) return; // bloqueado: nenhum atalho abre nada
    const mod = e.ctrlKey || e.metaKey;
    if (shortcutMatches(e, shortcutFor('palette'))) { e.preventDefault(); openPalette(); return; }
    if (e.key === 'Escape') { closePalette(); closeModal(); closeOverlays(); return; }
    if ($('#app').classList.contains('hidden')) return;
    if (shortcutMatches(e, shortcutFor('newNote'))) { e.preventDefault(); const n = newNote(); openNote(n.id); return; }
    if (shortcutMatches(e, shortcutFor('search'))) {
      e.preventDefault();
      // A busca mora na coluna da lista: no celular, mostra essa coluna antes.
      document.body.dataset.mobilePanel = 'list';
      $('#sidebar').classList.remove('open');
      $('#search-input').focus();
      return;
    }
    if (shortcutMatches(e, shortcutFor('find')) && state.openNoteId) { e.preventDefault(); openFindBar(); return; }
    if (shortcutMatches(e, shortcutFor('save'))) { e.preventDefault(); if (state.openNoteId) saveOpenNote(); }
  });
  // Fechar/esconder a página não pode perder o que foi digitado:
  // grava o rascunho de emergência na hora e tenta salvar a nota.
  const flushOnHide = () => {
    if (!state.openNoteId) return;
    writeDraft();
    if (editorState.dirty) saveOpenNote();
  };
  window.addEventListener('beforeunload', flushOnHide);
  window.addEventListener('pagehide', flushOnHide);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); flushOnHide(); }
    else {
      // Voltou para o aplicativo depois do tempo da trava automática:
      // pede PIN/biometria de novo.
      if (state.pinUnlocked && prefs.autoLockMin && hiddenAt &&
          Date.now() - hiddenAt >= prefs.autoLockMin * 60 * 1000) {
        lockAppNow('Caderno travado: passou o tempo da trava automática.');
        return;
      }
      checkRemindersNow();
    }
  });
}

/* ---------------- boot ---------------- */
function boot() {
  // A tela de bloqueio já nasce visível no HTML: é a primeira coisa
  // ao abrir, sempre. A conta Google (se já estiver conectada) só
  // sincroniza por trás dela; as notas só aparecem depois do PIN
  // ou da biometria.
  try { bindEvents(); initExtras(); } catch (e) { console.error('Falha ao ligar os botões:', e); }
  updateNetStatus();
  registerServiceWorker();
  showLockScreen();
  if (FIREBASE_READY && initFirebase()) {
    auth.onAuthStateChanged((user) => {
      if (user) {
        if (!emailAllowed(user.email)) {
          auth.signOut().catch(() => {});
          if (!state.user) enterApp({ name: 'Modo local', email: '' }, 'local');
          setLockError(emailDeniedMessage());
          return;
        }
        enterApp({ uid: user.uid, name: user.displayName, email: user.email, photo: user.photoURL }, 'cloud');
        subscribeCloud();
      } else if (!state.user || state.mode === 'cloud') {
        // Sem conta conectada: modo local atrás do bloqueio. Conectar
        // o Google para sincronizar é dentro do app, já desbloqueado.
        enterApp({ name: 'Modo local', email: '' }, 'local');
      }
      updateGoogleSyncButton();
    });
    handleMainGoogleRedirectReturn();
  } else {
    // Sem nuvem (sem internet na 1ª abertura ou Firebase não
    // configurado): modo local atrás do bloqueio, sem perder nada.
    enterApp({ name: 'Modo local', email: '' }, 'local');
    updateGoogleSyncButton();
    handleMainGoogleRedirectReturn();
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
  autoLockMin: 1,           // ligada de fábrica: 1 min (0 = desligado; 1/5/15/30)
  listMode: 'list',         // list | grid | compact
  sidebarWidth: 280,
  listWidth: 340,
  printTags: true,
  printDate: true,
  printHideDone: false
}, (() => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); } catch (e) { return {}; } })());
function savePrefs() { safeSetItem(PREFS_KEY, JSON.stringify(prefs), 'a aparência'); syncPrefsToCloud(); }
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
  const views = ['home', 'inbox', 'tasks', 'alltasks', 'kanban', 'favorites', 'locked', 'archived', 'reminders', 'recent', 'deadlines', 'trash', 'notebook'];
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
  { id: 'overdue', label: '⏰ Atrasada', test: (n) => !!n.dueDate && n.dueDate < todayIsoLocal() }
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
    const p = getChecklistProgress(n.contentHtml, n.id + '|' + n.updatedAt);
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
async function deleteOldTrash() {
  const limit = Date.now() - 30 * 24 * 3600 * 1000;
  const old = trashedNotes().filter((n) => new Date(n.trashedAt).getTime() < limit);
  if (!old.length) { toast('Nenhuma nota com mais de 30 dias na lixeira.'); return; }
  if (!(await appConfirm('Apagar para sempre ' + old.length + ' nota(s) com mais de 30 dias na lixeira?', { title: 'Limpar a lixeira', okText: 'Apagar para sempre', danger: true }))) return;
  const ids = new Set(old.map((n) => n.id));
  old.forEach((n) => { if (state.mode === 'cloud') deleteDoc('notes', n.id); });
  state.notes = state.notes.filter((n) => !ids.has(n.id));
  if (state.mode === 'local') persist();
  if (ids.has(state.openNoteId)) state.openNoteId = null;
  renderAll();
  toast(old.length + ' nota(s) apagada(s) para sempre.');
}
async function batchMerge() {
  const notes = selectedBatchNotes();
  if (notes.length < 2) { toast('Selecione pelo menos 2 notas para juntar.'); return; }
  if (notes.some((n) => n.isLocked)) { toast('Notas com senha não podem ser juntadas. Desmarque a nota protegida.'); return; }
  if (!(await appConfirm('Juntar ' + notes.length + ' notas em uma só? As originais vão para a lixeira (dá para desfazer).', { title: 'Juntar notas', okText: 'Juntar' }))) return;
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
  const originalDay = d.getDate();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let guard = 0;
  do {
    if (n.recurrence === 'weekly') d.setDate(d.getDate() + 7);
    else {
      // Mensal com trava no último dia do mês: 31/jan vira 28/fev, não 3/mar.
      d.setDate(1);
      d.setMonth(d.getMonth() + 1);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(originalDay, lastDay));
    }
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
/* HTML limpo para salvar: sem botões de enfeite do editor e com o código
 * original dos diagramas/fórmulas de volta (o desenho é só exibição). */
function cleanEditorHtml(ed) {
  const clone = ed.cloneNode(true);
  clone.querySelectorAll('.no-save').forEach((el) => el.remove());
  clone.querySelectorAll('pre').forEach((pre) => pre.classList.remove('has-copy'));
  clone.querySelectorAll('pre.mermaid').forEach((pre) => {
    if (pre.dataset.source) pre.textContent = pre.dataset.source;
    pre.removeAttribute('data-source');
    pre.removeAttribute('data-rendered');
    pre.removeAttribute('data-processed');
    pre.removeAttribute('id');
  });
  clone.querySelectorAll('.math-block').forEach((el) => {
    const tex = el.dataset.katex || '';
    if (tex) el.textContent = '$$' + tex + '$$';
    el.removeAttribute('data-rendered');
  });
  // Arquivo do Drive: salva só a referência privada, nunca a cópia temporária
  // (object URL) usada para mostrar a imagem/áudio neste aparelho.
  clone.querySelectorAll('img[data-drive-id], audio[data-drive-id], video[data-drive-id]').forEach((el) => {
    el.removeAttribute('src');
    el.removeAttribute('data-drive-loaded');
    el.classList.remove('drive-loading', 'drive-error');
  });
  clone.querySelectorAll('.attachment[data-drive-id] a').forEach((link) => {
    link.setAttribute('href', '#');
  });
  return clone.innerHTML;
}

/* ---------------- colar mantendo a formatação ---------------- */
const PASTE_ALLOWED = {
  P: 1, BR: 1, DIV: 1, SPAN: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, STRIKE: 1,
  H1: 1, H2: 1, H3: 1, H4: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, PRE: 1, CODE: 1,
  A: 1, IMG: 1, TABLE: 1, THEAD: 1, TBODY: 1, TR: 1, TH: 1, TD: 1, HR: 1, SUB: 1, SUP: 1, INPUT: 1,
  AUDIO: 1, VIDEO: 1, MARK: 1, DETAILS: 1, SUMMARY: 1
};
/* Estilos seguros que sobrevivem ao colar (cor, marca-texto, alinhamento…).
 * Qualquer outro estilo é removido; valores são validados um a um. */
function sanitizeStyle(styleText) {
  const allowed = {
    'color': /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/i,
    'background-color': /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/i,
    'background': /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/i,
    'text-align': /^(left|right|center|justify)$/i,
    'font-weight': /^(bold|bolder|normal|[1-9]00)$/i,
    'font-style': /^(italic|normal)$/i,
    'text-decoration': /^(underline|line-through|none)( (underline|line-through))*$/i,
    'font-size': /^[\d.]+(px|pt|em|rem|%)$/i
  };
  const kept = [];
  String(styleText || '').split(';').forEach((decl) => {
    const idx = decl.indexOf(':');
    if (idx === -1) return;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (allowed[prop] && allowed[prop].test(value)) kept.push(prop + ': ' + value);
  });
  return kept.join('; ');
}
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
        if (name === 'style') {
          const clean = sanitizeStyle(attr.value);
          if (clean) child.setAttribute('style', clean);
          else child.removeAttribute('style');
          return;
        }
        const keep =
          (tag === 'A' && name === 'href' && /^(https?:|mailto:|#nv-note:|data:(application|text)\/)/i.test(attr.value)) ||
          (tag === 'A' && (name === 'data-note-id' || name === 'class' || name === 'download')) ||
          (['IMG', 'AUDIO', 'VIDEO', 'A', 'P'].includes(tag) &&
            ['data-drive-id', 'data-drive-name', 'data-drive-size', 'data-drive-type', 'data-drive-kind'].includes(name) &&
            (name !== 'data-drive-id' || /^[A-Za-z0-9_-]{10,}$/.test(attr.value))) ||
          (tag === 'P' && name === 'contenteditable' && attr.value === 'false') ||
          (tag === 'IMG' && name === 'src' && /^(data:image\/|https?:)/i.test(attr.value)) ||
          (tag === 'IMG' && name === 'alt') ||
          ((tag === 'AUDIO' || tag === 'VIDEO') && name === 'src' && /^(data:(audio|video)\/|https?:)/i.test(attr.value)) ||
          ((tag === 'AUDIO' || tag === 'VIDEO') && name === 'controls') ||
          (tag === 'INPUT' && (name === 'type' || name === 'checked')) ||
          ((tag === 'TD' || tag === 'TH') && (name === 'colspan' || name === 'rowspan') && /^\d{1,2}$/.test(attr.value)) ||
          (name === 'class' && /^(checklist|done|callout|accordion|note-link|math-block|mermaid|attachment|drawing|drive-file|drive-attachment|attachment-open|att-open-hint|photo-caption|img-small|img-medium|img-large|audio-transcript)/.test(attr.value)) ||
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
function insertImageHtml(src) {
  insertHtmlInEditor('<p><img src="' + src + '" alt=""></p><p></p>');
}
async function insertImageDataUrl(dataUrl, options) {
  const opts = options || {};
  /* Sem Drive, a imagem vai embutida (base64): se for grande ou a
   * nota estiver perto do limite, pergunta antes mostrando o
   * tamanho final — nunca embute em silêncio. */
  if (!opts.alreadyDecided && state.mode === 'cloud') {
    const approxFileBytes = Math.round(dataUrl.length * 0.75);
    if (embedNeedsWarning(approxFileBytes, currentOpenNoteBytes())) {
      const choice = await chooseEmbedOrDrive({
        name: opts.name || 'Imagem', fileSize: approxFileBytes,
        currentBytes: currentOpenNoteBytes(), driveError: lastDriveError
      });
      if (choice === 'cancel') { toast('Imagem não inserida.'); return; }
      if (choice === 'drive') {
        try {
          const blob = dataUrlToBlob(dataUrl);
          const ref = await tryStoreDriveFile(blob, opts.fileName || ('foto-' + Date.now() + '.jpg'),
            blob.type || 'image/jpeg', 'imagem', 'Guardando foto no seu Drive…', { explain: false });
          if (ref) {
            insertDriveMedia(ref, 'imagem', 'Foto');
            toast('Foto guardada no seu Google Drive e inserida na nota.');
            return;
          }
        } catch (e) { /* cai para o aviso abaixo */ }
        toast('⚠️ Não deu para guardar a foto no Drive agora, então ela não foi inserida. Tente de novo conectado à internet.');
        return;
      }
    }
  }
  insertImageHtml(dataUrl);
  embeddedInsertToast('A imagem');
}
function insertImageFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = async () => {
      const scale = Math.min(1, 1200 / img.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      captureDriveEditorRange();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      const stored = await storeFilePreferDrive(blob, 'foto-' + Date.now() + '.jpg', 'image/jpeg', 'imagem',
        'Guardando foto no seu Drive…');
      if (stored.cancelled) { toast('Foto não inserida.'); return; }
      if (stored.ref) {
        insertDriveMedia(stored.ref, 'imagem', 'Foto');
        toast('Foto guardada no seu Google Drive e inserida na nota.');
        return;
      }
      insertImageDataUrl(canvas.toDataURL('image/jpeg', 0.82), { alreadyDecided: true });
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
  // As sugestões moram dentro de "Mais detalhes da nota" (recolhido),
  // para a nota começar mais para cima; o título avisa quando há alguma.
  const summary = document.querySelector('#note-details > summary');
  if (summary) {
    summary.textContent = suggestions.length
      ? 'Mais detalhes da nota · ' + suggestions.length + (suggestions.length === 1 ? ' etiqueta sugerida' : ' etiquetas sugeridas')
      : 'Mais detalhes da nota';
  }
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
/* Texto sem acentos e sem maiúsculas, com mapa de posições para o original
 * (para localizar "cafe" e achar "café", igual à busca de notas). */
function normWithMap(text) {
  let out = '';
  const map = [];
  for (let i = 0; i < text.length; i++) {
    const n = norm(text[i]);
    for (let j = 0; j < n.length; j++) { out += n[j]; map.push(i); }
  }
  map.push(text.length);
  return { text: out, map: map };
}
function computeFindHits(q) {
  findState.hits = [];
  findState.query = q;
  if (!q) return;
  const needle = norm(q);
  if (!needle) return;
  editorTextNodes().forEach((node) => {
    const { text: hay, map } = normWithMap(node.textContent);
    let i = hay.indexOf(needle);
    while (i !== -1) {
      findState.hits.push({ node: node, start: map[i], end: map[i + needle.length] });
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
  const pane = $('#note-editor');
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
  // Usa os mesmos acertos do localizar (sem acentos, sem maiúsculas),
  // substituindo de trás para frente para não bagunçar as posições.
  computeFindHits(q);
  const hits = findState.hits.slice().reverse();
  hits.forEach((hit) => {
    const t = hit.node.textContent;
    hit.node.textContent = t.slice(0, hit.start) + replacement + t.slice(hit.end);
  });
  if (hits.length) scheduleSave();
  refreshFind(false);
  toast(hits.length ? hits.length + ' ocorrência(s) substituída(s).' : 'Nada para substituir.');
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
    // Dentro de tabela, Tab pula para a próxima célula (Shift+Tab volta);
    // na última célula, cria uma linha nova.
    const selTab = window.getSelection();
    const anchorEl = selTab && selTab.anchorNode
      ? (selTab.anchorNode.nodeType === 1 ? selTab.anchorNode : selTab.anchorNode.parentElement) : null;
    const cell = anchorEl && anchorEl.closest ? anchorEl.closest('td, th') : null;
    if (cell) {
      const table = cell.closest('table');
      const cells = Array.from(table.querySelectorAll('th, td'));
      const idx = cells.indexOf(cell);
      let target = cells[idx + (e.shiftKey ? -1 : 1)];
      if (!target && !e.shiftKey) {
        const row = cell.closest('tr');
        const newRow = document.createElement('tr');
        for (let i = 0; i < row.children.length; i++) {
          const td = document.createElement('td');
          td.innerHTML = '<br>';
          newRow.appendChild(td);
        }
        row.parentElement.appendChild(newRow);
        target = newRow.children[0];
        scheduleSave();
      }
      if (target) {
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(false);
        selTab.removeAllRanges(); selTab.addRange(range);
        target.scrollIntoView({ block: 'nearest' });
        showTableTools(table);
      }
      return;
    }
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
    const pane = $('#note-editor');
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
/* Nasce em leitura: nota restaurada ao reabrir o app abre com a
 * edição fechada e o botão "Habilitar edição" visível. */
let readMode = true;
function setReadMode(on) {
  // Concluir edição grava o que estava sendo digitado antes de travar.
  if (on && !readMode && state.openNoteId && editorState.dirty) saveOpenNote();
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
  if (btn) btn.textContent = readMode ? '✏️ Habilitar edição' : '✓ Concluir edição';
  const banner = $('#read-mode-banner');
  if (banner) banner.classList.toggle('hidden', !readMode);
  // Etiquetas/prioridade/vencimento continuam visíveis no modo leitura,
  // mas sem aceitar edição (nem por teclado).
  $$('#view-editor .editor-meta, #view-editor .note-details-grid').forEach((el) => { el.inert = readMode; });
  // Em leitura a formatação trava (ícones de formatar/inserir, tamanho
  // da letra e cores), mas as ações da nota na fileira continuam
  // clicáveis, como já era quando moravam no ··· Mais.
  $$('.toolbar > button.tb-btn:not(.tb-note-action), .toolbar > select.tb-text-size, .toolbar > input[type="color"]')
    .forEach((el) => { el.disabled = readMode; });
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
  hydrateDriveFiles($('#slides-body'));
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
    hydrateDriveFiles(wrap);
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
    for (const n of usable) {
      let name = noteFileName(n, '.md');
      if (used[name]) name = name.replace(/\.md$/, '') + '-' + n.id.slice(0, 4) + '.md';
      used[name] = 1;
      zip.file(name, '# ' + (n.title || 'Sem título') + '\n\n' + htmlToMarkdown(n.contentHtml));
      const resolved = await resolveDriveHtml(n.contentHtml || '');
      zip.file(name.replace(/\.md$/, '.html'), styledNoteHtml(n, sanitizeHtml(resolved)));
    }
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
    holder.innerHTML = '<h1>' + esc(n.title || 'Sem título') + '</h1>' +
      await resolveDriveHtml(cleanEditorHtml($('#note-editor')));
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
    ['🌐 HTML estilizado (.html)', async () => {
      const resolved = await resolveDriveHtml(html);
      downloadFile(noteFileName(n, '.html'), styledNoteHtml(n, sanitizeHtml(resolved)), 'text/html;charset=utf-8');
      toast('HTML da nota baixado.');
    }],
    ['🖼 Imagem PNG da nota', () => exportNotePng()],
    ['🖨️ PDF / Imprimir', async () => { await preparePrint(); window.print(); }],
    ['✉️ Enviar nota por e-mail', () => {
      const subject = encodeURIComponent(n.title || 'Nota do Caderno Verde');
      const fullText = plainTextOf(html);
      const body = encodeURIComponent(fullText.slice(0, 6000));
      if (fullText.length > 6000) {
        toast('⚠️ A nota é longa: o e-mail leva só os primeiros 6.000 caracteres. Para mandar inteira, exporte em Markdown ou ZIP e anexe.');
      }
      window.location.href = 'mailto:?subject=' + subject + '&body=' + body;
    }],
    ['📋 Copiar com formatação', async () => {
      try {
        const resolved = await resolveDriveHtml(html);
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([resolved], { type: 'text/html' }),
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
  const startAt = window.__cvImportOffset || 0;
  for (const entry of entries.slice(startAt, startAt + 300)) {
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
  if (!text) text = (await appPrompt('Cole o texto da nota aqui:', '', { title: 'Nota da área de transferência', okText: 'Criar nota', multiline: true })) || '';
  if (!text.trim()) { toast('Área de transferência vazia.'); return; }
  const firstLine = text.trim().split('\n')[0];
  const html = text.split(/\n{2,}/).map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
  const note = newNote({ title: firstLine.slice(0, 80), contentHtml: html, contentText: text });
  openNote(note.id);
  toast('Nota criada da área de transferência.');
}

/* ---------------- modelos pessoais (sincronizam na nuvem) ---------------- */
let personalTemplates = (() => {
  try { return JSON.parse(CvStore.get(TEMPLATES_KEY) || '[]'); } catch (e) { return []; }
})();
function savePersonalTemplatesLocal() {
  safeSetItem(TEMPLATES_KEY, JSON.stringify(personalTemplates), 'os modelos pessoais');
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
async function saveAsTemplate() {
  const n = currentNote(); if (!n) return;
  if (n.isLocked) { toast('Nota com senha não pode virar modelo.'); return; }
  if (personalTemplates.length >= 15) { toast('Você já tem 15 modelos pessoais (o limite). Exclua um na tela inicial.'); return; }
  const name = await appPrompt('Nome do modelo:', n.title || 'Meu modelo', { title: 'Salvar como modelo', okText: 'Salvar modelo' });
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
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!(await appConfirm('Excluir o modelo “' + t.label + '”?', { title: 'Excluir modelo', okText: 'Excluir', danger: true }))) return;
      personalTemplates = personalTemplates.filter((x) => x.id !== t.id);
      savePersonalTemplatesLocal();
      if (state.mode === 'cloud' && db && state.user) {
        db.collection('users').doc(state.user.uid).collection('templates').doc(t.id).delete().catch(() => {});
      }
      renderHome();
    });
    b.appendChild(del);
    b.addEventListener('click', () => {
      const tplHtml = applyTemplateVars(t.html || '<p></p>');
      const note = newNote({
        title: applyTemplateVars(t.title || t.label), contentHtml: tplHtml,
        contentText: plainTextOf(tplHtml), tags: [...(t.tags || [])]
      });
      openNote(note.id);
      toast('Nota criada a partir do seu modelo.');
    });
    grid.appendChild(b);
  });
}

/* ---------------- impressão com opções ---------------- */
async function preparePrint() {
  const n = currentNote();
  const head = $('#print-header');
  // O cabeçalho precisa morar dentro do painel do editor para aparecer na
  // impressão (fora dele, a regra de visibilidade o escondia).
  const pane = $('#editor-pane');
  if (head && pane && head.parentElement !== pane) pane.insertBefore(head, pane.firstChild);
  if (head && n) {
    head.innerHTML = '<h1>' + esc(n.title || 'Sem título') + '</h1>' +
      (prefs.printDate ? '<p>Impresso em ' + new Date().toLocaleDateString('pt-BR') + ' · Caderno Verde</p>' : '') +
      (prefs.printTags && n.tags && n.tags.length ? '<p>' + n.tags.map((t) => '#' + esc(t)).join(' ') + '</p>' : '');
  }
  document.body.classList.toggle('print-hide-done', !!prefs.printHideDone);
  // Imagens/áudios do Drive já abertos neste aparelho entram na impressão;
  // os que não der para carregar ficam como aviso claro na própria nota.
  await hydrateDriveFiles($('#note-editor'));
}

/* ---------------- guia de atalhos ---------------- */
function openShortcutsModal() {
  const wrap = document.createElement('div');
  const rows = [
    [shortcutFor('newNote'), 'Nova nota'],
    [shortcutFor('search'), 'Buscar notas'],
    [shortcutFor('palette'), 'Paleta de comandos'],
    [shortcutFor('find'), 'Localizar e substituir na nota aberta'],
    [shortcutFor('save'), 'Salvar agora'],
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
  safeSetItem(WEBAUTHN_KEY, JSON.stringify(data), 'a digital/rosto');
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
    data.disabled = false;
    data.bioStateAt = Date.now();
    if (!data.deviceSecret) data.deviceSecret = b64encode(crypto.getRandomValues(new Uint8Array(32)));
    saveWebAuthnData(data);
    publishDeviceState(true);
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
  if (!data || !data.credentialId || data.disabled) return false;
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
  if (pinBtn) pinBtn.classList.toggle('hidden',
    !(available && data && data.credentialId && !data.disabled && lockScreenMode() === 'unlock'));
  const noteBtn = $('#btn-unlock-biometric');
  const n = currentNote();
  const hasSaved = !!(data && data.notePasswords && n && data.notePasswords[n.id]);
  if (noteBtn) noteBtn.classList.toggle('hidden', !(available && data && data.credentialId && !data.disabled && hasSaved));
}

/* Trava automática depois de um tempo parado (se houver PIN). */
let autoLockTimer = null;
function armAutoLock() {
  clearTimeout(autoLockTimer);
  if (!prefs.autoLockMin) return;
  autoLockTimer = setTimeout(() => {
    if (!pinHash() || !state.pinUnlocked) return;
    lockAppNow('Caderno travado por inatividade.');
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
    [['auto', 'Automático (segue o aparelho)']].concat(CV_THEMES.map((t) => [t[0], t[1] + (t[2] ? ' (escuro)' : ' (claro)')]))
      .map(([v, l]) => '<option value="' + v + '"' + (prefs.theme === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
    '<p class="muted">São 50 temas harmoniosos (25 claros e 25 escuros). Toque num tema da grade abaixo para aplicar na hora. A cor de destaque manual só vale no tema Automático — nos temas da grade, tudo combina sozinho.</p><div id="cv-theme-gallery" class="cv-theme-gallery"></div>' +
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
  const hasBio = biometricActiveHere();
  sec.innerHTML += '<p class="muted">Desbloqueie com a digital ou o rosto deste aparelho. A digital é só deste aparelho e não vai para os outros — cada um ativa a sua. ' +
    'A senha da nota continua valendo em qualquer aparelho.</p>' +
    '<label>Travar automaticamente depois de parado<select id="m-pref-autolock">' +
    [[0, 'Nunca'], [1, '1 minuto'], [5, '5 minutos'], [15, '15 minutos'], [30, '30 minutos']]
      .map(([v, l]) => '<option value="' + v + '"' + (Number(prefs.autoLockMin) === v ? ' selected' : '') + '>' + l + '</option>').join('') +
    '</select></label><p class="muted">Ao voltar depois desse tempo, ou ao fechar e abrir, o caderno pede PIN ou digital/rosto de novo.</p>';
  const bioBtn = document.createElement('button');
  bioBtn.type = 'button'; bioBtn.className = 'btn-primary';
  bioBtn.textContent = hasBio ? '👆 Digital/rosto já ativado (reativar)' : '👆 Ativar digital / rosto';
  bioBtn.addEventListener('click', async () => { await registerBiometric(); });
  const bioOff = document.createElement('button');
  bioOff.type = 'button'; bioOff.className = 'btn-ghost'; bioOff.textContent = 'Remover digital/rosto deste aparelho';
  bioOff.addEventListener('click', () => {
    removeBiometricHere();
    toast('Digital/rosto removido deste aparelho.');
  });
  const bioTest = document.createElement('button');
  bioTest.type = 'button'; bioTest.className = 'btn-ghost'; bioTest.textContent = '👆 Testar a digital/rosto deste aparelho';
  bioTest.addEventListener('click', () => { testBiometricHere(); });
  const lockSave = document.createElement('button');
  lockSave.type = 'button'; lockSave.className = 'btn-primary'; lockSave.textContent = 'Salvar trava automática';
  lockSave.addEventListener('click', () => {
    prefs.autoLockMin = parseInt(sec.querySelector('#m-pref-autolock').value, 10);
    prefs.autoLockExplicit = true; // escolha da pessoa: respeitada nas migrações
    prefs.autoLockDefaultV3 = true;
    savePrefs(); armAutoLock();
    toast(prefs.autoLockMin ? 'Trava automática em ' + prefs.autoLockMin + (prefs.autoLockMin === 1 ? ' minuto.' : ' minutos.') : 'Trava automática desligada.');
  });
  sec.appendChild(bioBtn); sec.appendChild(bioTest); sec.appendChild(bioOff); sec.appendChild(lockSave);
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


/* ---------------- distribuição dos botões ----------------
 * Menus suspensos (modelos da Nova Nota, Exportar e ⋯ Mais), botão
 * Comandos, Reordenar e faixa do modo leitura. Os botões dentro dos
 * menus são os mesmos de antes (mesmos IDs e handlers): só mudaram
 * de lugar, nenhuma ação foi removida. */
function updateEditorFlagButtons(n) {
  if (!n) return;
  const fav = $('#btn-favorite');
  if (fav) {
    fav.textContent = n.isFavorite ? '★' : '☆';
    fav.title = n.isFavorite ? 'Favoritado — toque para desfavoritar' : 'Favoritar';
    fav.setAttribute('aria-label', fav.title);
    fav.setAttribute('aria-pressed', String(!!n.isFavorite));
    fav.classList.toggle('active', !!n.isFavorite);
  }
  const pin = $('#btn-pin');
  if (pin) {
    pin.textContent = '📌';
    pin.title = n.isPinned ? 'Fixado no topo — toque para desafixar' : 'Fixar no topo';
    pin.setAttribute('aria-label', pin.title);
    pin.setAttribute('aria-pressed', String(!!n.isPinned));
    pin.classList.toggle('active', !!n.isPinned);
  }
  // Os atalhos na fileira de formatação mostram o mesmo estado.
  [['btn-pin', !!n.isPinned, pin && pin.title], ['btn-favorite', !!n.isFavorite, fav && fav.title]]
    .forEach(([target, on, title]) => {
      const proxy = document.querySelector('.toolbar > button[data-click-target="' + target + '"]');
      if (!proxy) return;
      proxy.classList.toggle('active', on);
      proxy.setAttribute('aria-pressed', String(on));
      if (title) { proxy.title = title; proxy.setAttribute('aria-label', title); }
    });
}
/* Menu suspenso por cima de tudo: posição fixa calculada a partir do
 * botão, presa dentro da tela. Antes ele era absoluto dentro da área
 * que rola da lateral e abria cortado/escondido atrás da lista. */
function positionDropdownMenu(panel, trigger) {
  if (!panel || !trigger || panel.classList.contains('hidden')) return;
  const margin = 8;
  // Menu com muitos itens abre em duas colunas, sem rolar por dentro.
  const itemCount = panel.querySelectorAll('.dropdown-item:not(.hidden)').length;
  panel.classList.toggle('dropdown-wide', itemCount > 12);
  const rect = trigger.getBoundingClientRect();
  panel.style.maxHeight = '';
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  let left = panel.classList.contains('dropdown-menu-left')
    ? rect.left
    : rect.right - width;
  left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
  const spaceBelow = window.innerHeight - rect.bottom - 6 - margin;
  const spaceAbove = rect.top - 6 - margin;
  let top;
  if (height > spaceBelow && spaceAbove > spaceBelow) {
    panel.style.maxHeight = Math.max(160, spaceAbove) + 'px';
    top = Math.max(margin, rect.top - 6 - Math.min(height, Math.max(160, spaceAbove)));
  } else {
    panel.style.maxHeight = Math.max(160, spaceBelow) + 'px';
    top = rect.bottom + 6;
  }
  panel.style.left = left + 'px';
  panel.style.top = top + 'px';
}
function closeDropdownMenus(opts) {
  const returnFocus = !!(opts && opts.returnFocus);
  let focusTarget = null;
  $$('.dropdown-menu').forEach((panel) => {
    if (panel.classList.contains('hidden')) return;
    panel.classList.add('hidden');
    const trigger = document.querySelector('[data-menu-button="' + panel.id + '"]');
    if (trigger) {
      trigger.setAttribute('aria-expanded', 'false');
      if (returnFocus && panel.contains(document.activeElement)) focusTarget = trigger;
    }
  });
  if (focusTarget) focusTarget.focus();
}
function buildNewNoteMenu(panel) {
  panel.innerHTML = '';
  const heading = document.createElement('div');
  heading.className = 'dropdown-heading';
  heading.textContent = 'Nova nota a partir de modelo';
  panel.appendChild(heading);
  const addItem = (label, desc, run) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'dropdown-item'; b.setAttribute('role', 'menuitem');
    const text = document.createElement('span');
    text.textContent = label;
    if (desc) {
      const small = document.createElement('span');
      small.className = 'menu-item-desc';
      small.textContent = desc;
      text.appendChild(small);
    }
    b.appendChild(text);
    b.addEventListener('click', run);
    panel.appendChild(b);
    return b;
  };
  TEMPLATES.forEach((t) => addItem(t.label, t.desc, () => {
    const tplHtml = applyTemplateVars(t.html); const note = newNote({ title: applyTemplateVars(t.title), contentHtml: tplHtml, contentText: plainTextOf(tplHtml) });
    openNote(note.id);
    toast('Nota criada a partir do modelo.');
  }));
  const personal = (typeof personalTemplates !== 'undefined' && Array.isArray(personalTemplates))
    ? personalTemplates : [];
  if (personal.length) {
    const sep = document.createElement('span');
    sep.className = 'dropdown-sep'; sep.setAttribute('aria-hidden', 'true');
    panel.appendChild(sep);
    const ph = document.createElement('div');
    ph.className = 'dropdown-heading';
    ph.textContent = 'Meus modelos';
    panel.appendChild(ph);
    personal.forEach((t) => addItem(t.label, 'Modelo pessoal', () => {
      const tplHtml = applyTemplateVars(t.html || '<p></p>');
      const note = newNote({
        title: applyTemplateVars(t.title || t.label), contentHtml: tplHtml,
        contentText: plainTextOf(tplHtml), tags: [...(t.tags || [])]
      });
      openNote(note.id);
      toast('Nota criada a partir do seu modelo.');
    }));
  }
  const sep2 = document.createElement('span');
  sep2.className = 'dropdown-sep'; sep2.setAttribute('aria-hidden', 'true');
  panel.appendChild(sep2);
  addItem('🏠 Ver modelos na tela inicial', '', () => goView('home'));
}
function initButtonLayout() {
  const on = (id, event, fn) => { const el = $(id); if (el) el.addEventListener(event, fn); };
  on('#btn-commands', 'click', () => openPalette());
  on('#btn-enable-edit', 'click', () => {
    setReadMode(false);
    const ed = $('#note-editor'); if (ed) ed.focus();
  });
  on('#btn-reorder', 'click', () => {
    if (state.sort === 'manual') {
      state.sort = 'updated';
      const sel = $('#sort-select'); if (sel) sel.value = 'updated';
      renderList();
      toast('Ordenação voltou para “Mais recentes”.');
      return;
    }
    if (!canReorderList()) {
      toast('Para reordenar, limpe a busca e os filtros e saia da lixeira e das arquivadas.');
      return;
    }
    state.sort = 'manual';
    const sel = $('#sort-select'); if (sel) sel.value = 'manual';
    renderList();
    toast('Arraste as notas pela alça ⋮⋮ ou use as setinhas ▲▼ para mudar a ordem.');
  });

  // Atalhos das ações da nota na fileira de formatação (sem menu
  // vertical): clicar no íconezinho clica no botão de verdade.
  $$('.toolbar > button[data-click-target]').forEach((proxy) => {
    proxy.addEventListener('click', () => {
      const target = document.getElementById(proxy.dataset.clickTarget);
      if (target && !proxy.disabled) target.click();
    });
  });
  $$('[data-menu-button]').forEach((trigger) => {
    const panel = document.getElementById(trigger.dataset.menuButton);
    if (!panel) return;
    const openMenu = (focusFirst) => {
      const wasOpen = !panel.classList.contains('hidden');
      if (wasOpen && focusFirst) {
        const first = panel.querySelector('.dropdown-item:not(:disabled):not(.hidden)');
        if (first) first.focus();
        return;
      }
      closeDropdownMenus();
      if (wasOpen) return;
      if (panel.id === 'menu-new-note') buildNewNoteMenu(panel);
      panel.classList.remove('hidden');
      positionDropdownMenu(panel, trigger);
      trigger.setAttribute('aria-expanded', 'true');
      if (focusFirst) {
        const first = panel.querySelector('.dropdown-item:not(:disabled):not(.hidden)');
        if (first) setTimeout(() => first.focus(), 20);
      }
    };
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      openMenu(false);
    });
    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); openMenu(true); }
    });
    panel.addEventListener('click', (e) => {
      const item = e.target.closest ? e.target.closest('.dropdown-item') : null;
      if (!item || item.disabled) return;
      if (item.dataset.clickTarget) {
        const target = document.getElementById(item.dataset.clickTarget);
        closeDropdownMenus();
        if (target) target.click();
        return;
      }
      // Fecha depois que o handler do próprio botão já rodou (este
      // ouvinte fica no painel e recebe o clique por último). Se a ação
      // abriu uma janela, o foco volta para o botão do menu ao fechar,
      // não para o item que acabou de sumir.
      closeDropdownMenus();
      if (typeof lastFocusedBeforeModal !== 'undefined' && lastFocusedBeforeModal &&
          panel.contains(lastFocusedBeforeModal)) {
        lastFocusedBeforeModal = trigger;
      }
    });
    panel.addEventListener('keydown', (e) => {
      const items = Array.from(panel.querySelectorAll('.dropdown-item:not(:disabled):not(.hidden)'))
        .filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const idx = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); (items[idx + 1] || items[0]).focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); (items[idx - 1] || items[items.length - 1]).focus(); }
      else if (e.key === 'Home') { e.preventDefault(); items[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === 'Tab') closeDropdownMenus();
    });
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('.menu-wrap')) closeDropdownMenus();
  });
  // Se a tela girar/redimensionar ou algo rolar com o menu aberto,
  // ele acompanha o botão e continua inteiro dentro da tela.
  const repositionOpenMenu = (e) => {
    const open = document.querySelector('.dropdown-menu:not(.hidden)');
    if (!open || (e && e.target === open)) return;
    const trigger = document.querySelector('[data-menu-button="' + open.id + '"]');
    if (trigger) positionDropdownMenu(open, trigger);
  };
  window.addEventListener('resize', repositionOpenMenu);
  document.addEventListener('scroll', repositionOpenMenu, true);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector('.dropdown-menu:not(.hidden)');
    if (!open) return;
    e.preventDefault();
    e.stopPropagation();
    closeDropdownMenus({ returnFocus: true });
  }, true);
}

/* ---------------- ligação dos extras ---------------- */
function initExtras() {
  applyPrefs();
  initButtonLayout();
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
  on('#btn-read-mode', 'click', () => {
    const wasRead = readMode;
    setReadMode(!readMode);
    if (wasRead) { const ed = $('#note-editor'); if (ed) ed.focus(); }
  });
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
    if (b) {
      b.textContent = prefs.listMode === 'grid' ? '▦' : prefs.listMode === 'compact' ? '☰' : '▤';
      b.title = 'Exibição da lista: ' + (prefs.listMode === 'grid' ? 'grade de cartões' : prefs.listMode === 'compact' ? 'compacta (só títulos)' : 'normal') + '. Toque para mudar';
      b.setAttribute('aria-label', b.title);
    }
    renderList();
    toast('Lista em modo ' + (prefs.listMode === 'grid' ? 'grade de cartões' : prefs.listMode === 'compact' ? 'compacto (só títulos)' : 'normal') + '.');
  });
  const listModeBtn = $('#btn-list-mode');
  if (listModeBtn) {
    listModeBtn.textContent = prefs.listMode === 'grid' ? '▦' : prefs.listMode === 'compact' ? '☰' : '▤';
    listModeBtn.title = 'Exibição da lista: ' + (prefs.listMode === 'grid' ? 'grade de cartões' : prefs.listMode === 'compact' ? 'compacta (só títulos)' : 'normal') + '. Toque para mudar';
    listModeBtn.setAttribute('aria-label', listModeBtn.title);
  }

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
  const notePane = $('#note-editor');
  const syncTopBtn = () => {
    const top = $('#btn-top');
    const scrolled = Math.max(pane ? pane.scrollTop : 0, notePane ? notePane.scrollTop : 0);
    if (top) top.classList.toggle('hidden', scrolled < 400);
  };
  if (pane) pane.addEventListener('scroll', syncTopBtn);
  if (notePane) notePane.addEventListener('scroll', syncTopBtn);
  on('#btn-top', 'click', () => {
    if (notePane && notePane.scrollTop > 0) notePane.scrollTo({ top: 0, behavior: 'smooth' });
    else if (pane) pane.scrollTo({ top: 0, behavior: 'smooth' });
  });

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
      await finishUnlock('Caderno desbloqueado com a digital/rosto.');
    } else {
      setLockError('Digital/rosto não reconhecido ou cancelado. Digite o PIN para entrar.');
      const input = $('#pin-input'); if (input) input.focus();
    }
  });
  on('#btn-unlock-biometric', 'click', async () => {
    const n = currentNote(); if (!n) return;
    if (!(await verifyBiometric())) { toast('Digital/rosto não reconhecido. Use a senha da nota.'); return; }
    const pw = await recallNotePassword(n.id);
    if (!pw) { toast('Senha não lembrada neste aparelho. Digite a senha da nota.'); return; }
    try {
      const plain = await decryptHtml(n.contentHtml, pw);
      notePasswords[n.id] = pw; decryptedCache[n.id] = plain;
      readMode = true; // nota existente desbloqueada abre em leitura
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
      if (n && pw && decryptedCache[n.id] !== undefined && biometricActiveHere()) {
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

/* =====================================================================
 * Extras 2 (2026-12-11): nunca perder texto, arquivos na nuvem, offline
 * de verdade, lembretes que avisam, compartilhar para virar nota, busca
 * de verdade, subcadernos, tarefas juntas e o restante da lista.
 * ===================================================================== */

/* ---------------- Google Drive: foto, áudio, desenho e anexo ----------------
 * Os arquivos ficam privados na pasta "Caderno Verde" do Drive do dono.
 * A nota guarda somente a referência (id/nome/tamanho/tipo), nunca um link
 * público. Sem autorização, sem internet ou no modo local, quem chamou usa
 * o comportamento embutido antigo, com os avisos de tamanho já existentes. */
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DRIVE_FOLDER_NAME = 'Caderno Verde';
const DRIVE_CACHE_NAME = 'caderno-verde-drive-files-v1';
const DRIVE_AUTH_KEY = 'caderno-verde-drive-authorized-v1:';
const DRIVE_FOLDER_KEY = 'caderno-verde-drive-folder-v1:';
let driveAccessToken = '';
let driveTokenExpiresAt = 0;
let driveAuthPromise = null;
let driveFolderId = '';
let driveFolderPromise = null;
let driveFolderWarning = null; // último problema ao procurar/criar a pasta
let driveForceConsent = false; // permissão recusada: pedir de novo marcando a caixinha
let driveProgressTimer = null;
let driveSavedRange = null;
const driveObjectUrls = new Map();
const driveBlobPromises = new Map();

/* Traduz qualquer erro do Drive/Google para português simples, sempre
 * dizendo o próximo passo. Nunca deixar a pessoa sem saber o que houve. */
function driveErrorMessage(e) {
  if (!e) return 'Não foi possível falar com o Google Drive. Confira a internet e tente de novo.';
  const code = e.code || '';
  if (code === 'drive-declined' || code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request') {
    return 'A janela do Google foi fechada antes de terminar, então nada foi feito. ' +
      'Toque de novo e conclua a permissão na janela que abrir.';
  }
  if (code === 'auth/popup-blocked' || code === 'drive-popup-blocked') {
    return 'O navegador bloqueou a janela do Google. Permita janelas pop-up para este site ' +
      '(ícone na barra de endereço) e toque de novo.';
  }
  if (code === 'drive-popup-timeout') {
    return 'A janela do Google ficou em branco ou não respondeu. Feche essa janela, ' +
      'permita pop-ups e cookies deste site no navegador e toque de novo.';
  }
  if (code === 'auth/unauthorized-domain') {
    return 'O Google recusou a permissão neste endereço do site. Avise quem cuida do ' +
      'Caderno Verde para liberar este domínio no Firebase.';
  }
  if (code === 'auth/network-request-failed' || code === 'drive-offline' || code === 'drive-timeout') {
    return 'A conexão com o Google caiu no meio do caminho. Confira a internet e tente de novo.';
  }
  if (code === 'drive-api-disabled') {
    return 'A API do Google Drive ainda não está ativada no projeto do Caderno Verde ' +
      '(caderno-verde-muse-333fa). Sem isso o Google recusa tudo com erro 403. ' +
      'Ative em console.cloud.google.com → escolha o projeto caderno-verde-muse-333fa → ' +
      'APIs e serviços → Biblioteca → Google Drive API → Ativar. ' +
      'Pode levar alguns minutos para valer; depois toque em Tentar de novo. ' +
      'O passo a passo completo está no arquivo FIREBASE_SETUP.md do projeto.';
  }
  if (code === 'drive-permission') {
    return 'O Google não liberou o acesso ao Drive para o Caderno Verde. Toque de novo para ' +
      'reconectar e, na janela do Google, aceite (marque) a permissão do Google Drive antes de continuar.';
  }
  if (code === 'drive-quota') {
    return 'Seu Google Drive está sem espaço livre. Apague arquivos grandes ou esvazie a lixeira ' +
      'do Drive e tente de novo.';
  }
  if (code === 'drive-rate-limit') {
    return 'O Google pediu para esperar um pouco (muitos pedidos seguidos). Aguarde alguns minutos e tente de novo.';
  }
  if (code === 'drive-login') return 'Entre com o Google primeiro para usar o seu Drive.';
  if (code === 'drive-auth-expired' || code === 'drive-auth-needed' || code === 'drive-no-token') {
    return 'A permissão do Drive venceu ou não foi concluída. Toque de novo e aceite a permissão do Google.';
  }
  if (e.message && /[a-záéíóúâêôãõç]/i.test(e.message) && !/^auth\//.test(e.message)) return e.message;
  return 'Não foi possível falar com o Google Drive agora. Confira a internet e tente de novo.';
}
function normalizeDriveError(e) {
  if (e && e.isDriveError) return e;
  const err = driveError((e && e.code) || 'drive-unknown', driveErrorMessage(e));
  err.cause = e;
  return err;
}
function driveError(code, message) {
  const e = new Error(message || code);
  e.code = code;
  e.isDriveError = true;
  return e;
}
/* Lê o corpo do erro da API do Drive (reason/message) e traduz.
 * O 403 sozinho não diz nada: pode ser API não ativada no projeto
 * (accessNotConfigured — a causa mais comum quando o login funciona
 * mas o Drive recusa tudo), permissão não aceita na janela do Google
 * (insufficientPermissions), Drive cheio ou limite de pedidos. */
function driveApiErrorFromBody(status, body, context) {
  const apiErr = (body && body.error) || {};
  const first = (Array.isArray(apiErr.errors) && apiErr.errors[0]) || {};
  const reason = String(first.reason || apiErr.status || '');
  const rawMessage = String(apiErr.message || '');
  const where = context ? ' (' + context + ')' : '';
  let code = 'drive-api';
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason) ||
      /has not been used|is disabled|not been enabled/i.test(rawMessage)) {
    code = 'drive-api-disabled';
  } else if (/insufficientPermissions|insufficient_scope|PERMISSION_DENIED|forbidden/i.test(reason) ||
      /insufficient.*(permission|scope)/i.test(rawMessage)) {
    code = 'drive-permission';
    driveForceConsent = true; // próxima janela pede a permissão de novo
    clearDriveToken();
  } else if (/storageQuotaExceeded/i.test(reason) || /storage quota/i.test(rawMessage)) {
    code = 'drive-quota';
  } else if (/rateLimitExceeded|userRateLimitExceeded|RESOURCE_EXHAUSTED/i.test(reason)) {
    code = 'drive-rate-limit';
  } else if (status === 401 || /authError|UNAUTHENTICATED/i.test(reason)) {
    code = 'drive-auth-expired';
    clearDriveToken();
  } else if (status === 404 || /notFound|fileNotFound/i.test(reason)) {
    code = 'drive-not-found';
  }
  const message = code === 'drive-api'
    ? 'O Google Drive recusou o pedido' + where + ' (erro ' + status +
      (reason ? ', motivo: ' + reason : '') + '). Confira a internet e tente de novo; ' +
      'se continuar, confira em Configurações → Testar o Drive agora.'
    : driveErrorMessage({ code: code });
  const e = driveError(code, message);
  e.status = status;
  e.reason = reason;
  return e;
}
async function driveApiError(response, context) {
  let body = null;
  try { body = await response.clone().json(); } catch (e) { /* corpo vazio/texto */ }
  return driveApiErrorFromBody(response.status, body, context);
}
function driveSafeFileName(name, fallback) {
  const clean = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim().slice(0, 120);
  return clean || fallback || 'arquivo';
}
function driveRefAttrs(ref) {
  return ' data-drive-id="' + esc(ref.id) + '"' +
    ' data-drive-name="' + esc(ref.name || 'arquivo') + '"' +
    ' data-drive-size="' + esc(String(ref.size || 0)) + '"' +
    ' data-drive-type="' + esc(ref.type || 'application/octet-stream') + '"' +
    ' data-drive-kind="' + esc(ref.kind || 'arquivo') + '"';
}
function driveMediaHtml(ref, kind, alt, extraClass) {
  const classes = ('drive-file ' + (extraClass || '')).trim();
  if (kind === 'audio') {
    return '<p><audio controls preload="metadata" class="' + classes + '"' + driveRefAttrs(ref) +
      ' aria-label="' + esc(alt || ref.name || 'Áudio guardado no Google Drive') + '"></audio></p><p></p>';
  }
  if (kind === 'video') {
    return '<p><video controls preload="metadata" playsinline class="' + classes + ' drive-video"' + driveRefAttrs(ref) +
      ' aria-label="' + esc(alt || ref.name || 'Vídeo guardado no Google Drive') + '"></video></p><p></p>';
  }
  return '<p><img class="' + classes + '"' + driveRefAttrs(ref) +
    ' alt="' + esc(alt || ref.name || 'Imagem guardada no Google Drive') + '"></p><p></p>';
}
function driveAttachmentHtml(ref) {
  return '<p class="attachment drive-attachment"' + driveRefAttrs(ref) + ' contenteditable="false">' +
    '<span aria-hidden="true">📎</span>' +
    '<a href="#" class="attachment-open" data-drive-id="' + esc(ref.id) + '" download="' +
      esc(ref.name || 'arquivo') + '">' + esc(ref.name || 'arquivo') + '</a>' +
    '<span class="att-size">' + esc(fmtBytes(ref.size || 0)) + '</span>' +
    '<span class="att-drive-note">no seu Google Drive</span></p><p></p>';
}
function driveCacheKey(id) {
  return 'https://caderno-verde.local/drive/' + encodeURIComponent(id);
}
function dataUrlToBlob(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/);
  if (!m) throw driveError('drive-data-url', 'Arquivo embutido inválido.');
  const type = m[1] || 'application/octet-stream';
  if (m[2]) return new Blob([base64ToBytes(m[3])], { type: type });
  return new Blob([decodeURIComponent(m[3])], { type: type });
}
function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(blob);
  });
}
function driveAuthorizedBefore() {
  if (!state.user || !state.user.uid) return false;
  try { return localStorage.getItem(DRIVE_AUTH_KEY + state.user.uid) === '1'; } catch (e) { return false; }
}
function driveTokenValid() {
  return !!driveAccessToken && Date.now() < driveTokenExpiresAt;
}
function clearDriveToken() {
  driveAccessToken = '';
  driveTokenExpiresAt = 0;
}
async function getDriveAccessToken(options) {
  const opts = options || {};
  if (driveTokenValid()) return driveAccessToken;
  if (driveAuthPromise) return driveAuthPromise;
  if (state.mode !== 'cloud' || !auth || !auth.currentUser) {
    throw driveError('drive-login', 'Entre com o Google para guardar arquivos no seu Drive.');
  }
  if (!navigator.onLine) {
    throw driveError('drive-offline', 'Sem internet para falar com o Google Drive.');
  }
  if (!driveAuthorizedBefore() && opts.explain !== false) {
    const ok = await appConfirm(
      'Conectar ao seu Google Drive?\n\n' +
      'Fotos, áudios, desenhos e anexos ficam numa pasta chamada “Caderno Verde” no seu Drive. ' +
      'Eles contam nos seus 15 GB gratuitos e continuam privados: a nota guarda só a referência, sem link público.\n\n' +
      'O Google vai pedir permissão. O Caderno Verde só enxerga os arquivos que ele mesmo cria. Continuar?', { title: 'Conectar ao Google Drive', okText: 'Continuar' });
    if (!ok) throw driveError('drive-declined', 'Acesso ao Google Drive não autorizado.');
  }
  if (opts.onStatus) {
    opts.onStatus('Abrindo a janela do Google para pedir a permissão do Drive…');
  }
  showDriveProgress('Esperando a permissão do Google… Se a janela ficar em branco, feche ela e tente de novo.', 5);
  driveAuthPromise = (async () => {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.addScope(DRIVE_SCOPE);
    /* Se o Google já recusou por permissão, pede a tela de permissão
     * de novo (a caixinha do Drive pode ter ficado desmarcada). */
    if (driveForceConsent) provider.setCustomParameters({ prompt: 'consent' });
    /* Sem tempo limite, uma janela do Google em branco (pop-up ou
     * cookies bloqueados) deixava o app esperando para sempre, sem
     * dizer nada — foi o que aconteceu no "Fazer backup agora".
     * Em 90 segundos desistimos e explicamos o próximo passo. Se a
     * permissão chegar depois, o token fica guardado e a próxima
     * tentativa já entra direto. */
    let timer = null;
    const cred = await Promise.race([
      auth.currentUser.reauthenticateWithPopup(provider),
      new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(driveError('drive-popup-timeout',
          driveErrorMessage({ code: 'drive-popup-timeout' }))), 90000);
      })
    ]).finally(() => clearTimeout(timer));
    const token = cred && cred.credential && cred.credential.accessToken;
    if (!token) throw driveError('drive-no-token', driveErrorMessage({ code: 'drive-no-token' }));
    driveAccessToken = token;
    driveForceConsent = false;
    // Tokens do Google duram cerca de 1 hora; renovamos um pouco antes.
    driveTokenExpiresAt = Date.now() + 55 * 60 * 1000;
    try { localStorage.setItem(DRIVE_AUTH_KEY + state.user.uid, '1'); } catch (e) {}
    return token;
  })();
  try {
    const token = await driveAuthPromise;
    showDriveProgress('Permissão do Google confirmada ✓', 15);
    return token;
  } catch (e) {
    /* Não apaga um token que possa ter chegado atrasado e válido. */
    if (!driveTokenValid()) clearDriveToken();
    throw normalizeDriveError(e);
  } finally {
    driveAuthPromise = null;
    hideDriveProgress();
  }
}
async function driveFetch(url, options, fetchOptions) {
  const opts = fetchOptions || {};
  const makeRequest = async () => {
    const token = await getDriveAccessToken({ explain: opts.explain });
    const headers = Object.assign({}, (options && options.headers) || {}, {
      Authorization: 'Bearer ' + token
    });
    return fetch(url, Object.assign({}, options || {}, { headers: headers }));
  };
  let response = await makeRequest();
  if (response.status === 401 && opts.retry !== false) {
    // Token vencido/revogado no meio do uso: renova uma vez e tenta de novo.
    clearDriveToken();
    response = await makeRequest();
  }
  return response;
}
/* Procura (ou cria) a pasta "Caderno Verde". Com a permissão limitada
 * (drive.file) o app só enxerga o que ele mesmo criou. Se procurar
 * falhar, NÃO derruba tudo: tenta criar a pasta direto e, se nem isso
 * der, devolve '' para o envio ir para a raiz do Drive — o erro final,
 * se o envio também falhar, vem traduzido do corpo da resposta.
 * O problema da pasta fica em driveFolderWarning para as
 * configurações mostrarem o estado real. */
async function ensureDriveFolder(options) {
  const opts = options || {};
  if (driveFolderId) return driveFolderId;
  if (state.user && state.user.uid) {
    try {
      const saved = localStorage.getItem(DRIVE_FOLDER_KEY + state.user.uid);
      if (saved) { driveFolderId = saved; return saved; }
    } catch (e) {}
  }
  if (driveFolderPromise) return driveFolderPromise;
  driveFolderPromise = (async () => {
    driveFolderWarning = null;
    const remember = (folder) => {
      driveFolderId = folder.id;
      try { localStorage.setItem(DRIVE_FOLDER_KEY + state.user.uid, driveFolderId); } catch (e) {}
      return driveFolderId;
    };
    const query = "name = '" + DRIVE_FOLDER_NAME + "' and " +
      "mimeType = 'application/vnd.google-apps.folder' and trashed = false";
    const listUrl = 'https://www.googleapis.com/drive/v3/files?' +
      'q=' + encodeURIComponent(query) + '&spaces=drive&pageSize=10&fields=' +
      encodeURIComponent('files(id,name,createdTime)');
    try {
      const listResponse = await driveFetch(listUrl, { method: 'GET' }, opts);
      if (listResponse.ok) {
        const list = await listResponse.json().catch(() => null);
        const folder = list && Array.isArray(list.files) ? list.files[0] : null;
        if (folder && folder.id) return remember(folder);
      } else {
        driveFolderWarning = await driveApiError(listResponse, 'procurando a pasta');
      }
    } catch (e) {
      driveFolderWarning = normalizeDriveError(e);
      /* Sem login/sem internet/permissão recusada na janela: criar a
       * pasta bateria no mesmo muro e abriria outra janela. Devolve
       * '' e quem chamou decide (o envio falha com o mesmo motivo). */
      if (['drive-login', 'drive-offline', 'drive-declined',
           'drive-popup-blocked', 'drive-popup-timeout'].includes(driveFolderWarning.code)) {
        return '';
      }
    }
    /* Não achou (ou procurar falhou): tenta criar a pasta direto. */
    try {
      const createResponse = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({
          name: DRIVE_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder',
          appProperties: { cadernoVerde: 'arquivos' }
        })
      }, opts);
      if (createResponse.ok) {
        const folder = await createResponse.json().catch(() => null);
        if (folder && folder.id) return remember(folder);
      } else if (!driveFolderWarning) {
        driveFolderWarning = await driveApiError(createResponse, 'criando a pasta');
      } else {
        /* Guarda o motivo mais claro dos dois (API desligada/permissão
         * explicam mais que um 403 genérico da procura). */
        const createError = await driveApiError(createResponse, 'criando a pasta');
        if (createError.code !== 'drive-api') driveFolderWarning = createError;
      }
    } catch (e) {
      if (!driveFolderWarning) driveFolderWarning = normalizeDriveError(e);
    }
    return ''; // sem pasta: o envio vai para a raiz do Drive
  })();
  try {
    return await driveFolderPromise;
  } finally {
    driveFolderPromise = null;
  }
}
/* Teste real do Drive para as configurações: permissão, pasta e uma
 * listagem mínima dos arquivos do app. Devolve o estado em português
 * simples — nunca um "conectado" que não foi conferido. */
async function testDriveConnection() {
  if (state.mode !== 'cloud' || !auth || !auth.currentUser) {
    return { ok: false, message: 'Não conectado: entre com o Google primeiro. ' +
      'No modo local os arquivos pequenos ficam dentro das próprias notas.' };
  }
  try {
    await getDriveAccessToken({ explain: false });
  } catch (e) {
    return { ok: false, message: 'Não conectado. ' + driveErrorMessage(e) };
  }
  let folderId = await ensureDriveFolder({ explain: false });
  if (folderId) {
    /* A pasta guardada pode ter sido apagada no Drive: confere. */
    try {
      const check = await driveFetch('https://www.googleapis.com/drive/v3/files/' +
        encodeURIComponent(folderId) + '?fields=id,trashed',
        { method: 'GET' }, { explain: false });
      const meta = check.ok ? await check.json().catch(() => null) : null;
      if (!check.ok || (meta && meta.trashed)) {
        forgetDriveFolder();
        folderId = await ensureDriveFolder({ explain: false });
      }
    } catch (e) { /* a listagem abaixo mostra o estado real */ }
  }
  const q = "appProperties has { key='cadernoVerde' and value='1' } and trashed = false";
  const url = 'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) +
    '&spaces=drive&pageSize=1&fields=' + encodeURIComponent('files(id)');
  let listError = null;
  try {
    const res = await driveFetch(url, { method: 'GET' }, { explain: false });
    if (!res.ok) listError = await driveApiError(res, 'conferindo os arquivos');
  } catch (e) {
    listError = normalizeDriveError(e);
  }
  if (listError) {
    return { ok: false, message: 'Permissão do Google OK, mas o Drive recusou a conferência. ' +
      driveErrorMessage(listError) };
  }
  if (folderId) {
    return { ok: true, message: '✅ Conectado de verdade: permissão aceita e pasta ' +
      '“Caderno Verde” pronta no seu Drive. Backup e anexos grandes vão para lá.' };
  }
  return { ok: true, message: '✅ Conectado: permissão aceita e o Drive responde. ' +
    'A pasta “Caderno Verde” não foi encontrada nem criada' +
    (driveFolderWarning ? ' (' + driveErrorMessage(driveFolderWarning) + ')' : '') +
    ', então os arquivos vão para a raiz do seu Drive por enquanto — ' +
    'o backup e os anexos funcionam do mesmo jeito.' };
}
function forgetDriveFolder() {
  driveFolderId = '';
  driveFolderWarning = null;
  if (state.user && state.user.uid) {
    try { localStorage.removeItem(DRIVE_FOLDER_KEY + state.user.uid); } catch (e) {}
  }
}
function showDriveProgress(label, percent) {
  let box = $('#drive-progress');
  if (!box) {
    box = document.createElement('div');
    box.id = 'drive-progress';
    box.className = 'drive-progress hidden';
    box.setAttribute('role', 'status');
    box.innerHTML = '<span class="drive-progress-label"></span>' +
      '<span class="drive-progress-track"><span class="drive-progress-bar"></span></span>' +
      '<span class="drive-progress-pct"></span>';
    document.body.appendChild(box);
  }
  clearTimeout(driveProgressTimer);
  box.classList.remove('hidden');
  box.querySelector('.drive-progress-label').textContent = label;
  const pct = Math.max(0, Math.min(100, Math.round(percent || 0)));
  box.querySelector('.drive-progress-bar').style.width = pct + '%';
  box.querySelector('.drive-progress-pct').textContent = pct + '%';
}
function hideDriveProgress() {
  const box = $('#drive-progress');
  if (!box) return;
  clearTimeout(driveProgressTimer);
  driveProgressTimer = setTimeout(() => box.classList.add('hidden'), 700);
}
async function putDriveCache(id, blob) {
  if (!id || !blob || blob.size > 25 * 1024 * 1024 || !('caches' in window)) return;
  try {
    const cache = await caches.open(DRIVE_CACHE_NAME);
    await cache.put(driveCacheKey(id), new Response(blob, {
      headers: {
        'Content-Type': blob.type || 'application/octet-stream',
        'X-Caderno-Verde-Size': String(blob.size)
      }
    }));
  } catch (e) {
    console.warn('Não foi possível guardar cópia offline do arquivo do Drive:', e);
  }
}
async function getDriveCache(id) {
  if (!id || !('caches' in window)) return null;
  try {
    const cache = await caches.open(DRIVE_CACHE_NAME);
    const response = await cache.match(driveCacheKey(id));
    return response ? await response.blob() : null;
  } catch (e) {
    return null;
  }
}
async function clearDriveCaches() {
  driveObjectUrls.forEach((url) => { try { URL.revokeObjectURL(url); } catch (e) {} });
  driveObjectUrls.clear();
  driveBlobPromises.clear();
  clearDriveToken();
  driveFolderId = '';
  if ('caches' in window) {
    try { await caches.delete(DRIVE_CACHE_NAME); } catch (e) {}
  }
}
async function uploadBlobToDrive(blob, fileName, mimeType, kind, onProgress, options) {
  if (!blob) throw driveError('drive-empty', 'Arquivo vazio.');
  const name = driveSafeFileName(fileName, 'arquivo');
  const type = mimeType || blob.type || 'application/octet-stream';
  const driveOpts = options || {};
  let folderId = await ensureDriveFolder(driveOpts);
  const startUpload = async () => {
    const response = await driveFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': type,
          'X-Upload-Content-Length': String(blob.size)
        },
        body: JSON.stringify(Object.assign({
          name: name,
          mimeType: type,
          appProperties: { cadernoVerde: '1', kind: String(kind || 'arquivo') }
        }, folderId ? { parents: [folderId] } : {}))
      }, { explain: driveOpts.explain });
    return response;
  };
  let startResponse = await startUpload();
  if (startResponse.status === 404 && folderId) {
    // A pasta guardada pode ter sido apagada no Drive: procura/cria outra.
    forgetDriveFolder();
    folderId = await ensureDriveFolder(driveOpts);
    startResponse = await startUpload();
  }
  if (!startResponse.ok) {
    /* O motivo real vem no corpo (API não ativada, permissão, Drive
     * cheio): traduz em vez de mostrar só o número do erro. Se a
     * pasta também tinha falhado pelo mesmo motivo, é esse o recado. */
    throw await driveApiError(startResponse, 'enviando o arquivo');
  }
  const sessionUrl = startResponse.headers.get('Location');
  if (!sessionUrl) throw driveError('drive-upload-start', 'O Google Drive não abriu o envio do arquivo.');
  const uploaded = await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', sessionUrl, true);
    xhr.setRequestHeader('Content-Type', type);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { resolve(JSON.parse(xhr.responseText || '{}')); }
        catch (e) { reject(driveError('drive-upload', 'O Drive respondeu de um jeito inesperado ao guardar o arquivo.')); }
      } else {
        let body = null;
        try { body = JSON.parse(xhr.responseText || 'null'); } catch (e) {}
        reject(driveApiErrorFromBody(xhr.status, body, 'enviando o arquivo'));
      }
    };
    xhr.onerror = () => reject(driveError('drive-offline', 'A conexão caiu durante o envio para o Drive.'));
    xhr.ontimeout = () => reject(driveError('drive-timeout', 'O envio para o Drive demorou demais.'));
    xhr.timeout = 10 * 60 * 1000;
    xhr.send(blob);
  });
  if (!uploaded.id) throw driveError('drive-upload', 'O Drive não confirmou o arquivo guardado.');
  const ref = {
    id: uploaded.id,
    name: uploaded.name || name,
    size: Number(uploaded.size || blob.size),
    type: uploaded.mimeType || type,
    kind: kind || 'arquivo'
  };
  driveBlobPromises.set(ref.id, Promise.resolve(blob));
  putDriveCache(ref.id, blob);
  return ref;
}
/* Tenta guardar no Drive; devolve null quando não der, para quem chamou
 * usar a reserva embutida. Nunca esconde o motivo: guarda em lastDriveError. */
let lastDriveError = null;
async function tryStoreDriveFile(blob, fileName, mimeType, kind, label, options) {
  lastDriveError = null;
  if (state.mode !== 'cloud' || !auth || !auth.currentUser) {
    lastDriveError = driveError('drive-login', 'Entre com o Google para guardar arquivos no seu Drive.');
    return null;
  }
  const shownLabel = label || ('Guardando ' + driveSafeFileName(fileName, 'arquivo') + ' no seu Drive…');
  try {
    showDriveProgress(shownLabel, 0);
    const ref = await uploadBlobToDrive(blob, fileName, mimeType, kind, (pct) => {
      showDriveProgress(shownLabel, pct);
    }, options);
    showDriveProgress('Guardado no seu Google Drive ✓', 100);
    return ref;
  } catch (e) {
    lastDriveError = normalizeDriveError(e);
    console.warn('Não foi possível guardar no Google Drive:', e);
    return null;
  } finally {
    hideDriveProgress();
  }
}
function driveFallbackNote() {
  if (!lastDriveError) return '';
  if (lastDriveError.code === 'drive-declined') return ' Como o acesso ao Drive não foi autorizado,';
  if (lastDriveError.code === 'drive-offline') return ' Sem internet para o Drive,';
  if (lastDriveError.code === 'drive-login') return ' Sem login do Google,';
  return ' Não deu para guardar no Drive agora, então';
}
async function downloadDriveBlob(id, options) {
  const opts = options || {};
  if (!driveTokenValid() && !opts.interactive) {
    throw driveError('drive-auth-needed', 'Conecte ao Google Drive para carregar este arquivo.');
  }
  const response = await driveFetch(
    'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media',
    { method: 'GET' },
    { explain: opts.explain });
  if (response.status === 404) {
    throw driveError('drive-not-found', 'Este arquivo não foi encontrado na pasta “Caderno Verde” do seu Drive.');
  }
  if (!response.ok) {
    throw await driveApiError(response, 'abrindo o arquivo');
  }
  return response.blob();
}
function getDriveBlob(id, options) {
  const opts = options || {};
  if (!opts.forceNetwork && driveBlobPromises.has(id)) return driveBlobPromises.get(id);
  const promise = (async () => {
    if (!opts.forceNetwork) {
      const cached = await getDriveCache(id);
      if (cached) return cached;
    }
    const blob = await downloadDriveBlob(id, opts);
    putDriveCache(id, blob);
    return blob;
  })();
  driveBlobPromises.set(id, promise);
  promise.catch(() => {
    if (driveBlobPromises.get(id) === promise) driveBlobPromises.delete(id);
  });
  return promise;
}
async function getDriveObjectUrl(id, options) {
  if (driveObjectUrls.has(id)) return driveObjectUrls.get(id);
  const blob = await getDriveBlob(id, options);
  const url = URL.createObjectURL(blob);
  driveObjectUrls.set(id, url);
  return url;
}
function driveElementRef(el) {
  return {
    id: el.dataset.driveId || '',
    name: el.dataset.driveName || 'arquivo',
    size: Number(el.dataset.driveSize || 0),
    type: el.dataset.driveType || 'application/octet-stream',
    kind: el.dataset.driveKind || 'arquivo'
  };
}
function driveStatusFor(el) {
  const id = el.dataset.driveId || '';
  let status = el.nextElementSibling;
  if (!status || !status.classList || !status.classList.contains('drive-file-status') ||
      status.dataset.forDriveId !== id) {
    status = document.createElement('span');
    status.className = 'drive-file-status no-save';
    status.dataset.forDriveId = id;
    status.contentEditable = 'false';
    el.insertAdjacentElement('afterend', status);
  }
  return status;
}
function setDriveStatus(el, message, actionLabel, actionFn) {
  const status = driveStatusFor(el);
  status.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = message;
  status.appendChild(text);
  if (actionLabel && actionFn) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn-ghost btn-small drive-retry';
    button.textContent = actionLabel;
    button.addEventListener('click', actionFn);
    status.appendChild(button);
  }
  return status;
}
function clearDriveStatus(el) {
  const status = el.nextElementSibling;
  if (status && status.classList && status.classList.contains('drive-file-status') &&
      status.dataset.forDriveId === (el.dataset.driveId || '')) {
    status.remove();
  }
}
function decorateDriveAttachment(el, root) {
  if (!root || root.id !== 'note-editor') return;
  /* Bloco não editável: o toque abre o anexo em vez de posicionar o
   * cursor dentro dele (vale também para anexo embutido antigo). */
  el.contentEditable = 'false';
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  const link = el.querySelector('a');
  const name = el.dataset.driveName || (link && (link.getAttribute('download') || link.textContent.trim())) || 'anexo';
  el.setAttribute('aria-label', 'Abrir anexo ' + name);
  el.title = 'Toque para abrir';
  if (!el.querySelector('.att-open-hint')) {
    const hint = document.createElement('span');
    hint.className = 'att-open-hint no-save';
    hint.textContent = 'Toque para abrir';
    el.appendChild(hint);
  }
  if (el.querySelector('.drive-remove-attachment')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn-ghost btn-small drive-remove-attachment no-save';
  button.textContent = 'Remover da nota';
  button.title = el.dataset.driveId
    ? 'Tira o anexo desta nota. O arquivo continua na pasta “Caderno Verde” do seu Drive.'
    : 'Tira o anexo desta nota. Como ele está guardado dentro da nota, o arquivo sai junto.';
  el.appendChild(button);
}
async function hydrateDriveFiles(root, options) {
  if (!root) return;
  const opts = options || {};
  const elements = Array.from(root.querySelectorAll(
    'img[data-drive-id], audio[data-drive-id], video[data-drive-id], .attachment'));
  await Promise.all(elements.map(async (el) => {
    const ref = driveElementRef(el);
    if (el.classList.contains('attachment')) {
      /* Decora Drive E embutido: bloco não editável, dica "Toque
       * para abrir" e botão Remover também no anexo antigo. */
      decorateDriveAttachment(el, root);
      return;
    }
    if (!ref.id) return;
    if (el.dataset.driveLoaded === '1' && /^blob:/.test(el.getAttribute('src') || '')) {
      clearDriveStatus(el);
      return;
    }
    el.classList.add('drive-loading');
    el.classList.remove('drive-error');
    setDriveStatus(el, ref.kind === 'audio'
      ? '🎧 Carregando áudio do seu Google Drive…'
      : ref.kind === 'video' ? '🎬 Carregando vídeo do seu Google Drive…'
      : '🖼 Carregando imagem do seu Google Drive…');
    try {
      const url = await getDriveObjectUrl(ref.id, { interactive: !!opts.interactive });
      if (!el.isConnected && root !== document) {
        // A nota pode ter trocado durante o download; a cópia fica no cache.
      }
      el.src = url;
      el.dataset.driveLoaded = '1';
      el.classList.remove('drive-loading', 'drive-error');
      clearDriveStatus(el);
    } catch (e) {
      el.classList.remove('drive-loading');
      el.classList.add('drive-error');
      const needsAuth = e && e.code === 'drive-auth-needed';
      const message = needsAuth
        ? '☁️ Este arquivo está guardado no seu Google Drive. Conecte para ver aqui.'
        : e && e.code === 'drive-not-found'
          ? '⚠️ Arquivo não encontrado na pasta “Caderno Verde” do seu Drive.'
          : !navigator.onLine
            ? '📴 Sem internet para baixar este arquivo do Drive. Depois de aberto uma vez neste aparelho, ele abre offline.'
            : '⚠️ Não foi possível carregar este arquivo do Drive agora.';
      setDriveStatus(el, message, needsAuth ? 'Conectar ao Drive' : 'Tentar de novo', async () => {
        try {
          await getDriveAccessToken();
          await hydrateDriveFiles(root, { interactive: true });
        } catch (err) {
          toast(err && err.code === 'drive-declined'
            ? 'Acesso ao Drive não autorizado. O arquivo continua guardado lá.'
            : 'Não foi possível conectar ao Drive agora. Tente de novo conectado à internet.');
        }
      });
    }
  }));
}
function captureDriveEditorRange() {
  const ed = $('#note-editor');
  const selection = window.getSelection();
  if (ed && selection && selection.rangeCount && ed.contains(selection.anchorNode)) {
    driveSavedRange = selection.getRangeAt(0).cloneRange();
  }
}
function insertHtmlInEditor(html) {
  const ed = $('#note-editor');
  if (!ed) return;
  ed.focus();
  if (driveSavedRange) {
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(driveSavedRange);
  }
  document.execCommand('insertHTML', false, html);
  captureDriveEditorRange();
  scheduleSave();
}
function insertDriveMedia(ref, kind, alt, extraClass) {
  insertHtmlInEditor(driveMediaHtml(ref, kind, alt, extraClass));
  hydrateDriveFiles($('#note-editor'));
}
async function openDriveAttachment(el) {
  const ref = driveElementRef(el);
  if (!ref.id) return;
  try {
    showDriveProgress('Baixando ' + ref.name + ' do seu Drive…', 15);
    const blob = await getDriveBlob(ref.id, { interactive: true });
    showDriveProgress('Arquivo pronto ✓', 100);
    downloadFile(ref.name, blob, ref.type || blob.type);
    toast('Anexo baixado do seu Google Drive: ' + ref.name);
  } catch (e) {
    toast(e && e.code === 'drive-declined'
      ? 'Acesso ao Drive não autorizado. O anexo continua guardado lá.'
      : 'Não foi possível baixar este anexo do Drive agora. Confira a internet e tente de novo.');
  } finally {
    hideDriveProgress();
  }
}
async function removeDriveAttachment(el) {
  const ref = driveElementRef(el);
  if (!(await appConfirm('Tirar “' + ref.name + '” desta nota?\n\nO arquivo continua guardado na pasta “Caderno Verde” do seu Google Drive; só sai da nota.', { title: 'Tirar da nota', okText: 'Tirar da nota' }))) return;
  el.remove();
  scheduleSave();
  toast('Anexo removido da nota. O arquivo continua no seu Google Drive.');
}
async function resolveDriveHtml(html, options) {
  const opts = options || {};
  const div = document.createElement('div');
  div.innerHTML = html || '';
  div.querySelectorAll('.no-save').forEach((el) => el.remove());
  const driveRefs = Array.from(div.querySelectorAll('[data-drive-id]'));
  if (driveRefs.length && !driveTokenValid() && navigator.onLine &&
      state.mode === 'cloud' && auth && auth.currentUser && opts.interactive !== false) {
    let missingFromCache = false;
    for (const el of driveRefs) {
      const id = el.dataset.driveId;
      if (id && !driveObjectUrls.has(id) && !(await getDriveCache(id))) {
        missingFromCache = true;
        break;
      }
    }
    if (missingFromCache) {
      try { await getDriveAccessToken(); } catch (e) { /* exporta com marcador claro */ }
    }
  }
  const media = Array.from(div.querySelectorAll('img[data-drive-id], audio[data-drive-id], video[data-drive-id]'));
  for (const el of media) {
    const ref = driveElementRef(el);
    const isAudio = el.tagName === 'AUDIO';
    if (isAudio && !opts.embedAudio) {
      const marker = document.createElement('p');
      marker.textContent = '🎧 [Áudio guardado no Google Drive: ' + ref.name + ']';
      el.replaceWith(marker);
      continue;
    }
    try {
      const blob = await getDriveBlob(ref.id, { interactive: false });
      el.src = await blobToDataUrl(blob);
      ['data-drive-id', 'data-drive-name', 'data-drive-size', 'data-drive-type', 'data-drive-kind', 'data-drive-loaded']
        .forEach((attr) => el.removeAttribute(attr));
      el.classList.remove('drive-file', 'drive-loading', 'drive-error');
    } catch (e) {
      const marker = document.createElement('p');
      marker.textContent = (isAudio ? '🎧 [Áudio guardado no Google Drive: ' : '🖼 [Imagem guardada no Google Drive: ') +
        ref.name + ' — não foi possível carregar para esta exportação]';
      el.replaceWith(marker);
    }
  }
  for (const el of Array.from(div.querySelectorAll('.attachment[data-drive-id]'))) {
    const ref = driveElementRef(el);
    const link = el.querySelector('a');
    let embedded = false;
    if (opts.embedAttachments && link) {
      try {
        const blob = await getDriveBlob(ref.id, { interactive: false });
        link.setAttribute('href', await blobToDataUrl(blob));
        link.setAttribute('download', ref.name);
        embedded = true;
      } catch (e) { /* marcador abaixo */ }
    }
    if (link) {
      if (!embedded) link.removeAttribute('href');
      link.removeAttribute('data-drive-id');
      link.classList.remove('attachment-open');
    }
    ['data-drive-id', 'data-drive-name', 'data-drive-size', 'data-drive-type', 'data-drive-kind']
      .forEach((attr) => el.removeAttribute(attr));
    el.classList.remove('drive-attachment');
    if (!embedded) {
      const note = document.createElement('span');
      note.className = 'att-drive-note';
      note.textContent = 'arquivo no seu Google Drive';
      el.appendChild(note);
    }
    el.removeAttribute('contenteditable');
  }
  return div.innerHTML;
}
function fmtBytes(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
}
/* ---------- tamanho honesto antes de embutir arquivo na nota ----------
 * Arquivo embutido vira texto base64 dentro da nota: ocupa ~33% a
 * mais que o arquivo e conta no limite de ~1 MB por nota da nuvem.
 * No Google Drive ele NÃO pesa na nota (a nota guarda só a
 * referência). Antes, um PDF de 400 KB caía embutido sem aviso,
 * somava com o que a nota já tinha, estourava o limite e a nota
 * era dividida cortando os anexos. Agora: acima de 100 KB (ou se a
 * nota passar de 80% do limite), a pessoa escolhe ANTES, vendo o
 * tamanho final estimado — conectar o Drive é o caminho principal. */
const EMBED_WARN_FILE_BYTES = 100 * 1024;
function embeddedBytesFor(fileSize) {
  /* base64: 4 caracteres para cada 3 bytes, mais o cabeçalho data:. */
  return Math.ceil(Math.max(0, fileSize || 0) / 3) * 4 + 120;
}
function estimateEmbeddedNoteBytes(currentBytes, fileSize) {
  return Math.max(0, currentBytes || 0) + embeddedBytesFor(fileSize);
}
function embedNeedsWarning(fileSize, currentBytes) {
  if (state.mode !== 'cloud') return false;
  return fileSize > EMBED_WARN_FILE_BYTES ||
    estimateEmbeddedNoteBytes(currentBytes, fileSize) > NOTE_CLOUD_LIMIT_BYTES * 0.8;
}
function currentOpenNoteBytes() {
  const n = currentNote();
  const ed = $('#note-editor');
  if (!n) return 0;
  const html = ed && state.openNoteId === n.id ? cleanEditorHtml(ed) : (n.contentHtml || '');
  return noteByteSize({ ...n, contentHtml: html, contentText: plainTextOf(html) });
}
function chooseEmbedOrDrive(info) {
  return new Promise((resolve) => {
    const current = info.currentBytes || 0;
    const embedded = embeddedBytesFor(info.fileSize);
    const finalBytes = estimateEmbeddedNoteBytes(current, info.fileSize);
    const overLimit = finalBytes > NOTE_CLOUD_LIMIT_BYTES;
    const canDrive = state.mode === 'cloud' && !!(auth && auth.currentUser);
    const wrap = document.createElement('div');
    const lines = [
      '📎 <strong>' + esc(info.name || 'Arquivo') + '</strong> tem <strong>' +
        esc(fmtBytes(info.fileSize)) + '</strong>.',
      'Guardado <strong>dentro da nota</strong>, ele vira texto e ocupa cerca de <strong>' +
        esc(fmtBytes(embedded)) + '</strong> (um terço a mais que o arquivo). ' +
        'A nota ficaria com cerca de <strong>' + esc(fmtBytes(finalBytes)) + '</strong> — ' +
        'o limite para sincronizar é de cerca de 1 MB por nota' +
        (overLimit
          ? ', então ela <strong>não sincronizaria</strong> e ficaria só neste aparelho.'
          : '.'),
      'No seu <strong>Google Drive</strong> o arquivo não pesa na nota: ela guarda só a referência, ' +
        'continua sincronizando e o arquivo fica privado na pasta “Caderno Verde”.'
    ];
    if (info.driveError) {
      lines.push('⚠️ Não deu para guardar no Drive agora' +
        (info.driveError.message ? ': ' + esc(info.driveError.message) : '.') +
        ' Você pode tentar de novo ou guardar dentro da nota mesmo assim.');
    } else if (!canDrive) {
      lines.push('Para usar o Drive, entre com o Google primeiro. Sem isso, o arquivo só pode ficar dentro da nota.');
    }
    wrap.innerHTML = lines.map((l) => '<p>' + l + '</p>').join('');
    const row = document.createElement('div');
    row.className = 'app-dialog-actions';
    let done = false;
    const finish = (value) => { if (!done) { done = true; closeModal(); resolve(value); } };
    const mk = (label, cls, value) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = cls + ' app-dialog-btn'; b.textContent = label;
      b.addEventListener('click', () => finish(value));
      row.appendChild(b);
      return b;
    };
    if (canDrive) mk('☁️ Conectar ao Drive e guardar lá', 'btn-primary', 'drive');
    mk(overLimit
      ? 'Guardar dentro da nota mesmo assim (fica só neste aparelho)'
      : 'Guardar dentro da nota mesmo assim', overLimit ? 'btn-danger' : 'btn-ghost', 'embed');
    mk('Cancelar', 'btn-ghost', 'cancel');
    wrap.appendChild(row);
    openModal('Onde guardar este arquivo?', wrap, true);
    const check = setInterval(() => {
      if (!done && $('#modal-overlay').classList.contains('hidden')) {
        clearInterval(check);
        done = true;
        resolve('cancel'); // fechar sem escolher: nada é inserido
      }
      if (done) clearInterval(check);
    }, 200);
  });
}
/* Guarda preferindo o Drive, sem cair para embutido em silêncio.
 * Devolve { ref } (foi para o Drive), { embed: true } (a pessoa
 * escolheu embutir, ou é arquivo pequeno) ou { cancelled: true }. */
async function storeFilePreferDrive(blob, fileName, mimeType, kind, label) {
  const currentBytes = currentOpenNoteBytes();
  const needsWarning = embedNeedsWarning(blob.size, currentBytes);
  if (!needsWarning || driveTokenValid()) {
    const ref = await tryStoreDriveFile(blob, fileName, mimeType, kind, label);
    if (ref) return { ref: ref };
    if (!needsWarning) return { embed: true };
    /* Grande e o Drive falhou mesmo conectado: pergunta antes de embutir. */
  }
  let driveError = needsWarning && !driveTokenValid() ? null : lastDriveError;
  for (;;) {
    const choice = await chooseEmbedOrDrive({
      name: fileName, fileSize: blob.size, currentBytes: currentBytes, driveError: driveError
    });
    if (choice === 'cancel') return { cancelled: true };
    if (choice === 'embed') return { embed: true };
    /* A pessoa já leu a explicação no diálogo: não repetir a pergunta
     * genérica de conectar; o Google pede a permissão em seguida. */
    const ref = await tryStoreDriveFile(blob, fileName, mimeType, kind, label, { explain: false });
    if (ref) return { ref: ref };
    driveError = lastDriveError;
  }
}
function embeddedInsertToast(kindLabel) {
  const finalBytes = currentOpenNoteBytes();
  if (state.mode === 'cloud' && finalBytes > NOTE_CLOUD_LIMIT_BYTES) {
    toast('⚠️ ' + kindLabel + ' ficou dentro da nota e ela passou do limite da nuvem (cerca de ' +
      fmtBytes(finalBytes) + '): fica só neste aparelho até você mover os arquivos para o Drive ' +
      'nas configurações ou dividir a nota.', null, null, 12000);
  } else if (state.mode === 'cloud') {
    toast(kindLabel + ' ficou dentro da própria nota (cerca de ' + fmtBytes(finalBytes) +
      ' de 1 MB). No Drive ele não pesaria na nota.');
  } else {
    toast(kindLabel + ' ficou dentro da própria nota.');
  }
}

/* Anexo de verdade (PDF, documento, planilha…): Google Drive ou, se
 * couber e o Drive não estiver disponível, embutido dentro da nota. */
async function insertAttachmentFile(file) {
  if (!file) return;
  if (file.size > 50 * 1024 * 1024) { toast('Arquivo muito grande (limite de 50 MB por anexo).'); return; }
  captureDriveEditorRange();
  const isVideo = /^video\//.test(file.type || '');
  const stored = await storeFilePreferDrive(file, file.name, file.type, isVideo ? 'video' : 'anexo',
    isVideo ? 'Guardando vídeo no seu Drive…' : 'Guardando anexo no seu Drive…');
  if (stored.cancelled) { toast('Anexo não inserido.'); return; }
  const ref = stored.ref;
  if (ref && isVideo) {
    insertDriveMedia(ref, 'video', file.name);
    toast('🎬 Vídeo guardado no seu Google Drive e inserido na nota. Toque para assistir aqui mesmo.');
    return;
  }
  if (ref) {
    insertHtmlInEditor(driveAttachmentHtml(ref));
    hydrateDriveFiles($('#note-editor'));
    toast('Anexo guardado no seu Google Drive e inserido na nota.');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    insertHtmlInEditor(
      '<p class="attachment" contenteditable="false"><span>📎</span><a href="' + esc(reader.result) +
      '" class="attachment-open" download="' + esc(file.name) + '">' + esc(file.name) + '</a>' +
      '<span class="att-size">' + esc(fmtBytes(file.size)) + '</span>' +
      '<span class="att-open-hint no-save">Toque para abrir</span></p><p></p>');
    hydrateDriveFiles($('#note-editor'));
    embeddedInsertToast('O anexo');
  };
  reader.readAsDataURL(file);
}
/* Mover arquivos antigos embutidos (base64) para o Drive. Notas com senha
 * ficam de fora, porque o conteúdo delas está criptografado. */
function embeddedFilesInHtml(html) {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  const items = [];
  div.querySelectorAll('img[src^="data:image/"], audio[src^="data:audio/"]').forEach((el) => {
    const src = el.getAttribute('src') || '';
    items.push({ bytes: Math.round(src.length * 0.75) });
  });
  div.querySelectorAll('.attachment a[href^="data:"]').forEach((el) => {
    items.push({ bytes: Math.round((el.getAttribute('href') || '').length * 0.75) });
  });
  return items;
}
function countEmbeddedFiles() {
  let files = 0, bytes = 0, notes = 0, lockedNotes = 0;
  state.notes.forEach((n) => {
    if (n.isLocked) { lockedNotes++; return; }
    const items = embeddedFilesInHtml(n.contentHtml);
    if (items.length) notes++;
    files += items.length;
    bytes += items.reduce((sum, item) => sum + item.bytes, 0);
  });
  return { files: files, bytes: bytes, notes: notes, lockedNotes: lockedNotes };
}
async function migrateEmbeddedFilesToDrive() {
  if (state.mode !== 'cloud' || !auth || !auth.currentUser) {
    toast('Entre com o Google primeiro para mover os arquivos para o seu Drive.');
    return;
  }
  if (state.openNoteId && editorState.dirty) await saveOpenNote();
  const summary = countEmbeddedFiles();
  if (!summary.files) {
    toast('Não há foto, áudio ou anexo embutido para mover. Notas com senha não entram nesta mudança.');
    return;
  }
  if (!(await appConfirm(
    'Mover ' + summary.files + ' arquivo(s) embutido(s) de ' + summary.notes + ' nota(s) ' +
    '(cerca de ' + fmtBytes(summary.bytes) + ') para a pasta “Caderno Verde” do seu Google Drive?\n\n' +
    'Cada nota só é alterada depois que o arquivo dela for guardado no Drive. ' +
    'Notas com senha ficam como estão.', { title: 'Mover para o Drive', okText: 'Mover arquivos' }))) return;
  let moved = 0, failed = 0, changedNotes = 0;
  const total = summary.files;
  try {
    for (const note of state.notes.slice()) {
      if (note.isLocked) continue;
      const div = document.createElement('div');
      div.innerHTML = note.contentHtml || '';
      let changed = false;
      const media = Array.from(div.querySelectorAll('img[src^="data:image/"], audio[src^="data:audio/"]'));
      for (const el of media) {
        const isAudio = el.tagName === 'AUDIO';
        const blob = dataUrlToBlob(el.getAttribute('src'));
        const ext = (blob.type.split('/')[1] || (isAudio ? 'webm' : 'jpg')).replace('jpeg', 'jpg');
        const name = driveSafeFileName(el.getAttribute('alt'), isAudio ? 'audio' : 'foto') +
          '-' + Date.now() + '-' + moved + '.' + ext;
        showDriveProgress('Movendo arquivos para o Drive (' + (moved + failed + 1) + ' de ' + total + ')…',
          Math.round(((moved + failed) / total) * 100));
        const ref = await tryStoreDriveFile(blob, name, blob.type, isAudio ? 'audio' : 'imagem',
          'Movendo arquivo para o Drive…');
        if (!ref) { failed++; continue; }
        el.removeAttribute('src');
        el.classList.add('drive-file');
        el.dataset.driveId = ref.id;
        el.dataset.driveName = ref.name;
        el.dataset.driveSize = String(ref.size);
        el.dataset.driveType = ref.type;
        el.dataset.driveKind = ref.kind;
        if (!el.getAttribute('alt') && !isAudio) el.setAttribute('alt', ref.name);
        changed = true;
        moved++;
      }
      const attachments = Array.from(div.querySelectorAll('.attachment a[href^="data:"]'));
      for (const link of attachments) {
        const blob = dataUrlToBlob(link.getAttribute('href'));
        const name = link.getAttribute('download') || link.textContent.trim() || 'anexo';
        showDriveProgress('Movendo arquivos para o Drive (' + (moved + failed + 1) + ' de ' + total + ')…',
          Math.round(((moved + failed) / total) * 100));
        const ref = await tryStoreDriveFile(blob, name, blob.type, 'anexo',
          'Movendo anexo para o Drive…');
        if (!ref) { failed++; continue; }
        const holder = link.closest('.attachment');
        if (holder) {
          const replacement = document.createElement('div');
          replacement.innerHTML = driveAttachmentHtml(ref);
          holder.replaceWith(replacement.firstElementChild);
        }
        changed = true;
        moved++;
      }
      if (changed) {
        const html = div.innerHTML;
        saveNotePatch({ ...note, contentHtml: html, contentText: plainTextOf(html), updatedAt: nowIso() });
        changedNotes++;
      }
      if (lastDriveError && lastDriveError.code === 'drive-declined') break;
    }
  } finally {
    hideDriveProgress();
  }
  renderAll();
  if (moved) {
    toast('☁️ ' + moved + ' arquivo(s) movido(s) para o seu Google Drive em ' + changedNotes + ' nota(s).' +
      (failed ? ' ' + failed + ' não foi(ram) movido(s) e continua(m) dentro da nota.' : ''));
  } else {
    toast('Nenhum arquivo foi movido. Suas notas continuam como estavam.');
  }
}

/* ---------------- conflito entre aparelhos ---------------- */
function resolveConflict(keepMine) {
  const incoming = editorState.conflict;
  editorState.conflict = null;
  hideConflictBanner();
  if (!incoming) return;
  if (keepMine) {
    editorState.baseUpdatedAt = incoming.updatedAt;
    editorState.dirty = true;
    saveOpenNote();
    toast('Sua versão foi mantida e salva.');
  } else {
    const i = state.notes.findIndex((x) => x.id === incoming.id);
    if (i >= 0) state.notes[i] = incoming; else state.notes.unshift(incoming);
    editorState.dirty = false;
    editorState.baseUpdatedAt = incoming.updatedAt;
    clearDraft(incoming.id);
    delete decryptedCache[incoming.id];
    renderAll();
    toast('Versão do outro aparelho carregada.');
  }
}

/* ---------------- primeira sincronização: migração e boas-vindas ---------------- */
let firstCloudHandled = false;
function onFirstCloudLoad() {
  if (firstCloudHandled) return;
  firstCloudHandled = true;
  maybeMigrateLocalNotes();
  applyUrlParams();
  maybeShowWelcome();
}
/* Notas criadas sem login não ficam presas: oferece levar para a nuvem. */
function maybeMigrateLocalNotes() {
  if (state.mode !== 'cloud' || !state.user) return;
  const flagKey = 'caderno-verde-migrated-' + state.user.uid;
  try { if (localStorage.getItem(flagKey)) return; } catch (e) {}
  const local = loadLocal();
  const localNotes = (local.notes || []).filter((n) => !n.trashedAt);
  if (!localNotes.length) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p>Você tem <strong>' + localNotes.length + ' nota(s)</strong> salvas só neste aparelho ' +
    '(do uso sem login). Quer trazer essas notas para a sua nuvem, junto das outras?</p>' +
    '<p class="muted">Nada é apagado deste aparelho; as notas são copiadas.</p>';
  const yes = document.createElement('button');
  yes.type = 'button'; yes.className = 'btn-primary'; yes.textContent = 'Trazer para a nuvem';
  yes.addEventListener('click', () => {
    const nbIdMap = {};
    (local.notebooks || []).forEach((nb) => {
      const existing = state.notebooks.find((x) => norm(x.name) === norm(nb.name));
      if (existing) { nbIdMap[nb.id] = existing.id; return; }
      const copy = { ...nb, id: uid(), parentId: null, updatedAt: nowIso() };
      nbIdMap[nb.id] = copy.id;
      upsertNotebook(copy); saveDoc('notebooks', copy);
    });
    let migrated = 0;
    localNotes.forEach((n) => {
      const copy = normalizeNote({
        ...n, id: uid(),
        notebookId: n.notebookId ? (nbIdMap[n.notebookId] || null) : null,
        updatedAt: nowIso()
      });
      upsertNote(copy); saveDoc('notes', copy);
      migrated++;
    });
    try { localStorage.setItem(flagKey, '1'); } catch (e) {}
    closeModal(); renderAll();
    toast(migrated + ' nota(s) trazida(s) para a nuvem. 🎉');
  });
  const no = document.createElement('button');
  no.type = 'button'; no.className = 'btn-ghost'; no.textContent = 'Agora não';
  no.addEventListener('click', () => {
    try { localStorage.setItem(flagKey, 'later'); } catch (e) {}
    closeModal();
  });
  wrap.appendChild(yes); wrap.appendChild(no);
  openModal('📥 Notas deste aparelho', wrap);
}

/* ---------------- boas-vindas (primeiro uso) ---------------- */
function maybeShowWelcome() {
  if (!state.pinUnlocked) return; // só depois de desbloquear
  let seen = false;
  try { seen = !!localStorage.getItem('caderno-verde-welcome-v1'); } catch (e) {}
  if (seen) return;
  try { localStorage.setItem('caderno-verde-welcome-v1', '1'); } catch (e) {}
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<div class="welcome-steps">' +
    '<div class="step"><span class="step-num">1</span><span><strong>Crie notas</strong> com o botão verde “+ Nova nota” ou a tecla Alt+N. Tudo salva sozinho.</span></div>' +
    '<div class="step"><span class="step-num">2</span><span><strong>Organize</strong> em cadernos (dá para ter subcadernos) e etiquetas, e ache tudo pela busca — ela entende várias palavras e filtros como <em>tag:casa</em>.</span></div>' +
    '<div class="step"><span class="step-num">3</span><span><strong>Suas notas sincronizam</strong> entre celular e computador pelo Google, depois de desbloquear com PIN ou digital/rosto. Só você abre este caderno.</span></div>' +
    '</div>';
  const example = document.createElement('button');
  example.type = 'button'; example.className = 'btn-primary';
  example.textContent = 'Criar uma nota de exemplo';
  example.addEventListener('click', () => {
    const note = newNote({
      title: 'Bem-vindo ao Caderno Verde 📗',
      tags: ['exemplo'],
      contentHtml:
        '<h2>Como usar</h2><p>Escreva aqui como num caderno de verdade: use os botões da barra para ' +
        '<strong>negrito</strong>, <em>itálico</em>, <span style="background-color: #fff176">marca-texto</span> e títulos.</p>' +
        '<h2>Tarefas</h2><ul class="checklist">' +
        '<li><input type="checkbox"><span>Marcar esta tarefa como feita</span></li>' +
        '<li><input type="checkbox"><span>Criar minha primeira nota</span></li>' +
        '<li><input type="checkbox"><span>Apagar esta nota de exemplo quando não precisar mais</span></li></ul>' +
        '<h2>Dicas rápidas</h2><p>Digite <strong>/</strong> no início da linha para inserir blocos. ' +
        'A <strong>Nota de Hoje</strong> (na barra lateral) traz as tarefas que ficaram de ontem. ' +
        'Cole texto de sites mantendo a formatação, e fotos direto na nota.</p>',
      contentText: ''
    });
    note.contentText = plainTextOf(note.contentHtml);
    saveNotePatch(note);
    closeModal();
    openNote(note.id);
  });
  const skip = document.createElement('button');
  skip.type = 'button'; skip.className = 'btn-ghost'; skip.textContent = 'Começar sem exemplo';
  skip.addEventListener('click', closeModal);
  wrap.appendChild(example); wrap.appendChild(skip);
  openModal('📗 Bem-vindo ao Caderno Verde', wrap);
}

/* ---------------- compartilhar para virar nota + atalhos do ícone ---------------- */
let pendingUrlAction = null;
function readUrlParams() {
  try {
    const params = new URLSearchParams(location.search);
    const action = params.get('action');
    const title = params.get('title') || '';
    const text = params.get('text') || '';
    const url = params.get('url') || '';
    const noteId = params.get('note');
    const snooze = params.get('snooze');
    const snoozeMin = params.get('min');
    if (action || title || text || url || noteId || snooze) {
      pendingUrlAction = { action, title, text, url, noteId, snooze, snoozeMin };
      history.replaceState(null, '', location.pathname);
    }
  } catch (e) {}
}
function applyUrlParams() {
  if (!state.pinUnlocked) return; // espera desbloquear, sem perder a ação
  if (!pendingUrlAction) return;
  const p = pendingUrlAction;
  pendingUrlAction = null;
  if (p.snooze === 'tomorrow' && p.noteId) { snoozeReminderTomorrow(p.noteId); return; }
  if (p.snooze) { snoozeReminder(p.snooze, parseInt(p.snoozeMin, 10) || 10); return; }
  if (p.noteId) {
    if (state.notes.some((n) => n.id === p.noteId && !n.trashedAt)) openNote(p.noteId);
    return;
  }
  if (p.action === 'new') { const n = newNote(); openNote(n.id); return; }
  if (p.action === 'daily') { openDailyNote(); return; }
  if (p.action === 'search') {
    goView('inbox');
    setTimeout(() => { const s = $('#search-input'); if (s) s.focus(); }, 80);
    return;
  }
  if (p.title || p.text || p.url) {
    const bodyParts = [];
    if (p.text) bodyParts.push('<p>' + esc(p.text).replace(/\n/g, '<br>') + '</p>');
    if (p.url) bodyParts.push('<p><a href="' + esc(p.url) + '">' + esc(p.url) + '</a></p>');
    const html = bodyParts.join('') || '<p></p>';
    const note = newNote({
      title: (p.title || (p.text || '').split('\n')[0] || 'Nota compartilhada').slice(0, 120),
      contentHtml: html, contentText: plainTextOf(html), tags: ['compartilhado']
    });
    openNote(note.id);
    toast('Nota criada a partir do compartilhamento. 📥');
  }
}

/* ---------------- rascunho da tela inicial (aparelho + nuvem) ---------------- */
const SCRATCH_KEY = 'caderno-verde-scratchpad-v1';
let scratchTimer = null;
function loadScratchpadLocal() {
  const el = $('#scratchpad');
  if (!el) return;
  try { el.value = CvStore.get(SCRATCH_KEY) || ''; } catch (e) {}
}
function subscribeScratchpadCloud() {
  if (state.mode !== 'cloud' || !db || !state.user) return;
  try {
    const unsub = db.collection('users').doc(state.user.uid).collection('meta').doc('scratchpad')
      .onSnapshot((doc) => {
        const el = $('#scratchpad');
        if (!el || !doc.exists) return;
        const data = doc.data() || {};
        if (document.activeElement !== el && typeof data.text === 'string' && el.value !== data.text) {
          el.value = data.text;
          safeSetItem(SCRATCH_KEY, data.text, 'o rascunho');
        }
      }, (e) => console.warn('Rascunho na nuvem indisponível:', e && e.code));
    state.unsubscribers.push(unsub);
  } catch (e) {}
}
function persistScratchpad() {
  const el = $('#scratchpad');
  if (!el) return;
  safeSetItem(SCRATCH_KEY, el.value, 'o rascunho');
  if (state.mode === 'cloud' && db && state.user) {
    db.collection('users').doc(state.user.uid).collection('meta').doc('scratchpad')
      .set({ text: el.value, updatedAt: nowIso() })
      .catch((e) => console.warn('Não foi possível sincronizar o rascunho:', e && e.code));
  }
}

/* ---------------- aparência e configurações sincronizadas ---------------- */
let prefsCloudReady = false;
let prefsSyncTimer = null;
const PREFS_SYNC_KEYS = ['theme', 'accent', 'editorFont', 'fontSize', 'lineHeight', 'spellcheck',
  'compactToolbar', 'privacyBlur', 'simpleMode', 'typewriter', 'autoLockMin', 'autoLockDefaultV2',
  'autoLockDefaultV3', 'autoLockExplicit', 'listMode',
  'printTags', 'printDate', 'printHideDone', 'savedSearches', 'dailyWordGoal', 'collapsedNotebooks',
  'notifications'];
function syncPrefsToCloud() {
  if (!prefsCloudReady || state.mode !== 'cloud' || !db || !state.user) return;
  clearTimeout(prefsSyncTimer);
  prefsSyncTimer = setTimeout(() => {
    const data = { updatedAt: nowIso(), settings: state.settings };
    PREFS_SYNC_KEYS.forEach((k) => { if (prefs[k] !== undefined) data[k] = prefs[k]; });
    db.collection('users').doc(state.user.uid).collection('meta').doc('prefs')
      .set(cleanDoc(data))
      .catch((e) => console.warn('Não foi possível sincronizar a aparência:', e && e.code));
  }, 800);
}
function subscribePrefsCloud() {
  if (state.mode !== 'cloud' || !db || !state.user) return;
  try {
    const unsub = db.collection('users').doc(state.user.uid).collection('meta').doc('prefs')
      .onSnapshot((doc) => {
        prefsCloudReady = true;
        if (!doc.exists) { syncPrefsToCloud(); return; }
        const data = doc.data() || {};
        let changed = false;
        PREFS_SYNC_KEYS.forEach((k) => {
          if (data[k] !== undefined && JSON.stringify(data[k]) !== JSON.stringify(prefs[k])) {
            prefs[k] = data[k]; changed = true;
          }
        });
        if (data.settings && typeof data.settings === 'object') {
          state.settings = { ...state.settings, ...data.settings };
          safeSetItem(SETTINGS_KEY, JSON.stringify(state.settings), 'as configurações');
        }
        /* Preferência antiga vinda da nuvem (5 min de fábrica, sem a
         * marca nova nem escolha explícita) migra para 1 minuto aqui
         * também, senão a nuvem desfazia a migração local. */
        let migratedAutoLock = false;
        if (!prefs.autoLockDefaultV3) {
          prefs.autoLockDefaultV3 = true;
          if (!prefs.autoLockExplicit && Number(prefs.autoLockMin) === 5) prefs.autoLockMin = 1;
          migratedAutoLock = true;
        }
        if (changed || migratedAutoLock) {
          safeSetItem(PREFS_KEY, JSON.stringify(prefs), 'a aparência');
          applyPrefs(); renderSidebar(); renderList();
          if (typeof armAutoLock === 'function') armAutoLock();
          if (migratedAutoLock) syncPrefsToCloud();
        }
      }, (e) => { prefsCloudReady = true; console.warn('Aparência na nuvem indisponível:', e && e.code); });
    state.unsubscribers.push(unsub);
  } catch (e) { prefsCloudReady = true; }
}

/* ---------------- histórico de versões na nuvem ---------------- */
const cloudVersionTimers = {};
function recordCloudVersion(note) {
  if (state.mode !== 'cloud' || !db || !state.user || !note || note.isLocked) return;
  clearTimeout(cloudVersionTimers[note.id]);
  cloudVersionTimers[note.id] = setTimeout(async () => {
    try {
      const ref = db.collection('users').doc(state.user.uid).collection('versions').doc(note.id);
      const doc = await ref.get();
      const list = doc.exists && Array.isArray(doc.data().list) ? doc.data().list : [];
      const last = list[0];
      if (last && last.contentHtml === note.contentHtml && last.title === note.title) return;
      if (last && (Date.now() - new Date(last.savedAt).getTime()) < 5 * 60 * 1000) return;
      list.unshift({
        id: uid(), savedAt: nowIso(), title: note.title || '',
        contentHtml: note.contentHtml || '', contentText: note.contentText || ''
      });
      await ref.set({ list: list.slice(0, 10), updatedAt: nowIso() });
    } catch (e) { console.warn('Versão na nuvem indisponível:', e && e.code); }
  }, 1500);
}
async function fetchCloudVersions(noteId) {
  if (state.mode !== 'cloud' || !db || !state.user) return [];
  try {
    const doc = await db.collection('users').doc(state.user.uid).collection('versions').doc(noteId).get();
    return doc.exists && Array.isArray(doc.data().list) ? doc.data().list : [];
  } catch (e) { return []; }
}
function deleteLocalVersions(noteId) {
  const map = loadVersions();
  if (map[noteId]) { delete map[noteId]; saveVersions(map); }
}
function deleteCloudVersions(noteId) {
  if (state.mode !== 'cloud' || !db || !state.user) return;
  db.collection('users').doc(state.user.uid).collection('versions').doc(noteId)
    .delete().catch(() => {});
}

/* ---------------- botão voltar do Android / histórico ---------------- */
let expectedPops = 0;
let modalPushed = false;
function pushHistoryState(extra) {
  try {
    history.pushState({
      cv: true, view: state.view, note: state.openNoteId,
      modal: !!(extra && extra.modal)
    }, '');
  } catch (e) {}
}
function goBackInApp() {
  if (state.openNoteId) saveOpenNote();
  if (history.state && history.state.cv && history.state.note) {
    history.back();
    return;
  }
  state.openNoteId = null;
  editorState.noteId = null;
  renderAll();
  document.body.dataset.mobilePanel = 'list';
}
window.addEventListener('popstate', (e) => {
  if (expectedPops > 0) { expectedPops--; return; }
  const st = e.state || {};
  // Janela aberta: voltar fecha a janela primeiro.
  if (!$('#modal-overlay').classList.contains('hidden')) {
    modalPushed = false;
    closeModal(true);
    return;
  }
  if (!$('#palette-overlay').classList.contains('hidden')) { closePalette(); return; }
  if (!$('#slides-overlay').classList.contains('hidden')) { closeSlides(); return; }
  if (st.note && st.note !== state.openNoteId) {
    if (state.notes.some((n) => n.id === st.note && !n.trashedAt)) {
      const id = st.note;
      readMode = true;
      state.openNoteId = id;
      editorState.noteId = id;
      editorState.dirty = false;
      const n = currentNote();
      editorState.baseUpdatedAt = n ? n.updatedAt : null;
      renderAll();
      return;
    }
  }
  if (!st.note && state.openNoteId) {
    if (editorState.dirty) saveOpenNote();
    state.openNoteId = null;
    editorState.noteId = null;
    renderAll();
    document.body.dataset.mobilePanel = 'list';
    return;
  }
  if (st.view && st.view !== state.view) {
    state.view = st.view;
    state.openNoteId = null;
    renderAll();
  }
});

/* Janelas: foco preso dentro, devolvido ao fechar, voltar fecha. */
const _openModal = openModal;
let lastFocusedBeforeModal = null;
openModal = function (title, bodyEl, wide) {
  lastFocusedBeforeModal = document.activeElement;
  _openModal(title, bodyEl, wide);
  if (!modalPushed) { pushHistoryState({ modal: true }); modalPushed = true; }
  const box = $('.modal-box');
  const focusables = Array.from(box.querySelectorAll('button, input, select, textarea, [tabindex]'))
    .filter((el) => el.id !== 'modal-close');
  const first = box.querySelector('input, select, textarea') || focusables[0];
  // Não rouba o foco se quem abriu a janela já colocou o foco num botão
  // dela (ex.: diálogo perigoso nasce no Cancelar, não no ✕ nem no OK).
  if (first) setTimeout(() => {
    if (!box.contains(document.activeElement) || document.activeElement === document.body) {
      first.focus();
    }
  }, 40);
};
const _closeModal = closeModal;
closeModal = function (fromPop) {
  const wasOpen = !$('#modal-overlay').classList.contains('hidden');
  _closeModal();
  if (wasOpen && modalPushed && !fromPop) {
    modalPushed = false;
    expectedPops++;
    try { history.back(); } catch (e) { expectedPops = 0; }
  } else if (fromPop) {
    modalPushed = false;
  }
  if (lastFocusedBeforeModal && lastFocusedBeforeModal.focus) {
    try { lastFocusedBeforeModal.focus(); } catch (e) {}
    lastFocusedBeforeModal = null;
  }
};
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  if ($('#modal-overlay').classList.contains('hidden')) return;
  const box = $('.modal-box');
  const focusables = Array.from(box.querySelectorAll('button, input, select, textarea, [tabindex]'))
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ---------------- nova versão do app (service worker) ---------------- */
function watchServiceWorkerUpdates() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.getRegistration().then((reg) => {
    if (!reg) return;
    const announce = (worker) => {
      toast('✨ Nova versão do Caderno Verde disponível.', 'Atualizar', () => {
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!reloaded) { reloaded = true; location.reload(); }
        });
        worker.postMessage({ type: 'SKIP_WAITING' });
        setTimeout(() => { if (!reloaded) location.reload(); }, 2500);
      }, 15000);
    };
    if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) announce(worker);
      });
    });
  }).catch(() => {});
}

/* ---------------- lembrete que realmente avisa ----------------
 * Sem servidor não há aviso com o app totalmente fechado: o aviso dispara
 * com o app aberto ou recém-aberto (e a soneca adia o lembrete). Isso está
 * escrito nas configurações, em linguagem simples. */
const NOTIFIED_KEY = 'caderno-verde-notified-v1';
function notifiedMap() {
  try { return JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '{}'); } catch (e) { return {}; }
}
function markNotified(noteId, reminderAt) {
  const map = notifiedMap();
  map[noteId] = reminderAt;
  // Limpa registros velhos para não crescer sem fim.
  Object.keys(map).forEach((k) => {
    if (new Date(map[k]).getTime() < Date.now() - 7 * 24 * 3600 * 1000) delete map[k];
  });
  safeSetItem(NOTIFIED_KEY, JSON.stringify(map), 'os avisos de lembrete');
}
function notificationsEnabled() {
  return !!(prefs.notifications && 'Notification' in window && Notification.permission === 'granted');
}
async function enableNotifications() {
  if (!('Notification' in window)) {
    toast('Este aparelho/navegador não mostra notificações.');
    return false;
  }
  let permission = Notification.permission;
  if (permission === 'default') {
    try { permission = await Notification.requestPermission(); } catch (e) {}
  }
  if (permission !== 'granted') {
    toast('Permissão de notificação negada. Você pode liberar nas configurações do navegador/aparelho.');
    return false;
  }
  prefs.notifications = true;
  savePrefs();
  toast('🔔 Avisos de lembrete ativados neste aparelho.');
  checkRemindersNow();
  return true;
}
function snoozeReminderUntil(noteId, when) {
  const n = state.notes.find((x) => x.id === noteId);
  if (!n) return;
  saveNotePatch({ ...n, reminderAt: when.toISOString(), updatedAt: nowIso() });
  markNotified(noteId, ''); // libera avisar de novo no novo horário
  const map = notifiedMap(); delete map[noteId];
  safeSetItem(NOTIFIED_KEY, JSON.stringify(map), 'os avisos de lembrete');
  renderAll();
  toast('⏰ Lembrete adiado para ' + fmtDateTime(when.toISOString()) + '.');
}
function snoozeReminder(noteId, minutes) {
  snoozeReminderUntil(noteId, new Date(Date.now() + minutes * 60 * 1000));
}
function snoozeReminderTomorrow(noteId) {
  const when = new Date();
  when.setDate(when.getDate() + 1); when.setHours(9, 0, 0, 0);
  snoozeReminderUntil(noteId, when);
}
/* Próxima vez de um lembrete que repete, pulando as vencidas com o
 * aplicativo fechado (sem acumular avisos atrasados). */
function nextReminderDate(fromIso, repeat) {
  const d = new Date(fromIso);
  if (!repeat || isNaN(d)) return null;
  for (let i = 0; i < 400; i++) {
    if (repeat === 'daily') d.setDate(d.getDate() + 1);
    else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
    else if (repeat === 'monthly') {
      const day = d.getDate();
      d.setDate(1); d.setMonth(d.getMonth() + 1);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, last));
    } else if (repeat === 'weekdays') {
      do { d.setDate(d.getDate() + 1); } while (d.getDay() === 0 || d.getDay() === 6);
    } else return null;
    if (d.getTime() > Date.now()) return d;
  }
  return d;
}
async function fireReminderNotification(n, early) {
  const title = (early ? '⏰ Lembrete chegando: ' : '🔔 Lembrete: ') + (n.title || 'Sem título');
  const body = snippetOf(n) || 'Toque para abrir a nota.';
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg && reg.showNotification) {
      await reg.showNotification(title, {
        body: body, icon: 'icon-192.png', badge: 'icon-192.png',
        tag: 'cv-reminder-' + n.id, data: { noteId: n.id },
        actions: [
          { action: 'snooze10', title: 'Adiar 10 min' },
          { action: 'snoozeTomorrow', title: 'Amanhã às 9h' }
        ]
      });
      return;
    }
  } catch (e) { /* cai para a notificação simples abaixo */ }
  try { new Notification(title, { body: body, icon: 'icon-192.png' }); } catch (e) {}
}
function checkRemindersNow() {
  if (!state.pinUnlocked) return; // bloqueado: lembrete não mostra título de nota
  // Modo local também avisa: lembrete não depende de conta conectada.
  const now = Date.now();
  const map = notifiedMap();
  activeNotes().forEach((n) => {
    if (!n.reminderAt) return;
    const when = new Date(n.reminderAt).getTime();
    if (!when) return;
    // Pré-aviso: apita uma vez, antes da hora.
    const earlyMin = Number(n.reminderEarlyMin) || 0;
    if (earlyMin && when > now && now >= when - earlyMin * 60000) {
      const earlyKey = n.reminderAt + ':antes';
      if (map[n.id] !== earlyKey && map[n.id] !== n.reminderAt) {
        markNotified(n.id, earlyKey);
        if (notificationsEnabled()) fireReminderNotification(n, true);
        toast('⏰ Lembrete chegando (' + fmtDateTime(n.reminderAt) + '): ' + (n.title || 'Sem título'),
          'Adiar 10 min', () => snoozeReminder(n.id, 10), 12000);
      }
      return;
    }
    if (when > now) return;
    if (map[n.id] === n.reminderAt) return; // já avisou deste horário
    markNotified(n.id, n.reminderAt);
    if (notificationsEnabled()) fireReminderNotification(n);
    // Lembrete que repete já marca a próxima vez.
    const next = n.reminderRepeat ? nextReminderDate(n.reminderAt, n.reminderRepeat) : null;
    if (next) {
      saveNotePatch({ ...n, reminderAt: next.toISOString(), updatedAt: nowIso() });
      const m2 = notifiedMap(); delete m2[n.id];
      safeSetItem(NOTIFIED_KEY, JSON.stringify(m2), 'os avisos de lembrete');
      renderAll();
    }
    toast('🔔 Lembrete: ' + (n.title || 'Sem título') +
      (next ? ' (repete: próxima vez ' + fmtDateTime(next.toISOString()) + ')' : ''),
      'Adiar 10 min', () => snoozeReminder(n.id, 10), 12000);
  });
  updateAppBadge();
}
function updateAppBadge() {
  try {
    if (!('setAppBadge' in navigator)) return;
    const today = todayIsoLocal();
    const count = activeNotes().filter((n) =>
      (n.reminderAt && new Date(n.reminderAt) < new Date()) ||
      (n.dueDate && n.dueDate <= today)).length;
    if (count > 0) navigator.setAppBadge(count).catch(() => {});
    else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch (e) {}
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    const data = e.data || {};
    if (data.type === 'cv-snooze' && data.noteId) snoozeReminder(data.noteId, data.minutes || 10);
    if (data.type === 'cv-snooze-tomorrow' && data.noteId) snoozeReminderTomorrow(data.noteId);
    if (data.type === 'cv-open-note' && data.noteId &&
        state.notes.some((n) => n.id === data.noteId && !n.trashedAt)) openNote(data.noteId);
  });
}

/* ---------------- ditado por voz ---------------- */
let dictation = null;
function toggleDictation(btn) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    toast('O ditado por voz não está disponível neste aparelho/navegador. No Chrome do Android ele funciona.');
    return;
  }
  if (dictation) { dictation.stop(); return; }
  const rec = new Recognition();
  rec.lang = 'pt-BR';
  rec.continuous = true;
  rec.interimResults = false;
  dictation = rec;
  if (btn) { btn.classList.add('recording'); btn.textContent = '⏹️'; btn.title = 'Parar ditado'; btn.setAttribute('aria-label', 'Parar ditado'); }
  toast('🎤 Ditando… fale e o texto entra na nota. Toque de novo para parar.');
  rec.onresult = (event) => {
    let text = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      if (event.results[i].isFinal) text += event.results[i][0].transcript;
    }
    if (text.trim()) {
      const ed = $('#note-editor');
      ed.focus();
      document.execCommand('insertText', false, text.trim() + ' ');
      scheduleSave();
    }
  };
  rec.onerror = (event) => {
    if (event.error === 'not-allowed') toast('Permissão do microfone negada. Libere o microfone para ditar.');
  };
  rec.onend = () => {
    dictation = null;
    if (btn) { btn.classList.remove('recording'); btn.textContent = '🎤'; btn.title = 'Ditar por voz'; btn.setAttribute('aria-label', 'Ditar por voz'); }
  };
  try { rec.start(); } catch (e) { dictation = null; }
}

/* ---------------- desenho à mão ---------------- */
function openDrawingModal() {
  const wrap = document.createElement('div');
  wrap.className = 'draw-wrap';
  wrap.innerHTML =
    '<div class="draw-tools">' +
    '<label>Cor <input id="draw-color" type="color" value="#123528"></label>' +
    '<label>Grossura <input id="draw-size" type="range" min="1" max="24" value="4"></label>' +
    '<button type="button" id="draw-eraser" class="btn-ghost btn-small">🧽 Borracha</button>' +
    '<button type="button" id="draw-undo" class="btn-ghost btn-small">↩ Desfazer</button>' +
    '<button type="button" id="draw-clear" class="btn-ghost btn-small">Limpar</button>' +
    '</div>' +
    '<canvas id="draw-canvas" class="draw-canvas" aria-label="Área de desenho"></canvas>' +
    '<p class="muted">Desenhe com o dedo ou o mouse. Ao salvar, o desenho entra na nota como imagem.</p>';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button'; saveBtn.className = 'btn-primary'; saveBtn.textContent = 'Salvar desenho na nota';
  wrap.appendChild(saveBtn);
  openModal('✏️ Desenhar à mão', wrap, true);

  const canvas = wrap.querySelector('#draw-canvas');
  const ctx = canvas.getContext('2d');
  const strokes = [];
  let current = null;
  let erasing = false;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const snapshot = strokes.slice();
    canvas.width = Math.max(300, Math.round(rect.width * 2));
    canvas.height = Math.max(200, Math.round(rect.height * 2));
    redraw(snapshot);
  };
  const redraw = (list) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    (list || strokes).forEach((s) => {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size * 2;
      ctx.beginPath();
      s.points.forEach((p, i) => {
        const x = p.x * canvas.width, y = p.y * canvas.height;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      if (s.points.length === 1) ctx.lineTo(s.points[0].x * canvas.width + 0.1, s.points[0].y * canvas.height);
      ctx.stroke();
    });
  };
  requestAnimationFrame(resize);
  const pos = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
  };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    current = {
      color: erasing ? '#ffffff' : wrap.querySelector('#draw-color').value,
      size: parseInt(wrap.querySelector('#draw-size').value, 10) * (erasing ? 3 : 1),
      points: [pos(e)]
    };
    strokes.push(current);
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current) return;
    current.points.push(pos(e));
    redraw();
  });
  const endStroke = () => { current = null; };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  wrap.querySelector('#draw-eraser').addEventListener('click', (e) => {
    erasing = !erasing;
    e.currentTarget.classList.toggle('active', erasing);
    e.currentTarget.textContent = erasing ? '✏️ Caneta' : '🧽 Borracha';
  });
  wrap.querySelector('#draw-undo').addEventListener('click', () => { strokes.pop(); redraw(); });
  wrap.querySelector('#draw-clear').addEventListener('click', () => { strokes.length = 0; redraw(); });
  saveBtn.addEventListener('click', async () => {
    if (!strokes.length) { toast('Desenhe algo primeiro.'); return; }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    closeModal();
    captureDriveEditorRange();
    const stored = await storeFilePreferDrive(blob, 'desenho-' + Date.now() + '.png', 'image/png', 'desenho',
      'Guardando desenho no seu Drive…');
    if (stored.cancelled) { toast('Desenho não inserido.'); return; }
    if (stored.ref) {
      insertDriveMedia(stored.ref, 'imagem', 'Desenho', 'drawing');
      toast('Desenho guardado no seu Google Drive e inserido na nota.');
    } else {
      insertImageDataUrl(canvas.toDataURL('image/png'), { alreadyDecided: true });
    }
  });
}

/* ---------------- tabela editável ---------------- */
let tableToolsEl = null;
function hideTableTools() {
  if (tableToolsEl) { tableToolsEl.remove(); tableToolsEl = null; }
}
function showTableTools(table) {
  hideTableTools();
  if (!table || readMode) return;
  const tools = document.createElement('div');
  tools.className = 'table-tools no-save';
  tools.contentEditable = 'false';
  const actions = [
    ['+ Linha', () => {
      const cell = currentTableCell();
      const row = cell ? cell.closest('tr') : table.rows[table.rows.length - 1];
      const newRow = document.createElement('tr');
      for (let i = 0; i < row.children.length; i++) {
        const td = document.createElement('td'); td.innerHTML = '<br>'; newRow.appendChild(td);
      }
      row.after(newRow);
    }],
    ['+ Coluna', () => {
      const cell = currentTableCell();
      const idx = cell ? Array.from(cell.parentElement.children).indexOf(cell) : 0;
      Array.from(table.rows).forEach((row) => {
        const isHeader = row.children[0] && row.children[0].tagName === 'TH';
        const c = document.createElement(isHeader ? 'th' : 'td');
        c.innerHTML = isHeader ? 'Coluna' : '<br>';
        row.insertBefore(c, row.children[idx + 1] || null);
      });
    }],
    ['− Linha', () => {
      const cell = currentTableCell();
      if (cell && table.rows.length > 1) cell.closest('tr').remove();
      else toast('A tabela precisa de pelo menos uma linha.');
    }],
    ['− Coluna', () => {
      const cell = currentTableCell();
      if (!cell) return;
      const idx = Array.from(cell.parentElement.children).indexOf(cell);
      if (table.rows[0] && table.rows[0].children.length <= 1) { toast('A tabela precisa de pelo menos uma coluna.'); return; }
      Array.from(table.rows).forEach((row) => { if (row.children[idx]) row.children[idx].remove(); });
    }],
    ['🗑️ Tabela', async () => {
      if (await appConfirm('Apagar esta tabela inteira?', { title: 'Apagar tabela', okText: 'Apagar', danger: true })) { table.remove(); hideTableTools(); }
    }]
  ];
  actions.forEach(([label, fn]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label;
    b.addEventListener('mousedown', (e) => {
      e.preventDefault();
      fn();
      scheduleSave();
      if (document.body.contains(table)) showTableTools(table);
    });
    tools.appendChild(b);
  });
  document.body.appendChild(tools);
  tableToolsEl = tools;
  const rect = table.getBoundingClientRect();
  tools.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 340)) + 'px';
  tools.style.top = Math.max(8, rect.top - 48) + 'px';
}
function currentTableCell() {
  const sel = window.getSelection();
  if (!sel || !sel.anchorNode) return null;
  const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement;
  return el && el.closest ? el.closest('td, th') : null;
}

/* ---------------- arrastar arquivo para a janela ---------------- */
function bindDragDropFiles() {
  let dragDepth = 0;
  const overlay = $('#drop-overlay');
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    dragDepth++;
    if (overlay) overlay.classList.remove('hidden');
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth && overlay) overlay.classList.add('hidden');
  });
  window.addEventListener('dragover', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault();
  });
  window.addEventListener('drop', async (e) => {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    dragDepth = 0;
    if (overlay) overlay.classList.add('hidden');
    if ($('#app').classList.contains('hidden')) return;
    for (const file of Array.from(e.dataTransfer.files)) {
      const name = file.name.toLowerCase();
      if (file.type && file.type.indexOf('image/') === 0) {
        if (!state.openNoteId) { const n = newNote({ title: 'Imagem' }); openNote(n.id); }
        insertImageFile(file);
      } else if (/\.(md|markdown|txt|html|htm|enex|xml|json|zip)$/.test(name)) {
        await importFile(file);
      } else if (state.openNoteId) {
        await insertAttachmentFile(file);
      } else {
        toast('Abra uma nota primeiro para anexar “' + file.name + '”, ou solte um arquivo de notas para importar.');
      }
    }
  });
}

/* ---------------- compartilhar a nota pelo menu do aparelho ---------------- */
async function shareCurrentNote() {
  const n = currentNote(); if (!n) return;
  await saveOpenNote();
  const html = cleanEditorHtml($('#note-editor'));
  const text = (n.title ? n.title + '\n\n' : '') + plainTextOf(html);
  if (navigator.share) {
    try {
      await navigator.share({ title: n.title || 'Nota do Caderno Verde', text: text });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // a pessoa cancelou
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    toast('Texto da nota copiado. Cole onde quiser compartilhar.');
  } catch (e) {
    toast('Este aparelho não tem o menu de compartilhar. Use “Mais exportações” para enviar por e-mail.');
  }
}

/* ---------------- ler texto de foto (OCR) ---------------- */
async function ocrImageFile(file) {
  if (!file) return;
  toast('🔤 Lendo o texto da imagem… pode demorar um pouco na primeira vez.');
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.0/dist/tesseract.min.js');
    const result = await window.Tesseract.recognize(file, 'por', {
      logger: () => {}
    });
    const text = ((result && result.data && result.data.text) || '').trim();
    if (!text) { toast('Não consegui ler texto nesta imagem. Tente uma foto mais nítida.'); return; }
    const ed = $('#note-editor');
    ed.focus();
    const html = text.split(/\n{2,}/).map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
    document.execCommand('insertHTML', false, html + '<p></p>');
    scheduleSave();
    toast('Texto da imagem inserido na nota. Confira se está tudo certo.');
  } catch (e) {
    console.error(e);
    toast('A leitura de foto precisa de internet na primeira vez para baixar o leitor. Tente de novo conectado.');
  }
}

/* ---------------- tela sempre acesa + vibrar ---------------- */
let wakeLock = null;
async function setWakeLock(on) {
  try {
    if (on && 'wakeLock' in navigator) {
      wakeLock = await navigator.wakeLock.request('screen');
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch (e) { /* sem suporte: segue sem travar a tela */ }
}
const _setFocusMode = setFocusMode;
setFocusMode = function (on) {
  _setFocusMode(on);
  setWakeLock(!!on);
};
const _openSlides = openSlides;
openSlides = function () {
  _openSlides();
  setWakeLock(true);
};
const _closeSlides = closeSlides;
closeSlides = function () {
  _closeSlides();
  if (!focusMode) setWakeLock(false);
};
const _pomodoroBeep = pomodoroBeep;
pomodoroBeep = function () {
  _pomodoroBeep();
  try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
};

/* ---------------- todas as tarefas juntas ----------------
 * Junta as tarefas de todas as notas numa vista só. Data por tarefa:
 * escreva @20/12 ou @2026-12-20 no texto da tarefa. Subtarefas são as
 * listas dentro de listas (recuo). Marcar aqui reflete na nota. */
let showDoneTasks = false;
function parseTaskDate(text) {
  const iso = String(text).match(/@(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
  const br = String(text).match(/@(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (br) {
    const year = br[3] ? (br[3].length === 2 ? '20' + br[3] : br[3]) : String(new Date().getFullYear());
    return year + '-' + br[2].padStart(2, '0') + '-' + br[1].padStart(2, '0');
  }
  return null;
}
function collectAllTasks() {
  const tasks = [];
  activeNotes().forEach((n) => {
    if (n.isLocked || !n.hasChecklist) return;
    const div = document.createElement('div');
    div.innerHTML = n.contentHtml || '';
    const boxes = Array.from(div.querySelectorAll('input[type="checkbox"]'));
    boxes.forEach((cb, index) => {
      const li = cb.closest('li');
      if (!li) return;
      // Texto da tarefa sem o texto das subtarefas.
      const clone = li.cloneNode(true);
      clone.querySelectorAll('ul, ol').forEach((sub) => sub.remove());
      const text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) return;
      let depth = 0;
      let parent = li.parentElement;
      while (parent && parent !== div) {
        if (parent.tagName === 'LI') depth++;
        parent = parent.parentElement;
      }
      tasks.push({
        noteId: n.id, noteTitle: n.title || 'Sem título', index: index,
        text: text, done: cb.hasAttribute('checked') || li.classList.contains('done'),
        depth: depth, due: parseTaskDate(text) || n.dueDate || null,
        priority: n.priority
      });
    });
  });
  const today = todayIsoLocal();
  tasks.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : 0;
    if (a.due) return -1;
    if (b.due) return 1;
    return (PRIO_ORDER[a.priority] ?? 9) - (PRIO_ORDER[b.priority] ?? 9);
  });
  return tasks;
}
function countOpenTasks() {
  return collectAllTasks().filter((t) => !t.done).length;
}
function toggleTaskInNote(task) {
  const n = state.notes.find((x) => x.id === task.noteId);
  if (!n || n.isLocked) return;
  const div = document.createElement('div');
  div.innerHTML = n.contentHtml || '';
  const boxes = Array.from(div.querySelectorAll('input[type="checkbox"]'));
  const cb = boxes[task.index];
  if (!cb) return;
  const li = cb.closest('li');
  const nowDone = !(cb.hasAttribute('checked') || (li && li.classList.contains('done')));
  if (nowDone) cb.setAttribute('checked', 'checked'); else cb.removeAttribute('checked');
  if (li) li.classList.toggle('done', nowDone);
  const html = div.innerHTML;
  saveNotePatch({ ...n, contentHtml: html, contentText: plainTextOf(html), updatedAt: nowIso() });
  if (state.openNoteId === n.id) {
    editorState.dirty = false;
    editorState.baseUpdatedAt = nowIso();
    renderEditor();
  }
  renderList();
  renderSidebar();
}
function renderAllTasks() {
  $('#list-title').textContent = 'Todas as tarefas';
  const tasks = collectAllTasks();
  const open = tasks.filter((t) => !t.done);
  const visible = showDoneTasks ? tasks : open;
  const listCount = $('#list-count');
  if (listCount) listCount.textContent = open.length + ' aberta(s) de ' + tasks.length;
  renderChips();
  const progress = $('#list-progress');
  if (progress) { progress.classList.add('hidden'); progress.innerHTML = ''; }
  $('#batch-bar').classList.add('hidden');
  $('#btn-empty-trash').classList.add('hidden');
  const trashActions = $('#trash-actions');
  if (trashActions) trashActions.classList.add('hidden');
  const ul = $('#note-list');
  ul.innerHTML = '';
  ul.classList.remove('grid-mode', 'compact-mode');
  const tools = document.createElement('li');
  tools.className = 'list-section';
  tools.innerHTML = '';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'btn-ghost btn-small';
  toggle.textContent = showDoneTasks ? 'Esconder concluídas' : 'Mostrar concluídas';
  toggle.addEventListener('click', () => { showDoneTasks = !showDoneTasks; renderList(); });
  tools.appendChild(toggle);
  const hint = document.createElement('span');
  hint.className = 'muted';
  hint.style.marginLeft = '8px';
  hint.style.textTransform = 'none';
  hint.textContent = 'Dica: escreva @20/12 na tarefa para dar data a ela.';
  tools.appendChild(hint);
  ul.appendChild(tools);
  $('#list-empty').classList.toggle('hidden', visible.length > 0);
  if (!visible.length) {
    $('#list-empty').textContent = tasks.length
      ? 'Nenhuma tarefa aberta. 🎉'
      : 'Nenhuma tarefa ainda. Crie uma lista de tarefas numa nota (botão ☑ Tarefas).';
  }
  const today = todayIsoLocal();
  visible.forEach((task) => {
    const li = document.createElement('li');
    li.className = 'task-item' + (task.done ? ' done' : '');
    li.style.marginLeft = (task.depth * 22) + 'px';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = task.done;
    cb.setAttribute('aria-label', 'Marcar tarefa como feita');
    cb.addEventListener('click', (e) => { e.stopPropagation(); toggleTaskInNote(task); });
    const main = document.createElement('div');
    main.className = 'note-item-main';
    const dueBadgeHtml = task.due
      ? '<span class="task-due' + (task.due < today && !task.done ? ' overdue' : '') + '">' +
        (task.due < today && !task.done ? '⏰ vencida ' : task.due === today ? '⏰ hoje ' : '⏰ ') +
        esc(fmtDate(task.due + 'T12:00:00')) + '</span>'
      : '';
    main.innerHTML = '<span class="task-text">' + highlightTerms(task.text) + dueBadgeHtml + '</span>' +
      '<span class="task-note">em ' + esc(task.noteTitle) + '</span>';
    li.appendChild(cb);
    li.appendChild(main);
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.setAttribute('aria-label', 'Abrir nota ' + task.noteTitle);
    li.addEventListener('click', () => openNote(task.noteId));
    li.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === li) {
        e.preventDefault(); openNote(task.noteId);
      }
    });
    ul.appendChild(li);
  });
}

/* ---------------- buscas salvas ---------------- */
function renderSavedSearches() {
  const section = $('#saved-searches-section');
  const wrap = $('#saved-searches');
  if (!section || !wrap) return;
  const saved = prefs.savedSearches || [];
  section.classList.toggle('hidden', !saved.length);
  wrap.innerHTML = '';
  saved.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'saved-search';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '⭐ ' + s.name;
    btn.title = s.query;
    btn.addEventListener('click', () => {
      state.query = s.query;
      const input = $('#search-input');
      if (input) input.value = s.query;
      const saveBtn = $('#btn-save-search');
      if (saveBtn) saveBtn.classList.remove('hidden');
      if (state.view === 'home') state.view = 'inbox';
      renderAll();
      document.body.dataset.mobilePanel = 'list';
    });
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'del'; del.textContent = '✕';
    del.title = 'Excluir busca salva';
    del.setAttribute('aria-label', 'Excluir busca salva ' + s.name);
    del.addEventListener('click', () => {
      prefs.savedSearches.splice(i, 1);
      savePrefs(); renderSavedSearches();
      toast('Busca salva excluída.');
    });
    row.appendChild(btn); row.appendChild(del);
    wrap.appendChild(row);
  });
}
async function saveCurrentSearch() {
  const query = ($('#search-input').value || '').trim();
  if (!query) { toast('Digite uma busca primeiro.'); return; }
  const name = await appPrompt('Nome desta busca salva:', query, { title: 'Salvar busca', okText: 'Salvar busca' });
  if (!name || !name.trim()) return;
  prefs.savedSearches = prefs.savedSearches || [];
  prefs.savedSearches.push({ name: name.trim().slice(0, 40), query: query });
  savePrefs();
  renderSavedSearches();
  toast('Busca salva na barra lateral. ⭐');
}

/* ---------------- gerenciar etiquetas + mesclar ---------------- */
openTagsModal = function () {
  const wrap = document.createElement('div');
  const tags = allTags().filter((t) => !t.startsWith('kanban/'));
  if (!tags.length) {
    wrap.innerHTML = '<p class="muted">Nenhuma etiqueta ainda. Adicione tags nas notas para gerenciá-las aqui.</p>';
  }
  const applyToNotes = (fn) => {
    state.notes.forEach((n) => {
      const next = fn([...(n.tags || [])]);
      if (next && JSON.stringify(next) !== JSON.stringify(n.tags || [])) {
        saveNotePatch({ ...n, tags: next, updatedAt: nowIso() });
      }
    });
  };
  tags.forEach((t) => {
    const row = document.createElement('div'); row.className = 'modal-row';
    row.style.flexWrap = 'wrap';
    const input = document.createElement('input'); input.type = 'text'; input.value = t;
    input.style.width = '38%';
    const count = document.createElement('span'); count.className = 'muted';
    count.textContent = tagCount(t) + ' nota(s)';
    const renameBtn = document.createElement('button'); renameBtn.type = 'button';
    renameBtn.className = 'btn-ghost btn-small'; renameBtn.textContent = 'Renomear';
    renameBtn.addEventListener('click', () => {
      const next = input.value.trim().toLowerCase().replace(/^#/, '').replace(/\s+/g, '-');
      if (!next || next === t) return;
      applyToNotes((list) => list.map((x) => (x === t ? next : x)));
      closeModal(); renderAll(); toast('Etiqueta renomeada em todas as notas.');
    });
    const mergeSel = document.createElement('select');
    mergeSel.style.width = 'auto';
    mergeSel.setAttribute('aria-label', 'Juntar etiqueta ' + t + ' com outra');
    mergeSel.innerHTML = '<option value="">Juntar com…</option>' + tags
      .filter((x) => x !== t)
      .map((x) => '<option value="' + esc(x) + '">#' + esc(x) + '</option>').join('');
    mergeSel.addEventListener('change', async () => {
      const target = mergeSel.value;
      if (!target) return;
      if (!(await appConfirm('Juntar a etiqueta #' + t + ' dentro de #' + target + '? As notas passam a ter só #' + target + '.', { title: 'Juntar etiquetas', okText: 'Juntar' }))) {
        mergeSel.value = '';
        return;
      }
      applyToNotes((list) => list.includes(t)
        ? Array.from(new Set(list.map((x) => (x === t ? target : x))))
        : null);
      closeModal(); renderAll();
      toast('Etiquetas juntadas: #' + t + ' virou #' + target + '.');
    });
    const delBtn = document.createElement('button'); delBtn.type = 'button';
    delBtn.className = 'btn-danger btn-small'; delBtn.textContent = 'Excluir';
    delBtn.addEventListener('click', async () => {
      if (!(await appConfirm('Remover a etiqueta #' + t + ' de todas as notas?', { title: 'Remover etiqueta', okText: 'Remover', danger: true }))) return;
      applyToNotes((list) => list.filter((x) => x !== t));
      closeModal(); renderAll(); toast('Etiqueta removida de todas as notas.');
    });
    row.appendChild(input); row.appendChild(count);
    row.appendChild(renameBtn); row.appendChild(mergeSel); row.appendChild(delBtn);
    wrap.appendChild(row);
  });
  openModal('Gerenciar etiquetas (' + tags.length + ')', wrap, true);
};

/* ---------------- sequência de dias escrevendo + meta diária ---------------- */
const WRITING_KEY = 'caderno-verde-writing-v1';
function writingLog() {
  try { return JSON.parse(localStorage.getItem(WRITING_KEY) || '{}'); } catch (e) { return {}; }
}
function recordWritingDay() {
  const log = writingLog();
  const today = todayIsoLocal();
  const totalWords = activeNotes().reduce((sum, n) => sum + countWords(n.contentText || ''), 0);
  if (!log[today]) {
    // Primeiro registro do dia: guarda o total de ontem para medir o avanço.
    const days = Object.keys(log).sort();
    const lastDay = days[days.length - 1];
    log[today] = { start: lastDay ? (log[lastDay].end || log[lastDay].start || 0) : totalWords, end: totalWords };
  } else {
    log[today].end = totalWords;
  }
  // Mantém só os últimos 120 dias.
  Object.keys(log).sort().slice(0, -120).forEach((d) => delete log[d]);
  safeSetItem(WRITING_KEY, JSON.stringify(log), 'a sequência de escrita');
}
function writingStats() {
  const log = writingLog();
  const today = todayIsoLocal();
  const goal = prefs.dailyWordGoal || 200;
  const todayWords = log[today] ? Math.max(0, (log[today].end || 0) - (log[today].start || 0)) : 0;
  let streak = 0;
  const cursor = new Date();
  // Hoje ainda sem escrever não quebra a sequência de ontem.
  if (!log[today]) cursor.setDate(cursor.getDate() - 1);
  for (;;) {
    const iso = cursor.getFullYear() + '-' + String(cursor.getMonth() + 1).padStart(2, '0') +
      '-' + String(cursor.getDate()).padStart(2, '0');
    if (log[iso]) { streak++; cursor.setDate(cursor.getDate() - 1); }
    else break;
  }
  return { streak: streak, todayWords: todayWords, goal: goal };
}

/* ---------------- flashcards / revisão ----------------
 * Cartões nascem dos títulos (H2/H3 viram a pergunta, o texto seguinte é a
 * resposta) e das tarefas. Repetição espaçada simples, guardada neste
 * aparelho: errou volta amanhã; acertou espaça 1, 3, 7, 15, 30 dias. */
const FLASH_KEY = 'caderno-verde-flashcards-v1';
function flashSchedule() {
  try { return JSON.parse(localStorage.getItem(FLASH_KEY) || '{}'); } catch (e) { return {}; }
}
function buildFlashcards() {
  const cards = [];
  activeNotes().forEach((n) => {
    if (n.isLocked) return;
    const div = document.createElement('div');
    div.innerHTML = n.contentHtml || '';
    let front = null;
    let back = [];
    const flush = () => {
      if (front && back.join('').trim()) {
        cards.push({
          id: n.id + '|' + norm(front).slice(0, 60),
          noteId: n.id, noteTitle: n.title || 'Sem título',
          front: front, backHtml: back.join('')
        });
      }
      front = null; back = [];
    };
    Array.from(div.childNodes).forEach((node) => {
      if (node.nodeType === 1 && (node.tagName === 'H2' || node.tagName === 'H3')) {
        flush();
        front = node.textContent.trim();
      } else if (front) {
        back.push(node.nodeType === 1 ? node.outerHTML : esc(node.textContent));
      }
    });
    flush();
    // Tarefas viram cartões de lembrança: "O que falta em <nota>?"
    const pending = [];
    div.querySelectorAll('ul.checklist > li').forEach((li) => {
      const cb = li.querySelector('input[type="checkbox"]');
      if (cb && !cb.hasAttribute('checked') && !li.classList.contains('done')) {
        const text = (li.textContent || '').replace(/\s+/g, ' ').trim();
        if (text) pending.push(text);
      }
    });
    if (pending.length >= 2) {
      cards.push({
        id: n.id + '|tarefas',
        noteId: n.id, noteTitle: n.title || 'Sem título',
        front: 'Quais tarefas estão abertas em “' + (n.title || 'Sem título') + '”?',
        backHtml: '<ul>' + pending.map((t) => '<li>' + esc(t) + '</li>').join('') + '</ul>'
      });
    }
  });
  return cards;
}
function openFlashcards() {
  const all = buildFlashcards();
  const wrap = document.createElement('div');
  wrap.className = 'flash-wrap';
  if (!all.length) {
    wrap.innerHTML = '<p class="muted">Ainda não há cartões. Eles nascem dos títulos H2/H3 das suas notas ' +
      '(o título vira a pergunta e o texto seguinte, a resposta) e das listas de tarefas.</p>';
    openModal('🃏 Revisão (flashcards)', wrap);
    return;
  }
  const schedule = flashSchedule();
  const today = todayIsoLocal();
  const due = all.filter((c) => !schedule[c.id] || schedule[c.id].due <= today);
  const queue = (due.length ? due : all).slice();
  // Embaralha um pouco para não decorar a ordem.
  queue.sort(() => Math.random() - 0.5);
  let index = 0;
  let revealed = false;
  const progress = document.createElement('div');
  progress.className = 'flash-progress';
  const card = document.createElement('div');
  card.className = 'flash-card';
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', 'Cartão de revisão. Toque para virar.');
  const actions = document.createElement('div');
  actions.className = 'flash-actions';
  const draw = () => {
    const current = queue[index];
    if (!current) {
      progress.textContent = '';
      card.innerHTML = '<div class="flash-front">🎉 Revisão de hoje concluída!</div>' +
        '<div class="flash-hint">Volte amanhã para os próximos cartões.</div>';
      actions.innerHTML = '';
      const close = document.createElement('button');
      close.type = 'button'; close.className = 'btn-primary'; close.textContent = 'Fechar';
      close.addEventListener('click', closeModal);
      actions.appendChild(close);
      return;
    }
    progress.textContent = 'Cartão ' + (index + 1) + ' de ' + queue.length +
      (due.length ? ' · ' + due.length + ' para revisar hoje' : ' · revisão livre') +
      ' · de “' + current.noteTitle + '”';
    card.innerHTML = '<div class="flash-front">' + esc(current.front) + '</div>' +
      (revealed
        ? '<div class="flash-back">' + sanitizeHtml(current.backHtml) + '</div>'
        : '<div class="flash-hint">Toque no cartão para ver a resposta</div>');
    if (revealed) hydrateDriveFiles(card);
    actions.innerHTML = '';
    if (revealed) {
      [['😖 Não lembrei', 0], ['🙂 Lembrei', 1], ['😎 Fácil', 2]].forEach(([label, grade]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = grade === 0 ? 'btn-danger' : grade === 1 ? 'btn-primary' : 'btn-ghost';
        b.textContent = label;
        b.addEventListener('click', () => {
          const intervals = [1, 3, 7, 15, 30, 60];
          const prev = schedule[current.id] || { step: 0 };
          const step = grade === 0 ? 0 : Math.min(intervals.length - 1, (prev.step || 0) + grade);
          const dueDate = new Date();
          dueDate.setDate(dueDate.getDate() + intervals[step]);
          schedule[current.id] = {
            step: step,
            due: dueDate.getFullYear() + '-' + String(dueDate.getMonth() + 1).padStart(2, '0') +
              '-' + String(dueDate.getDate()).padStart(2, '0')
          };
          safeSetItem(FLASH_KEY, JSON.stringify(schedule), 'a revisão');
          index++; revealed = false; draw();
        });
        actions.appendChild(b);
      });
    }
  };
  card.addEventListener('click', () => { if (!revealed) { revealed = true; draw(); } });
  wrap.appendChild(progress);
  wrap.appendChild(card);
  wrap.appendChild(actions);
  draw();
  openModal('🃏 Revisão (flashcards)', wrap, true);
}

/* ---------------- diário pelo calendário ---------------- */
function openDailyNoteFor(date) {
  const title = dailyTitle(date);
  const existing = activeNotes().find((n) => (n.tags || []).includes('diario') && n.title === title);
  if (existing) { openNote(existing.id); return; }
  const isToday = date.toDateString() === new Date().toDateString();
  if (isToday) { openDailyNote(); return; }
  const note = newNote({
    title: title, tags: ['diario'],
    contentHtml: '<h2>' + esc(date.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })) + '</h2><p></p>',
    contentText: ''
  });
  openNote(note.id);
  toast('Nota do diário criada para esse dia.');
}

/* ---------------- versões: nuvem + comparação ---------------- */
openVersionsModal = async function () {
  const n = currentNote(); if (!n) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Carregando versões…</p>';
  openModal('Versões de “' + (n.title || 'Sem título') + '”', wrap, true);
  const local = (loadVersions()[n.id] || []).map((v) => ({ ...v, source: 'neste aparelho' }));
  const cloud = (await fetchCloudVersions(n.id)).map((v) => ({ ...v, source: 'na nuvem' }));
  const seen = new Set();
  const versions = local.concat(cloud)
    .filter((v) => {
      const key = v.savedAt + '|' + (v.contentHtml || '').length;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt))
    .slice(0, 12);
  wrap.innerHTML = '';
  if (!versions.length) {
    wrap.innerHTML = '<p class="muted">Ainda não há versões salvas desta nota. As versões são guardadas ' +
      'automaticamente quando você edita (no máximo 1 a cada 5 minutos), neste aparelho e na nuvem.</p>';
    return;
  }
  const compareBox = document.createElement('div');
  versions.forEach((v) => {
    const item = document.createElement('div'); item.className = 'version-item';
    item.innerHTML = '<strong>' + esc(fmtDateTime(v.savedAt)) + '</strong> <span class="muted">(' + esc(v.source) + ')</span>' +
      '<p>' + esc((v.title || 'Sem título') + ' — ' + plainTextOf(v.contentHtml).slice(0, 120)) + '</p>';
    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button'; restoreBtn.className = 'btn-primary btn-small';
    restoreBtn.textContent = 'Restaurar esta versão';
    restoreBtn.addEventListener('click', () => {
      recordVersion(currentNote());
      const patch = { ...n, title: v.title, contentHtml: v.contentHtml, contentText: v.contentText, updatedAt: nowIso() };
      delete decryptedCache[n.id];
      editorState.dirty = false;
      saveNotePatch(patch);
      closeModal(); renderAll(); toast('Versão restaurada.');
    });
    const compareBtn = document.createElement('button');
    compareBtn.type = 'button'; compareBtn.className = 'btn-ghost btn-small';
    compareBtn.textContent = 'Comparar com a atual';
    compareBtn.addEventListener('click', () => {
      const currentLines = new Set(plainTextOf(cleanEditorHtml($('#note-editor'))).split('\n').map((l) => l.trim()).filter(Boolean));
      const versionLines = plainTextOf(v.contentHtml).split('\n').map((l) => l.trim()).filter(Boolean);
      compareBox.innerHTML = '<h3>Comparação — versão de ' + esc(fmtDateTime(v.savedAt)) + '</h3>' +
        '<p class="muted">Linhas riscadas só existem na versão antiga; as outras continuam na nota atual.</p>' +
        '<div class="compare-body">' + versionLines.map((line) =>
          currentLines.has(line)
            ? '<p>' + esc(line) + '</p>'
            : '<p style="text-decoration: line-through; color: var(--danger)">' + esc(line) + '</p>'
        ).join('') + '</div>';
      compareBox.scrollIntoView({ behavior: 'smooth' });
    });
    item.appendChild(restoreBtn);
    item.appendChild(compareBtn);
    wrap.appendChild(item);
  });
  wrap.appendChild(compareBox);
};

/* ---------------- MD5 (para casar imagens do Evernote) ----------------
 * O Evernote liga cada imagem da nota ao arquivo dela pelo MD5 do binário.
 * Implementação compacta do algoritmo padrão (RFC 1321). */
function md5Bytes(input) {
  const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
  const K = [];
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  const bytes = Array.from(input);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, 8 * i)) % 256);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const leftRotate = (x, c) => (x << c) | (x >>> (32 - c));
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const M = [];
    for (let i = 0; i < 16; i++) {
      M[i] = bytes[chunk + i * 4] | (bytes[chunk + i * 4 + 1] << 8) |
        (bytes[chunk + i * 4 + 2] << 16) | (bytes[chunk + i * 4 + 3] << 24);
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) | 0;
      A = D; D = C; C = B;
      B = (B + leftRotate(F, S[i])) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  return [a0, b0, c0, d0].map((word) => {
    let hex = '';
    for (let i = 0; i < 4; i++) hex += ((word >>> (8 * i)) & 0xff).toString(16).padStart(2, '0');
    return hex;
  }).join('');
}
function base64ToBytes(b64) {
  const binary = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/* ---------------- importar sem duplicar + imagens do Evernote ---------------- */
function noteFingerprint(n) {
  const text = norm(n.title || '') + '|' + norm((n.contentText || plainTextOf(n.contentHtml || '')).slice(0, 4000));
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return text.length + ':' + hash;
}
function existingFingerprints() {
  const set = new Set();
  state.notes.forEach((n) => { if (!n.trashedAt && !n.isLocked) set.add(noteFingerprint(n)); });
  return set;
}
parseEnex = function (xmlText, fileName) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const noteNodes = Array.from(doc.querySelectorAll('en-export > note, note'));
  const now = nowIso();
  const nbName = (fileName || '').replace(/\.enex$/i, '').trim() || 'Importado Evernote';
  const notebook = {
    id: 'nb-enex-' + uid().slice(0, 8), name: nbName.slice(0, 100), color: '#16a34a',
    icon: '🐘', isPinned: false, parentId: null, createdAt: now, updatedAt: now
  };
  const parseTs = (raw) => {
    const m = String(raw || '').trim().match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
    return m ? m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + '.000Z' : now;
  };
  const total = noteNodes.length;
  const notes = noteNodes.slice(0, 200).map((node) => {
    const title = (node.querySelector('title') ? node.querySelector('title').textContent : 'Nota Evernote').trim().slice(0, 300);
    let contentRaw = node.querySelector('content') ? node.querySelector('content').textContent : '<p></p>';
    const bodyMatch = String(contentRaw).match(/<en-note[^>]*>([\s\S]*?)<\/en-note>/i);
    if (bodyMatch) contentRaw = bodyMatch[1];
    // Recursos (imagens e anexos) ligados pelo MD5 do arquivo.
    const resources = {};
    Array.from(node.querySelectorAll('resource')).forEach((res) => {
      const dataEl = res.querySelector('data');
      const mimeEl = res.querySelector('mime');
      const nameEl = res.querySelector('resource-attributes > file-name');
      if (!dataEl) return;
      const b64 = (dataEl.textContent || '').replace(/\s+/g, '');
      if (!b64) return;
      let hash = '';
      try { hash = md5Bytes(base64ToBytes(b64)); } catch (e) { return; }
      resources[hash] = {
        mime: mimeEl ? mimeEl.textContent.trim() : 'application/octet-stream',
        b64: b64,
        name: nameEl ? nameEl.textContent.trim() : 'anexo'
      };
    });
    contentRaw = contentRaw.replace(/<en-todo\b([^>]*)?\/?>/gi, (_f, attrs) => {
      const checked = /checked\s*=\s*["']?true["']?/i.test(attrs || '');
      return '<input type="checkbox"' + (checked ? ' checked="checked"' : '') + ' /> ';
    }).replace(/<en-media\b([^>]*?)\/?>/gi, (_full, attrs) => {
      const hashMatch = String(attrs || '').match(/hash\s*=\s*["']([0-9a-fA-F]+)["']/);
      const res = hashMatch ? resources[hashMatch[1].toLowerCase()] : null;
      if (!res) return '';
      if (res.mime.indexOf('image/') === 0) {
        return '<img src="data:' + res.mime + ';base64,' + res.b64 + '" alt="' + esc(res.name) + '">';
      }
      return '<p class="attachment"><span>📎</span><a href="data:' + res.mime + ';base64,' + res.b64 +
        '" download="' + esc(res.name) + '">' + esc(res.name) + '</a></p>';
    }).replace(/<\/?en-media[^>]*>/gi, '');
    const tags = Array.from(node.querySelectorAll('tag'))
      .map((t) => (t.textContent || '').trim().slice(0, 40)).filter(Boolean);
    const cleanContent = sanitizeHtml(contentRaw || '<p></p>');
    return normalizeNote({
      id: uid(), notebookId: notebook.id, title: title,
      contentHtml: cleanContent, contentText: plainTextOf(cleanContent),
      tags: tags, isFavorite: false, isPinned: false, isArchived: false, isLocked: false,
      priority: null, dueDate: null, recurrence: null, wordGoal: null,
      reminderAt: null, trashedAt: null,
      hasChecklist: contentRaw.includes('type="checkbox"'),
      createdAt: parseTs(node.querySelector('created') ? node.querySelector('created').textContent : null),
      updatedAt: parseTs(node.querySelector('updated') ? node.querySelector('updated').textContent : null)
    });
  });
  return { notebooks: [notebook], notes: notes, totalInFile: total };
};
importFile = async function (file) {
  const name = file.name.toLowerCase();
  if (await importFileExtras(file)) return;
  try {
    if (name.endsWith('.enex') || name.endsWith('.xml')) {
      const data = parseEnex(await file.text(), file.name);
      const fingerprints = existingFingerprints();
      let added = 0, duplicated = 0;
      const fresh = data.notes.filter((n) => {
        if (fingerprints.has(noteFingerprint(n))) { duplicated++; return false; }
        return true;
      });
      if (fresh.length) {
        data.notebooks.forEach((nb) => { upsertNotebook(nb); if (state.mode === 'cloud') saveDoc('notebooks', nb); });
        fresh.forEach((n) => { upsertNote(n); if (state.mode === 'cloud') saveDoc('notes', n); added++; });
      }
      renderAll();
      let message = added + ' nota(s) importada(s) do Evernote';
      if (duplicated) message += ', ' + duplicated + ' já existia(m) e não foi(ram) duplicada(s)';
      if (data.totalInFile > 200) {
        message += '. ⚠️ O arquivo tinha ' + data.totalInFile + ' notas e o limite por importação é 200 — ' +
          'exporte o restante em outro arquivo para importar o resto';
      }
      toast(message + '.');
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
    toast('Formato não reconhecido. Use .enex (Evernote), .md, .txt, .html, .json ou .zip (backup).');
  } catch (e) {
    console.error(e);
    toast('Não foi possível importar este arquivo. Verifique se ele é um .enex, .json ou .zip válido.');
  }
};
importFileExtras = async function (file) {
  const name = file.name.toLowerCase();
  if (!/\.(md|markdown|txt|html|htm)$/.test(name)) return false;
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
  const candidate = { title: title.slice(0, 140), contentHtml: html, contentText: plainTextOf(html) };
  if (existingFingerprints().has(noteFingerprint(candidate))) {
    toast('Esta nota já existe no seu caderno — nada foi duplicado.');
    return true;
  }
  const note = newNote(candidate);
  renderAll();
  toast('Nota importada: “' + note.title + '”.');
  return true;
};
importZipNotes = async function (zip) {
  const entries = Object.values(zip.files).filter((f) => !f.dir && /\.(md|markdown|txt|html|htm)$/i.test(f.name));
  if (!entries.length) {
    toast('Este ZIP não tem notas (.md, .txt ou .html) nem é backup do Caderno Verde.');
    return;
  }
  const notebookByFolder = {};
  const created = [];
  const fingerprints = existingFingerprints();
  let duplicated = 0;
  for (const entry of entries.slice(0, 300)) {
    const parts = entry.name.split('/');
    const fileName = parts[parts.length - 1];
    const folder = parts.length > 1 ? parts[parts.length - 2] : '';
    const text = await entry.async('string');
    const baseTitle = fileName.replace(/\.[^.]+$/, '').replace(/ [0-9a-f]{32}$/i, '');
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
    const candidate = { title: title.slice(0, 140), contentHtml: html, contentText: plainTextOf(html) };
    if (fingerprints.has(noteFingerprint(candidate))) { duplicated++; continue; }
    let notebookId = null;
    if (folder) {
      if (!notebookByFolder[folder]) {
        const existing = state.notebooks.find((nb) => norm(nb.name) === norm(folder));
        notebookByFolder[folder] = existing ? existing.id : newNotebook(folder.slice(0, 60)).id;
      }
      notebookId = notebookByFolder[folder];
    }
    created.push(newNote({ ...candidate, notebookId: notebookId }));
  }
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
  let message = created.length + ' nota(s) importada(s) do ZIP';
  if (duplicated) message += ', ' + duplicated + ' já existia(m) e não foi(ram) duplicada(s)';
  if (entries.length > startAt + 300) {
    message += '. Faltam ' + (entries.length - startAt - 300) + ' arquivo(s): importe o mesmo ZIP de novo ' +
      'para continuar de onde parou, sem duplicar';
  }
  toast(message + '.');
};

/* ---------------- exportar melhor ---------------- */
htmlToMarkdown = function (html) {
  const div = document.createElement('div');
  div.innerHTML = html || '';
  const inline = (node) => {
    let out = '';
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === 3) { out += child.textContent; return; }
      if (child.nodeType !== 1) return;
      const tag = child.tagName.toLowerCase();
      const inner = inline(child);
      if (tag === 'br') out += '\n';
      else if (tag === 'strong' || tag === 'b') out += inner.trim() ? '**' + inner + '**' : inner;
      else if (tag === 'em' || tag === 'i') out += inner.trim() ? '*' + inner + '*' : inner;
      else if (tag === 's' || tag === 'strike' || tag === 'del') out += '~~' + inner + '~~';
      else if (tag === 'mark') out += '==' + inner + '==';
      else if (tag === 'code') out += '`' + child.textContent + '`';
      else if (tag === 'sub') out += '~' + inner + '~';
      else if (tag === 'sup') out += '^' + inner + '^';
      else if (tag === 'a') {
        const href = child.getAttribute('href') || '';
        const driveHolder = child.closest ? child.closest('[data-drive-id]') : null;
        if (child.dataset.driveId || (driveHolder && driveHolder.classList.contains('attachment'))) {
          const driveName = child.dataset.driveName ||
            (driveHolder && driveHolder.dataset.driveName) || child.textContent.trim() || 'arquivo';
          out += '[' + child.textContent.trim() + '](arquivo-no-google-drive:' + driveName + ')';
        } else if (child.classList.contains('note-link') || href.indexOf('#nv-note:') === 0) {
          out += '[[' + child.textContent.trim() + ']]';
        } else if (child.classList.contains('attachment') || child.closest('.attachment')) {
          out += '[' + child.textContent.trim() + '](' + (href.indexOf('data:') === 0 ? 'anexo-embutido' : href) + ')';
        } else {
          out += '[' + child.textContent.trim() + '](' + href + ')';
        }
      } else if (tag === 'img') {
        const src = child.getAttribute('src') || '';
        out += '![' + (child.getAttribute('alt') || 'imagem') + '](' +
          (child.dataset.driveId ? 'imagem-no-google-drive:' + (child.dataset.driveName || 'imagem')
            : src.indexOf('data:') === 0 ? 'imagem-embutida-na-nota' : src) + ')';
      } else if (tag === 'input') { /* checkbox tratado na lista */ }
      else out += inner;
    });
    return out;
  };
  const listLines = (list, depth) => {
    const lines = [];
    const ordered = list.tagName === 'OL';
    let counter = 1;
    Array.from(list.children).forEach((li) => {
      if (li.tagName !== 'LI') return;
      const clone = li.cloneNode(true);
      clone.querySelectorAll('ul, ol').forEach((sub) => sub.remove());
      const cb = li.querySelector(':scope > input[type="checkbox"], :scope > span > input[type="checkbox"]');
      const indent = '  '.repeat(depth);
      const text = inline(clone).replace(/\n+/g, ' ').trim();
      if (cb || list.classList.contains('checklist')) {
        const done = (cb && cb.hasAttribute('checked')) || li.classList.contains('done');
        lines.push(indent + '- [' + (done ? 'x' : ' ') + '] ' + text);
      } else if (ordered) {
        lines.push(indent + (counter++) + '. ' + text);
      } else {
        lines.push(indent + '- ' + text);
      }
      Array.from(li.children).forEach((child) => {
        if (child.tagName === 'UL' || child.tagName === 'OL') {
          lines.push.apply(lines, listLines(child, depth + 1));
        }
      });
    });
    return lines;
  };
  const tableLines = (table) => {
    const rows = Array.from(table.rows).map((row) =>
      Array.from(row.children).map((cell) => inline(cell).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim()));
    if (!rows.length) return [];
    const width = Math.max.apply(null, rows.map((r) => r.length));
    rows.forEach((r) => { while (r.length < width) r.push(''); });
    const lines = ['| ' + rows[0].join(' | ') + ' |',
      '| ' + rows[0].map(() => '---').join(' | ') + ' |'];
    rows.slice(1).forEach((r) => lines.push('| ' + r.join(' | ') + ' |'));
    return lines;
  };
  const blocks = [];
  const walkBlock = (node) => {
    if (node.nodeType === 3) {
      if (node.textContent.trim()) blocks.push(node.textContent.trim());
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) blocks.push('#'.repeat(Number(tag[1])) + ' ' + inline(node).trim());
    else if (tag === 'p' || tag === 'div') {
      if (node.classList.contains('callout')) {
        blocks.push('> 💡 ' + inline(node).trim());
      } else if (node.classList.contains('attachment')) {
        const a = node.querySelector('a');
        blocks.push(a ? inline(node).trim() : node.textContent.trim());
      } else if (node.querySelector('ul, ol, table')) {
        Array.from(node.childNodes).forEach(walkBlock);
      } else {
        const text = inline(node).trim();
        if (text) blocks.push(text);
      }
    } else if (tag === 'ul' || tag === 'ol') blocks.push(listLines(node, 0).join('\n'));
    else if (tag === 'table') blocks.push(tableLines(node).join('\n'));
    else if (tag === 'blockquote') {
      blocks.push(inline(node).trim().split('\n').map((l) => '> ' + l).join('\n'));
    } else if (tag === 'pre') blocks.push('```\n' + node.textContent.replace(/\n$/, '') + '\n```');
    else if (tag === 'hr') blocks.push('---');
    else if (tag === 'details') {
      const summary = node.querySelector('summary');
      blocks.push('**' + (summary ? summary.textContent.trim() : 'Detalhes') + '**\n\n' +
        Array.from(node.childNodes)
          .filter((c) => !(c.nodeType === 1 && c.tagName === 'SUMMARY'))
          .map((c) => (c.nodeType === 1 ? inline(c) : c.textContent)).join(' ').trim());
    } else if (tag === 'audio') {
      const src = node.getAttribute('src') || '';
      blocks.push('[áudio gravado](' +
        (node.dataset.driveId ? 'audio-no-google-drive:' + (node.dataset.driveName || 'audio')
          : src.indexOf('data:') === 0 ? 'audio-embutido-na-nota' : src) + ')');
    } else if (tag === 'img') blocks.push(inline(node.parentElement || div).trim() || '![imagem]()');
    else Array.from(node.childNodes).forEach(walkBlock);
  };
  Array.from(div.childNodes).forEach(walkBlock);
  return blocks.filter((b) => b && b.trim()).join('\n\n') + '\n';
};
function enexTimestamp(iso) {
  const d = new Date(iso || Date.now());
  const pad = (v) => String(v).padStart(2, '0');
  return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' +
    pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
}
function noteToEnexXml(n) {
  const div = document.createElement('div');
  div.innerHTML = sanitizeHtml(n.contentHtml || '');
  const resources = [];
  const addResource = (dataUrl, name) => {
    const m = String(dataUrl).match(/^data:([^;,]+);base64,(.*)$/);
    if (!m) return null;
    let hash = '';
    try { hash = md5Bytes(base64ToBytes(m[2])); } catch (e) { return null; }
    resources.push({ mime: m[1], b64: m[2], hash: hash, name: name || 'arquivo' });
    return hash;
  };
  div.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (src.indexOf('data:') === 0) {
      const hash = addResource(src, (img.getAttribute('alt') || 'imagem') + '.png');
      if (hash) {
        const media = document.createElement('en-media');
        media.setAttribute('type', 'image/png');
        media.setAttribute('hash', hash);
        img.replaceWith(media);
      }
    }
  });
  div.querySelectorAll('audio[src^="data:"]').forEach((audio) => {
    const src = audio.getAttribute('src') || '';
    const mime = (src.match(/^data:([^;,]+)/) || [])[1] || 'audio/webm';
    const hash = addResource(src, 'audio.' + (mime.split('/')[1] || 'webm'));
    if (hash) {
      const media = document.createElement('en-media');
      media.setAttribute('type', mime);
      media.setAttribute('hash', hash);
      audio.replaceWith(media);
    }
  });
  div.querySelectorAll('.attachment a[href^="data:"]').forEach((link) => {
    const href = link.getAttribute('href') || '';
    const mime = (href.match(/^data:([^;,]+)/) || [])[1] || 'application/octet-stream';
    const name = link.getAttribute('download') || link.textContent.trim() || 'anexo';
    const hash = addResource(href, name);
    if (hash) {
      const media = document.createElement('en-media');
      media.setAttribute('type', mime);
      media.setAttribute('hash', hash);
      link.replaceWith(media);
    }
  });
  div.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    const todo = document.createElement('en-todo');
    if (cb.hasAttribute('checked')) todo.setAttribute('checked', 'true');
    cb.replaceWith(todo);
  });
  const content = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd">' +
    '<en-note>' + div.innerHTML + '</en-note>';
  const resourceXml = resources.map((r) =>
    '<resource><data encoding="base64">' + r.b64 + '</data><mime>' + esc(r.mime) + '</mime>' +
    '<resource-attributes><file-name>' + esc(r.name) + '</file-name></resource-attributes></resource>').join('');
  return '<note><title>' + esc(n.title || 'Sem título') + '</title>' +
    '<content><![CDATA[' + content + ']]></content>' +
    '<created>' + enexTimestamp(n.createdAt) + '</created>' +
    '<updated>' + enexTimestamp(n.updatedAt) + '</updated>' +
    (n.tags || []).map((t) => '<tag>' + esc(t) + '</tag>').join('') +
    resourceXml + '</note>';
}
async function exportNotesEnex(notes, fileName) {
  const usable = notes.filter((n) => !n.isLocked);
  if (!usable.length) { toast('Nenhuma nota exportável (notas com senha ficam de fora).'); return; }
  const resolvedNotes = [];
  for (const n of usable) {
    resolvedNotes.push({
      ...n,
      contentHtml: await resolveDriveHtml(n.contentHtml || '', { embedAudio: true, embedAttachments: true })
    });
  }
  const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
    '<!DOCTYPE en-export SYSTEM "http://xml.evernote.com/pub/evernote-export3.dtd">' +
    '<en-export export-date="' + enexTimestamp(nowIso()) + '" application="Caderno Verde" version="1">' +
    resolvedNotes.map(noteToEnexXml).join('') + '</en-export>';
  downloadFile(fileName, xml, 'application/octet-stream');
  toast(usable.length + ' nota(s) exportada(s) em .enex (formato do Evernote).');
}
function exportNotebookEnex(notebookId) {
  const ids = notebookAndChildrenIds(notebookId);
  const nb = state.notebooks.find((x) => x.id === notebookId);
  const notes = activeNotes().filter((n) => ids.includes(n.notebookId));
  exportNotesEnex(notes, 'caderno-' + ((nb && nb.name) || 'notas').replace(/[\\/:*?"<>|]/g, '-') + '.enex');
}
async function printNotebook(notebookId) {
  const ids = notebookAndChildrenIds(notebookId);
  const nb = state.notebooks.find((x) => x.id === notebookId);
  const notes = activeNotes().filter((n) => ids.includes(n.notebookId) && !n.isLocked);
  if (!notes.length) { toast('Este caderno não tem notas para imprimir.'); return; }
  const area = document.createElement('div');
  area.className = 'print-notebook-area';
  const sections = [];
  for (const n of notes) {
    const resolved = await resolveDriveHtml(n.contentHtml || '');
    sections.push('<section class="print-note"><h2>' + esc(n.title || 'Sem título') + '</h2>' +
      '<p class="print-meta">' + esc(fmtDate(n.updatedAt)) +
      (n.tags && n.tags.length ? ' · ' + n.tags.map((t) => '#' + esc(t)).join(' ') : '') + '</p>' +
      sanitizeHtml(resolved) + '</section>');
  }
  area.innerHTML = '<h1>' + esc((nb && nb.name) || 'Caderno') + '</h1>' + sections.join('');
  document.body.appendChild(area);
  document.body.classList.add('printing-notebook');
  const cleanup = () => {
    document.body.classList.remove('printing-notebook');
    area.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => { window.print(); setTimeout(cleanup, 1000); }, 60);
  toast('Imprimindo ' + notes.length + ' nota(s) do caderno (notas com senha ficam de fora).');
}
const _openExportMenu = openExportMenu;
openExportMenu = function () {
  _openExportMenu();
  const n = currentNote(); if (!n) return;
  const body = $('#modal-body');
  const extra = [
    ['🐘 Evernote (.enex) desta nota', () => exportNotesEnex([{ ...n, contentHtml: cleanEditorHtml($('#note-editor')) }], noteFileName(n, '.enex'))],
    ['📤 Compartilhar pelo aparelho', () => shareCurrentNote()]
  ];
  if (n.notebookId) {
    extra.push(['🖨️ Imprimir o caderno inteiro', () => printNotebook(n.notebookId)]);
    extra.push(['🐘 Evernote (.enex) do caderno inteiro', () => exportNotebookEnex(n.notebookId)]);
  }
  extra.forEach(([label, fn]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost btn-block'; b.style.textAlign = 'left';
    b.textContent = label;
    b.addEventListener('click', () => { closeModal(); fn(); });
    body.appendChild(b);
  });
};

/* ---------------- backup no Google Drive do usuário ----------------
 * Sem servidor: pede ao Google uma permissão só para arquivos criados pelo
 * Caderno Verde (escopo drive.file) e envia o backup para o Drive dele. */
async function backupToGoogleDrive() {
  if (state.mode !== 'cloud' || !auth || !auth.currentUser) {
    toast('Entre com o Google primeiro para salvar o backup no seu Drive.');
    return;
  }
  if (!driveTokenValid() && !driveAuthorizedBefore()) {
    toast('O Google vai pedir permissão para o Caderno Verde guardar o backup na pasta “Caderno Verde” do seu Drive. ' +
      'Ele só enxerga os arquivos que ele mesmo cria.');
  }
  try {
    const data = backupData();
    const fileName = 'caderno-verde-backup-' + todayIsoLocal() + '.json';
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const ref = await tryStoreDriveFile(blob, fileName, 'application/json', 'backup',
      'Guardando backup no seu Drive…');
    if (!ref) throw lastDriveError || new Error('Drive indisponível');
    state.settings.lastBackupAt = nowIso();
    saveSettings();
    toast('☁️ Backup salvo na pasta “Caderno Verde” do seu Google Drive: ' + fileName);
  } catch (e) {
    console.error(e);
    if (e && e.code === 'drive-declined') {
      toast('Backup no Drive cancelado. Nada foi alterado; o backup em ZIP continua disponível.');
    } else {
      toast('Não foi possível salvar no Drive agora. O backup em ZIP continua disponível nas configurações.');
    }
  }
}

/* ---------------- digital/rosto com segredo reforçado (PRF) ----------------
 * Onde o aparelho permite, o segredo que protege as senhas lembradas é
 * derivado da própria digital/rosto (extensão PRF do WebAuthn) e não fica
 * guardado no aparelho. Onde não permite, vale o segredo do aparelho —
 * limitação explicada nas configurações. */
async function prfSecret(credentialId, saltB64) {
  try {
    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: b64decode(credentialId) }],
        userVerification: 'required',
        timeout: 60000,
        extensions: { prf: { eval: { first: b64decode(saltB64) } } }
      }
    });
    const results = assertion.getClientExtensionResults();
    const output = results && results.prf && results.prf.results && results.prf.results.first;
    if (!output) return null;
    const digest = await crypto.subtle.digest('SHA-256', output);
    return b64encode(new Uint8Array(digest));
  } catch (e) { return null; }
}
registerBiometric = async function () {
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
        timeout: 60000,
        extensions: { prf: {} }
      }
    });
    const data = webAuthnData() || {};
    data.credentialId = b64encode(new Uint8Array(cred.rawId));
    const ext = cred.getClientExtensionResults ? cred.getClientExtensionResults() : {};
    if (ext.prf && ext.prf.enabled) {
      // Aparelho com PRF: o segredo nasce da digital, não fica guardado.
      data.prfSalt = b64encode(crypto.getRandomValues(new Uint8Array(32)));
      const secret = await prfSecret(data.credentialId, data.prfSalt);
      if (secret) {
        data.deviceSecret = secret;
        data.prf = true;
        data.notePasswords = {}; // senhas lembradas com o segredo antigo não valem mais
      }
    }
    if (!data.deviceSecret) data.deviceSecret = b64encode(crypto.getRandomValues(new Uint8Array(32)));
    data.disabled = false;
    data.bioStateAt = Date.now();
    saveWebAuthnData(data);
    publishDeviceState(true);
    toast(data.prf
      ? 'Digital/rosto ativado com proteção reforçada neste aparelho.'
      : 'Digital/rosto ativado neste aparelho.');
    refreshBiometricButtons();
    return true;
  } catch (e) {
    toast('Não foi possível ativar a digital/rosto neste aparelho.');
    return false;
  }
};
verifyBiometric = async function () {
  const data = webAuthnData();
  if (!data || !data.credentialId || data.disabled) return false;
  if (data.prf && data.prfSalt) {
    const secret = await prfSecret(data.credentialId, data.prfSalt);
    if (!secret) return false;
    if (secret !== data.deviceSecret) {
      // Segredo derivado mudou (ex.: digital recadastrada): atualiza e
      // esquece as senhas lembradas, que não abrem mais com ele.
      data.deviceSecret = secret;
      data.notePasswords = {};
      saveWebAuthnData(data);
    }
    return true;
  }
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
};

/* ---------------- estatísticas: sequência, meta e diário ---------------- */
const _openStatsModal = openStatsModal;
openStatsModal = function () {
  _openStatsModal();
  const body = $('#modal-body');
  const wrap = body.firstElementChild;
  if (!wrap) return;
  const stats = writingStats();
  const extra = document.createElement('div');
  const goalPct = Math.min(100, Math.round((stats.todayWords / Math.max(1, stats.goal)) * 100));
  extra.innerHTML =
    '<div class="stats-grid">' +
    '<div class="stat-card"><strong>🔥 ' + stats.streak + '</strong><span>dias seguidos escrevendo</span></div>' +
    '<div class="stat-card"><strong>' + stats.todayWords + ' / ' + stats.goal + '</strong><span>palavras hoje (meta diária)</span></div>' +
    '<div class="stat-card"><strong>' + countOpenTasks() + '</strong><span>tarefas abertas</span></div>' +
    '</div>' +
    '<div class="list-progress"><div class="progress-track"><div class="progress-fill" style="width:' + goalPct + '%"></div></div>' +
    '<span>' + goalPct + '% da meta de hoje' + (goalPct >= 100 ? ' 🎉' : '') + '</span></div>' +
    '<p class="muted">No calendário abaixo, toque num dia para abrir a nota do diário daquele dia. 📔 marca os dias que já têm diário.</p>';
  wrap.insertBefore(extra, wrap.firstChild);
  // Marca os dias com diário e oferece abrir o diário ao tocar no dia.
  const markDiaryDays = () => {
    const head = wrap.querySelector('.cal-head strong');
    if (!head) return;
    const months = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
      'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    const m = head.textContent.trim().toLowerCase().match(/^(\S+) de (\d{4})$/);
    if (!m) return;
    const month = months.indexOf(m[1]);
    const year = parseInt(m[2], 10);
    if (month < 0) return;
    wrap.querySelectorAll('.cal-day').forEach((btn) => {
      const day = parseInt(btn.dataset.day, 10);
      const date = new Date(year, month, day);
      const hasDiary = activeNotes().some((n) =>
        (n.tags || []).includes('diario') && n.title === dailyTitle(date));
      if (hasDiary && !btn.querySelector('.cal-diary')) {
        const mark = document.createElement('i');
        mark.className = 'cal-diary';
        mark.textContent = '📔';
        btn.appendChild(mark);
      }
    });
  };
  markDiaryDays();
  wrap.addEventListener('click', (e) => {
    const navBtn = e.target.closest('[data-cal]');
    if (navBtn) { setTimeout(markDiaryDays, 30); return; }
    const dayBtn = e.target.closest('.cal-day');
    if (!dayBtn) return;
    const head = wrap.querySelector('.cal-head strong');
    if (!head) return;
    const months = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
      'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    const m = head.textContent.trim().toLowerCase().match(/^(\S+) de (\d{4})$/);
    if (!m) return;
    const date = new Date(parseInt(m[2], 10), months.indexOf(m[1]), parseInt(dayBtn.dataset.day, 10));
    setTimeout(() => {
      const box = wrap.querySelector('.cal-day-notes');
      if (!box || box.querySelector('.cal-diary-btn')) return;
      const diaryBtn = document.createElement('button');
      diaryBtn.type = 'button';
      diaryBtn.className = 'btn-primary btn-block cal-diary-btn';
      diaryBtn.textContent = '📔 Abrir o diário de ' + date.toLocaleDateString('pt-BR');
      diaryBtn.addEventListener('click', () => { closeModal(); openDailyNoteFor(date); });
      box.appendChild(diaryBtn);
    }, 30);
  });
};

/* ---------------- configurações: avisos, arquivos, Drive, meta ---------------- */
const _appendSettingsExtras = appendSettingsExtras;
appendSettingsExtras = function (wrap) {
  _appendSettingsExtras(wrap);

  // Avisos de lembrete
  const notif = settingsSection('🔔 Avisos de lembrete');
  const permission = ('Notification' in window) ? Notification.permission : 'unsupported';
  notif.innerHTML += '<p class="muted">Quando um lembrete vence, o Caderno Verde avisa neste aparelho ' +
    'e você pode adiar por 10 minutos ou 1 hora. <strong>Limitação:</strong> como não há servidor, ' +
    'o aviso aparece com o app aberto ou logo que você abre o app — ele não acorda o celular com o app ' +
    'totalmente fechado. O número no ícone do app mostra lembretes e prazos vencidos.</p>' +
    '<p class="muted">Situação neste aparelho: ' +
    (permission === 'granted' && prefs.notifications ? 'avisos ativados ✅'
      : permission === 'denied' ? 'permissão negada nas configurações do aparelho/navegador'
      : permission === 'unsupported' ? 'este aparelho/navegador não mostra notificações'
      : 'avisos ainda não ativados') + '</p>';
  const notifBtn = document.createElement('button');
  notifBtn.type = 'button'; notifBtn.className = 'btn-primary';
  notifBtn.textContent = notificationsEnabled() ? '🔔 Avisos já ativados (testar)' : '🔔 Ativar avisos neste aparelho';
  notifBtn.addEventListener('click', async () => {
    if (await enableNotifications()) {
      try {
        const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
        if (reg && reg.showNotification) {
          reg.showNotification('📗 Caderno Verde', { body: 'Os avisos de lembrete estão funcionando neste aparelho.', icon: 'icon-192.png' });
        }
      } catch (e) {}
    }
  });
  const notifOff = document.createElement('button');
  notifOff.type = 'button'; notifOff.className = 'btn-ghost';
  notifOff.textContent = 'Desativar avisos';
  notifOff.addEventListener('click', () => {
    prefs.notifications = false;
    savePrefs();
    toast('Avisos de lembrete desativados neste aparelho.');
  });
  notif.appendChild(notifBtn); notif.appendChild(notifOff);
  wrap.appendChild(notif);

  // Fotos, áudios, desenhos e anexos no Google Drive do dono
  const files = settingsSection('☁️ Fotos, áudios e anexos no seu Google Drive');
  const embedded = countEmbeddedFiles();
  const driveStatus = state.mode !== 'cloud'
    ? 'entre com o Google para usar. No modo local, arquivos pequenos ficam dentro da própria nota.'
    : driveTokenValid()
      ? 'conectado neste momento ✅ Os próximos arquivos vão para a pasta “Caderno Verde” do seu Drive.'
      : driveAuthorizedBefore()
        ? 'permissão já dada antes. Ao guardar ou abrir um arquivo, o Google pode pedir uma confirmação rápida.'
        : 'ainda não conectado. A permissão só é pedida quando você guardar o primeiro arquivo.';
  files.innerHTML += '<p class="muted">Fotos, áudios, desenhos e anexos (PDF, documentos) ficam na pasta ' +
    '<strong>“Caderno Verde” do seu Google Drive</strong> e contam nos seus <strong>15 GB gratuitos</strong>. ' +
    'A nota guarda só a referência, sem link público: os arquivos continuam privados e só você acessa. ' +
    'Arquivo grande pode demorar no celular; o envio mostra o progresso.</p>' +
    '<p class="muted">Depois de aberto uma vez neste aparelho, o arquivo fica em cópia offline para abrir sem internet. ' +
    'Remover um anexo da nota <strong>não apaga</strong> o arquivo do Drive. ' +
    'Se você recusar a permissão ou estiver sem internet, arquivo pequeno fica dentro da própria nota, com aviso; ' +
    'arquivo grande não é inserido até dar para guardar no Drive.</p>' +
    '<p class="muted drive-settings-status">Situação: ' + esc(driveStatus) + '</p>' +
    '<p class="muted">Arquivos antigos ainda dentro das notas: <strong>' + embedded.files + '</strong>' +
    (embedded.files ? ' (cerca de ' + esc(fmtBytes(embedded.bytes)) + ' em ' + embedded.notes + ' nota(s))' : '') +
    '. Notas com senha não entram na mudança automática. A senha da nota protege o texto e a referência; ' +
    'o arquivo em si continua privado na sua conta do Drive, mas não é criptografado pela senha da nota.</p>';
  const driveStatusEl = files.querySelector('.drive-settings-status');
  const showDriveTestResult = (result) => {
    if (driveStatusEl) driveStatusEl.textContent = 'Situação: ' + result.message;
    toast((result.ok ? '' : '⚠️ ') + result.message, null, null, result.ok ? 9000 : 16000);
  };
  const connectDriveBtn = document.createElement('button');
  connectDriveBtn.type = 'button'; connectDriveBtn.className = 'btn-primary';
  connectDriveBtn.textContent = driveTokenValid() ? '☁️ Drive conectado (conferir pasta)' : '☁️ Conectar ao meu Google Drive';
  connectDriveBtn.addEventListener('click', async () => {
    connectDriveBtn.disabled = true;
    connectDriveBtn.textContent = driveTokenValid()
      ? '☁️ Conferindo a pasta no Drive…'
      : '☁️ Abrindo a janela do Google…';
    if (driveStatusEl) driveStatusEl.textContent = 'Situação: conferindo com o Google Drive…';
    const result = await testDriveConnection();
    showDriveTestResult(result);
    connectDriveBtn.textContent = result.ok
      ? '☁️ Drive conectado (conferir pasta)'
      : '☁️ Conectar ao meu Google Drive';
    connectDriveBtn.disabled = false;
    if (result.ok) hydrateDriveFiles($('#note-editor'), { interactive: true });
  });
  const testDriveBtn = document.createElement('button');
  testDriveBtn.type = 'button'; testDriveBtn.className = 'btn-ghost';
  testDriveBtn.textContent = '🩺 Testar o Drive agora';
  testDriveBtn.addEventListener('click', async () => {
    testDriveBtn.disabled = true;
    testDriveBtn.textContent = '🩺 Testando o Drive…';
    if (driveStatusEl) driveStatusEl.textContent = 'Situação: testando a permissão e a pasta no Google Drive…';
    const result = await testDriveConnection();
    showDriveTestResult(result);
    testDriveBtn.textContent = '🩺 Testar o Drive agora';
    testDriveBtn.disabled = false;
  });
  const migrateBtn = document.createElement('button');
  migrateBtn.type = 'button'; migrateBtn.className = 'btn-ghost';
  migrateBtn.textContent = 'Mover arquivos embutidos para o Drive' +
    (embedded.files ? ' (' + embedded.files + ')' : '');
  migrateBtn.disabled = !embedded.files;
  migrateBtn.addEventListener('click', migrateEmbeddedFilesToDrive);
  const clearCacheBtn = document.createElement('button');
  clearCacheBtn.type = 'button'; clearCacheBtn.className = 'btn-ghost';
  clearCacheBtn.textContent = 'Apagar cópias offline dos arquivos neste aparelho';
  clearCacheBtn.addEventListener('click', async () => {
    await clearDriveCaches();
    document.querySelectorAll('img[data-drive-id], audio[data-drive-id]').forEach((el) => {
      el.removeAttribute('src');
      el.removeAttribute('data-drive-loaded');
    });
    toast('Cópias offline apagadas deste aparelho. Os arquivos continuam no seu Google Drive.');
    hydrateDriveFiles($('#note-editor'));
  });
  files.appendChild(connectDriveBtn);
  files.appendChild(testDriveBtn);
  files.appendChild(migrateBtn);
  files.appendChild(clearCacheBtn);
  wrap.appendChild(files);

  // Backup no Drive + meta diária
  const drive = settingsSection('☁️ Backup no Google Drive e meta de escrita');
  drive.innerHTML += '<p class="muted">Guarde uma cópia das notas, cadernos, modelos, aparência e ' +
    'configurações na pasta “Caderno Verde” do seu Google Drive. Fotos, áudios e anexos já ficam nessa pasta; ' +
    'o arquivo de backup guarda as referências deles, sem duplicar os arquivos. O Google pede permissão uma vez; ' +
    'o Caderno Verde só enxerga os arquivos que ele mesmo cria. O backup em ZIP continua disponível.</p>' +
    '<label>Meta diária de palavras<input id="m-pref-goal" type="number" min="10" max="10000" step="10" value="' +
    (prefs.dailyWordGoal || 200) + '"></label>';
  const driveBtn = document.createElement('button');
  driveBtn.type = 'button'; driveBtn.className = 'btn-primary';
  driveBtn.textContent = '☁️ Salvar backup no meu Google Drive';
  driveBtn.addEventListener('click', backupToGoogleDrive);
  const goalBtn = document.createElement('button');
  goalBtn.type = 'button'; goalBtn.className = 'btn-ghost';
  goalBtn.textContent = 'Salvar meta diária';
  goalBtn.addEventListener('click', () => {
    const value = parseInt(drive.querySelector('#m-pref-goal').value, 10);
    prefs.dailyWordGoal = Number.isFinite(value) && value >= 10 ? value : 200;
    savePrefs();
    toast('Meta diária: ' + prefs.dailyWordGoal + ' palavras.');
  });
  drive.appendChild(driveBtn); drive.appendChild(goalBtn);
  wrap.appendChild(drive);

  // Limitação da digital/PIN em linguagem simples
  const bioNote = settingsSection('🔐 O que a digital e o PIN protegem');
  const bioData = webAuthnData();
  bioNote.innerHTML += '<p class="muted">O PIN é o mesmo em todos os aparelhos e sincroniza pela nuvem (só a prova segura dele, nunca o PIN em si). A digital é de cada aparelho e não viaja: ' +
    'quem pega seu celular desbloqueado não abre o caderno sem eles. ' +
    (bioData && bioData.prf
      ? 'Neste aparelho a proteção é reforçada: o segredo que guarda as senhas lembradas nasce da sua digital, não fica guardado e só existe na memória enquanto o app está aberto. '
      : 'Neste aparelho a digital destrava o PIN, mas o navegador não oferece a proteção reforçada (PRF): por isso o Caderno Verde NÃO guarda senha de nota lembrada aqui — você digita a senha da nota quando precisar. ') +
    'As <strong>notas com senha</strong> são diferentes: elas são criptografadas de verdade e só abrem ' +
    'com a senha, em qualquer aparelho — e sem recuperação se você esquecer. ' +
    'Esquecer o PIN: em “Esqueci o PIN”, você confirma que é você entrando na sua conta Google ' +
    '(ele pede a senha da conta, não é um clique só) e cria um PIN novo, que passa a valer em todos os aparelhos. Sem internet ou sem a conta, ' +
    'não há como confirmar — por isso guarde o PIN num lugar seguro.</p>';
  wrap.appendChild(bioNote);
};

/* ---------------- paleta: comandos novos ---------------- */
const _extraPaletteCommands = extraPaletteCommands;
extraPaletteCommands = function () {
  const commands = _extraPaletteCommands();
  commands.push(
    { kind: 'Ação', label: 'Todas as tarefas juntas', run: () => goView('alltasks') },
    { kind: 'Ação', label: 'Revisão com flashcards', run: () => openFlashcards() },
    { kind: 'Ação', label: 'Desenhar à mão na nota', run: () => { if (state.openNoteId) openDrawingModal(); else toast('Abra uma nota primeiro.'); } },
    { kind: 'Ação', label: 'Compartilhar esta nota', run: () => shareCurrentNote() },
    { kind: 'Ação', label: 'Salvar backup no Google Drive', run: () => backupToGoogleDrive() },
    { kind: 'Ação', label: 'Ativar avisos de lembrete', run: () => enableNotifications() }
  );
  (prefs.savedSearches || []).forEach((s) => {
    commands.push({
      kind: 'Busca salva', label: '⭐ ' + s.name, hint: s.query,
      run: () => {
        state.query = s.query;
        const input = $('#search-input');
        if (input) input.value = s.query;
        if (state.view === 'home') state.view = 'inbox';
        renderAll();
      }
    });
  });
  return commands;
};

/* ---------------- entrar no app: rascunho, lembretes, parâmetros ---------------- */
const _enterApp = enterApp;
enterApp = function (user, mode) {
  _enterApp(user, mode);
  loadScratchpadLocal();
  checkRemindersNow();
  updateAppBadge();
  if (mode === 'local') {
    // Sem nuvem não há "primeira sincronização": aplica já.
    applyUrlParams();
    maybeShowWelcome();
  }
};
let reminderInterval = null;
function initExtras2() {
  readUrlParams();
  const on = (id, event, fn) => { const el = $(id); if (el) el.addEventListener(event, fn); };
  on('#btn-conflict-mine', 'click', () => resolveConflict(true));
  on('#btn-conflict-theirs', 'click', () => resolveConflict(false));
  on('#btn-save-search', 'click', saveCurrentSearch);
  on('#btn-flashcards', 'click', openFlashcards);
  on('#btn-share-note', 'click', shareCurrentNote);
  on('#tb-attach-file', 'change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    insertAttachmentFile(file);
  });
  on('#tb-ocr-file', 'change', (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    ocrImageFile(file);
  });
  const scratch = $('#scratchpad');
  if (scratch) {
    loadScratchpadLocal();
    scratch.addEventListener('input', () => {
      clearTimeout(scratchTimer);
      scratchTimer = setTimeout(persistScratchpad, 600);
    });
    scratch.addEventListener('blur', persistScratchpad);
  }
  const ed = $('#note-editor');
  if (ed) {
    ed.addEventListener('click', (e) => {
      const cell = e.target.closest ? e.target.closest('td, th') : null;
      if (cell) showTableTools(cell.closest('table'));
      else if (!e.target.closest || !e.target.closest('.table-tools')) hideTableTools();
    });
    ed.addEventListener('keyup', () => {
      const cell = currentTableCell();
      if (cell) showTableTools(cell.closest('table'));
    });
  }
  document.addEventListener('click', (e) => {
    if (tableToolsEl && !e.target.closest('.table-tools') &&
        !(e.target.closest && e.target.closest('#note-editor'))) hideTableTools();
  });
  window.addEventListener('scroll', hideTableTools, true);
  bindDragDropFiles();
  document.addEventListener('selectionchange', captureDriveEditorRange);
  /* Intercepta o toque/clique em anexo na fase de CAPTURA, antes de
   * qualquer outro manipulador e antes do comportamento padrão do
   * link (baixar o arquivo). Vale para anexo do Drive, embutido,
   * HTML antigo já salvo (link data: solto, sem classe nova), nota
   * dividida, modo leitura e modo edição. Sem isso, o navegador
   * caía no diálogo antigo de baixar e a prévia nunca abria. */
  const interceptAttachmentClick = (e) => {
    if (!e.target.closest) return;
    const removeBtn = e.target.closest('.drive-remove-attachment');
    if (removeBtn) {
      e.preventDefault();
      e.stopPropagation();
      const holder = removeBtn.closest('.attachment');
      if (holder && holder.dataset.driveId) removeDriveAttachment(holder);
      else if (holder) removeEmbeddedAttachment(holder);
      return;
    }
    if (e.target.closest('#modal-overlay')) return;
    const holder = e.target.closest('.attachment');
    if (!holder && !e.target.closest('#note-editor, #slides-body')) return;
    const link = e.target.closest('a');
    const isDataLink = !!(link && /^data:/i.test(link.getAttribute('href') || ''));
    const isDriveLink = !!(link && link.dataset && link.dataset.driveId);
    const isAttachLink = !!(link && (link.classList.contains('attachment-open') ||
      link.hasAttribute('download')));
    if (!holder && !isDataLink && !isDriveLink && !isAttachLink) return;
    e.preventDefault();
    e.stopPropagation();
    openAttachmentElement(holder || link);
  };
  document.addEventListener('click', interceptAttachmentClick, true);
  document.addEventListener('auxclick', (e) => {
    if (e.button === 1) interceptAttachmentClick(e);
  }, true);
  watchServiceWorkerUpdates();
  if (!reminderInterval) {
    reminderInterval = setInterval(checkRemindersNow, 30000);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkRemindersNow();
  });
}
document.addEventListener('DOMContentLoaded', initExtras2);

/* =====================================================================
 * QUARTA LEVA (2026-12-11): backup quase automático e protegido,
 * PDF/vídeo na nota, áudio com transcrição, Word, duplicadas, lixeira
 * automática, modelos com variáveis, WhatsApp/Keep, Google Agenda,
 * file_handlers, ordenar cadernos/etiquetas, foto ajustável, diálogos
 * próprios, saúde do Drive, extras e desempenho. Nada pago, sem
 * servidor: arquivos continuam no Google Drive do dono.
 * ===================================================================== */

/* Preferências novas (sincronizam com a nuvem como as outras). */
['notebookOrder', 'tagOrder', 'shortcuts'].forEach((k) => {
  if (!PREFS_SYNC_KEYS.includes(k)) PREFS_SYNC_KEYS.push(k);
});
if (!Array.isArray(prefs.notebookOrder)) prefs.notebookOrder = [];
if (!Array.isArray(prefs.tagOrder)) prefs.tagOrder = [];
if (!prefs.shortcuts || typeof prefs.shortcuts !== 'object') prefs.shortcuts = {};

/* ---------------- diálogos próprios (sem prompt/confirm nativos) ---------------- */
function appDialog(message, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; closeModal(); resolve(value); } };
    const wrap = document.createElement('div');
    wrap.className = 'app-dialog';
    const text = document.createElement('p');
    text.className = 'app-dialog-text';
    text.textContent = message;
    wrap.appendChild(text);
    let input = null;
    if (o.input) {
      input = document.createElement(o.multiline ? 'textarea' : 'input');
      if (!o.multiline) input.type = o.inputType || 'text';
      if (o.multiline) input.rows = 6;
      input.value = o.value || '';
      if (o.placeholder) input.placeholder = o.placeholder;
      input.setAttribute('aria-label', o.title || message);
      wrap.appendChild(input);
    }
    const row = document.createElement('div');
    row.className = 'app-dialog-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn-ghost app-dialog-btn';
    cancel.textContent = o.cancelText || 'Cancelar';
    cancel.addEventListener('click', () => finish(o.input ? null : false));
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = (o.danger ? 'btn-danger' : 'btn-primary') + ' app-dialog-btn';
    ok.textContent = o.okText || 'OK';
    ok.addEventListener('click', () => finish(o.input ? input.value : true));
    row.appendChild(cancel); row.appendChild(ok);
    wrap.appendChild(row);
    if (input) input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !o.multiline) { e.preventDefault(); finish(input.value); }
    });
    openModal(o.title || 'Caderno Verde', wrap);
    const modal = $('#modal-overlay');
    if (modal) modal.dataset.dialogResolve = '1';
    // Ação perigosa nasce com o foco no Cancelar: Enter/Espaço distraído
    // não confirma exclusão. Nas outras, foco no botão principal.
    setTimeout(() => { if (input) { input.focus(); input.select(); } else if (o.danger) cancel.focus(); else ok.focus(); }, 30);
    // Fechar pelo ✕/fundo/Esc resolve como cancelamento.
    const check = setInterval(() => {
      if (!done && modal && modal.classList.contains('hidden')) {
        clearInterval(check);
        done = true;
        resolve(o.input ? null : false);
      }
      if (done) clearInterval(check);
    }, 150);
  });
}
function appConfirm(message, opts) { return appDialog(message, opts); }
function appPrompt(message, value, opts) {
  return appDialog(message, Object.assign({}, opts, { input: true, value: value || '' }));
}

/* ---------------- modelos com variáveis ---------------- */
function applyTemplateVars(text, when, title) {
  const d = when instanceof Date ? when : new Date();
  const data = d.toLocaleDateString('pt-BR');
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const semana = d.toLocaleDateString('pt-BR', { weekday: 'long' });
  return String(text || '')
    .replace(/\{\{\s*data\s*\}\}/gi, data)
    .replace(/\{\{\s*hora\s*\}\}/gi, hora)
    .replace(/\{\{\s*dia da semana\s*\}\}/gi, semana)
    .replace(/\{\{\s*t[ií]tulo\s*\}\}/gi, title || 'Nova nota');
}

/* ---------------- funções puras (testáveis) ---------------- */
function backupDue(lastBackupAt, days, nowMs) {
  const limit = Math.max(1, parseInt(days, 10) || 7) * 24 * 3600 * 1000;
  if (!lastBackupAt) return true;
  const t = new Date(lastBackupAt).getTime();
  if (!Number.isFinite(t)) return true;
  return (nowMs || Date.now()) - t >= limit;
}
function trashAutoCandidates(notes, nowMs) {
  const limit = (nowMs || Date.now()) - 30 * 24 * 3600 * 1000;
  return (notes || []).filter((n) => n.trashedAt && new Date(n.trashedAt).getTime() < limit);
}
function wordSetOf(text) {
  return new Set(norm(text || '').split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
}
function jaccard(a, b) {
  if (!a.size && !b.size) return 1;
  let inter = 0;
  a.forEach((w) => { if (b.has(w)) inter++; });
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}
function findDuplicatePairs(notes) {
  const list = (notes || []).filter((n) => !n.trashedAt && !n.isLocked);
  const info = list.map((n) => ({
    note: n,
    fp: noteFingerprint(n),
    words: wordSetOf((n.title || '') + ' ' + (n.contentText || ''))
  }));
  const pairs = [];
  for (let i = 0; i < info.length; i++) {
    for (let j = i + 1; j < info.length; j++) {
      const same = info[i].fp === info[j].fp;
      const sim = same ? 1 : jaccard(info[i].words, info[j].words);
      if (same || sim >= 0.85) pairs.push({ a: info[i].note, b: info[j].note, sim: sim, exact: same });
    }
  }
  return pairs.sort((x, y) => y.sim - x.sim).slice(0, 60);
}
function googleCalendarUrl(note) {
  const start = note.reminderAt ? new Date(note.reminderAt)
    : note.dueDate ? new Date(note.dueDate + 'T09:00:00') : null;
  if (!start || isNaN(start)) return null;
  const end = new Date(start.getTime() + 3600 * 1000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const details = 'Criado a partir da nota “' + (note.title || 'Sem título') + '” do Caderno Verde.\n' +
    'É uma cópia: mudar aqui não muda a nota, e mudar a nota não muda este evento.';
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE' +
    '&text=' + encodeURIComponent(note.title || 'Nota do Caderno Verde') +
    '&dates=' + fmt(start) + '/' + fmt(end) +
    '&details=' + encodeURIComponent(details);
}
function socialCounts(text) {
  const t = String(text || '');
  return [
    { name: 'X (Twitter)', limit: 280, used: t.length },
    { name: 'Instagram (legenda)', limit: 2200, used: t.length },
    { name: 'WhatsApp (status)', limit: 700, used: t.length },
    { name: 'Threads', limit: 500, used: t.length }
  ];
}
function parseShortcut(text) {
  const parts = String(text || '').toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  const key = parts.filter((p) => !['ctrl', 'control', 'alt', 'shift', 'meta', 'cmd'].includes(p))[0] || '';
  return {
    ctrl: parts.includes('ctrl') || parts.includes('control'),
    alt: parts.includes('alt'),
    shift: parts.includes('shift'),
    meta: parts.includes('meta') || parts.includes('cmd'),
    key: key
  };
}
function shortcutMatches(event, text) {
  const s = parseShortcut(text);
  if (!s.key) return false;
  const ctrlOk = s.ctrl ? (event.ctrlKey || event.metaKey) : !(event.ctrlKey || event.metaKey);
  return ctrlOk && !!event.altKey === s.alt &&
    !!event.shiftKey === s.shift &&
    String(event.key || '').toLowerCase() === s.key;
}
const DEFAULT_SHORTCUTS = {
  newNote: 'Alt+N', search: 'Alt+B', palette: 'Ctrl+K', find: 'Ctrl+F', save: 'Ctrl+S'
};
function shortcutFor(action) {
  return (prefs.shortcuts && prefs.shortcuts[action]) || DEFAULT_SHORTCUTS[action];
}

/* Configurações de backup/lixeira sincronizam como as preferências. */
const _saveSettings4 = saveSettings;
saveSettings = function () {
  _saveSettings4();
  if (typeof syncPrefsToCloud === 'function') syncPrefsToCloud();
};

/* ---------------- backup protegido com senha (AES-GCM) ---------------- */
async function makeBackupPayload(interactive) {
  const data = backupData();
  if (!state.settings.backupEncrypted) return { data: data, encrypted: false };
  if (!interactive) return null; // backup automático não pede senha surpresa
  const pw = await appPrompt(
    'Senha deste backup. ⚠️ Se você esquecer a senha, o backup fica inútil: ninguém consegue abrir, nem o Caderno Verde.',
    '', { title: 'Backup protegido com senha', okText: 'Proteger backup', inputType: 'password' });
  if (!pw) return null;
  const again = await appPrompt('Digite a senha de novo para conferir:', '',
    { title: 'Backup protegido com senha', okText: 'Confirmar', inputType: 'password' });
  if (again !== pw) { toast('As senhas não conferem. Backup cancelado.'); return null; }
  const payload = await encryptHtml(JSON.stringify(data), pw);
  return {
    encrypted: true,
    data: { app: 'Caderno Verde', encryptedBackup: true, exportedAt: nowIso(), payload: payload }
  };
}
const _importBackupJson4 = importBackupJson;
importBackupJson = async function (data) {
  if (data && data.encryptedBackup && data.payload) {
    const pw = await appPrompt('Este backup é protegido com senha. Digite a senha para restaurar:',
      '', { title: 'Backup protegido', okText: 'Restaurar', inputType: 'password' });
    if (!pw) { toast('Restauração cancelada.'); return; }
    try {
      const plain = await decryptHtml(data.payload, pw);
      return _importBackupJson4(JSON.parse(plain));
    } catch (e) {
      toast('Senha errada ou backup danificado. Nada foi restaurado.');
      return;
    }
  }
  return _importBackupJson4(data);
};
const _exportBackupZip4 = exportBackupZip;
exportBackupZip = async function () {
  if (!state.settings.backupEncrypted) return _exportBackupZip4();
  const made = await makeBackupPayload(true);
  if (!made) return;
  const stamp = new Date().toISOString().slice(0, 10);
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
    const zip = new window.JSZip();
    zip.file('backup.json', JSON.stringify(made.data, null, 2));
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadFile('caderno-verde-backup-protegido-' + stamp + '.zip', blob, 'application/zip');
  } catch (e) {
    downloadFile('caderno-verde-backup-protegido-' + stamp + '.json',
      JSON.stringify(made.data, null, 2), 'application/json');
  }
  state.settings.lastBackupAt = nowIso(); saveSettings();
  toast('🔐 Backup protegido baixado. Sem a senha ele não abre — guarde os dois com cuidado.');
};

/* ---------------- backup quase automático no Drive ---------------- */
async function listDriveBackups() {
  const q = "appProperties has { key='kind' and value='backup' } and trashed = false";
  const url = 'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) +
    '&spaces=drive&pageSize=50&orderBy=' + encodeURIComponent('createdTime desc') +
    '&fields=' + encodeURIComponent('files(id,name,createdTime,size)');
  const res = await driveFetch(url, { method: 'GET' }, { explain: false });
  if (!res.ok) throw await driveApiError(res, 'listando os backups');
  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
}
async function pruneDriveBackups(keep) {
  try {
    const files = await listDriveBackups();
    const old = files.slice(keep || 5);
    for (const f of old) {
      await driveFetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(f.id),
        { method: 'DELETE' }, { explain: false }).catch(() => null);
    }
    return old.length;
  } catch (e) { return 0; }
}
let lastBackupError = null;
let backupInProgress = false;
function refreshLastBackupLabels() {
  const text = 'Último backup: ' +
    (state.settings.lastBackupAt ? fmtDateTime(state.settings.lastBackupAt) : 'nunca');
  document.querySelectorAll('p').forEach((p) => {
    if (/^Último backup:/.test(p.textContent || '')) p.textContent = text;
  });
  document.querySelectorAll('.last-backup-label').forEach((el) => { el.textContent = text; });
}
async function runDriveBackup(opts) {
  const o = opts || {};
  const status = typeof o.onStatus === 'function' ? o.onStatus : () => {};
  lastBackupError = null;
  if (backupInProgress) {
    lastBackupError = driveError('backup-busy', 'Já tem um backup acontecendo. Espere ele terminar.');
    return false;
  }
  backupInProgress = true;
  try {
    /* Permissão ANTES de montar o backup e logo depois do clique:
     * janela do Google aberta longe do toque é a que o navegador
     * bloqueia ou deixa em branco. Com token válido, não pede nada. */
    if (!o.silent && !driveTokenValid()) {
      status('Abrindo a janela do Google para pedir a permissão do Drive…');
      await getDriveAccessToken({ explain: false, onStatus: status });
    }
    status('Fazendo backup… juntando suas notas.');
    const made = await makeBackupPayload(!o.silent);
    if (!made) {
      lastBackupError = driveError('backup-cancelled',
        state.settings.backupEncrypted
          ? 'Backup cancelado na senha. Nada foi guardado no Drive.'
          : 'Backup cancelado. Nada foi guardado no Drive.');
      return false;
    }
    const fileName = 'caderno-verde-backup-' + todayIsoLocal() + (made.encrypted ? '-protegido' : '') + '.json';
    const blob = new Blob([JSON.stringify(made.data)], { type: 'application/json' });
    status('Fazendo backup… guardando a cópia no seu Drive.');
    const ref = await tryStoreDriveFile(blob, fileName, 'application/json', 'backup',
      o.silent ? '' : 'Guardando backup no seu Drive…');
    if (!ref) {
      lastBackupError = lastDriveError || driveError('drive-unknown', driveErrorMessage(null));
      return false;
    }
    state.settings.lastBackupAt = nowIso();
    saveSettings();
    refreshLastBackupLabels();
    status('Backup guardado no seu Drive às ' +
      new Date(state.settings.lastBackupAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ' ✓');
    await pruneDriveBackups(5);
    return true;
  } catch (e) {
    lastBackupError = normalizeDriveError(e);
    return false;
  } finally {
    backupInProgress = false;
  }
}
const _backupToGoogleDrive4 = backupToGoogleDrive;
backupToGoogleDrive = async function () {
  if (state.mode !== 'cloud' || !auth || !auth.currentUser) {
    toast('Entre com o Google primeiro para salvar o backup no seu Drive.');
    return;
  }
  toast('☁️ Fazendo backup…', null, null, 60000);
  const ok = await runDriveBackup({
    onStatus: (msg) => toast('☁️ ' + msg, null, null, 60000)
  }).catch(() => false);
  if (ok) {
    toast('☁️ Backup guardado no seu Drive às ' +
      new Date(state.settings.lastBackupAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) +
      ' (ficam só as 5 cópias mais recentes).', null, null, 8000);
  } else {
    toast('⚠️ O backup NÃO foi guardado. ' + driveErrorMessage(lastBackupError) +
      ' O backup em ZIP continua disponível nas configurações.', null, null, 14000);
  }
};
function showBackupNotice(reason) {
  const existing = $('#backup-notice');
  if (existing) {
    if (reason) {
      const span = existing.querySelector('.backup-notice-text');
      if (span) span.textContent = '⚠️ O backup não foi guardado. ' + reason;
    }
    return;
  }
  const bar = document.createElement('div');
  bar.id = 'backup-notice';
  bar.className = 'backup-notice';
  bar.setAttribute('role', 'status');
  const span = document.createElement('span');
  span.className = 'backup-notice-text';
  span.textContent = reason
    ? '⚠️ O backup não foi guardado. ' + reason
    : state.settings.backupEncrypted
      ? '🔐 Está na hora do backup protegido (ele pede a senha).'
      : '☁️ Está na hora de guardar uma cópia das notas no seu Drive.';
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'btn-primary btn-small';
  btn.textContent = 'Fazer backup agora';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Fazendo backup…';
    span.textContent = '☁️ Fazendo backup…';
    const ok = await runDriveBackup({
      onStatus: (msg) => { span.textContent = '☁️ ' + msg; }
    }).catch(() => false);
    if (ok) {
      const hora = new Date(state.settings.lastBackupAt)
        .toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      bar.remove();
      toast('☁️ Backup guardado no seu Drive às ' + hora + ' ✓', null, null, 8000);
    } else {
      /* O aviso volta com o motivo — nunca como se nada tivesse
       * acontecido — e o botão vira "Tentar de novo". */
      span.textContent = '⚠️ O backup NÃO foi guardado. ' + driveErrorMessage(lastBackupError);
      btn.disabled = false;
      btn.textContent = 'Tentar de novo';
    }
  });
  const close = document.createElement('button');
  close.type = 'button'; close.className = 'btn-ghost btn-small'; close.textContent = 'Depois';
  close.addEventListener('click', () => bar.remove());
  bar.appendChild(span); bar.appendChild(btn); bar.appendChild(close);
  document.body.appendChild(bar);
}
let autoBackupChecked = false;
async function maybeAutoBackup() {
  if (autoBackupChecked) return;
  autoBackupChecked = true;
  if (state.mode !== 'cloud' || !state.user) return;
  if (state.settings.autoBackupEnabled === false) return;
  if (!backupDue(state.settings.lastBackupAt, state.settings.autoBackupDays || 7)) return;
  if (state.settings.backupEncrypted) { showBackupNotice(); return; }
  if (driveTokenValid()) {
    const ok = await runDriveBackup({ silent: true }).catch(() => false);
    if (ok) toast('☁️ Backup guardado no seu Drive às ' +
      new Date(state.settings.lastBackupAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ' ✓');
    else showBackupNotice(driveErrorMessage(lastBackupError));
  } else if (driveAuthorizedBefore()) {
    showBackupNotice(); // o Google pode exigir um toque: nunca janela surpresa
  }
}

/* ---------------- lixeira automática opcional (30 dias) ---------------- */
let trashAutoChecked = false;
function maybeAutoCleanTrash() {
  if (trashAutoChecked) return;
  trashAutoChecked = true;
  if (!state.settings.trashAutoDelete) return;
  const since = state.settings.trashAutoDeleteSince
    ? new Date(state.settings.trashAutoDeleteSince).getTime() : 0;
  if (Date.now() - since < 24 * 3600 * 1000) return; // carência de 1 dia ao ligar
  const old = trashAutoCandidates(state.notes);
  if (!old.length) return;
  const ids = new Set(old.map((n) => n.id));
  old.forEach((n) => { if (state.mode === 'cloud') deleteDoc('notes', n.id); });
  state.notes = state.notes.filter((n) => !ids.has(n.id));
  if (state.mode === 'local') persist();
  if (ids.has(state.openNoteId)) state.openNoteId = null;
  renderAll();
  toast('🗑️ Lixeira automática: ' + old.length + ' nota(s) com mais de 30 dias apagada(s) para sempre.');
}

/* ---------------- notas parecidas / duplicadas ---------------- */
function openDuplicatesModal() {
  const pairs = findDuplicatePairs(state.notes);
  const wrap = document.createElement('div');
  if (!pairs.length) {
    wrap.innerHTML = '<p>🎉 Nenhuma nota duplicada ou muito parecida foi encontrada.</p>' +
      '<p class="muted">Notas com senha não entram nesta conferência.</p>';
    openModal('👯 Notas duplicadas', wrap);
    return;
  }
  wrap.innerHTML = '<p class="muted">Encontrei ' + pairs.length + ' par(es) igual(is) ou muito parecido(s). ' +
    'Nada é apagado sozinho: você decide em cada par.</p>';
  pairs.forEach((pair) => {
    const box = document.createElement('div');
    box.className = 'dup-pair';
    const pct = Math.round(pair.sim * 100);
    box.innerHTML = '<p><strong>' + (pair.exact ? 'Iguais' : pct + '% parecidas') + '</strong></p>' +
      [pair.a, pair.b].map((n) =>
        '<p class="dup-note">📄 <strong>' + esc(n.title || 'Sem título') + '</strong> ' +
        '<span class="muted">(' + fmtDate(n.updatedAt) + ' · ' +
        esc((n.contentText || '').slice(0, 90)) + '…)</span></p>').join('');
    const row = document.createElement('div');
    row.className = 'app-dialog-actions';
    const mk = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = cls; b.textContent = label;
      b.addEventListener('click', fn);
      row.appendChild(b);
    };
    mk('Juntar as duas', 'btn-primary', async () => {
      if (!(await appConfirm('Juntar as duas notas em uma só? As originais vão para a lixeira (dá para desfazer).',
        { title: 'Juntar notas', okText: 'Juntar' }))) return;
      const tags = Array.from(new Set([...(pair.a.tags || []), ...(pair.b.tags || [])]));
      const html = '<h2>' + esc(pair.a.title || 'Sem título') + '</h2>' + (pair.a.contentHtml || '<p></p>') +
        '<hr><h2>' + esc(pair.b.title || 'Sem título') + '</h2>' + (pair.b.contentHtml || '<p></p>');
      const merged = newNote({
        title: pair.a.title || pair.b.title, notebookId: pair.a.notebookId,
        tags: tags, contentHtml: html, contentText: plainTextOf(html)
      });
      saveNotePatch(merged);
      [pair.a, pair.b].forEach((n) => saveNotePatch({ ...n, trashedAt: nowIso(), updatedAt: nowIso() }));
      closeModal(); renderAll();
      toast('Notas juntadas. As originais estão na lixeira.');
      openNote(merged.id);
    });
    mk('Excluir a segunda', 'btn-ghost', async () => {
      if (!(await appConfirm('Mandar “' + (pair.b.title || 'Sem título') + '” para a lixeira?',
        { title: 'Excluir duplicada', okText: 'Mandar para a lixeira' }))) return;
      saveNotePatch({ ...pair.b, trashedAt: nowIso(), updatedAt: nowIso() });
      box.remove(); renderAll();
      toast('Nota mandada para a lixeira (dá para restaurar).');
    });
    mk('Manter as duas', 'btn-ghost', () => box.remove());
    box.appendChild(row);
    wrap.appendChild(box);
  });
  openModal('👯 Notas duplicadas ou parecidas', wrap, true);
}

/* ---------------- prazo/lembrete no Google Agenda ---------------- */
function openInGoogleCalendar() {
  const n = currentNote();
  if (!n) { toast('Abra uma nota primeiro.'); return; }
  const url = googleCalendarUrl(n);
  if (!url) {
    toast('Esta nota ainda não tem prazo nem lembrete. Coloque um vencimento ou lembrete e tente de novo.');
    return;
  }
  window.open(url, '_blank', 'noopener');
  toast('📅 Abri o Google Agenda já preenchido. É uma cópia: não sincroniza com a nota.');
}

/* ---------------- prévia de PDF (e vídeo) dentro do app ----------------
 * PDF é desenhado página a página em canvas com o PDF.js (CDN, com
 * cache offline pelo service worker). Antes a prévia era um iframe
 * com o arquivo: o navegador/WebView do Android não renderiza PDF
 * em iframe, então tocava e não abria nada (ou abria em branco).
 * Anexo embutido na nota (reserva local) abre pelo mesmo caminho. */
const PDFJS_VERSION = '4.2.67';
const PDFJS_BASE = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + PDFJS_VERSION + '/legacy/build/';
const PDFJS_CMAPS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + PDFJS_VERSION + '/cmaps/';
const PDFJS_FONTS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + PDFJS_VERSION + '/standard_fonts/';
let pdfJsPromise = null;
let pdfPreviewState = null;

function isPdfNameType(name, type) {
  return /pdf$/i.test(type || '') || /\.pdf$/i.test(name || '');
}
/* O que fazer ao tocar num anexo: função pura, testável fora do DOM. */
function attachmentOpenAction(holder) {
  if (!holder) return { kind: 'none' };
  const ds = holder.dataset || {};
  const link = holder.tagName === 'A' ? holder
    : (holder.querySelector ? holder.querySelector('a') : null);
  const linkDs = (link && link.dataset) || {};
  const driveId = ds.driveId || linkDs.driveId || '';
  if (driveId) {
    const name = ds.driveName || linkDs.driveName ||
      (link && (link.getAttribute('download') || (link.textContent || '').trim())) || 'arquivo';
    const type = ds.driveType || linkDs.driveType || '';
    return { kind: 'drive', id: driveId, name: name, type: type,
      isPdf: isPdfNameType(name, type),
      isVideo: /^video\//.test(type || '') || ds.driveKind === 'video' || linkDs.driveKind === 'video' };
  }
  const dataLink = holder.tagName === 'A' && /^data:/i.test(holder.getAttribute('href') || '')
    ? holder
    : (holder.querySelector ? holder.querySelector('a[href^="data:"]') : null);
  if (dataLink) {
    const href = dataLink.getAttribute('href') || '';
    const name = dataLink.getAttribute('download') || (dataLink.textContent || '').trim() || 'anexo';
    const mime = (href.match(/^data:([^;,]+)/) || [])[1] || '';
    return { kind: 'embedded', name: name, type: mime, href: href,
      isPdf: isPdfNameType(name, mime), isVideo: /^video\//.test(mime) };
  }
  return { kind: 'none' };
}
function openAttachmentElement(holder) {
  const action = attachmentOpenAction(holder);
  if (action.kind === 'drive') {
    /* Link solto antigo pode não ter os data-drive-* no bloco:
     * monta um portador temporário com a referência completa. */
    let el = holder;
    if (!el.dataset || !el.dataset.driveId) {
      el = document.createElement('p');
      el.className = 'attachment';
      el.dataset.driveId = action.id;
      el.dataset.driveName = action.name;
      el.dataset.driveType = action.type || '';
      el.dataset.driveKind = action.isVideo ? 'video' : 'anexo';
    }
    openDriveAttachment(el);
    return;
  }
  if (action.kind === 'embedded') { openEmbeddedAttachment(holder, action); return; }
  toast('Este anexo não tem o arquivo guardado aqui para abrir. Se ele estava no Google Drive, conecte ao Drive e tente de novo.');
}
async function removeEmbeddedAttachment(el) {
  const action = attachmentOpenAction(el);
  const name = action.name || 'este anexo';
  if (!(await appConfirm('Tirar “' + name + '” desta nota?\n\nEle está guardado dentro da própria nota, então o arquivo sai junto e não dá para recuperar depois de salvar.',
    { title: 'Tirar da nota', okText: 'Tirar da nota', danger: true }))) return;
  el.remove();
  scheduleSave();
  toast('Anexo removido da nota.');
}
/* Enter/Espaço com o anexo focado também abre (teclado e acessibilidade). */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const holder = e.target && e.target.closest ? e.target.closest('#note-editor .attachment') : null;
  if (!holder || e.target !== holder) return;
  e.preventDefault();
  openAttachmentElement(holder);
});

function loadPdfJs() {
  if (pdfJsPromise) return pdfJsPromise;
  const attempt = (async () => {
    const lib = await import(PDFJS_BASE + 'pdf.min.mjs');
    try {
      /* O worker vem do mesmo CDN; buscar o código e rodar de um blob
       * evita o bloqueio de worker de outra origem. A busca passa pelo
       * service worker, então depois da primeira vez abre offline. */
      const res = await fetch(PDFJS_BASE + 'pdf.worker.min.mjs');
      if (!res.ok) throw new Error('worker ' + res.status);
      const code = await res.text();
      const workerUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      lib.GlobalWorkerOptions.workerPort = new Worker(workerUrl, { type: 'module' });
    } catch (e) {
      lib.GlobalWorkerOptions.workerSrc = PDFJS_BASE + 'pdf.worker.min.mjs';
    }
    return lib;
  })();
  pdfJsPromise = Promise.race([
    attempt,
    new Promise((_, reject) => setTimeout(
      () => reject(driveError('pdfjs-timeout', 'O leitor de PDF demorou demais para carregar.')), 30000))
  ]);
  pdfJsPromise.catch(() => { pdfJsPromise = null; }); // falhou: próxima vez tenta de novo
  return pdfJsPromise;
}
function pdfOpenErrorMessage(e) {
  const code = e && e.code;
  if (code === 'drive-declined') return 'O acesso ao Google Drive não foi autorizado, então não deu para buscar este PDF. O arquivo continua guardado lá.';
  if (code === 'drive-auth-needed' || code === 'drive-login' || code === 'drive-no-token') {
    return 'Precisa reconectar ao seu Google Drive para buscar este PDF. O anexo continua na nota.';
  }
  if (code === 'drive-offline' || !navigator.onLine) {
    return 'Sem internet para buscar este PDF agora. Se ele já foi aberto neste aparelho, tente de novo; senão, conecte à internet.';
  }
  if (code === 'drive-not-found') return 'Este arquivo não foi encontrado na pasta “Caderno Verde” do seu Drive. Ele pode ter sido apagado ou movido por lá.';
  if (code === 'drive-timeout') return 'A busca no Google Drive demorou demais. Confira a internet e tente de novo.';
  if (code === 'pdfjs-timeout' || code === 'pdfjs-load') {
    return 'Não foi possível carregar o leitor de PDF. Na primeira vez ele precisa de internet; depois fica guardado no aparelho e abre offline.';
  }
  if (code === 'pdf-password-cancelled') return 'Você cancelou a senha, então o PDF não abriu. Toque em tentar de novo quando quiser digitar a senha.';
  if (e && e.name === 'PasswordException') return 'Este PDF é protegido por senha e a senha não foi aceita.';
  if (e && e.name === 'InvalidPDFException') return 'Este arquivo não parece ser um PDF válido, ou está danificado.';
  return 'Não foi possível abrir este PDF agora. O anexo continua na nota — tente de novo ou baixe o arquivo.';
}
function cleanupPdfPreview() {
  const st = pdfPreviewState;
  pdfPreviewState = null;
  if (!st) return;
  st.closed = true;
  if (st.observer) { try { st.observer.disconnect(); } catch (e) {} }
  if (st.loadingTask) { try { st.loadingTask.destroy(); } catch (e) {} }
  if (st.pdf) { try { st.pdf.destroy(); } catch (e) {} }
  if (st.objectUrl) { try { URL.revokeObjectURL(st.objectUrl); } catch (e) {} }
}
/* Fechar a janela limpa a prévia (documento, observador e object URL). */
const _closeModalPdf = closeModal;
closeModal = function (fromPop) {
  cleanupPdfPreview();
  _closeModalPdf(fromPop);
};

/* Abre a prévia já com a janela visível: carregando, erro com saída ou
 * páginas desenhadas — nunca silêncio nem tela branca.
 * loadBlob(retry) devolve o arquivo (Drive ou embutido). */
function openPdfPreview(name, loadBlob) {
  cleanupPdfPreview();
  const st = { name: name, blob: null, pdf: null, loadingTask: null, observer: null,
    objectUrl: '', zoom: 1, closed: false, pages: [] };
  pdfPreviewState = st;

  const wrap = document.createElement('div');
  wrap.className = 'pdf-viewer';
  const toolbar = document.createElement('div');
  toolbar.className = 'pdf-toolbar';
  const status = document.createElement('span');
  status.className = 'pdf-status';
  status.textContent = 'Abrindo o PDF…';
  const zoomOut = document.createElement('button');
  zoomOut.type = 'button'; zoomOut.className = 'btn-ghost pdf-tool-btn';
  zoomOut.textContent = '−'; zoomOut.title = 'Diminuir'; zoomOut.setAttribute('aria-label', 'Diminuir o PDF');
  const zoomLabel = document.createElement('span');
  zoomLabel.className = 'pdf-zoom-label'; zoomLabel.textContent = '100%';
  const zoomIn = document.createElement('button');
  zoomIn.type = 'button'; zoomIn.className = 'btn-ghost pdf-tool-btn';
  zoomIn.textContent = '+'; zoomIn.title = 'Aumentar'; zoomIn.setAttribute('aria-label', 'Aumentar o PDF');
  const downloadBtn = document.createElement('button');
  downloadBtn.type = 'button'; downloadBtn.className = 'btn-ghost pdf-tool-btn';
  downloadBtn.textContent = '⬇ Baixar'; downloadBtn.disabled = true;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button'; closeBtn.className = 'btn-ghost pdf-tool-btn';
  closeBtn.textContent = 'Fechar';
  toolbar.append(status, zoomOut, zoomLabel, zoomIn, downloadBtn, closeBtn);

  const message = document.createElement('div');
  message.className = 'pdf-message hidden';
  const pagesBox = document.createElement('div');
  pagesBox.className = 'pdf-pages';
  const loading = document.createElement('p');
  loading.className = 'pdf-loading';
  loading.textContent = '⏳ Buscando o arquivo e preparando as páginas…';
  pagesBox.appendChild(loading);
  wrap.append(toolbar, message, pagesBox);
  pagesBox.tabIndex = -1;
  openModal('📕 ' + name, wrap, true);
  try { pagesBox.focus({ preventScroll: true }); } catch (e) {}

  closeBtn.addEventListener('click', () => closeModal());
  downloadBtn.addEventListener('click', () => {
    if (st.blob) downloadFile(name, st.blob, 'application/pdf');
  });
  const setZoom = (z) => {
    st.zoom = Math.min(3, Math.max(0.5, Math.round(z * 100) / 100));
    zoomLabel.textContent = Math.round(st.zoom * 100) + '%';
    st.pages.forEach((pg) => {
      pg.el.style.width = (st.zoom * 100) + '%';
      if (pg.rendered) { pg.rendered = false; pg.el.innerHTML = ''; }
    });
    st.pages.forEach((pg) => { if (pg.visible) renderPdfPage(st, pg); });
  };
  zoomIn.addEventListener('click', () => setZoom(st.zoom + 0.25));
  zoomOut.addEventListener('click', () => setZoom(st.zoom - 0.25));
  let scrollRaf = 0;
  pagesBox.addEventListener('scroll', () => {
    if (scrollRaf || !st.pdf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const top = pagesBox.getBoundingClientRect().top;
      let current = 1;
      st.pages.forEach((pg) => {
        if (pg.el.getBoundingClientRect().top <= top + 80) current = pg.num;
      });
      status.textContent = 'Página ' + current + ' de ' + st.pdf.numPages;
    });
  });

  const showError = (err, retryFn) => {
    if (st.closed) return;
    status.textContent = 'Não abriu';
    pagesBox.innerHTML = '';
    message.innerHTML = '';
    message.classList.remove('hidden');
    const text = document.createElement('p');
    text.textContent = '⚠️ ' + pdfOpenErrorMessage(err);
    message.appendChild(text);
    const row = document.createElement('div');
    row.className = 'app-dialog-actions';
    const mkBtn = (label, cls, fn) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = cls + ' app-dialog-btn'; b.textContent = label;
      b.addEventListener('click', fn);
      row.appendChild(b);
      return b;
    };
    if (retryFn) mkBtn('🔄 Reconectar e tentar de novo', 'btn-primary', () => { message.classList.add('hidden'); run(true); });
    if (st.blob) {
      mkBtn('⬇ Baixar o PDF', 'btn-ghost', () => downloadFile(name, st.blob, 'application/pdf'));
      mkBtn('Abrir fora do app', 'btn-ghost', () => {
        if (!st.objectUrl) st.objectUrl = URL.createObjectURL(st.blob);
        const win = window.open(st.objectUrl, '_blank');
        if (!win) toast('O aparelho não deixou abrir fora do app. Use o botão Baixar.');
      });
    }
    mkBtn('Fechar', 'btn-ghost', () => closeModal());
    message.appendChild(row);
  };

  const askPassword = () => new Promise((resolve) => {
    message.innerHTML = '';
    message.classList.remove('hidden');
    const text = document.createElement('p');
    text.textContent = '🔒 Este PDF é protegido por senha. Digite a senha para abrir aqui:';
    const input = document.createElement('input');
    input.type = 'password';
    input.setAttribute('aria-label', 'Senha do PDF');
    const row = document.createElement('div');
    row.className = 'app-dialog-actions';
    const ok = document.createElement('button');
    ok.type = 'button'; ok.className = 'btn-primary app-dialog-btn'; ok.textContent = 'Abrir com a senha';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn-ghost app-dialog-btn'; cancel.textContent = 'Cancelar';
    ok.addEventListener('click', () => { message.classList.add('hidden'); resolve(input.value); });
    cancel.addEventListener('click', () => { message.classList.add('hidden'); resolve(null); });
    row.append(ok, cancel);
    message.append(text, input, row);
    setTimeout(() => input.focus(), 60);
  });

  const run = async (retry) => {
    status.textContent = 'Abrindo o PDF…';
    pagesBox.innerHTML = '';
    pagesBox.appendChild(loading);
    try {
      if (!st.blob || retry) {
        st.blob = await loadBlob(!!retry);
        if (st.closed) return;
        downloadBtn.disabled = false;
      }
      let lib;
      try {
        lib = await loadPdfJs();
      } catch (e) {
        throw driveError(e && e.code === 'pdfjs-timeout' ? 'pdfjs-timeout' : 'pdfjs-load',
          'Não foi possível carregar o leitor de PDF.');
      }
      if (st.closed) return;
      const data = new Uint8Array(await st.blob.arrayBuffer());
      const loadingTask = lib.getDocument({
        data: data,
        cMapUrl: PDFJS_CMAPS, cMapPacked: true,
        standardFontDataUrl: PDFJS_FONTS,
        isEvalSupported: false
      });
      st.loadingTask = loadingTask;
      loadingTask.onPassword = async (updatePassword) => {
        const pw = await askPassword();
        if (pw) updatePassword(pw);
        else { st.passwordCancelled = true; try { loadingTask.destroy(); } catch (e) {} }
      };
      const pdf = await loadingTask.promise;
      if (st.closed) { try { pdf.destroy(); } catch (e) {} return; }
      st.pdf = pdf;
      status.textContent = pdf.numPages + (pdf.numPages === 1 ? ' página' : ' páginas');
      pagesBox.innerHTML = '';
      st.pages = [];
      for (let num = 1; num <= pdf.numPages; num++) {
        const el = document.createElement('div');
        el.className = 'pdf-page';
        el.style.width = (st.zoom * 100) + '%';
        el.textContent = 'Página ' + num + '…';
        pagesBox.appendChild(el);
        st.pages.push({ num: num, el: el, rendered: false, rendering: false, visible: false });
      }
      if ('IntersectionObserver' in window) {
        st.observer = new IntersectionObserver((entries) => {
          entries.forEach((entry) => {
            const pg = st.pages.find((p) => p.el === entry.target);
            if (!pg) return;
            pg.visible = entry.isIntersecting;
            if (entry.isIntersecting) renderPdfPage(st, pg);
            else if (pg.rendered && pdf.numPages > 12) {
              pg.rendered = false;
              pg.el.innerHTML = 'Página ' + pg.num + '…';
            }
          });
        }, { root: pagesBox, rootMargin: '500px 0px' });
        st.pages.forEach((pg) => st.observer.observe(pg.el));
      } else {
        st.pages.forEach((pg) => { pg.visible = true; renderPdfPage(st, pg); });
      }
      if (st.pages[0]) { st.pages[0].visible = true; renderPdfPage(st, st.pages[0]); }
    } catch (e) {
      if (!st.closed) showError(st.passwordCancelled ? { code: 'pdf-password-cancelled' } : e, true);
      st.passwordCancelled = false;
    }
  };
  run(false);
}
async function renderPdfPage(st, pg) {
  if (!st.pdf || pg.rendered || pg.rendering || st.closed) return;
  pg.rendering = true;
  try {
    const page = await st.pdf.getPage(pg.num);
    if (st.closed) return;
    const base = page.getViewport({ scale: 1 });
    pg.el.style.aspectRatio = base.width + ' / ' + base.height;
    const cssWidth = Math.max(280, pg.el.clientWidth || 360);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const scale = Math.min((cssWidth / base.width) * dpr, 2200 / base.width);
    const viewport = page.getViewport({ scale: scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Página ' + pg.num + ' do PDF');
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
    if (st.closed) return;
    pg.el.innerHTML = '';
    pg.el.appendChild(canvas);
    pg.rendered = true;
  } catch (e) {
    if (!st.closed) pg.el.textContent = '⚠️ Não foi possível desenhar a página ' + pg.num + '. Use Baixar para ver o arquivo.';
  } finally {
    pg.rendering = false;
  }
}

/* Vídeo do Drive/embutido: janela imediata, erro com tentar de novo. */
function openVideoPreview(name, loadBlob) {
  cleanupPdfPreview();
  const st = { name: name, blob: null, objectUrl: '', closed: false, pages: [] };
  pdfPreviewState = st;
  const wrap = document.createElement('div');
  const status = document.createElement('p');
  status.className = 'muted';
  status.textContent = '⏳ Buscando o vídeo…';
  wrap.appendChild(status);
  openModal('🎬 ' + name, wrap, true);
  const run = async (retry) => {
    status.textContent = '⏳ Buscando o vídeo…';
    try {
      st.blob = await loadBlob(!!retry);
      if (st.closed) return;
      st.objectUrl = URL.createObjectURL(st.blob);
      wrap.innerHTML = '';
      const video = document.createElement('video');
      video.className = 'video-preview';
      video.controls = true; video.playsInline = true; video.src = st.objectUrl;
      wrap.appendChild(video);
      const dl = document.createElement('button');
      dl.type = 'button'; dl.className = 'btn-primary btn-block';
      dl.textContent = '⬇ Baixar ' + name;
      dl.addEventListener('click', () => downloadFile(name, st.blob, st.blob.type));
      wrap.appendChild(dl);
    } catch (e) {
      if (st.closed) return;
      wrap.innerHTML = '';
      const text = document.createElement('p');
      text.textContent = '⚠️ ' + pdfOpenErrorMessage(e).replace(/PDF/g, 'vídeo');
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button'; retryBtn.className = 'btn-primary btn-block';
      retryBtn.textContent = '🔄 Reconectar e tentar de novo';
      retryBtn.addEventListener('click', () => run(true));
      wrap.append(text, retryBtn);
    }
  };
  run(false);
}

function openEmbeddedAttachment(holder, action) {
  let blob;
  try {
    blob = dataUrlToBlob(action.href);
  } catch (e) {
    toast('⚠️ Este anexo embutido está danificado e não dá para abrir. O restante da nota continua normal.');
    return;
  }
  if (action.isPdf) { openPdfPreview(action.name, async () => blob); return; }
  if (action.isVideo) { openVideoPreview(action.name, async () => blob); return; }
  downloadFile(action.name, blob, action.type || blob.type);
  toast('Anexo baixado: ' + action.name);
}

const _openDriveAttachment4 = openDriveAttachment;
openDriveAttachment = async function (el) {
  const ref = driveElementRef(el);
  const isPdf = isPdfNameType(ref.name, ref.type);
  const isVideo = /^video\//.test(ref.type || '') || ref.kind === 'video';
  if (!isPdf && !isVideo) return _openDriveAttachment4(el);
  const loadBlob = async (retry) => {
    if (retry) {
      /* Reconectar de verdade: pede a permissão de novo (toque da
       * pessoa) e busca sem usar cópia velha. */
      await getDriveAccessToken();
      return getDriveBlob(ref.id, { interactive: true, forceNetwork: true });
    }
    return getDriveBlob(ref.id, { interactive: true });
  };
  if (isPdf) openPdfPreview(ref.name, loadBlob);
  else openVideoPreview(ref.name, loadBlob);
};

/* ---------------- foto ajustável: girar, recortar, legenda, tamanho ---------------- */
async function photoBlobOf(img) {
  if (img.dataset.driveId) return getDriveBlob(img.dataset.driveId, { interactive: true });
  const src = img.getAttribute('src') || '';
  if (src.indexOf('data:') === 0) return dataUrlToBlob(src);
  const res = await fetch(src);
  if (!res.ok) throw new Error('fetch ' + res.status);
  return res.blob();
}
async function saveEditedPhoto(img, canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  if (!blob) throw new Error('canvas');
  const driveId = img.dataset.driveId;
  if (driveId && state.mode === 'cloud') {
    // Atualiza o MESMO arquivo no Drive, sem duplicar.
    try {
      const res = await driveFetch(
        'https://www.googleapis.com/upload/drive/v3/files/' + encodeURIComponent(driveId) +
        '?uploadType=media&fields=id,name,size,mimeType',
        { method: 'PATCH', headers: { 'Content-Type': 'image/jpeg' }, body: blob },
        { explain: false });
      if (res.ok) {
        const meta = await res.json().catch(() => ({}));
        if (meta.size) img.dataset.driveSize = String(meta.size);
        driveObjectUrls.delete(driveId);
        img.removeAttribute('src');
        img.removeAttribute('data-drive-loaded');
        await hydrateDriveFiles($('#note-editor'), { interactive: true });
        scheduleSave();
        return 'drive-same';
      }
    } catch (e) { /* cai para arquivo novo abaixo */ }
    const ref = await tryStoreDriveFile(blob, 'foto-editada-' + Date.now() + '.jpg',
      'image/jpeg', 'imagem', 'Guardando foto ajustada no seu Drive…');
    if (ref) {
      img.dataset.driveId = ref.id;
      img.dataset.driveName = ref.name;
      img.dataset.driveSize = String(ref.size || blob.size);
      img.dataset.driveType = 'image/jpeg';
      img.dataset.driveKind = 'imagem';
      img.removeAttribute('src');
      img.removeAttribute('data-drive-loaded');
      await hydrateDriveFiles($('#note-editor'), { interactive: true });
      scheduleSave();
      return 'drive-new';
    }
    throw new Error('drive');
  }
  img.src = canvas.toDataURL('image/jpeg', 0.88);
  scheduleSave();
  return 'embedded';
}
function openPhotoTools(img) {
  if (!img || !img.isConnected) return;
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Ajuste a foto. Girar e recortar regravam a foto no seu Google Drive ' +
    '(no mesmo arquivo, quando dá), sem duplicar.</p>';
  const row = document.createElement('div');
  row.className = 'app-dialog-actions';
  const transform = async (mode) => {
    try {
      const blob = await photoBlobOf(img);
      const bmp = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (mode === 'rotate') {
        canvas.width = bmp.height; canvas.height = bmp.width;
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
      } else { // recorte quadrado do centro
        const side = Math.min(bmp.width, bmp.height);
        canvas.width = side; canvas.height = side;
        ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, side, side);
      }
      await saveEditedPhoto(img, canvas);
      closeModal();
      toast(mode === 'rotate' ? 'Foto girada e guardada.' : 'Foto recortada e guardada.');
    } catch (e) {
      toast('Não foi possível ajustar esta foto agora. Confira a internet/Drive e tente de novo.');
    }
  };
  const mk = (label, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost app-dialog-btn'; b.textContent = label;
    b.addEventListener('click', fn);
    row.appendChild(b);
  };
  mk('↻ Girar', () => transform('rotate'));
  mk('✂️ Recortar quadrado', () => transform('crop'));
  wrap.appendChild(row);
  const sizeRow = document.createElement('div');
  sizeRow.className = 'app-dialog-actions';
  [['Pequena', 'img-small'], ['Média', 'img-medium'], ['Grande', 'img-large']].forEach(([label, cls]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost app-dialog-btn'; b.textContent = label;
    b.addEventListener('click', () => {
      img.classList.remove('img-small', 'img-medium', 'img-large');
      img.classList.add(cls);
      scheduleSave();
      closeModal();
      toast('Foto em tamanho ' + label.toLowerCase() + '.');
    });
    sizeRow.appendChild(b);
  });
  wrap.appendChild(sizeRow);
  const capBtn = document.createElement('button');
  capBtn.type = 'button'; capBtn.className = 'btn-primary btn-block';
  capBtn.textContent = '✏️ Legenda da foto';
  capBtn.addEventListener('click', async () => {
    const holder = img.closest('p') || img.parentElement;
    let cap = holder && holder.nextElementSibling && holder.nextElementSibling.classList.contains('photo-caption')
      ? holder.nextElementSibling : null;
    const current = cap ? cap.textContent : (img.alt || '');
    const text = await appPrompt('Legenda da foto (deixe vazio para tirar):', current,
      { title: 'Legenda da foto', okText: 'Salvar legenda' });
    if (text === null) return;
    if (!text.trim()) {
      if (cap) cap.remove();
      img.alt = '';
    } else {
      img.alt = text.trim();
      if (!cap) {
        cap = document.createElement('p');
        cap.className = 'photo-caption';
        holder.after(cap);
      }
      cap.textContent = text.trim();
    }
    scheduleSave();
    closeModal();
    toast('Legenda salva.');
  });
  wrap.appendChild(capBtn);
  openModal('🖼 Ajustar foto', wrap);
}

/* ---------------- exportar Word (.docx) no navegador ---------------- */
function xmlEsc(t) {
  return String(t || '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function docxRun(text, fmt) {
  const f = fmt || {};
  const props = (f.bold ? '<w:b/>' : '') + (f.italic ? '<w:i/>' : '') +
    (f.underline ? '<w:u w:val="single"/>' : '') + (f.strike ? '<w:strike/>' : '');
  return '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') +
    '<w:t xml:space="preserve">' + xmlEsc(text) + '</w:t></w:r>';
}
async function buildDocxBlob(note) {
  await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
  const html = await resolveDriveHtml(cleanEditorHtml($('#note-editor')));
  const div = document.createElement('div');
  div.innerHTML = sanitizeHtml(html);
  const images = []; // {name, data, ext, w, h}
  let body = '';
  let warned = false;
  const para = (inner, style) =>
    '<w:p>' + (style ? '<w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' : '') + inner + '</w:p>';
  const runsOf = (node, fmt) => {
    let out = '';
    node.childNodes.forEach((child) => {
      if (child.nodeType === 3) { out += docxRun(child.textContent, fmt); return; }
      if (child.nodeType !== 1) return;
      const tag = child.tagName;
      const next = Object.assign({}, fmt);
      if (tag === 'B' || tag === 'STRONG') next.bold = true;
      if (tag === 'I' || tag === 'EM') next.italic = true;
      if (tag === 'U') next.underline = true;
      if (tag === 'S' || tag === 'STRIKE') next.strike = true;
      if (tag === 'BR') { out += '<w:r><w:br/></w:r>'; return; }
      if (tag === 'IMG') {
        const src = child.getAttribute('src') || '';
        const m = src.match(/^data:image\/(png|jpeg|jpg|gif);base64,(.+)$/);
        if (m) {
          const ext = m[1] === 'jpg' ? 'jpeg' : m[1];
          const name = 'image' + (images.length + 1) + '.' + ext;
          images.push({ name: name, data: m[2], ext: ext });
          const rid = 'rIdImg' + images.length;
          out += '<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
            '<wp:extent cx="4572000" cy="3429000"/>' +
            '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
            '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
            '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
            '<pic:nvPicPr><pic:cNvPr id="0" name="' + name + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
            '<pic:blipFill><a:blip r:embed="' + rid + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>' +
            '<a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
            '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="3429000"/></a:xfrm>' +
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>' +
            '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
        } else if (child.alt) out += docxRun('[Imagem: ' + child.alt + ']', fmt);
        return;
      }
      if (tag === 'AUDIO' || tag === 'VIDEO') {
        out += docxRun('[Arquivo de mídia guardado no Google Drive]', fmt);
        return;
      }
      out += runsOf(child, next);
    });
    return out;
  };
  const walkBlocks = (node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === 3) {
        if (child.textContent.trim()) body += para(docxRun(child.textContent, {}));
        return;
      }
      if (child.nodeType !== 1) return;
      const tag = child.tagName;
      if (/^H[1-4]$/.test(tag)) {
        body += para(runsOf(child, {}), 'Heading' + Math.min(3, parseInt(tag[1], 10)));
      } else if (tag === 'P' || tag === 'DIV' || tag === 'BLOCKQUOTE') {
        if (child.classList.contains('math-block') || child.dataset.katex) {
          warned = true;
          body += para(docxRun('Fórmula: ' + (child.dataset.katex || child.textContent), { italic: true }));
        } else if (child.querySelector('p, h1, h2, h3, ul, ol, table')) walkBlocks(child);
        else body += para(runsOf(child, {}));
      } else if (tag === 'UL' || tag === 'OL') {
        let idx = 0;
        child.querySelectorAll(':scope > li').forEach((li) => {
          idx++;
          const cb = li.querySelector('input[type="checkbox"]');
          const prefix = cb ? (cb.hasAttribute('checked') ? '☑ ' : '☐ ')
            : tag === 'OL' ? idx + '. ' : '• ';
          body += para(docxRun(prefix, {}) + runsOf(li, {}));
        });
      } else if (tag === 'TABLE') {
        body += '<w:tbl><w:tblPr><w:tblBorders>' +
          ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
            .map((b) => '<w:' + b + ' w:val="single" w:sz="6" w:color="999999"/>').join('') +
          '</w:tblBorders></w:tblPr>';
        child.querySelectorAll('tr').forEach((tr) => {
          body += '<w:tr>';
          tr.querySelectorAll('th, td').forEach((cell) => {
            body += '<w:tc>' + para(runsOf(cell, { bold: cell.tagName === 'TH' })) + '</w:tc>';
          });
          body += '</w:tr>';
        });
        body += '</w:tbl>' + para('');
      } else if (tag === 'PRE') {
        if (child.classList.contains('mermaid')) warned = true;
        child.textContent.split('\n').forEach((line) => {
          body += para(docxRun(line || ' ', {}));
        });
      } else if (tag === 'HR') {
        body += para(docxRun('— — —', {}));
      } else {
        body += para(runsOf(child, {}));
      }
    });
  };
  body += para(docxRun(note.title || 'Sem título', { bold: true }), 'Title');
  walkBlocks(div);
  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1134" w:bottom="1134" w:left="1134" w:right="1134"/></w:sectPr></w:body></w:document>';
  const stylesXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>' +
    '<w:rPr><w:sz w:val="24"/></w:rPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/>' +
    '<w:rPr><w:b/><w:sz w:val="44"/></w:rPr></w:style>' +
    [1, 2, 3].map((i) =>
      '<w:style w:type="paragraph" w:styleId="Heading' + i + '"><w:name w:val="heading ' + i + '"/>' +
      '<w:rPr><w:b/><w:sz w:val="' + (36 - i * 4) + '"/></w:rPr></w:style>').join('') +
    '</w:styles>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
    '<Default Extension="gif" ContentType="image/gif"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';
  const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    images.map((img, i) =>
      '<Relationship Id="rIdImg' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + img.name + '"/>').join('') +
    '</Relationships>';
  const zip = new window.JSZip();
  zip.file('[Content_Types].xml', contentTypes);
  zip.file('_rels/.rels', rels);
  zip.file('word/document.xml', documentXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/_rels/document.xml.rels', docRels);
  images.forEach((img) => zip.file('word/media/' + img.name, img.data, { base64: true }));
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
  return { blob: blob, warned: warned };
}
async function exportNoteDocx() {
  const n = currentNote();
  if (!n) return;
  if (n.isLocked) { toast('Nota com senha: desbloqueie antes de exportar para Word.'); return; }
  try {
    const made = await buildDocxBlob(n);
    downloadFile(noteFileName(n, '.docx'), made.blob,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    toast(made.warned
      ? '📄 Word baixado. Fórmula/diagrama viraram texto simples no arquivo.'
      : '📄 Word (.docx) baixado, com títulos, listas, tabelas e imagens.');
  } catch (e) {
    toast('Não foi possível gerar o Word agora (ele precisa de internet na primeira vez). Tente de novo conectado.');
  }
}
const _openExportMenu4 = openExportMenu;
openExportMenu = function () {
  _openExportMenu4();
  const body = $('#modal-body');
  if (!body) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn-ghost btn-block'; b.style.textAlign = 'left';
  b.textContent = '📄 Word (.docx)';
  b.addEventListener('click', () => { closeModal(); exportNoteDocx(); });
  body.insertBefore(b, body.firstChild);
};

/* ---------------- importar WhatsApp e Google Keep; retomar importação ---------------- */
function parseWhatsApp(text) {
  const lines = String(text || '').split(/\r?\n/);
  const reA = /^(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–]\s*([^:]{1,60}):\s?(.*)$/;
  const reB = /^\[(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?)\]\s*([^:]{1,60}):\s?(.*)$/;
  const days = [];
  let current = null;
  let matched = 0;
  lines.forEach((line) => {
    const m = line.match(reA) || line.match(reB);
    if (m) {
      matched++;
      if (!current || current.date !== m[1]) {
        current = { date: m[1], messages: [] };
        days.push(current);
      }
      current.messages.push({ time: m[2], who: m[3].trim(), text: m[4] });
    } else if (current && current.messages.length && line.trim()) {
      current.messages[current.messages.length - 1].text += '\n' + line;
    }
  });
  if (matched < 3) return null;
  const html = days.map((day) =>
    '<h2>' + esc(day.date) + '</h2>' +
    day.messages.map((msg) =>
      '<p><strong>' + esc(msg.time) + ' — ' + esc(msg.who) + ':</strong> ' +
      esc(msg.text).replace(/\n/g, '<br>') + '</p>').join('')
  ).join('');
  return { html: html, messages: matched, days: days.length };
}
function keepNoteToCandidate(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.isTrashed) return null;
  const hasText = typeof obj.textContent === 'string';
  const hasList = Array.isArray(obj.listContent);
  if (!hasText && !hasList && !obj.title) return null;
  let html = '';
  if (hasList) {
    html = '<ul class="checklist">' + obj.listContent.map((item) =>
      '<li><input type="checkbox"' + (item.isChecked ? ' checked="checked"' : '') + '><span>' +
      esc(item.text || '') + '</span></li>').join('') + '</ul>';
  } else {
    html = String(obj.textContent || '').split(/\n{2,}/)
      .map((p) => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('') || '<p></p>';
  }
  const tags = Array.isArray(obj.labels)
    ? obj.labels.map((l) => (l && l.name ? String(l.name).slice(0, 40) : '')).filter(Boolean)
    : [];
  const created = obj.createdTimestampUsec
    ? new Date(Math.floor(obj.createdTimestampUsec / 1000)).toISOString() : null;
  return {
    title: String(obj.title || 'Nota do Google Keep').slice(0, 140),
    contentHtml: html, contentText: plainTextOf(html),
    tags: tags, isPinned: !!obj.isPinned, isArchived: !!obj.isArchived,
    createdAt: created || undefined
  };
}
function importCandidates(candidates, sourceLabel) {
  const fingerprints = existingFingerprints();
  let added = 0, duplicated = 0;
  candidates.forEach((c) => {
    if (!c) return;
    if (fingerprints.has(noteFingerprint(c))) { duplicated++; return; }
    fingerprints.add(noteFingerprint(c));
    newNote(c);
    added++;
  });
  renderAll();
  let message = added + ' nota(s) importada(s) de ' + sourceLabel;
  if (duplicated) message += ', ' + duplicated + ' já existia(m) e não foi(ram) duplicada(s)';
  toast(message + '.');
  return added;
}
function importResumeKey(file) {
  return 'caderno-verde-import-' + file.name + '-' + file.size + '-' + (file.lastModified || 0);
}
function importResumeGet(file) {
  try { return parseInt(localStorage.getItem(importResumeKey(file)) || '0', 10) || 0; }
  catch (e) { return 0; }
}
function importResumeSet(file, offset, total) {
  try {
    if (offset >= total) localStorage.removeItem(importResumeKey(file));
    else localStorage.setItem(importResumeKey(file), String(offset));
  } catch (e) {}
}
const _importFile4 = importFile;
importFile = async function (file) {
  const name = (file.name || '').toLowerCase();
  try {
    // WhatsApp: .txt exportado da conversa.
    if (name.endsWith('.txt')) {
      const parsed = parseWhatsApp(await file.text());
      if (parsed) {
        const title = ('WhatsApp — ' + file.name.replace(/\.txt$/i, '')
          .replace(/^Conversa do WhatsApp com /i, '')).slice(0, 140);
        const candidate = {
          title: title, contentHtml: parsed.html,
          contentText: plainTextOf(parsed.html), tags: ['whatsapp']
        };
        if (existingFingerprints().has(noteFingerprint(candidate))) {
          toast('Esta conversa já está no seu caderno — nada foi duplicado.');
          return;
        }
        const note = newNote(candidate);
        renderAll();
        toast('💬 Conversa importada: ' + parsed.messages + ' mensagens em ' + parsed.days + ' dia(s).');
        openNote(note.id);
        return;
      }
    }
    // Google Keep: JSON do Takeout (um arquivo ou lista).
    if (name.endsWith('.json')) {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : [data];
      const candidates = list.map(keepNoteToCandidate).filter(Boolean);
      const looksKeep = candidates.length &&
        list.some((o) => o && ('textContent' in o || 'listContent' in o || 'isPinned' in o));
      if (looksKeep) {
        importCandidates(candidates, 'Google Keep');
        return;
      }
      importBackupJson(data);
      return;
    }
    // Evernote grande: anda em partes de 200, retomando de onde parou.
    if (name.endsWith('.enex') || name.endsWith('.xml')) {
      const data = parseEnex(await file.text(), file.name);
      const total = data.notes.length;
      let offset = importResumeGet(file);
      if (offset >= total) offset = 0;
      const batch = data.notes.slice(offset, offset + 200);
      const fingerprints = existingFingerprints();
      let added = 0, duplicated = 0;
      const fresh = batch.filter((n) => {
        if (fingerprints.has(noteFingerprint(n))) { duplicated++; return false; }
        fingerprints.add(noteFingerprint(n));
        return true;
      });
      if (fresh.length) {
        const existingNb = state.notebooks.find((nb) => norm(nb.name) === norm(data.notebooks[0].name));
        const nbId = existingNb ? existingNb.id : data.notebooks[0].id;
        if (!existingNb) {
          upsertNotebook(data.notebooks[0]);
          if (state.mode === 'cloud') saveDoc('notebooks', data.notebooks[0]);
        }
        fresh.forEach((n) => {
          n.notebookId = nbId;
          upsertNote(n);
          if (state.mode === 'cloud') saveDoc('notes', n);
          added++;
        });
      }
      importResumeSet(file, offset + 200, total);
      renderAll();
      let message = added + ' nota(s) importada(s) do Evernote';
      if (duplicated) message += ', ' + duplicated + ' já existia(m)';
      if (offset + 200 < total) {
        message += '. Faltam ' + (total - offset - 200) + ' nota(s): importe o mesmo arquivo de novo ' +
          'para continuar de onde parou, sem duplicar';
      }
      toast(message + '.');
      return;
    }
    // ZIP: Keep do Takeout ou notas em partes de 300 com retomada.
    if (name.endsWith('.zip')) {
      await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
      const zip = await window.JSZip.loadAsync(file);
      if (zip.file('backup.json')) return _importFile4(file);
      const jsonEntries = Object.values(zip.files)
        .filter((f) => !f.dir && /\.json$/i.test(f.name));
      const keepCandidates = [];
      for (const entry of jsonEntries.slice(0, 500)) {
        try {
          const obj = JSON.parse(await entry.async('string'));
          const c = keepNoteToCandidate(obj);
          if (c && ('textContent' in obj || 'listContent' in obj)) keepCandidates.push(c);
        } catch (e) { /* não é Keep */ }
      }
      if (keepCandidates.length) {
        importCandidates(keepCandidates, 'Google Keep');
        return;
      }
      const noteEntries = Object.values(zip.files)
        .filter((f) => !f.dir && /\.(md|markdown|txt|html|htm)$/i.test(f.name));
      const offset = importResumeGet(file);
      window.__cvImportOffset = offset >= noteEntries.length ? 0 : offset;
      try {
        await _importFile4(file);
      } finally {
        importResumeSet(file, window.__cvImportOffset + 300, noteEntries.length);
        window.__cvImportOffset = 0;
      }
      return;
    }
  } catch (e) {
    console.error(e);
    toast('Não foi possível importar este arquivo. Confira se ele é do WhatsApp (.txt), Google Keep (.json/.zip), Evernote (.enex) ou backup do Caderno Verde.');
    return;
  }
  return _importFile4(file);
};

/* Abrir .md/.txt direto pelo app instalado (file_handlers + launchQueue). */
function initLaunchQueue() {
  if (!('launchQueue' in window) || !window.launchQueue.setConsumer) return;
  try {
    window.launchQueue.setConsumer(async (params) => {
      if (!params || !params.files || !params.files.length) return;
      for (const handle of params.files) {
        try {
          const file = await handle.getFile();
          await importFile(file);
        } catch (e) { console.warn('Arquivo aberto pelo sistema:', e); }
      }
    });
  } catch (e) { /* navegador sem suporte: segue normal */ }
}

/* ---------------- ordenar cadernos e etiquetas (arrastar + setinhas) ---------------- */
function moveInList(list, index, delta) {
  const to = index + delta;
  if (to < 0 || to >= list.length) return list;
  const copy = list.slice();
  const item = copy.splice(index, 1)[0];
  copy.splice(to, 0, item);
  return copy;
}
function openOrderModal() {
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Arraste pela alça ⋮⋮ ou use as setinhas ▲▼ (funcionam no celular). ' +
    'A ordem fica salva e sincroniza. Subcadernos andam dentro do caderno pai; ' +
    'etiquetas com barra (casa/cozinha) continuam no grupo delas.</p>';
  const nbOrder = prefs.notebookOrder || [];
  const sortNb = (list) => list.slice().sort((a, b) =>
    ((nbOrder.indexOf(a.id) === -1 ? 9999 : nbOrder.indexOf(a.id)) -
     (nbOrder.indexOf(b.id) === -1 ? 9999 : nbOrder.indexOf(b.id))) ||
    a.name.localeCompare(b.name, 'pt-BR'));
  const saveNotebookOrder = (ids) => {
    const rest = state.notebooks.map((nb) => nb.id).filter((id) => !ids.includes(id));
    prefs.notebookOrder = ids.concat(rest);
    savePrefs();
    renderSidebar();
  };
  const section = (title) => {
    const h = document.createElement('h3');
    h.textContent = title;
    wrap.appendChild(h);
    const list = document.createElement('div');
    list.className = 'order-list';
    wrap.appendChild(list);
    return list;
  };
  const addRows = (listEl, items, labelOf, onReorder) => {
    listEl.innerHTML = '';
    items.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'order-row';
      row.draggable = true;
      row.innerHTML = '<span class="order-handle" aria-hidden="true">⋮⋮</span>' +
        '<span class="order-label">' + esc(labelOf(item)) + '</span>';
      const up = document.createElement('button');
      up.type = 'button'; up.className = 'btn-ghost btn-small'; up.textContent = '▲';
      up.setAttribute('aria-label', 'Subir ' + labelOf(item));
      up.disabled = index === 0;
      up.addEventListener('click', () => { onReorder(moveInList(items, index, -1)); });
      const down = document.createElement('button');
      down.type = 'button'; down.className = 'btn-ghost btn-small'; down.textContent = '▼';
      down.setAttribute('aria-label', 'Descer ' + labelOf(item));
      down.disabled = index === items.length - 1;
      down.addEventListener('click', () => { onReorder(moveInList(items, index, 1)); });
      row.appendChild(up); row.appendChild(down);
      row.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', String(index));
        e.dataTransfer.effectAllowed = 'move';
      });
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = parseInt(e.dataTransfer.getData('text/plain'), 10);
        if (!Number.isFinite(from) || from === index) return;
        const copy = items.slice();
        const moved = copy.splice(from, 1)[0];
        copy.splice(index, 0, moved);
        onReorder(copy);
      });
      listEl.appendChild(row);
    });
  };
  const roots = sortNb(state.notebooks.filter((nb) =>
    !nb.parentId || !state.notebooks.some((x) => x.id === nb.parentId)));
  const rootsList = section('📗 Cadernos');
  const drawRoots = (items) => addRows(rootsList, items,
    (nb) => (nb.icon || '📗') + ' ' + nb.name,
    (next) => { saveNotebookOrder(next.map((nb) => nb.id)); drawRoots(next); });
  drawRoots(roots);
  roots.forEach((root) => {
    const children = sortNb(state.notebooks.filter((nb) => nb.parentId === root.id));
    if (children.length < 2) return;
    const childList = section('↳ Subcadernos de ' + root.name);
    const drawChildren = (items) => addRows(childList, items,
      (nb) => (nb.icon || '📗') + ' ' + nb.name,
      (next) => {
        const current = (prefs.notebookOrder || []).filter((id) => !next.some((nb) => nb.id === id));
        prefs.notebookOrder = current.concat(next.map((nb) => nb.id));
        savePrefs(); renderSidebar();
        drawChildren(next);
      });
    drawChildren(children);
  });
  const tagOrder = prefs.tagOrder || [];
  const tags = allTags().filter((t) => !t.startsWith('kanban/')).sort((a, b) =>
    ((tagOrder.indexOf(a) === -1 ? 9999 : tagOrder.indexOf(a)) -
     (tagOrder.indexOf(b) === -1 ? 9999 : tagOrder.indexOf(b))) ||
    a.localeCompare(b, 'pt-BR'));
  const tagsList = section('🏷️ Etiquetas');
  const drawTags = (items) => addRows(tagsList, items, (t) => '#' + t, (next) => {
    prefs.tagOrder = next;
    savePrefs();
    renderSidebar();
    drawTags(next);
  });
  if (tags.length) drawTags(tags);
  else tagsList.innerHTML = '<p class="muted">Nenhuma etiqueta ainda.</p>';
  openModal('↕️ Ordenar cadernos e etiquetas', wrap, true);
}

/* ---------------- saúde dos arquivos do Drive ---------------- */
function driveRefsInNotes() {
  const refs = [];
  state.notes.forEach((n) => {
    if (n.isLocked) return;
    const div = document.createElement('div');
    div.innerHTML = n.contentHtml || '';
    div.querySelectorAll('[data-drive-id]').forEach((el) => {
      const ref = driveElementRef(el);
      if (ref.id && !refs.some((r) => r.id === ref.id && r.noteId === n.id)) {
        refs.push(Object.assign({ noteId: n.id, noteTitle: n.title || 'Sem título' }, ref));
      }
    });
  });
  return refs;
}
async function openDriveHealthModal() {
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Conferindo a pasta “Caderno Verde” do seu Google Drive…</p>' +
    '<p class="muted">O Caderno Verde só enxerga os arquivos que ele mesmo criou (permissão ' +
    'limitada do Google). Arquivo que você colocou na pasta na mão não aparece aqui — e está tudo bem.</p>';
  openModal('🩺 Saúde dos arquivos do Drive', wrap, true);
  if (state.mode !== 'cloud' || !auth || !auth.currentUser) {
    wrap.innerHTML = '<p>Entre com o Google para conferir os arquivos do Drive. ' +
      'No modo local, os arquivos pequenos ficam dentro das próprias notas.</p>';
    return;
  }
  try {
    const q = "appProperties has { key='cadernoVerde' and value='1' } and trashed = false";
    const url = 'https://www.googleapis.com/drive/v3/files?q=' + encodeURIComponent(q) +
      '&spaces=drive&pageSize=1000&fields=' +
      encodeURIComponent('files(id,name,size,mimeType,createdTime,appProperties)');
    const folderId = await ensureDriveFolder({ explain: false });
    const res = await driveFetch(url, { method: 'GET' }, {});
    if (!res.ok) throw await driveApiError(res, 'conferindo os arquivos');
    const data = await res.json();
    const files = Array.isArray(data.files) ? data.files : [];
    const totalBytes = files.reduce((sum, f) => sum + (parseInt(f.size, 10) || 0), 0);
    const byKind = {};
    files.forEach((f) => {
      const kind = (f.appProperties && f.appProperties.kind) || 'arquivo';
      byKind[kind] = (byKind[kind] || 0) + 1;
    });
    const kindLabel = { imagem: '🖼 fotos/desenhos', audio: '🎧 áudios', video: '🎬 vídeos', anexo: '📎 anexos', backup: '☁️ backups' };
    const refs = driveRefsInNotes();
    const fileIds = new Set(files.map((f) => f.id));
    const missing = refs.filter((r) => !fileIds.has(r.id));
    wrap.innerHTML =
      '<p>' + (folderId
        ? '✅ Conectado, com a pasta “Caderno Verde” pronta no seu Drive.'
        : '✅ Conectado. A pasta “Caderno Verde” não foi encontrada nem criada' +
          (driveFolderWarning ? ' (' + esc(driveErrorMessage(driveFolderWarning)) + ')' : '') +
          '; os arquivos vão para a raiz do seu Drive por enquanto.') + '</p>' +
      '<p>📁 <strong>' + files.length + ' arquivo(s)</strong> criados pelo Caderno Verde, ' +
      'ocupando <strong>' + esc(fmtBytes(totalBytes)) + '</strong> dos seus 15 GB gratuitos.</p>' +
      '<p class="muted">' + Object.keys(byKind).map((k) =>
        esc(kindLabel[k] || k) + ': ' + byKind[k]).join(' · ') + '</p>' +
      '<p class="muted">As notas apontam para ' + refs.length + ' arquivo(s). ' +
      'Só enxergamos arquivos criados pelo app; o resto do seu Drive não aparece aqui.</p>';
    if (!missing.length) {
      wrap.innerHTML += '<p>✅ Todas as referências das notas encontram o arquivo no Drive.</p>';
    }
    appendDriveOrphanCleanup(wrap, files, refs);
    const testAgainBtn = document.createElement('button');
    testAgainBtn.type = 'button'; testAgainBtn.className = 'btn-ghost';
    testAgainBtn.textContent = '🩺 Testar o Drive agora';
    testAgainBtn.addEventListener('click', () => { closeModal(); openDriveHealthModal(); });
    wrap.appendChild(testAgainBtn);
    if (!missing.length) return;
    const h = document.createElement('h3');
    h.textContent = '⚠️ ' + missing.length + ' referência(s) sem arquivo no Drive';
    wrap.appendChild(h);
    const intro = document.createElement('p');
    intro.className = 'muted';
    intro.textContent = 'Pode ser arquivo apagado no Drive ou de outra conta. Tente de novo ou tire a referência da nota (o texto continua).';
    wrap.appendChild(intro);
    missing.forEach((ref) => {
      const box = document.createElement('div');
      box.className = 'dup-pair';
      box.innerHTML = '<p>📄 <strong>' + esc(ref.name || 'arquivo') + '</strong> ' +
        '<span class="muted">na nota “' + esc(ref.noteTitle) + '”</span></p>';
      const row = document.createElement('div');
      row.className = 'app-dialog-actions';
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'btn-ghost'; retry.textContent = 'Tentar de novo';
      retry.addEventListener('click', () => { closeModal(); openNote(ref.noteId); });
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'btn-danger'; remove.textContent = 'Remover referência';
      remove.addEventListener('click', async () => {
        if (!(await appConfirm('Tirar a referência de “' + (ref.name || 'arquivo') + '” da nota “' +
          ref.noteTitle + '”? O texto da nota continua.',
          { title: 'Remover referência', okText: 'Remover', danger: true }))) return;
        const note = state.notes.find((n) => n.id === ref.noteId);
        if (!note) return;
        const div = document.createElement('div');
        div.innerHTML = note.contentHtml || '';
        div.querySelectorAll('[data-drive-id="' + ref.id + '"]').forEach((el) => {
          const holder = el.closest('p') || el;
          holder.remove();
        });
        const html = div.innerHTML;
        saveNotePatch({ ...note, contentHtml: html, contentText: plainTextOf(html), updatedAt: nowIso() });
        box.remove();
        renderAll();
        toast('Referência removida da nota.');
      });
      row.appendChild(retry); row.appendChild(remove);
      box.appendChild(row);
      wrap.appendChild(box);
    });
  } catch (e) {
    wrap.innerHTML = '<p>⚠️ Não foi possível conferir o Drive agora.</p>' +
      '<p class="muted">' + esc(driveErrorMessage(e)) + '</p>';
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button'; retryBtn.className = 'btn-primary';
    retryBtn.textContent = '🩺 Testar o Drive agora';
    retryBtn.addEventListener('click', () => { closeModal(); openDriveHealthModal(); });
    wrap.appendChild(retryBtn);
  }
}

/* ---------------- extras: janela flutuante, mapa mental, linha do tempo ---------------- */
async function openNotePip() {
  const n = currentNote();
  if (!n) { toast('Abra uma nota primeiro.'); return; }
  if (!window.documentPictureInPicture || !window.documentPictureInPicture.requestWindow) {
    toast('Este navegador não tem janela flutuante. No Chrome/Edge do computador ela funciona; no celular, use a nota em tela cheia.');
    return;
  }
  try {
    const pip = await window.documentPictureInPicture.requestWindow({ width: 420, height: 560 });
    const doc = pip.document;
    doc.title = n.title || 'Caderno Verde';
    const style = doc.createElement('style');
    style.textContent = 'body{font-family:system-ui,sans-serif;margin:0;padding:16px;line-height:1.6;color:#1c2b1e;background:#fff}' +
      'h1{font-size:20px}img,video{max-width:100%}audio{width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}';
    doc.head.appendChild(style);
    const h = doc.createElement('h1');
    h.textContent = n.title || 'Sem título';
    doc.body.appendChild(h);
    const div = doc.createElement('div');
    div.innerHTML = n.isLocked ? '<p>🔒 Nota com senha: desbloqueie no app para ver aqui.</p>'
      : sanitizeHtml(cleanEditorHtml($('#note-editor')));
    doc.body.appendChild(div);
    toast('🪟 Nota aberta em janela flutuante. Ela é só para leitura; edite na janela principal.');
  } catch (e) {
    toast('Não foi possível abrir a janela flutuante agora.');
  }
}
function openMindMap() {
  const n = currentNote();
  if (!n) { toast('Abra uma nota primeiro.'); return; }
  const div = document.createElement('div');
  div.innerHTML = n.isLocked ? '' : cleanEditorHtml($('#note-editor'));
  const heads = Array.from(div.querySelectorAll('h1, h2, h3'))
    .map((h) => ({ level: parseInt(h.tagName[1], 10), text: h.textContent.trim() }))
    .filter((h) => h.text);
  const wrap = document.createElement('div');
  if (!heads.length) {
    wrap.innerHTML = '<p>Esta nota ainda não tem títulos. Use Título grande (H1), Título (H2) e ' +
      'Subtítulo (H3) na barra de formatação e o mapa aparece aqui.</p>';
    openModal('🧠 Mapa mental da nota', wrap);
    return;
  }
  const tree = document.createElement('div');
  tree.className = 'mindmap';
  const center = document.createElement('div');
  center.className = 'mindmap-center';
  center.textContent = '📗 ' + (n.title || 'Sem título');
  tree.appendChild(center);
  heads.forEach((h) => {
    const item = document.createElement('div');
    item.className = 'mindmap-node level-' + h.level;
    item.style.marginLeft = ((h.level - 1) * 28) + 'px';
    item.textContent = (h.level === 1 ? '● ' : h.level === 2 ? '○ ' : '· ') + h.text;
    tree.appendChild(item);
  });
  wrap.appendChild(tree);
  openModal('🧠 Mapa mental da nota', wrap);
}
function openTimeline() {
  const notes = activeNotes().slice()
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const wrap = document.createElement('div');
  if (!notes.length) {
    wrap.innerHTML = '<p>Nenhuma nota ainda.</p>';
    openModal('🕰️ Linha do tempo', wrap);
    return;
  }
  let lastMonth = '';
  notes.slice(0, 200).forEach((n) => {
    const d = new Date(n.createdAt);
    const month = d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    if (month !== lastMonth) {
      lastMonth = month;
      const h = document.createElement('h3');
      h.className = 'timeline-month';
      h.textContent = month.charAt(0).toUpperCase() + month.slice(1);
      wrap.appendChild(h);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-ghost btn-block timeline-item';
    b.style.textAlign = 'left';
    b.textContent = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) +
      ' — ' + (n.title || 'Sem título');
    b.addEventListener('click', () => { closeModal(); openNote(n.id); });
    wrap.appendChild(b);
  });
  if (notes.length > 200) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Mostrando as 200 notas mais recentes de ' + notes.length + '.';
    wrap.appendChild(p);
  }
  openModal('🕰️ Linha do tempo das notas', wrap, true);
}
function translateSelection() {
  const sel = String(window.getSelection ? window.getSelection().toString() : '').trim();
  const n = currentNote();
  const text = sel || (n ? plainTextOf(cleanEditorHtml($('#note-editor'))).slice(0, 1500) : '');
  if (!text) { toast('Selecione um trecho da nota para traduzir.'); return; }
  window.open('https://translate.google.com/?sl=auto&tl=pt&op=translate&text=' +
    encodeURIComponent(text.slice(0, 1500)), '_blank', 'noopener');
  toast(sel ? '🌐 Abrindo o Google Tradutor com o trecho selecionado.'
    : '🌐 Nenhum trecho selecionado: mandei o começo da nota para o Google Tradutor.');
}
function openSocialCounters() {
  const n = currentNote();
  const text = n ? plainTextOf(cleanEditorHtml($('#note-editor'))) : '';
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Caracteres do texto da nota aberta, comparados com os limites das redes:</p>' +
    socialCounts(text).map((c) =>
      '<div class="modal-row"><span>' + esc(c.name) + '</span><strong class="' +
      (c.used > c.limit ? 'over-limit' : '') + '">' + c.used + ' / ' + c.limit +
      (c.used > c.limit ? ' ⚠️ passou' : '') + '</strong></div>').join('') +
    '<p class="muted">Total: ' + text.length + ' caracteres · ' +
    (text.trim() ? text.trim().split(/\s+/).length : 0) + ' palavras.</p>';
  openModal('🔢 Contadores para redes sociais', wrap);
}
const NOTE_BG_COLORS = ['', '#fef9c3', '#dcfce7', '#dbeafe', '#fce7f3', '#ffedd5', '#ede9fe', '#f1f5f9'];
function openNoteBgModal() {
  const n = currentNote();
  if (!n) { toast('Abra uma nota primeiro.'); return; }
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Escolha a cor de fundo desta nota. Ela sincroniza com a nota.</p>';
  const row = document.createElement('div');
  row.className = 'bg-color-row';
  NOTE_BG_COLORS.forEach((color) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bg-color-swatch' + ((n.bgColor || '') === color ? ' active' : '');
    b.style.background = color ? noteBgCss(color) : 'transparent';
    b.textContent = color ? '' : 'Sem cor';
    b.setAttribute('aria-label', color ? 'Fundo ' + color : 'Sem cor de fundo');
    b.addEventListener('click', () => {
      const fresh = currentNote();
      if (!fresh) return;
      saveNotePatch({ ...fresh, bgColor: color, updatedAt: nowIso() });
      applyNoteBg(color);
      closeModal();
      toast(color ? '🎨 Cor de fundo aplicada à nota.' : 'Cor de fundo removida.');
    });
    row.appendChild(b);
  });
  wrap.appendChild(row);
  openModal('🎨 Cor de fundo da nota', wrap);
}
function noteBgCss(color) {
  /* A cor escolhida entra diluída na superfície do tema: no tema escuro
   * ela vira um tom escuro da mesma cor, sem apagar o texto claro. */
  return 'color-mix(in srgb, ' + color + ' 28%, var(--surface-2))';
}
function applyNoteBg(color) {
  const ed = $('#note-editor');
  if (ed) ed.style.background = color ? noteBgCss(color) : '';
  const pane = $('#editor-pane');
  if (pane) pane.style.setProperty('--note-bg', color || 'transparent');
}
const _renderEditorExtras4 = renderEditorExtras;
renderEditorExtras = function (n) {
  _renderEditorExtras4(n);
  applyNoteBg(n ? n.bgColor : '');
  // Contador rápido de caracteres para redes no rodapé.
  const dates = $('#note-dates');
  if (dates && n) {
    const chars = ($('#note-editor').textContent || '').length;
    dates.title = 'X: ' + chars + '/280 · Instagram: ' + chars + '/2200';
  }
};

/* Contraste: cor de destaque clara demais ganha texto escuro por cima. */
const _applyPrefs4 = applyPrefs;
applyPrefs = function () {
  _applyPrefs4();
  const accent = prefs.accent || '';
  const m = String(accent).match(/^#([0-9a-f]{6})$/i);
  if (m) {
    const r = parseInt(m[1].slice(0, 2), 16) / 255;
    const g = parseInt(m[1].slice(2, 4), 16) / 255;
    const b = parseInt(m[1].slice(4, 6), 16) / 255;
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    document.documentElement.style.setProperty('--on-accent', lum > 0.6 ? '#1c2b1e' : '#ffffff');
    document.body.classList.toggle('accent-light', lum > 0.6);
  } else {
    document.documentElement.style.removeProperty('--on-accent');
    document.body.classList.remove('accent-light');
  }
};

/* ---------------- configurações da quarta leva ---------------- */
const _appendSettingsExtras4 = appendSettingsExtras;
appendSettingsExtras = function (wrap) {
  _appendSettingsExtras4(wrap);
  const s = state.settings;

  const backup = settingsSection('☁️ Backup quase automático e protegido');
  backup.innerHTML += '<p class="muted">Ao abrir o app, se o último backup tiver mais dias que o ' +
    'combinado, o Caderno Verde guarda uma cópia sozinho no seu Drive (se já estiver autorizado) ' +
    'ou mostra um aviso discreto de um toque — nunca uma janela de permissão surpresa. ' +
    'Ficam só as <strong>5 cópias mais recentes</strong> criadas pelo app; as antigas são apagadas. ' +
    'Estas escolhas sincronizam com a sua conta.</p>' +
    '<p class="muted">Último backup: ' + (s.lastBackupAt ? fmtDateTime(s.lastBackupAt) : 'nunca') + '</p>';
  const autoLabel = document.createElement('label');
  autoLabel.className = 'check-row';
  const autoCheck = document.createElement('input');
  autoCheck.type = 'checkbox';
  autoCheck.checked = s.autoBackupEnabled !== false;
  autoLabel.appendChild(autoCheck);
  autoLabel.appendChild(document.createTextNode(' Backup quase automático no Drive'));
  backup.appendChild(autoLabel);
  const daysLabel = document.createElement('label');
  daysLabel.innerHTML = 'Fazer backup a cada quantos dias?';
  const daysInput = document.createElement('input');
  daysInput.type = 'number'; daysInput.min = '1'; daysInput.max = '90';
  daysInput.value = s.autoBackupDays || 7;
  daysLabel.appendChild(daysInput);
  backup.appendChild(daysLabel);
  const encLabel = document.createElement('label');
  encLabel.className = 'check-row';
  const encCheck = document.createElement('input');
  encCheck.type = 'checkbox';
  encCheck.checked = !!s.backupEncrypted;
  encLabel.appendChild(encCheck);
  encLabel.appendChild(document.createTextNode(' Proteger o backup com senha (AES-GCM)'));
  backup.appendChild(encLabel);
  const encWarn = document.createElement('p');
  encWarn.className = 'muted';
  encWarn.innerHTML = '⚠️ Com senha, cada backup pede a senha e restaurar também. ' +
    '<strong>Esquecer a senha torna o backup inútil</strong> — ninguém consegue abrir.';
  backup.appendChild(encWarn);
  const saveBackupBtn = document.createElement('button');
  saveBackupBtn.type = 'button'; saveBackupBtn.className = 'btn-primary';
  saveBackupBtn.textContent = 'Salvar escolhas de backup';
  saveBackupBtn.addEventListener('click', () => {
    s.autoBackupEnabled = autoCheck.checked;
    const days = parseInt(daysInput.value, 10);
    s.autoBackupDays = Number.isFinite(days) ? Math.min(90, Math.max(1, days)) : 7;
    s.backupEncrypted = encCheck.checked;
    saveSettings();
    toast('Escolhas de backup salvas e sincronizadas.');
  });
  backup.appendChild(saveBackupBtn);
  wrap.appendChild(backup);

  const trash = settingsSection('🗑️ Lixeira automática (opcional)');
  trash.innerHTML += '<p class="muted">Desligada por padrão. Ligada, notas com mais de 30 dias na ' +
    'lixeira são apagadas para sempre ao abrir o app, com aviso de quantas foram. ' +
    'Ao ligar, há <strong>1 dia de carência</strong> antes da primeira limpeza.</p>';
  const trashLabel = document.createElement('label');
  trashLabel.className = 'check-row';
  const trashCheck = document.createElement('input');
  trashCheck.type = 'checkbox';
  trashCheck.checked = !!s.trashAutoDelete;
  trashLabel.appendChild(trashCheck);
  trashLabel.appendChild(document.createTextNode(' Apagar sozinho notas com mais de 30 dias na lixeira'));
  trashCheck.addEventListener('change', async () => {
    if (trashCheck.checked) {
      const ok = await appConfirm(
        'Ligar a lixeira automática?\n\nNotas com mais de 30 dias na lixeira serão apagadas para sempre ' +
        'ao abrir o app, com aviso. A primeira limpeza só acontece depois de 1 dia de carência.',
        { title: 'Lixeira automática', okText: 'Ligar' });
      if (!ok) { trashCheck.checked = false; return; }
      s.trashAutoDelete = true;
      s.trashAutoDeleteSince = nowIso();
    } else {
      s.trashAutoDelete = false;
    }
    saveSettings();
    toast(s.trashAutoDelete
      ? 'Lixeira automática ligada (primeira limpeza após 1 dia de carência).'
      : 'Lixeira automática desligada.');
  });
  trash.appendChild(trashLabel);
  wrap.appendChild(trash);

  const tools = settingsSection('🧰 Ferramentas');
  tools.innerHTML += '<p class="muted">Conferências e organização. Nada aqui apaga nota sem você mandar.</p>';
  [
    ['👯 Notas duplicadas ou parecidas', openDuplicatesModal],
    ['↕️ Ordenar cadernos e etiquetas', openOrderModal],
    ['🩺 Saúde dos arquivos do Drive', openDriveHealthModal],
    ['🕰️ Linha do tempo das notas', openTimeline]
  ].forEach(([label, fn]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-ghost btn-block'; b.style.textAlign = 'left';
    b.textContent = label;
    b.addEventListener('click', fn);
    tools.appendChild(b);
  });
  wrap.appendChild(tools);

  const shortcuts = settingsSection('⌨️ Atalhos de teclado');
  shortcuts.innerHTML += '<p class="muted">Escreva a combinação, ex.: Alt+N ou Ctrl+Shift+K. ' +
    'Vale neste aparelho e sincroniza com a sua conta.</p>';
  const shortcutLabels = {
    newNote: 'Nova nota', search: 'Buscar', palette: 'Paleta de comandos',
    find: 'Localizar na nota', save: 'Salvar agora'
  };
  const inputs = {};
  Object.keys(DEFAULT_SHORTCUTS).forEach((action) => {
    const label = document.createElement('label');
    label.textContent = shortcutLabels[action] + ' ';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = shortcutFor(action);
    input.setAttribute('aria-label', 'Atalho: ' + shortcutLabels[action]);
    inputs[action] = input;
    label.appendChild(input);
    shortcuts.appendChild(label);
  });
  const saveShortcuts = document.createElement('button');
  saveShortcuts.type = 'button'; saveShortcuts.className = 'btn-primary';
  saveShortcuts.textContent = 'Salvar atalhos';
  saveShortcuts.addEventListener('click', () => {
    prefs.shortcuts = prefs.shortcuts || {};
    Object.keys(inputs).forEach((action) => {
      const value = inputs[action].value.trim();
      if (value && parseShortcut(value).key) prefs.shortcuts[action] = value;
    });
    savePrefs();
    toast('Atalhos salvos.');
  });
  const resetShortcuts = document.createElement('button');
  resetShortcuts.type = 'button'; resetShortcuts.className = 'btn-ghost';
  resetShortcuts.textContent = 'Restaurar padrão';
  resetShortcuts.addEventListener('click', () => {
    prefs.shortcuts = {};
    savePrefs();
    Object.keys(inputs).forEach((action) => { inputs[action].value = DEFAULT_SHORTCUTS[action]; });
    toast('Atalhos restaurados para o padrão.');
  });
  shortcuts.appendChild(saveShortcuts);
  shortcuts.appendChild(resetShortcuts);
  wrap.appendChild(shortcuts);
};

/* ---------------- paleta: comandos da quarta leva ---------------- */
const _extraPaletteCommands4 = extraPaletteCommands;
extraPaletteCommands = function () {
  const commands = _extraPaletteCommands4();
  commands.push(
    { kind: 'Ação', label: '👯 Notas duplicadas ou parecidas', run: openDuplicatesModal },
    { kind: 'Ação', label: '↕️ Ordenar cadernos e etiquetas', run: openOrderModal },
    { kind: 'Ação', label: '🩺 Saúde dos arquivos do Drive', run: openDriveHealthModal },
    { kind: 'Ação', label: '🕰️ Linha do tempo das notas', run: openTimeline },
    { kind: 'Ação', label: '📄 Exportar nota em Word (.docx)', run: exportNoteDocx },
    { kind: 'Ação', label: '📅 Prazo/lembrete no Google Agenda', run: openInGoogleCalendar },
    { kind: 'Ação', label: '🪟 Nota em janela flutuante', run: openNotePip },
    { kind: 'Ação', label: '🧠 Mapa mental dos títulos', run: openMindMap },
    { kind: 'Ação', label: '🌐 Traduzir trecho selecionado', run: translateSelection },
    { kind: 'Ação', label: '🔢 Contadores para redes sociais', run: openSocialCounters },
    { kind: 'Ação', label: '🎨 Cor de fundo da nota', run: openNoteBgModal }
  );
  return commands;
};

/* ---------------- menu ⋯ da nota: itens novos ---------------- */
function initRound4Menu() {
  const menu = $('#menu-editor-more');
  if (menu && !menu.querySelector('[data-round4]')) {
    [
      ['📅 Google Agenda (prazo/lembrete)', openInGoogleCalendar],
      ['🪟 Janela flutuante', openNotePip],
      ['🧠 Mapa mental dos títulos', openMindMap],
      ['🌐 Traduzir trecho', translateSelection],
      ['🔢 Contadores p/ redes sociais', openSocialCounters],
      ['🎨 Cor de fundo da nota', openNoteBgModal]
    ].forEach(([label, fn]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dropdown-item';
      b.setAttribute('role', 'menuitem');
      b.dataset.round4 = '1';
      b.textContent = label;
      b.addEventListener('click', () => { closeOverlays(); fn(); });
      menu.appendChild(b);
    });
  }
  // Tocar numa foto abre os ajustes dela.
  const ed = $('#note-editor');
  if (ed && !ed.dataset.photoTools) {
    ed.dataset.photoTools = '1';
    ed.addEventListener('click', (e) => {
      const img = e.target.closest ? e.target.closest('img') : null;
      if (img && ed.contains(img) && !document.body.classList.contains('read-mode')) {
        openPhotoTools(img);
      }
    });
  }
}

/* ---------------- modo local: aviso antes de estourar a cota ---------------- */
let localQuotaWarned = false;
function checkLocalQuota() {
  if (window.CvStore && CvStore.usingIdb) return; // notas na gaveta maior
  if (state.mode !== 'local' || localQuotaWarned) return;
  try {
    let used = 0;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      used += (key.length + (localStorage.getItem(key) || '').length) * 2;
    }
    // localStorage costuma ter ~5 MB por site.
    if (used > 4 * 1024 * 1024) {
      localQuotaWarned = true;
      toast('⚠️ As notas deste aparelho estão quase no limite do navegador (' +
        fmtBytes(used) + '). Entre com o Google para sincronizar na nuvem ou exporte um backup ' +
        'nas configurações, para não perder nada.', 'Exportar backup', () => exportBackupZip(), 20000);
    }
  } catch (e) { /* sem acesso ao localStorage: segue */ }
}

/* ---------------- abertura do app: backup, lixeira, cota, launchQueue ---------------- */
const _enterApp4 = enterApp;
enterApp = function (user, mode) {
  _enterApp4(user, mode);
  setTimeout(() => {
    maybeAutoCleanTrash();
    maybeAutoBackup();
    checkLocalQuota();
  }, 2500);
};
function initRound4() {
  initRound4Menu();
  initLaunchQueue();
  applyPrefs();
}
document.addEventListener('DOMContentLoaded', initRound4);

/* ---------------- desempenho + conflito entre aparelhos ----------------
 * Sem mudar o formato dos dados: só redesenha menos, busca com índice
 * em memória e grava na nuvem apenas os campos que mudaram. */
function diffNoteFields(before, after) {
  const out = { id: after.id };
  Object.keys(after).forEach((key) => {
    if (key === 'id') return;
    if (JSON.stringify(before ? before[key] : undefined) !== JSON.stringify(after[key])) {
      out[key] = after[key];
    }
  });
  if (!out.updatedAt && after.updatedAt) out.updatedAt = after.updatedAt;
  return out;
}
let renderAllQueued = false;
function scheduleRenderAll() {
  if (renderAllQueued) return;
  renderAllQueued = true;
  const run = () => {
    renderAllQueued = false;
    // Digitando na nota aberta: atualiza barra lateral e lista sem
    // redesenhar o editor (não perde cursor nem texto).
    if (state.openNoteId && (editorState.dirty || editorHasFocus())) {
      renderSidebar();
      renderList();
      return;
    }
    renderAll();
  };
  if (window.requestAnimationFrame) requestAnimationFrame(run);
  else setTimeout(run, 16);
}
/* Índice de busca em memória: título/texto/etiquetas normalizados uma
 * vez por versão da nota, em vez de normalizar tudo a cada tecla. */
const searchIndex = new Map();
function searchEntry(n) {
  const key = [n.updatedAt, n.title, (n.tags || []).join(','),
    simpleHash((n.contentText || '') + '|' + (n.title || '')),
    n.isLocked ? '1' : '0'].join('|');
  const cached = searchIndex.get(n.id);
  if (cached && cached.key === key) return cached;
  const entry = {
    key: key,
    hay: norm(n.title + ' ' + (n.isLocked ? '' : (n.contentText || '')) + ' ' + (n.tags || []).join(' ')),
    tags: (n.tags || []).map((t) => norm(t))
  };
  if (searchIndex.size > 5000) searchIndex.clear();
  searchIndex.set(n.id, entry);
  return entry;
}
const _noteMatchesParsed4 = noteMatchesParsed;
noteMatchesParsed = function (n, parsed) {
  const entry = searchEntry(n);
  if (!parsed.words.every((w) => entry.hay.includes(w))) return false;
  if (parsed.tags.length &&
      !parsed.tags.every((t) => entry.tags.some((x) => x === t || x.startsWith(t + '/')))) return false;
  // O resto (caderno, tem:, prioridade, datas) reaproveita a regra original
  // sem as palavras/etiquetas já conferidas pelo índice.
  return _noteMatchesParsed4(n, {
    words: [], tags: [], notebooks: parsed.notebooks, has: parsed.has,
    phrases: parsed.phrases || [], negWords: parsed.negWords || [],
    negPhrases: parsed.negPhrases || [],
    priority: parsed.priority, before: parsed.before, after: parsed.after
  });
};

/* =====================================================================
 * QUINTA LEVA — correções da análise cuidadosa (2026-12-12)
 * Backup seguro, conflito que pausa, digital sem segredo guardado,
 * backup completo/conferido/restauração com prévia, excluir de verdade,
 * migração que não desiste, nota grande visível só neste aparelho,
 * versões com limite de tamanho, SW coerente, favorito do navegador e
 * barra de formatação acima do teclado. Sem remover função nenhuma.
 * ===================================================================== */
const NOTE_CLOUD_LIMIT_BYTES = 950000; // margem sob o limite de 1 MB do Firestore
const VERSIONS_LOCAL_MAX_BYTES = 400000;
const VERSIONS_CLOUD_MAX_BYTES = 800000;
function byteLengthOf(text) {
  const s = String(text || '');
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s).length;
  return unescape(encodeURIComponent(s)).length;
}
function noteByteSize(note) {
  try { return byteLengthOf(JSON.stringify(note || {})) + 200; } catch (e) { return 0; }
}
function simpleHash(text) {
  const s = String(text || '');
  let h1 = 0xdeadbeef ^ s.length;
  let h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
function trimVersionsBySize(list, maxBytes) {
  const out = [];
  let total = 0;
  (list || []).forEach((v) => {
    const size = byteLengthOf(JSON.stringify(v));
    if (total + size <= maxBytes) { out.push(v); total += size; }
  });
  return out;
}
let versionsTooBigWarned = false;
function warnVersionsTooBigOnce() {
  if (versionsTooBigWarned) return;
  versionsTooBigWarned = true;
  toast('⚠️ Esta nota é grande demais para guardar histórico de versões com segurança. ' +
    'A nota continua salvando normalmente; só o histórico dela fica pausado até ela diminuir.');
}
function splitTextByBytes(text, maxBytes) {
  const s = String(text || '');
  const parts = [];
  let start = 0;
  while (start < s.length) {
    let end = Math.min(s.length, start + maxBytes);
    while (end > start && byteLengthOf(s.slice(start, end)) > maxBytes) {
      end = start + Math.max(1, Math.floor((end - start) * 0.9));
    }
    if (end < s.length) {
      /* Corta em fronteira natural (linha, frase ou espaço), nunca no
       * meio de uma palavra se houver alternativa razoável. */
      const windowStart = start + Math.floor(maxBytes * 0.5);
      let cut = -1;
      ['\n', '. ', ' '].forEach((sep) => {
        if (cut !== -1) return;
        const i = s.lastIndexOf(sep, end);
        if (i > windowStart) cut = i + sep.length;
      });
      if (cut !== -1) end = cut;
    }
    parts.push(s.slice(start, end));
    start = end;
  }
  return parts.length ? parts : [''];
}
/* ---------- dividir nota grande SEM cortar bloco ----------
 * A versão anterior, diante de um bloco maior que o limite (ex.: um
 * parágrafo com vários anexos embutidos), dividia pelo TEXTO puro:
 * o HTML do anexo era destruído e o nome do arquivo saía cortado no
 * meio ("2023-", "07-07-0001 ("). Agora a divisão é por blocos:
 * anexo, imagem, áudio, vídeo, tabela e link de arquivo são
 * ATÔMICOS (ficam inteiros numa parte só, mesmo que sozinhos passem
 * do limite — essa parte fica "só neste aparelho" com aviso), e o
 * corte só acontece entre blocos/parágrafos. Funções puras de texto
 * (sem DOM), testáveis fora do navegador. */
const SPLIT_VOID_TAGS = { BR: 1, IMG: 1, INPUT: 1, HR: 1, META: 1, LINK: 1, SOURCE: 1, WBR: 1 };
function splitTopLevelSegments(html) {
  const s = String(html || '');
  const segments = [];
  const tagRe = /<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let depth = 0;
  let segStart = 0;
  let m;
  while ((m = tagRe.exec(s)) !== null) {
    if (m[1] === undefined) continue; // comentário
    const tag = m[1].toUpperCase();
    const isClose = m[0].charAt(1) === '/';
    const selfClose = m[3] === '/' || SPLIT_VOID_TAGS[tag];
    if (isClose) {
      if (depth > 0) depth--;
      if (depth === 0) {
        segments.push(s.slice(segStart, tagRe.lastIndex));
        segStart = tagRe.lastIndex;
      }
    } else if (selfClose) {
      if (depth === 0) {
        if (m.index > segStart) segments.push(s.slice(segStart, m.index));
        segments.push(m[0]);
        segStart = tagRe.lastIndex;
      }
    } else {
      if (depth === 0 && m.index > segStart) {
        segments.push(s.slice(segStart, m.index));
        segStart = m.index;
      }
      depth++;
    }
  }
  if (segStart < s.length) segments.push(s.slice(segStart));
  return segments.filter((seg) => seg.trim() !== '');
}
function splitSegmentParts(segment) {
  /* Devolve {tag, attrs, inner} se o segmento é um elemento único. */
  const m = String(segment).match(/^<([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)>([\s\S]*)<\/\1\s*>$/i);
  if (!m) return null;
  return { tag: m[1].toUpperCase(), attrs: m[2] || '', inner: m[3] };
}
function segmentIsAtomic(segment) {
  const s = String(segment).trim();
  const parts = splitSegmentParts(s);
  if (!parts) {
    /* Elemento solto (img, br) ou texto: atômico se é mídia/arquivo. */
    return /^<(img|audio|video|table|figure|pre)\b/i.test(s) ||
      /href="data:/i.test(s) || /src="data:/i.test(s) || /\bdata-drive-id=/i.test(s);
  }
  /* O próprio elemento é o anexo/mídia: inteiro, sem decompor. */
  if (/class="[^"]*\battachment\b/i.test(parts.attrs)) return true;
  if (/\bdata-drive-id=/i.test(parts.attrs)) return true;
  if (['TABLE', 'AUDIO', 'VIDEO', 'IMG', 'FIGURE', 'PRE'].includes(parts.tag)) return true;
  const children = splitTopLevelSegments(parts.inner);
  if (children.length <= 1) {
    return /href="data:/i.test(s) || /src="data:/i.test(s) ||
      /<(table|audio|video|img|figure)\b/i.test(parts.inner);
  }
  /* Contêiner com vários filhos (parágrafo com texto + anexos, div,
   * lista): decompõe nos filhos, cada anexo inteiro na sua parte. */
  return false;
}
function htmlTextOf(segment) {
  return String(segment)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}
function splitBlockIntoBlocks(segment, limit) {
  const seg = String(segment).trim();
  if (!seg) return [];
  if (byteLengthOf(seg) <= limit) return [seg];
  if (segmentIsAtomic(seg)) return [seg]; // inteiro, mesmo passando do limite
  const parts = splitSegmentParts(seg);
  if (!parts) {
    /* Texto puro gigante: divide em parágrafos por fronteira natural. */
    return splitTextByBytes(htmlTextOf(seg), Math.floor(limit * 0.8))
      .map((chunk) => '<p>' + esc(chunk).replace(/\n/g, '<br>') + '</p>');
  }
  const children = splitTopLevelSegments(parts.inner);
  const hasElementChild = children.some((c) => /^</.test(c.trim()));
  if (!hasElementChild) {
    /* Parágrafo/título/item só de texto: divide o texto e reembrulha
     * cada pedaço na mesma marca, sem cortar palavra nem nome. */
    const tag = parts.tag.toLowerCase();
    const attrs = parts.attrs.replace(/\sid="[^"]*"/i, '');
    return splitTextByBytes(htmlTextOf(parts.inner), Math.floor(limit * 0.8))
      .map((chunk) => '<' + tag + attrs + '>' +
        esc(chunk).replace(/\n/g, '<br>') + '</' + tag + '>');
  }
  /* Contêiner com filhos (ex.: parágrafo com texto + anexo + texto,
   * lista, div): decompõe nos filhos; cada filho atômico fica
   * inteiro, texto solto vira parágrafo, lista mantém a marca. */
  const blocks = [];
  children.forEach((child) => {
    const c = child.trim();
    if (!c) return;
    if (!/^</.test(c)) {
      splitTextByBytes(htmlTextOf(c), Math.floor(limit * 0.8)).forEach((chunk) => {
        if (chunk.trim()) blocks.push('<p>' + esc(chunk).replace(/\n/g, '<br>') + '</p>');
      });
      return;
    }
    splitBlockIntoBlocks(c, limit).forEach((b) => {
      if (parts.tag === 'UL' || parts.tag === 'OL') {
        const tag = parts.tag.toLowerCase();
        blocks.push('<' + tag + '>' + b + '</' + tag + '>');
      } else if (/^<a\b/i.test(b) && (/href="data:/i.test(b) || /\bdownload=/i.test(b))) {
        /* Link de arquivo solto (HTML antigo): vira bloco de anexo
         * clicável, inteiro, sem mutilar nome nem endereço. */
        blocks.push('<p class="attachment" contenteditable="false"><span>📎</span>' + b +
          '<span class="att-open-hint no-save">Toque para abrir</span></p>');
      } else {
        blocks.push(b);
      }
    });
  });
  return blocks.length ? blocks : [seg];
}
function splitHtmlByBytes(html, maxBytes) {
  const limit = maxBytes || 700000;
  const blocks = [];
  splitTopLevelSegments(html || '<p></p>').forEach((segment) => {
    splitBlockIntoBlocks(segment, limit).forEach((b) => blocks.push(b));
  });
  const parts = [];
  let current = '';
  blocks.forEach((block) => {
    if (current && byteLengthOf(current + block) > limit) {
      parts.push(current);
      current = block;
    } else {
      current += block;
    }
  });
  if (current) parts.push(current);
  return parts.length ? parts : ['<p></p>'];
}

/* ---------- nota grande demais: visível só neste aparelho ---------- */
const LOCAL_ONLY_KEY = 'caderno-verde-local-only-v1:';
function localOnlyStorageKey() {
  return LOCAL_ONLY_KEY + ((state.user && state.user.uid) || 'sem-login');
}
let localOnlyCache = null;
let localOnlyCacheKey = '';
function loadLocalOnlyNotes() {
  const key = localOnlyStorageKey();
  if (localOnlyCache && localOnlyCacheKey === key) return localOnlyCache;
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    localOnlyCache = Array.isArray(list) ? list : [];
  } catch (e) { localOnlyCache = []; }
  localOnlyCacheKey = key;
  return localOnlyCache;
}
function saveLocalOnlyNotes(list) {
  localOnlyCache = list;
  localOnlyCacheKey = localOnlyStorageKey();
  safeSetItem(localOnlyStorageKey(), JSON.stringify(list), 'as notas só deste aparelho');
}
function registerLocalOnlyNote(note) {
  if (!note || !note.id) return;
  const list = loadLocalOnlyNotes().filter((n) => n.id !== note.id);
  list.unshift(normalizeNote({ ...note, localOnly: true }));
  saveLocalOnlyNotes(list);
}
function unregisterLocalOnlyNote(noteId) {
  const list = loadLocalOnlyNotes();
  const next = list.filter((n) => n.id !== noteId);
  if (next.length !== list.length) saveLocalOnlyNotes(next);
}
function mergeLocalOnlyNotes() {
  if (state.mode !== 'cloud') return;
  loadLocalOnlyNotes().forEach((saved) => {
    const note = normalizeNote({ ...saved, localOnly: true });
    const i = state.notes.findIndex((n) => n.id === note.id);
    if (i >= 0) {
      // A cópia deste aparelho é a mais nova (a da nuvem não coube).
      if (state.notes[i].localOnly ||
          new Date(note.updatedAt) >= new Date(state.notes[i].updatedAt)) {
        state.notes[i] = note;
      }
    } else {
      state.notes.unshift(note);
    }
  });
}
const localOnlyWarned = new Set();
function markNoteLocalOnly(note, silent) {
  const patch = { ...note, localOnly: true, syncError: 'grande-demais' };
  upsertNote(patch);
  registerLocalOnlyNote(patch);
  if (!silent && !localOnlyWarned.has(note.id)) {
    localOnlyWarned.add(note.id);
    toast('⚠️ “' + (note.title || 'Sem título') + '” é grande demais para a nuvem (limite de 1 MB por nota). ' +
      'Arquivo dentro da nota pesa nela; no Google Drive, não. Ela fica visível só neste aparelho, ' +
      'com a marca “só neste aparelho” — não some ao recarregar. Mova os arquivos para o Drive ' +
      'nas configurações ou divida em partes.', 'Dividir em partes', () => splitNoteIntoParts(note.id), 20000);
  }
  return patch;
}
async function splitNoteIntoParts(noteId) {
  const n = state.notes.find((x) => x.id === noteId) || currentNote();
  if (!n) return;
  if (n.isLocked) {
    toast('Nota com senha: desbloqueie primeiro para dividir. Ou tire arquivos embutidos dela.');
    return;
  }
  const html = (state.openNoteId === n.id && $('#note-editor'))
    ? cleanEditorHtml($('#note-editor')) : (n.contentHtml || '');
  const parts = splitHtmlByBytes(html, 650000);
  const partBytes = parts.map((partHtml) => noteByteSize({
    title: n.title || '', contentHtml: partHtml, contentText: plainTextOf(partHtml), tags: n.tags || []
  }));
  const oversizeParts = partBytes.filter((b) => b > NOTE_CLOUD_LIMIT_BYTES).length;
  if (parts.length < 2) {
    toast('Não deu para dividir: um único bloco (anexo, foto ou tabela) já passa do limite sozinho e ' +
      'não pode ser cortado. Mova os arquivos embutidos para o seu Google Drive nas configurações ' +
      '(lá eles não pesam na nota) ou exporte a nota.', null, null, 12000);
    return;
  }
  const ok = await appConfirm(
    'Dividir “' + (n.title || 'Sem título') + '” em ' + parts.length + ' notas menores? ' +
    'Nenhum anexo, foto ou tabela é cortado: cada um fica inteiro numa parte. ' +
    (oversizeParts
      ? oversizeParts + ' parte(s) continua(m) grande(s) demais para a nuvem e fica(m) só neste aparelho, com marca na lista. '
      : 'As partes sincronizam na nuvem. ') +
    'A nota original vai para a lixeira (dá para desfazer por lá, e juntar as partes depois).',
    { title: 'Dividir nota grande', okText: 'Dividir em ' + parts.length + ' partes' });
  if (!ok) return;
  const created = parts.map((partHtml, i) => {
    const partLocalOnly = partBytes[i] > NOTE_CLOUD_LIMIT_BYTES;
    const note = newNote({
      title: ((n.title || 'Sem título') + ' (parte ' + (i + 1) + ' de ' + parts.length + ')').slice(0, 140),
      notebookId: n.notebookId,
      tags: [...(n.tags || [])],
      contentHtml: partHtml,
      contentText: plainTextOf(partHtml),
      priority: n.priority, dueDate: n.dueDate,
      localOnly: partLocalOnly, syncError: partLocalOnly ? 'grande-demais' : ''
    });
    if (partLocalOnly) registerLocalOnlyNote(note);
    return note;
  });
  saveNotePatch({ ...n, trashedAt: nowIso(), updatedAt: nowIso() });
  renderAll();
  toast(oversizeParts
    ? 'Nota dividida em ' + created.length + ' partes, sem cortar nenhum anexo. ' + oversizeParts +
      ' parte(s) ficou(aram) só neste aparelho por continuar(em) grande(s) demais. A original está na lixeira.'
    : 'Nota dividida em ' + created.length + ' partes que sincronizam, sem cortar nenhum anexo. A original está na lixeira.',
    null, null, 10000);
  if (created[0]) openNote(created[0].id);
}
/* Escolha quando uma importação traz nota acima do limite da nuvem. */
function chooseOversizeAction(oversize) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.innerHTML = '<p>⚠️ <strong>' + oversize.length + ' nota(s)</strong> passa(m) do limite da nuvem ' +
      '(1 MB por nota):</p>' +
      oversize.slice(0, 8).map((n) => '<p class="dup-note">📄 <strong>' +
        esc(n.title || 'Sem título') + '</strong> <span class="muted">(' +
        esc(fmtBytes(noteByteSize(n))) + ')</span></p>').join('') +
      (oversize.length > 8 ? '<p class="muted">…e mais ' + (oversize.length - 8) + '.</p>' : '') +
      '<p class="muted">Dividir cria notas menores que sincronizam. Manter só neste aparelho ' +
      'deixa a nota visível aqui, com marca, sem sincronizar. Não importar descarta só essas.</p>';
    const row = document.createElement('div');
    row.className = 'app-dialog-actions';
    let done = false;
    const finish = (value) => { if (!done) { done = true; closeModal(); resolve(value); } };
    [['Dividir em partes', 'btn-primary', 'split'],
     ['Manter só neste aparelho', 'btn-ghost', 'local'],
     ['Não importar essas', 'btn-ghost', 'skip']].forEach(([label, cls, value]) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = cls; b.textContent = label;
      b.addEventListener('click', () => finish(value));
      row.appendChild(b);
    });
    wrap.appendChild(row);
    openModal('Nota grande demais para a nuvem', wrap, true);
    const check = setInterval(() => {
      if (!done && $('#modal-overlay').classList.contains('hidden')) {
        clearInterval(check);
        done = true;
        resolve('local'); // fechar sem escolher: nada se perde
      }
      if (done) clearInterval(check);
    }, 200);
  });
}
/* saveDoc com rede de segurança: nota acima do limite nunca é enviada
 * para falhar em silêncio — vira "só neste aparelho", visível e marcada. */
const _saveDoc5 = saveDoc;
saveDoc = async function (col, doc) {
  if (col === 'notes' && state.mode === 'cloud' && doc && doc.id) {
    const existing = state.notes.find((x) => x.id === doc.id);
    const full = existing ? { ...existing, ...doc } : doc;
    if (doc.localOnly || full.localOnly || noteByteSize(full) > NOTE_CLOUD_LIMIT_BYTES) {
      if (noteByteSize(full) > NOTE_CLOUD_LIMIT_BYTES || doc.localOnly) {
        markNoteLocalOnly(full);
        setSaveStatus('error');
        return;
      }
    }
    setSaveStatus('pending');
    userCollections().notes.doc(String(doc.id)).set(cleanDoc(doc), { merge: true })
      .then(() => {
        if (existing && existing.localOnly) unregisterLocalOnlyNote(doc.id);
        if (!state.pendingWrites) setSaveStatus('saved');
      })
      .catch((e) => {
        setSaveStatus('error');
        console.error('Erro ao salvar na nuvem:', e);
        if (e && e.code === 'invalid-argument') {
          markNoteLocalOnly(full);
          renderSidebar(); renderList();
        } else {
          toast('⚠️ Não foi possível salvar na nuvem agora. O texto continua neste aparelho e será enviado quando der.');
        }
      });
    return;
  }
  return _saveDoc5(col, doc);
};
const _renderAll5 = renderAll;
renderAll = function () {
  mergeLocalOnlyNotes();
  _renderAll5();
};
const _scheduleRenderAll5 = scheduleRenderAll;
scheduleRenderAll = function () {
  mergeLocalOnlyNotes();
  _scheduleRenderAll5();
};
const _noteListItem5 = noteListItem;
noteListItem = function (n, opts) {
  const li = _noteListItem5(n, opts);
  if (n && n.localOnly) {
    const badge = document.createElement('span');
    badge.className = 'local-only-badge';
    badge.textContent = '📱 só neste aparelho';
    badge.title = 'Grande demais para a nuvem: não sincroniza. Divida em partes para sincronizar.';
    // Dentro do texto do cartão, nunca como irmão flex do <li>:
    // como irmão, o selo empurrava a coluna da estrela/alfinete
    // para o meio do cartão.
    const main = li.querySelector('.note-item-main');
    (main || li).appendChild(badge);
  }
  return li;
};

/* ---------- conflito: pausa o autosave e guarda o lado não escolhido ---------- */
const _showConflictBanner5 = showConflictBanner;
showConflictBanner = function () {
  clearTimeout(state.saveTimer); // nada salva por cima enquanto espera a escolha
  _showConflictBanner5();
  setSaveStatus('error');
};
async function forceRecordVersion(note, label) {
  if (!note || !note.id) return;
  if (note.isLocked) {
    // Versão de nota com senha nunca guarda texto legível: vira cópia
    // criptografada separada (o conteúdo já vem criptografado).
    newNote({
      title: ((note.title || 'Sem título') + ' (' + (label || 'versão do conflito') + ')').slice(0, 140),
      notebookId: note.notebookId, tags: [...(note.tags || []), 'conflito'],
      contentHtml: note.contentHtml, contentText: '🔒 Nota protegida por senha',
      isLocked: true
    });
    return;
  }
  const entry = {
    id: uid(), savedAt: nowIso(),
    title: note.title || '', contentHtml: note.contentHtml || '',
    contentText: note.contentText || '', note: label || 'conflito entre aparelhos'
  };
  if (byteLengthOf(JSON.stringify(entry)) <= VERSIONS_LOCAL_MAX_BYTES) {
    const map = loadVersions();
    const list = Array.isArray(map[note.id]) ? map[note.id] : [];
    list.unshift(entry);
    map[note.id] = trimVersionsBySize(list.slice(0, 5), VERSIONS_LOCAL_MAX_BYTES);
    saveVersions(map);
  }
  if (state.mode === 'cloud' && db && state.user) {
    try {
      const ref = db.collection('users').doc(state.user.uid).collection('versions').doc(note.id);
      const doc = await ref.get();
      const list = doc.exists && Array.isArray(doc.data().list) ? doc.data().list : [];
      list.unshift(entry);
      await ref.set({
        list: trimVersionsBySize(list.slice(0, 10), VERSIONS_CLOUD_MAX_BYTES),
        updatedAt: nowIso()
      });
    } catch (e) { console.warn('Versão do conflito na nuvem:', e && e.code); }
  }
}
resolveConflict = async function (keepMine) {
  const incoming = editorState.conflict;
  if (!incoming) { hideConflictBanner(); return; }
  const mineTitle = $('#note-title') ? $('#note-title').value.trim() : '';
  const mineHtml = $('#note-editor') ? cleanEditorHtml($('#note-editor')) : '';
  editorState.conflict = null;
  hideConflictBanner();
  if (keepMine) {
    // A versão do outro aparelho fica guardada no histórico.
    await forceRecordVersion(incoming, 'versão do outro aparelho');
    editorState.baseUpdatedAt = incoming.updatedAt;
    editorState.dirty = true;
    await saveOpenNote();
    toast('Sua versão foi mantida e salva. A do outro aparelho ficou no histórico de versões.');
  } else {
    // A minha versão fica guardada antes de carregar a outra.
    const current = state.notes.find((x) => x.id === incoming.id);
    if (current && current.isLocked && notePasswords[incoming.id]) {
      try {
        const enc = await encryptHtml(mineHtml, notePasswords[incoming.id]);
        await forceRecordVersion({ ...current, title: mineTitle, contentHtml: enc }, 'minha versão do conflito');
      } catch (e) { /* sem cópia, mas a escolha do usuário vale */ }
    } else if (current) {
      await forceRecordVersion(
        { ...current, title: mineTitle, contentHtml: mineHtml, contentText: plainTextOf(mineHtml) },
        'minha versão do conflito');
    }
    const i = state.notes.findIndex((x) => x.id === incoming.id);
    if (i >= 0) state.notes[i] = incoming; else state.notes.unshift(incoming);
    editorState.dirty = false;
    editorState.baseUpdatedAt = incoming.updatedAt;
    clearDraft(incoming.id);
    delete decryptedCache[incoming.id];
    renderAll();
    toast('Versão do outro aparelho carregada. A sua ficou no histórico de versões.');
  }
};

/* ---------- histórico de versões na nuvem com limite de tamanho ---------- */
recordCloudVersion = function (note) {
  if (state.mode !== 'cloud' || !db || !state.user || !note || note.isLocked) return;
  clearTimeout(cloudVersionTimers[note.id]);
  cloudVersionTimers[note.id] = setTimeout(async () => {
    try {
      const entry = {
        id: uid(), savedAt: nowIso(), title: note.title || '',
        contentHtml: note.contentHtml || '', contentText: note.contentText || ''
      };
      if (byteLengthOf(JSON.stringify(entry)) > VERSIONS_CLOUD_MAX_BYTES) {
        warnVersionsTooBigOnce();
        return;
      }
      const ref = db.collection('users').doc(state.user.uid).collection('versions').doc(note.id);
      const doc = await ref.get();
      const list = doc.exists && Array.isArray(doc.data().list) ? doc.data().list : [];
      const last = list[0];
      if (last && last.contentHtml === note.contentHtml && last.title === note.title) return;
      if (last && (Date.now() - new Date(last.savedAt).getTime()) < 5 * 60 * 1000) return;
      list.unshift(entry);
      await ref.set({
        list: trimVersionsBySize(list.slice(0, 10), VERSIONS_CLOUD_MAX_BYTES),
        updatedAt: nowIso()
      });
    } catch (e) {
      console.warn('Versão na nuvem indisponível:', e && e.code);
      if (e && e.code === 'invalid-argument') warnVersionsTooBigOnce();
    }
  }, 1500);
};

/* ---------- digital sem segredo guardado (só PRF, só em memória) ---------- */
let prfSecretMemory = null; // nunca vai para o armazenamento
function migrateLegacyBiometricSecret() {
  const data = webAuthnData();
  if (!data || !data.deviceSecret) return false;
  const hadRemembered = !!(data.notePasswords && Object.keys(data.notePasswords).length);
  delete data.deviceSecret;
  if (!data.prf) {
    // Sem PRF, as senhas lembradas eram abertas pelo segredo guardado:
    // apaga os dois. A digital continua destravando o PIN.
    data.notePasswords = {};
    saveWebAuthnData(data);
    if (hadRemembered) {
      setTimeout(() => toast('🔐 Segurança reforçada: apaguei as senhas de nota lembradas neste aparelho, ' +
        'porque aqui a digital não oferece a proteção reforçada. Você digita a senha da nota quando precisar; ' +
        'as notas com senha continuam criptografadas como antes.', null, null, 14000), 1200);
    }
  } else {
    // Com PRF, as senhas lembradas continuam: só o segredo guardado sai.
    saveWebAuthnData(data);
  }
  return true;
}
registerBiometric = async function () {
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
        timeout: 60000,
        extensions: { prf: {} }
      }
    });
    const data = webAuthnData() || {};
    data.credentialId = b64encode(new Uint8Array(cred.rawId));
    data.disabled = false;
    data.bioStateAt = Date.now();
    delete data.deviceSecret; // segredo nunca fica guardado
    const ext = cred.getClientExtensionResults ? cred.getClientExtensionResults() : {};
    data.prf = false;
    delete data.prfSalt;
    if (ext.prf && ext.prf.enabled) {
      data.prfSalt = b64encode(crypto.getRandomValues(new Uint8Array(32)));
      const secret = await prfSecret(data.credentialId, data.prfSalt);
      if (secret) {
        data.prf = true;
        prfSecretMemory = secret;
        data.notePasswords = {}; // segredo novo: lembradas antigas não abrem mais
      } else {
        delete data.prfSalt;
      }
    }
    if (!data.prf) data.notePasswords = {};
    saveWebAuthnData(data);
    publishDeviceState(true);
    toast(data.prf
      ? 'Digital/rosto ativado com proteção reforçada: o segredo nasce da sua digital e não fica guardado.'
      : 'Digital/rosto ativado para destravar o PIN. Neste aparelho o navegador não oferece a proteção ' +
        'reforçada, então senhas de nota não ficam lembradas aqui — você digita a senha quando precisar.');
    refreshBiometricButtons();
    return true;
  } catch (e) {
    toast('Não foi possível ativar a digital/rosto neste aparelho.');
    return false;
  }
};
verifyBiometric = async function () {
  const data = webAuthnData();
  if (!data || !data.credentialId || data.disabled) return false;
  if (data.prf && data.prfSalt) {
    const secret = await prfSecret(data.credentialId, data.prfSalt);
    if (!secret) return false;
    prfSecretMemory = secret; // só em memória, enquanto o app está aberto
    return true;
  }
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
};
rememberNotePassword = async function (noteId, password) {
  const data = webAuthnData();
  if (!data || !data.credentialId) return;
  if (!data.prf || !data.prfSalt) {
    // Sem PRF não existe lembrar protegido de verdade: não guarda nada.
    return;
  }
  try {
    const secret = prfSecretMemory || await prfSecret(data.credentialId, data.prfSalt);
    if (!secret) return;
    prfSecretMemory = secret;
    const enc = await encryptHtml(password, secret);
    data.notePasswords = data.notePasswords || {};
    data.notePasswords[noteId] = enc;
    delete data.deviceSecret;
    saveWebAuthnData(data);
  } catch (e) {}
};
recallNotePassword = async function (noteId) {
  const data = webAuthnData();
  if (!data || !data.notePasswords || !data.notePasswords[noteId]) return null;
  if (!data.prf || !data.prfSalt) return null;
  try {
    const secret = prfSecretMemory || await prfSecret(data.credentialId, data.prfSalt);
    if (!secret) return null;
    prfSecretMemory = secret;
    return await decryptHtml(data.notePasswords[noteId], secret);
  } catch (e) { return null; }
};
const _refreshBiometricButtons5 = refreshBiometricButtons;
refreshBiometricButtons = async function () {
  await _refreshBiometricButtons5();
  const data = webAuthnData();
  const noteBtn = $('#btn-unlock-biometric');
  // Botão de desbloquear nota com digital só onde há proteção reforçada.
  if (noteBtn && !(data && data.prf)) noteBtn.classList.add('hidden');
};
function forgetRememberedPassword(noteId) {
  const data = webAuthnData();
  if (data && data.notePasswords && data.notePasswords[noteId]) {
    delete data.notePasswords[noteId];
    saveWebAuthnData(data);
  }
  delete notePasswords[noteId];
  delete decryptedCache[noteId];
}

/* ---------- excluir para sempre de verdade (versões, Drive, senha) ---------- */
function driveRefsOfNote(note) {
  if (!note || note.isLocked) return [];
  const div = document.createElement('div');
  div.innerHTML = note.contentHtml || '';
  const ids = [];
  div.querySelectorAll('[data-drive-id]').forEach((el) => {
    const id = el.dataset.driveId;
    if (id && !ids.includes(id)) ids.push(id);
  });
  return ids;
}
const PENDING_DRIVE_DELETES_KEY = 'caderno-verde-pending-drive-deletes-v1';
function pendingDriveDeletes() {
  try {
    const list = JSON.parse(localStorage.getItem(PENDING_DRIVE_DELETES_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) { return []; }
}
function queueDriveDelete(id) {
  const list = pendingDriveDeletes();
  if (!list.includes(id)) {
    list.push(id);
    safeSetItem(PENDING_DRIVE_DELETES_KEY, JSON.stringify(list), 'as exclusões pendentes do Drive');
  }
}
async function deleteDriveFileById(id) {
  const res = await driveFetch(
    'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id),
    { method: 'DELETE' }, { explain: false });
  return res.ok || res.status === 404;
}
async function processPendingDriveDeletes() {
  const list = pendingDriveDeletes();
  if (!list.length || state.mode !== 'cloud' || !driveTokenValid()) return 0;
  const remaining = [];
  let done = 0;
  for (const id of list) {
    try {
      if (await deleteDriveFileById(id)) done++;
      else remaining.push(id);
    } catch (e) { remaining.push(id); }
  }
  safeSetItem(PENDING_DRIVE_DELETES_KEY, JSON.stringify(remaining), 'as exclusões pendentes do Drive');
  if (done) toast('☁️ ' + done + ' arquivo(s) pendente(s) apagado(s) do seu Google Drive.');
  return done;
}
async function purgeNoteEverywhere(note) {
  const result = { driveDeleted: 0, drivePending: 0, lockedRefsUnknown: !!(note && note.isLocked) };
  if (!note) return result;
  deleteLocalVersions(note.id);
  deleteCloudVersions(note.id);
  forgetRememberedPassword(note.id);
  unregisterLocalOnlyNote(note.id);
  clearDraft(note.id);
  const refs = driveRefsOfNote(note);
  for (const id of refs) {
    // Arquivo ainda usado por outra nota não é apagado.
    const shared = state.notes.some((other) =>
      other.id !== note.id && driveRefsOfNote(other).includes(id));
    if (shared) continue;
    if (state.mode === 'cloud' && driveTokenValid()) {
      try {
        if (await deleteDriveFileById(id)) result.driveDeleted++;
        else { queueDriveDelete(id); result.drivePending++; }
      } catch (e) { queueDriveDelete(id); result.drivePending++; }
    } else if (state.mode === 'cloud') {
      queueDriveDelete(id);
      result.drivePending++;
    }
    if ('caches' in window) {
      try {
        const cache = await caches.open(DRIVE_CACHE_NAME);
        await cache.delete(driveCacheKey(id));
      } catch (e) {}
    }
  }
  return result;
}
function purgeSummaryText(result) {
  let text = '';
  if (result.driveDeleted) text += ' ' + result.driveDeleted + ' arquivo(s) apagado(s) do Drive.';
  if (result.drivePending) {
    text += ' ' + result.drivePending + ' arquivo(s) do Drive serão apagados quando o Drive ' +
      'estiver conectado (confira em Configurações → Saúde dos arquivos do Drive).';
  }
  if (result.lockedRefsUnknown) {
    text += ' Como a nota tinha senha, arquivos dela no Drive podem ter ficado: ' +
      'limpe os órfãos em Configurações → Saúde dos arquivos do Drive.';
  }
  return text;
}
deleteForever = async function (n) {
  if (!(await appConfirm(
    'Excluir esta nota para sempre? Não dá para desfazer.\n\n' +
    'Também apago o histórico de versões dela, a senha lembrada neste aparelho ' +
    'e os arquivos dela no seu Google Drive (os que nenhuma outra nota usa).',
    { title: 'Excluir para sempre', okText: 'Excluir para sempre', danger: true }))) return;
  const result = await purgeNoteEverywhere(n);
  state.notes = state.notes.filter((x) => x.id !== n.id);
  if (state.mode === 'cloud' && !n.localOnly) deleteDoc('notes', n.id);
  else if (state.mode === 'local') persist();
  if (state.openNoteId === n.id) state.openNoteId = null;
  renderAll();
  toast('Nota excluída para sempre, com versões e senha lembrada.' + purgeSummaryText(result));
};
async function purgeNotesForever(notes) {
  const total = { driveDeleted: 0, drivePending: 0, lockedRefsUnknown: false };
  for (const n of notes) {
    const r = await purgeNoteEverywhere(n);
    total.driveDeleted += r.driveDeleted;
    total.drivePending += r.drivePending;
    total.lockedRefsUnknown = total.lockedRefsUnknown || r.lockedRefsUnknown;
  }
  const ids = new Set(notes.map((n) => n.id));
  notes.forEach((n) => {
    if (state.mode === 'cloud' && !n.localOnly) deleteDoc('notes', n.id);
  });
  state.notes = state.notes.filter((n) => !ids.has(n.id));
  if (state.mode === 'local') persist();
  if (ids.has(state.openNoteId)) state.openNoteId = null;
  return total;
}
async function emptyTrashForever() {
  const trashed = trashedNotes();
  if (!trashed.length) { toast('A lixeira já está vazia.'); return; }
  if (!(await appConfirm(
    'Esvaziar a lixeira? ' + trashed.length + ' nota(s) serão excluídas para sempre, ' +
    'com o histórico de versões, senhas lembradas e arquivos delas no Drive. Não dá para desfazer.',
    { title: 'Esvaziar a lixeira', okText: 'Esvaziar para sempre', danger: true }))) return;
  const result = await purgeNotesForever(trashed);
  renderAll();
  toast('Lixeira esvaziada para sempre.' + purgeSummaryText(result));
}
deleteOldTrash = async function () {
  const limit = Date.now() - 30 * 24 * 3600 * 1000;
  const old = trashedNotes().filter((n) => new Date(n.trashedAt).getTime() < limit);
  if (!old.length) { toast('Nenhuma nota com mais de 30 dias na lixeira.'); return; }
  if (!(await appConfirm(
    'Apagar para sempre ' + old.length + ' nota(s) com mais de 30 dias na lixeira, ' +
    'com versões, senhas lembradas e arquivos delas no Drive?',
    { title: 'Limpar a lixeira', okText: 'Apagar para sempre', danger: true }))) return;
  const result = await purgeNotesForever(old);
  renderAll();
  toast(old.length + ' nota(s) apagada(s) para sempre.' + purgeSummaryText(result));
};
/* Limpeza de órfãos na tela de saúde do Drive. */
function appendDriveOrphanCleanup(wrap, files, refs) {
  processPendingDriveDeletes();
  const referenced = new Set((refs || []).map((r) => r.id));
  const orphans = (files || []).filter((f) =>
    !(f.appProperties && f.appProperties.kind === 'backup') && !referenced.has(f.id));
  const pending = pendingDriveDeletes();
  const h = document.createElement('h3');
  h.textContent = '🧹 Arquivos órfãos no Drive';
  wrap.appendChild(h);
  const p = document.createElement('p');
  p.className = 'muted';
  if (!orphans.length && !pending.length) {
    p.textContent = '✅ Nenhum arquivo órfão: tudo que o app criou no Drive está ligado a uma nota ou é backup.';
    wrap.appendChild(p);
    return;
  }
  const orphanBytes = orphans.reduce((sum, f) => sum + (parseInt(f.size, 10) || 0), 0);
  p.textContent = orphans.length
    ? orphans.length + ' arquivo(s) criado(s) pelo app não estão ligados a nenhuma nota ' +
      '(' + fmtBytes(orphanBytes) + '). Costumam sobrar de notas excluídas ou de fotos trocadas. ' +
      'Backups nunca entram nesta limpeza.'
    : 'Nenhum órfão novo, mas há exclusões pendentes esperando o Drive conectar.';
  wrap.appendChild(p);
  if (pending.length) {
    const pp = document.createElement('p');
    pp.className = 'muted';
    pp.textContent = '⏳ ' + pending.length + ' exclusão(ões) pendente(s) de notas apagadas para sempre.';
    wrap.appendChild(pp);
  }
  if (!orphans.length) return;
  const list = document.createElement('div');
  list.innerHTML = orphans.slice(0, 30).map((f) =>
    '<p class="dup-note">📄 <strong>' + esc(f.name || 'arquivo') + '</strong> ' +
    '<span class="muted">(' + esc(fmtBytes(parseInt(f.size, 10) || 0)) + ')</span></p>').join('') +
    (orphans.length > 30 ? '<p class="muted">…e mais ' + (orphans.length - 30) + ' arquivo(s).</p>' : '');
  wrap.appendChild(list);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-danger';
  btn.textContent = 'Apagar os ' + orphans.length + ' arquivo(s) órfão(s) do Drive';
  btn.addEventListener('click', async () => {
    const ok = await appConfirm(
      'Apagar para sempre estes ' + orphans.length + ' arquivo(s) órfão(s) do seu Google Drive?\n\n' +
      orphans.slice(0, 10).map((f) => '• ' + (f.name || 'arquivo')).join('\n') +
      (orphans.length > 10 ? '\n• …e mais ' + (orphans.length - 10) : '') +
      '\n\nNenhuma nota aberta aponta para eles e backups não são tocados. ' +
      (state.notes.some((n) => n.isLocked)
        ? '⚠️ Você tem nota(s) com senha: arquivos ligados só a elas não aparecem como ligados aqui. ' +
          'Se alguma foto/áudio de nota com senha sumir depois, foi esta limpeza. '
        : '') +
      'Não dá para desfazer.',
      { title: 'Limpar arquivos órfãos', okText: 'Apagar órfãos', danger: true });
    if (!ok) return;
    btn.disabled = true;
    let deleted = 0;
    for (const f of orphans) {
      try { if (await deleteDriveFileById(f.id)) deleted++; } catch (e) {}
    }
    toast('🧹 ' + deleted + ' arquivo(s) órfão(s) apagado(s) do Drive.');
    closeModal();
    openDriveHealthModal();
  });
  wrap.appendChild(btn);
}

/* ---------- migração local: "agora não" adia, não cancela para sempre ---------- */
function migrationFlagKey() {
  return 'caderno-verde-migrated-' + (state.user ? state.user.uid : '');
}
function migrationFlag() {
  try {
    const raw = localStorage.getItem(migrationFlagKey());
    if (!raw) return {};
    if (raw === '1') return { done: true, migratedIds: [], declinedIds: [] };
    if (raw === 'later') return { legacyLater: true, migratedIds: [], declinedIds: null };
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) { return {}; }
}
function saveMigrationFlag(flag) {
  try { localStorage.setItem(migrationFlagKey(), JSON.stringify(flag)); } catch (e) {}
}
function localNotesPendingMigration() {
  const local = loadLocal();
  const flag = migrationFlag();
  const migrated = new Set(flag.migratedIds || []);
  const notes = (local.notes || []).filter((n) => !n.trashedAt && !migrated.has(n.id));
  return { local: local, notes: notes, flag: flag };
}
async function runLocalMigration(force) {
  if (state.mode !== 'cloud' || !state.user) {
    toast('Entre com o Google primeiro para trazer as notas deste aparelho para a nuvem.');
    return;
  }
  const pending = localNotesPendingMigration();
  const fingerprints = existingFingerprints();
  const fresh = pending.notes.filter((n) => !fingerprints.has(noteFingerprint(n)));
  if (!fresh.length) {
    if (force) toast('Nenhuma nota nova só neste aparelho para trazer. Está tudo na nuvem. 🎉');
    return;
  }
  if (!force) {
    const declined = pending.flag.declinedIds;
    if (Array.isArray(declined) && fresh.every((n) => declined.includes(n.id))) {
      return; // já disse "agora não" para estas; oferece quando surgirem novas
    }
    if (pending.flag.legacyLater) {
      // Veio da versão antiga ("nunca mais"): trata as atuais como adiadas
      // e só volta a oferecer quando aparecer nota local nova.
      saveMigrationFlag({
        migratedIds: pending.flag.migratedIds || [],
        declinedIds: fresh.map((n) => n.id),
        declinedAt: nowIso()
      });
      return;
    }
  }
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p>Você tem <strong>' + fresh.length + ' nota(s)</strong> salvas só neste aparelho ' +
    '(do uso sem login). Quer trazer essas notas para a sua nuvem, junto das outras?</p>' +
    '<p class="muted">Nada é apagado deste aparelho; as notas são copiadas. ' +
    'Se escolher “Agora não”, eu ofereço de novo quando surgirem notas locais novas — ' +
    'e dá para trazer quando quiser em Configurações.</p>';
  const yes = document.createElement('button');
  yes.type = 'button'; yes.className = 'btn-primary'; yes.textContent = 'Trazer para a nuvem';
  yes.addEventListener('click', () => {
    const nbIdMap = {};
    (pending.local.notebooks || []).forEach((nb) => {
      const existing = state.notebooks.find((x) => norm(x.name) === norm(nb.name));
      if (existing) { nbIdMap[nb.id] = existing.id; return; }
      const copy = { ...nb, id: uid(), parentId: null, updatedAt: nowIso() };
      nbIdMap[nb.id] = copy.id;
      upsertNotebook(copy); saveDoc('notebooks', copy);
    });
    let migrated = 0;
    const migratedIds = [...(pending.flag.migratedIds || [])];
    fresh.forEach((n) => {
      const copy = normalizeNote({
        ...n, id: uid(),
        notebookId: n.notebookId ? (nbIdMap[n.notebookId] || null) : null,
        updatedAt: nowIso()
      });
      upsertNote(copy); saveDoc('notes', copy);
      migratedIds.push(n.id);
      migrated++;
    });
    saveMigrationFlag({ migratedIds: migratedIds, declinedIds: [] });
    closeModal(); renderAll();
    toast(migrated + ' nota(s) trazida(s) para a nuvem. 🎉');
  });
  const no = document.createElement('button');
  no.type = 'button'; no.className = 'btn-ghost'; no.textContent = 'Agora não';
  no.addEventListener('click', () => {
    saveMigrationFlag({
      migratedIds: pending.flag.migratedIds || [],
      declinedIds: fresh.map((n) => n.id),
      declinedAt: nowIso()
    });
    closeModal();
    toast('Tudo bem. Ofereço de novo se surgirem notas novas neste aparelho; ' +
      'também dá para trazer em Configurações quando quiser.');
  });
  wrap.appendChild(yes); wrap.appendChild(no);
  openModal('📥 Notas deste aparelho', wrap);
}
maybeMigrateLocalNotes = function () { runLocalMigration(false); };

/* ---------- backup automático/lixeira só depois da 1ª sincronização ---------- */
function autoTasksReady() {
  return state.mode === 'local' || state.cloudLoaded;
}
let autoBackupDone5 = false;
maybeAutoBackup = async function () {
  if (autoBackupDone5) return;
  if (!autoTasksReady()) return; // espera a nuvem carregar; onFirstCloudLoad chama de novo
  if (state.mode !== 'cloud' || !state.user) return; // modo local não conta como feito
  autoBackupDone5 = true;
  if (state.settings.autoBackupEnabled === false) return;
  if (!backupDue(state.settings.lastBackupAt, state.settings.autoBackupDays || 7)) return;
  if (state.settings.backupEncrypted) { showBackupNotice(); return; }
  if (driveTokenValid()) {
    const ok = await runDriveBackup({ silent: true }).catch(() => false);
    if (ok) toast('☁️ Backup guardado no seu Drive às ' +
      new Date(state.settings.lastBackupAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ' ✓');
    else showBackupNotice(driveErrorMessage(lastBackupError));
  } else if (driveAuthorizedBefore()) {
    showBackupNotice();
  }
};
let trashAutoDone5 = false;
maybeAutoCleanTrash = async function () {
  if (trashAutoDone5) return;
  if (!autoTasksReady()) return; // tenta de novo quando as notas chegarem
  trashAutoDone5 = true;
  if (!state.settings.trashAutoDelete) return;
  const since = state.settings.trashAutoDeleteSince
    ? new Date(state.settings.trashAutoDeleteSince).getTime() : 0;
  if (Date.now() - since < 24 * 3600 * 1000) return; // carência de 1 dia ao ligar
  const old = trashAutoCandidates(state.notes);
  if (!old.length) return;
  const result = await purgeNotesForever(old);
  renderAll();
  toast('🗑️ Lixeira automática: ' + old.length + ' nota(s) com mais de 30 dias apagada(s) para sempre.' +
    purgeSummaryText(result));
};
const _onFirstCloudLoad5 = onFirstCloudLoad;
onFirstCloudLoad = function () {
  _onFirstCloudLoad5();
  mergeLocalOnlyNotes();
  maybeAutoCleanTrash();
  maybeAutoBackup();
  processPendingDriveDeletes();
};
/* Poda de backups antigos nunca apaga cópia boa por causa de carga parcial. */
function pruneGuardAllows(previousCount, currentCount) {
  if (!previousCount || previousCount < 10) return true;
  return currentCount >= previousCount * 0.5;
}
const _pruneDriveBackups5 = pruneDriveBackups;
pruneDriveBackups = async function (keep) {
  if (state.mode === 'cloud' && !state.cloudLoaded) return 0;
  const previous = state.settings.lastBackupNoteCount || 0;
  if (!pruneGuardAllows(previous, state.notes.length)) {
    toast('⚠️ Não apaguei backups antigos do Drive: o número de notas caiu muito ' +
      '(' + previous + ' → ' + state.notes.length + '). Confira se está tudo certo antes da próxima cópia.');
    return 0;
  }
  return _pruneDriveBackups5(keep);
};
const _runDriveBackup5 = runDriveBackup;
runDriveBackup = async function (opts) {
  const o = opts || {};
  if (state.mode === 'cloud' && !state.cloudLoaded) {
    lastBackupError = driveError('backup-loading',
      'As notas ainda estão carregando da nuvem. Espere alguns segundos e toque de novo.');
    if (!o.silent) toast('Aguarde as notas terminarem de carregar da nuvem e tente o backup de novo.');
    return false; // não marca "feito" nem adia o próximo
  }
  const previous = state.settings.lastBackupNoteCount || 0;
  if (previous > 0 && state.notes.length === 0) {
    if (!o.silent) {
      const ok = await appConfirm(
        'O caderno está vazio agora, mas o último backup tinha ' + previous + ' nota(s). ' +
        'Guardar um backup vazio mesmo assim? As cópias antigas do Drive NÃO serão apagadas.',
        { title: 'Backup vazio', okText: 'Guardar mesmo assim', danger: true });
      if (!ok) {
        lastBackupError = driveError('backup-cancelled',
          'Backup vazio cancelado por você. Nada foi guardado; as cópias antigas continuam no Drive.');
        return false;
      }
    } else {
      lastBackupError = driveError('backup-empty',
        'O caderno está vazio agora, então o backup automático não guardou nada por cima das cópias boas.');
      return false; // automático nunca guarda vazio por cima de caderno cheio
    }
  }
  const ok = await _runDriveBackup5(opts);
  if (ok) {
    state.settings.lastBackupNoteCount = state.notes.length;
    saveSettings();
  }
  return ok;
};
const _exportBackupZip5 = exportBackupZip;
exportBackupZip = async function () {
  if (state.mode === 'cloud' && !state.cloudLoaded) {
    toast('Aguarde as notas terminarem de carregar da nuvem e tente o backup de novo — ' +
      'assim a cópia não sai vazia ou pela metade.');
    return;
  }
  await _exportBackupZip5();
  state.settings.lastBackupNoteCount = state.notes.length;
  saveSettings();
};

/* ---------- backup com selo de integridade, prévia e restauração ---------- */
function backupChecksum(data) {
  return simpleHash(JSON.stringify({
    notes: (data && data.notes) || [],
    notebooks: (data && data.notebooks) || []
  }));
}
const _backupData5 = backupData;
backupData = function () {
  const data = _backupData5();
  data.version = 4;
  data.noteCount = state.notes.length;
  data.complete = false;
  data.driveFiles = [];
  data.checksum = backupChecksum(data);
  return data;
};
function validateBackupData(data) {
  const result = {
    ok: false, errors: [], notes: 0, notebooks: 0, locked: 0,
    exportedAt: null, complete: false, driveFiles: 0,
    oversize: [], checksumOk: null, encrypted: false
  };
  if (!data || typeof data !== 'object') {
    result.errors.push('O arquivo não é um backup reconhecível.');
    return result;
  }
  if (data.encryptedBackup) {
    result.encrypted = true;
    result.exportedAt = data.exportedAt || null;
    if (!data.payload) result.errors.push('Backup protegido sem o conteúdo criptografado.');
    result.ok = !result.errors.length;
    return result;
  }
  if (!Array.isArray(data.notes)) {
    result.errors.push('Não encontrei a lista de notas dentro do backup.');
    return result;
  }
  result.notes = data.notes.length;
  result.notebooks = Array.isArray(data.notebooks) ? data.notebooks.length : 0;
  result.exportedAt = data.exportedAt || null;
  result.complete = !!data.complete;
  result.driveFiles = Array.isArray(data.driveFiles) ? data.driveFiles.length : 0;
  data.notes.forEach((n, i) => {
    if (!n || typeof n !== 'object' || !n.id) {
      result.errors.push('Nota nº ' + (i + 1) + ' está danificada (sem identificação).');
      return;
    }
    if (n.isLocked || isEncryptedHtml(n.contentHtml)) result.locked++;
    if (noteByteSize(n) > NOTE_CLOUD_LIMIT_BYTES) {
      result.oversize.push({ id: n.id, title: n.title || 'Sem título', bytes: noteByteSize(n) });
    }
  });
  if (data.checksum) result.checksumOk = data.checksum === backupChecksum(data);
  result.ok = !result.errors.length && result.checksumOk !== false;
  return result;
}
function backupPreviewCounts(data) {
  let novas = 0, atualizar = 0, iguais = 0;
  (data.notes || []).forEach((n) => {
    const existing = state.notes.find((x) => x.id === n.id);
    if (!existing) novas++;
    else if (new Date(existing.updatedAt) >= new Date(n.updatedAt || 0)) iguais++;
    else atualizar++;
  });
  const cadernosNovos = (data.notebooks || [])
    .filter((nb) => !state.notebooks.some((x) => x.id === nb.id)).length;
  return { novas: novas, atualizar: atualizar, iguais: iguais, cadernosNovos: cadernosNovos };
}
function previewRestoreChoice(data, validation) {
  return new Promise((resolve) => {
    const counts = backupPreviewCounts(data);
    const wrap = document.createElement('div');
    wrap.innerHTML =
      '<p>Confira antes de restaurar — <strong>nada foi mexido ainda</strong>.</p>' +
      '<p>📦 Backup de <strong>' + esc(validation.exportedAt ? fmtDateTime(validation.exportedAt) : 'data desconhecida') +
      '</strong> com <strong>' + validation.notes + ' nota(s)</strong> e ' + validation.notebooks + ' caderno(s)' +
      (validation.locked ? ', ' + validation.locked + ' com senha' : '') +
      (validation.complete
        ? ', <strong>completo</strong> (' + validation.driveFiles + ' arquivo(s) do Drive dentro do ZIP)'
        : ', sem os arquivos do Drive dentro (só as referências)') + '.</p>' +
      '<p>• ' + counts.novas + ' nota(s) nova(s) entram<br>' +
      '• ' + counts.atualizar + ' nota(s) existente(s) são atualizadas pela versão do backup<br>' +
      '• ' + counts.iguais + ' nota(s) já estão iguais ou mais novas aqui (juntando, elas ficam como estão)<br>' +
      '• ' + counts.cadernosNovos + ' caderno(s) novo(s)</p>' +
      (validation.oversize.length
        ? '<p>⚠️ ' + validation.oversize.length + ' nota(s) passa(m) do limite da nuvem e fica(m) ' +
          'visível(is) só neste aparelho, com marca: ' +
          validation.oversize.slice(0, 5).map((n) => '“' + esc(n.title) + '”').join(', ') + '.</p>'
        : '') +
      (validation.checksumOk === true
        ? '<p>✅ Selo de integridade confere: o arquivo não foi alterado.</p>'
        : validation.checksumOk === false
          ? '<p>⚠️ O selo de integridade NÃO confere: o arquivo pode estar danificado ou alterado.</p>'
          : '<p class="muted">Backup antigo, sem selo de integridade: confira os números acima.</p>');
    const settingsLabel = document.createElement('label');
    settingsLabel.className = 'check-row';
    const settingsCheck = document.createElement('input');
    settingsCheck.type = 'checkbox';
    settingsLabel.appendChild(settingsCheck);
    settingsLabel.appendChild(document.createTextNode(
      ' Também aplicar configurações e aparência guardadas no backup'));
    wrap.appendChild(settingsLabel);
    const row = document.createElement('div');
    row.className = 'app-dialog-actions';
    let done = false;
    const finish = (mode) => {
      if (!done) {
        done = true;
        closeModal();
        resolve(mode ? { mode: mode, applySettings: settingsCheck.checked } : null);
      }
    };
    const mergeBtn = document.createElement('button');
    mergeBtn.type = 'button'; mergeBtn.className = 'btn-primary';
    mergeBtn.textContent = 'Restaurar juntando (recomendado)';
    mergeBtn.addEventListener('click', () => finish('merge'));
    const replaceBtn = document.createElement('button');
    replaceBtn.type = 'button'; replaceBtn.className = 'btn-danger';
    replaceBtn.textContent = 'Substituir mesmo assim';
    replaceBtn.addEventListener('click', async () => {
      const ok = await appConfirm(
        'Substituir mesmo assim?\n\nTodas as notas do backup entram por cima das atuais, ' +
        'mesmo as que estão mais novas aqui. Use para desfazer uma nota estragada. ' +
        'Notas que só existem aqui e não estão no backup continuam existindo.',
        { title: 'Substituir pelo backup', okText: 'Substituir', danger: true });
      if (ok) finish('replace');
    });
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button'; cancelBtn.className = 'btn-ghost';
    cancelBtn.textContent = 'Cancelar';
    cancelBtn.addEventListener('click', () => finish(null));
    row.appendChild(cancelBtn); row.appendChild(replaceBtn); row.appendChild(mergeBtn);
    wrap.appendChild(row);
    openModal('📦 Restaurar backup', wrap, true);
    const check = setInterval(() => {
      if (!done && $('#modal-overlay').classList.contains('hidden')) {
        clearInterval(check);
        done = true;
        resolve(null);
      }
      if (done) clearInterval(check);
    }, 200);
  });
}
async function restoreDriveFilesFromZip(data, zip, password) {
  const manifest = Array.isArray(data.driveFiles) ? data.driveFiles : [];
  const idMap = {};
  let restored = 0, alreadyThere = 0, failed = 0;
  if (!manifest.length || !zip) return { idMap: idMap, restored: 0, alreadyThere: 0, failed: 0 };
  if (state.mode !== 'cloud') return { idMap: idMap, restored: 0, alreadyThere: 0, failed: manifest.length };
  try { await getDriveAccessToken(); } catch (e) {
    return { idMap: idMap, restored: 0, alreadyThere: 0, failed: manifest.length };
  }
  for (const file of manifest) {
    try {
      // Já existe no Drive com o mesmo id? Então a referência continua valendo.
      const head = await driveFetch(
        'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(file.id) + '?fields=id',
        { method: 'GET' }, { explain: false });
      if (head.ok) { alreadyThere++; continue; }
      const entry = zip.file(file.path);
      if (!entry) { failed++; continue; }
      let blob;
      if (file.encrypted) {
        const encText = await entry.async('string');
        const b64 = await decryptHtml(encText, password);
        blob = new Blob([base64ToBytes(b64)], { type: file.type || 'application/octet-stream' });
      } else {
        blob = await entry.async('blob');
        if (file.type && blob.type !== file.type) blob = new Blob([blob], { type: file.type });
      }
      const ref = await tryStoreDriveFile(blob, file.name || 'arquivo',
        file.type || blob.type, file.kind || 'anexo', 'Restaurando arquivo do backup…');
      if (ref && ref.id) {
        if (ref.id !== file.id) idMap[file.id] = ref.id;
        restored++;
      } else failed++;
    } catch (e) { failed++; }
  }
  return { idMap: idMap, restored: restored, alreadyThere: alreadyThere, failed: failed };
}
async function restoreBackupData(data, opts) {
  const o = opts || {};
  let password = o.password || null;
  if (data && data.encryptedBackup && data.payload) {
    password = await appPrompt('Este backup é protegido com senha. Digite a senha para restaurar:',
      '', { title: 'Backup protegido', okText: 'Conferir e restaurar', inputType: 'password' });
    if (!password) { toast('Restauração cancelada.'); return; }
    try {
      data = JSON.parse(await decryptHtml(data.payload, password));
    } catch (e) {
      toast('Senha errada ou backup danificado. Nada foi restaurado.');
      return;
    }
  }
  const validation = validateBackupData(data);
  if (!validation.ok) {
    toast('⚠️ Backup com problema: ' +
      (validation.errors[0] || 'o selo de integridade não confere') +
      ' Nada foi restaurado. Use “Conferir backup” nas configurações para ver os detalhes.');
    return;
  }
  const choice = await previewRestoreChoice(data, validation);
  if (!choice) { toast('Restauração cancelada. Nada foi mexido.'); return; }
  // Arquivos do Drive dentro do ZIP voltam antes das notas, para as
  // referências já apontarem para os arquivos certos.
  const driveResult = await restoreDriveFilesFromZip(data, o.zip, password);
  let added = 0, updated = 0, skipped = 0, localOnlyCount = 0;
  (data.notebooks || []).forEach((nb) => {
    const existing = state.notebooks.find((x) => x.id === nb.id);
    if (existing && choice.mode === 'merge') { skipped++; return; }
    upsertNotebook(nb);
    if (state.mode === 'cloud') saveDoc('notebooks', nb);
    added++;
  });
  (data.notes || []).forEach((raw) => {
    let n = { ...raw };
    Object.keys(driveResult.idMap).forEach((oldId) => {
      n.contentHtml = String(n.contentHtml || '').split(oldId).join(driveResult.idMap[oldId]);
    });
    const existing = state.notes.find((x) => x.id === n.id);
    if (existing && choice.mode === 'merge' &&
        new Date(existing.updatedAt) >= new Date(n.updatedAt || 0)) { skipped++; return; }
    const safe = isEncryptedHtml(n.contentHtml) ? n
      : { ...n, contentHtml: sanitizeHtml(n.contentHtml || '') };
    const oversize = noteByteSize(safe) > NOTE_CLOUD_LIMIT_BYTES;
    if (oversize) {
      safe.localOnly = true;
      safe.syncError = 'grande-demais';
      localOnlyCount++;
    } else {
      safe.localOnly = false;
      safe.syncError = '';
    }
    if (existing) { saveNotePatch(safe); updated++; }
    else {
      upsertNote(safe);
      if (state.mode === 'cloud' && !oversize) saveDoc('notes', safe);
      if (oversize) registerLocalOnlyNote(safe);
      added++;
    }
    if (oversize && existing) registerLocalOnlyNote(safe);
  });
  if (Array.isArray(data.personalTemplates) && data.personalTemplates.length) {
    data.personalTemplates.forEach((t) => {
      if (!personalTemplates.some((x) => x.id === t.id)) {
        personalTemplates.push(t);
        persistTemplate(t);
      }
    });
    savePersonalTemplatesLocal();
  }
  if (choice.applySettings) {
    let apply = true;
    if (data.settings && data.settings.trashAutoDelete && !state.settings.trashAutoDelete) {
      apply = await appConfirm(
        'O backup traz a lixeira automática LIGADA. Aplicar as configurações assim mesmo?\n\n' +
        'Com ela ligada, notas com mais de 30 dias na lixeira são apagadas para sempre ao abrir o app.',
        { title: 'Configurações do backup', okText: 'Aplicar mesmo assim', danger: true });
    }
    if (apply) {
      if (data.prefs && typeof data.prefs === 'object') {
        Object.assign(prefs, data.prefs);
        savePrefs(); applyPrefs();
      }
      if (data.settings && typeof data.settings === 'object') {
        state.settings = { ...state.settings, ...data.settings };
        saveSettings();
      }
      toast('Configurações e aparência do backup aplicadas.');
    }
  }
  renderAll();
  toast('📦 Backup restaurado: ' + added + ' item(ns) adicionado(s), ' + updated +
    ' atualizado(s), ' + skipped + ' já estavam iguais ou mais novos' +
    (driveResult.restored ? ', ' + driveResult.restored + ' arquivo(s) de volta ao Drive' : '') +
    (driveResult.failed ? ', ' + driveResult.failed + ' arquivo(s) não voltaram (confira a saúde do Drive)' : '') +
    (localOnlyCount ? ', ' + localOnlyCount + ' nota(s) grande(s) só neste aparelho' : '') + '.');
}
importBackupJson = function (data, opts) { return restoreBackupData(data, opts); };

/* Backup completo: notas + arquivos do Drive dentro do ZIP. */
async function exportCompleteBackupZip() {
  if (state.mode === 'cloud' && !state.cloudLoaded) {
    toast('Aguarde as notas terminarem de carregar da nuvem e tente de novo.');
    return;
  }
  const refs = driveRefsInNotes();
  const unique = [];
  refs.forEach((r) => { if (!unique.some((x) => x.id === r.id)) unique.push(r); });
  let password = null;
  if (state.settings.backupEncrypted) {
    password = await appPrompt(
      'Senha deste backup completo. As notas e os arquivos vão criptografados. ' +
      '⚠️ Se esquecer a senha, o backup fica inútil.',
      '', { title: 'Backup completo protegido', okText: 'Proteger backup', inputType: 'password' });
    if (!password) return;
    const again = await appPrompt('Digite a senha de novo para conferir:', '',
      { title: 'Backup completo protegido', okText: 'Confirmar', inputType: 'password' });
    if (again !== password) { toast('As senhas não conferem. Backup cancelado.'); return; }
  }
  try {
    await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
    const zip = new window.JSZip();
    const data = backupData();
    data.complete = true;
    data.driveFiles = [];
    let included = 0, failed = 0;
    for (const ref of unique) {
      try {
        const blob = await getDriveBlob(ref.id, { interactive: true });
        const safeName = driveSafeFileName(ref.name, 'arquivo');
        if (password) {
          const dataUrl = await blobToDataUrl(blob);
          const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
          const enc = await encryptHtml(b64, password);
          const path = 'arquivos/' + ref.id + '.enc';
          zip.file(path, enc);
          data.driveFiles.push({
            id: ref.id, name: ref.name, type: ref.type, kind: ref.kind,
            size: blob.size, path: path, encrypted: true
          });
        } else {
          const path = 'arquivos/' + ref.id + '-' + safeName;
          zip.file(path, blob);
          data.driveFiles.push({
            id: ref.id, name: ref.name, type: ref.type, kind: ref.kind,
            size: blob.size, path: path, encrypted: false
          });
        }
        included++;
        showDriveProgress('Juntando arquivos do backup completo…',
          Math.round((included / Math.max(1, unique.length)) * 100));
      } catch (e) { failed++; }
    }
    hideDriveProgress();
    data.checksum = backupChecksum(data);
    if (password) {
      const payload = await encryptHtml(JSON.stringify(data), password);
      zip.file('backup.json', JSON.stringify(
        { app: 'Caderno Verde', encryptedBackup: true, exportedAt: nowIso(), payload: payload }, null, 2));
    } else {
      zip.file('backup.json', JSON.stringify(data, null, 2));
      const mdFolder = zip.folder('notas-markdown');
      state.notes.filter((n) => !n.trashedAt && !n.isLocked).forEach((n) => {
        mdFolder.file(((n.title || 'nota').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'nota') + '.md',
          '# ' + (n.title || 'Sem título') + '\n\n' + htmlToMarkdown(n.contentHtml));
      });
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile('caderno-verde-backup-completo-' + stamp + '.zip', blob, 'application/zip');
    state.settings.lastBackupAt = nowIso();
    state.settings.lastBackupNoteCount = state.notes.length;
    saveSettings();
    toast('📦 Backup completo baixado: ' + state.notes.length + ' nota(s) e ' + included +
      ' arquivo(s) do Drive dentro do ZIP' +
      (state.notes.some((n) => n.isLocked)
        ? ' (arquivos de notas com senha não entram, porque a referência fica criptografada)' : '') +
      (failed ? ' (' + failed + ' arquivo(s) não entraram — confira a saúde do Drive)' : '') +
      '. Guarde esse arquivo com cuidado.');
  } catch (e) {
    hideDriveProgress();
    console.error(e);
    toast('Não foi possível montar o backup completo agora. Confira a internet e a conexão com o Drive.');
  }
}
/* Conferir backup sem importar nada. */
async function inspectBackupFile(file) {
  const wrap = document.createElement('div');
  wrap.innerHTML = '<p class="muted">Conferindo o arquivo… nada será importado.</p>';
  openModal('🔎 Conferir backup', wrap, true);
  try {
    let data = null;
    let zip = null;
    const name = (file.name || '').toLowerCase();
    if (name.endsWith('.zip')) {
      await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
      zip = await window.JSZip.loadAsync(file);
      const entry = zip.file('backup.json');
      if (!entry) throw new Error('sem backup.json');
      data = JSON.parse(await entry.async('string'));
    } else {
      data = JSON.parse(await file.text());
    }
    let password = null;
    if (data && data.encryptedBackup && data.payload) {
      password = await appPrompt('Este backup é protegido com senha. Digite a senha só para conferir:',
        '', { title: 'Backup protegido', okText: 'Conferir', inputType: 'password' });
      if (!password) { wrap.innerHTML = '<p>Conferência cancelada.</p>'; return; }
      try {
        data = JSON.parse(await decryptHtml(data.payload, password));
      } catch (e) {
        wrap.innerHTML = '<p>⚠️ Senha errada ou backup danificado. Não deu para conferir o conteúdo.</p>';
        return;
      }
    }
    const v = validateBackupData(data);
    let filesNote = '';
    if (v.complete && zip) {
      const manifest = Array.isArray(data.driveFiles) ? data.driveFiles : [];
      const present = manifest.filter((f) => zip.file(f.path)).length;
      filesNote = '<p>🗂️ Arquivos do Drive dentro do ZIP: <strong>' + present + ' de ' +
        manifest.length + '</strong>' +
        (present === manifest.length ? ' ✅' : ' ⚠️ faltam arquivos dentro do ZIP') + '.</p>';
    } else if (v.complete && !zip) {
      filesNote = '<p>⚠️ O backup se diz completo, mas este arquivo não é o ZIP com os arquivos.</p>';
    } else {
      filesNote = '<p class="muted">Backup comum: guarda as referências dos arquivos do Drive, ' +
        'não os arquivos dentro. Para levar tudo junto, use “Backup completo”.</p>';
    }
    wrap.innerHTML =
      '<p>' + (v.ok ? '✅ <strong>Backup íntegro e pronto para restaurar.</strong>'
        : '⚠️ <strong>Backup com problema.</strong>') + '</p>' +
      '<p>📦 De <strong>' + esc(v.exportedAt ? fmtDateTime(v.exportedAt) : 'data desconhecida') +
      '</strong>: <strong>' + v.notes + ' nota(s)</strong>, ' + v.notebooks + ' caderno(s)' +
      (v.locked ? ', ' + v.locked + ' nota(s) com senha' : '') + '.</p>' +
      filesNote +
      (v.checksumOk === true ? '<p>✅ Selo de integridade confere.</p>'
        : v.checksumOk === false ? '<p>⚠️ Selo de integridade NÃO confere: arquivo danificado ou alterado.</p>'
        : '<p class="muted">Backup antigo, sem selo de integridade.</p>') +
      (v.oversize.length
        ? '<p>⚠️ ' + v.oversize.length + ' nota(s) acima do limite da nuvem (ficam só neste aparelho ao restaurar): ' +
          v.oversize.slice(0, 5).map((n) => '“' + esc(n.title) + '”').join(', ') + '.</p>'
        : '') +
      (v.errors.length
        ? '<p>Problemas: ' + v.errors.slice(0, 5).map(esc).join(' ') + '</p>' : '') +
      '<p class="muted">Nada foi importado nesta conferência. Para restaurar, use Importar e escolha o mesmo arquivo.</p>';
  } catch (e) {
    wrap.innerHTML = '<p>⚠️ Não consegui ler este arquivo como backup do Caderno Verde. ' +
      'Confira se é o .zip ou .json gerado pelo app.</p>';
  }
}
function chooseBackupToInspect() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.zip,.json,application/zip,application/json';
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (file) inspectBackupFile(file);
  });
  input.click();
}

/* ---------- importação: nota grande nunca some em silêncio ---------- */
function candidateNoteSize(c) {
  return noteByteSize({
    title: c.title || '', contentHtml: c.contentHtml || '',
    contentText: c.contentText || '', tags: c.tags || []
  });
}
async function createCandidateNotes(candidates) {
  let added = 0;
  const oversize = candidates.filter((c) => candidateNoteSize(c) > NOTE_CLOUD_LIMIT_BYTES);
  const normal = candidates.filter((c) => candidateNoteSize(c) <= NOTE_CLOUD_LIMIT_BYTES);
  normal.forEach((c) => { newNote(c); added++; });
  if (oversize.length) {
    const action = state.mode === 'cloud' ? await chooseOversizeAction(oversize) : 'local';
    oversize.forEach((c) => {
      if (action === 'skip') return;
      if (action === 'split' && !c.isLocked) {
        const parts = splitHtmlByBytes(c.contentHtml || '', 650000);
        parts.forEach((partHtml, i) => {
          const partLocalOnly = noteByteSize({
            title: c.title || '', contentHtml: partHtml,
            contentText: plainTextOf(partHtml), tags: c.tags || []
          }) > NOTE_CLOUD_LIMIT_BYTES;
          const note = newNote({
            ...c, id: uid(),
            title: ((c.title || 'Sem título') + ' (parte ' + (i + 1) + ' de ' + parts.length + ')').slice(0, 140),
            contentHtml: partHtml, contentText: plainTextOf(partHtml),
            localOnly: partLocalOnly, syncError: partLocalOnly ? 'grande-demais' : ''
          });
          if (partLocalOnly) registerLocalOnlyNote(note);
          added++;
        });
      } else {
        const note = newNote({ ...c, localOnly: true, syncError: 'grande-demais' });
        registerLocalOnlyNote(note);
        added++;
      }
    });
    if (action === 'local') {
      toast('📱 ' + oversize.length + ' nota(s) grande(s) ficou(aram) só neste aparelho, com marca na lista.');
    }
  }
  return added;
}
importCandidates = async function (candidates, sourceLabel) {
  const fingerprints = existingFingerprints();
  const fresh = [];
  let duplicated = 0;
  (candidates || []).forEach((c) => {
    if (!c) return;
    if (fingerprints.has(noteFingerprint(c))) { duplicated++; return; }
    fingerprints.add(noteFingerprint(c));
    fresh.push(c);
  });
  const added = await createCandidateNotes(fresh);
  renderAll();
  let message = added + ' nota(s) importada(s) de ' + sourceLabel;
  if (duplicated) message += ', ' + duplicated + ' já existia(m) e não foi(ram) duplicada(s)';
  toast(message + '.');
  return added;
};
const _importFile5 = importFile;
importFile = async function (file) {
  const name = (file.name || '').toLowerCase();
  try {
    // Backup (.json/.zip com backup.json): prévia antes de restaurar.
    if (name.endsWith('.json')) {
      const data = JSON.parse(await file.text());
      const isBackup = data && (Array.isArray(data.notes) || data.encryptedBackup);
      if (isBackup) { await restoreBackupData(data, {}); return; }
      return _importFile5(file); // Google Keep etc.
    }
    if (name.endsWith('.zip')) {
      await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
      const zip = await window.JSZip.loadAsync(file);
      const entry = zip.file('backup.json');
      if (entry) {
        const data = JSON.parse(await entry.async('string'));
        await restoreBackupData(data, { zip: zip });
        return;
      }
      // ZIP de notas: avisa antes se houver arquivo grande demais.
      const large = Object.values(zip.files).filter((f) =>
        !f.dir && /\.(md|markdown|txt|html|htm)$/i.test(f.name) &&
        f._data && f._data.uncompressedSize > 700000);
      if (large.length && state.mode === 'cloud') {
        const ok = await appConfirm(
          'Este ZIP tem ' + large.length + ' arquivo(s) muito grande(s): ' +
          large.slice(0, 5).map((f) => f.name).join(', ') + '.\n\n' +
          'Notas acima do limite da nuvem ficam visíveis só neste aparelho, com marca na lista, ' +
          'e dá para dividir depois. Continuar a importação?',
          { title: 'Arquivo grande no ZIP', okText: 'Continuar' });
        if (!ok) { toast('Importação cancelada. Nada foi mexido.'); return; }
      }
      return _importFile5(file);
    }
    // WhatsApp gigante: oferece dividir/man­ter só aqui antes de importar.
    if (name.endsWith('.txt') && file.size > 600000) {
      const parsed = parseWhatsApp(await file.text());
      if (parsed) {
        const title = ('WhatsApp — ' + file.name.replace(/\.txt$/i, '')
          .replace(/^Conversa do WhatsApp com /i, '')).slice(0, 140);
        const candidate = {
          title: title, contentHtml: parsed.html,
          contentText: plainTextOf(parsed.html), tags: ['whatsapp']
        };
        if (existingFingerprints().has(noteFingerprint(candidate))) {
          toast('Esta conversa já está no seu caderno — nada foi duplicado.');
          return;
        }
        if (candidateNoteSize(candidate) > NOTE_CLOUD_LIMIT_BYTES && state.mode === 'cloud') {
          const added = await createCandidateNotes([candidate]);
          renderAll();
          toast('💬 Conversa importada: ' + parsed.messages + ' mensagens em ' + parsed.days +
            ' dia(s)' + (added > 1 ? ', dividida em ' + added + ' partes' : '') + '.');
          return;
        }
      }
      return _importFile5(file);
    }
    // Evernote com nota gigante no lote: trata as grandes com escolha.
    if ((name.endsWith('.enex') || name.endsWith('.xml')) && state.mode === 'cloud') {
      const data = parseEnex(await file.text(), file.name);
      const oversize = data.notes.filter((n) => noteByteSize(n) > NOTE_CLOUD_LIMIT_BYTES);
      if (!oversize.length) return _importFile5(file);
      const total = data.notes.length;
      let offset = importResumeGet(file);
      if (offset >= total) offset = 0;
      const batch = data.notes.slice(offset, offset + 200);
      const fingerprints = existingFingerprints();
      let added = 0, duplicated = 0;
      const fresh = batch.filter((n) => {
        if (fingerprints.has(noteFingerprint(n))) { duplicated++; return false; }
        fingerprints.add(noteFingerprint(n));
        return true;
      });
      if (fresh.length) {
        const existingNb = state.notebooks.find((nb) => norm(nb.name) === norm(data.notebooks[0].name));
        const nbId = existingNb ? existingNb.id : data.notebooks[0].id;
        if (!existingNb) {
          upsertNotebook(data.notebooks[0]);
          saveDoc('notebooks', data.notebooks[0]);
        }
        const normal = fresh.filter((n) => noteByteSize(n) <= NOTE_CLOUD_LIMIT_BYTES);
        const big = fresh.filter((n) => noteByteSize(n) > NOTE_CLOUD_LIMIT_BYTES);
        normal.forEach((n) => {
          n.notebookId = nbId;
          upsertNote(n);
          saveDoc('notes', n);
          added++;
        });
        if (big.length) {
          added += await createCandidateNotes(big.map((n) => ({ ...n, notebookId: nbId })));
        }
      }
      importResumeSet(file, offset + 200, total);
      renderAll();
      let message = added + ' nota(s) importada(s) do Evernote';
      if (duplicated) message += ', ' + duplicated + ' já existia(m)';
      if (offset + 200 < total) {
        message += '. Faltam ' + (total - offset - 200) + ' nota(s): importe o mesmo arquivo de novo para continuar';
      }
      toast(message + '.');
      return;
    }
  } catch (e) {
    console.error(e);
    toast('Não foi possível importar este arquivo. Confira se ele é do WhatsApp (.txt), Google Keep (.json/.zip), Evernote (.enex) ou backup do Caderno Verde.');
    return;
  }
  return _importFile5(file);
};

/* ---------- nova versão: lembrete gentil, sem travar quem digita ---------- */
const SW_SNOOZE_KEY = 'caderno-verde-sw-update-snooze-v1';
watchServiceWorkerUpdates = function () {
  if (!('serviceWorker' in navigator)) return;
  /* serviceWorker.ready espera o registro existir (getRegistration
   * devolvia vazio se chamado antes do registro, e o vigia morria).
   * Registrar de novo com updateViaCache 'none' força conferir o
   * sw.js novo no servidor a cada abertura, sem cache HTTP no meio. */
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .catch(() => navigator.serviceWorker.ready)
    .then((reg) => {
    if (!reg) return;
    let waitingWorker = null;
    let noticeTimer = null;
    const snoozedUntil = () => {
      try { return parseInt(localStorage.getItem(SW_SNOOZE_KEY) || '0', 10) || 0; }
      catch (e) { return 0; }
    };
    const showNotice = () => {
      if (!waitingWorker) return;
      if (Date.now() < snoozedUntil()) {
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(showNotice, Math.min(snoozedUntil() - Date.now(), 3600000));
        return;
      }
      /* A barrinha não rouba o foco nem interrompe a digitação, então
       * ela aparece na hora — adiar enquanto o editor estava focado
       * fazia a versão nova nunca ser anunciada para quem abre o app
       * e já começa a escrever (foi o que aconteceu no PC). Ao tocar
       * em atualizar, o rascunho é salvo antes de recarregar. */
      if ($('#sw-update-notice')) return;
      const bar = document.createElement('div');
      bar.id = 'sw-update-notice';
      bar.className = 'backup-notice';
      bar.setAttribute('role', 'status');
      const span = document.createElement('span');
      span.textContent = '✨ Nova versão do Caderno Verde disponível.';
      const updateBtn = document.createElement('button');
      updateBtn.type = 'button';
      updateBtn.className = 'btn-primary btn-small';
      updateBtn.textContent = 'Atualizar agora';
      updateBtn.addEventListener('click', async () => {
        if (editorState.dirty) { writeDraft(); await saveOpenNote(); }
        let reloaded = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!reloaded) { reloaded = true; location.reload(); }
        });
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        setTimeout(() => { if (!reloaded) location.reload(); }, 2500);
      });
      const laterBtn = document.createElement('button');
      laterBtn.type = 'button';
      laterBtn.className = 'btn-ghost btn-small';
      laterBtn.textContent = 'Depois';
      laterBtn.addEventListener('click', () => {
        try { localStorage.setItem(SW_SNOOZE_KEY, String(Date.now() + 24 * 3600 * 1000)); } catch (e) {}
        bar.remove();
        clearTimeout(noticeTimer);
        noticeTimer = setTimeout(showNotice, 24 * 3600 * 1000);
      });
      bar.appendChild(span); bar.appendChild(updateBtn); bar.appendChild(laterBtn);
      document.body.appendChild(bar);
    };
    const announce = (worker) => { waitingWorker = worker; showNotice(); };
    if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) announce(worker);
      });
    });
    // Procura atualização ao abrir, ao voltar para a aba/janela e de
    // hora em hora. O aviso só aparece sem interromper a digitação
    // (showNotice adia enquanto houver texto não salvo ou foco).
    const check = () => {
      reg.update().catch(() => {});
      if (reg.waiting && navigator.serviceWorker.controller) announce(reg.waiting);
    };
    /* Procurar atualização agora (configurações): ignora o "Depois"
     * de 24 h e responde com a verdade — versão do servidor x a daqui. */
    window.__cvCheckForUpdate = async () => {
      let serverVersion = null;
      try {
        const res = await fetch('sw.js?check=' + Date.now(), { cache: 'no-store' });
        const text = await res.text();
        const m = text.match(/APP_VERSION\s*=\s*'([^']+)'/);
        if (m) serverVersion = m[1];
      } catch (e) { /* sem internet: responde pelo registro local */ }
      await reg.update().catch(() => {});
      for (let i = 0; i < 20 && !reg.waiting && reg.installing; i++) {
        await new Promise((r) => setTimeout(r, 500));
      }
      if (reg.waiting) {
        try { localStorage.removeItem(SW_SNOOZE_KEY); } catch (e) {}
        announce(reg.waiting);
        return { status: 'waiting', serverVersion: serverVersion };
      }
      if (serverVersion && serverVersion !== APP_VERSION) {
        return { status: 'preparing', serverVersion: serverVersion };
      }
      if (!serverVersion && !navigator.onLine) return { status: 'offline', serverVersion: null };
      return { status: 'current', serverVersion: serverVersion || APP_VERSION };
    };
    check();
    setTimeout(check, 5000);
    setTimeout(check, 30000);
    setInterval(check, 3600000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) check();
    });
    window.addEventListener('focus', check);
  }).catch(() => {});
};

/* ---------- favorito do navegador (bookmarklet) ---------- */
function bookmarkletCode() {
  const appUrl = location.origin + location.pathname;
  return "javascript:(function(){var t=document.title,u=location.href," +
    "s=''+(window.getSelection?window.getSelection():'');" +
    "window.open('" + appUrl + "?title='+encodeURIComponent(t)" +
    "+'&url='+encodeURIComponent(u)+'&text='+encodeURIComponent(s.slice(0,3000)),'_blank');})();";
}
function openBookmarkletModal() {
  const wrap = document.createElement('div');
  wrap.innerHTML =
    '<p>Salve qualquer página da web no seu caderno com um clique: o título, o endereço ' +
    'e o texto que você selecionar na página viram uma nota com a etiqueta <strong>compartilhado</strong>.</p>' +
    '<p><strong>No computador:</strong> arraste o botão verde abaixo para a barra de favoritos do navegador. ' +
    'Depois, em qualquer página, clique no favorito.</p>' +
    '<p><strong>No celular:</strong> copie o código, crie um favorito qualquer e troque o endereço dele pelo código copiado.</p>';
  const link = document.createElement('a');
  link.href = bookmarkletCode();
  link.className = 'btn-primary bookmarklet-link';
  link.textContent = '📗 Salvar no Caderno Verde';
  link.addEventListener('click', (e) => {
    e.preventDefault();
    toast('Arraste este botão para a barra de favoritos do navegador. Clicar aqui não salva nada.');
  });
  wrap.appendChild(link);
  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'btn-ghost';
  copyBtn.textContent = 'Copiar o código do favorito';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(bookmarkletCode());
      toast('Código copiado. Cole como endereço de um favorito novo.');
    } catch (e) {
      toast('Não deu para copiar automaticamente. Segure o botão verde e copie o endereço dele.');
    }
  });
  wrap.appendChild(copyBtn);
  openModal('🔖 Salvar página da web no caderno', wrap);
}

/* ---------- configurações da quinta leva ---------- */
const _appendSettingsExtras5 = appendSettingsExtras;
appendSettingsExtras = function (wrap) {
  _appendSettingsExtras5(wrap);
  const sec = settingsSection('🛡️ Backup completo, conferência e favoritos');
  sec.innerHTML += '<p class="muted">O <strong>backup completo</strong> leva as notas e os arquivos ' +
    'do Drive (fotos, áudios, anexos) dentro do mesmo ZIP — se a pasta do Drive sumir, ' +
    'restaurar traz tudo de volta. O <strong>conferir backup</strong> valida um arquivo sem importar nada. ' +
    'Ao restaurar, você vê uma prévia e escolhe juntar ou substituir; configurações do backup ' +
    'só são aplicadas se você marcar a caixinha.</p>';
  [
    ['📦 Fazer backup completo (notas + arquivos do Drive)', exportCompleteBackupZip],
    ['🔎 Conferir um arquivo de backup', chooseBackupToInspect],
    ['🔖 Salvar página da web no caderno (favorito)', openBookmarkletModal],
    ['📥 Trazer notas deste aparelho para a nuvem', () => runLocalMigration(true)]
  ].forEach(([label, fn]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-ghost btn-block';
    b.style.textAlign = 'left';
    b.textContent = label;
    b.addEventListener('click', fn);
    sec.appendChild(b);
  });
  const bio = webAuthnData();
  const bioP = document.createElement('p');
  bioP.className = 'muted';
  bioP.textContent = bio && bio.credentialId
    ? (bio.prf
      ? '👆 Digital neste aparelho: proteção reforçada ativa. Senhas de nota lembradas só abrem com a sua digital; o segredo não fica guardado.'
      : '👆 Digital neste aparelho: destrava o PIN. Sem a proteção reforçada do navegador, senhas de nota não ficam lembradas aqui.')
    : '👆 Digital neste aparelho: ainda não ativada (veja “Segurança neste aparelho” acima).';
  sec.appendChild(bioP);
  wrap.appendChild(sec);
};
const _extraPaletteCommands5 = extraPaletteCommands;
extraPaletteCommands = function () {
  const commands = _extraPaletteCommands5();
  commands.push(
    { kind: 'Ação', label: '📦 Backup completo (notas + arquivos do Drive)', run: exportCompleteBackupZip },
    { kind: 'Ação', label: '🔎 Conferir um arquivo de backup', run: chooseBackupToInspect },
    { kind: 'Ação', label: '🔖 Salvar página da web no caderno (favorito)', run: openBookmarkletModal },
    { kind: 'Ação', label: '✂️ Dividir esta nota grande em partes', run: () => {
      const n = currentNote();
      if (n) splitNoteIntoParts(n.id);
      else toast('Abra uma nota primeiro.');
    } }
  );
  return commands;
};

/* ---------- barra de formatação acima do teclado virtual ---------- */
function initKeyboardToolbar() {
  const vv = window.visualViewport;
  if (!vv) return;
  const update = () => {
    const keyboard = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const open = keyboard > 120 && editorHasFocus();
    document.body.classList.toggle('kb-open', open);
    document.documentElement.style.setProperty('--kb-offset', keyboard + 'px');
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', () => setTimeout(update, 80));
  update();
}
/* ---------- barra de formatação: setinhas, roda e arrastar ----------
 * A barra rola de lado, mas a barra de rolagem é escondida: no PC não
 * havia como alcançar as opções da direita. Aqui entram as setinhas
 * nas pontas (só quando há conteúdo escondido daquele lado), a roda
 * do mouse rolando de lado e o arrastar com o mouse. No celular o
 * deslize com o dedo continua sendo o da rolagem nativa. */
function toolbarScrollState(scrollLeft, clientWidth, scrollWidth) {
  const max = Math.max(0, scrollWidth - clientWidth);
  const pos = Math.min(Math.max(0, scrollLeft), max);
  return { left: pos > 2, right: pos < max - 2, max };
}
function initToolbarScroll() {
  const wrap = document.querySelector('.toolbar-wrap');
  // A fileira inteira rola (todos os grupos, sem menu vertical),
  // não só o grupo essencial: é a barra toda, espírito NotaViva.
  const bar = wrap && wrap.querySelector('.toolbar');
  if (!wrap || !bar) return;
  const btnLeft = wrap.querySelector('.tb-scroll-left');
  const btnRight = wrap.querySelector('.tb-scroll-right');
  const update = () => {
    const st = toolbarScrollState(bar.scrollLeft, bar.clientWidth, bar.scrollWidth);
    // Só mexe na classe quando muda: o observador abaixo escuta classes
    // e não pode entrar em laço com o próprio recálculo.
    if (wrap.classList.contains('can-scroll-left') !== st.left) wrap.classList.toggle('can-scroll-left', st.left);
    if (wrap.classList.contains('can-scroll-right') !== st.right) wrap.classList.toggle('can-scroll-right', st.right);
    if (btnLeft) btnLeft.tabIndex = st.left ? 0 : -1;
    if (btnRight) btnRight.tabIndex = st.right ? 0 : -1;
  };
  // Recalcular também depois que o layout assenta (abrir nota, sair da
  // leitura com Habilitar edição, trocar de painel no celular): sem
  // isso a › podia ficar ausente na abertura até a pessoa rolar.
  let scheduled = false;
  const scheduleUpdate = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; update(); });
    setTimeout(update, 350);
  };
  const step = (dir) => {
    const amount = Math.max(160, Math.round(bar.clientWidth * 0.6));
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    bar.scrollBy({ left: dir * amount, behavior: reduce ? 'auto' : 'smooth' });
  };
  if (btnLeft) btnLeft.addEventListener('click', (e) => { e.preventDefault(); step(-1); });
  if (btnRight) btnRight.addEventListener('click', (e) => { e.preventDefault(); step(1); });
  // Setinhas não roubam o foco do editor (a seleção continua valendo).
  [btnLeft, btnRight].forEach((b) => { if (b) b.addEventListener('mousedown', (e) => e.preventDefault()); });
  bar.addEventListener('scroll', update, { passive: true });
  // Roda do mouse sobre a barra rola de lado (só quando há para onde ir;
  // no fim da barra a roda volta a rolar a página normalmente).
  bar.addEventListener('wheel', (e) => {
    // Seletor de letra e cores rolam no próprio eixo.
    if (e.target.closest && e.target.closest('.dropdown-menu, select, input')) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? bar.clientWidth : 1;
    const delta = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
    if (!delta) return;
    const st = toolbarScrollState(bar.scrollLeft, bar.clientWidth, bar.scrollWidth);
    if ((delta > 0 && !st.right) || (delta < 0 && !st.left)) return;
    e.preventDefault();
    bar.scrollLeft += delta;
  }, { passive: false });
  // Arrastar com o mouse rola a barra; clique simples continua clicando
  // no botão (o clique só é cancelado se arrastou de verdade).
  let drag = null;
  let suppressClick = false;
  bar.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return; // dedo rola nativo
    // Seletor de letra e cores não arrastam:
    // o clique neles tem que funcionar direto.
    if (e.target.closest && e.target.closest('select, input, .dropdown-menu')) return;
    drag = { x: e.clientX, left: bar.scrollLeft, moved: false, id: e.pointerId };
  });
  bar.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 5) {
      drag.moved = true;
      bar.classList.add('tb-dragging');
      // Menu aberto (outros da tela) não acompanha o arrastar: fecha.
      if (typeof closeDropdownMenus === 'function') closeDropdownMenus();
      try { bar.setPointerCapture(e.pointerId); } catch (err) {}
    }
    if (drag.moved) bar.scrollLeft = drag.left - dx;
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved) {
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 350);
    }
    drag = null;
    bar.classList.remove('tb-dragging');
  };
  bar.addEventListener('pointerup', endDrag);
  bar.addEventListener('pointercancel', endDrag);
  bar.addEventListener('click', (e) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  // Recalcular quando a janela/barra muda de tamanho ou o modo muda
  // (simples/compacto escondem ou encolhem botões).
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(update);
    ro.observe(bar);
    ro.observe(wrap);
  }
  window.addEventListener('resize', scheduleUpdate);
  if (window.MutationObserver) {
    // body: tema/modo/painel do celular (data-mobile-panel, kb-open).
    // #view-editor: read-mode ao abrir nota existente e ao Habilitar
    // edição. #editor-body: hidden ao abrir/fechar nota (e nota com
    // senha). #pin-screen: desbloquear mostra o editor já com a ›.
    const mo = new MutationObserver(scheduleUpdate);
    mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-mobile-panel'] });
    ['#view-editor', '#editor-body', '#pin-screen'].forEach((sel) => {
      const el = document.querySelector(sel);
      if (el) mo.observe(el, { attributes: true, attributeFilter: ['class', 'hidden'] });
    });
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleUpdate).catch(() => {});
  window.addEventListener('load', scheduleUpdate);
  update();
  requestAnimationFrame(update);
  setTimeout(update, 300);
  setTimeout(update, 1200);
}
function initRound5() {
  migrateLegacyBiometricSecret();
  mergeLocalOnlyNotes();
  initKeyboardToolbar();
  initToolbarScroll();
  if (state.mode === 'local') {
    maybeAutoCleanTrash();
  }
}
document.addEventListener('DOMContentLoaded', initRound5);


/* ---------- versão do app e procurar atualização (configurações) ---------- */
const _appendSettingsExtras6 = appendSettingsExtras;
appendSettingsExtras = function (wrap) {
  _appendSettingsExtras6(wrap);
  const sec = settingsSection('🔄 Atualização do aplicativo');
  const info = document.createElement('p');
  info.className = 'muted';
  info.textContent = 'Versão atual neste aparelho: ' + APP_VERSION + '.';
  const last = document.createElement('p');
  last.className = 'muted last-backup-label';
  last.textContent = 'Último backup: ' +
    (state.settings.lastBackupAt ? fmtDateTime(state.settings.lastBackupAt) : 'nunca');
  const result = document.createElement('p');
  result.className = 'muted';
  result.setAttribute('role', 'status');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-primary btn-block';
  btn.style.textAlign = 'left';
  btn.textContent = '🔎 Procurar atualização agora';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = '🔎 Procurando atualização…';
    result.textContent = 'Conferindo se há versão nova no servidor…';
    try {
      if (!('serviceWorker' in navigator) || typeof window.__cvCheckForUpdate !== 'function') {
        result.textContent = 'Este navegador não usa o sistema de atualização do aplicativo. ' +
          'Recarregue a página para pegar a versão mais recente.';
        return;
      }
      const r = await window.__cvCheckForUpdate();
      if (r.status === 'waiting') {
        result.textContent = '✨ Tem versão nova pronta' +
          (r.serverVersion ? ' (' + r.serverVersion + ')' : '') +
          '. Toque em “Atualizar agora” na barrinha que apareceu embaixo da tela.';
      } else if (r.status === 'preparing') {
        result.textContent = '✨ Tem versão nova (' + r.serverVersion + ') sendo preparada. ' +
          'Espere alguns segundos e toque em procurar de novo.';
      } else if (r.status === 'offline') {
        result.textContent = '⚠️ Sem internet para conferir. Conecte e toque de novo.';
      } else {
        result.textContent = '✅ Você já está na versão mais recente (' + APP_VERSION + ').';
      }
    } catch (e) {
      result.textContent = '⚠️ Não deu para conferir agora. Confira a internet e toque de novo.';
    } finally {
      btn.disabled = false;
      btn.textContent = '🔎 Procurar atualização agora';
    }
  });
  sec.appendChild(info);
  sec.appendChild(last);
  sec.appendChild(btn);
  sec.appendChild(result);
  wrap.appendChild(sec);
};

/* =====================================================================
 * Rodada 2026-12-16 — correções da análise do Caderno Verde:
 * sincronização que avisa, 50 temas harmoniosos, Sincronizar visível
 * no celular, lateral agrupada com Notas com senha, janela média sem
 * espremer, arrastar com o dedo, selinho de estado, busca com frase
 * exata/-termo/#etiqueta, leitor de imagem/texto/áudio, trava
 * automática ligada de fábrica e backup automático com os arquivos
 * do Drive. Segurança intacta: PIN/biometria, Google só dentro.
 * ===================================================================== */

/* ---------- 50 temas harmoniosos (25 claros + 25 escuros) ----------
 * [id, nome, escuro, fundo, destaque, lateral] — paletas inteiras em
 * styles.css, contraste calculado (texto ≥10:1, secundário ≥5,2:1,
 * texto sobre o botão ≥4,7:1). Os 4 temas antigos (light, dark,
 * sepia, contrast) entraram na grade sem duplicar; tema já salvo
 * continua valendo com o mesmo id. */
const CV_THEMES = [["light", "Claro quente", 0, "#eaf5ee", "#268245", "#144323"], ["sepia", "Sépia papel", 0, "#f5f1ea", "#8d6a35", "#3f2f18"], ["menta-clara", "Menta clara", 0, "#eaf5f1", "#318160", "#183f2f"], ["oceano-claro", "Oceano claro", 0, "#eaf1f5", "#27749b", "#143343"], ["ceu-azul", "Céu azul", 0, "#eaeff5", "#225da0", "#142a43"], ["lavanda", "Lavanda", 0, "#eeeaf5", "#55358d", "#26183f"], ["rosa-suave", "Rosa suave", 0, "#f5eaef", "#913059", "#411628"], ["pessego", "Pêssego", 0, "#f5eeea", "#a05022", "#432514"], ["areia", "Areia", 0, "#f5f2ea", "#896f34", "#3d321a"], ["coral-claro", "Coral claro", 0, "#f5ecea", "#a03722", "#431b14"], ["ambar-claro", "Âmbar claro", 0, "#f5f1ea", "#936915", "#433314"], ["limao", "Limão", 0, "#f5f5ea", "#73761e", "#424314"], ["lilas", "Lilás", 0, "#f1eaf5", "#6d358d", "#31183f"], ["turquesa-clara", "Turquesa clara", 0, "#eaf5f5", "#257e7b", "#144342"], ["esmeralda-clara", "Esmeralda clara", 0, "#eaf5f0", "#268257", "#14432d"], ["jade-claro", "Jade claro", 0, "#eaf5f3", "#2a7e6d", "#164138"], ["blush", "Blush", 0, "#f5eaec", "#8d3547", "#3f1820"], ["terracota-clara", "Terracota clara", 0, "#f5edea", "#96482c", "#432014"], ["caramelo-claro", "Caramelo claro", 0, "#f5f0ea", "#96642c", "#432d14"], ["creme", "Creme", 0, "#f5f3ea", "#857232", "#3b331c"], ["marfim", "Marfim", 0, "#f4f1ec", "#856f32", "#38311e"], ["perola", "Pérola", 0, "#edeff2", "#35528d", "#1e2738"], ["prata-clara", "Prata clara", 0, "#eeeff2", "#35528d", "#1e2738"], ["pergaminho", "Pergaminho", 0, "#f5f1ea", "#8d6f35", "#3d311a"], ["jornal", "Jornal", 0, "#f1f0ee", "#8d6f35", "#38301e"], ["dark", "Escuro verde", 1, "#0c1d12", "#53c679", "#08170d"], ["contrast", "Alto contraste", 1, "#000000", "#00ff66", "#000000"], ["floresta", "Floresta", 1, "#0c1d13", "#59c084", "#08160e"], ["oceano-escuro", "Oceano escuro", 1, "#0c161d", "#4798d1", "#071118"], ["ardosia", "Ardósia", 1, "#0e131b", "#6b91c7", "#0b0f14"], ["grafite", "Grafite", 1, "#121416", "#7290ca", "#0b0e14"], ["meia-noite", "Meia-noite", 1, "#0c0e1d", "#7985d8", "#070918"], ["ameixa", "Ameixa", 1, "#180c1d", "#b676cb", "#130816"], ["vinho", "Vinho", 1, "#1d0c10", "#cf6e86", "#17080b"], ["cafe", "Café", 1, "#1d130c", "#c08559", "#160e08"], ["oliva-escuro", "Oliva escuro", 1, "#181d0c", "#a1c059", "#121509"], ["petroleo", "Petróleo", 1, "#0c1a1d", "#4db6cb", "#071518"], ["violeta-escuro", "Violeta escuro", 1, "#140c1d", "#a275d7", "#0f0718"], ["indigo", "Índigo", 1, "#0d0c1d", "#8481df", "#070718"], ["marinho", "Marinho", 1, "#0c111d", "#688bdf", "#070c18"], ["ciano-escuro", "Ciano escuro", 1, "#0c1a1d", "#3cc2dd", "#071518"], ["musgo", "Musgo", 1, "#101d0c", "#72c059", "#0c1509"], ["samambaia", "Samambaia", 1, "#0c1d10", "#59c072", "#08160c"], ["magenta-escuro", "Magenta escuro", 1, "#1d0c18", "#d369b3", "#180713"], ["rubi", "Rubi", 1, "#1d0c0e", "#da6c7b", "#180709"], ["chocolate", "Chocolate", 1, "#1d130c", "#c68153", "#170e08"], ["carvao", "Carvão", 1, "#151313", "#cd7a7a", "#140b0b"], ["sepia-escuro", "Sépia escuro", 1, "#1d150c", "#c09359", "#161008"], ["neon-noturno", "Neon noturno", 1, "#0c1d17", "#2beead", "#071812"], ["uva", "Uva", 1, "#1a0c1d", "#c26ecf", "#150817"]];

/* ---------- 1) sincronização que nunca falha em silêncio ---------- */
function onCloudReadError(where, e) {
  console.error('Erro ao ouvir ' + where + ':', e);
  state.syncError = 'leitura';
  updateSyncStatus();
  toast('⚠️ Não consegui ler suas ' + where + ' da nuvem agora. O que está na tela pode estar desatualizado — confira a internet e toque em ☁ Sincronizar.', null, null, 12000);
}
const _deleteDoc6 = deleteDoc;
deleteDoc = async function (col, id) {
  if (state.mode !== 'cloud') return _deleteDoc6(col, id);
  try {
    await userCollections()[col].doc(String(id)).delete();
    return true;
  } catch (e) {
    console.error('Erro ao excluir na nuvem:', e);
    state.syncError = 'exclusao';
    updateSyncStatus();
    toast('⚠️ A nuvem recusou a exclusão: ' + (col === 'notes' ? 'a nota' : 'o caderno') +
      ' NÃO foi apagado(a) na nuvem e pode reaparecer ao sincronizar. Confira a internet e tente de novo.', null, null, 14000);
    return false;
  }
};
const _updateSyncStatus6 = updateSyncStatus;
updateSyncStatus = function () {
  _updateSyncStatus6();
  const sync = $('#sync-status');
  const mobile = $('#mobile-sync-status');
  let text = sync ? sync.textContent : '';
  if (state.syncError && state.mode === 'cloud') {
    text = '⚠️ Nuvem: erro de sincronização — NÃO está tudo sincronizado. Toque em ☁ Sincronizar.';
    if (sync) { sync.textContent = text; sync.className = 'sync-status error'; }
  }
  if (mobile) mobile.textContent = text;
  const btn = $('#btn-sync-now');
  if (btn && !btn.disabled) {
    btn.textContent = state.syncError ? '☁ Sincronizar ⚠️' : '☁ Sincronizar';
  }
};
async function syncNow6() {
  const btn = $('#btn-sync-now');
  if (state.mode !== 'cloud' || !state.user || !state.user.email) {
    toast('Conecte o Google para sincronizar na nuvem.');
    signInGoogle();
    return;
  }
  if (!navigator.onLine) {
    toast('⚠️ Sem internet agora. Suas alterações ficam neste aparelho e sobem quando a internet voltar.');
    updateSyncStatus();
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = '☁ Sincronizando…'; }
  try {
    if (db && db.waitForPendingWrites) {
      await Promise.race([
        db.waitForPendingWrites(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 20000))
      ]);
    }
    state.syncError = null;
    updateSyncStatus();
    toast(state.pendingWrites
      ? '☁️ Ainda há alterações sendo enviadas…'
      : '☁️ Sincronizado agora ✓');
  } catch (e) {
    state.syncError = 'envio';
    updateSyncStatus();
    toast('⚠️ Não consegui confirmar a sincronização agora. Confira a internet e toque em ☁ Sincronizar de novo.', null, null, 12000);
  } finally {
    if (btn) { btn.disabled = false; }
    updateSyncStatus();
  }
}

/* ---------- 2) temas: tudo deriva do tema, sem cor fixa destoando ---------- */
const _applyPrefs6 = applyPrefs;
applyPrefs = function () {
  _applyPrefs6();
  const root = document.documentElement;
  if (prefs.theme && prefs.theme !== 'auto') {
    /* Nos temas da grade a paleta é inteira: a cor de destaque manual
     * (que só trocava o botão e destoava da lateral) não entra. */
    root.style.removeProperty('--accent');
    root.style.removeProperty('--accent-dark');
  }
  try {
    const sidebar = getComputedStyle(root).getPropertyValue('--sidebar').trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && sidebar) meta.setAttribute('content', sidebar);
  } catch (e) {}
};
const _appendSettingsExtras6b = appendSettingsExtras;
appendSettingsExtras = function (wrap) {
  _appendSettingsExtras6b(wrap);
  const gallery = wrap.querySelector('#cv-theme-gallery');
  const select = wrap.querySelector('#m-pref-theme');
  if (!gallery || !select) return;
  const mark = () => {
    gallery.querySelectorAll('.cv-theme-card').forEach((c) => {
      c.classList.toggle('selected', c.dataset.themeId === prefs.theme);
      c.setAttribute('aria-pressed', c.dataset.themeId === prefs.theme ? 'true' : 'false');
    });
  };
  CV_THEMES.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cv-theme-card';
    b.dataset.themeId = t[0];
    b.title = t[1] + (t[2] ? ' (escuro)' : ' (claro)');
    b.setAttribute('aria-label', 'Tema ' + t[1]);
    b.innerHTML = '<span class="cv-theme-swatches">' +
      '<i style="background:' + t[5] + '"></i>' +
      '<i style="background:' + t[3] + '"></i>' +
      '<i style="background:' + t[4] + '"></i></span>' +
      '<span class="cv-theme-name">' + esc(t[1]) + '</span>';
    b.addEventListener('click', () => {
      prefs.theme = t[0];
      select.value = t[0];
      savePrefs(); applyPrefs(); renderList(); mark();
      toast('Tema aplicado: ' + t[1] + '.');
    });
    gallery.appendChild(b);
  });
  select.addEventListener('change', () => { prefs.theme = select.value; savePrefs(); applyPrefs(); mark(); });
  mark();
};

/* ---------- 7) selinho Editando / Trancada / Concluída ---------- */
function updateEditStateBadge() {
  const badge = $('#edit-state-badge');
  if (!badge) return;
  const n = currentNote();
  if (!n) { badge.textContent = ''; badge.className = 'edit-state-badge hidden'; return; }
  badge.classList.remove('hidden');
  if (n.isLocked && !decryptedCache[n.id]) {
    badge.textContent = '🔒 Trancada';
    badge.className = 'edit-state-badge locked';
  } else if (readMode) {
    badge.textContent = '📖 Leitura';
    badge.className = 'edit-state-badge done';
  } else {
    badge.textContent = '✏️ Editando';
    badge.className = 'edit-state-badge editing';
  }
}
const _renderEditor6 = renderEditor;
renderEditor = function () { _renderEditor6(); updateEditStateBadge(); };
const _updateReadModeUi6 = updateReadModeUi;
updateReadModeUi = function () { _updateReadModeUi6(); updateEditStateBadge(); };

/* ---------- 8) busca: "frase exata", -termo, #etiqueta ---------- */
function parseQuery(raw) {
  const parsed = { words: [], phrases: [], negWords: [], negPhrases: [], tags: [], notebooks: [], has: [], priority: null, before: null, after: null };
  const text = String(raw || '');
  const tokens = [];
  const re = /-?"([^"]+)"|\S+/g;
  let m;
  while ((m = re.exec(text)) !== null) tokens.push(m[0]);
  tokens.forEach((token) => {
    let neg = false;
    if (token.startsWith('-') && token.length > 1) { neg = true; token = token.slice(1); }
    if (token.startsWith('"') && token.endsWith('"') && token.length > 2) {
      const phrase = norm(token.slice(1, -1)).trim();
      if (phrase) {
        (neg ? parsed.negPhrases : parsed.phrases).push(phrase);
        if (!neg) phrase.split(/\s+/).forEach((w) => { if (w) parsed.words.push(w); });
      }
      return;
    }
    if (token.startsWith('#') && token.length > 1) {
      if (!neg) parsed.tags.push(norm(token.slice(1)));
      else parsed.negWords.push('#' + norm(token.slice(1)));
      return;
    }
    const op = token.match(/^([a-zç]+):(.+)$/i);
    if (op && !neg) {
      const key = norm(op[1]);
      const value = op[2];
      if (key === 'tag' || key === 'etiqueta') { parsed.tags.push(norm(value.replace(/^#/, ''))); return; }
      if (key === 'caderno') { parsed.notebooks.push(norm(value)); return; }
      if (key === 'tem') { parsed.has.push(norm(value)); return; }
      if (key === 'prioridade') { parsed.priority = norm(value); return; }
      if (key === 'antes') { parsed.before = value; return; }
      if (key === 'depois') { parsed.after = value; return; }
    }
    (neg ? parsed.negWords : parsed.words).push(norm(token.replace(/^#/, '')));
  });
  return parsed;
}
function noteMatchesParsed(n, parsed) {
  const hay = norm(n.title + ' ' + (n.isLocked ? '' : (n.contentText || '')) + ' ' + (n.tags || []).join(' '));
  if (!parsed.words.every((w) => hay.includes(w))) return false;
  if (!(parsed.phrases || []).every((p) => hay.includes(p))) return false;
  if ((parsed.negWords || []).some((w) => w && hay.includes(w.replace(/^#/, '')))) return false;
  if ((parsed.negPhrases || []).some((p) => p && hay.includes(p))) return false;
  if (parsed.tags.length) {
    const tags = (n.tags || []).map((t) => norm(t));
    if (!parsed.tags.every((t) => tags.some((x) => x === t || x.startsWith(t + '/')))) return false;
  }
  if (parsed.notebooks.length) {
    const nb = state.notebooks.find((x) => x.id === n.notebookId);
    const nbName = norm(nb ? nb.name : 'caixa de entrada');
    if (!parsed.notebooks.every((name) => nbName.includes(name))) return false;
  }
  for (const has of parsed.has) {
    const html = n.contentHtml || '';
    if (has === 'imagem' && !/<img[\s>]/i.test(html)) return false;
    if (has === 'tarefa' && !n.hasChecklist) return false;
    if (has === 'link' && !/<a[\s>]/i.test(html)) return false;
    if (has === 'audio' && !/<audio[\s>]/i.test(html)) return false;
    if (has === 'anexo' && !/class="attachment"/i.test(html)) return false;
    if (has === 'senha' && !n.isLocked) return false;
    if (has === 'favorita' && !n.isFavorite) return false;
    if (has === 'arquivada' && !n.isArchived) return false;
  }
  if (parsed.priority) {
    const map = { alta: 'high', media: 'medium', baixa: 'low', high: 'high', medium: 'medium', low: 'low' };
    if (n.priority !== (map[parsed.priority] || parsed.priority)) return false;
  }
  const updatedDay = String(n.updatedAt || '').slice(0, 10);
  if (parsed.before && !(updatedDay < parsed.before)) return false;
  if (parsed.after && !(updatedDay > parsed.after)) return false;
  return true;
}

/* ---------- 9) leitor embutido: imagem, texto e áudio ---------- */
function mediaKindOf(name, type) {
  const t = String(type || '');
  const n = String(name || '').toLowerCase();
  if (/^image\//.test(t) || /\.(png|jpe?g|gif|webp|bmp|svg|avif)$/.test(n)) return 'image';
  if (/^audio\//.test(t) || /\.(mp3|m4a|wav|ogg|oga|opus|aac|flac)$/.test(n)) return 'audio';
  if (/^text\//.test(t) || /\.(txt|md|markdown|json|csv|log|xml)$/.test(n)) return 'text';
  return null;
}
function openMediaPreview6(name, kind, loadBlob) {
  cleanupPdfPreview();
  const st = { name: name, blob: null, objectUrl: '', closed: false, pages: [] };
  pdfPreviewState = st;
  const wrap = document.createElement('div');
  wrap.className = 'media-viewer';
  const status = document.createElement('p');
  status.className = 'muted';
  status.textContent = '⏳ Buscando o arquivo…';
  wrap.appendChild(status);
  const icons = { image: '🖼️ ', audio: '🎵 ', text: '📄 ' };
  openModal((icons[kind] || '📎 ') + name, wrap, true);
  const run = async (retry) => {
    status.textContent = '⏳ Buscando o arquivo…';
    wrap.innerHTML = '';
    wrap.appendChild(status);
    try {
      st.blob = await loadBlob(!!retry);
      if (st.closed) return;
      wrap.innerHTML = '';
      if (kind === 'text') {
        const text = await st.blob.text();
        const pre = document.createElement('pre');
        pre.className = 'media-text';
        pre.textContent = text.length > 500000
          ? text.slice(0, 500000) + '\n\n… (texto cortado na prévia; baixe para ver inteiro)'
          : text;
        wrap.appendChild(pre);
      } else {
        st.objectUrl = URL.createObjectURL(st.blob);
        if (kind === 'image') {
          const img = document.createElement('img');
          img.className = 'media-image';
          img.src = st.objectUrl;
          img.alt = name;
          img.title = 'Toque para ampliar/reduzir';
          img.addEventListener('click', () => img.classList.toggle('zoomed'));
          wrap.appendChild(img);
        } else {
          const audio = document.createElement('audio');
          audio.className = 'media-audio';
          audio.controls = true;
          audio.src = st.objectUrl;
          wrap.appendChild(audio);
        }
      }
      const dl = document.createElement('button');
      dl.type = 'button'; dl.className = 'btn-primary btn-block';
      dl.textContent = '⬇ Baixar ' + name;
      dl.addEventListener('click', () => downloadFile(name, st.blob, st.blob.type));
      wrap.appendChild(dl);
    } catch (e) {
      if (st.closed) return;
      wrap.innerHTML = '';
      const text = document.createElement('p');
      text.textContent = '⚠️ Não foi possível abrir este arquivo aqui agora. O anexo continua na nota — confira a internet e tente de novo, ou baixe o arquivo.';
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button'; retryBtn.className = 'btn-primary btn-block';
      retryBtn.textContent = '🔄 Reconectar e tentar de novo';
      retryBtn.addEventListener('click', () => run(true));
      wrap.append(text, retryBtn);
    }
  };
  run(false);
}
const _openEmbeddedAttachment6 = openEmbeddedAttachment;
openEmbeddedAttachment = function (holder, action) {
  const kind = mediaKindOf(action.name, action.type);
  if (!kind) return _openEmbeddedAttachment6(holder, action);
  let blob;
  try { blob = dataUrlToBlob(action.href); }
  catch (e) {
    toast('⚠️ Este anexo embutido está danificado e não dá para abrir. O restante da nota continua normal.');
    return;
  }
  openMediaPreview6(action.name, kind, async () => blob);
};
const _openDriveAttachment6 = openDriveAttachment;
openDriveAttachment = async function (el) {
  const ref = driveElementRef(el);
  const kind = mediaKindOf(ref.name, ref.type);
  if (!kind) return _openDriveAttachment6(el);
  const loadBlob = async (retry) => {
    if (retry) {
      await getDriveAccessToken();
      return getDriveBlob(ref.id, { interactive: true, forceNetwork: true });
    }
    return getDriveBlob(ref.id, { interactive: true });
  };
  openMediaPreview6(ref.name, kind, loadBlob);
};

/* ---------- 11) backup automático levando os arquivos do Drive ---------- */
async function uploadCompleteBackupToDrive6(opts) {
  const o = opts || {};
  const refs = driveRefsInNotes();
  const unique = [];
  refs.forEach((r) => { if (!unique.some((x) => x.id === r.id)) unique.push(r); });
  if (!unique.length) return { ok: true, included: 0, failed: 0, skipped: true };
  await loadScript('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
  const zip = new window.JSZip();
  const data = backupData();
  data.complete = true;
  data.driveFiles = [];
  let included = 0, failed = 0;
  for (const ref of unique) {
    try {
      const blob = await getDriveBlob(ref.id, { interactive: !o.silent });
      const path = 'arquivos/' + ref.id + '-' + driveSafeFileName(ref.name, 'arquivo');
      zip.file(path, blob);
      data.driveFiles.push({ id: ref.id, name: ref.name, type: ref.type, kind: ref.kind, size: blob.size, path: path, encrypted: false });
      included++;
    } catch (e) { failed++; }
  }
  data.checksum = backupChecksum(data);
  zip.file('backup.json', JSON.stringify(data, null, 2));
  const blob = await zip.generateAsync({ type: 'blob' });
  const fileName = 'caderno-verde-backup-completo-' + todayIsoLocal() + '.zip';
  const ref = await tryStoreDriveFile(blob, fileName, 'application/zip', 'backup-complete',
    o.silent ? '' : 'Guardando backup completo (com arquivos) no seu Drive…');
  return { ok: !!ref, included: included, failed: failed, skipped: false };
}
const _runDriveBackup6 = runDriveBackup;
runDriveBackup = async function (opts) {
  const o = opts || {};
  const ok = await _runDriveBackup6(opts);
  if (!ok) return ok;
  /* Backup com senha: os arquivos não entram sem a senha — avisa claro. */
  if (state.settings.backupEncrypted) {
    if (!o.silent) toast('🔐 Backup protegido guardado. Atenção: os arquivos do Drive NÃO entraram nesta cópia (backup com senha). Para levar os arquivos, use “Fazer backup completo” nas configurações.', null, null, 14000);
    return ok;
  }
  try {
    const r = await uploadCompleteBackupToDrive6(o);
    if (r.skipped) return ok;
    if (r.ok && !r.failed) {
      if (!o.silent) toast('📦 Backup completo também guardado no Drive, com ' + r.included + ' arquivo(s) dentro ✓', null, null, 9000);
    } else {
      toast('⚠️ O backup das notas foi guardado, mas ' +
        (r.ok ? r.failed + ' arquivo(s) do Drive não entraram na cópia completa.' : 'a cópia completa com os arquivos do Drive não foi guardada.') +
        ' Confira a saúde do Drive nas configurações.', null, null, 14000);
    }
  } catch (e) {
    toast('⚠️ O backup das notas foi guardado, mas a cópia completa com os arquivos do Drive falhou agora. Tente de novo nas configurações.', null, null, 14000);
  }
  return ok;
};

/* ---------- 6) arrastar com o dedo (alça) + init da rodada ---------- */
function initTouchDrag6() {
  const list = $('#note-list');
  if (!list || list.dataset.touchDrag6) return;
  list.dataset.touchDrag6 = '1';
  let drag = null;
  let suppressClick = false;
  list.addEventListener('click', (e) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  list.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest ? e.target.closest('.grip') : null;
    if (!grip) return;
    const li = grip.closest('li[data-note-id]');
    if (!li) return;
    e.preventDefault();
    drag = { id: li.dataset.noteId, li: li, pointerId: e.pointerId, targetId: null, clone: null, started: false, y: e.clientY };
    try { grip.setPointerCapture(e.pointerId); } catch (err) {}
  });
  list.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.started && Math.abs(e.clientY - drag.y) < 6) return;
    if (!drag.started) {
      drag.started = true;
      drag.li.classList.add('dragging');
      const rect = drag.li.getBoundingClientRect();
      const clone = drag.li.cloneNode(true);
      clone.className = drag.li.className + ' touch-drag-clone';
      clone.style.width = rect.width + 'px';
      clone.style.left = rect.left + 'px';
      clone.style.top = rect.top + 'px';
      document.body.appendChild(clone);
      drag.clone = clone;
      drag.offsetY = e.clientY - rect.top;
    }
    e.preventDefault();
    if (drag.clone) drag.clone.style.top = (e.clientY - drag.offsetY) + 'px';
    const listRect = list.getBoundingClientRect();
    if (e.clientY < listRect.top + 56) list.scrollTop -= 14;
    else if (e.clientY > listRect.bottom - 56) list.scrollTop += 14;
    if (drag.clone) drag.clone.style.display = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    if (drag.clone) drag.clone.style.display = '';
    const targetLi = under && under.closest ? under.closest('#note-list li[data-note-id]') : null;
    $$('#note-list li.drag-over').forEach((x) => x.classList.remove('drag-over'));
    drag.targetId = null;
    if (targetLi && targetLi.dataset.noteId !== drag.id) {
      targetLi.classList.add('drag-over');
      drag.targetId = targetLi.dataset.noteId;
    }
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    if (d.clone) d.clone.remove();
    d.li.classList.remove('dragging');
    $$('#note-list li.drag-over').forEach((x) => x.classList.remove('drag-over'));
    if (d.started) {
      suppressClick = true;
      if (d.targetId) reorderNotes(d.id, d.targetId);
    }
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
}
function initRound6() {
  /* 10) trava automática ligada de fábrica: quem já usava com ela
   * desligada passa a ter 5 minutos uma única vez; desligar depois
   * nas configurações é respeitado (a marca fica salva). */
  if (!prefs.autoLockDefaultV2) {
    prefs.autoLockDefaultV2 = true;
    if (!prefs.autoLockMin) prefs.autoLockMin = 5;
    savePrefs();
  }
  /* 11) padrão novo da trava automática: 1 minuto. Antes o padrão de
   * fábrica era 5 e não havia marca de escolha explícita, então:
   * 5 min sem marca de escolha = padrão antigo -> migra para 1;
   * Nunca/15/30 só existem se a pessoa escolheu -> respeita. Depois
   * desta versão, salvar nas configurações marca autoLockExplicit e
   * até um 5 escolhido na mão passa a ser respeitado. */
  if (!prefs.autoLockDefaultV3) {
    prefs.autoLockDefaultV3 = true;
    if (!prefs.autoLockExplicit && Number(prefs.autoLockMin) === 5) prefs.autoLockMin = 1;
    savePrefs();
  }
  applyPrefs();
  const syncBtn = $('#btn-sync-now');
  if (syncBtn) syncBtn.addEventListener('click', syncNow6);
  const prefBtn = $('#btn-preferences');
  if (prefBtn) prefBtn.addEventListener('click', openSettingsModal);
  const ed = $('#note-editor');
  if (ed) ed.addEventListener('input', updateEditStateBadge);
  const title = $('#note-title');
  if (title) title.addEventListener('input', updateEditStateBadge);
  initTouchDrag6();
  updateSyncStatus();
  updateEditStateBadge();
}
document.addEventListener('DOMContentLoaded', initRound6);


/* =====================================================================
 * Rodada 2026-12-16-2 — organização visual aprovada na prévia.
 * ===================================================================== */
function initRound7() {
  const models = $('#btn-models-quick');
  if (models) models.addEventListener('click', (e) => {
    e.stopPropagation();
    const menuBtn = $('#btn-new-note-menu');
    if (menuBtn) menuBtn.click();
  });
  /* No pé da lateral, já conectado o botão sincroniza de verdade;
   * desconectado, ele continua sendo o "Conectar Google" de sempre. */
  const googleBtn = $('#btn-google-sync');
  if (googleBtn) googleBtn.addEventListener('click', (e) => {
    if (state.mode === 'cloud' && state.user && state.user.email) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      syncNow6();
    }
  }, true);
  /* Vista rara aberta pelo menu: "Mais ferramentas" abre junto para
   * a pessoa ver onde está; fechar na mão continua respeitado. */
  const more = $('#more-tools');
  if (more) {
    $$('.more-tools-nav .nav-item').forEach((b) => b.addEventListener('click', () => { more.open = true; }));
  }
}
document.addEventListener('DOMContentLoaded', initRound7);

/* Ordenar pelo menu da lista (no celular a fileira de controles some;
 * no computador o seletor continua onde estava). */
function initListSortMenu7() {
  const items = $$('.list-sort-item');
  const mark = () => items.forEach((b) => b.classList.toggle('active', b.dataset.sort === state.sort));
  items.forEach((b) => b.addEventListener('click', () => {
    const sel = $('#sort-select');
    if (sel) { sel.value = b.dataset.sort; sel.dispatchEvent(new Event('change', { bubbles: true })); }
    mark();
  }));
  const sel = $('#sort-select');
  if (sel) sel.addEventListener('change', mark);
  const menuBtn = $('#btn-list-menu');
  if (menuBtn) menuBtn.addEventListener('click', mark);
  mark();
}
document.addEventListener('DOMContentLoaded', initListSortMenu7);



/* =====================================================================
 * Ponte entre cadernos — Fase 1: Caderno Verde ligado à casa comum.
 * ---------------------------------------------------------------------
 * Desenho completo em ponte-cadernos/DESENHO.md (fora do app). Resumo:
 * - Casa comum = projeto Firebase dedicado "ponte-cadernos" (gratuito,
 *   sem cartão), segunda conexão ao lado da conexão normal do Verde.
 * - A chave da ponte nasce DESLIGADA neste aparelho. Desligada, o
 *   Caderno Verde se comporta exatamente como antes desta fase.
 * - Conectar a ponte é dentro do app, depois do PIN/biometria. A tela
 *   de bloqueio continua só com PIN/biometria, sem Google na entrada.
 * - Editar a mesma nota em dois cadernos: a edição mais recente fica na
 *   nota e a outra vira cópia "#conflito" — nenhum texto se perde.
 * - Exclusão definitiva só propaga com lápide (tombstone); nota que
 *   simplesmente não está na casa nunca apaga nada aqui.
 * - Nota com senha NÃO viaja. Se ganhar senha depois de viajar, a cópia
 *   aberta sai da casa comum e dos outros cadernos.
 * - Anexo do Drive: o id original nunca viaja (drive.file de um app não
 *   abre no outro). Nesta fase a nota viaja com aviso no lugar do anexo;
 *   a cópia do arquivo entra na fase de anexos.
 * - O mapa origem<->casa fica FORA das notas (localStorage próprio),
 *   porque normalizeNote descarta campo desconhecido dentro da nota.
 * ===================================================================== */
const PONTE_APP = 'verde';
const PONTE_CONFIG = {
  apiKey: 'AIzaSyD3CptpYPpqsGfme8Uyf5oCChdi2oL8L_A',
  authDomain: 'ponte-cadernos.firebaseapp.com',
  projectId: 'ponte-cadernos',
  storageBucket: 'ponte-cadernos.firebasestorage.app',
  messagingSenderId: '789954540262',
  appId: '1:789954540262:web:febdd1797cd8fd44694127'
};
const PONTE_KEY = 'caderno-verde-ponte-v1';
const PONTE_PRIO_PARA_COMUM = { high: 'alta', medium: 'media', low: 'baixa' };
const PONTE_PRIO_PARA_VERDE = { alta: 'high', media: 'medium', baixa: 'low' };

function ponteStoreDefault() {
  return {
    enabled: false,          // chave deste aparelho; nasce desligada
    backupAt: null,          // backup feito pelo painel da ponte
    dryRunAt: null,          // ensaio sem gravar feito
    dryRun: null,            // relatório do último ensaio
    migratedAt: null,
    lastSyncAt: null,
    lastError: '',
    map: {},                 // idLocal -> {sharedId, baseRev, baseHash, preserved, appliedReminderAt, driveHtml}
    books: {},               // idCadernoLocal -> {sharedBookId, baseRev}
    pendingDeletes: [],      // sharedIds aguardando confirmação (guarda de sumiço em massa)
    warnings: { senha: 0, grande: 0, local: 0, anexos: 0 }
  };
}
let ponteStore = (() => {
  try {
    const raw = JSON.parse(localStorage.getItem(PONTE_KEY) || 'null');
    if (raw && typeof raw === 'object') return Object.assign(ponteStoreDefault(), raw);
  } catch (e) {}
  return ponteStoreDefault();
})();
function ponteSaveStore() {
  safeSetItem(PONTE_KEY, JSON.stringify(ponteStore), 'o mapa da ponte entre cadernos');
}

const ponteState = {
  backend: null,
  user: null,              // {uid, email, name, photo} na casa comum
  configEnabled: true,     // interruptor geral da casa (ponteConfig/main)
  unsubscribers: [],
  listening: false,
  syncing: false,
  syncQueued: false,
  applying: false,         // aplicando o que veio da casa (não ecoar)
  panelEl: null,
  lastCounts: null,
  warnedMassDelete: false
};

/* ---------------- hash do conteúdo (impressão digital) ----------------
 * Mesmo espírito da prova isolada, com dois ajustes para a vida real:
 * - contentText NÃO entra: é texto derivado e cada caderno deriva do seu
 *   jeito; se entrasse, os cadernos ficariam se empurrando para sempre.
 * - entra o bookId (estável), não o nome: renomear a pasta não faz todas
 *   as notas dela "mudarem" de uma vez. */
async function ponteHash(texto) {
  const data = new TextEncoder().encode(String(texto));
  if (crypto && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Reserva sem Web Crypto: 64 caracteres hexadecimais determinísticos.
  let out = '';
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let round = 0; round < 8; round++) {
    for (let i = 0; i < data.length; i++) {
      h1 = Math.imul(h1 ^ data[i], 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (data[i] + round), 0x85ebca6b) >>> 0;
    }
    out += (h1 ^ h2).toString(16).padStart(8, '0');
  }
  return out.slice(0, 64);
}
async function ponteContentHash(draft) {
  const base = {
    title: draft.title || '',
    contentHtml: draft.contentHtml || '',
    bookId: draft.bookId || null,
    tags: [...(draft.tags || [])].sort(),
    favorite: !!draft.favorite,
    pinned: !!draft.pinned,
    archived: !!draft.archived,
    trashed: !!draft.trashed,
    priority: draft.priority || null,
    status: draft.status || null,
    dueDate: draft.dueDate || null,
    reminderAt: draft.reminderAt || null,
    order: draft.order == null ? null : draft.order,
    attachments: (draft.attachments || []).map((a) => a.ponteDriveId || a.nome || '')
  };
  return ponteHash(JSON.stringify(base));
}
function ponteSlug(nome) {
  return String(nome || 'geral').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'geral';
}

/* ---------------- anexos do Drive nesta fase ----------------
 * O id original nunca viaja. No lugar do anexo vai um aviso; o mapa
 * local guarda o HTML original para recolocar o anexo de verdade
 * quando a nota voltar editada de outro caderno. */
function ponteExtractDrive(html) {
  if (!html || !String(html).includes('data-drive-id')) {
    return { html: html || '', attachments: [], driveHtml: {} };
  }
  const div = document.createElement('div');
  div.innerHTML = html || '';
  const all = Array.from(div.querySelectorAll('[data-drive-id]'));
  const outermost = all.filter((el) => {
    let p = el.parentElement;
    while (p && p !== div) { if (p.hasAttribute && p.hasAttribute('data-drive-id')) return false; p = p.parentElement; }
    return true;
  });
  const attachments = [];
  const driveHtml = {};
  const seen = new Set();
  outermost.forEach((el, i) => {
    const driveId = el.getAttribute('data-drive-id') || '';
    const nome = el.getAttribute('data-drive-name') || el.getAttribute('alt') ||
      (el.textContent || '').trim().slice(0, 80) || 'anexo';
    const key = ponteSlug(nome) + '-' + i;
    driveHtml[key] = el.outerHTML;
    if (!seen.has(driveId)) {
      seen.add(driveId);
      attachments.push({
        nome: String(nome).slice(0, 200),
        tipo: el.getAttribute('data-drive-type') || el.tagName.toLowerCase(),
        tamanho: Number(el.getAttribute('data-drive-size')) || null,
        ponteDriveId: null,
        origem: PONTE_APP
      });
    }
    const ph = document.createElement('p');
    ph.className = 'attachment';
    ph.setAttribute('data-ponte-anexo', key);
    ph.textContent = '📎 Anexo "' + nome + '" ficou no Caderno Verde (a cópia pela ponte chega na fase de anexos).';
    el.replaceWith(ph);
  });
  return { html: div.innerHTML, attachments: attachments.slice(0, 20), driveHtml };
}
function ponteRestoreDrive(html, driveHtml) {
  if (!driveHtml || !Object.keys(driveHtml).length) return html || '';
  const div = document.createElement('div');
  div.innerHTML = html || '';
  div.querySelectorAll('[data-ponte-anexo]').forEach((el) => {
    const original = driveHtml[el.getAttribute('data-ponte-anexo')];
    if (!original) return;
    const holder = document.createElement('div');
    holder.innerHTML = original;
    if (holder.firstElementChild) el.replaceWith(holder.firstElementChild);
  });
  return div.innerHTML;
}

/* ---------------- tradução Verde -> formato comum ---------------- */
function ponteNoteSkipReason(n) {
  if (n.isLocked || isEncryptedHtml(n.contentHtml)) return 'senha';
  if (n.localOnly) return 'local';
  if ((n.contentHtml || '').length > 900000) return 'grande';
  return null;
}
async function ponteSharedBookIdFor(nb) {
  const entry = ponteStore.books[nb.id];
  if (entry && entry.sharedBookId) return entry.sharedBookId;
  const hash = await ponteHash(ponteSlug(nb.name));
  return 'livro-' + hash.slice(0, 16);
}
const ponteDraftCache = new Map();
async function ponteBuildDraft(n) {
  const cacheKey = [n.id, n.updatedAt, n.title, n.notebookId, (n.tags || []).join(','),
    n.isFavorite, n.isPinned, n.isArchived, n.trashedAt, n.priority, n.dueDate,
    n.reminderAt, n.status, n.ord, (n.contentHtml || '').length,
    ponteStore.map[n.id] ? ponteStore.map[n.id].baseRev : 0,
    n.notebookId && ponteStore.books[n.notebookId] ? ponteStore.books[n.notebookId].sharedBookId : ''].join('|');
  const cached = ponteDraftCache.get(cacheKey);
  if (cached) return cached;
  const built = await ponteBuildDraftFresh(n);
  if (ponteDraftCache.size > 500) ponteDraftCache.clear();
  ponteDraftCache.set(cacheKey, built);
  return built;
}
async function ponteBuildDraftFresh(n) {
  const entry = ponteStore.map[n.id] || null;
  const preserved = (entry && entry.preserved) || {};
  const nb = n.notebookId ? state.notebooks.find((x) => x.id === n.notebookId) : null;
  const extracted = ponteExtractDrive(n.contentHtml || '');
  // Lembrete: a data viaja, mas só o caderno de origem apita. Se o
  // lembrete veio de outro caderno e aqui ninguém mexeu, ele volta
  // como estava (preservado), sem apitar aqui.
  let reminderAt = n.reminderAt || null;
  let reminderOriginApp = reminderAt ? PONTE_APP : null;
  if (preserved.reminderOriginApp && preserved.reminderOriginApp !== PONTE_APP &&
      entry && (n.reminderAt || null) === (entry.appliedReminderAt || null)) {
    reminderAt = preserved.reminderAt || null;
    reminderOriginApp = preserved.reminderOriginApp;
  }
  const draft = {
    sharedId: entry ? entry.sharedId : PONTE_APP + ':' + n.id,
    schemaVersion: 1,
    title: String(n.title || '').slice(0, 500),
    contentHtml: extracted.html,
    contentText: plainTextOf(extracted.html).slice(0, 300000),
    bookId: nb ? await ponteSharedBookIdFor(nb) : null,
    bookName: nb ? String(nb.name || 'Sem nome').slice(0, 120) : 'Caixa de entrada',
    tags: (n.tags || []).map((t) => String(t).replace(/^#/, '')).slice(0, 50),
    favorite: !!n.isFavorite,
    pinned: !!n.isPinned,
    archived: !!n.isArchived,
    trashed: !!n.trashedAt,
    trashedAt: n.trashedAt || null,
    priority: PONTE_PRIO_PARA_COMUM[n.priority] || null,
    // Situação: 'fazer' viaja vazio; fazendo/feito vão como doing/done
    // (o Anotaí traduz de volta). Situação desconhecida vinda de outro
    // caderno fica preservada enquanto aqui ninguém mexer.
    status: n.status === 'fazendo' ? 'doing' : n.status === 'feito' ? 'done'
      : (preserved.status && entry && entry.appliedStatus === 'fazer' &&
         !['doing', 'done', 'fazendo', 'feito', 'fazer', 'todo'].includes(preserved.status)
         ? preserved.status : null),
    dueDate: n.dueDate || null,
    reminderAt: reminderAt,
    reminderOriginApp: reminderOriginApp,
    order: typeof n.ord === 'number' ? n.ord : null,
    createdAt: n.createdAt || nowIso(),
    editedAt: n.updatedAt || nowIso(),
    rev: 1,
    updatedByApp: PONTE_APP,
    contentHash: '',
    attachments: extracted.attachments,
    origins: { verde: n.id },
    conflictOf: null,
    conflictReason: null
  };
  draft.contentHash = await ponteContentHash(draft);
  return { draft, driveHtml: extracted.driveHtml, entry };
}

/* ---------------- lógica de decisão na casa (transação) ----------------
 * A mesma da prova isolada (49/49), agora sobre a transação de verdade.
 * tx = { getNote(id), getTombstone(id), setNote(doc), deleteNote(id),
 *        setTombstone(doc), getBook(id), setBook(doc) }
 * Todas as leituras acontecem antes das gravações. */
async function ponteConflictCopy(tx, loser, reason) {
  const copyId = String(loser.sharedId).slice(0, 170) + '--conflito-' + String(loser.contentHash || '').slice(0, 8);
  const existing = await tx.getNote(copyId);
  if (existing) return existing;
  const tags = [...new Set([...(loser.tags || []), 'conflito'])].slice(0, 50);
  if (!tags.includes('conflito')) tags[tags.length - 1] = 'conflito';
  const copy = Object.assign({}, loser, {
    sharedId: copyId,
    title: (String(loser.title || 'Sem título').slice(0, 470) + ' (cópia de conflito)').slice(0, 500),
    tags: tags,
    rev: 1,
    conflictOf: loser.sharedId,
    conflictReason: reason,
    origins: {}
  });
  copy.contentHash = await ponteContentHash(copy);
  tx.setNote(copy);
  return copy;
}
async function ponteTxPutNote(tx, draft, baseRev) {
  const tomb = await tx.getTombstone(draft.sharedId);
  const existing = await tx.getNote(draft.sharedId);
  if (tomb) {
    if (draft.contentHash === tomb.lastHash) return { status: 'bloqueada-por-lapide', main: null, copy: null };
    const copy = await ponteConflictCopy(tx, draft, 'exclusao');
    return { status: 'bloqueada-por-lapide-com-copia', main: null, copy: copy };
  }
  if (!existing) {
    const doc = Object.assign({}, draft, { rev: 1 });
    tx.setNote(doc);
    return { status: 'criada', main: doc, copy: null };
  }
  if (existing.contentHash === draft.contentHash) {
    const origins = Object.assign({}, existing.origins || {}, draft.origins || {});
    if (JSON.stringify(origins) !== JSON.stringify(existing.origins || {})) {
      tx.setNote(Object.assign({}, existing, { origins: origins })); // só metadado, mesma revisão
    }
    return { status: 'sem-mudanca', main: Object.assign({}, existing, { origins: origins }), copy: null };
  }
  if (baseRev === existing.rev) {
    const doc = Object.assign({}, draft, {
      rev: existing.rev + 1,
      origins: Object.assign({}, existing.origins || {}, draft.origins || {})
    });
    tx.setNote(doc);
    return { status: 'atualizada', main: doc, copy: null };
  }
  // Edição simultânea: a mais recente fica, a outra vira cópia.
  const incomingWins = draft.editedAt > existing.editedAt ||
    (draft.editedAt === existing.editedAt && draft.contentHash > existing.contentHash);
  if (incomingWins) {
    const copy = await ponteConflictCopy(tx, existing, 'edicao');
    const doc = Object.assign({}, draft, {
      rev: existing.rev + 1,
      origins: Object.assign({}, existing.origins || {}, draft.origins || {})
    });
    tx.setNote(doc);
    return { status: 'conflito', main: doc, copy: copy, winner: PONTE_APP };
  }
  const copy = await ponteConflictCopy(tx, draft, 'edicao');
  return { status: 'conflito', main: existing, copy: copy, winner: existing.updatedByApp };
}
async function ponteTxDeleteNote(tx, sharedId, opts) {
  const o = opts || {};
  const tomb = await tx.getTombstone(sharedId);
  if (tomb) return { status: 'ja-excluida', copy: null };
  const existing = await tx.getNote(sharedId);
  let copy = null;
  // Editou em outro caderno ao mesmo tempo: o texto vira cópia antes de
  // excluir. Exceção: nota que ganhou senha (reason 'cifrada') — a cópia
  // aberta tem que sair da casa, sem deixar cópia aberta para trás.
  if (existing && !o.semCopia && o.baseRev !== existing.rev && existing.contentHash !== o.lastHash) {
    copy = await ponteConflictCopy(tx, existing, 'exclusao');
  }
  const rev = (existing ? existing.rev : (o.baseRev || 0)) + 1;
  tx.setTombstone({
    sharedId: sharedId,
    rev: rev,
    deletedAt: o.deletedAt || nowIso(),
    deletedByApp: PONTE_APP,
    lastHash: existing ? existing.contentHash : (o.lastHash || null),
    reason: o.reason || null
  });
  if (existing) tx.deleteNote(sharedId);
  return { status: 'excluida', copy: copy };
}
async function ponteTxPutBook(tx, book, baseRev) {
  const existing = await tx.getBook(book.sharedBookId);
  if (!existing) {
    const doc = Object.assign({}, book, { rev: 1 });
    tx.setBook(doc);
    return { status: 'criado', main: doc };
  }
  const same = existing.name === book.name && (existing.color || null) === (book.color || null) &&
    !!existing.deleted === !!book.deleted && (existing.order == null ? null : existing.order) === (book.order == null ? null : book.order);
  if (same) return { status: 'sem-mudanca', main: existing };
  if (baseRev === existing.rev || String(book.editedAt || '') >= String(existing.editedAt || '')) {
    const doc = Object.assign({}, book, { rev: existing.rev + 1 });
    tx.setBook(doc);
    return { status: 'atualizado', main: doc };
  }
  return { status: 'conflito', main: existing };
}

/* ---------------- backend: casa comum de verdade (Firestore) ---------------- */
function ponteRealBackend() {
  let app2 = null, auth2 = null, db2 = null;
  function init() {
    if (app2) return true;
    if (typeof firebase === 'undefined') return false;
    try {
      app2 = firebase.apps.find((a) => a.name === 'ponte') || firebase.initializeApp(PONTE_CONFIG, 'ponte');
      auth2 = app2.auth();
      db2 = app2.firestore();
      try {
        db2.enablePersistence({ synchronizeTabs: true }).catch(() => {});
      } catch (e) {}
      return true;
    } catch (e) {
      console.error('Ponte: falha ao iniciar a segunda conexão:', e);
      return false;
    }
  }
  function base() { return db2.collection('users').doc(ponteState.user.uid); }
  function refs() {
    const b = base();
    return {
      notes: b.collection('sharedNotes'),
      books: b.collection('sharedBooks'),
      tombstones: b.collection('tombstones'),
      config: b.collection('ponteConfig').doc('main')
    };
  }
  function transact(fn) {
    const r = refs();
    return db2.runTransaction(async (tx) => {
      const api = {
        getNote: async (id) => { const s = await tx.get(r.notes.doc(id)); return s.exists ? Object.assign({ sharedId: s.id }, s.data()) : null; },
        getTombstone: async (id) => { const s = await tx.get(r.tombstones.doc(id)); return s.exists ? Object.assign({ sharedId: s.id }, s.data()) : null; },
        getBook: async (id) => { const s = await tx.get(r.books.doc(id)); return s.exists ? Object.assign({ sharedBookId: s.id }, s.data()) : null; },
        setNote: (doc) => tx.set(r.notes.doc(doc.sharedId), cleanDoc(doc)),
        deleteNote: (id) => tx.delete(r.notes.doc(id)),
        setTombstone: (doc) => tx.set(r.tombstones.doc(doc.sharedId), cleanDoc(doc)),
        setBook: (doc) => tx.set(r.books.doc(doc.sharedBookId), cleanDoc(doc))
      };
      return fn(api);
    });
  }
  function listen(col, cb, errCb) {
    const r = refs();
    const target = col === 'config' ? r.config : r[col];
    return target.onSnapshot((snap) => {
      if (col === 'config') { cb(snap.exists ? snap.data() : null); return; }
      cb(snap.docs.map((d) => Object.assign({ id: d.id }, d.data())));
    }, errCb);
  }
  return {
    init: init,
    onAuth: (cb) => { if (!init()) { cb(null); return () => {}; } return auth2.onAuthStateChanged(cb); },
    // Sem async/await antes da janelinha: ela abre direto no clique.
    // A conexão já foi iniciada ao carregar (ponteStartAuthWatch), então
    // o clique não gasta o gesto iniciando o Firebase da casa comum.
    signIn: () => {
      if (!init()) throw new Error('ponte-sem-firebase');
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      return auth2.signInWithPopup(provider).then((cred) => cred && cred.user);
    },
    // Reserva da janelinha bloqueada: mesma aba vai ao Google e volta.
    signInRedirect: () => {
      if (!init()) throw new Error('ponte-sem-firebase');
      const provider = new firebase.auth.GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      return auth2.signInWithRedirect(provider);
    },
    getRedirectResult: () => {
      if (!init()) throw new Error('ponte-sem-firebase');
      return auth2.getRedirectResult();
    },
    signOut: async () => { if (auth2) await auth2.signOut(); },
    listen: listen,
    transact: transact,
    findByHash: async (hash) => {
      const snap = await refs().notes.where('contentHash', '==', hash).limit(5).get();
      return snap.docs.map((d) => Object.assign({ sharedId: d.id }, d.data()));
    },
    setConfig: async (enabled) => { await refs().config.set({ enabled: !!enabled, editedAt: nowIso() }); },
    getAll: async (col) => {
      const snap = await refs()[col].get();
      return snap.docs.map((d) => Object.assign({ id: d.id }, d.data()));
    }
  };
}
function ponteBackend() {
  if (!ponteState.backend) {
    // Ponto de injeção só para teste isolado (casa em memória).
    ponteState.backend = (typeof window !== 'undefined' && window.__PONTE_TEST_BACKEND__) || ponteRealBackend();
  }
  return ponteState.backend;
}
function ponteErrorText(e) {
  const code = e && e.code ? String(e.code) : '';
  if (code.includes('permission-denied')) return 'A casa comum recusou o acesso. Confira se a ponte está conectada com o seu e-mail Google.';
  if (code.includes('unavailable') || code.includes('network')) return 'Sem conexão com a casa comum agora. As notas ficam neste aparelho e a ponte tenta de novo quando a internet voltar.';
  if (code.includes('invalid-argument')) return 'A casa comum recusou uma nota (grande demais ou campo fora do formato). Ela continua só neste caderno.';
  if (code.includes('popup-closed') || code.includes('cancelled')) return 'A janela do Google foi fechada antes de conectar a ponte.';
  if (code.includes('popup-blocked') || code.includes('operation-not-supported') || code.includes('web-storage-unsupported')) return 'O navegador bloqueou a janelinha do Google e também não deixou ir pela mesma aba. Confira a internet e toque em conectar de novo.';
  if (String(e && e.message || '').includes('ponte-sem-firebase')) return 'A casa comum não está disponível agora. Confira a internet, recarregue a página e tente de novo.';
  if (code.includes('resource-exhausted')) return 'A cota gratuita da casa comum acabou por hoje. A ponte pausa e volta amanhã; nada se perde.';
  return 'Não foi possível falar com a casa comum agora. Nada foi apagado; tente de novo em instantes.';
}

/* ---------------- conectar / desconectar (só dentro, depois do PIN) ---------------- */
let ponteAuthStarted = false;
function ponteStartAuthWatch() {
  if (ponteAuthStarted) return;
  ponteAuthStarted = true;
  ponteBackend().onAuth(async (user) => {
    if (user) {
      const email = String(user.email || '').toLowerCase();
      if (!emailAllowed(email)) {
        try { await ponteBackend().signOut(); } catch (e) {}
        ponteState.user = null;
        toast('⚠️ A ponte só aceita a sua conta Google. Desconectei a conta diferente sem sincronizar nada.');
        ponteRefreshPanel();
        return;
      }
      ponteState.user = { uid: user.uid, email: user.email, name: user.displayName || '', photo: user.photoURL || '' };
    } else {
      ponteState.user = null;
      ponteStopListeners();
    }
    ponteRefreshPanel();
    ponteMaybeStart();
  });
}
/* Conectar a ponte: janelinha direto no clique (sem await antes) e, se
 * o navegador bloquear, reserva automática pela mesma aba — sem pedir
 * para mexer em configuração do navegador e sem falha silenciosa. */
function ponteConnect() {
  if (!state.pinUnlocked) { showLockScreen(); return; }
  ponteStartAuthWatch();
  const backend = ponteBackend();
  let popupPromise;
  try {
    popupPromise = backend.signIn();
  } catch (e) {
    console.error('Ponte: conectar falhou:', e);
    toast('⚠️ ' + ponteErrorText(e), null, null, 9000);
    ponteRefreshPanel();
    return;
  }
  Promise.resolve(popupPromise).then((user) => {
    if (!user) {
      toast('⚠️ O Google não confirmou a conta da ponte. Toque em conectar de novo.', null, null, 9000);
      ponteRefreshPanel();
      return;
    }
    toast('🌉 Ponte conectada com a sua conta Google.');
    ponteRefreshPanel();
  }).catch(async (e) => {
    if (googlePopupBlocked(e) && typeof backend.signInRedirect === 'function') {
      markGoogleRedirect('ponte');
      toast('O navegador bloqueou a janelinha do Google. Sem problema: vou abrir o Google nesta mesma aba e já volto para cá.', null, null, 9000);
      try {
        await backend.signInRedirect();
        return; // a página sai para o Google; o retorno é tratado ao carregar
      } catch (e2) {
        clearGoogleRedirect('ponte');
        console.error('Ponte: reserva pela mesma aba falhou:', e2);
        toast('⚠️ ' + ponteErrorText(e2), null, null, 9000);
        ponteRefreshPanel();
        return;
      }
    }
    console.error('Ponte: conectar falhou:', e);
    toast('⚠️ ' + ponteErrorText(e), null, null, 9000);
    ponteRefreshPanel();
  });
}
/* Volta do Google pela mesma aba no conectar da ponte. A conta continua
 * travada no e-mail autorizado; nada desbloqueia sozinho — o painel só
 * reabre depois do PIN/biometria (showGoogleRedirectNotice). */
async function ponteHandleRedirectReturn() {
  const pending = readGoogleRedirect();
  if (!pending || pending.kind !== 'ponte') return;
  clearGoogleRedirect('ponte');
  const backend = ponteBackend();
  if (typeof backend.getRedirectResult !== 'function') {
    queueGoogleRedirectNotice('ponte', false,
      'Você voltou do Google, mas não deu para confirmar a conta da ponte. Desbloqueie, abra o painel da ponte e toque em conectar de novo.');
    return;
  }
  try {
    const result = await backend.getRedirectResult();
    const user = (result && result.user) || null;
    if (!user) {
      queueGoogleRedirectNotice('ponte', false,
        'O Google não confirmou a conta da ponte ao voltar para o Caderno Verde. Desbloqueie e toque em conectar no painel da ponte para tentar de novo.');
      ponteRefreshPanel();
      return;
    }
    const email = String(user.email || '').toLowerCase();
    if (!emailAllowed(email)) {
      try { await backend.signOut(); } catch (e) {}
      ponteState.user = null;
      queueGoogleRedirectNotice('ponte', false,
        'A ponte só aceita a sua conta Google. Desconectei a conta diferente sem sincronizar nada.');
      ponteRefreshPanel();
      return;
    }
    ponteState.user = { uid: user.uid, email: user.email, name: user.displayName || '', photo: user.photoURL || '' };
    queueGoogleRedirectNotice('ponte', true,
      'Ponte conectada com a sua conta Google (' + user.email + ').');
    ponteRefreshPanel();
    ponteMaybeStart();
  } catch (e) {
    console.error('Ponte: retorno do Google falhou:', e);
    queueGoogleRedirectNotice('ponte', false, ponteErrorText(e));
    ponteRefreshPanel();
  }
}
async function ponteDisconnect() {
  ponteStopListeners();
  try { await ponteBackend().signOut(); } catch (e) {}
  ponteState.user = null;
  toast('Ponte desconectada neste aparelho. Nada foi apagado.');
  ponteRefreshPanel();
}

/* ---------------- aplicar o que vem da casa ---------------- */
function ponteLocalIdFor(sharedId, doc) {
  for (const localId of Object.keys(ponteStore.map)) {
    if (ponteStore.map[localId].sharedId === sharedId) return localId;
  }
  if (doc && doc.origins && doc.origins.verde && state.notes.some((n) => n.id === doc.origins.verde)) {
    return doc.origins.verde;
  }
  return null;
}
function ponteNotebookIdForBook(bookId) {
  if (!bookId) return null;
  for (const nbId of Object.keys(ponteStore.books)) {
    if (ponteStore.books[nbId].sharedBookId === bookId) {
      return state.notebooks.some((nb) => nb.id === nbId) ? nbId : null;
    }
  }
  return null;
}
async function ponteApplyRemoteNote(doc, localId) {
  const entry = ponteStore.map[localId] || {};
  const html = sanitizeHtml(ponteRestoreDrive(doc.contentHtml || '', entry.driveHtml));
  const originOther = doc.reminderOriginApp && doc.reminderOriginApp !== PONTE_APP;
  const patch = {
    id: localId,
    notebookId: ponteNotebookIdForBook(doc.bookId),
    title: doc.title || '',
    contentHtml: html,
    contentText: doc.contentText || plainTextOf(html),
    tags: Array.isArray(doc.tags) ? doc.tags : [],
    isFavorite: !!doc.favorite,
    isPinned: !!doc.pinned,
    isArchived: !!doc.archived,
    isLocked: false,
    priority: PONTE_PRIO_PARA_VERDE[doc.priority] || null,
    status: ['fazendo', 'doing', 'em andamento'].includes(doc.status) ? 'fazendo'
      : ['feito', 'done', 'concluida', 'concluída', 'completed'].includes(doc.status) ? 'feito' : 'fazer',
    dueDate: doc.dueDate || null,
    reminderAt: originOther ? null : (doc.reminderAt || null),
    trashedAt: doc.trashed ? (doc.trashedAt || doc.editedAt || nowIso()) : null,
    ord: typeof doc.order === 'number' ? doc.order : undefined,
    createdAt: doc.createdAt || nowIso(),
    updatedAt: doc.editedAt || nowIso()
  };
  const existing = state.notes.find((n) => n.id === localId);
  if (existing && typeof patch.ord !== 'number') patch.ord = existing.ord;
  ponteState.applying = true;
  try {
    upsertNote(patch);
    if (state.mode === 'cloud') saveDoc('notes', normalizeNote(Object.assign({}, existing || {}, patch)));
  } finally { ponteState.applying = false; }
  ponteStore.map[localId] = {
    sharedId: doc.sharedId,
    baseRev: doc.rev,
    baseHash: doc.contentHash,
    preserved: { status: doc.status || null, reminderAt: doc.reminderAt || null, reminderOriginApp: doc.reminderOriginApp || null },
    appliedStatus: patch.status,
    appliedReminderAt: patch.reminderAt,
    driveHtml: entry.driveHtml || {}
  };
  // Hash do que ficou AQUI (após a limpeza de HTML da casa): se nada
  // mudar localmente, o envio reconhece e não ecoa de volta.
  const applied = state.notes.find((n) => n.id === localId);
  if (applied && !ponteNoteSkipReason(applied)) {
    try {
      const built = await ponteBuildDraft(applied);
      ponteStore.map[localId].localHash = built.draft.contentHash;
    } catch (e) {}
  }
  ponteSaveStore();
  if (state.openNoteId === localId && !editorState.dirty) renderEditor();
}
function ponteRemoveLocalNote(localId, sharedId) {
  const n = state.notes.find((x) => x.id === localId);
  ponteState.applying = true;
  try {
    state.notes = state.notes.filter((x) => x.id !== localId);
    if (state.mode === 'cloud' && n && !n.localOnly) deleteDoc('notes', localId);
    else if (state.mode === 'local') persist();
    if (state.openNoteId === localId) state.openNoteId = null;
  } finally { ponteState.applying = false; }
  delete ponteStore.map[localId];
  ponteStore.pendingDeletes = ponteStore.pendingDeletes.filter((id) => id !== sharedId);
  ponteSaveStore();
}
function ponteNotesLoaded() { return state.mode === 'local' || state.cloudLoaded; }
async function ponteOnRemoteNotes(docs) {
  if (!ponteStore.enabled || !state.pinUnlocked) return;
  if (!ponteNotesLoaded()) { ponteState.pullPending = true; return; }
  let changed = false;
  for (const doc of docs) {
    const sharedId = doc.sharedId || doc.id;
    if (ponteStore.pendingDeletes.includes(sharedId)) continue;
    const localId = ponteLocalIdFor(sharedId, doc);
    if (!localId) {
      // Nota nova vinda de outro caderno (ou cópia de conflito).
      const newId = (doc.origins && doc.origins.verde && !state.notes.some((n) => n.id === doc.origins.verde))
        ? doc.origins.verde : uid();
      await ponteApplyRemoteNote(doc, newId);
      changed = true;
      continue;
    }
    const entry = ponteStore.map[localId];
    const local = state.notes.find((n) => n.id === localId);
    if (!local) continue;
    if (entry && entry.baseRev === doc.rev && entry.baseHash === doc.contentHash) continue;
    if (local.isLocked || isEncryptedHtml(local.contentHtml)) continue; // senha manda: push resolve com lápide 'cifrada'
    // Mudou aqui desde a última sincronização E mudou na casa: não
    // sobrescreve — o envio resolve e preserva cópia de conflito.
    if (entry && !ponteNoteSkipReason(local)) {
      const built = await ponteBuildDraft(local);
      if (built.draft.contentHash === doc.contentHash) {
        entry.baseRev = doc.rev; entry.baseHash = doc.contentHash;
        ponteSaveStore();
        continue;
      }
      if (built.draft.contentHash !== entry.baseHash && built.draft.contentHash !== entry.localHash && doc.rev !== entry.baseRev) {
        ponteScheduleSync('conflito');
        continue;
      }
    }
    if (state.openNoteId === localId && (editorState.dirty || editorHasFocus())) {
      ponteScheduleSync('editor-aberto');
      continue;
    }
    await ponteApplyRemoteNote(doc, localId);
    changed = true;
  }
  if (changed) { scheduleRenderAll(); ponteRefreshPanel(); }
}
function ponteOnRemoteBooks(docs) {
  if (!ponteStore.enabled || !state.pinUnlocked) return;
  if (!ponteNotesLoaded()) { ponteState.pullPending = true; return; }
  let changed = false;
  docs.forEach((doc) => {
    const sharedBookId = doc.sharedBookId || doc.id;
    let nbId = null;
    for (const id of Object.keys(ponteStore.books)) {
      if (ponteStore.books[id].sharedBookId === sharedBookId) nbId = id;
    }
    if (!nbId && !doc.deleted) {
      const byName = state.notebooks.find((nb) => norm(nb.name) === norm(doc.name) && !ponteStore.books[nb.id]);
      if (byName) nbId = byName.id;
    }
    if (doc.deleted) {
      if (nbId && state.notebooks.some((nb) => nb.id === nbId)) {
        // Pasta excluída em outro caderno: notas caem na Caixa de entrada.
        state.notes.filter((n) => n.notebookId === nbId).forEach((n) => {
          saveNotePatch(Object.assign({}, n, { notebookId: null, updatedAt: nowIso() }));
        });
        state.notebooks = state.notebooks.filter((nb) => nb.id !== nbId);
        if (state.mode === 'cloud') deleteDoc('notebooks', nbId); else persist();
        changed = true;
      }
      if (nbId) delete ponteStore.books[nbId];
      ponteSaveStore();
      return;
    }
    if (!nbId) {
      const nb = normalizeNotebook({
        id: uid(), name: doc.name || 'Sem nome', color: doc.color || NOTEBOOK_COLORS[0],
        icon: '📗', isPinned: false, parentId: null,
        ord: typeof doc.order === 'number' ? doc.order : null,
        createdAt: nowIso(), updatedAt: doc.editedAt || nowIso()
      });
      ponteState.applying = true;
      try {
        upsertNotebook(nb);
        if (state.mode === 'cloud') saveDoc('notebooks', nb);
      } finally { ponteState.applying = false; }
      nbId = nb.id;
      changed = true;
    } else {
      const nb = state.notebooks.find((x) => x.id === nbId);
      const localNewer = nb && String(nb.updatedAt || '') > String(doc.editedAt || '');
      if (nb && !localNewer && (nb.name !== doc.name || (doc.color && nb.color !== doc.color))) {
        const patch = Object.assign({}, nb, { name: doc.name, color: doc.color || nb.color, updatedAt: doc.editedAt || nowIso() });
        ponteState.applying = true;
        try {
          upsertNotebook(patch);
          if (state.mode === 'cloud') saveDoc('notebooks', patch);
        } finally { ponteState.applying = false; }
        changed = true;
      }
    }
    ponteStore.books[nbId] = { sharedBookId: sharedBookId, baseRev: doc.rev };
    ponteSaveStore();
  });
  if (changed) scheduleRenderAll();
}
async function ponteOnRemoteTombstones(docs) {
  if (!ponteStore.enabled || !state.pinUnlocked) return;
  if (!ponteNotesLoaded()) { ponteState.pullPending = true; return; }
  let changed = false;
  for (const doc of docs) {
    const sharedId = doc.sharedId || doc.id;
    const localId = ponteLocalIdFor(sharedId, null);
    if (!localId) continue;
    const local = state.notes.find((n) => n.id === localId);
    if (!local) { delete ponteStore.map[localId]; ponteSaveStore(); continue; }
    const entry = ponteStore.map[localId] || {};
    if (!ponteNoteSkipReason(local)) {
      const built = await ponteBuildDraft(local);
      if (built.draft.contentHash !== entry.baseHash && built.draft.contentHash !== entry.localHash && built.draft.contentHash !== doc.lastHash) {
        // Editou aqui sem saber da exclusão: o envio preserva o texto
        // como cópia de conflito e só então a nota sai daqui.
        ponteScheduleSync('lapide');
        continue;
      }
    }
    ponteRemoveLocalNote(localId, sharedId);
    changed = true;
    toast('🌉 Uma nota excluída em outro caderno também saiu daqui.');
  }
  if (changed) { scheduleRenderAll(); ponteRefreshPanel(); }
}

/* ---------------- enviar o que mudou aqui ---------------- */
function ponteCanSync() {
  return ponteStore.enabled && ponteState.user && state.pinUnlocked && ponteState.configEnabled &&
    (state.mode === 'local' || state.cloudLoaded);
}
let ponteSyncTimer = null;
function ponteScheduleSync(reason) {
  if (!ponteStore.enabled) return;
  clearTimeout(ponteSyncTimer);
  ponteSyncTimer = setTimeout(() => { ponteSyncNow(reason).catch(() => {}); }, 1200);
}
async function pontePushBooks(counts) {
  const backend = ponteBackend();
  for (const nb of state.notebooks) {
    const sharedBookId = await ponteSharedBookIdFor(nb);
    const entry = ponteStore.books[nb.id];
    const book = {
      sharedBookId: sharedBookId,
      name: String(nb.name || 'Sem nome').slice(0, 120),
      color: nb.color || null,
      order: typeof nb.ord === 'number' ? nb.ord : null,
      rev: 1,
      deleted: false,
      editedAt: nb.updatedAt || nowIso(),
      updatedByApp: PONTE_APP
    };
    const result = await backend.transact((tx) => ponteTxPutBook(tx, book, entry ? entry.baseRev : 0));
    ponteStore.books[nb.id] = { sharedBookId: result.main.sharedBookId, baseRev: result.main.rev };
    if (result.status === 'criado' || result.status === 'atualizado') counts.cadernos++;
    if (result.status === 'conflito' && result.main.name !== nb.name) {
      const patch = Object.assign({}, nb, { name: result.main.name, updatedAt: result.main.editedAt || nowIso() });
      upsertNotebook(patch);
      if (state.mode === 'cloud') saveDoc('notebooks', patch);
    }
  }
  // Pasta que sumiu daqui: marca excluída na casa (nota nenhuma some).
  for (const nbId of Object.keys(ponteStore.books)) {
    if (state.notebooks.some((nb) => nb.id === nbId)) continue;
    const entry = ponteStore.books[nbId];
    const book = {
      sharedBookId: entry.sharedBookId, name: 'Pasta excluída', color: null, order: null,
      rev: 1, deleted: true, editedAt: nowIso(), updatedByApp: PONTE_APP
    };
    await backend.transact((tx) => ponteTxPutBook(tx, book, entry.baseRev));
    delete ponteStore.books[nbId];
    counts.cadernos++;
  }
  ponteSaveStore();
}
async function pontePushNote(n, counts) {
  const backend = ponteBackend();
  const skip = ponteNoteSkipReason(n);
  const entry = ponteStore.map[n.id];
  if (skip) {
    counts[skip === 'senha' ? 'senha' : skip === 'grande' ? 'grande' : 'local']++;
    if (entry && skip === 'senha') {
      // Ganhou senha depois de viajar: a cópia aberta sai da casa.
      await backend.transact((tx) => ponteTxDeleteNote(tx, entry.sharedId, {
        baseRev: entry.baseRev, lastHash: entry.baseHash, reason: 'cifrada', semCopia: true
      }));
      delete ponteStore.map[n.id];
      ponteSaveStore();
      counts.saiuPorSenha++;
    }
    return;
  }
  const built = await ponteBuildDraft(n);
  const draft = built.draft;
  if (draft.attachments.length) counts.anexos += draft.attachments.length;
  if (entry && (entry.baseHash === draft.contentHash || entry.localHash === draft.contentHash)) { counts.iguais++; return; }
  if (!entry) {
    // Migração: nota idêntica já trazida por outro caderno não duplica.
    const iguais = await backend.findByHash(draft.contentHash);
    const adotavel = iguais.find((d) => d.title === draft.title &&
      !(d.origins && d.origins.verde && d.origins.verde !== n.id) &&
      !Object.keys(ponteStore.map).some((id) => ponteStore.map[id].sharedId === (d.sharedId || d.id)));
    if (adotavel) {
      const sharedId = adotavel.sharedId || adotavel.id;
      const main = await backend.transact(async (tx) => {
        const existing = await tx.getNote(sharedId);
        if (!existing) return null;
        const origins = Object.assign({}, existing.origins || {}, { verde: n.id });
        tx.setNote(Object.assign({}, existing, { origins: origins }));
        return Object.assign({}, existing, { origins: origins });
      });
      if (main) {
        ponteStore.map[n.id] = {
          sharedId: sharedId, baseRev: main.rev, baseHash: draft.contentHash,
          preserved: { status: main.status || null, reminderAt: main.reminderAt || null, reminderOriginApp: main.reminderOriginApp || null },
          appliedStatus: n.status || 'fazer',
          appliedReminderAt: n.reminderAt || null, driveHtml: built.driveHtml, localHash: draft.contentHash
        };
        ponteSaveStore();
        counts.adotadas++;
        return;
      }
    }
  }
  const result = await backend.transact((tx) => ponteTxPutNote(tx, draft, entry ? entry.baseRev : 0));
  if (result.status === 'bloqueada-por-lapide' || result.status === 'bloqueada-por-lapide-com-copia') {
    ponteRemoveLocalNote(n.id, draft.sharedId);
    counts.excluidas++;
    if (result.copy) counts.conflitos++;
    return;
  }
  const main = result.main;
  if (result.status === 'conflito') {
    counts.conflitos++;
    if (result.winner !== PONTE_APP) {
      // A edição do outro caderno venceu: aplica aqui (a nossa está na cópia).
      await ponteApplyRemoteNote(main, n.id);
      return;
    }
  }
  ponteStore.map[n.id] = {
    sharedId: main.sharedId,
    baseRev: main.rev,
    baseHash: main.contentHash,
    preserved: { status: main.status || null, reminderAt: main.reminderAt || null, reminderOriginApp: main.reminderOriginApp || null },
    appliedStatus: n.status || 'fazer',
    appliedReminderAt: n.reminderAt || null,
    driveHtml: built.driveHtml,
    localHash: draft.contentHash
  };
  ponteSaveStore();
  if (result.status === 'criada') counts.criadas++;
  else if (result.status === 'atualizada' || result.status === 'conflito') counts.atualizadas++;
  else counts.iguais++;
}
async function pontePushDeletes(counts, force) {
  const backend = ponteBackend();
  const missing = Object.keys(ponteStore.map).filter((localId) => !state.notes.some((n) => n.id === localId));
  if (!missing.length) { ponteStore.pendingDeletes = []; ponteSaveStore(); return; }
  // Guarda: sumiço em massa pode ser falha de leitura, não exclusão.
  const mapped = Object.keys(ponteStore.map).length;
  if (!force && missing.length > Math.max(5, Math.ceil(mapped / 2))) {
    ponteStore.pendingDeletes = missing.map((id) => ponteStore.map[id].sharedId);
    ponteSaveStore();
    if (!ponteState.warnedMassDelete) {
      ponteState.warnedMassDelete = true;
      toast('⚠️ Muitas notas sumiram de uma vez aqui (' + missing.length + '). Por segurança, a ponte NÃO excluiu nada nos outros cadernos. Confira no painel da ponte.');
    }
    counts.pendentesExclusao = missing.length;
    return;
  }
  ponteState.warnedMassDelete = false;
  for (const localId of missing) {
    const entry = ponteStore.map[localId];
    const result = await backend.transact((tx) => ponteTxDeleteNote(tx, entry.sharedId, {
      baseRev: entry.baseRev, lastHash: entry.baseHash
    }));
    if (result.copy) counts.conflitos++;
    delete ponteStore.map[localId];
    counts.excluidas++;
  }
  ponteStore.pendingDeletes = [];
  ponteSaveStore();
}
async function ponteSyncNow(reason, forceDeletes) {
  if (!ponteCanSync()) return null;
  if (ponteState.syncing) { ponteState.syncQueued = true; return null; }
  ponteState.syncing = true;
  const counts = { criadas: 0, atualizadas: 0, adotadas: 0, iguais: 0, excluidas: 0, conflitos: 0,
    senha: 0, grande: 0, local: 0, anexos: 0, cadernos: 0, saiuPorSenha: 0, pendentesExclusao: 0, erros: 0 };
  try {
    await pontePushBooks(counts);
    for (const n of [...state.notes]) {
      try { await pontePushNote(n, counts); }
      catch (e) {
        counts.erros++;
        console.error('Ponte: erro ao enviar nota:', e);
        ponteStore.lastError = ponteErrorText(e);
      }
    }
    await pontePushDeletes(counts, !!forceDeletes);
    ponteStore.lastSyncAt = nowIso();
    if (!counts.erros) ponteStore.lastError = '';
    ponteStore.warnings = { senha: counts.senha, grande: counts.grande, local: counts.local, anexos: counts.anexos };
    ponteSaveStore();
    ponteState.lastCounts = counts;
    if (counts.conflitos) {
      toast('🌉 Edição ao mesmo tempo em dois cadernos: a mais recente ficou na nota e a outra virou cópia com etiqueta #conflito. Nenhum texto se perdeu.');
    }
    if (counts.saiuPorSenha) {
      toast('🔐 Nota que ganhou senha saiu da ponte: a cópia aberta foi retirada da casa comum.');
    }
    if (counts.erros) toast('⚠️ ' + ponteStore.lastError);
    scheduleRenderAll();
    ponteRefreshPanel();
    return counts;
  } catch (e) {
    console.error('Ponte: sincronização falhou:', e);
    ponteStore.lastError = ponteErrorText(e);
    ponteSaveStore();
    toast('⚠️ ' + ponteStore.lastError);
    ponteRefreshPanel();
    return counts;
  } finally {
    ponteState.syncing = false;
    if (ponteState.syncQueued) {
      ponteState.syncQueued = false;
      ponteScheduleSync('fila');
    }
  }
}

/* ---------------- ouvintes da casa ---------------- */
function ponteStartListeners() {
  if (ponteState.listening || !ponteState.user) return;
  const backend = ponteBackend();
  const onErr = (e) => {
    console.error('Ponte: erro ao ouvir a casa comum:', e);
    ponteStore.lastError = ponteErrorText(e);
    ponteSaveStore();
    ponteRefreshPanel();
  };
  ponteState.unsubscribers = [
    backend.listen('books', ponteOnRemoteBooks, onErr),
    backend.listen('notes', (docs) => { ponteOnRemoteNotes(docs).catch(onErr); }, onErr),
    backend.listen('tombstones', (docs) => { ponteOnRemoteTombstones(docs).catch(onErr); }, onErr),
    backend.listen('config', (cfg) => {
      const enabled = !cfg || cfg.enabled !== false;
      if (enabled !== ponteState.configEnabled) {
        ponteState.configEnabled = enabled;
        toast(enabled ? '🌉 Ponte retomada em todos os cadernos.' : '🌉 Ponte pausada em todos os cadernos (interruptor geral). Nada foi apagado.');
        ponteRefreshPanel();
        if (enabled) ponteScheduleSync('retomada');
      }
    }, onErr)
  ];
  ponteState.listening = true;
}
function ponteStopListeners() {
  ponteState.unsubscribers.forEach((u) => { try { u(); } catch (e) {} });
  ponteState.unsubscribers = [];
  ponteState.listening = false;
}
async function pontePullAll() {
  if (!ponteStore.enabled || !ponteState.user || !state.pinUnlocked || !ponteNotesLoaded()) return;
  const backend = ponteBackend();
  if (!backend.getAll) return;
  ponteState.pullPending = false;
  ponteOnRemoteBooks(await backend.getAll('books'));
  await ponteOnRemoteNotes(await backend.getAll('notes'));
  await ponteOnRemoteTombstones(await backend.getAll('tombstones'));
}
function ponteMaybeStart() {
  if (!ponteStore.enabled || !state.pinUnlocked) return;
  ponteStartAuthWatch();
  if (ponteState.user) {
    ponteStartListeners();
    ponteScheduleSync('abertura');
  }
}
function ponteOnUnlock() { ponteMaybeStart(); }
function ponteOnLock() { ponteStopListeners(); }

/* ---------------- ensaio sem gravar (dry-run) ---------------- */
function ponteDryRun() {
  const report = { total: state.notes.length, viajam: 0, senha: 0, grande: 0, local: 0,
    cadernos: state.notebooks.length, anexosDrive: 0, titulosRepetidos: 0 };
  const titles = {};
  state.notes.forEach((n) => {
    const skip = ponteNoteSkipReason(n);
    if (skip) report[skip === 'senha' ? 'senha' : skip === 'grande' ? 'grande' : 'local']++;
    else report.viajam++;
    if ((n.contentHtml || '').includes('data-drive-id')) report.anexosDrive++;
    const t = norm(n.title || '');
    if (t) titles[t] = (titles[t] || 0) + 1;
  });
  report.titulosRepetidos = Object.values(titles).filter((c) => c > 1).length;
  ponteStore.dryRun = report;
  ponteStore.dryRunAt = nowIso();
  ponteSaveStore();
  return report;
}
function ponteBackupOk() {
  if (ponteStore.backupAt) return true;
  const last = state.settings && state.settings.lastBackupAt;
  return !!(last && (Date.now() - new Date(last).getTime()) < 7 * 24 * 3600 * 1000);
}

/* ---------------- ligar / desligar ---------------- */
async function ponteEnable() {
  if (!state.pinUnlocked) { showLockScreen(); return; }
  if (!ponteState.user) { toast('Conecte a ponte com o seu Google primeiro (botão no painel).'); return; }
  if (!ponteBackupOk()) { toast('Faça o backup primeiro (botão no painel). Sem backup conferido, a ponte não migra.'); return; }
  if (!ponteStore.dryRunAt) { toast('Faça o ensaio sem gravar primeiro, para ver o que vai viajar.'); return; }
  const ok = await appConfirm(
    'Ligar a ponte neste aparelho?\n\n' +
    'As notas sem senha do Caderno Verde vão para a casa comum e passam a conversar com os outros cadernos. ' +
    'Nada é apagado aqui. Nota com senha fica fora. Desligar depois é um toque e não apaga nada.',
    { title: '🌉 Ponte entre cadernos', okText: 'Ligar a ponte' });
  if (!ok) return;
  ponteStore.enabled = true;
  if (!ponteStore.migratedAt) ponteStore.migratedAt = nowIso();
  ponteSaveStore();
  ponteStartListeners();
  ponteRefreshPanel();
  const counts = await ponteSyncNow('migracao');
  if (counts) {
    toast('🌉 Ponte ligada: ' + (counts.criadas + counts.atualizadas) + ' nota(s) enviada(s), ' +
      counts.adotadas + ' já estava(m) na casa, ' + counts.senha + ' com senha ficou(aram) fora.');
  }
  // A confirmação usa o mesmo modal e substitui o painel: reabre para a
  // pessoa ver o estado ligado sem precisar caçar o botão de novo.
  if (!ponteState.panelEl || !document.body.contains(ponteState.panelEl)) openPontePanel();
  else ponteRefreshPanel();
}
function ponteDisable() {
  ponteStore.enabled = false;
  ponteSaveStore();
  ponteStopListeners();
  toast('Ponte desligada neste aparelho. Nada foi apagado; religar alcança o que mudou no meio-tempo.');
  ponteRefreshPanel();
}

/* ---------------- painel da ponte (sem poluição visual) ---------------- */
function ponteStatusText() {
  if (!ponteStore.enabled) return 'Desligada neste aparelho — o Caderno Verde está como sempre foi.';
  if (!ponteState.user) return 'Ligada, mas sem conectar com o Google neste aparelho.';
  if (!ponteState.configEnabled) return 'Pausada pelo interruptor geral (vale para todos os cadernos).';
  const parts = ['Ligada e conectada (' + ponteState.user.email + ').'];
  if (ponteStore.lastSyncAt) parts.push('Última sincronização: ' + fmtDateTime(ponteStore.lastSyncAt) + '.');
  const w = ponteStore.warnings || {};
  if (w.senha) parts.push(w.senha + ' nota(s) com senha fora da ponte.');
  if (w.grande) parts.push(w.grande + ' nota(s) grande(s) demais fora da ponte.');
  if (ponteStore.pendingDeletes.length) parts.push(ponteStore.pendingDeletes.length + ' exclusão(ões) aguardando a sua confirmação.');
  if (ponteStore.lastError) parts.push('Último aviso: ' + ponteStore.lastError);
  return parts.join(' ');
}
function ponteButton(label, className, fn) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = className; b.textContent = label;
  b.addEventListener('click', fn);
  return b;
}
function ponteRenderPanel(wrap) {
  wrap.innerHTML = '';
  const intro = document.createElement('p');
  intro.className = 'muted';
  intro.textContent = 'Editou uma nota num caderno, muda nos outros. A ponte usa uma "casa comum" gratuita no Firebase, só com a sua conta Google. Nota com senha não viaja. Desligar não apaga nada.';
  wrap.appendChild(intro);
  const status = document.createElement('p');
  status.className = 'ponte-status';
  status.textContent = ponteStatusText();
  wrap.appendChild(status);

  if (!ponteState.user) {
    wrap.appendChild(ponteButton('🌉 Conectar ponte com o meu Google', 'btn-primary', ponteConnect));
  } else {
    const who = document.createElement('p');
    who.className = 'muted';
    who.textContent = 'Conectado na casa comum como ' + ponteState.user.email + '.';
    wrap.appendChild(who);
  }

  if (!ponteStore.enabled) {
    const steps = document.createElement('div');
    steps.className = 'ponte-steps';
    const backupInfo = ponteBackupOk()
      ? 'Backup recente conferido ✓'
      : 'Ainda sem backup recente.';
    steps.innerHTML =
      '<p><strong>Antes de ligar:</strong></p>' +
      '<p class="muted">1) Backup — ' + esc(backupInfo) + '</p>' +
      '<p class="muted">2) Ensaio sem gravar — ' + (ponteStore.dryRunAt ? 'feito em ' + esc(fmtDateTime(ponteStore.dryRunAt)) + ' ✓' : 'ainda não feito.') + '</p>';
    wrap.appendChild(steps);
    wrap.appendChild(ponteButton('💾 Fazer backup agora', 'btn-ghost', async () => {
      await exportBackupZip();
      ponteStore.backupAt = nowIso();
      ponteSaveStore();
      ponteRefreshPanel();
    }));
    const dryBtn = ponteButton('🔎 Ensaiar sem gravar nada', 'btn-ghost', () => {
      const r = ponteDryRun();
      ponteRefreshPanel();
      toast('Ensaio: ' + r.viajam + ' nota(s) viajam, ' + r.senha + ' com senha fora, ' +
        r.grande + ' grande(s) fora, ' + r.cadernos + ' caderno(s). Nada foi gravado.');
    });
    wrap.appendChild(dryBtn);
    if (ponteStore.dryRun) {
      const r = ponteStore.dryRun;
      const rep = document.createElement('p');
      rep.className = 'muted ponte-report';
      rep.textContent = 'Ensaio: ' + r.total + ' nota(s) no total · ' + r.viajam + ' viajam · ' +
        r.senha + ' com senha ficam fora · ' + r.grande + ' grande(s) demais ficam fora · ' +
        r.cadernos + ' caderno(s) · ' + r.anexosDrive + ' nota(s) com anexo do Drive (viajam com aviso no lugar do anexo, por enquanto)' +
        (r.titulosRepetidos ? ' · ' + r.titulosRepetidos + ' título(s) repetido(s) — nota parecida não é fundida sozinha.' : '.');
      wrap.appendChild(rep);
    }
    const enableBtn = ponteButton('🌉 Ligar a ponte neste aparelho', 'btn-primary', ponteEnable);
    enableBtn.disabled = !ponteState.user || !ponteBackupOk() || !ponteStore.dryRunAt;
    if (enableBtn.disabled) enableBtn.title = 'Conecte a ponte, faça o backup e o ensaio primeiro.';
    wrap.appendChild(enableBtn);
  } else {
    wrap.appendChild(ponteButton('☁ Sincronizar a ponte agora', 'btn-primary', async () => {
      await pontePullAll().catch(() => {});
      const counts = await ponteSyncNow('manual');
      if (counts) toast('🌉 Ponte sincronizada.');
      ponteRefreshPanel();
    }));
    if (ponteStore.pendingDeletes.length) {
      wrap.appendChild(ponteButton('🗑️ Confirmar as ' + ponteStore.pendingDeletes.length + ' exclusões pendentes', 'btn-ghost', async () => {
        const ok = await appConfirm('Confirmar que essas notas foram excluídas de verdade aqui? Elas sairão também dos outros cadernos.',
          { title: 'Exclusões pendentes', okText: 'Confirmar exclusões', danger: true });
        if (ok) await ponteSyncNow('exclusoes-confirmadas', true);
        ponteRefreshPanel();
      }));
    }
    wrap.appendChild(ponteButton(
      ponteState.configEnabled ? '⏸️ Pausar a ponte em todos os cadernos' : '▶️ Retomar a ponte em todos os cadernos',
      'btn-ghost', async () => {
        try {
          await ponteBackend().setConfig(!ponteState.configEnabled);
          toast(ponteState.configEnabled ? 'Ponte pausada em todos os cadernos.' : 'Ponte retomada em todos os cadernos.');
        } catch (e) { toast('⚠️ ' + ponteErrorText(e)); }
        ponteRefreshPanel();
      }));
    wrap.appendChild(ponteButton('Desligar a ponte neste aparelho', 'btn-ghost', ponteDisable));
  }
  if (ponteState.user) {
    wrap.appendChild(ponteButton('Desconectar a ponte neste aparelho', 'btn-ghost', ponteDisconnect));
  }
}
function ponteRefreshPanel() {
  if (ponteState.panelEl && document.body.contains(ponteState.panelEl)) {
    ponteRenderPanel(ponteState.panelEl);
  }
  const line = $('#ponte-settings-status');
  if (line) line.textContent = ponteStatusText();
}
function openPontePanel() {
  if (!state.pinUnlocked) { showLockScreen(); return; }
  ponteStartAuthWatch();
  const wrap = document.createElement('div');
  wrap.className = 'ponte-panel';
  ponteState.panelEl = wrap;
  ponteRenderPanel(wrap);
  openModal('🌉 Ponte entre cadernos', wrap);
}

/* Entradas sem poluição: um botão dentro de "Mais ferramentas" (já
 * recolhido) e uma seção nas Configurações. Nada novo na tela principal. */
function initPonte() {
  const btn = $('#btn-ponte');
  if (btn) btn.addEventListener('click', openPontePanel);
  ponteStartAuthWatch();
  ponteHandleRedirectReturn();
  ponteMaybeStart();
  // Envio com respiro: qualquer salvamento local agenda uma conferência
  // da ponte (o hash decide o que realmente mudou; nada grava à toa).
  setInterval(() => {
    if (ponteStore.enabled && ponteState.user && state.pinUnlocked && !ponteState.applying) {
      if (ponteState.pullPending && ponteNotesLoaded()) pontePullAll().catch(() => {});
      ponteScheduleSync('rotina');
    }
  }, 20000);
}
document.addEventListener('DOMContentLoaded', initPonte);

/* Seção nas Configurações, sem mexer no resto da tela. */
(function () {
  const original = appendSettingsExtras;
  appendSettingsExtras = function (wrap) {
    original(wrap);
    const sec = settingsSection('🌉 Ponte entre cadernos');
    const p = document.createElement('p');
    p.className = 'muted';
    p.id = 'ponte-settings-status';
    p.textContent = ponteStatusText();
    sec.appendChild(p);
    sec.appendChild(ponteButton('Abrir o painel da ponte', 'btn-ghost', () => { closeModal(); openPontePanel(); }));
    wrap.appendChild(sec);
  };
})();

/* Superfície pequena para teste isolado e diagnóstico. */
window.CadernoVerdePonte = {
  openPanel: openPontePanel,
  status: ponteStatusText,
  syncNow: () => ponteSyncNow('teste'),
  dryRun: ponteDryRun,
  store: () => JSON.parse(JSON.stringify(ponteStore)),
  _tx: { putNote: ponteTxPutNote, deleteNote: ponteTxDeleteNote, putBook: ponteTxPutBook },
  _hash: ponteContentHash
};

/* ---------- Excluir todas as notas (pedido dele, na barra de ações) ----------
   Move todas as notas ativas para a lixeira pelo caminho normal
   (saveNotePatch com trashedAt), que a sincronização e a ponte entendem.
   Notas com senha (isLocked) ficam. Confirmação forte com contagem,
   aviso da ponte, backup antes e digitar EXCLUIR. */
function deleteAllNotesTargets() {
  return state.notes.filter((n) => !n.trashedAt && !n.isLocked);
}
function deleteAllNotesProtected() {
  return state.notes.filter((n) => !n.trashedAt && n.isLocked).length;
}
function doDeleteAllNotes() {
  const notes = deleteAllNotesTargets();
  const ids = notes.map((n) => n.id);
  notes.forEach((n) => saveNotePatch({ ...n, trashedAt: nowIso(), updatedAt: nowIso() }));
  if (notes.some((n) => n.id === state.openNoteId)) state.openNoteId = null;
  state.selectedIds = [];
  renderAll();
  const left = deleteAllNotesProtected();
  toast(notes.length + (notes.length === 1 ? ' nota movida para a lixeira.' : ' notas movidas para a lixeira.')
    + (left ? ' ' + left + ' protegida(s) com senha ficaram.' : ''),
    'Desfazer', () => undoTrash(ids), 10000);
  return notes.length;
}
function askDeleteAllNotes() {
  const notes = deleteAllNotesTargets();
  const prot = deleteAllNotesProtected();
  const trash = state.notes.filter((n) => n.trashedAt).length;
  if (!notes.length) {
    toast(prot ? 'Só restam notas protegidas com senha — elas não são excluídas por aqui.' : 'Não há notas para excluir.');
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'app-dialog';
  const text = document.createElement('p');
  text.className = 'app-dialog-text';
  text.textContent = 'Isso move ' + notes.length + ' nota(s) para a lixeira deste caderno. '
    + 'Dá para restaurar de lá depois; excluir de vez é na lixeira.'
    + (prot ? ' ' + prot + ' nota(s) protegida(s) com senha ficam — este botão não mexe nelas.' : '')
    + (trash ? ' As ' + trash + ' nota(s) que já estão na lixeira não são mexidas.' : '')
    + ' Se a ponte estiver ligada, a exclusão pode se espalhar para os outros cadernos.'
    + ' Para confirmar, digite EXCLUIR:';
  wrap.appendChild(text);
  const backupBtn = document.createElement('button');
  backupBtn.type = 'button'; backupBtn.className = 'btn-ghost app-dialog-btn';
  backupBtn.textContent = '⇩ Fazer backup antes';
  backupBtn.addEventListener('click', () => exportBackupZip());
  wrap.appendChild(backupBtn);
  const input = document.createElement('input');
  input.type = 'text'; input.placeholder = 'EXCLUIR'; input.autocomplete = 'off';
  input.setAttribute('aria-label', 'Digite EXCLUIR para confirmar');
  wrap.appendChild(input);
  const row = document.createElement('div');
  row.className = 'app-dialog-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button'; cancel.className = 'btn-ghost app-dialog-btn'; cancel.textContent = 'Cancelar';
  cancel.addEventListener('click', closeModal);
  const ok = document.createElement('button');
  ok.type = 'button'; ok.className = 'btn-danger app-dialog-btn'; ok.textContent = 'Excluir todas';
  ok.addEventListener('click', () => {
    if (input.value.trim().toUpperCase() !== 'EXCLUIR') {
      toast('Não excluiu nada: faltou digitar EXCLUIR.');
      return;
    }
    closeModal();
    doDeleteAllNotes();
  });
  row.appendChild(cancel); row.appendChild(ok);
  wrap.appendChild(row);
  openModal('Excluir todas as notas', wrap);
  setTimeout(() => input.focus(), 30);
}
(function wireDeleteAllNotes() {
  const btn = document.getElementById('btn-delete-all-notes');
  if (btn && !btn.dataset.cvDelAll) {
    btn.dataset.cvDelAll = '1';
    btn.addEventListener('click', askDeleteAllNotes);
  }
})();
window.__cvDeleteAllNotes = { ask: askDeleteAllNotes, targets: deleteAllNotesTargets, doIt: doDeleteAllNotes };
