begin;

alter table public.user_profiles add column if not exists login_deleted_at timestamptz;
alter table public.user_profiles drop constraint if exists user_profiles_email_key;
create unique index if not exists user_profiles_live_email_key on public.user_profiles(email) where login_deleted_at is null;
alter table public.user_module_permissions add column if not exists screen_access_version integer not null default 0;
alter table public.user_module_permissions alter column label_reader_access set default false;

create or replace function public.is_access_owner(target_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from auth.users where id = target_id and lower(email) in ('fabioaf9@gmail.com','talitapreviatti@gmail.com'))
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.user_profiles p where p.id = auth.uid() and p.is_active
    and p.login_deleted_at is null and p.role = 'admin' and public.is_access_owner(p.id))
$$;
create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.user_profiles where id = auth.uid() and is_active and login_deleted_at is null)
$$;

update public.user_profiles set role = 'operador' where role = 'admin' and not public.is_access_owner(id);
update public.employees set access_role = 'operador' where access_role = 'admin'
  and lower(personal_email) not in ('fabioaf9@gmail.com','talitapreviatti@gmail.com');
update public.user_profiles set role = 'admin' where public.is_access_owner(id) and is_active and login_deleted_at is null;
do $$ begin
  if not exists(select 1 from public.user_profiles where public.is_access_owner(id) and is_active and login_deleted_at is null) then
    raise exception 'Confirme uma conta ativa de Fabio ou Talita antes de zerar os acessos.';
  end if;
end $$;

create or replace function public.guard_account_access() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.role = 'admin' and not public.is_access_owner(new.id) then
    raise exception 'Somente Fabio e Talita podem ser administradores.' using errcode = '42501';
  end if;
  if new.login_deleted_at is not null and new.is_active then
    raise exception 'Um login excluido nao pode ser reativado.';
  end if;
  if tg_op = 'UPDATE' and old.login_deleted_at is not null and new.login_deleted_at is distinct from old.login_deleted_at then
    raise exception 'O registro da exclusao do login e permanente.';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_account_access on public.user_profiles;
create trigger guard_account_access before insert or update on public.user_profiles for each row execute function public.guard_account_access();

