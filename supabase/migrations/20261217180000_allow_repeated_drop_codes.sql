begin;

do $$ begin
  if not exists(select 1 from pg_trigger
    where tgrelid=to_regclass('public.drops') and tgname='guard_drop_duplicate'
      and tgfoid=to_regprocedure('public.guard_drop_duplicate()')
      and not tgisinternal and tgenabled in ('O','A') and (tgtype::integer & 23)=23) then
    raise exception 'Requer o trigger guard_drop_duplicate existente e ativo para INSERT e UPDATE.';
  end if;
  if not exists(select 1 from pg_constraint
    where conrelid=to_regclass('public.drops') and conname='drops_operation_dates_check' and contype='c') then
    raise exception 'Requer a validacao existente das datas de operacao. Nao remova as protecoes de datas.';
  end if;
end $$;

-- Drop codes are editable labels, not unique identities; Last Mile keeps its existing guard.
drop trigger guard_drop_duplicate on public.drops;
create trigger guard_drop_duplicate
before insert or update of name,partner,municipality,registration_type,is_active,operation_started_at,operation_ended_at
on public.drops for each row
when (coalesce(new.registration_type,'drop_off') <> 'drop_off')
execute function public.guard_drop_duplicate();

notify pgrst,'reload schema';
commit;
