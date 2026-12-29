# Caderno Verde — Ativar login Google e sincronização na nuvem

Este guia ativa o login com Google e a sincronização das notas no
Firebase. São 5 passos, todos no navegador. Nada é instalado no Netlify.

> Antes de começar: tenha em mãos a conta Google que vai usar para entrar
> no Caderno Verde (o seu e-mail). Só esse e-mail vai conseguir abrir o app.

## 1) Criar o projeto no Firebase

1. Abra https://console.firebase.google.com e entre com a sua conta Google.
2. Clique em **Add project** (Adicionar projeto).
3. Nome do projeto: `caderno-verde` (pode ser outro, o nome é só interno).
4. Desmarque o Google Analytics (não é necessário) e clique em
   **Create project**. Aguarde a criação.

## 2) Ativar o login com Google

1. No menu do projeto, vá em **Build → Authentication**.
2. Clique em **Get started** (se for a primeira vez).
3. Aba **Sign-in method** (Método de login), clique em **Google**.
4. Ative (**Enable**), escolha o e-mail de suporte do projeto (o seu) e
   clique em **Save**.

## 3) Criar o Firestore (o banco das notas)

1. No menu, vá em **Build → Firestore Database**.
2. Clique em **Create database**.
3. Escolha **Start in production mode** (modo de produção).
4. Escolha a localização mais próxima (ex.: `southamerica-east1` — São Paulo).
5. Clique em **Enable**.

## 4) Publicar as regras de segurança

As regras garantem que cada usuário só lê e escreve as **próprias** notas.
Sem login, ninguém lê nada.

1. Na aba **Rules** do Firestore, apague o conteúdo atual e cole o
   conteúdo do arquivo `firestore.rules` desta pasta.
2. Clique em **Publish**.

Ou, se tiver o Firebase CLI instalado:

```bash
firebase deploy --only firestore:rules
```

## 5) Copiar a configuração para o app

1. No Firebase Console, vá em **Project settings** (engrenagem) →
   **Your apps** → **Web app** (`</>`).
2. Apelido do app: `caderno-verde`. **Não** marque a opção de hosting do
   Firebase. Clique em **Register app**.
3. Copie o objeto `firebaseConfig` mostrado na tela. Ele é parecido com:

```js
const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "caderno-verde.firebaseapp.com",
  projectId: "caderno-verde",
  storageBucket: "caderno-verde.appspot.com",
  messagingSenderId: "123456789",
  appId: "1:123456789:web:abc123"
};
```

4. Abra o arquivo `firebase-config.js` desta pasta e substitua os valores
   de exemplo (`SUA_API_KEY`, `SEU_PROJETO` etc.) pelos valores copiados.
5. No mesmo arquivo, a conta dona fica em `ALLOWED_EMAIL_HASHES` só como
   impressão digital (SHA-256) do e-mail, sem o endereço escrito
   (privacidade):

```js
const ALLOWED_EMAIL_HASHES = ["<impressão digital SHA-256 do seu e-mail>"];
```

6. Suba os arquivos para o GitHub (veja o README) e publique no
   GitHub Pages.

## 6) Testar

1. Abra o endereço do GitHub Pages.
2. Clique em **Entrar com o Google** e escolha o seu e-mail.
3. Crie um caderno e uma nota. O indicador no topo da barra lateral deve
   mostrar **“☁️ Nuvem: sincronizado com o Firebase”**.
4. Abra o mesmo endereço em outro navegador ou aparelho, entre com o mesmo
   e-mail e confirme que a nota aparece.

## Solução de problemas

- **Botão do Google desativado / aviso de Firebase não configurado:**
  a `apiKey` em `firebase-config.js` ainda está com o valor de exemplo.
  Confira o passo 5.
- **Erro “auth/unauthorized-domain”:** no Firebase Console, vá em
  **Authentication → Settings → Authorized domains** e adicione
  `wacacio2020-crypto.github.io` (e `localhost`, para testes locais).
- **Notas não aparecem em outro aparelho:** confira se entrou com o
  **mesmo** e-mail Google nos dois aparelhos e se as regras do passo 4
  foram publicadas.
- **“Este e-mail não está autorizado”:** a impressão digital do e-mail
  não está em `ALLOWED_EMAIL_HASHES` em `firebase-config.js`.
- **Modo local:** se o Firebase não estiver configurado, o app funciona
  mesmo assim, salvando as notas só neste navegador. O aviso na tela de
  login informa isso claramente.

## Travar as regras no seu e-mail (recomendado)

O arquivo `firestore.rules` desta pasta foi atualizado para aceitar
**somente** a sua conta (guardada só como impressão digital SHA-256,
com e-mail verificado) e
somente na sua própria pasta de dados. Antes, qualquer conta Google
podia criar dados no seu projeto (na pasta dela, sem ver suas notas),
consumindo a sua cota gratuita.

