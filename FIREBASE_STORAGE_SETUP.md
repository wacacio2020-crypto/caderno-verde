# Ativar fotos, áudios e anexos na nuvem (Firebase Storage)

Isto é um passo único, feito uma vez só pelo dono do Caderno Verde.
Enquanto não ativar, o aplicativo continua funcionando: fotos e áudios
pequenos ficam dentro da própria nota, e ele avisa quando algo é grande
demais para caber. Depois de ativar, foto, áudio e anexo (PDF, documento)
ficam guardados na nuvem e a nota guarda só o link — cabe muito mais.

## Passo a passo (uns 3 minutos)

1. Abra o **Firebase Console** e entre com o seu Google:
   https://console.firebase.google.com
2. Clique no projeto **caderno-verde-muse-333fa**.
3. No menu da esquerda, clique em **Storage**.
4. Clique em **Começar** (ou "Get started").
5. Escolha **Iniciar no modo de produção** e clique em **Avançar**.
6. Confirme o local (pode deixar o que aparecer) e clique em **Concluir**.
   Aguarde alguns segundos até o painel do Storage abrir.
7. No topo do painel do Storage, clique na aba **Regras**.
8. Apague o texto que estiver lá e cole todo o conteúdo do arquivo
   **storage.rules** (está na mesma pasta deste arquivo, no GitHub).
9. Clique em **Publicar**.
10. Pronto. Abra o Caderno Verde e insira uma foto numa nota para testar.

## O que essas regras fazem

- Cada pessoa só consegue ler e escrever na própria pasta
  (`users/{seu-id}/...`), e só estando logada com o Google.
- Ninguém mais acessa os arquivos. Como só o seu e-mail pode abrir o
  Caderno Verde, na prática só você vê suas fotos, áudios e anexos.

## Custo

O plano gratuito do Firebase Storage inclui 5 GB guardados e 1 GB de
download por dia — muito mais do que um caderno pessoal usa. Se um dia
passar disso, o Firebase avisa antes de cobrar qualquer coisa (no plano
gratuito ele simplesmente pausa, não gera fatura surpresa).

## Se algo der errado

- **"Permissão negada" ao inserir foto:** confira se as regras foram
  publicadas (passos 7 a 9) e se você está logado com o mesmo e-mail.
- **Não achou o botão Começar:** o Storage já pode estar ativo; vá direto
  para a aba **Regras** (passo 7).
- O aplicativo nunca perde a nota por causa disso: se o envio falhar, ele
  tenta guardar dentro da nota e avisa o que aconteceu.
