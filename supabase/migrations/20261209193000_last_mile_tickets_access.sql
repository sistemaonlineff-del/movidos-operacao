-- Independent ticket access. Existing accounts are not granted access automatically.
alter table public.user_module_permissions
  add column if not exists last_mile_tickets_access boolean not null default false;

notify pgrst, 'reload schema';
