begin;
alter table public.drops
  add column if not exists cnh_issued_at date,
  add column if not exists cnh_registration text,
  add column if not exists bank_name text,
  add column if not exists bank_branch text,
  add column if not exists bank_account text;
commit;
