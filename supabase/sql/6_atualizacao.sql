-- ATUALIZAÇÃO 3: suas observações nos favoritos (uma opinião por linha)
-- Cole no SQL Editor e clique em Run. Pode rodar mais de uma vez.
alter table favoritos add column if not exists obs text;
