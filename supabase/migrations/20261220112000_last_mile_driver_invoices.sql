begin;

create table public.last_mile_invoice_requests (
  id uuid primary key default gen_random_uuid(),
  driver_id uuid not null references public.drops(id),
  driver_name text not null,
  period_key text not null check (period_key ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-[12]$'),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  issued_by uuid not null references public.user_profiles(id),
  unique (driver_id, period_key)
);
create index last_mile_invoice_requests_by_period on public.last_mile_invoice_requests (period_key, id);

create table public.last_mile_invoice_receipts (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.last_mile_invoice_requests(id),
  file_name text not null check (length(file_name) between 1 and 150),
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  content_type text not null check (content_type in ('application/pdf','application/xml')),
  size_bytes integer not null check (size_bytes between 1 and 3145728),
  received_at timestamptz,
  unique (request_id, content_hash)
);

alter table public.last_mile_invoice_requests enable row level security;
alter table public.last_mile_invoice_receipts enable row level security;
revoke all on public.last_mile_invoice_requests, public.last_mile_invoice_receipts from public, anon, authenticated;
grant select, insert, update on public.last_mile_invoice_requests, public.last_mile_invoice_receipts to service_role;

create function public.issue_last_mile_invoice_link(p_driver uuid, p_period text, p_hash text, p_days integer, p_issuer uuid)
returns uuid language plpgsql set search_path = public, pg_temp as $$
declare driver_label text; request_id uuid;
begin
  if p_days is null or p_days not between 1 and 30 then return null; end if;
  select name into driver_label from public.drops
    where id = p_driver and registration_type = 'last_mile' for share;
  if not found then return null; end if;
  insert into public.last_mile_invoice_requests as r (driver_id, driver_name, period_key, token_hash, expires_at, issued_by)
    values (p_driver, driver_label, p_period, p_hash, clock_timestamp() + make_interval(days => p_days), p_issuer)
    on conflict (driver_id, period_key) do update set
      driver_name = excluded.driver_name, token_hash = excluded.token_hash, expires_at = excluded.expires_at,
      revoked_at = null, issued_by = excluded.issued_by
    where r.revoked_at is not null or r.expires_at <= clock_timestamp()
    returning id into request_id;
  return request_id;
end;
$$;

-- A reservation is private and does not become a receipt unless the same link is
-- still valid at finalization. Retries reuse the same content-addressed reservation.
create function public.reserve_last_mile_invoice(p_hash text, p_digest text, p_name text, p_type text, p_size integer)
returns table (id uuid, request_id uuid, content_type text, received_at timestamptz)
language plpgsql set search_path = public, pg_temp as $$
declare scope public.last_mile_invoice_requests;
begin
  select r.* into scope from public.last_mile_invoice_requests r where r.token_hash = p_hash for update;
  if not found or scope.revoked_at is not null or scope.expires_at <= clock_timestamp() then return; end if;
  perform 1 from public.drops where drops.id = scope.driver_id and registration_type = 'last_mile' for share;
  if not found then return; end if;
  return query select f.id, f.request_id, f.content_type, f.received_at
    from public.last_mile_invoice_receipts f where f.request_id = scope.id and f.content_hash = p_digest;
  if found then return; end if;
  if (select count(*) from public.last_mile_invoice_receipts f where f.request_id = scope.id) >= 20 then return; end if;
  return query insert into public.last_mile_invoice_receipts as f (request_id, file_name, content_hash, content_type, size_bytes)
    values (scope.id, p_name, p_digest, p_type, p_size) returning f.id, f.request_id, f.content_type, f.received_at;
end;
$$;

create function public.finish_last_mile_invoice(p_hash text, p_file uuid)
returns boolean language plpgsql set search_path = public, pg_temp as $$
declare scope public.last_mile_invoice_requests;
begin
  select r.* into scope from public.last_mile_invoice_requests r where r.token_hash = p_hash for update;
  if not found or scope.revoked_at is not null or scope.expires_at <= clock_timestamp() then return false; end if;
  perform 1 from public.drops where id = scope.driver_id and registration_type = 'last_mile' for share;
  if not found then return false; end if;
  update public.last_mile_invoice_receipts set received_at = coalesce(received_at, clock_timestamp())
    where id = p_file and request_id = scope.id;
  return found;
end;
$$;

revoke all on function public.issue_last_mile_invoice_link(uuid,text,text,integer,uuid),
  public.reserve_last_mile_invoice(text,text,text,text,integer), public.finish_last_mile_invoice(text,uuid)
  from public, anon, authenticated;
grant execute on function public.issue_last_mile_invoice_link(uuid,text,text,integer,uuid),
  public.reserve_last_mile_invoice(text,text,text,text,integer), public.finish_last_mile_invoice(text,uuid)
  to service_role;

notify pgrst,'reload schema';
commit;
