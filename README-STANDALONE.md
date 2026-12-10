# Caderno Verde — versão independente

Caderno de anotações completo, estilo Evernote, em português — versão
**independente do Muse**: arquivos estáticos, sem passo de build, prontos
para o **GitHub Pages**.

## O que ele faz

- Login com Google (Firebase Auth) — sem login, ninguém vê as notas
- Sincronização na nuvem com Firestore (por usuário)
- Cadernos coloridos: criar, renomear e excluir
- Notas com editor rico: negrito, títulos, listas, checklist marcável,
  citação, código e links
- Favoritar, fixar, duplicar, lembrete, lixeira com restauração
- Busca por título, texto e tag; tags; notas recentes e favoritos
- Salvamento automático
- Exportar nota em Markdown
- Modelos de nota: lista de tarefas, reunião, diário e projeto
- **Modo local:** sem configurar o Firebase, o app funciona com
  `localStorage` (só neste navegador) e avisa que ainda não está
  sincronizando na nuvem

## Arquivos

```
index.html          # Estrutura da página (título: Caderno Verde)
styles.css          # Visual verde, claro/escuro, responsivo
app.js              # Todo o aplicativo (JS puro, sem framework)
firebase-config.js  # Configuração do Firebase — PLACEHOLDER, preencha a sua
firestore.rules     # Regras: cada usuário só acessa os próprios dados
README.md           # Este arquivo
FIREBASE_SETUP.md   # Passo a passo para ativar login Google + Firestore
```

## Tecnologias

- HTML + CSS + JavaScript puro (sem build, sem framework pesado)
- Firebase Authentication (login com Google) e Cloud Firestore
- GitHub Pages para hospedagem (nada no Netlify, nada no Vercel)

## Como publicar no GitHub Pages

1. Suba esta pasta para a raiz do repositório `caderno-verde`
   (ou para uma pasta `docs/` — ajuste o passo 2 nesse caso).
2. No GitHub, vá em **Settings → Pages → Build and deployment**,
   escolha **Deploy from a branch**, branch `main` e pasta `/ (root)`.
3. Abra o endereço `https://wacacio2020-crypto.github.io/caderno-verde/`.

> Atenção: repositório privado + GitHub Pages exige plano pago do GitHub.
> Com repositório **público**, o Pages é gratuito — mas o código fica
> visível. As **notas** continuam privadas: só o e-mail autorizado entra,
> pelo login do Google e pelas regras do Firestore.

## Como ativar a nuvem

Siga o passo a passo em **FIREBASE_SETUP.md**: criar o projeto no
Firebase, ativar o login Google, criar o Firestore, publicar as regras e
colar a configuração em `firebase-config.js`. Também coloque o seu e-mail
em `ALLOWED_EMAILS` nesse arquivo.

## Como rodar localmente (teste)

Basta abrir o `index.html` num navegador — mas, por causa das regras de
segurança do navegador com arquivos locais, o ideal é servir a pasta
com um servidor simples, por exemplo:

```bash
python3 -m http.server 8000
```

E abrir `http://localhost:8000`.

> Observação: o identificador interno do artefato original do Muse era
> `caderno-de-anotacoes`; ele foi mantido no Muse para preservar os dados.
> O nome exibido do projeto, da página e do futuro aplicativo é
> **Caderno Verde**.
