begin;

do $$ begin
  if to_regprocedure('public.can_manage_delivery_routes()') is null then
    raise exception 'Aplique primeiro a migracao de permissao de gerenciar rotas.';
  end if;
end $$;

create table if not exists public.shared_delivery_routes (
  id uuid primary key,
  created_by uuid not null references auth.users(id),
  title text not null check (length(title) between 1 and 120),
  stops jsonb not null check (jsonb_typeof(stops) = 'array' and jsonb_array_length(stops) between 1 and 200),
  token_hash bytea not null unique,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz
);
alter table public.shared_delivery_routes enable row level security;
revoke all on public.shared_delivery_routes from public, anon, authenticated;
grant select (id, created_by, title, stops, version, created_at, expires_at, revoked_at) on public.shared_delivery_routes to authenticated;
drop policy if exists shared_routes_owner on public.shared_delivery_routes;
create policy shared_routes_owner on public.shared_delivery_routes for select to authenticated
  using (created_by = auth.uid() and public.can_manage_delivery_routes());

create or replace function public.save_shared_delivery_route(route_id uuid, route_title text, route_stops jsonb, access_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare existing public.shared_delivery_routes; entry jsonb; position bigint; digest bytea;
begin
  if auth.uid() is null or not public.can_manage_delivery_routes() then raise exception 'Sem permissao para gerenciar rotas.' using errcode = '42501'; end if;
  if route_id is null or access_token is null or access_token !~ '^[a-f0-9]{64}$' or route_title is null
    or length(btrim(route_title)) not between 1 and 120 or route_title ~ '[[:cntrl:]]'
    or route_stops is null or jsonb_typeof(route_stops) <> 'array' then
    raise exception 'Roteiro invalido.' using errcode = '22023';
  end if;
  if jsonb_array_length(route_stops) not between 1 and 200 then raise exception 'Quantidade de paradas invalida.' using errcode = '22023'; end if;
  for entry, position in select value, ordinality from jsonb_array_elements(route_stops) with ordinality loop
    if jsonb_typeof(entry) <> 'object' or entry->'order' is distinct from to_jsonb(position)
      or jsonb_typeof(entry->'address') is distinct from 'string' or length(btrim(entry->>'address')) not between 5 and 600
      or jsonb_typeof(entry->'city') is distinct from 'string' or length(btrim(entry->>'city')) not between 2 and 100
      or jsonb_typeof(entry->'state') is distinct from 'string'
      or entry->>'state' !~ '^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$'
      or (entry->>'address') ~ '[[:cntrl:]]' or (entry->>'city') ~ '[[:cntrl:]]'
      or (entry - array['order','address','city','state']) <> '{}'::jsonb then
      raise exception 'Confira a sequencia, endereco, municipio e UF de cada parada.' using errcode = '22023';
    end if;
  end loop;
  digest := sha256(convert_to(access_token, 'UTF8'));
  insert into public.shared_delivery_routes(id, created_by, title, stops, token_hash)
    values(route_id, auth.uid(), btrim(route_title), route_stops, digest) on conflict (id) do nothing;
  select * into existing from public.shared_delivery_routes where id = route_id;
  if existing.created_by <> auth.uid() or existing.token_hash <> digest or existing.title <> btrim(route_title)
    or existing.stops <> route_stops or existing.revoked_at is not null or existing.expires_at <= now() then
    raise exception 'Protocolo ja utilizado ou link indisponivel. Confira a lista antes de criar outro.' using errcode = '23505';
  end if;
  return jsonb_build_object('id', existing.id, 'version', existing.version, 'expires_at', existing.expires_at);
end $$;

create or replace function public.manage_shared_delivery_route(route_id uuid, expected_version integer, action text, access_token text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare existing public.shared_delivery_routes;
begin
  if auth.uid() is null or not public.can_manage_delivery_routes() then raise exception 'Sem permissao para gerenciar rotas.' using errcode = '42501'; end if;
  if action is null or action not in ('revoke', 'renew') or (action = 'renew' and (access_token is null or access_token !~ '^[a-f0-9]{64}$')) then
    raise exception 'Acao invalida.' using errcode = '22023';
  end if;
  select * into existing from public.shared_delivery_routes where id = route_id and created_by = auth.uid() for update;
  if not found then raise exception 'Roteiro indisponivel.' using errcode = '42501'; end if;
  if action = 'revoke' and existing.revoked_at is not null then return jsonb_build_object('id', existing.id, 'revoked', true); end if;
  if action = 'renew' and existing.revoked_at is null and existing.token_hash = sha256(convert_to(access_token, 'UTF8')) then
    return jsonb_build_object('id', existing.id, 'version', existing.version, 'expires_at', existing.expires_at);
  end if;
  if existing.version is distinct from expected_version or existing.revoked_at is not null then raise exception 'Roteiro alterado. Atualize a lista.' using errcode = '40001'; end if;
  if action = 'revoke' then
    update public.shared_delivery_routes set revoked_at = now(), version = version + 1 where id = route_id;
    return jsonb_build_object('id', route_id, 'revoked', true);
  end if;
  update public.shared_delivery_routes set token_hash = sha256(convert_to(access_token, 'UTF8')), expires_at = now() + interval '7 days', version = version + 1
    where id = route_id returning * into existing;
  return jsonb_build_object('id', existing.id, 'version', existing.version, 'expires_at', existing.expires_at);
end $$;

create or replace function public.read_shared_delivery_route(access_token text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare result jsonb;
begin
  if access_token is null or access_token !~ '^[a-f0-9]{64}$' then return null; end if;
  select jsonb_build_object('id', r.id, 'title', r.title, 'stops', r.stops, 'version', r.version, 'expires_at', r.expires_at)
    into result from public.shared_delivery_routes r
    join public.user_profiles p on p.id = r.created_by and p.is_active
    where r.token_hash = sha256(convert_to(access_token, 'UTF8')) and r.revoked_at is null and r.expires_at > now()
      and (p.role = 'admin' or lower(p.email::text) = 'talitapreviatti@gmail.com' or exists (
        select 1 from public.user_module_permissions permissions where permissions.user_id = p.id and permissions.delivery_routes_manage is true
      ));
  return result;
end $$;

revoke all on function public.save_shared_delivery_route(uuid,text,jsonb,text) from public, anon;
revoke all on function public.manage_shared_delivery_route(uuid,integer,text,text) from public, anon;
revoke all on function public.read_shared_delivery_route(text) from public;
grant execute on function public.save_shared_delivery_route(uuid,text,jsonb,text) to authenticated;
grant execute on function public.manage_shared_delivery_route(uuid,integer,text,text) to authenticated;
grant execute on function public.read_shared_delivery_route(text) to anon, authenticated;
commit;
