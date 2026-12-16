begin;
create table if not exists public.last_mile_closing_mail (
  id uuid primary key default gen_random_uuid(),
  period_key text not null check (period_key ~ '^[0-9]{4}-(0[1-9]|1[0-2])-[12]$'),
  driver_code text not null,
  drop_id uuid not null references public.drops(id),
  recipient text not null,
  workbook_hash text not null,
  driver_snapshot jsonb not null,
  subject text not null,
  body text not null,
  total_cents bigint not null check (total_cents > 0),
  requested_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  status text not null default 'enviando' check (status in ('enviando', 'aceito', 'incerto')),
  sent_at timestamptz,
  error_message text,
  unique (period_key, driver_code),
  unique (period_key, drop_id)
);
alter table public.last_mile_closing_mail enable row level security;
revoke all on public.last_mile_closing_mail from anon, authenticated;
grant select on public.last_mile_closing_mail to authenticated;
grant all on public.last_mile_closing_mail to service_role;
drop policy if exists last_mile_mail_read on public.last_mile_closing_mail;
create policy last_mile_mail_read on public.last_mile_closing_mail for select to authenticated using (
  exists (select 1 from public.user_profiles p where p.id = auth.uid() and p.is_active and (
    p.role = 'admin' or exists (select 1 from public.user_module_permissions m where m.user_id = p.id
      and m.financeiro_view and m.cadastros_view
      and coalesce(m.screen_access->>'/last-mile-varzea/fechamento-quinzenal', 'true') <> 'false')
  ))
);
create or replace function public.check_last_mile_mail_recipient() returns trigger
language plpgsql set search_path = public as $$
declare current_drop public.drops;
begin
  select * into current_drop from public.drops where id = new.drop_id for share;
  if not found or current_drop.registration_type <> 'last_mile' or current_drop.is_active = false
    or btrim(coalesce(current_drop.email, '')) <> new.recipient then
    raise exception 'Cadastro alterado antes do envio' using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function public.check_last_mile_mail_recipient() from public;
drop trigger if exists last_mile_mail_recipient on public.last_mile_closing_mail;
create trigger last_mile_mail_recipient before insert on public.last_mile_closing_mail
  for each row execute function public.check_last_mile_mail_recipient();
commit;
