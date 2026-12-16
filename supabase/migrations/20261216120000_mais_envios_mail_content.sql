begin;
-- Historical sends keep NULL content; do not infer the message from today's model.
alter table public.mais_envios_closing_mail
  add column if not exists subject text check (subject is null or (length(btrim(subject)) between 1 and 200 and subject !~ E'[\r\n]')),
  add column if not exists body text check (body is null or length(btrim(body)) between 1 and 30000);
commit;
