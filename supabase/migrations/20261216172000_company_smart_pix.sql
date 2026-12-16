begin;

alter table public.mais_envios_registrations drop constraint if exists mais_envios_pix_fields;

create or replace function public.mais_envios_company_pix() returns trigger
language plpgsql set search_path = '' as $$
begin
  if btrim(new.pix_key) = '' then
    new.pix_key := ''; new.pix_key_type := '';
    new.pix_holder_name := ''; new.pix_holder_document := '';
  else
    new.pix_holder_name := btrim(new.smart);
    new.pix_holder_document := new.cnpj;
  end if;
  return new;
end;
$$;
drop trigger if exists mais_envios_company_pix on public.mais_envios_registrations;
create trigger mais_envios_company_pix before insert or update on public.mais_envios_registrations
for each row execute function public.mais_envios_company_pix();

-- Saving a key does not certify the company document or authorize bank export.
alter table public.mais_envios_registrations add constraint mais_envios_pix_fields check (
  (pix_key = '' and pix_key_type = '' and pix_holder_name = '' and pix_holder_document = '')
  or (
    pix_holder_name = btrim(smart) and pix_holder_document = cnpj
    and case pix_key_type
      when 'CPF' then pix_key ~ '^[0-9]{11}$'
      when 'CNPJ' then pix_key ~ '^[0-9]{14}$'
      when 'E-mail' then length(pix_key) <= 77 and pix_key ~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$'
      when 'Telefone' then pix_key ~ '^\+55[1-9][0-9]{9,10}$'
      when 'Chave aleatória' then pix_key ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      else false
    end
  )
) not valid;

commit;
