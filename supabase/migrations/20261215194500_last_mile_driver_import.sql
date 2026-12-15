begin;

create or replace function public.import_last_mile_drivers(drivers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
  digit_count integer;
  weighted_sum integer;
  position integer;
  inserted_count integer;
begin
  if auth.uid() is null or not coalesce(public.is_active_user(), false)
    or not coalesce(public.has_module_permission('cadastros_view'), false)
    or not coalesce(public.has_module_permission('cadastros_create'), false) then
    raise exception 'Sem permissao para importar motoristas.' using errcode = '42501';
  end if;
  if jsonb_typeof(drivers) is distinct from 'array' then
    raise exception 'Envie uma lista de motoristas.';
  end if;
  if jsonb_array_length(drivers) not between 1 and 500 or octet_length(drivers::text) > 400000 then
    raise exception 'Envie de 1 a 500 motoristas por lote.';
  end if;

  for item in select * from jsonb_to_recordset(drivers) as r(name text, cpf text, email text, phone text, alternate_phone text)
  loop
    if coalesce(length(btrim(item.name)), 0) not between 1 and 200
      or coalesce(item.cpf, '') !~ '^[0-9]{11}$' or item.cpf = repeat(left(item.cpf, 1), 11)
      or coalesce(length(item.email), 0) > 254
      or (coalesce(item.email, '') <> '' and item.email !~ '^[^[:space:]<>@,;:"]+@[^[:space:]<>@,;:"]+\.[^[:space:]<>@,;:"]+$')
      or (coalesce(item.phone, '') <> '' and (item.phone !~ '^[0-9()+. -]{8,32}$' or length(regexp_replace(item.phone, '[^0-9]', '', 'g')) < 8))
      or (coalesce(item.alternate_phone, '') <> '' and (item.alternate_phone !~ '^[0-9()+. -]{8,32}$' or length(regexp_replace(item.alternate_phone, '[^0-9]', '', 'g')) < 8)) then
      raise exception 'Confira nome, CPF, telefone e e-mail do lote.';
    end if;
    for digit_count in 9..10 loop
      weighted_sum := 0;
      for position in 1..digit_count loop
        weighted_sum := weighted_sum + substring(item.cpf, position, 1)::integer * (digit_count + 2 - position);
      end loop;
      if ((weighted_sum * 10) % 11) % 10 <> substring(item.cpf, digit_count + 1, 1)::integer then
        raise exception 'O lote tem um CPF invalido.';
      end if;
    end loop;
  end loop;

  if exists (select 1 from jsonb_to_recordset(drivers) as r(cpf text) group by r.cpf having count(*) > 1) then
    raise exception 'O lote tem CPFs repetidos.';
  end if;

  lock table public.drops in share row exclusive mode;
  insert into public.drops (name, cpf, email, phone, alternate_phone, registration_type, status, created_by)
  select btrim(r.name), r.cpf, nullif(r.email, ''), nullif(r.phone, ''), nullif(r.alternate_phone, ''),
    'last_mile', 'INTERESSADO', auth.uid()
  from jsonb_to_recordset(drivers) as r(name text, cpf text, email text, phone text, alternate_phone text)
  where not exists (
    select 1 from public.drops d
    where d.registration_type = 'last_mile' and regexp_replace(d.cpf, '[^0-9]', '', 'g') = r.cpf
  );
  get diagnostics inserted_count = row_count;
  return jsonb_build_object('inserted', inserted_count, 'skipped', jsonb_array_length(drivers) - inserted_count);
end;
$$;

revoke all on function public.import_last_mile_drivers(jsonb) from public, anon;
grant execute on function public.import_last_mile_drivers(jsonb) to authenticated;

commit;
