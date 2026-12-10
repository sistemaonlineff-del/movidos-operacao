begin;

create or replace function public.valid_contestation_identifier_observations(entries jsonb, identifiers jsonb)
returns boolean language plpgsql immutable set search_path=pg_catalog,public as $function$
declare entry jsonb; seen text[] := array[]::text[];
begin
  if jsonb_typeof(entries) is distinct from 'array' then
    return false;
  end if;
  if jsonb_array_length(entries)>100 then
    return false;
  end if;
  for entry in select * from jsonb_array_elements(entries) loop
    if jsonb_typeof(entry) is distinct from 'object'
      or jsonb_typeof(entry->'identifier') is distinct from 'string'
      or jsonb_typeof(entry->'observation') is distinct from 'string' then
      return false;
    end if;
    if not (identifiers @> jsonb_build_array(entry->>'identifier'))
      or (entry->>'identifier')=any(seen)
      or length(entry->>'observation')>2000
      or (entry-'identifier'-'observation')<>'{}'::jsonb then
      return false;
    end if;
    seen := array_append(seen,entry->>'identifier');
  end loop;
  return true;
end;
$function$;

revoke all on function public.valid_contestation_identifier_observations(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.valid_contestation_identifier_observations(jsonb,jsonb) to service_role;

alter table public.financial_contestations
  add column if not exists identifier_observations jsonb not null default '[]'::jsonb;
alter table public.financial_contestations
  drop constraint if exists financial_contestations_identifier_observations_check;
alter table public.financial_contestations
  add constraint financial_contestations_identifier_observations_check
  check(public.valid_contestation_identifier_observations(identifier_observations,identifiers));

notify pgrst,'reload schema';
commit;
