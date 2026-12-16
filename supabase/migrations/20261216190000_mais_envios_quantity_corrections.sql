begin;

alter table public.mais_envios_closings
  add column if not exists quantity_revision integer not null default 0 check (quantity_revision >= 0),
  add column if not exists quantity_adjustments jsonb not null default '[]' check (jsonb_typeof(quantity_adjustments)='array');

create table if not exists public.mais_envios_quantity_history(
  closing_id uuid not null references public.mais_envios_closings(id),
  revision integer not null check (revision > 0),
  smart_key text not null,
  original_packages integer not null check (original_packages >= 0),
  previous_packages integer not null check (previous_packages >= 0),
  packages integer not null check (packages >= 0),
  reason text not null check (length(btrim(reason)) between 5 and 1000),
  created_by uuid not null references public.user_profiles(id),
  created_at timestamptz not null default now(),
  primary key(closing_id,revision)
);
alter table public.mais_envios_quantity_history enable row level security;
revoke all on public.mais_envios_quantity_history from public,anon,authenticated;
grant select on public.mais_envios_quantity_history to authenticated,service_role;
drop policy if exists mais_envios_quantity_history_read on public.mais_envios_quantity_history;
create policy mais_envios_quantity_history_read on public.mais_envios_quantity_history
for select to authenticated using(public.can_mais_envios_finance(false));

create or replace function public.guard_mais_envios_quantity_history() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op<>'INSERT' then raise exception 'Historico de quantidades e imutavel.'; end if;
  if auth.uid() is null or not public.can_mais_envios_finance(true) or new.created_by is distinct from auth.uid() then
    raise exception 'Sem permissao para corrigir quantidades.' using errcode='42501';
  end if;
  return new;
end;
$$;
drop trigger if exists mais_envios_quantity_history_guard on public.mais_envios_quantity_history;
create trigger mais_envios_quantity_history_guard before insert or update or delete on public.mais_envios_quantity_history
for each row execute function public.guard_mais_envios_quantity_history();

