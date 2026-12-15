begin;

create table if not exists public.mais_envios_mail_recipients (
  closing_id uuid not null references public.mais_envios_closings(id),
  smart_key text not null,
  recipient text not null,
  updated_by uuid not null references public.user_profiles(id),
  updated_at timestamptz not null default now(),
  primary key (closing_id, smart_key)
);
alter table public.mais_envios_mail_recipients enable row level security;
revoke all on public.mais_envios_mail_recipients from public, anon, authenticated;
grant select on public.mais_envios_mail_recipients to authenticated, service_role;
drop policy if exists mais_envios_mail_recipients_read on public.mais_envios_mail_recipients;
create policy mais_envios_mail_recipients_read on public.mais_envios_mail_recipients
  for select to authenticated using (public.can_mais_envios_finance(false));

create or replace function public.save_mais_envios_mail_recipient(p_closing_id uuid, p_smart_key text, p_recipient text, p_expected text)
returns text language plpgsql security definer set search_path=public as $$
declare
  original text;
  previous text;
  email text := btrim(p_recipient);
begin
  if not public.can_mais_envios_finance(true) then raise exception 'Sem permissao para editar destinatarios.'; end if;
  if email is null or length(email)>254 or email !~ '^[^[:space:]<>@,;]+@[^[:space:]<>@,;]+\.[^[:space:]<>@,;]+$' then
    raise exception 'Informe um e-mail valido.';
  end if;
  perform 1 from public.mais_envios_closings where id=p_closing_id for update;
  select coalesce(contact->>'email','') into original
  from public.mais_envios_closings c cross join lateral jsonb_array_elements(c.contacts) contact
  where c.id=p_closing_id and lower(btrim(contact->>'smart'))=p_smart_key;
  if not found then raise exception 'Smart nao encontrada no fechamento.'; end if;
  if exists(select 1 from public.mais_envios_closing_mail where closing_id=p_closing_id and smart_key=p_smart_key) then
    raise exception 'Ja existe uma tentativa de envio. O destinatario esta bloqueado.';
  end if;
  select recipient into previous from public.mais_envios_mail_recipients where closing_id=p_closing_id and smart_key=p_smart_key;
  if coalesce(previous, original) is distinct from p_expected then
    raise exception 'O destinatario mudou. Atualize a tela antes de salvar.';
  end if;
  insert into public.mais_envios_mail_recipients (closing_id,smart_key,recipient,updated_by)
  values (p_closing_id,p_smart_key,email,auth.uid())
  on conflict (closing_id,smart_key) do update set recipient=excluded.recipient,updated_by=excluded.updated_by,updated_at=now();
  return email;
end;
$$;
revoke all on function public.save_mais_envios_mail_recipient(uuid,text,text,text) from public, anon;
grant execute on function public.save_mais_envios_mail_recipient(uuid,text,text,text) to authenticated;

create or replace function public.guard_mais_envios_mail_recipient() returns trigger
language plpgsql security definer set search_path=public as $$
declare
  expected text;
begin
  perform 1 from public.mais_envios_closings where id=new.closing_id for update;
  select coalesce(r.recipient,contact->>'email') into expected
  from public.mais_envios_closings c cross join lateral jsonb_array_elements(c.contacts) contact
  left join public.mais_envios_mail_recipients r on r.closing_id=c.id and r.smart_key=new.smart_key
  where c.id=new.closing_id and lower(btrim(contact->>'smart'))=new.smart_key;
  if not found or expected is distinct from new.recipient then
    raise exception using errcode='40001', message='Destinatario alterado. Atualize o fechamento antes de enviar.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_mais_envios_mail_recipient() from public;
drop trigger if exists mais_envios_mail_recipient_guard on public.mais_envios_closing_mail;
create trigger mais_envios_mail_recipient_guard before insert on public.mais_envios_closing_mail
  for each row execute function public.guard_mais_envios_mail_recipient();
commit;
