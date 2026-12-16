begin;
-- Empty overrides preserve current module permissions and administrator access.
alter table public.user_module_permissions
  add column if not exists screen_access jsonb not null default '{}'::jsonb
  check (jsonb_typeof(screen_access) = 'object');
commit;
