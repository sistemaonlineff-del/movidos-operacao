begin;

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
    ('/last-mile-varzea/notas-fiscais',array['financeiro_view','financeiro_manage','cadastros_view']),
    ('/last-mile-varzea/tickets',array['last_mile_tickets_access']),
    ('/last-mile-varzea/retidos-sem-movimentacao',array[]::text[]),
    ('/last-mile-varzea/checklist-diario',array[]::text[]),
    ('/last-mile-varzea/salvados-e-avaria',array[]::text[]),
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

create table if not exists public.last_mile_daily_checks (
  day date not null default (now() at time zone 'America/Sao_Paulo')::date,
  task text not null check (task in ('sla-whatsapp','sla-operacional','tiktok','dds','nao-chegou','avaria','retidos','tiktok-bases','backlog','fim-expedicao','forms')),
  done boolean not null,
  primary key (day,task)
);
create table if not exists public.last_mile_training_files (
  path text primary key check(path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|pptx)$'),
  subject text not null check(length(btrim(subject)) between 1 and 150),
  filename text not null check(length(btrim(filename)) between 1 and 200),
  created_at timestamptz not null default now()
);
create table if not exists public.jt_sla_daily (
  day date primary key,
  total integer not null check(total between 1 and 20000),
  delivered integer not null check(delivered between 0 and total),
  problems jsonb not null check(jsonb_typeof(problems)='array' and octet_length(problems::text)<=100000)
);
alter table public.last_mile_daily_checks enable row level security;
alter table public.last_mile_training_files enable row level security;
alter table public.jt_sla_daily enable row level security;
revoke all on public.last_mile_daily_checks,public.last_mile_training_files,public.jt_sla_daily from public,anon,authenticated;
grant select,insert,update on public.last_mile_daily_checks,public.jt_sla_daily to authenticated;
grant select,insert on public.last_mile_training_files to authenticated;

drop policy if exists daily_checks_read on public.last_mile_daily_checks;
create policy daily_checks_read on public.last_mile_daily_checks for select to authenticated using(public.has_screen_access('/last-mile-varzea/checklist-diario'));
drop policy if exists daily_checks_write on public.last_mile_daily_checks;
create policy daily_checks_write on public.last_mile_daily_checks for all to authenticated
  using(public.has_screen_access('/last-mile-varzea/checklist-diario') and day=(now() at time zone 'America/Sao_Paulo')::date)
  with check(public.has_screen_access('/last-mile-varzea/checklist-diario') and day=(now() at time zone 'America/Sao_Paulo')::date);
drop policy if exists jt_sla_daily_access on public.jt_sla_daily;
create policy jt_sla_daily_access on public.jt_sla_daily for all to authenticated
  using(public.has_screen_access('/financeiro/jt/indicadores')) with check(public.has_screen_access('/financeiro/jt/indicadores'));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('last-mile-training','last-mile-training',false,52428800,array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
drop policy if exists last_mile_training_read on public.last_mile_training_files;
create policy last_mile_training_read on public.last_mile_training_files for select to authenticated using(public.has_screen_access('/last-mile-varzea/checklist-diario'));
drop policy if exists last_mile_training_publish on public.last_mile_training_files;
create policy last_mile_training_publish on public.last_mile_training_files for insert to authenticated with check(
  public.has_screen_access('/last-mile-varzea/checklist-diario') and split_part(path,'/',1)=auth.uid()::text
  and exists(select 1 from storage.objects o where o.bucket_id='last-mile-training' and o.name=path)
);
drop policy if exists last_mile_training_download on storage.objects;
create policy last_mile_training_download on storage.objects for select to authenticated
  using(bucket_id='last-mile-training' and public.has_screen_access('/last-mile-varzea/checklist-diario'));
drop policy if exists last_mile_training_upload on storage.objects;
create policy last_mile_training_upload on storage.objects for insert to authenticated with check (
  bucket_id='last-mile-training' and public.has_screen_access('/last-mile-varzea/checklist-diario')
  and split_part(name,'/',1)=auth.uid()::text and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|pptx)$'
);
drop policy if exists last_mile_training_cleanup on storage.objects;
create policy last_mile_training_cleanup on storage.objects for delete to authenticated using (
  bucket_id='last-mile-training' and public.has_screen_access('/last-mile-varzea/checklist-diario')
  and split_part(name,'/',1)=auth.uid()::text
  and not exists(select 1 from public.last_mile_training_files f where f.path=name)
);
drop policy if exists last_mile_training_private on storage.objects;
create policy last_mile_training_private on storage.objects as restrictive for all to anon
  using(bucket_id <> 'last-mile-training') with check(bucket_id <> 'last-mile-training');
drop policy if exists last_mile_training_read_guard on storage.objects;
create policy last_mile_training_read_guard on storage.objects as restrictive for select to authenticated
  using(bucket_id <> 'last-mile-training' or public.has_screen_access('/last-mile-varzea/checklist-diario'));
drop policy if exists last_mile_training_no_update on storage.objects;
create policy last_mile_training_no_update on storage.objects as restrictive for update to authenticated
  using(bucket_id <> 'last-mile-training') with check(bucket_id <> 'last-mile-training');
drop policy if exists last_mile_training_insert_guard on storage.objects;
create policy last_mile_training_insert_guard on storage.objects as restrictive for insert to authenticated
  with check(bucket_id <> 'last-mile-training' or (public.has_screen_access('/last-mile-varzea/checklist-diario')
    and split_part(name,'/',1)=auth.uid()::text and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|docx|pptx)$'));
drop policy if exists last_mile_training_delete_guard on storage.objects;
create policy last_mile_training_delete_guard on storage.objects as restrictive for delete to authenticated
  using(bucket_id <> 'last-mile-training' or (public.has_screen_access('/last-mile-varzea/checklist-diario')
    and split_part(name,'/',1)=auth.uid()::text and not exists(select 1 from public.last_mile_training_files f where f.path=name)));
notify pgrst,'reload schema';
commit;
