begin;

create table if not exists public.mais_envios_cnab_links (
  closing_id uuid not null references public.mais_envios_closings(id),
  smart_key text not null,
  registration_id uuid not null references public.mais_envios_registrations(id),
  updated_by uuid not null references public.user_profiles(id),
  updated_at timestamptz not null default now(),
  primary key (closing_id, smart_key)
);
alter table public.mais_envios_cnab_links enable row level security;
revoke all on public.mais_envios_cnab_links from public, anon, authenticated;
grant select on public.mais_envios_cnab_links to authenticated, service_role;
drop policy if exists mais_envios_cnab_links_read on public.mais_envios_cnab_links;
create policy mais_envios_cnab_links_read on public.mais_envios_cnab_links
  for select to authenticated using (public.can_mais_envios_finance(false));

create or replace function public.save_mais_envios_cnab_link(
  p_closing_id uuid, p_smart_key text, p_registration_id uuid, p_expected uuid
) returns uuid language plpgsql security definer set search_path=public as $$
declare
  previous uuid;
begin
  if not public.can_mais_envios_finance(true) or public.has_module_permission('cadastros_view') is not true then
    raise exception 'Sem permissao para vincular o cadastro ao CNAB.';
  end if;
  perform 1 from public.mais_envios_closings where id=p_closing_id for update;
  if not exists (
    select 1 from public.mais_envios_closings c cross join lateral jsonb_array_elements(c.contacts) contact
    where c.id=p_closing_id and lower(btrim(contact->>'smart'))=p_smart_key
  ) then raise exception 'Smart nao encontrada no fechamento.'; end if;
  if not exists (select 1 from public.mais_envios_registrations where id=p_registration_id) then
    raise exception 'Cadastro Mais Envios nao encontrado.';
  end if;
  select registration_id into previous from public.mais_envios_cnab_links
    where closing_id=p_closing_id and smart_key=p_smart_key;
  if previous is distinct from p_expected then
    raise exception 'O vinculo mudou. Atualize a previa antes de salvar.';
  end if;
  insert into public.mais_envios_cnab_links (closing_id,smart_key,registration_id,updated_by)
  values (p_closing_id,p_smart_key,p_registration_id,auth.uid())
  on conflict (closing_id,smart_key) do update
    set registration_id=excluded.registration_id,updated_by=excluded.updated_by,updated_at=now();
  return p_registration_id;
end;
$$;
revoke all on function public.save_mais_envios_cnab_link(uuid,text,uuid,uuid) from public, anon;
grant execute on function public.save_mais_envios_cnab_link(uuid,text,uuid,uuid) to authenticated;
commit;
