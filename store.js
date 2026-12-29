/* Gaveta maior: notas guardadas em IndexedDB (muito maior que os ~5 MB do
 * localStorage, que é dividido entre os cadernos do mesmo endereço).
 * Mesmo padrão do Meu Caderno: o aplicativo lê de um espelho em memória
 * (síncrono) e cada gravação vai para o banco. Na primeira abertura as
 * notas são copiadas do localStorage e conferidas; a cópia antiga só é
 * apagada quando a pessoa pedir (botão no aplicativo). PIN, login,
 * sincronização e ponte não mudam. */
(function () {
  'use strict';
  var MAIN_KEY = "caderno-verde-local-v1", FLAG = "caderno-verde-idb-v1";
  var KEYS = ["caderno-verde-local-v1","caderno-verde-versions-v1","caderno-verde-draft-v1","caderno-verde-templates-v1","caderno-verde-scratchpad-v1"], PREFIXES = [];
  var cache = new Map(), idb = null, booted = false;

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open("caderno-verde-notas", 1);
      var timer = setTimeout(function () { reject(new Error('o banco demorou demais para abrir')); }, 15000);
      req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
      req.onsuccess = function () { clearTimeout(timer); resolve(req.result); };
      req.onerror = function () { clearTimeout(timer); reject(req.error); };
      req.onblocked = function () { clearTimeout(timer); reject(new Error('o banco está aberto em outra aba antiga')); };
    });
  }
  function write(change) {
    return new Promise(function (resolve, reject) {
      var tx = idb.transaction('kv', 'readwrite');
      change(tx.objectStore('kv'));
      tx.oncomplete = function () { resolve(); };
      tx.onabort = tx.onerror = function () { reject(tx.error || new Error('gravação cancelada')); };
    });
  }
  function readAll() {
    return new Promise(function (resolve, reject) {
      var req = idb.transaction('kv').objectStore('kv').openCursor();
      req.onsuccess = function () {
        var c = req.result;
        if (!c) return resolve();
        cache.set(c.key, c.value);
        c.continue();
      };
      req.onerror = function () { reject(req.error); };
    });
  }
  function isOurs(k) {
    return KEYS.indexOf(k) >= 0 || PREFIXES.some(function (p) { return k && k.indexOf(p) === 0; });
  }
  function oldKeys() {
    var keys = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && isOurs(k)) keys.push(k);
    }
    return keys;
  }
  function flagged() { try { return localStorage.getItem(FLAG) === '1'; } catch (e) { return false; } }

  async function prepare() {
    try {
      idb = await openDb();
      await readAll();
      if (!cache.has(MAIN_KEY)) {
        if (flagged()) throw new Error('as notas não foram encontradas no banco');
        var keys = oldKeys();
        if (keys.length) {
          // Primeira vez: copia tudo e confere antes de passar a usar
          await write(function (s) { keys.forEach(function (k) { s.put(localStorage.getItem(k), k); }); });
          cache.clear();
          await readAll();
          if (keys.some(function (k) { return cache.get(k) !== localStorage.getItem(k); })) {
            throw new Error('a cópia não conferiu');
          }
          try { localStorage.setItem(FLAG, '1'); } catch (e) { /* sem espaço: tudo bem */ }
        }
      }
    } catch (error) {
      console.error('IndexedDB indisponível:', error);
      // Já migrado: não abrir com cópia velha (ou vazia) para não sobrescrever nada
      if (flagged() || cache.has(MAIN_KEY)) throw error;
      idb = null;
      cache.clear();
    }
  }

  window["CvStore"] = {
    get usingIdb() { return !!idb; },
    get: function (k) { return idb ? (cache.has(k) ? cache.get(k) : null) : localStorage.getItem(k); },
    set: function (k, v) {
      if (!idb) { localStorage.setItem(k, v); return; }
      cache.set(k, v);
      write(function (s) { s.put(v, k); }).catch(function (error) {
        console.error('Falha ao gravar no banco:', error);
        if (window.__gavetaStoreError) window.__gavetaStoreError(error);
      });
    },
    remove: function (k) {
      cache.delete(k);
      if (!idb) { localStorage.removeItem(k); return; }
      write(function (s) { s.delete(k); }).catch(function (error) {
        console.error('Falha ao apagar no banco:', error);
        if (window.__gavetaStoreError) window.__gavetaStoreError(error);
      });
    },
    keys: function () { return idb ? Array.from(cache.keys()) : oldKeys(); },
    hasOldCopy: function () { return !!idb && oldKeys().length > 0; },
    removeOldCopy: function () {
      if (!idb || !cache.has(MAIN_KEY)) return false;
      oldKeys().forEach(function (k) { localStorage.removeItem(k); });
      try { localStorage.setItem(FLAG, '1'); } catch (e) {}
      return true;
    }
  };

  // Só depois do banco pronto os scripts do aplicativo rodam, na mesma ordem
  async function boot() {
    if (booted) return;
    booted = true;
    var veil = document.createElement('div');
    veil.id = 'gaveta-veil';
    veil.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:rgba(10,16,13,.72);color:#fff;text-align:center;font:16px/1.5 system-ui;padding:24px';
    veil.textContent = 'Abrindo suas notas…';
    document.body.appendChild(veil);
    try {
      await prepare();
    } catch (error) {
      veil.textContent = 'Não consegui abrir as notas guardadas neste aparelho. Nada foi apagado. Feche todas as abas do Caderno Verde e abra de novo. Não limpe os dados do navegador.';
      return;
    }
    var scripts = Array.from(document.querySelectorAll('script[type="text/cv-boot"]'));
    for (var i = 0; i < scripts.length; i++) {
      var old = scripts[i], s = document.createElement('script');
      Array.from(old.attributes).forEach(function (a) { if (a.name !== 'type') s.setAttribute(a.name, a.value); });
      if (old.src) {
        s.async = false;
        await new Promise(function (done) { s.onload = s.onerror = done; old.replaceWith(s); });
      } else {
        s.textContent = old.textContent;
        old.replaceWith(s);
      }
    }
    veil.remove();
    // Os scripts do app registram DOMContentLoaded/load esperando a abertura
    // normal da página; como rodaram depois, avisamos os dois eventos.
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
    if (document.readyState === 'complete') window.dispatchEvent(new Event('load'));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
