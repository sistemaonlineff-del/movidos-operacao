begin;
alter table public.financial_contestations
  add column if not exists observation text not null default '' check (length(observation) <= 2000);
notify pgrst,'reload schema';
commit;
