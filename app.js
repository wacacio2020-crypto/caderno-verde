/* Caderno Verde — versão independente (estática, sem build)
 * Login Google + Firestore quando o Firebase está configurado;
 * localStorage como fallback quando não está.
 * Nenhuma dependência do Muse aqui: só JS puro + Firebase via CDN.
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
function snippet(html) {
  const div = document.createElement('div'); div.innerHTML = html || '';
  return (div.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140);
}
let toastTimer = null;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
}

const CFG = (window.CADERNO_VERDE_CONFIG || {});
const FB_CONFIG = CFG.FIREBASE_CONFIG || {};
const FB_ALLOWED_EMAILS = (CFG.ALLOWED_EMAILS || []).map((e) => String(e).toLowerCase());
const FIREBASE_READY = !!CFG.CONFIGURED && typeof firebase !== 'undefined' && FB_CONFIG.apiKey;
const NOTEBOOK_COLORS = ['#00a82d', '#2563eb', '#7c3aed', '#db2777', '#d97706', '#0891b2', '#dc2626', '#4d7c0f'];
const LOCAL_KEY = 'caderno-verde-local-v1';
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
  notebooks: [],            // {id, name, color, createdAt, updatedAt}
  notes: [],                // {id, notebookId, title, contentHtml, contentText, tags[], isFavorite, isPinned, reminderAt, trashedAt, createdAt, updatedAt}
  view: 'home',             // home | inbox | favorites | reminders | trash | notebook
  viewNotebookId: null,
  viewTag: null,
  query: '',
  sort: 'updated',
  openNoteId: null,
  saveTimer: null,
  unsubscribers: []
};

/* ---------------- armazenamento local ---------------- */
function loadLocal() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return { notebooks: [], notes: [] };
    const data = JSON.parse(raw);
    return { notebooks: data.notebooks || [], notes: data.notes || [] };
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

