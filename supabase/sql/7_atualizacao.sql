-- ATUALIZAÇÃO 4: texto inicial com variações e produtos removidos
-- Pode rodar mais de uma vez.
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
