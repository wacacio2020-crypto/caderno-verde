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
5. No mesmo arquivo, coloque o seu e-mail Google em `ALLOWED_EMAILS`:

```js
const ALLOWED_EMAILS = ["voce@gmail.com"];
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
- **“Este e-mail não está autorizado”:** o e-mail não está em
  `ALLOWED_EMAILS` em `firebase-config.js`. Adicione-o e publique de novo.
- **Modo local:** se o Firebase não estiver configurado, o app funciona
  mesmo assim, salvando as notas só neste navegador. O aviso na tela de
  login informa isso claramente.

## Travar as regras no seu e-mail (recomendado)

O arquivo `firestore.rules` desta pasta foi atualizado para aceitar
**somente** a sua conta (`wacacio2020@gmail.com`, e-mail verificado) e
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