/* ---------------- Firebase ---------------- */
let db = null, auth = null;
function initFirebase() {
  if (!FIREBASE_READY) return false;
  try {
    if (!firebase.apps.length) firebase.initializeApp(FB_CONFIG);
    auth = firebase.auth();
    db = firebase.firestore();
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
  const cols = userCollections();
  state.unsubscribers.forEach((u) => { try { u(); } catch (e) {} });
  state.unsubscribers = [
    cols.notebooks.orderBy('createdAt').onSnapshot((snap) => {
      state.notebooks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
    }, (e) => console.error('Erro ao ouvir cadernos:', e)),
    cols.notes.orderBy('updatedAt', 'desc').onSnapshot((snap) => {
      state.notes = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderAll();
    }, (e) => console.error('Erro ao ouvir notas:', e))
  ];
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
  showLogin();
}
function enterApp(user, mode) {
  state.mode = mode;
  state.user = user;
  $('#login-screen').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#user-name').textContent = user.name || user.email || 'Modo local';
  const photo = $('#user-photo');
  if (user.photo) { photo.src = user.photo; photo.classList.remove('hidden'); }
  else photo.classList.add('hidden');
  const sync = $('#sync-status');
  if (mode === 'cloud') {
    sync.textContent = '☁️ Nuvem: sincronizado com o Firebase';
    sync.className = 'sync-status cloud';
  } else {
    sync.textContent = '💾 Modo local — configure o Firebase para sincronizar na nuvem';
    sync.className = 'sync-status local';
  }
  if (mode === 'local') {
    const data = loadLocal();
    state.notebooks = data.notebooks; state.notes = data.notes;
  }
  state.view = 'home'; state.viewNotebookId = null; state.viewTag = null; state.openNoteId = null;
  renderAll();
}
function showLogin() {
  $('#app').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  $('#firebase-warning').classList.toggle('hidden', FIREBASE_READY);
  $('#btn-local').classList.toggle('hidden', false);
}

/* ---------------- dados ---------------- */
const activeNotes = () => state.notes.filter((n) => !n.trashedAt);
const trashedNotes = () => state.notes.filter((n) => n.trashedAt);
const allTags = () => {
  const set = new Set();
  activeNotes().forEach((n) => (n.tags || []).forEach((t) => set.add(t)));
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
};
function setSaveStatus(s) {
  const el = $('#save-status'); if (!el) return;
  if (s === 'saving') el.textContent = 'Salvando…';
  else if (s === 'saved') el.textContent = state.mode === 'cloud' ? 'Salvo na nuvem ✓' : 'Salvo neste navegador ✓';
  else if (s === 'error') el.textContent = 'Erro ao salvar — tente de novo';
  else el.textContent = '';
}
function upsertNote(patch) {
  const i = state.notes.findIndex((n) => n.id === patch.id);
  if (i >= 0) state.notes[i] = { ...state.notes[i], ...patch };
  else state.notes.unshift(patch);
  if (state.mode === 'local') persist();
}
function upsertNotebook(patch) {
  const i = state.notebooks.findIndex((n) => n.id === patch.id);
  if (i >= 0) state.notebooks[i] = { ...state.notebooks[i], ...patch };
  else state.notebooks.push(patch);
  if (state.mode === 'local') persist();
}
function newNote(overrides) {
  const note = {
    id: uid(), notebookId: state.viewNotebookId || null,
    title: '', contentHtml: '', contentText: '', tags: [],
    isFavorite: false, isPinned: false, reminderAt: null, trashedAt: null,
    createdAt: nowIso(), updatedAt: nowIso(), ...overrides
  };
  upsertNote(note);
  if (state.mode === 'cloud') saveDoc('notes', note);
  return note;
}
function newNotebook(name, color) {
  const nb = { id: uid(), name: name.trim(), color: color || NOTEBOOK_COLORS[0], createdAt: nowIso(), updatedAt: nowIso() };
  upsertNotebook(nb);
  if (state.mode === 'cloud') saveDoc('notebooks', nb);
  return nb;
}
function matchesQuery(n) {
  const q = norm(state.query.trim());
  if (!q) return true;
  const hay = norm(n.title + ' ' + (n.contentText || '') + ' ' + (n.tags || []).join(' '));
  return hay.includes(q);
}
function filteredNotes() {
  let list = activeNotes().filter(matchesQuery);
  if (state.view === 'inbox') list = list.filter((n) => !n.notebookId);
  if (state.view === 'favorites') list = list.filter((n) => n.isFavorite);
  if (state.view === 'reminders') list = list.filter((n) => n.reminderAt);
  if (state.view === 'notebook') list = list.filter((n) => n.notebookId === state.viewNotebookId);
  if (state.viewTag) list = list.filter((n) => (n.tags || []).includes(state.viewTag));
  if (state.view === 'trash') list = trashedNotes().filter(matchesQuery);
  const sort = state.sort;
  list.sort((a, b) => {
    if (sort === 'title') return (a.title || 'Sem título').localeCompare(b.title || 'Sem título', 'pt-BR');
    if (sort === 'created') return new Date(a.createdAt) - new Date(b.createdAt);
    return new Date(b.updatedAt) - new Date(a.updatedAt);
  });
  list.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
  return list;
}
function viewTitle() {
  if (state.view === 'home') return 'Início';
  if (state.view === 'inbox') return 'Caixa de entrada';
  if (state.view === 'favorites') return 'Favoritos';
  if (state.view === 'reminders') return 'Lembretes';
  if (state.view === 'trash') return 'Lixeira';
  if (state.view === 'notebook') {
    const nb = state.notebooks.find((x) => x.id === state.viewNotebookId);
    return nb ? nb.name : 'Caderno';
  }
  return 'Notas';
}

/* ---------------- renderização ---------------- */
function renderAll() {
  renderSidebar();
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  $('#view-home').classList.toggle('hidden', state.view !== 'home' || state.openNoteId);
  $('#view-list').classList.toggle('hidden', state.view === 'home' || !!state.openNoteId);
  $('#view-editor').classList.toggle('hidden', !state.openNoteId);
  if (state.openNoteId) renderEditor();
  else if (state.view === 'home') renderHome();
  else renderList();
  $('#sidebar').classList.remove('open');
}
function renderSidebar() {
  const ul = $('#notebook-list'); ul.innerHTML = '';
  state.notebooks.forEach((nb) => {
    const count = activeNotes().filter((n) => n.notebookId === nb.id).length;
    const li = document.createElement('li');
    li.innerHTML = '<button type="button" data-nb="' + nb.id + '">' +
      '<span class="dot" style="background:' + esc(nb.color) + '"></span>' +
      '<span>' + esc(nb.name) + '</span><span class="count">' + count + '</span></button>' +
      '<span class="nb-actions"><button type="button" data-rename="' + nb.id + '" title="Renomear">✏️</button>' +
      '<button type="button" data-del-nb="' + nb.id + '" title="Excluir caderno">🗑️</button></span>';
    li.querySelector('[data-nb]').addEventListener('click', () => {
      state.view = 'notebook'; state.viewNotebookId = nb.id; state.viewTag = null; state.openNoteId = null; renderAll();
    });
    li.querySelector('[data-rename]').addEventListener('click', (ev) => {
      ev.stopPropagation();
      const name = prompt('Novo nome do caderno:', nb.name);
      if (name && name.trim()) {
        const patch = { ...nb, name: name.trim(), updatedAt: nowIso() };
        upsertNotebook(patch);
        if (state.mode === 'cloud') saveDoc('notebooks', patch);
        renderAll(); toast('Caderno renomeado.');
      }
    });
    li.querySelector('[data-del-nb]').addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!confirm('Excluir o caderno "' + nb.name + '"? As notas dele vão para a Caixa de entrada.')) return;
      state.notes.filter((n) => n.notebookId === nb.id).forEach((n) => {
        const p = { ...n, notebookId: null, updatedAt: nowIso() };
        upsertNote(p); if (state.mode === 'cloud') saveDoc('notes', p);
      });
      state.notebooks = state.notebooks.filter((x) => x.id !== nb.id);
      if (state.mode === 'cloud') deleteDoc('notebooks', nb.id); else persist();
      if (state.viewNotebookId === nb.id) { state.view = 'home'; state.viewNotebookId = null; }
      renderAll(); toast('Caderno excluído.');
    });
    ul.appendChild(li);
  });
  const tags = $('#tag-list'); tags.innerHTML = '';
  allTags().forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tag-chip' + (state.viewTag === t ? ' active' : '');
    b.textContent = '#' + t;
    b.addEventListener('click', () => {
      state.viewTag = state.viewTag === t ? null : t;
      state.view = state.viewTag ? 'inbox' : state.view;
      state.openNoteId = null; renderAll();
    });
    tags.appendChild(b);
  });
  $('#home-summary').textContent = activeNotes().length
    ? 'Você tem ' + activeNotes().length + ' ' + (activeNotes().length === 1 ? 'nota' : 'notas') +
      ' em ' + state.notebooks.length + ' ' + (state.notebooks.length === 1 ? 'caderno' : 'cadernos') + '.'
    : 'Seu caderno está pronto. Crie a primeira nota ou comece por um modelo.';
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
      const note = newNote({ title: t.title, contentHtml: t.html, contentText: snippet(t.html) });
      openNote(note.id); toast('Nota criada a partir do modelo.');
    });
    grid.appendChild(b);
  });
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
function renderList() {
  const list = filteredNotes();
  $('#list-title').textContent = viewTitle() + (state.viewTag ? ' — #' + state.viewTag : '') +
    (state.query.trim() ? ' — busca: "' + state.query.trim() + '"' : '');
  $('#list-empty').classList.toggle('hidden', list.length > 0);
  $('#btn-empty-trash').classList.toggle('hidden', state.view !== 'trash' || !trashedNotes().length);
  const ul = $('#note-list'); ul.innerHTML = '';
  list.forEach((n) => {
    const li = document.createElement('li');
    if (n.isPinned) li.className = 'pinned';
    const flags = (n.isPinned ? '📌 ' : '') + (n.isFavorite ? '⭐ ' : '') +
      (n.reminderAt ? (new Date(n.reminderAt) < new Date() ? '🔔 vencido ' : '🔔 ') : '');
    li.innerHTML = '<div class="note-item-main"><span class="note-item-title">' + esc(n.title || 'Sem título') + '</span>' +
      '<span class="note-item-snippet">' + esc(snippet(n.contentHtml) || 'Sem conteúdo') + '</span>' +
      '<span class="note-item-meta">' + esc(relDate(n.updatedAt)) +
      (n.tags && n.tags.length ? ' · #' + n.tags.map(esc).join(' #') : '') +
      (n.reminderAt ? ' · ⏰ ' + esc(fmtDateTime(n.reminderAt)) : '') + '</span></div>' +
      '<span class="note-item-flags">' + flags + '</span>';
    li.addEventListener('click', () => openNote(n.id));
    ul.appendChild(li);
  });
}

