begin;

-- Reuse the financial column contract, not its data, indexes, FKs or triggers.
do $$
declare source_name text; target_name text;
begin
  foreach source_name in array array['financial_views','financial_periods','financial_drop_items','financial_payment_history','loss_events','email_logs','financial_view_changes'] loop
    target_name := 'jt_' || source_name;
    if to_regclass('public.' || target_name) is null then
      execute format('create table public.%I (like public.%I including defaults including generated including constraints)', target_name, source_name);
      execute format('alter table public.%I add primary key(id)', target_name);
    end if;
    execute format('alter table public.%I enable row level security', target_name);
    execute format('revoke all on public.%I from anon, authenticated', target_name);
    execute format('grant all on public.%I to service_role', target_name);
    execute format('grant select on public.%I to authenticated', target_name);
    execute format('drop policy if exists jt_financial_read on public.%I', target_name);
    execute format('create policy jt_financial_read on public.%I for select to authenticated using (public.is_active_user() and (public.is_admin() or public.has_module_permission(''financeiro_view'') or public.has_module_permission(''financeiro_manage'')))', target_name);
    if source_name not in ('email_logs','financial_view_changes') then
      execute format('grant insert, update on public.%I to authenticated', target_name);
      execute format('drop policy if exists jt_financial_insert on public.%I', target_name);
      execute format('create policy jt_financial_insert on public.%I for insert to authenticated with check (public.is_active_user() and (public.is_admin() or public.has_module_permission(''financeiro_manage'')))', target_name);
      execute format('drop policy if exists jt_financial_update on public.%I', target_name);
      execute format('create policy jt_financial_update on public.%I for update to authenticated using (public.is_active_user() and (public.is_admin() or public.has_module_permission(''financeiro_manage''))) with check (public.is_active_user() and (public.is_admin() or public.has_module_permission(''financeiro_manage'')))', target_name);
    end if;
    if exists(select 1 from information_schema.columns where table_schema='public' and table_name=target_name and column_name='updated_at') then
      execute format('drop trigger if exists jt_updated_at on public.%I', target_name);
      execute format('create trigger jt_updated_at before update on public.%I for each row execute function public.set_updated_at()', target_name);
    end if;
    execute format('drop trigger if exists jt_prevent_delete on public.%I', target_name);
    execute format('create trigger jt_prevent_delete before delete on public.%I for each row execute function public.prevent_business_record_delete()', target_name);
    if source_name in ('financial_periods','financial_view_changes') then
      execute format('alter table public.%I drop constraint if exists jt_view_fk', target_name);
      execute format('alter table public.%I add constraint jt_view_fk foreign key(financial_view_id) references public.jt_financial_views(id)', target_name);
    end if;
    if source_name in ('financial_drop_items','financial_payment_history','loss_events','email_logs') then
      execute format('alter table public.%I drop constraint if exists jt_period_fk', target_name);
      execute format('alter table public.%I add constraint jt_period_fk foreign key(financial_period_id) references public.jt_financial_periods(id)', target_name);
      execute format('alter table public.%I drop constraint if exists jt_drop_fk', target_name);
      execute format('alter table public.%I add constraint jt_drop_fk foreign key(drop_id) references public.drops(id)', target_name);
      execute format('create index if not exists %I on public.%I(financial_period_id)', target_name || '_period_idx', target_name);
    end if;
  end loop;
end $$;

alter table public.jt_financial_periods alter column logistics_partner set default 'J&T EXPRESS LTDA';
alter table public.jt_financial_periods alter column logistics_partner set not null;
alter table public.jt_financial_periods drop constraint if exists jt_partner_check;
alter table public.jt_financial_periods add constraint jt_partner_check
  check (partner='J&T EXPRESS LTDA' and logistics_partner='J&T EXPRESS LTDA');
alter table public.jt_financial_payment_history alter column logistics_partner set default 'J&T EXPRESS LTDA';
alter table public.jt_loss_events alter column logistics_partner set default 'J&T EXPRESS LTDA';
create unique index if not exists jt_active_period_identity on public.jt_financial_periods
  (upper(trim(label)),partner,(coalesce(reference_cnpj,'MOVIDOS'))) where is_active;
create index if not exists jt_period_view_idx on public.jt_financial_periods(financial_view_id);
create unique index if not exists jt_email_delivery_key on public.jt_email_logs(delivery_key) where delivery_key is not null;

create or replace function public.jt_change_financial_view(view_id uuid, expected_title text, action text, reason text, new_title text default null) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare current_view public.jt_financial_views; period_ids uuid[];
begin
  if auth.uid() is null or public.is_active_user() is not true or (public.is_admin() or public.has_module_permission('financeiro_manage')) is not true then
    raise exception 'Sem permissao financeira.' using errcode='42501';
  end if;
  if action is null or action not in ('rename','deactivate') or length(trim(coalesce(reason,''))) < 5 then raise exception 'Informe a acao e um motivo com ao menos cinco caracteres.'; end if;
  select * into current_view from public.jt_financial_views where id=view_id and is_active for update;
  if not found or current_view.title is distinct from expected_title then raise exception 'A View mudou ou esta inativa. Atualize antes de continuar.'; end if;
  select coalesce(array_agg(id),array[]::uuid[]) into period_ids from public.jt_financial_periods where financial_view_id=view_id;
  if action='rename' then
    if length(trim(coalesce(new_title,''))) not between 3 and 160 then raise exception 'Informe um periodo valido.'; end if;
    if exists(select 1 from public.jt_email_logs where financial_period_id=any(period_ids) and status in ('aceito','enviando','incerto','enviado')) then raise exception 'Ha envios registrados para este fechamento. Reconcilie os envios antes de corrigir o periodo.'; end if;
    update public.jt_financial_views set title=trim(new_title) where id=view_id;
    update public.jt_financial_periods set label=trim(new_title) where id=any(period_ids);
    update public.jt_financial_payment_history set period_label=trim(new_title) where financial_period_id=any(period_ids);
    update public.jt_loss_events set period_label=trim(new_title) where financial_period_id=any(period_ids);
  else
    update public.jt_financial_views set is_active=false, deactivated_reason=trim(reason), deactivated_at=now(), deactivated_by=auth.uid() where id=view_id;
    update public.jt_financial_periods set is_active=false, deactivated_reason=trim(reason), deactivated_at=now(), deactivated_by=auth.uid() where id=any(period_ids) and is_active;
    update public.jt_financial_drop_items set is_active=false, deactivated_reason=trim(reason), deactivated_at=now(), deactivated_by=auth.uid() where financial_period_id=any(period_ids) and is_active;
    update public.jt_financial_payment_history set is_active=false, deactivated_reason=trim(reason), deactivated_at=now(), deactivated_by=auth.uid() where financial_period_id=any(period_ids) and is_active;
    update public.jt_loss_events set is_active=false, deactivated_reason=trim(reason), deactivated_at=now(), deactivated_by=auth.uid() where financial_period_id=any(period_ids) and is_active;
  end if;
  insert into public.jt_financial_view_changes(financial_view_id,action,old_title,new_title,reason,created_by)
    values(view_id,action,current_view.title,case when action='rename' then trim(new_title) end,trim(reason),auth.uid());
end $$;
revoke all on function public.jt_change_financial_view(uuid,text,text,text,text) from public, anon;
grant execute on function public.jt_change_financial_view(uuid,text,text,text,text) to authenticated;

-- Keep the existing designated administrator; do not promote other accounts.
update public.user_profiles set role='admin'
where lower(email::text)='talitapreviatti@gmail.com' and is_active;

notify pgrst, 'reload schema';
commit;
