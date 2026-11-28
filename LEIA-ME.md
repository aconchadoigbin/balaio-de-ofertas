# Balaio de Ofertas: como montar

Faça na ordem. Cada passo só precisa ser feito uma vez.

## 1. Criar o projeto no Supabase
1. Entre em supabase.com, crie uma conta grátis e clique em **New project**.
2. Anote o **código do projeto**: é a parte do endereço antes de `.supabase.co` (ex.: `abcdxyzkqwerty`).

## 2. Criar o banco
1. No menu da esquerda, abra **SQL Editor**.
2. Cole todo o arquivo `1_criar_banco.sql` e clique em **Run**.

## 3. Criar o robô
1. No menu, abra **Edge Functions** e crie uma função com o nome exato `achadinhos`.
2. Apague o que vier escrito e cole todo o arquivo `2_robo_achadinhos.ts`. Clique em **Deploy**.
3. Nos ajustes da função, **desligue "Enforce JWT verification"**. Se ficar ligado, nada funciona.
4. Em **Edge Functions > Secrets**, crie o segredo `PAINEL_SENHA` com uma senha que você inventar.

## 4. Mercado Livre
1. Entre em developers.mercadolivre.com.br com a sua conta do Mercado Livre e crie um aplicativo.
2. No campo **URI de redirect**, cole:
   `https://SEU-PROJETO.supabase.co/functions/v1/achadinhos/ml-callback`
   (troque SEU-PROJETO pelo código do passo 1; o painel também mostra esse endereço pronto em Ajustes).
   Nas permissões do aplicativo, marque **"Publicação e sincronização"** com **Somente leitura**
   (o robô só lê; ele não publica nada na sua conta).
3. Copie o **App ID** e a **Secret Key** do aplicativo e crie no Supabase os segredos
   `ML_CLIENT_ID` e `ML_CLIENT_SECRET`.
4. Abra o painel, vá em **Ajustes > Conectar Mercado Livre** e autorize.
5. Ainda em Ajustes, cole um link seu do **Gerador de Links** em "Seu código de afiliada".
   Depois poste uma oferta e confira na Central de Afiliados se o clique foi contado.

## 5. Shopee (quando aprovarem)
Crie os segredos `SHOPEE_APP_ID` e `SHOPEE_SECRET`. Não precisa mexer em mais nada.

## 6. Fazer o robô rodar sozinho
No **SQL Editor**, cole o arquivo `3_agendar_robo.sql`, troque `SEU-PROJETO` e `SUA-SENHA` e clique em **Run**.
Ele busca todo dia às 7h e às 15h.

## 7. Abrir o painel no celular
O painel é o arquivo `index.html`. Ele precisa estar num link para abrir no celular
(Claude pode publicar para você). Na primeira vez, ele pede o código do projeto e a senha.

## Mensagens automáticas
- Na aba **Mensagens** ficam os modelos. O painel escolhe sozinho o modelo pelo tipo do produto
  (velas, guias, imagens, ervas, roupas ou geral) e não repete o mesmo modelo por 7 dias
  (dá para mudar em Ajustes).
- "Menor valor anunciado no grupo" vem das suas postagens anteriores do mesmo produto.
  Se o produto nunca foi anunciado, essa linha some sozinha.
- No celular, o botão **Enviar no WhatsApp** manda a foto e o texto juntos: é só escolher o grupo.
  O texto também fica copiado; se não aparecer junto da foto, é só colar.
- Já rodou o `1_criar_banco.sql` antes? Rode de novo: ele só acrescenta o que falta.

## Produtos favoritos
- Na aba **Adicionar**, cole o link de um produto da Shopee ou do Mercado Livre que você sabe que é bom.
- O robô confere o preço dele em toda busca e coloca na fila com o seu link, mesmo sem desconto
  (só respeita o intervalo de repetição). Se o preço cair, aparece "baixou".
- Os 5 produtos que você mandou já vêm cadastrados no `1_criar_banco.sql`.
- Favoritos da Shopee só começam a ser conferidos quando a Shopee aprovar o seu cadastro.
