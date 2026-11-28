-- ATUALIZAÇÃO 2: guarda o maior preço de anúncios com variações (kit de 10, 20, 50 velas...)
-- Cole no SQL Editor e clique em Run. Pode rodar mais de uma vez.
alter table ofertas add column if not exists preco_max numeric(10,2);
