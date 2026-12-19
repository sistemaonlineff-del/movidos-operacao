begin;

alter table public.mais_envios_registrations
  add column if not exists agf_parceira text not null default '' check (length(agf_parceira) <= 300);
alter table public.mais_envios_quantity_history
  add column if not exists validity_edits jsonb check (jsonb_typeof(validity_edits) = 'object');

create or replace function public.guard_mais_envios_correction() returns trigger
language plpgsql security definer set search_path='' as $$
declare change public.mais_envios_quantity_history; expected jsonb; adjustment jsonb;
begin
  if auth.uid() is null or not public.can_mais_envios_finance(true) then
    raise exception 'Sem permissao para corrigir fechamentos.' using errcode='42501';
  end if;
  if (to_jsonb(new)-array['quantity_revision','quantity_adjustments']) is distinct from
    (to_jsonb(old)-array['quantity_revision','quantity_adjustments']) or new.quantity_revision <> old.quantity_revision+1 then
    raise exception 'Preserve o fechamento original. Use a correcao auditada.';
  end if;
  select * into change from public.mais_envios_quantity_history where closing_id=new.id and revision=new.quantity_revision;
  if not found or change.created_by is distinct from auth.uid() then raise exception 'Correcao sem historico autorizado.'; end if;
  if change.validity_edits is null and exists(select 1 from jsonb_array_elements(old.quantity_adjustments) a
    where a->>'smart_key'=change.smart_key and a ? 'validity_edits') then
    raise exception 'Esta Smart usa a validade por codigo. Edite os codigos para recalcular.';
  end if;
  select coalesce(jsonb_agg(a),'[]'::jsonb) into expected from jsonb_array_elements(old.quantity_adjustments) a where a->>'smart_key'<>change.smart_key;
  adjustment:=jsonb_build_object('smart_key',change.smart_key,'packages',change.packages,'reason',change.reason,'revision',change.revision);
  if change.validity_edits is not null then adjustment:=adjustment || jsonb_build_object('validity_edits',change.validity_edits); end if;
  if new.quantity_adjustments is distinct from expected || jsonb_build_array(adjustment) then
    raise exception 'Correcao diferente do historico registrado.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_mais_envios_correction() from public,anon,authenticated;
drop trigger if exists mais_envios_closings_guard on public.mais_envios_closings;
create trigger mais_envios_closings_guard before insert or delete on public.mais_envios_closings
for each row execute function public.guard_mais_envios_closing();
drop trigger if exists mais_envios_correction_guard on public.mais_envios_closings;
create trigger mais_envios_correction_guard before update on public.mais_envios_closings
for each row execute function public.guard_mais_envios_correction();

