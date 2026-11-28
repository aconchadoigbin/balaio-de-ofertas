-- ATUALIZAÇÃO 1: palavras proibidas (produtos nada a ver que o robô deve ignorar)
-- Cole no SQL Editor e clique em Run. Pode rodar mais de uma vez.

create table if not exists bloqueadas (
  palavra text primary key
);

insert into bloqueadas (palavra) values
  ('whisky'), ('coquetel'), ('drink'), ('maçarico'), ('bebida'), ('cerveja'),
  ('meia calça'), ('meia-calça'), ('ballet'), ('jazz'),
  ('ergométrica'), ('esteira de corrida'), ('esteira elétrica')
on conflict do nothing;

alter table bloqueadas enable row level security;
