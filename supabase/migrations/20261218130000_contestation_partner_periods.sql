begin;

alter table public.financial_contestations
  drop constraint financial_contestations_files_check,
  add constraint financial_contestations_files_check
    check (jsonb_typeof(files) = 'array' and jsonb_array_length(files) <= 10),
  add column partner text check (partner in ('jt', 'imile')),
  alter column financial_period_id drop not null,
  add column jt_financial_period_id uuid references public.jt_financial_periods(id),
  add constraint contestation_one_period check (
    (financial_period_id is not null and jt_financial_period_id is null)
    or (financial_period_id is null and jt_financial_period_id is not null and partner is not distinct from 'jt')
  );

create function public.contestation_partner(value text) returns text
language sql immutable set search_path = pg_catalog as $$
  select case lower(btrim(value))
    when 'j&t express ltda' then 'jt' when 'j&t express' then 'jt' when 'j&t' then 'jt'
    when 'imile delivery brazil ltda' then 'imile' when 'imile delivery brazil' then 'imile' when 'imile' then 'imile'
  end
$$;

update public.financial_contestations c
set partner = public.contestation_partner(coalesce(nullif(btrim(p.logistics_partner), ''), p.partner))
from public.financial_periods p
where p.id = c.financial_period_id;

-- Start closed: only a period explicitly selected for the partner can receive new submissions.
create table public.financial_contestation_open_periods (
  partner text primary key check (partner in ('jt', 'imile')),
  period_id uuid not null unique
);
alter table public.financial_contestation_open_periods enable row level security;
revoke all on public.financial_contestation_open_periods from public, anon, authenticated;
grant select, insert, update, delete on public.financial_contestation_open_periods to service_role;

create view public.financial_contestation_period_catalog as
select p.id, p.label, 'imile'::text as partner,
       (p.is_active is true and (p.financial_view_id is null or v.is_active is true)
        and public.contestation_partner(coalesce(nullif(btrim(p.logistics_partner), ''), p.partner)) = 'imile') as eligible
from public.financial_periods p
left join public.financial_views v on v.id = p.financial_view_id
union all
select p.id, p.label, 'jt'::text,
       (p.is_active is true and (p.financial_view_id is null or v.is_active is true))
from public.jt_financial_periods p
left join public.jt_financial_views v on v.id = p.financial_view_id;
revoke all on public.financial_contestation_period_catalog from public, anon, authenticated;
grant select on public.financial_contestation_period_catalog to service_role;

create view public.financial_contestation_history_periods as
select distinct period_label as label
from public.financial_contestations where status <> 'uploading';
revoke all on public.financial_contestation_history_periods from public, anon, authenticated;
grant select on public.financial_contestation_history_periods to service_role;
create index on public.financial_contestations (period_label, created_at, id) where status <> 'uploading';

create function public.enforce_contestation_open_period() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'UPDATE' then
    if (new.partner, new.financial_period_id, new.jt_financial_period_id, new.period_label)
       is distinct from (old.partner, old.financial_period_id, old.jt_financial_period_id, old.period_label) then
      raise exception using errcode = 'P0001', message = 'CONTESTATION_PERIOD_IMMUTABLE';
    end if;
    if not (old.status = 'uploading' and new.status <> 'uploading') then return new; end if;
  end if;
  perform 1 from public.financial_contestation_open_periods o
  join public.financial_contestation_period_catalog p on p.id = o.period_id and p.partner = o.partner
  where o.partner = new.partner and p.eligible
    and ((new.partner = 'imile' and o.period_id = new.financial_period_id)
      or (new.partner = 'jt' and o.period_id = new.jt_financial_period_id))
  for share of o;
  if not found then
    raise exception using errcode = 'P0001', message = 'CONTESTATION_PERIOD_CLOSED';
  end if;
  return new;
end
$$;
create trigger enforce_contestation_open_period
before insert or update of partner, financial_period_id, jt_financial_period_id, period_label, status on public.financial_contestations
for each row execute function public.enforce_contestation_open_period();

notify pgrst, 'reload schema';
commit;