create or replace function public.correct_mais_envios_validity(p_closing_id uuid,p_smart_key text,p_edits jsonb,p_reason text,p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  closing public.mais_envios_closings; previous jsonb; original_count integer; next_count integer; next_adjustments jsonb;
begin
  if auth.uid() is null or not public.can_mais_envios_finance(true) then
    raise exception 'Sem permissao para corrigir fechamentos.' using errcode='42501';
  end if;
  if jsonb_typeof(p_edits) is distinct from 'object' or p_reason is null or length(btrim(p_reason)) not between 5 and 1000 then
    raise exception 'Informe os codigos corrigidos e o motivo (5 a 1000 caracteres).';
  end if;
  perform pg_advisory_xact_lock(hashtext('mais-envios-closings'));
  select * into closing from public.mais_envios_closings where id=p_closing_id for update;
  if not found then raise exception 'Fechamento nao encontrado.'; end if;
  if closing.quantity_revision is distinct from p_expected_revision then raise exception 'O fechamento mudou. Atualize antes de corrigir.' using errcode='40001'; end if;
  if not exists(select 1 from jsonb_array_elements(closing.contacts) c where lower(btrim(c->>'smart'))=p_smart_key) then raise exception 'Smart nao encontrada no fechamento.'; end if;
  if exists(select 1 from public.mais_envios_closing_mail where closing_id=p_closing_id and smart_key=p_smart_key and status in ('enviando','incerto')) then
    raise exception 'Ha envio em andamento ou sem confirmacao. Resolva essa tentativa antes de corrigir.';
  end if;
  select a into previous from jsonb_array_elements(closing.quantity_adjustments) a where a->>'smart_key'=p_smart_key;
  if p_edits = coalesce(previous->'validity_edits','{}'::jsonb) then raise exception 'Nenhuma validade foi alterada.'; end if;
  if exists(
    select 1 from jsonb_each(p_edits) e
    where e.value not in ('"valid"'::jsonb,'"invalid"'::jsonb) or not exists (
      select 1 from jsonb_array_elements(closing.rows) r where r->>'id'=e.key and lower(btrim(r->>'smart'))=p_smart_key
        and r->>'validity' not in ('duplicate',e.value #>> '{}')
    )
  ) then raise exception 'Confira os codigos: a linha deve pertencer a Smart e duplicidades nao podem ser editadas.'; end if;
  if exists(
    select 1 from jsonb_array_elements(closing.rows) r
    join jsonb_each_text(p_edits) e on r->>'id'=e.key and e.value='valid'
    where (exists (
      select 1 from jsonb_array_elements(closing.rows) other
      left join lateral (select a->'validity_edits' as edits from jsonb_array_elements(closing.quantity_adjustments) a
        where a->>'smart_key'=lower(btrim(other->>'smart'))) adj on true
      where other->>'id'<>r->>'id' and other->>'kind'=r->>'kind' and upper(other->>'code')=upper(r->>'code')
        and (other->>'validity'='valid' or coalesce((case when lower(btrim(other->>'smart'))=p_smart_key then p_edits else adj.edits end)->>(other->>'id'),other->>'validity')='valid')
    ) or exists (
      select 1 from public.mais_envios_closings saved cross join lateral jsonb_array_elements(saved.rows) other
      where saved.id<>closing.id and other->>'kind'=r->>'kind' and upper(other->>'code')=upper(r->>'code')
    ))
  ) then raise exception 'Um codigo ja consta neste ou em outro fechamento. Confira as duplicidades.'; end if;

  select count(*) filter (where r->>'validity'='valid'),
         count(*) filter (where coalesce(p_edits->>(r->>'id'),r->>'validity')='valid')
    into original_count,next_count from jsonb_array_elements(closing.rows) r
    where r->>'kind'='marketplace' and lower(btrim(r->>'smart'))=p_smart_key;
  insert into public.mais_envios_quantity_history(closing_id,revision,smart_key,original_packages,previous_packages,packages,reason,created_by,validity_edits)
    values(closing.id,closing.quantity_revision+1,p_smart_key,original_count,coalesce((previous->>'packages')::integer,original_count),next_count,btrim(p_reason),auth.uid(),p_edits);
  select coalesce(jsonb_agg(a),'[]'::jsonb) into next_adjustments from jsonb_array_elements(closing.quantity_adjustments) a where a->>'smart_key'<>p_smart_key;
  next_adjustments:=next_adjustments || jsonb_build_array(jsonb_build_object('smart_key',p_smart_key,'packages',next_count,
    'reason',btrim(p_reason),'revision',closing.quantity_revision+1,'validity_edits',p_edits));
  update public.mais_envios_closings set quantity_revision=quantity_revision+1,quantity_adjustments=next_adjustments
    where id=closing.id returning * into closing;
  return to_jsonb(closing);
end;
$$;
revoke all on function public.correct_mais_envios_validity(uuid,text,jsonb,text,integer) from public,anon;
grant execute on function public.correct_mais_envios_validity(uuid,text,jsonb,text,integer) to authenticated;
notify pgrst,'reload schema';
commit;