/* ---------------- editor ---------------- */
function currentNote() { return state.notes.find((n) => n.id === state.openNoteId) || null; }
function openNote(id) {
  state.openNoteId = id;
  renderAll();
  const ed = $('#note-editor');
  if (ed) { ed.focus(); placeCaretAtEnd(ed); }
}
function placeCaretAtEnd(el) {
  const range = document.createRange(); range.selectNodeContents(el); range.collapse(false);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
}
function renderEditor() {
  const n = currentNote(); if (!n) return;
  $('#note-title').value = n.title || '';
  const sel = $('#note-notebook');
  sel.innerHTML = '<option value="">Caixa de entrada</option>' +
    state.notebooks.map((nb) => '<option value="' + nb.id + '"' +
      (n.notebookId === nb.id ? ' selected' : '') + '>' + esc(nb.name) + '</option>').join('');
  const rem = $('#note-reminder');
  rem.value = n.reminderAt ? new Date(n.reminderAt).toISOString().slice(0, 16) : '';
  const badge = $('#reminder-badge');
  if (n.reminderAt) {
    badge.classList.remove('hidden');
    const overdue = new Date(n.reminderAt) < new Date();
    badge.classList.toggle('overdue', overdue);
    badge.textContent = (overdue ? 'Lembrete vencido: ' : 'Lembrete: ') + fmtDateTime(n.reminderAt);
  } else badge.classList.add('hidden');
  const ed = $('#note-editor');
  if (ed.innerHTML !== (n.contentHtml || '')) ed.innerHTML = n.contentHtml || '';
  $('#word-count').textContent = (n.contentText || '').split(/\s+/).filter(Boolean).length + ' palavras';
  $('#btn-favorite').textContent = n.isFavorite ? '★ Favoritado' : '☆ Favoritar';
  $('#btn-pin').textContent = n.isPinned ? '📌 Fixado' : '📌 Fixar';
  const trashed = !!n.trashedAt;
  $('#btn-trash').classList.toggle('hidden', trashed);
  $('#btn-restore').classList.toggle('hidden', !trashed);
  $('#btn-delete-forever').classList.toggle('hidden', !trashed);
  $('#btn-duplicate').disabled = trashed;
  $('#btn-export').disabled = trashed;
  renderNoteTags(n);
  setSaveStatus('idle');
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
function scheduleSave() {
  setSaveStatus('saving');
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(saveOpenNote, 600);
}
function saveOpenNote() {
  const n = currentNote(); if (!n) return;
  const ed = $('#note-editor');
  const text = (ed.textContent || '').replace(/\s+/g, ' ').trim();
  const patch = {
    ...n, title: $('#note-title').value.trim(),
    contentHtml: ed.innerHTML, contentText: text,
    notebookId: $('#note-notebook').value || null,
    reminderAt: $('#note-reminder').value ? new Date($('#note-reminder').value).toISOString() : null,
    updatedAt: nowIso()
  };
  upsertNote(patch);
  if (state.mode === 'cloud') saveDoc('notes', patch); else setSaveStatus('saved');
  $('#word-count').textContent = text.split(/\s+/).filter(Boolean).length + ' palavras';
}
function htmlToMarkdown(html) {
  const div = document.createElement('div'); div.innerHTML = html || '';
  const lines = [];
  div.querySelectorAll('h1,h2,h3,p,ul,ol,li,blockquote,pre').forEach(() => {});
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
    else if (tag === 'p' || tag === 'div') { Array.from(node.childNodes).forEach(walk); lines.push('\n'); }
    else Array.from(node.childNodes).forEach(walk);
  };
  Array.from(div.childNodes).forEach(walk);
  return lines.join('').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
function exportMarkdown(n) {
  const md = '# ' + (n.title || 'Sem título') + '\n\n' + htmlToMarkdown(n.contentHtml) +
    (n.tags && n.tags.length ? '\n\nTags: ' + n.tags.map((t) => '#' + t).join(' ') + '\n' : '');
  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (n.title || 'nota').replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) + '.md';
  a.click(); URL.revokeObjectURL(a.href);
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
  state.openNoteId = null; state.view = 'trash'; renderAll(); toast('Nota movida para a lixeira.');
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

/* ---------------- eventos ---------------- */
function bindEvents() {
  $('#btn-google').addEventListener('click', signInGoogle);
  $('#btn-local').addEventListener('click', () => enterApp({ name: 'Modo local', email: '' }, 'local'));
  $('#btn-logout').addEventListener('click', signOut);
  $('#btn-menu').addEventListener('click', () => $('#sidebar').classList.add('open'));
  $('#btn-close-menu').addEventListener('click', () => $('#sidebar').classList.remove('open'));
  $$('.nav-item').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view; state.viewNotebookId = null; state.viewTag = null;
    state.openNoteId = null; state.query = ''; $('#search-input').value = ''; renderAll();
  }));
  $('#search-input').addEventListener('input', (e) => {
    state.query = e.target.value; state.openNoteId = null;
    if (state.view === 'home') state.view = 'inbox';
    renderList(); $('#view-home').classList.add('hidden'); $('#view-list').classList.remove('hidden');
  });
  $('#sort-select').addEventListener('change', (e) => { state.sort = e.target.value; renderList(); });
  const makeNote = () => { const n = newNote(); openNote(n.id); };
  $('#btn-new-note').addEventListener('click', makeNote);
  $('#btn-new-note-2').addEventListener('click', makeNote);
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
    if (!name.trim()) return;
    const nb = newNotebook(name, color);
    $('#notebook-form').classList.add('hidden'); $('#notebook-name').value = '';
    state.view = 'notebook'; state.viewNotebookId = nb.id; state.openNoteId = null;
    renderAll(); toast('Caderno criado.');
  });
  $('#btn-scratch-to-note').addEventListener('click', () => {
    const txt = $('#scratchpad').value.trim();
    if (!txt) { toast('Escreva algo no rascunho primeiro.'); return; }
    const firstLine = txt.split('\n')[0];
    const note = newNote({ title: firstLine.slice(0, 60), contentHtml: '<p>' + esc(txt).replace(/\n/g, '</p><p>') + '</p>', contentText: txt });
    $('#scratchpad').value = '';
    openNote(note.id); toast('Rascunho transformado em nota.');
  });
  $('#btn-back').addEventListener('click', () => { saveOpenNote(); state.openNoteId = null; renderAll(); });
  $('#note-title').addEventListener('input', scheduleSave);
  $('#note-notebook').addEventListener('change', scheduleSave);
  $('#note-reminder').addEventListener('change', scheduleSave);
  const ed = $('#note-editor');
  ed.addEventListener('input', scheduleSave);
  ed.addEventListener('click', (e) => {
    if (e.target.matches('input[type="checkbox"]')) {
      const li = e.target.closest('li');
      if (li) li.classList.toggle('done', e.target.checked);
      scheduleSave();
    }
  });
  ed.addEventListener('paste', (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    document.execCommand('insertText', false, text);
  });
  $$('.toolbar button').forEach((b) => b.addEventListener('click', (e) => {
    e.preventDefault(); ed.focus();
    const cmd = b.dataset.cmd;
    if (cmd === 'checklist') {
      document.execCommand('insertHTML', false, '<ul class="checklist"><li><input type="checkbox"><span>Nova tarefa</span></li></ul><p></p>');
    } else if (cmd === 'createLink') {
      const url = prompt('Endereço do link (https://…):');
      if (url) document.execCommand('createLink', false, url);
    } else if (cmd.startsWith('formatBlock:')) {
      document.execCommand('formatBlock', false, cmd.split(':')[1]);
    } else if (cmd === 'removeFormat') {
      document.execCommand('removeFormat', false, null);
    } else {
      document.execCommand(cmd, false, null);
    }
    scheduleSave();
  }));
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
  $('#btn-duplicate').addEventListener('click', () => {
    const n = currentNote(); if (!n) return;
    saveOpenNote();
    const copy = newNote({
      title: (n.title || 'Sem título') + ' (cópia)', contentHtml: $('#note-editor').innerHTML,
      contentText: $('#note-editor').textContent || '', tags: [...(n.tags || [])],
      notebookId: n.notebookId, isFavorite: false, isPinned: false, reminderAt: null
    });
    openNote(copy.id); toast('Nota duplicada.');
  });
  $('#btn-export').addEventListener('click', () => { const n = currentNote(); if (n) { saveOpenNote(); exportMarkdown({ ...n, contentHtml: $('#note-editor').innerHTML }); } });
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
  window.addEventListener('beforeunload', () => { if (state.openNoteId) saveOpenNote(); });
}

/* ---------------- boot ---------------- */
function boot() {
  // Mostra a tela de login imediatamente: antes, a página ficava em branco
  // (as duas telas nascem ocultas) enquanto aguardava o Firebase confirmar
  // se já havia um usuário logado — e se essa confirmação demorasse ou não
  // chegasse, o login nunca aparecia. Com o login já visível, o Firebase
  // apenas troca para o app quando confirma um usuário logado.
  try { bindEvents(); } catch (e) { console.error('Falha ao ligar os botões:', e); }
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
