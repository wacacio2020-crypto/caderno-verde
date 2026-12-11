# Fotos, áudios e anexos: caminho escolhido é o Google Drive

O Caderno Verde **não precisa mais do Firebase Storage** para guardar
fotos, áudios, desenhos e anexos.

## Por que mudou

O Firebase passou a exigir o plano **Blaze**, com conta de faturamento e
cartão cadastrado, para ativar o Storage. Como a ideia do projeto é não
depender de cartão, o caminho escolhido foi o **Google Drive do próprio
dono**, sem custo novo e sem servidor.

## Como funciona agora

- Ao guardar o primeiro arquivo, o Caderno Verde pede permissão ao Google
  com o escopo limitado `drive.file`.
- Os arquivos vão para uma pasta chamada **“Caderno Verde”** no Drive do
  dono e contam nos **15 GB gratuitos** da conta.
- A nota guarda somente a referência privada do arquivo (identificação,
  nome, tamanho e tipo). **Não é criado link público.**
- O aplicativo só enxerga os arquivos que ele mesmo cria.
- Depois de aberto uma vez num aparelho, o arquivo pode ficar em cópia
  offline nesse aparelho. Sair da conta apaga essas cópias locais.
- Remover um anexo da nota não apaga o arquivo do Drive; ele continua na
  pasta “Caderno Verde”.
- Sem permissão ou sem internet, arquivo pequeno pode ficar dentro da
  própria nota, com aviso. Arquivo grande só entra quando der para guardar
  no Drive.
- Nas configurações há um botão para mover arquivos antigos embutidos
  nas notas para o Drive. Notas com senha não entram nessa mudança
  automática.

## E o Firebase Storage?

Ele virou **opcional e não necessário**. O arquivo `storage.rules` pode
continuar no repositório como registro, mas o aplicativo não usa mais o
Firebase Storage para foto, áudio, desenho ou anexo. Não é preciso fazer
upgrade para o plano Blaze nem cadastrar cartão por causa do Caderno Verde.

O Firebase continua sendo usado para o login com Google e para a
sincronização das notas no Firestore.
