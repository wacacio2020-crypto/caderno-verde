# Caderno Verde — versão independente

Caderno de anotações completo, estilo Evernote, em português — versão
**independente do Muse**: arquivos estáticos, sem passo de build, prontos
para o **GitHub Pages**.

## O que ele faz

- Login com Google (Firebase Auth) — sem login, ninguém vê as notas
- Sincronização na nuvem com Firestore (por usuário), com persistência
  offline do Firestore e indicador online/offline
- **Layout estilo Evernote (3 colunas):** barra lateral, lista de notas no
  meio e conteúdo/editor à direita. No celular, um painel por vez.
- Cadernos coloridos: criar, renomear, excluir, duplicar, fixar no topo
  e ícone (emoji)
- Notas com editor rico: negrito, títulos, listas, checklist marcável,
  citação, código e links
- **Blocos ricos:** fórmulas KaTeX, diagramas Mermaid e gravação de áudio
  (as bibliotecas vêm por CDN; sem internet, o código continua visível)
- Favoritar, fixar, arquivar, duplicar, lembrete, lixeira com restauração
- **Tarefas e Kanban:** prioridade (alta/média/baixa), data de vencimento,
  repetição semanal/mensal e quadro Kanban por prioridade ou por status,
  com arrastar e soltar
- Busca por título, texto e tag; tags; notas recentes e favoritos
- **Gerenciar etiquetas:** renomear ou apagar uma tag em todas as notas
- **Histórico de versões:** as 5 versões mais recentes de cada nota,
  com restauração
- **Notas com senha:** criptografia AES-GCM (Web Crypto) com senha;
  sem a senha, ninguém lê o conteúdo, nem no Firestore
- **PIN do app:** PIN opcional neste aparelho (não viaja para a nuvem)
- Contagem de palavras, tempo de leitura e meta de palavras por nota
- Salvamento automático
- Exportar nota em Markdown ou PDF (impressão); **backup de todas as
  notas em ZIP** (JSON + Markdown); **importar do Evernote (.enex)**
  ou de um backup (.json/.zip)
- **Paleta de comandos (Ctrl+K)** e atalhos: Ctrl+N nova nota,
  Ctrl+S salvar, Esc fechar
- **PWA instalável:** pode ser instalado no celular e no computador,
  com ícone na tela inicial e funcionamento offline (Service Worker)
- Modelos de nota: lista de tarefas, reunião, diário e projeto
- **Modo local:** sem configurar o Firebase, o app funciona com
  `localStorage` (só neste navegador) e avisa que ainda não está
  sincronizando na nuvem

## Arquivos

```
index.html          # Estrutura da página (título: Caderno Verde)
styles.css          # Visual verde, claro/escuro, responsivo, 3 colunas
app.js              # Todo o aplicativo (JS puro, sem framework)
firebase-config.js  # Configuração do Firebase (projeto real)
firestore.rules     # Regras: cada usuário só acessa os próprios dados
manifest.webmanifest # PWA: nome, cores e ícones
sw.js               # Service Worker: cache offline dos arquivos
icon-192.png        # Ícone do app (192x192)
icon-512.png        # Ícone do app (512x512)
README.md           # Este arquivo
FIREBASE_SETUP.md   # Passo a passo para ativar login Google + Firestore
```

## Tecnologias

- HTML + CSS + JavaScript puro (sem build, sem framework pesado)
- Firebase Authentication (login com Google) e Cloud Firestore
- GitHub Pages para hospedagem (nada no Netlify, nada no Vercel)
- CDNs opcionais: JSZip (backup em ZIP), KaTeX (fórmulas) e
  Mermaid (diagramas) — tudo com fallback se estiver offline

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

## Limitações conhecidas

- **Backup por e-mail automático não existe num site estático** (não há
  servidor para enviar o e-mail). O app baixa o backup em ZIP e abre o
  e-mail com assunto e texto prontos — é só anexar o arquivo baixado.
- **A senha de uma nota não pode ser recuperada.** Se esquecer, o
  conteúdo fica ilegível para sempre.
- **Áudio gravado** fica embutido na nota; gravações longas (acima de
  ~2 MB) não são aceitas, porque o Firestore limita o tamanho do documento.
- **KaTeX, Mermaid e JSZip precisam de internet** na primeira vez que
  são usados (vêm por CDN). Sem internet, fórmulas e diagramas aparecem
  como código, e o backup sai em JSON em vez de ZIP.

## Como ativar a nuvem

Siga o passo a passo em **FIREBASE_SETUP.md**: criar o projeto no
Firebase, ativar o login Google, criar o Firestore, publicar as regras e
colar a configuração em `firebase-config.js`. A conta dona fica nesse
arquivo só como impressão digital (SHA-256), sem o e-mail escrito.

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
