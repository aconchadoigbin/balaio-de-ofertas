-- PASSO 3: faz o robô rodar sozinho todo dia às 7h e às 15h (horário de Brasília).
-- Antes de rodar, troque as DUAS coisas entre aspas:
--   SEU-PROJETO  -> o código do seu projeto (aparece no endereço do Supabase)
--   SUA-SENHA    -> a mesma senha que você colocou em PAINEL_SENHA

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'buscar-achadinhos',
  '0 10,18 * * *',
  $$
  select net.http_post(
    url := 'https://SEU-PROJETO.supabase.co/functions/v1/achadinhos',
    headers := '{"Content-Type": "application/json", "x-senha": "SUA-SENHA"}'::jsonb,
    body := '{"acao": "buscar"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $$
);