**Importante:** o arquivo novo só passa a valer depois que você colar e
publicar no console. Enquanto isso, valem as regras antigas que já
estão publicadas lá — suas notas continuam funcionando do mesmo jeito.

### Passo a passo (2 minutos)

1. Abra https://console.firebase.google.com e entre com a sua conta.
2. Abra o projeto do Caderno Verde.
3. Menu **Build → Firestore Database → aba Rules (Regras)**.
4. **Antes de mexer:** copie todo o texto atual das regras e guarde num
   arquivo ou nota. Esse é o seu caminho de volta.
5. Apague o conteúdo e cole todo o conteúdo do arquivo
   `firestore.rules` desta pasta.
6. Clique em **Publish (Publicar)** e confirme.
7. Abra o Caderno Verde, entre com o seu Google e confira que as notas
   carregam e salvam (crie uma nota de teste e apague depois).

### Se algo der errado (voltar atrás)

Se as notas pararem de carregar ou salvar depois da troca:

1. Volte em **Firestore Database → Rules**.
2. Apague o conteúdo e cole de volta o texto antigo que você guardou
   no passo 4 (ou use o histórico de versões das regras no próprio
   console, se aparecer).
3. Clique em **Publish** e recarregue o Caderno Verde.

Nada é apagado ao trocar as regras: elas só controlam quem pode ler e
escrever. Suas notas continuam guardadas do mesmo jeito.

## Ativar a API do Google Drive (backup e anexos) — obrigatório

O login e as notas usam o Firebase. Já o **backup no Drive** e os
**anexos grandes** (foto, áudio, PDF) usam a API do Google Drive do
mesmo projeto. Se essa API não estiver ativada, o Google recusa tudo
com **erro 403**, mesmo com o login funcionando — o Caderno Verde
mostra o aviso "A API do Google Drive ainda não está ativada…".

### Passo a passo (2 minutos, uma vez só)

1. Abra https://console.cloud.google.com e entre com a sua conta Google
   (a mesma do Caderno Verde).
2. No topo da página, confira o projeto escolhido: tem que ser
   **`caderno-verde-muse-333fa`**. Se estiver outro, clique no nome do
   projeto e escolha esse.
3. Menu (☰) → **APIs e serviços → Biblioteca**.
4. Na busca, digite **Google Drive API** e clique no resultado
   "Google Drive API".
5. Clique em **Ativar** (Enable). Se já aparecer "Gerenciar" em vez de
   "Ativar", ela já estava ativada — pule para o passo 7.
6. Aguarde: pode levar **alguns minutos** para a ativação valer em todo
   o Google. Não precisa fazer mais nada nessa tela.
7. Volte ao Caderno Verde, abra **Configurações → ☁️ Fotos, áudios e
   anexos no seu Google Drive** e toque em **🩺 Testar o Drive agora**.
   Tem que aparecer "✅ Conectado de verdade…". Depois toque em
   **Fazer backup agora** para confirmar.

Ativar a API é gratuito para o uso do Caderno Verde (os arquivos contam
nos seus 15 GB gratuitos do Drive). Não pede cartão.

### Se o teste ainda recusar

- **"O Google não liberou o acesso ao Drive"**: na janela do Google, a
  permissão do Drive ficou desmarcada. Toque em **Conectar ao meu
  Google Drive** de novo e **marque/aceite** a permissão do Google
  Drive antes de continuar.
- **Tela de consentimento / usuário de teste**: se o Google disser que
  o app está em teste ou não verificado, confira em
  console.cloud.google.com → projeto `caderno-verde-muse-333fa` →
  **APIs e serviços → Tela de consentimento OAuth**: o seu e-mail
  precisa estar como usuário de teste (ou o app publicado). É a sua
  própria conta, então pode continuar pela opção avançada quando o
  Google mostrar esse aviso.
- **Esperou e continua 403**: confira se ativou a API no projeto certo
  (`caderno-verde-muse-333fa`, passo 2) — ativar em outro projeto não
  resolve. Aguarde mais alguns minutos e teste de novo.

### Voltar atrás (desativar)

Se um dia quiser desligar: console.cloud.google.com → projeto
`caderno-verde-muse-333fa` → **APIs e serviços → APIs e serviços
ativados → Google Drive API → Desativar API**. Isso só impede o
Caderno Verde de guardar/ler arquivos no Drive: as notas continuam
sincronizando pelo Firebase e nenhum arquivo já guardado é apagado.
Para voltar a usar, é só ativar de novo pelo passo a passo acima.
