/* ============================================================================
   Caderno Verde — Configuração do Firebase
   ----------------------------------------------------------------------------
   Configuração real do projeto Firebase caderno-verde-muse-333fa.
   Preenchida em 2026-12-10 com os dados enviados pelo usuário.

   Como ativar (passo a passo em FIREBASE_SETUP.md):
   1. Crie um projeto em https://console.firebase.google.com
   2. Ative Authentication > Sign-in method > Google
   3. Crie um banco Firestore (modo de produção) e publique firestore.rules
   4. Em Project settings > Your apps > Web, copie a configuração e cole
      abaixo, substituindo os valores "SUA_..." pelos seus.
   5. A conta dona fica em ALLOWED_EMAIL_HASHES só como impressão
      digital (SHA-256), sem o e-mail escrito (privacidade).
   ========================================================================== */

// Conta dona: só a impressão digital (SHA-256) do e-mail Google,
// sem o endereço escrito no código público. Só essa conta entra.
const ALLOWED_EMAIL_HASHES = ["9d2d3d5a3a5b9ad7aabaf3b2d273c81418dc28e3da4ee28fd26d75729b10903e"];

// Configuração do Firebase do projeto caderno-verde-muse-333fa.
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBYoHpk-zzYn1mswqowK1xEeEd2QEmWvsc",
  authDomain: "caderno-verde-muse-333fa.firebaseapp.com",
  projectId: "caderno-verde-muse-333fa",
  storageBucket: "caderno-verde-muse-333fa.firebasestorage.app",
  messagingSenderId: "191643000524",
  appId: "1:191643000524:web:292d85f272e904f07dac69"
};

// Não edite abaixo desta linha: o app lê estas constantes.
window.CADERNO_VERDE_CONFIG = {
  ALLOWED_EMAIL_HASHES: ALLOWED_EMAIL_HASHES,
  FIREBASE_CONFIG: FIREBASE_CONFIG,
  // O Firebase só é considerado configurado quando a apiKey foi trocada.
  CONFIGURED: FIREBASE_CONFIG.apiKey !== "SUA_API_KEY" &&
              FIREBASE_CONFIG.projectId !== "SEU_PROJETO"
};
