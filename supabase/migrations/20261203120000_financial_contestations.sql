begin;

create table public.financial_contestations (
  id uuid primary key,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  financial_period_id uuid not null references public.financial_periods(id),
  period_label text not null,
  drop_name text not null check (length(drop_name) between 1 and 160),
  responsible text not null check (length(responsible) between 1 and 160),
  identifiers jsonb not null check (jsonb_typeof(identifiers) = 'array' and jsonb_array_length(identifiers) between 1 and 100),
  files jsonb not null check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 5),
  status text not null default 'uploading' check (status in ('uploading','pending','reviewed','rejected')),
  received_at timestamptz,
  reviewed_by uuid references public.user_profiles(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now(),
  check (status = 'uploading' or received_at is not null),
  check (status not in ('reviewed','rejected') or (reviewed_by is not null and reviewed_at is not null and length(review_note) between 3 and 2000))
);
create index on public.financial_contestations(created_at desc);
create table public.financial_contestation_limits (
  day date not null,
  bucket text not null,
  attempts integer not null default 0,
  primary key(day,bucket)
);
alter table public.financial_contestations enable row level security;
alter table public.financial_contestation_limits enable row level security;
revoke all on public.financial_contestations, public.financial_contestation_limits from public, anon, authenticated;
grant all on public.financial_contestations, public.financial_contestation_limits to service_role;

create function public.reserve_financial_contestation(bucket_key text) returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare current_day date := (now() at time zone 'UTC')::date; total integer; individual integer;
begin
  if bucket_key is null or bucket_key !~ '^[a-f0-9]{64}$' then return false; end if;
  perform pg_advisory_xact_lock(12032026);
  insert into public.financial_contestation_limits(day,bucket) values(current_day,'global'),(current_day,bucket_key) on conflict do nothing;
  select attempts into total from public.financial_contestation_limits where day=current_day and bucket='global';
  select attempts into individual from public.financial_contestation_limits where day=current_day and bucket=bucket_key;
  if total >= 1000 or individual >= 50 then return false; end if;
  update public.financial_contestation_limits set attempts=attempts+1 where day=current_day and bucket in ('global',bucket_key);
  return true;
end;
$$;
revoke all on function public.reserve_financial_contestation(text) from public,anon,authenticated;
grant execute on function public.reserve_financial_contestation(text) to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('financial-contestations','financial-contestations',false,26214400,array['image/jpeg','image/png','image/webp','application/pdf','video/mp4','video/quicktime','video/webm'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;
create policy financial_contestations_private on storage.objects as restrictive for all to authenticated,anon
using(bucket_id <> 'financial-contestations') with check(bucket_id <> 'financial-contestations');
notify pgrst,'reload schema';
commit;