create or replace function public.guard_mais_envios_closing() returns trigger
language plpgsql security definer set search_path='' as $$
declare change public.mais_envios_quantity_history; expected jsonb;
begin
  if tg_op='DELETE' then raise exception 'Fechamento confirmado e imutavel. Preserve o snapshot original.'; end if;
  if tg_op='UPDATE' then
    if auth.uid() is null or not public.can_mais_envios_finance(true) then raise exception 'Sem permissao para corrigir quantidades.' using errcode='42501'; end if;
    if (to_jsonb(new)-array['quantity_revision','quantity_adjustments']) is distinct from
      (to_jsonb(old)-array['quantity_revision','quantity_adjustments']) or new.quantity_revision<>old.quantity_revision+1 then
      raise exception 'Preserve o fechamento original. Use a correcao auditada de quantidade.';
    end if;
    select * into change from public.mais_envios_quantity_history where closing_id=new.id and revision=new.quantity_revision;
    if not found or change.created_by is distinct from auth.uid() then raise exception 'Correcao sem historico autorizado.'; end if;
    select coalesce(jsonb_agg(item),'[]'::jsonb) into expected from jsonb_array_elements(old.quantity_adjustments) item where item->>'smart_key'<>change.smart_key;
    expected:=expected || jsonb_build_array(jsonb_build_object('smart_key',change.smart_key,'packages',change.packages,'reason',change.reason,'revision',change.revision));
    if new.quantity_adjustments is distinct from expected then raise exception 'Quantidade diferente da correcao registrada.'; end if;
    return new;
  end if;
  if not public.can_mais_envios_finance(true) or new.created_by is distinct from auth.uid() then raise exception 'Sem permissao para confirmar fechamento Mais Envios.'; end if;
  if new.quantity_revision<>0 or new.quantity_adjustments<>'[]'::jsonb then raise exception 'Confirme a base original antes de corrigir quantidades.'; end if;
  perform pg_advisory_xact_lock(hashtext('mais-envios-closings'));
  if exists(select 1 from jsonb_array_elements(new.rows) item where
    coalesce(item->>'kind','') not in ('marketplace','posting') or coalesce(item->>'validity','') not in ('valid','invalid','duplicate')
    or coalesce(item->>'period','')<>new.period or length(btrim(coalesce(item->>'smart','')))=0
    or length(btrim(coalesce(item->>'code','')))=0 or coalesce(item->>'valueCents','') !~ '^-?[0-9]{1,13}$'
    or jsonb_typeof(item->'values') is distinct from 'array'
    or coalesce(item->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Confira as linhas, validacoes e Smarts antes de confirmar.';
  end if;
  if (select count(distinct item->>'id') from jsonb_array_elements(new.rows) item)<>jsonb_array_length(new.rows) then raise exception 'Identificadores repetidos.'; end if;
  if exists(select 1 from jsonb_array_elements(new.rows) item group by item->>'kind',upper(item->>'code')
    having count(*) filter(where item->>'kind'='posting' or item->>'validity'='valid')>1) then raise exception 'Etiquetas ou codigos validos repetidos.'; end if;
  if exists(select 1 from jsonb_array_elements(new.rows) item where
    (select count(*) from jsonb_array_elements(new.contacts) contact where lower(btrim(contact->>'smart'))=lower(btrim(item->>'smart')))<>1) then
    raise exception 'Confira o contato unico de cada Smart.';
  end if;
  if exists(select 1 from public.mais_envios_closings saved cross join lateral jsonb_array_elements(saved.rows) old_item
    cross join jsonb_array_elements(new.rows) item where old_item->>'kind'=item->>'kind' and upper(old_item->>'code')=upper(item->>'code')
    and (item->>'kind'='posting' or item->>'validity'='valid')) then raise exception 'Etiqueta ou codigo ja confirmado em outro fechamento. Atualize e revise as duplicidades.'; end if;
  return new;
end;
$$;

create or replace function public.correct_mais_envios_quantity(p_closing_id uuid,p_smart_key text,p_packages integer,p_reason text,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  closing public.mais_envios_closings;
  original_count integer;
  previous_count integer;
  next_adjustments jsonb;
begin
  if auth.uid() is null or not public.can_mais_envios_finance(true) then raise exception 'Sem permissao para corrigir quantidades.' using errcode='42501'; end if;
  if p_packages is null or p_packages<0 or p_reason is null or length(btrim(p_reason)) not between 5 and 1000 then
    raise exception 'Informe uma quantidade inteira nao negativa e o motivo da correcao (5 a 1000 caracteres).';
  end if;
  select * into closing from public.mais_envios_closings where id=p_closing_id for update;
  if not found then raise exception 'Fechamento nao encontrado.'; end if;
  if closing.quantity_revision is distinct from p_expected_revision then raise exception 'O fechamento mudou. Atualize antes de corrigir.' using errcode='40001'; end if;
  if not exists(select 1 from jsonb_array_elements(closing.contacts) contact where lower(btrim(contact->>'smart'))=p_smart_key) then raise exception 'Smart nao encontrada no fechamento.'; end if;
  if exists(select 1 from public.mais_envios_closing_mail where closing_id=p_closing_id and smart_key=p_smart_key and status in ('enviando','incerto')) then
    raise exception 'Ha envio em andamento ou sem confirmacao. Confira a caixa remetente e resolva essa tentativa antes de corrigir.';
  end if;
  select count(*)::integer into original_count from jsonb_array_elements(closing.rows) item
    where item->>'kind'='marketplace' and item->>'validity'='valid' and lower(btrim(item->>'smart'))=p_smart_key;
  select (item->>'packages')::integer into previous_count from jsonb_array_elements(closing.quantity_adjustments) item where item->>'smart_key'=p_smart_key;
  previous_count:=coalesce(previous_count,original_count);
  if p_packages=previous_count then raise exception 'A quantidade informada ja e a atual.'; end if;
  insert into public.mais_envios_quantity_history(closing_id,revision,smart_key,original_packages,previous_packages,packages,reason,created_by)
  values(p_closing_id,closing.quantity_revision+1,p_smart_key,original_count,previous_count,p_packages,btrim(p_reason),auth.uid());
  select coalesce(jsonb_agg(item),'[]'::jsonb) into next_adjustments from jsonb_array_elements(closing.quantity_adjustments) item where item->>'smart_key'<>p_smart_key;
  next_adjustments:=next_adjustments || jsonb_build_array(jsonb_build_object('smart_key',p_smart_key,'packages',p_packages,'reason',btrim(p_reason),'revision',closing.quantity_revision+1));
  update public.mais_envios_closings set quantity_revision=quantity_revision+1,quantity_adjustments=next_adjustments
    where id=p_closing_id returning * into closing;
  return to_jsonb(closing);
end;
$$;
revoke all on function public.correct_mais_envios_quantity(uuid,text,integer,text,integer) from public,anon;
grant execute on function public.correct_mais_envios_quantity(uuid,text,integer,text,integer) to authenticated;

alter table public.mais_envios_closing_mail add column if not exists quantity_revision integer not null default 0 check(quantity_revision>=0);
alter table public.mais_envios_closing_mail drop constraint if exists mais_envios_closing_mail_closing_id_smart_key_key;
create unique index if not exists mais_envios_closing_mail_revision_unique on public.mais_envios_closing_mail(closing_id,smart_key,quantity_revision);
create or replace function public.guard_mais_envios_mail_quantity() returns trigger
language plpgsql security definer set search_path='' as $$
declare adjustments jsonb; current_revision integer;
begin
  if tg_op='UPDATE' then
    if new.quantity_revision is distinct from old.quantity_revision or new.closing_id is distinct from old.closing_id or new.smart_key is distinct from old.smart_key then
      raise exception 'A versao de um envio registrado nao pode ser alterada.';
    end if;
    return new;
  end if;
  select quantity_adjustments into adjustments from public.mais_envios_closings where id=new.closing_id for update;
  select (item->>'revision')::integer into current_revision from jsonb_array_elements(adjustments) item where item->>'smart_key'=new.smart_key;
  if new.quantity_revision is distinct from coalesce(current_revision,0) then
    raise exception 'A quantidade mudou. Atualize o fechamento antes de enviar.' using errcode='40001';
  end if;
  return new;
end;
$$;
drop trigger if exists mais_envios_mail_quantity_guard on public.mais_envios_closing_mail;
create trigger mais_envios_mail_quantity_guard before insert or update on public.mais_envios_closing_mail
for each row execute function public.guard_mais_envios_mail_quantity();
revoke all on function public.guard_mais_envios_quantity_history(),public.guard_mais_envios_mail_quantity(),public.guard_mais_envios_closing() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
