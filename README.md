# Caderno Verde

Caderno de anotações completo, estilo Evernote, em português.

## O que ele faz

- Cadernos coloridos para organizar as notas
- Notas com editor, checklist, favoritos e fixados
- Busca e tags
- Lembretes
- Lixeira com restauração
- Salvamento automático

## Tecnologias

- React 19 + TypeScript
- Bun
- Drizzle ORM (migrações SQL em `drizzle/`)

## Estrutura

```
client/    # Aplicação React (App.tsx, tema, build)
server/    # Ações do servidor e esquema de dados
drizzle/   # Migrações do banco de dados
```

## Como rodar

```bash
bun install
bun run typecheck
bun run build
```

> Observação: o identificador interno do artefato original é
> `caderno-de-anotacoes`; ele foi mantido para preservar os dados. O nome
> exibido do projeto, da página e do futuro aplicativo é Caderno Verde.
