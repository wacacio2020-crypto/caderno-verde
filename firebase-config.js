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
   5. Coloque o seu e-mail Google em ALLOWED_EMAILS para que só você entre.
   ========================================================================== */

// Coloque aqui o seu e-mail Google. Só os e-mails desta lista entram.
// Deixe vazio [] para permitir qualquer conta Google autenticada (não recomendado).
const ALLOWED_EMAILS = ["wacacio2020@gmail.com"];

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
  ALLOWED_EMAILS: ALLOWED_EMAILS,
  FIREBASE_CONFIG: FIREBASE_CONFIG,
  // O Firebase só é considerado configurado quando a apiKey foi trocada.
  CONFIGURED: FIREBASE_CONFIG.apiKey !== "SUA_API_KEY" &&
              FIREBASE_CONFIG.projectId !== "SEU_PROJETO"
};
