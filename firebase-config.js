/* ============================================================================
   Caderno Verde — Configuração do Firebase
   ----------------------------------------------------------------------------
   ESTE ARQUIVO CONTÉM APENAS VALORES DE EXEMPLO (PLACEHOLDER).
   Nenhuma chave real foi colocada aqui. Sem preencher com a configuração do
   SEU projeto no Firebase, o app abre em MODO LOCAL: as notas ficam salvas
   só neste navegador (localStorage) e NÃO sincronizam na nuvem.

   Como ativar (passo a passo em FIREBASE_SETUP.md):
   1. Crie um projeto em https://console.firebase.google.com
   2. Ative Authentication > Sign-in method > Google
   3. Crie um banco Firestore (modo de produção) e publique firestore.rules
   4. Em Project settings > Your apps > Web, copie a configuração e cole
      abaixo, substituindo os valores "SUA_..." pelos seus.
   5. Coloque o seu e-mail Google em ALLOWED_EMAILS para que só você entre.
   ========================================================================== */

// Coloque aqui o seu e-mail Google. Só os e-mails desta lista entram.
// Exemplo: const ALLOWED_EMAILS = ["voce@gmail.com"];
// Deixe vazio [] para permitir qualquer conta Google autenticada (não recomendado).
const ALLOWED_EMAILS = [];

// Configuração do Firebase (EXEMPLO — substitua pelos dados do seu projeto).
// NÃO use estes valores: eles são apenas para mostrar o formato.
const FIREBASE_CONFIG = {
  apiKey: "SUA_API_KEY",
  authDomain: "SEU_PROJETO.firebaseapp.com",
  projectId: "SEU_PROJETO",
  storageBucket: "SEU_PROJETO.appspot.com",
  messagingSenderId: "SEU_MESSAGING_SENDER_ID",
  appId: "SEU_APP_ID"
};

// Não edite abaixo desta linha: o app lê estas constantes.
window.CADERNO_VERDE_CONFIG = {
  ALLOWED_EMAILS: ALLOWED_EMAILS,
  FIREBASE_CONFIG: FIREBASE_CONFIG,
  // O Firebase só é considerado configurado quando a apiKey foi trocada.
  CONFIGURED: FIREBASE_CONFIG.apiKey !== "SUA_API_KEY" &&
              FIREBASE_CONFIG.projectId !== "SEU_PROJETO"
};
