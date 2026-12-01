-- PASSO 1: cole tudo isto no "SQL Editor" do Supabase e clique em "Run".
-- Pode rodar de novo sem medo: ele não apaga nada que já existe.

-- Ofertas encontradas pelo robô (e as que você adiciona na mão)
create table if not exists ofertas (
  id            bigint generated always as identity primary key,
  loja          text not null default 'shopee',
  item_id       text not null,
  nome          text not null,
  preco         numeric(10,2) not null,
  preco_antigo  numeric(10,2),
  preco_max     numeric(10,2),  -- anúncio com variações: o maior preço
  desconto      int default 0,
  baixou        boolean not null default false,  -- true = o preço caiu desde a última vez que o robô viu
  vendas        int default 0,
  nota          numeric(3,2),
  comissao      numeric(6,4),
  foto          text,
  link          text not null,
  precisa_link  boolean not null default false,  -- true = falta colar o seu link de afiliada
  palavra       text,
  status        text not null default 'nova' check (status in ('nova','postada','ignorada')),
  encontrada_em timestamptz not null default now(),
  postada_em    timestamptz,
  unique (loja, item_id)
);

alter table ofertas add column if not exists baixou boolean not null default false;
alter table ofertas add column if not exists precisa_link boolean not null default false;
alter table ofertas add column if not exists preco_max numeric(10,2);

create index if not exists ofertas_status_idx on ofertas (status, encontrada_em desc);

-- Todo produto que o robô já viu, com o preço da última vez (é assim que ele percebe quando baixa)
create table if not exists acompanhados (
  loja          text not null,
  item_id       text not null,
  nome          text,
  ultimo_preco  numeric(10,2) not null,
  menor_preco   numeric(10,2) not null,
  maior_preco   numeric(10,2) not null,
  visto_em      timestamptz not null default now(),
  primary key (loja, item_id)
);

-- Histórico: uma linha cada vez que o preço de um produto muda
create table if not exists precos (
  id       bigint generated always as identity primary key,
  loja     text not null,
  item_id  text not null,
  preco    numeric(10,2) not null,
  visto_em timestamptz not null default now()
);

create index if not exists precos_item_idx on precos (loja, item_id, visto_em desc);

-- Palavras que o robô procura (dá para mudar pela página)
create table if not exists palavras (
  palavra text primary key,
  ativa   boolean not null default true
);

insert into palavras (palavra) values
  ('vela umbanda'), ('vela 7 dias'), ('guia umbanda'), ('fio de contas orixá'),
  ('pemba'), ('imagem orixá'), ('imagem preto velho'), ('imagem pomba gira'),
  ('imagem exu'), ('ervas para banho'), ('defumador'), ('incenso'),
  ('roupa de santo'), ('saia de ração'), ('ojá'), ('saia umbanda'),
  ('bata umbanda'), ('roupa candomblé'), ('alguidar'), ('quartinha'),
  ('cigana umbanda'), ('atabaque'),
  ('roupa de ração'), ('calça branca'), ('esteira de palha'), ('singuê'), ('pano da costa')
on conflict do nothing;

-- Palavras proibidas: produto com qualquer uma delas no nome é ignorado pelo robô
create table if not exists bloqueadas (
  palavra text primary key
);

insert into bloqueadas (palavra) values
  ('whisky'), ('coquetel'), ('drink'), ('maçarico'), ('bebida'), ('cerveja'),
  ('meia calça'), ('meia-calça'), ('ballet'), ('jazz'),
  ('ergométrica'), ('esteira de corrida'), ('esteira elétrica')
on conflict do nothing;

alter table bloqueadas enable row level security;

-- Produtos favoritos: o robô confere o preço deles em toda busca, e eles entram na fila
-- mesmo sem desconto (só respeitam o intervalo de repetição).
create table if not exists favoritos (
  id            bigint generated always as identity primary key,
  loja          text not null,
  item_id       text not null,
  shop_id       text,
  nome          text,
  link_original text not null,
  obs           text,  -- suas opiniões sobre o produto, uma por linha
  ativo         boolean not null default true,
  adicionado_em timestamptz not null default now(),
  unique (loja, item_id)
);

