begin;

do $$
begin
  update storage.buckets
     set file_size_limit = 52428800
   where id = 'financial-contestations';
  if not found then
    raise exception 'Bucket financial-contestations não encontrado. Confira a instalação das contestações.';
  end if;
end $$;

commit;
