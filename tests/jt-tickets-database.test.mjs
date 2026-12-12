import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('shared tickets persist with permission isolation, unique remessa, versioned updates and immutable history', async () => {
  const db = new PGlite()
  const operator = '11111111-1111-4111-8111-111111111111'
  const colleague = '22222222-2222-4222-8222-222222222222'
  const finance = '33333333-3333-4333-8333-333333333333'
  const admin = '44444444-4444-4444-8444-444444444444'
  const ticket = '55555555-5555-4555-8555-555555555555'
  const content = {
    values: { remessa: '000000000000001', situacao: 'Pendente', vencimento: '09/12/2026 18:30:00', tipo: '', motorista: '', cliente: 'Cliente Sintético', telCliente: '', endereco: '', valor: '', reclamacao: '', bipagem: '', ultimaBipagem: '' },
    sources: ['sintetico.png'], warnings: [], driverPhone: '', notes: '', customerMessage: '', driverMessage: '',
    reviewed: false, customerSent: false, driverSent: false,
  }
  const asUser = async id => {
    await db.exec('reset role')
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id])
    await db.exec('set role authenticated')
  }
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
      create table user_profiles(id uuid primary key,role text,is_active boolean);
      create function public.is_admin() returns boolean language sql stable security definer
        set search_path = public as $$select exists(select 1 from user_profiles where id=auth.uid() and role='admin' and is_active)$$;
      create table user_module_permissions(user_id uuid primary key,financeiro_view boolean);
      insert into user_profiles values('${operator}','operador',true),('${colleague}','operador',true),('${finance}','financeiro',true),('${admin}','admin',true);
      insert into user_module_permissions values('${operator}',false),('${colleague}',false),('${finance}',true);`)
    const migration = await readFile('supabase/migrations/20261209203000_last_mile_tickets.sql', 'utf8')
    const templateMigration = await readFile('supabase/migrations/20261212143000_last_mile_ticket_templates.sql', 'utf8')
    await db.exec(migration); await db.exec(migration)
    await db.exec(templateMigration); await db.exec(templateMigration)
    await db.exec(`update user_module_permissions set last_mile_tickets_access=true where user_id in ('${operator}','${colleague}')`)
    await db.exec('set role anon')
    await assert.rejects(db.exec('select * from last_mile_tickets'), /permission denied/)
    await assert.rejects(db.exec('select * from last_mile_ticket_templates'), /permission denied/)
    await asUser(finance)
    assert.equal((await db.query('select * from last_mile_tickets')).rows.length, 0)
    await assert.rejects(db.query('insert into last_mile_tickets(id,content) values($1,$2)', [ticket, content]), /Sem permissao|row-level security/)
    await asUser(operator)
    await db.query('insert into last_mile_tickets(id,content,version,created_by) values($1,$2,999,$3)', [ticket, content, finance])
    let row = (await db.query('select * from last_mile_tickets')).rows[0]
    assert.equal(row.created_by, operator)
    assert.equal(row.version, 1)
    assert.equal(row.remessa, '000000000000001')
    await assert.rejects(db.query('insert into last_mile_tickets(id,content) values($1,$2)', [crypto.randomUUID(), content]), /unique constraint/)
    await asUser(colleague)
    assert.equal((await db.query('select * from last_mile_tickets')).rows.length, 1)
    const updated = { ...content, notes: 'Conferido com o cliente', reviewed: true, values: { ...content.values, situacao: 'Resolvido', registro: '09/12/2026 15:24:28' } }
    row = (await db.query('update last_mile_tickets set content=$1 where id=$2 and version=1 returning *', [updated, ticket])).rows[0]
    assert.equal(row.version, 2); assert.equal(row.updated_by, colleague)
    assert.equal(row.created_by, operator)
    await asUser(operator)
    assert.equal((await db.query('update last_mile_tickets set content=$1 where id=$2 and version=1 returning *', [content, ticket])).rows.length, 0)
    const history = (await db.query('select * from last_mile_ticket_history order by version')).rows
    assert.equal(history.length, 2)
    assert.equal(history[0].content.values.situacao, 'Pendente')
    assert.equal(history[1].content.values.situacao, 'Resolvido')
    assert.equal(history[1].content.values.registro, '09/12/2026 15:24:28')
    assert.equal(history[1].changed_by, colleague)
    await assert.rejects(db.exec('delete from last_mile_tickets'), /permission denied/)
    await assert.rejects(db.exec('update last_mile_ticket_history set version=9'), /permission denied/)
    await assert.rejects(db.query('update last_mile_tickets set content=$1 where id=$2', [{ ...content, values: { ...content.values, remessa: 'invalid' } }, ticket]), /check constraint/)
    await assert.rejects(db.query('update last_mile_tickets set content=$1 where id=$2', [{ ...content, reviewed: 'yes' }, ticket]), /Confirmacao/)
    await asUser(finance)
    assert.equal((await db.query('select * from last_mile_tickets')).rows.length, 0)
    assert.equal((await db.query('select * from last_mile_ticket_history')).rows.length, 0)
    await asUser(admin)
    assert.equal((await db.query('select * from last_mile_tickets')).rows.length, 1)
    const upsertTemplate = body => db.query("insert into last_mile_ticket_templates (key,body) values ('address',$1) on conflict (key) do update set body=excluded.body", [body])
    await upsertTemplate('Olá, {{remessa}}.')
    await upsertTemplate('Confirme o endereço para {{remessa}}.')
    await assert.rejects(upsertTemplate('   '), /check constraint/)
    await assert.rejects(db.exec('delete from last_mile_ticket_templates'), /permission denied/)
    await asUser(colleague)
    assert.equal((await db.query('select body from last_mile_ticket_templates')).rows[0].body, 'Confirme o endereço para {{remessa}}.')
    await assert.rejects(upsertTemplate('Edição sem permissão'), /row-level security/)
    await asUser(finance)
    assert.equal((await db.query('select * from last_mile_ticket_templates')).rows.length, 0)
    await db.exec(`reset role; update user_profiles set is_active=false where id='${operator}'`)
    await asUser(operator)
    assert.equal((await db.query('select * from last_mile_tickets')).rows.length, 0)
    assert.equal((await db.query('select * from last_mile_ticket_templates')).rows.length, 0)
    await assert.rejects(db.query('insert into last_mile_tickets(id,content) values($1,$2)', [crypto.randomUUID(), { ...content, values: { ...content.values, remessa: '' } }]), /Sem permissao|row-level security/)
  } finally { await db.close() }
})
