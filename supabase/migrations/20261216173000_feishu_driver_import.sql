begin;

create or replace function public.import_last_mile_drivers(drivers jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare item record; digit_count integer; weighted_sum integer; position integer; inserted_count integer;
begin
  if not public.has_screen_access('/last-mile-varzea/importar-motoristas') then
    raise exception 'Sem permissao para importar motoristas.' using errcode='42501';
  end if;
  if jsonb_typeof(drivers) is distinct from 'array' then raise exception 'Envie uma lista de motoristas.'; end if;
  if jsonb_array_length(drivers) not between 1 and 500 or octet_length(drivers::text)>400000 then
    raise exception 'Envie de 1 a 500 motoristas por lote.';
  end if;
  for item in select * from jsonb_to_recordset(drivers) as r(
    name text,cpf text,email text,phone text,alternate_phone text,cnpj text,pix_key text,pix_key_type text,
    vehicle_type text,cnh_issued_at text,cnh_registration text,vehicle_plate text,bank_name text,bank_branch text,bank_account text,notes text
  ) loop
    if coalesce(length(btrim(item.name)),0) not between 1 and 200
      or coalesce(item.cpf,'') !~ '^[0-9]{11}$' or item.cpf=repeat(left(item.cpf,1),11)
      or coalesce(length(item.email),0)>254
      or (coalesce(item.email,'')<>'' and item.email !~ '^[^[:space:]<>@,;:"]+@[^[:space:]<>@,;:"]+\.[^[:space:]<>@,;:"]+$')
      or (coalesce(item.phone,'')<>'' and (item.phone !~ '^[0-9()+. -]{8,32}$' or length(regexp_replace(item.phone,'[^0-9]','','g'))<8))
      or (coalesce(item.alternate_phone,'')<>'' and (item.alternate_phone !~ '^[0-9()+. -]{8,32}$' or length(regexp_replace(item.alternate_phone,'[^0-9]','','g'))<8))
      or (coalesce(item.cnpj,'')<>'' and item.cnpj !~ '^[0-9]{14}$')
      or (coalesce(item.pix_key,'')<>'' and coalesce(item.pix_key_type,'') not in ('CPF','CNPJ','E-mail','Telefone','Chave aleatória'))
      or (coalesce(item.vehicle_type,'')<>'' and item.vehicle_type not in ('Moto','Carro','Utilitário','Van','Caminhão','Bicicleta','Outro'))
      or greatest(length(item.cnpj),length(item.pix_key),length(item.cnh_registration),length(item.vehicle_plate),
        length(item.bank_name),length(item.bank_branch),length(item.bank_account),length(item.notes))>300 then
      raise exception 'Confira nome, CPF, CNPJ, telefone, e-mail e dados complementares do lote.';
    end if;
    if coalesce(item.cnh_issued_at,'')<>'' and (item.cnh_issued_at !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(item.cnh_issued_at::date,'YYYY-MM-DD')<>item.cnh_issued_at) then
      raise exception 'Data de emissao da CNH invalida.';
    end if;
    for digit_count in 9..10 loop
      weighted_sum:=0;
      for position in 1..digit_count loop
        weighted_sum:=weighted_sum+substring(item.cpf,position,1)::integer*(digit_count+2-position);
      end loop;
      if ((weighted_sum*10)%11)%10<>substring(item.cpf,digit_count+1,1)::integer then raise exception 'O lote tem um CPF invalido.'; end if;
    end loop;
  end loop;
  if exists(select 1 from jsonb_to_recordset(drivers) as r(cpf text) group by r.cpf having count(*)>1) then raise exception 'O lote tem CPFs repetidos.'; end if;

  lock table public.drops in share row exclusive mode;
  insert into public.drops(name,cpf,email,phone,alternate_phone,cnpj,pix_key,pix_key_type,pix_holder_name,vehicle_type,
    cnh_issued_at,cnh_registration,vehicle_plate,bank_name,bank_branch,bank_account,notes,registration_type,status,created_by)
  select btrim(r.name),r.cpf,nullif(r.email,''),nullif(r.phone,''),nullif(r.alternate_phone,''),nullif(r.cnpj,''),
    nullif(r.pix_key,''),case when coalesce(r.pix_key,'')<>'' then nullif(r.pix_key_type,'') end,
    case when coalesce(r.pix_key,'')<>'' then btrim(r.name) end,nullif(r.vehicle_type,''),
    nullif(r.cnh_issued_at,'')::date,nullif(r.cnh_registration,''),nullif(r.vehicle_plate,''),
    nullif(r.bank_name,''),nullif(r.bank_branch,''),nullif(r.bank_account,''),nullif(r.notes,''),
    'last_mile','INTERESSADO',auth.uid()
  from jsonb_to_recordset(drivers) as r(
    name text,cpf text,email text,phone text,alternate_phone text,cnpj text,pix_key text,pix_key_type text,
    vehicle_type text,cnh_issued_at text,cnh_registration text,vehicle_plate text,bank_name text,bank_branch text,bank_account text,notes text
  )
  where not exists(select 1 from public.drops d where d.registration_type='last_mile' and regexp_replace(d.cpf,'[^0-9]','','g')=r.cpf);
  get diagnostics inserted_count=row_count;
  return jsonb_build_object('inserted',inserted_count,'skipped',jsonb_array_length(drivers)-inserted_count);
end;
$$;
revoke all on function public.import_last_mile_drivers(jsonb) from public,anon;
grant execute on function public.import_last_mile_drivers(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
