begin;

alter table public.user_module_permissions
  add column if not exists last_mile_tickets_access boolean not null default false;

create or replace function public.can_last_mile_tickets() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_profiles p where p.id = auth.uid() and p.is_active
      and (p.role = 'admin' or exists (
        select 1 from public.user_module_permissions m
        where m.user_id = p.id and m.last_mile_tickets_access
      ))
  )
$$;
revoke all on function public.can_last_mile_tickets() from public;
grant execute on function public.can_last_mile_tickets() to authenticated;

create table if not exists public.last_mile_tickets (
  id uuid primary key,
  content jsonb not null,
  remessa text generated always as (nullif(content->'values'->>'remessa', '')) stored,
  version integer not null default 1,
  created_by uuid not null references public.user_profiles(id),
  updated_by uuid not null references public.user_profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint last_mile_tickets_remessa_unique unique (remessa),
  constraint last_mile_tickets_remessa_valid check (remessa is null or remessa ~ '^[0-9]{15}$')
);

create table if not exists public.last_mile_ticket_history (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.last_mile_tickets(id),
  version integer not null,
  content jsonb not null,
  changed_by uuid not null references public.user_profiles(id),
  changed_at timestamptz not null default now(),
  unique (ticket_id, version)
);
create index if not exists last_mile_ticket_history_ticket on public.last_mile_ticket_history(ticket_id, version desc);

create or replace function public.guard_last_mile_ticket() returns trigger
language plpgsql security definer set search_path = public as $$
declare field text;
begin
  if not public.can_last_mile_tickets() then
    raise exception 'Sem permissao para tickets Last Mile Varzea.' using errcode = '42501';
  end if;
  if jsonb_typeof(new.content) is distinct from 'object' or octet_length(new.content::text) > 65536
    or jsonb_typeof(new.content->'values') is distinct from 'object' then
    raise exception 'Conteudo do ticket invalido.';
  end if;
  foreach field in array array['remessa','situacao','vencimento','tipo','motorista','cliente','telCliente','endereco','valor','reclamacao','bipagem','ultimaBipagem'] loop
    if jsonb_typeof(new.content->'values'->field) is distinct from 'string'
      or length(new.content->'values'->>field) > 4000 then
      raise exception 'Campo do ticket invalido: %', field;
    end if;
  end loop;
  foreach field in array array['driverPhone','notes','customerMessage','driverMessage'] loop
    if jsonb_typeof(new.content->field) is distinct from 'string' or length(new.content->>field) > 6000 then
      raise exception 'Campo do ticket invalido: %', field;
    end if;
  end loop;
  foreach field in array array['reviewed','customerSent','driverSent'] loop
    if jsonb_typeof(new.content->field) is distinct from 'boolean' then
      raise exception 'Confirmacao do ticket invalida: %', field;
    end if;
  end loop;
  foreach field in array array['sources','warnings'] loop
    if jsonb_typeof(new.content->field) is distinct from 'array' then
      raise exception 'Origem/avisos do ticket invalidos.';
    end if;
    if jsonb_array_length(new.content->field) > 200 or exists (
      select 1 from jsonb_array_elements(new.content->field) entry
      where jsonb_typeof(entry) <> 'string' or length(entry #>> '{}') > 1000
    ) then raise exception 'Origem/avisos do ticket invalidos.'; end if;
  end loop;
  if (new.content->>'reviewed')::boolean and coalesce(new.content->'values'->>'remessa', '') !~ '^[0-9]{15}$' then
    raise exception 'Confira a remessa antes de marcar revisado.';
  end if;
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.id := old.id;
    new.version := old.version + 1;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.guard_last_mile_ticket() from public;
drop trigger if exists last_mile_ticket_guard on public.last_mile_tickets;
create trigger last_mile_ticket_guard before insert or update on public.last_mile_tickets
for each row execute function public.guard_last_mile_ticket();

create or replace function public.audit_last_mile_ticket() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.last_mile_ticket_history(ticket_id, version, content, changed_by)
    values(new.id, new.version, new.content, auth.uid());
  return new;
end;
$$;
revoke all on function public.audit_last_mile_ticket() from public;
drop trigger if exists last_mile_ticket_audit on public.last_mile_tickets;
create trigger last_mile_ticket_audit after insert or update on public.last_mile_tickets
for each row execute function public.audit_last_mile_ticket();

alter table public.last_mile_tickets enable row level security;
alter table public.last_mile_ticket_history enable row level security;
revoke all on public.last_mile_tickets, public.last_mile_ticket_history from anon, authenticated;
grant select, insert, update on public.last_mile_tickets to authenticated;
grant select on public.last_mile_ticket_history to authenticated;
drop policy if exists last_mile_tickets_read on public.last_mile_tickets;
create policy last_mile_tickets_read on public.last_mile_tickets for select to authenticated
using(public.can_last_mile_tickets());
drop policy if exists last_mile_tickets_insert on public.last_mile_tickets;
create policy last_mile_tickets_insert on public.last_mile_tickets for insert to authenticated
with check(public.can_last_mile_tickets());
drop policy if exists last_mile_tickets_update on public.last_mile_tickets;
create policy last_mile_tickets_update on public.last_mile_tickets for update to authenticated
using(public.can_last_mile_tickets()) with check(public.can_last_mile_tickets());
drop policy if exists last_mile_ticket_history_read on public.last_mile_ticket_history;
create policy last_mile_ticket_history_read on public.last_mile_ticket_history for select to authenticated
using(public.can_last_mile_tickets());

notify pgrst, 'reload schema';
commit;
