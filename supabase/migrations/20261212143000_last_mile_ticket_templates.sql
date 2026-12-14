begin;

create table if not exists public.last_mile_ticket_templates (
  key text primary key check (key in (
    'initial', 'satisfaction', 'address', 'no-number', 'wrong-address', 'imprecise-address',
    'exact-location', 'damaged', 'absent', 'address-not-found', 'inaccessible',
    'out-for-delivery', 'lost', 'refused', 'sorting-error', 'driver'
  )),
  body text not null check (char_length(body) <= 6000 and body ~ '[^[:space:]]')
);

alter table public.last_mile_ticket_templates enable row level security;
revoke all on public.last_mile_ticket_templates from public, anon, authenticated;
grant select, insert, update on public.last_mile_ticket_templates to authenticated;

drop policy if exists ticket_templates_read on public.last_mile_ticket_templates;
create policy ticket_templates_read on public.last_mile_ticket_templates for select to authenticated
using (public.can_last_mile_tickets());

drop policy if exists ticket_templates_insert on public.last_mile_ticket_templates;
create policy ticket_templates_insert on public.last_mile_ticket_templates for insert to authenticated
with check (public.can_last_mile_tickets() and public.is_admin());

drop policy if exists ticket_templates_update on public.last_mile_ticket_templates;
create policy ticket_templates_update on public.last_mile_ticket_templates for update to authenticated
using (public.can_last_mile_tickets() and public.is_admin())
with check (public.can_last_mile_tickets() and public.is_admin());

commit;
