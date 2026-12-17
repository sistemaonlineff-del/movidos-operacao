begin;

do $$ begin
  if to_regprocedure('public.has_screen_access(text)') is null or to_regprocedure('public.screen_permission_rules()') is null then
    raise exception 'Requer a versao atual de permissoes por tela. Nao execute resets antigos para instalar esta aba.';
  end if;
end $$;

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
    ('/last-mile-varzea/retidos-sem-movimentacao',array[]::text[]),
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

create table if not exists public.last_mile_retained_state(
  id boolean primary key default true check(id),
  revision bigint not null default 0 check(revision>=0)
);
insert into public.last_mile_retained_state(id) values(true) on conflict do nothing;
create table if not exists public.last_mile_retained(
  shipment text primary key check(length(shipment) between 1 and 100 and shipment=upper(btrim(shipment)) and shipment !~ '[[:cntrl:]]'),
  handling text not null default '' check(length(handling)<=4000),
  problem text not null check(length(problem)<=2000),
  days numeric not null check(days>=0 and days<=1000000),
  base text not null check(base='F VZPA-SP'),
  responsible text not null check(length(responsible)<=2000),
  imported_on date not null,
  status text not null check(status in ('Retido','Sem movimentação')),
  analysis text not null default '' check(length(analysis)<=4000)
);
create table if not exists public.last_mile_retained_history(
  shipment text not null references public.last_mile_retained(shipment),
  revision bigint not null,
  before_value jsonb,
  after_value jsonb not null,
  changed_by uuid not null references public.user_profiles(id),
  changed_at timestamptz not null default now(),
  primary key(shipment,revision)
);
alter table public.last_mile_retained_state enable row level security;
alter table public.last_mile_retained enable row level security;
alter table public.last_mile_retained_history enable row level security;
revoke all on public.last_mile_retained_state,public.last_mile_retained,public.last_mile_retained_history from public,anon,authenticated,service_role;
grant select on public.last_mile_retained_state,public.last_mile_retained,public.last_mile_retained_history to authenticated;
drop policy if exists retained_read on public.last_mile_retained;
create policy retained_read on public.last_mile_retained for select to authenticated using(public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao'));
drop policy if exists retained_state_read on public.last_mile_retained_state;
create policy retained_state_read on public.last_mile_retained_state for select to authenticated using(public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao'));
drop policy if exists retained_history_read on public.last_mile_retained_history;
create policy retained_history_read on public.last_mile_retained_history for select to authenticated using(public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao'));

create or replace function public.audit_last_mile_retained() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'O historico de retidos nao pode ser apagado.'; end if;
  if auth.uid() is null or not public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao') then
    raise exception 'Sem permissao para retidos e sem movimentacao.' using errcode='42501';
  end if;
  if tg_op='UPDATE' and new is not distinct from old then return new; end if;
  insert into public.last_mile_retained_history(shipment,revision,before_value,after_value,changed_by)
  select new.shipment,revision,case when tg_op='UPDATE' then to_jsonb(old) else null end,to_jsonb(new),auth.uid()
  from public.last_mile_retained_state where id;
  return new;
end;
$$;
drop trigger if exists retained_audit on public.last_mile_retained;
create trigger retained_audit after insert or update on public.last_mile_retained for each row execute function public.audit_last_mile_retained();
drop trigger if exists retained_no_delete on public.last_mile_retained;
create trigger retained_no_delete before delete on public.last_mile_retained for each row execute function public.audit_last_mile_retained();
create or replace function public.guard_retained_history() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'O historico de retidos e imutavel.'; end;
$$;
drop trigger if exists retained_history_guard on public.last_mile_retained_history;
create trigger retained_history_guard before update or delete on public.last_mile_retained_history for each row execute function public.guard_retained_history();

create or replace function public.read_last_mile_retained() returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if auth.uid() is null or not public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao') then
    raise exception 'Sem permissao para retidos e sem movimentacao.' using errcode='42501';
  end if;
  select jsonb_build_object('revision',s.revision,'rows',(select coalesce(jsonb_agg(to_jsonb(r) order by r.shipment),'[]'::jsonb) from public.last_mile_retained r))
  into result from public.last_mile_retained_state s where id;
  if result is null then raise exception 'Estado da lista ausente. Confira a migracao.'; end if;
  return result;
end;
$$;

create or replace function public.import_last_mile_retained(p_batch jsonb,p_expected_revision bigint,p_complete boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare revision_now bigint; present jsonb; left_message constant text:='Pacote saiu da lista de retidos e sem movimentação';
begin
  if auth.uid() is null or not public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao') then
    raise exception 'Sem permissao para retidos e sem movimentacao.' using errcode='42501';
  end if;
  if p_complete is distinct from true then raise exception 'Confirme que os relatorios das categorias selecionadas estao completos.'; end if;
  if p_batch is null or jsonb_typeof(p_batch) is distinct from 'object' or octet_length(p_batch::text)>8000000
    or jsonb_typeof(p_batch->'records') is distinct from 'array' or jsonb_typeof(p_batch->'seen') is distinct from 'array'
    or jsonb_typeof(p_batch->'categories') is distinct from 'array' then raise exception 'Lote de importacao invalido.'; end if;
  if jsonb_array_length(p_batch->'records')>20000 or jsonb_array_length(p_batch->'seen')>20000
    or jsonb_array_length(p_batch->'categories') not between 1 and 2
    or exists(select 1 from jsonb_array_elements(p_batch->'categories') value where value not in ('"Retido"'::jsonb,'"Sem movimentação"'::jsonb))
    or exists(select 1 from jsonb_array_elements(p_batch->'seen') value where jsonb_typeof(value)<>'string'
      or length(value#>>'{}') not between 1 and 100 or value#>>'{}'<>upper(btrim(value#>>'{}')) or value#>>'{}' ~ '[[:cntrl:]]') then raise exception 'Categorias ou presencas invalidas.'; end if;
  select coalesce(jsonb_object_agg(value,true),'{}'::jsonb) into present from jsonb_array_elements_text(p_batch->'seen') value;
  if exists(select 1 from jsonb_array_elements(p_batch->'records') r where
    jsonb_typeof(r) is distinct from 'object' or jsonb_typeof(r->'shipment') is distinct from 'string'
    or length(r->>'shipment') not between 1 and 100 or r->>'shipment'<>upper(btrim(r->>'shipment'))
    or jsonb_typeof(r->'problem') is distinct from 'string' or length(r->>'problem')>2000
    or jsonb_typeof(r->'responsible') is distinct from 'string' or length(r->>'responsible')>2000
    or r->>'base' is distinct from 'F VZPA-SP' or jsonb_typeof(r->'days') is distinct from 'number'
    or not (p_batch->'categories' @> jsonb_build_array(r->'status'))
    or not (present ? (r->>'shipment'))) then raise exception 'Registro de importacao invalido.'; end if;
  if exists(select 1 from jsonb_array_elements(p_batch->'records') r where (r->>'days')::numeric<0 or (r->>'days')::numeric>1000000)
    or (select count(distinct r->>'shipment') from jsonb_array_elements(p_batch->'records') r)<>jsonb_array_length(p_batch->'records') then
    raise exception 'Dias invalidos ou remessas repetidas no lote.';
  end if;
  select revision into revision_now from public.last_mile_retained_state where id for update;
  if revision_now is null or revision_now is distinct from p_expected_revision then
    raise exception 'A lista mudou. Atualize e confira novamente a previa; nada foi importado.' using errcode='40001';
  end if;
  update public.last_mile_retained_state set revision=revision+1 where id;
  update public.last_mile_retained saved set days=input.days,status=input.status,
    analysis=case when saved.analysis=left_message then '' else saved.analysis end
  from jsonb_to_recordset(p_batch->'records') as input(shipment text,days numeric,status text)
  where saved.shipment=input.shipment;
  insert into public.last_mile_retained(shipment,problem,days,base,responsible,status,imported_on)
  select input.shipment,input.problem,input.days,input.base,input.responsible,input.status,(now() at time zone 'America/Sao_Paulo')::date
  from jsonb_to_recordset(p_batch->'records') as input(shipment text,problem text,days numeric,base text,responsible text,status text)
  where input.days>=4 and not exists(select 1 from public.last_mile_retained saved where saved.shipment=input.shipment);
  update public.last_mile_retained set analysis=''
  where analysis=left_message and present ? shipment;
  update public.last_mile_retained set analysis=left_message
  where analysis<>left_message and not (present ? shipment)
    and p_batch->'categories' @> jsonb_build_array(status);
  return public.read_last_mile_retained();
end;
$$;

create or replace function public.save_last_mile_retained_notes(p_shipment text,p_handling text,p_analysis text,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare revision_now bigint;
begin
  if auth.uid() is null or not public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao') then
    raise exception 'Sem permissao para retidos e sem movimentacao.' using errcode='42501';
  end if;
  if p_handling is null or p_analysis is null or length(p_handling)>4000 or length(p_analysis)>4000 then raise exception 'Informe tratativas e analise com ate 4000 caracteres.'; end if;
  select revision into revision_now from public.last_mile_retained_state where id for update;
  if revision_now is null or revision_now is distinct from p_expected_revision then
    raise exception 'A lista mudou. Atualize antes de salvar; suas anotacoes nao foram gravadas.' using errcode='40001';
  end if;
  if not exists(select 1 from public.last_mile_retained where shipment=p_shipment) then raise exception 'Remessa nao encontrada.'; end if;
  update public.last_mile_retained_state set revision=revision+1 where id;
  update public.last_mile_retained set handling=btrim(p_handling),analysis=btrim(p_analysis) where shipment=p_shipment;
  return public.read_last_mile_retained();
end;
$$;

revoke all on function public.audit_last_mile_retained(),public.guard_retained_history() from public,anon,authenticated;
revoke all on function public.read_last_mile_retained(),public.import_last_mile_retained(jsonb,bigint,boolean),public.save_last_mile_retained_notes(text,text,text,bigint) from public,anon;
grant execute on function public.read_last_mile_retained(),public.import_last_mile_retained(jsonb,bigint,boolean),public.save_last_mile_retained_notes(text,text,text,bigint) to authenticated;
notify pgrst,'reload schema';
commit;
