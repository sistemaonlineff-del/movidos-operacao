begin;

-- These permission checks depend on the session, not the row.
alter policy screen_access_guard on public.financial_views
  using ((select public.screen_table_allowed('financial_views', false)));
alter policy screen_access_guard on public.financial_periods
  using ((select public.screen_table_allowed('financial_periods', false)));
alter policy screen_access_guard on public.financial_drop_items
  using ((select public.screen_table_allowed('financial_drop_items', false)));
alter policy screen_access_guard on public.financial_payment_history
  using ((select public.screen_table_allowed('financial_payment_history', false)));
alter policy screen_access_guard on public.loss_events
  using ((select public.screen_table_allowed('loss_events', false)));

do $$
declare
  p record;
begin
  for p in select tablename, policyname, qual from pg_policies
    where schemaname = 'public'
      and (tablename, policyname) in (
        ('financial_views', 'financial_views_read'), ('financial_views', 'financial_views_write'),
        ('financial_periods', 'financial_read'), ('financial_periods', 'financial_write'),
        ('financial_drop_items', 'financial_items_read'), ('financial_drop_items', 'financial_items_write'),
        ('financial_payment_history', 'payment_history_read'), ('financial_payment_history', 'payment_history_write'),
        ('loss_events', 'losses_read'), ('loss_events', 'losses_write')
      )
      and qual ~ '^(has_module_permission\(''financeiro_(view|manage)''::text\)|is_active_user\(\))$'
  loop
    execute format('alter policy %I on public.%I using ((select %s))', p.policyname, p.tablename, p.qual);
  end loop;
end $$;

commit;
