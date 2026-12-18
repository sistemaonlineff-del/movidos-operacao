begin;

-- Keep the existing validated import implementation, but make it internal.
revoke execute on function public.import_last_mile_retained(jsonb,bigint,boolean)
  from public,anon,authenticated,service_role;
revoke execute on function public.save_last_mile_retained_notes(text,text,text,bigint)
  from public,anon,authenticated,service_role;

create or replace function public.import_last_mile_retained(p_batch jsonb,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  return public.import_last_mile_retained(p_batch,p_expected_revision,true);
exception when serialization_failure then
  raise exception 'A lista mudou. Atualize e selecione novamente os relatórios completos; nada foi importado.' using errcode='40001';
end;
$$;

create or replace function public.save_last_mile_retained_handling(p_changes jsonb,p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare revision_now bigint;
begin
  if auth.uid() is null or not public.has_screen_access('/last-mile-varzea/retidos-sem-movimentacao') then
    raise exception 'Sem permissão para retidos e sem movimentação.' using errcode='42501';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or octet_length(p_changes::text)>8000000 then
    raise exception 'Lote de tratativas inválido ou acima de 8 MB.';
  end if;
  if jsonb_array_length(p_changes) not between 1 and 20000 or exists(
    select 1 from jsonb_array_elements(p_changes) as input(item)
    where jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'shipment') is distinct from 'string'
      or length(item->>'shipment') not between 1 and 100
      or jsonb_typeof(item->'handling') is distinct from 'string'
      or length(item->>'handling')>4000
      or item - 'shipment' - 'handling'<>'{}'::jsonb
  ) then raise exception 'Informe remessas e tratativas com até 4.000 caracteres.'; end if;
  if (select count(distinct item->>'shipment') from jsonb_array_elements(p_changes) as input(item))
    <>jsonb_array_length(p_changes) then raise exception 'Há remessas repetidas no lote de tratativas.'; end if;

  select revision into revision_now from public.last_mile_retained_state where id for update;
  if revision_now is null or revision_now is distinct from p_expected_revision then
    raise exception 'A lista mudou. Atualize antes de salvar; nenhuma tratativa foi gravada.' using errcode='40001';
  end if;
  if exists(
    select 1 from jsonb_to_recordset(p_changes) as input(shipment text)
    where not exists(select 1 from public.last_mile_retained saved where saved.shipment=input.shipment)
  ) then raise exception 'Há remessas não encontradas no lote de tratativas.'; end if;

  if exists(
    select 1 from jsonb_to_recordset(p_changes) as input(shipment text,handling text)
    join public.last_mile_retained saved on saved.shipment=input.shipment
    where saved.handling is distinct from btrim(input.handling)
  ) then
    update public.last_mile_retained_state set revision=revision+1 where id;
    update public.last_mile_retained saved set handling=btrim(input.handling)
    from jsonb_to_recordset(p_changes) as input(shipment text,handling text)
    where saved.shipment=input.shipment and saved.handling is distinct from btrim(input.handling);
  end if;
  return public.read_last_mile_retained();
end;
$$;

revoke all on function public.import_last_mile_retained(jsonb,bigint),
  public.save_last_mile_retained_handling(jsonb,bigint) from public,anon,service_role;
grant execute on function public.import_last_mile_retained(jsonb,bigint),
  public.save_last_mile_retained_handling(jsonb,bigint) to authenticated;

notify pgrst,'reload schema';
commit;