create or replace function public.screen_permission_rules() returns table(screen text, capabilities text[])
language sql immutable set search_path = '' as $$
  values
    ('/',array['cadastros_view']),
    ('/cadastros',array['cadastros_view']),
    ('/cadastros/novo',array['cadastros_view','cadastros_create','cadastros_edit','cadastros_delete']),
    ('/cadastros/pre-cadastros',array['cadastros_view','cadastros_create','cadastros_edit','cadastros_delete']),
    ('/cadastros/mais-envios',array['cadastros_view']),
    ('/cadastros/mais-envios/novo',array['cadastros_view','cadastros_create','cadastros_edit','cadastros_delete']),
    ('/cadastros/last-mile',array['cadastros_view']),
    ('/cadastros/last-mile/novo',array['cadastros_view','cadastros_create','cadastros_edit','cadastros_delete']),
    ('/last-mile-varzea/importar-motoristas',array['cadastros_view','cadastros_create']),
    ('/last-mile-varzea/fechamento-quinzenal',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/last-mile-varzea/tickets',array['last_mile_tickets_access']),
    ('/financeiro/jt/indicadores',array['financeiro_view','financeiro_manage']),
    ('/financeiro/jt/expedicao',array['financeiro_view','financeiro_manage']),
    ('/financeiro/jt/monitoramento',array['financeiro_view','financeiro_manage']),
    ('/financeiro',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro#reembolso',array['financeiro_view','financeiro_manage']),
    ('/financeiro/pagamento-total',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/pagamento-detalhes',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/extravios',array['financeiro_view','financeiro_manage']),
    ('/financeiro/cnab',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/jt/fechamento',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/jt/pagamento-total',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/jt/pagamento-detalhes',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/jt/extravios',array['financeiro_view','financeiro_manage']),
    ('/financeiro/mais-envios/pagamento-total',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/mais-envios/pagamento-detalhes',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/notas-fiscais',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/financeiro/contestacoes',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/funcionarios',array['funcionarios_view','funcionarios_manage']),
    ('/leitor-etiquetas',array['label_reader_access']),
    ('/rotas-compartilhadas',array['delivery_routes_manage']),
    ('/rotas-entrega',array['delivery_routes_manage']),
    ('/mensagens',array[]::text[]),('/documentos',array[]::text[])
$$;

create or replace function public.derive_screen_permissions() returns trigger
language plpgsql set search_path = '' as $$
declare caps jsonb; dependency record;
begin
  if jsonb_typeof(new.screen_access) is distinct from 'object' or exists(
    select 1 from jsonb_each(new.screen_access) where jsonb_typeof(value) <> 'boolean'
  ) then raise exception 'Envie permissoes por tela com valores verdadeiro ou falso.'; end if;
  if new.screen_access->'/financas' = 'true'::jsonb or new.screen_access->'/configuracoes' = 'true'::jsonb then
    raise exception 'Financeiro privado e Configuracoes sao exclusivos dos administradores.';
  end if;
  new.screen_access := new.screen_access - '/financas' - '/configuracoes';
  if exists(select 1 from jsonb_object_keys(new.screen_access) k where not exists(select 1 from public.screen_permission_rules() r where r.screen=k)) then
    raise exception 'Uma das telas informadas nao existe.';
  end if;
  for dependency in select * from (values
    ('/cadastros/novo','/cadastros'),('/cadastros/mais-envios/novo','/cadastros/mais-envios'),
    ('/cadastros/last-mile/novo','/cadastros/last-mile'),('/last-mile-varzea/importar-motoristas','/cadastros/last-mile')
  ) as d(child,parent) loop
    if new.screen_access->dependency.child = 'true'::jsonb and new.screen_access->dependency.parent is distinct from 'true'::jsonb then
      raise exception 'Conceda a lista de cadastros antes da edicao ou importacao.';
    end if;
  end loop;
  select coalesce(jsonb_object_agg(capability,true),'{}'::jsonb) into caps
  from public.screen_permission_rules() r cross join lateral unnest(r.capabilities) capability
  where new.screen_access->r.screen = 'true'::jsonb;
  new.cadastros_view := coalesce((caps->>'cadastros_view')::boolean,false);
  new.cadastros_create := coalesce((caps->>'cadastros_create')::boolean,false);
  new.cadastros_edit := coalesce((caps->>'cadastros_edit')::boolean,false);
  new.cadastros_delete := coalesce((caps->>'cadastros_delete')::boolean,false);
  new.financeiro_view := coalesce((caps->>'financeiro_view')::boolean,false);
  new.financeiro_manage := coalesce((caps->>'financeiro_manage')::boolean,false);
  new.funcionarios_view := coalesce((caps->>'funcionarios_view')::boolean,false);
  new.funcionarios_manage := coalesce((caps->>'funcionarios_manage')::boolean,false);
  new.label_reader_access := coalesce((caps->>'label_reader_access')::boolean,false);
  new.delivery_routes_manage := coalesce((caps->>'delivery_routes_manage')::boolean,false);
  new.last_mile_tickets_access := coalesce((caps->>'last_mile_tickets_access')::boolean,false);
  new.configuracoes_manage := false;
  new.screen_access_version := 2;
  return new;
end;
$$;
drop trigger if exists derive_screen_permissions on public.user_module_permissions;
create trigger derive_screen_permissions before insert or update on public.user_module_permissions for each row execute function public.derive_screen_permissions();

-- Reset once. Reapplying the migration does not erase grants made after the reset.
update public.user_module_permissions set screen_access = '{}'::jsonb where screen_access_version < 2;
insert into public.user_module_permissions(user_id) select id from public.user_profiles on conflict(user_id) do nothing;
alter table public.user_module_permissions alter column screen_access_version set default 2;

create or replace function public.has_screen_access(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active_user() and (public.is_admin() or (
    path not in ('/financas','/configuracoes') and exists(
      select 1 from public.user_module_permissions p join public.screen_permission_rules() r on r.screen=path
      where p.user_id=auth.uid() and p.screen_access_version=2 and p.screen_access->path='true'::jsonb
    )))
$$;
create or replace function public.has_any_screen(paths text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from unnest(paths) p where public.has_screen_access(p))
$$;
create or replace function public.has_module_permission(permission_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists(select 1 from public.screen_permission_rules() r
    where permission_name=any(r.capabilities) and public.has_screen_access(r.screen))
$$;
create or replace function public.financial_screen_paths(scope text) returns text[]
language sql immutable set search_path = '' as $$
  select case scope
    when 'imile' then array['/financeiro','/financeiro#reembolso','/financeiro/pagamento-total','/financeiro/pagamento-detalhes','/financeiro/extravios','/financeiro/cnab']
    when 'jt' then array['/financeiro/jt/fechamento','/financeiro/jt/pagamento-total','/financeiro/jt/pagamento-detalhes','/financeiro/jt/extravios']
    when 'mais' then array['/financeiro/mais-envios/pagamento-total','/financeiro/mais-envios/pagamento-detalhes']
    else array[]::text[] end
$$;
create or replace function public.can_mais_envios_finance(manage boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$ select public.has_any_screen(public.financial_screen_paths('mais')) $$;
create or replace function public.can_last_mile_tickets() returns boolean
language sql stable security definer set search_path = '' as $$ select public.has_screen_access('/last-mile-varzea/tickets') $$;
create or replace function public.can_manage_delivery_routes() returns boolean
language sql stable security definer set search_path = '' as $$ select public.has_any_screen(array['/rotas-entrega','/rotas-compartilhadas']) $$;

create or replace function public.screen_registration_allowed(kind text, write_access boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when kind='last_mile' then
    public.has_any_screen(array['/cadastros/last-mile/novo','/last-mile-varzea/importar-motoristas'])
    or (not write_access and public.has_any_screen(array['/cadastros/last-mile','/last-mile-varzea/fechamento-quinzenal'] || public.financial_screen_paths('jt')))
  else public.has_screen_access('/cadastros/novo')
    or (not write_access and public.has_any_screen(array['/','/cadastros','/cadastros/pre-cadastros','/financeiro/notas-fiscais','/financeiro/contestacoes'] ||
      public.financial_screen_paths('imile') || public.financial_screen_paths('mais')))
  end
$$;

create or replace function public.screen_table_allowed(table_name text, write_access boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when table_name='financial_views' and write_access then public.has_any_screen(array['/financeiro','/financeiro#reembolso'])
    when table_name='financial_view_changes' and write_access then public.has_screen_access('/financeiro')
    when table_name in ('financial_views','financial_periods','financial_drop_items','financial_payment_history','loss_events','email_logs','financial_view_changes') then
      public.has_any_screen(public.financial_screen_paths('imile') || case when write_access then array[]::text[] else array['/financeiro/notas-fiscais','/financeiro/contestacoes'] end)
    when table_name in ('jt_financial_views','jt_financial_view_changes') and write_access then public.has_screen_access('/financeiro/jt/fechamento')
    when table_name in ('jt_financial_views','jt_financial_periods','jt_financial_drop_items','jt_financial_payment_history','jt_loss_events','jt_email_logs','jt_financial_view_changes') then public.has_any_screen(public.financial_screen_paths('jt'))
    when table_name in ('mais_envios_registrations','mais_envios_stage_history') then public.has_screen_access('/cadastros/mais-envios/novo') or
      (not write_access and public.has_any_screen(array['/cadastros/mais-envios'] || public.financial_screen_paths('mais')))
    when table_name in ('mais_envios_closings','mais_envios_closing_mail','mais_envios_mail_recipients','mais_envios_cnab_links') then public.can_mais_envios_finance(write_access)
    when table_name='last_mile_closing_mail' then public.has_screen_access('/last-mile-varzea/fechamento-quinzenal')
    when table_name in ('last_mile_tickets','last_mile_ticket_history','last_mile_ticket_templates') then public.can_last_mile_tickets()
    when table_name in ('employees','employee_dependents','employee_documents') then public.has_screen_access('/funcionarios')
    when table_name in ('delivery_route_base','route_postal_changes') then public.has_screen_access('/rotas-entrega')
    when table_name='shared_delivery_routes' then public.has_screen_access('/rotas-compartilhadas')
    when table_name='delivery_volumes' then public.has_any_screen(array['/leitor-etiquetas','/rotas-entrega'])
    when table_name in ('financial_invoice_requests','financial_invoice_files','financial_invoice_intake') then public.has_screen_access('/financeiro/notas-fiscais')
    when table_name='financial_contestations' then public.has_screen_access('/financeiro/contestacoes')
    else false end
$$;

create or replace function public.guard_screen_business_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Keep the original actor when called inside a SECURITY DEFINER business RPC.
  if (auth.uid() is not null or auth.role() in ('anon','authenticated')) and not public.screen_table_allowed(tg_table_name,true) then
    raise exception 'Sem permissao para alterar dados desta tela.' using errcode='42501';
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
-- Older deployments may not have the route postal-code audit table.
create table if not exists public.route_postal_changes(
  id uuid primary key default gen_random_uuid(),
  reason text not null,
  previous_values jsonb not null,
  created_by uuid references public.user_profiles(id),
  created_at timestamptz not null default now()
);
alter table public.route_postal_changes enable row level security;
drop policy if exists route_postal_changes_read on public.route_postal_changes;
create policy route_postal_changes_read on public.route_postal_changes for select to authenticated
using(public.has_screen_access('/rotas-entrega'));
grant select on public.route_postal_changes to authenticated;

do $$
declare
  name text;
  missing text[];
  required_tables text[] := array[
    'financial_views','financial_periods','financial_drop_items','financial_payment_history','loss_events','email_logs','financial_view_changes',
    'jt_financial_views','jt_financial_periods','jt_financial_drop_items','jt_financial_payment_history','jt_loss_events','jt_email_logs','jt_financial_view_changes',
    'mais_envios_registrations','mais_envios_stage_history','mais_envios_closings','mais_envios_closing_mail','mais_envios_mail_recipients','mais_envios_cnab_links',
    'last_mile_closing_mail','last_mile_tickets','last_mile_ticket_history','last_mile_ticket_templates',
    'employees','employee_dependents','employee_documents','delivery_route_base','route_postal_changes','shared_delivery_routes','delivery_volumes',
    'financial_invoice_requests','financial_invoice_files','financial_invoice_intake','financial_contestations'
  ];
begin
  select array_agg(table_name order by table_name) into missing
    from unnest(required_tables) as required(table_name)
    where to_regclass('public.' || table_name) is null;
  if cardinality(missing) > 0 then
    raise exception 'Tabelas obrigatorias ausentes: %. Nao reaplique migracoes antigas sem conferir as dependencias.', array_to_string(missing,', ');
  end if;
  foreach name in array required_tables loop
    execute format('drop policy if exists screen_access_guard on public.%I',name);
    execute format('create policy screen_access_guard on public.%I as restrictive for all to authenticated using(public.screen_table_allowed(%L,false)) with check(public.screen_table_allowed(%L,true))',name,name,name);
    execute format('drop trigger if exists screen_access_write on public.%I',name);
    execute format('create trigger screen_access_write before insert or update or delete on public.%I for each row execute function public.guard_screen_business_write()',name);
  end loop;
end $$;

drop policy if exists screen_access_guard on public.drops;
create policy screen_access_guard on public.drops as restrictive for all to authenticated
using(public.screen_registration_allowed(registration_type,false)) with check(public.screen_registration_allowed(registration_type,true));
create or replace function public.guard_registration_screen_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null or auth.role() in ('anon','authenticated') then
    if tg_op<>'INSERT' and old.registration_type='last_mile' and not public.has_screen_access('/cadastros/last-mile/novo') then
      raise exception 'Importar motoristas nao permite editar ou excluir cadastros existentes.' using errcode='42501';
    end if;
    if tg_op <> 'INSERT' and not public.screen_registration_allowed(old.registration_type,true) then
      raise exception 'Sem permissao para alterar este cadastro.' using errcode='42501';
    end if;
    if tg_op <> 'DELETE' and not public.screen_registration_allowed(new.registration_type,true) then
      raise exception 'Sem permissao para este tipo de cadastro.' using errcode='42501';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists screen_access_write on public.drops;
create trigger screen_access_write before insert or update or delete on public.drops for each row execute function public.guard_registration_screen_write();

create or replace function public.screen_drop_document_allowed(target_id uuid, write_access boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.drops where id=target_id and public.screen_registration_allowed(registration_type,write_access))
$$;
drop policy if exists screen_access_guard on public.drop_documents;
create policy screen_access_guard on public.drop_documents as restrictive for all to authenticated
using(public.screen_drop_document_allowed(drop_id,false)) with check(public.screen_drop_document_allowed(drop_id,true));
do $$ begin
  if to_regclass('public.drop_photos') is not null then
    execute 'drop policy if exists screen_access_guard on public.drop_photos';
    execute 'create policy screen_access_guard on public.drop_photos as restrictive for all to authenticated using(public.screen_drop_document_allowed(drop_id,false)) with check(public.screen_drop_document_allowed(drop_id,true))';
  end if;
end $$;

drop policy if exists screen_access_guard on public.app_notes;
create policy screen_access_guard on public.app_notes as restrictive for all to authenticated
using(case when key='financial' then public.has_any_screen(public.financial_screen_paths('imile') || public.financial_screen_paths('jt') || public.financial_screen_paths('mais')) else public.has_screen_access('/') end)
with check(case when key='financial' then public.has_any_screen(public.financial_screen_paths('imile') || public.financial_screen_paths('jt') || public.financial_screen_paths('mais')) else public.has_screen_access('/') end);
drop policy if exists screen_access_guard on public.drop_registration_intake;
create policy screen_access_guard on public.drop_registration_intake as restrictive for all to authenticated
using(public.has_screen_access('/cadastros/pre-cadastros')) with check(public.has_screen_access('/cadastros/pre-cadastros'));
create or replace function public.drop_registration_authorize(actor_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare profile public.user_profiles; permissions public.user_module_permissions;
begin
  select * into profile from public.user_profiles where id=actor_id for share;
  if profile.id is null or profile.is_active is distinct from true or profile.login_deleted_at is not null then
    raise exception 'Sem permissao para revisar cadastros.' using errcode='42501';
  end if;
  if profile.role='admin' and public.is_access_owner(actor_id) then return; end if;
  select * into permissions from public.user_module_permissions where user_id=actor_id for share;
  if permissions.screen_access_version is distinct from 2 or
    (permissions.screen_access->'/cadastros/pre-cadastros' is distinct from 'true'::jsonb and permissions.screen_access->'/cadastros/novo' is distinct from 'true'::jsonb) then
    raise exception 'Sem permissao para revisar cadastros.' using errcode='42501';
  end if;
end;
$$;
revoke all on function public.drop_registration_authorize(uuid) from public,anon,authenticated;
grant execute on function public.drop_registration_authorize(uuid) to service_role;
drop policy if exists screen_access_guard on public.email_templates;
create policy screen_access_guard on public.email_templates as restrictive for all to authenticated
using(case when key like 'ready-message-%' then public.has_screen_access('/mensagens')
  when key='mais_envios_closing' then public.can_mais_envios_finance()
  else public.has_any_screen(public.financial_screen_paths('imile') || public.financial_screen_paths('jt') || array['/last-mile-varzea/fechamento-quinzenal']) end)
with check(case when key like 'ready-message-%' then public.has_screen_access('/mensagens')
  when key='mais_envios_closing' then public.can_mais_envios_finance(true)
  else public.has_any_screen(public.financial_screen_paths('imile') || public.financial_screen_paths('jt') || array['/last-mile-varzea/fechamento-quinzenal']) end);

drop policy if exists screen_documents_guard on storage.objects;
create policy screen_documents_guard on storage.objects as restrictive for all to authenticated
using(bucket_id <> 'movidos-documents' or public.has_any_screen(array['/documentos','/cadastros','/cadastros/novo','/cadastros/pre-cadastros','/cadastros/last-mile','/cadastros/last-mile/novo']))
with check(bucket_id <> 'movidos-documents' or public.has_any_screen(array['/cadastros/novo','/cadastros/last-mile/novo']));

revoke all on function public.is_access_owner(uuid),public.screen_permission_rules(),public.has_screen_access(text),public.has_any_screen(text[]),
  public.financial_screen_paths(text),public.screen_registration_allowed(text,boolean),public.screen_table_allowed(text,boolean),
  public.screen_drop_document_allowed(uuid,boolean) from public,anon;
grant execute on function public.is_access_owner(uuid),public.screen_permission_rules(),public.has_screen_access(text),public.has_any_screen(text[]),
  public.financial_screen_paths(text),public.screen_registration_allowed(text,boolean),public.screen_table_allowed(text,boolean),
  public.screen_drop_document_allowed(uuid,boolean) to authenticated,service_role;
revoke all on function public.guard_account_access(),public.derive_screen_permissions(),public.guard_screen_business_write(),public.guard_registration_screen_write() from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
