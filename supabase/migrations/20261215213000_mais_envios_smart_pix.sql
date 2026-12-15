begin;

alter table public.mais_envios_registrations
  add column if not exists pix_key text not null default '',
  add column if not exists pix_key_type text not null default '',
  add column if not exists pix_holder_name text not null default '',
  add column if not exists pix_holder_document text not null default '';

alter table public.mais_envios_registrations drop constraint if exists mais_envios_pix_fields;
alter table public.mais_envios_registrations add constraint mais_envios_pix_fields check (
  (pix_key = '' and pix_key_type = '' and pix_holder_name = '' and pix_holder_document = '')
  or (
    length(btrim(pix_holder_name)) between 1 and 150
    and pix_holder_document ~ '^[0-9]{11}([0-9]{3})?$'
    and pix_holder_document !~ E'^([0-9])\\1+$'
    and case pix_key_type
      when 'CPF' then length(pix_holder_document) = 11 and pix_key = pix_holder_document
      when 'CNPJ' then length(pix_holder_document) = 14 and pix_key = pix_holder_document
      when 'E-mail' then length(pix_key) <= 77 and pix_key ~ '^[A-Za-z0-9.!#$%&''*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$'
      when 'Telefone' then pix_key ~ '^\+55[1-9][0-9]{9,10}$'
      when 'Chave aleatória' then pix_key ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      else false
    end
  )
);

notify pgrst, 'reload schema';
commit;
