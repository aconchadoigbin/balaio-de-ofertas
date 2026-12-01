# Balaio de Ofertas

Painel pessoal de ofertas de afiliada (artigos religiosos de umbanda e candomblé) para um grupo de WhatsApp.
O robô busca produtos na Shopee (e no Mercado Livre, quando a API for liberada), acompanha preços e
monta mensagens prontas com o link de afiliada.

## Quem usa

- A dona do projeto não é programadora. Fale em português, com linguagem simples, passo a passo, e sem jargão.
- Ela não quer ficar copiando e colando código: sempre que der, faça você mesmo (painel pelo GitHub,
  banco e robô pelo conector do Supabase) e só peça ação dela quando não houver outro jeito.
- Nunca coloque senhas, chaves ou tokens em arquivos deste repositório (ele é público).

## Onde está cada coisa

| Parte | Onde roda | Arquivo |
|---|---|---|
| Painel (o site) | GitHub Pages: https://aconchadoigbin.github.io/balaio-de-ofertas/ | `index.html` |
| Robô | Supabase Edge Function `achadinhos` | `supabase/functions/achadinhos/index.ts` |
| Banco | Supabase (Postgres) | `supabase/sql/1_criar_banco.sql` (completo) e `supabase/sql/N_atualizacao.sql` (mudanças) |
| Agendamento | `pg_cron` no Supabase, 7h e 15h de Brasília | `supabase/sql/3_agendar_robo.sql` |

- Projeto Supabase: `zngrklaitdhrnqfgmgso` (região sa-east-1, São Paulo).
- O painel fala só com a função `achadinhos`, mandando a senha do painel no header `x-senha`.
  A senha fica no segredo `PAINEL_SENHA` do Supabase; ela não está no repositório.
- Segredos da função (já configurados no Supabase, não mexer sem pedir): `PAINEL_SENHA`,
  `SHOPEE_APP_ID`, `SHOPEE_SECRET`. Ainda faltam `ML_CLIENT_ID` e `ML_CLIENT_SECRET`
  (o Mercado Livre está analisando o pedido de aplicação).

## Como atualizar

- **Painel:** edite `index.html`, faça commit e push na `main`. O GitHub Pages publica em ~1 minuto.
  Depois, confira com `curl` que o site já serve a versão nova e avise que é só recarregar a página.
- **Banco:** escreva a mudança como SQL que pode rodar mais de uma vez (`if not exists`, `on conflict do nothing`),
  salve como `supabase/sql/N_atualizacao.sql`, junte no `1_criar_banco.sql` e aplique pelo conector do Supabase.
  Rode o banco **antes** do robô quando o robô novo depender de uma coluna nova.
- **Robô:** edite `supabase/functions/achadinhos/index.ts` e publique pelo conector do Supabase.
  A função precisa ficar com **verificação de JWT desligada** (`verify_jwt = false`), senão o painel e o
  agendamento recebem 401.
- O conector do Supabase já está ligado na conta dela: use `apply_migration`/`execute_sql` e
  `deploy_edge_function` (sempre com `verify_jwt: false`).
- Sem o conector, a dona cola o SQL no SQL Editor e o código da função no editor da Edge Function (aba Code → Deploy).

## Pendente

- Conectar o Mercado Livre quando a aplicação for aprovada (URI de redirect:
  `https://zngrklaitdhrnqfgmgso.supabase.co/functions/v1/achadinhos/ml-callback`).

## Coisas que já aprendemos

- A API de afiliados da Shopee não informa estoque: favorito esgotado continua vindo. Use "Pular".
- A Shopee às vezes responde `error [10000]: System Error`; o robô tenta de novo e continua em rodadas.
- Anúncios com variações (kit de 10, 20, 50...) mostram "A partir de" e não calculam valor por unidade.
- As mensagens sempre escrevem "igbá" no lugar de "ibá"/"iba".
- Palavras proibidas ficam na tabela `bloqueadas` e se editam no painel (Ajustes).
- "Remover" na fila grava o produto em `removidos`; o robô ignora esses itens (`processar`). Ajustes tem "Trazer de volta".
- Texto inicial + variações ficam em `favoritos.textos` e `ofertas.textos` (lista). As variações são geradas no painel
  por regras (sinônimos com concordância, aberturas, ordem das frases), não por IA; ela revisa antes de salvar.
- Postadas: o robô devolve `preco_postado`/`preco_atual` (tabela `acompanhados`) e o painel filtra Baixou/Subiu/Igual.