alter table favoritos add column if not exists obs text;

insert into favoritos (loja, item_id, shop_id, nome, link_original) values
  ('shopee', '58205363236', '322296466', 'Saia de ração branca', 'https://shopee.com.br/product/322296466/58205363236'),
  ('shopee', '22498549541', '1550896015', 'Esteira de palha artesanal 1,90 x 1,00', 'https://shopee.com.br/product/1550896015/22498549541'),
  ('shopee', '58205634013', '322296466', 'Conjunto 3 peças: saia, ojá e pano da costa', 'https://shopee.com.br/product/322296466/58205634013'),
  ('shopee', '22991306320', '304805759', 'Kit 3 calças brancas de tactel', 'https://shopee.com.br/product/304805759/22991306320'),
  ('shopee', '22531949356', '491987047', 'Singuê (top bustiê)', 'https://shopee.com.br/product/491987047/22531949356')
on conflict do nothing;

-- Cada vez que você posta uma oferta (guarda o preço e o modelo de mensagem usado)
create table if not exists postagens (
  id         bigint generated always as identity primary key,
  loja       text not null,
  item_id    text not null,
  preco      numeric(10,2) not null,
  modelo_id  bigint,
  postada_em timestamptz not null default now()
);

create index if not exists postagens_item_idx on postagens (loja, item_id);
create index if not exists postagens_modelo_idx on postagens (modelo_id, postada_em desc);

-- Modelos de mensagem. "palavras" diz para que produto o modelo serve (separe por vírgula).
-- Sem palavras = modelo geral, usado quando nenhum outro serve.
-- Cada modelo só repete depois de alguns dias (ajuste "dias_modelo").
create table if not exists modelos (
  id       bigint generated always as identity primary key,
  nome     text not null unique,
  palavras text not null default '',
  texto    text not null,
  ativo    boolean not null default true
);

insert into modelos (nome, palavras, texto) values
('Vela: a conta do mês', 'vela 7 dias, vela de 7 dias', '🕯️ *{nome}*

Se você acende uma vela por semana, são 4 por mês. Com esse kit de {quantidade} velas você fica tranquila por {meses}!

{de_por}
Sai a {unitario} cada vela
Menor valor anunciado no grupo: {menor_grupo}

🛒 {link}'),
('Vela: nunca deixe faltar', 'vela 7 dias, vela de 7 dias', '🕯️ Sabe aquele dia que você vai acender a vela e não tem nenhuma em casa?

*{nome}*
São {quantidade} velas, dá pra {meses} de firmeza.

{de_por} {off}
Cada vela sai por só {unitario} 🕯️
Menor valor anunciado no grupo: {menor_grupo}

👉 {link}'),
('Vela: estoque do mês', 'vela 7 dias, vela de 7 dias', '✨ Hora de abastecer o estoque de velas!

*{nome}*
{quantidade} velas = {meses} sem se preocupar (uma por semana).

{de_por}
Dá {unitario} por vela
Você economiza {economia}
Menor valor anunciado no grupo: {menor_grupo}

🛒 {link}'),
('Guia: firmeza', 'guia, fio de contas, colar', '📿 *{nome}*

Guia bonita e caprichada, do jeitinho que o santo merece.

{de_por} {off}
Menor valor anunciado no grupo: {menor_grupo}

🛒 {link}'),
('Guia: presente', 'guia, fio de contas, colar', '📿 Pensando em presentear alguém da corrente?

*{nome}*
{de_por}

👉 {link}'),
('Imagem: altar', 'imagem, estátua, estatua', '🙏🏾 Seu altar merece!

*{nome}*

{de_por} {off}
Menor valor anunciado no grupo: {menor_grupo}

🛒 {link}'),
('Imagem: achado', 'imagem, estátua, estatua', '🙏🏾 Olha que achado:

*{nome}*
{de_por}
Economia de {economia}

👉 {link}'),
('Ervas e defumação', 'erva, banho, defumador, incenso', '🌿 Banho e defumação em dia!

*{nome}*
{de_por} {off}

🛒 {link}'),
('Ervas: limpeza', 'erva, banho, defumador, incenso', '🌿 Pra limpar a energia da casa e do corpo:

*{nome}*
{de_por}
Menor valor anunciado no grupo: {menor_grupo}

👉 {link}'),
('Roupa de santo', 'saia, bata, ojá, oja, roupa, turbante, pano, singue, bustie', '👗 Pra gira ficar ainda mais bonita:

*{nome}*
{de_por} {off}

🛒 {link}'),
('Roupa de ração: sabia?', 'calca branca, camisa branca, blusa branca, bermuda branca, roupa branca', '🤍 Sabia que dá pra usar como roupa de ração?

*{nome}*
Branca, leve e simples: perfeita pras funções e pro dia a dia no terreiro.

{de_por} {off}
Menor valor anunciado no grupo: {menor_grupo}

🛒 {link}'),
('Roupa de ração: estoque', 'calca branca, camisa branca, blusa branca, bermuda branca, roupa branca', '🤍 Roupa de ração nunca é demais, ainda mais em época de obrigação!

*{nome}*
{de_por}
{quantidade} peças, sai a {unitario} cada
Economia de {economia}

👉 {link}'),
('Roupa: achado', 'saia, bata, ojá, oja, roupa, turbante, pano, singue, bustie', '👗 Achadinho pra roupa de ração:

*{nome}*
{de_por}
Economia de {economia}

👉 {link}'),
('Geral: oferta', '', '{emoji} *{nome}*

{de_por} {off}
Menor valor anunciado no grupo: {menor_grupo}

🛒 Compre aqui: {link}'),
('Geral: achadinho', '', '{emoji} Achadinho do dia!

*{nome}*
{de_por}
Economia de {economia}

👉 {link}'),
('Geral: corre', '', '🏃🏾‍♀️ Corre que é por pouco tempo!

{emoji} *{nome}*
{de_por}

🛒 {link}')
on conflict (nome) do nothing;

-- Filtros do robô (números)
create table if not exists ajustes (
  chave text primary key,
  valor text not null
);

insert into ajustes (chave, valor) values
  ('desconto_minimo', '15'),   -- só guarda oferta com pelo menos 15% de desconto
  ('queda_minima', '10'),      -- ou que baixou pelo menos 10% desde a última vez que o robô viu
  ('nota_minima', '4.5'),      -- avaliação mínima do produto (quando a loja informa)
  ('preco_maximo', '300'),     -- não traz nada acima de R$ 300
  ('dias_para_repetir', '15'), -- produto já postado só volta depois de 15 dias
  ('dias_modelo', '7')         -- um modelo de mensagem só repete depois de 7 dias
on conflict do nothing;

-- Configurações em texto e a conexão com o Mercado Livre (só o robô lê)
create table if not exists config (
  chave text primary key,
  valor text not null
);

alter table favoritos add column if not exists textos jsonb;
alter table ofertas   add column if not exists textos jsonb;

-- Produtos que você removeu: o robô nunca mais traz
create table if not exists removidos (
  loja        text not null,
  item_id     text not null,
  nome        text,
  removido_em timestamptz not null default now(),
  primary key (loja, item_id)
);
alter table removidos enable row level security;

-- Tranca as tabelas: só o robô (com a chave secreta) mexe nelas.
alter table ofertas      enable row level security;
alter table acompanhados enable row level security;
alter table precos       enable row level security;
alter table palavras     enable row level security;
alter table ajustes      enable row level security;
alter table config       enable row level security;
alter table postagens    enable row level security;
alter table modelos      enable row level security;
alter table favoritos    enable row level security;

-- Limpeza: apaga coisas velhas, para o banco não encher.
create or replace function limpar_ofertas_velhas() returns void
language sql as $$
  delete from ofertas
  where status <> 'postada' and encontrada_em < now() - interval '10 days';
  delete from ofertas
  where status = 'postada' and postada_em < now() - interval '90 days';
  delete from acompanhados where visto_em < now() - interval '60 days';
  delete from precos where visto_em < now() - interval '90 days';
$$;
