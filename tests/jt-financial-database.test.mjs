import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('J&T migration isolates finances, preserves iMile and enforces permissions and history', async () => {
  const db = new PGlite()
  const user = '11111111-1111-4111-8111-111111111111'
  const view = '22222222-2222-4222-8222-222222222222'
  const period = '33333333-3333-4333-8333-333333333333'
  const other = '44444444-4444-4444-8444-444444444444'
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
      create function auth.uid() returns uuid language sql as $$select '${user}'::uuid$$;
      grant usage on schema auth to authenticated;
      create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key,bucket_id text,name text,owner_id text);
      create table employee_dependents(id uuid primary key);
      create table employees(id uuid primary key);`)
    await db.exec((await readFile('supabase/schema.sql','utf8')).replaceAll('create extension if not exists pgcrypto;','').replaceAll('create extension if not exists citext;','').replaceAll('citext','text'))
    await db.exec(await readFile('supabase/03_financial_views.sql','utf8'))
    await db.exec((await readFile('supabase/05_user_permissions.sql','utf8')).split('-- As permiss')[0])
    await db.exec('drop policy email_templates_read on email_templates; drop policy email_templates_write on email_templates;')
    for (const file of [
      '20260911170000_email_and_soft_delete.sql',
      '20260911174500_preserve_financial_history.sql',
      '20260916011000_financial_logistics_partner.sql',
      '20260916020000_direct_closing_email.sql',
      '20261012100000_financial_view_controls.sql',
      '20261014120000_financial_registration_snapshots.sql',
    ]) await db.exec(await readFile(`supabase/migrations/${file}`,'utf8'))
    const bootstrap = await readFile('api/bootstrap-admin.ts','utf8')
    const designatedEmail = bootstrap.match(/ADMIN_EMAIL = '([^']+)'/)[1]
    await db.query('insert into auth.users(id,email) values($1,$2),($3,$4)', [user, designatedEmail, other, 'other@example.invalid'])
    await db.exec(`update user_profiles set role='operador';
      insert into financial_views(id,title,source_file_name) values('${view}','1. 1Q DE DEZEMBRO','old.xlsx');
      insert into financial_periods(id,financial_view_id,label,partner,net_amount) values('${period}','${view}','1. 1Q DE DEZEMBRO','IMILE DELIVERY BRAZIL LTDA',777);
      insert into financial_drop_items(financial_period_id,drop_name_snapshot,quantity_packages,unit_value) values('${period}','IMILE ONLY',100,.13);`)
    const imileBefore = {}
    for (const table of ['financial_views','financial_periods','financial_drop_items','financial_payment_history','loss_events','email_logs']) imileBefore[table] = (await db.query(`select * from ${table} order by id`)).rows
    const migration = await readFile('supabase/migrations/20261215010000_jt_financial_closing.sql','utf8')
    await db.exec(migration); await db.exec(migration)
    assert.equal((await db.query(`select role from user_profiles where id='${user}'`)).rows[0].role, 'admin')
    assert.equal((await db.query(`select role from user_profiles where id='${other}'`)).rows[0].role, 'operador')
    for (const table of Object.keys(imileBefore)) assert.equal((await db.query(`select count(*) from jt_${table}`)).rows[0].count, 0)
    await db.exec(`set role authenticated;
      insert into jt_financial_views(id,title,source_file_name) values('${view}','1. 1Q DE DEZEMBRO','jt.xlsx');
      insert into jt_financial_periods(id,financial_view_id,label,partner,reference_cnpj,net_amount) values('${period}','${view}','1. 1Q DE DEZEMBRO','J&T EXPRESS LTDA','MOVIDOS',500);
      insert into jt_financial_drop_items(financial_period_id,drop_name_snapshot,quantity_packages,unit_value) values('${period}','MOTORISTA JT',100,2);
      insert into jt_financial_payment_history(financial_period_id,period_label,partner) values('${period}','1. 1Q DE DEZEMBRO','J&T EXPRESS LTDA');
      insert into jt_loss_events(financial_period_id,period_label,amount) values('${period}','1. 1Q DE DEZEMBRO',20);`)
    assert.equal((await db.query('select total_amount from jt_financial_drop_items')).rows[0].total_amount, '200.00')
    await assert.rejects(db.exec(`insert into jt_financial_periods(label,partner) values('2. 2Q DE DEZEMBRO','IMILE DELIVERY BRAZIL LTDA')`), /jt_partner_check/)
    await assert.rejects(db.exec(`insert into jt_financial_periods(label,partner,reference_cnpj) values('1. 1Q DE DEZEMBRO','J&T EXPRESS LTDA','MOVIDOS')`), /jt_active_period_identity/)
    await db.exec(`reset role; insert into financial_periods(id,label,partner) values('${other}','ONLY IMILE','IMILE DELIVERY BRAZIL LTDA'); set role authenticated;`)
    await assert.rejects(db.exec(`insert into jt_financial_drop_items(financial_period_id,drop_name_snapshot) values('${other}','WRONG')`), /jt_period_fk/)
    await assert.rejects(db.exec(`insert into jt_email_logs(status,delivery_key) values('aceito','forged')`), /permission denied/)
    await db.exec(`select jt_change_financial_view('${view}','1. 1Q DE DEZEMBRO','rename','Correcao de periodo','2. 1Q DE DEZEMBRO')`)
    assert.equal((await db.query('select period_label from jt_financial_payment_history')).rows[0].period_label, '2. 1Q DE DEZEMBRO')
    await db.exec(`reset role; update user_profiles set role='operador' where id='${user}'; set role authenticated;`)
    assert.equal((await db.query('select * from jt_financial_periods')).rows.length, 0)
    await assert.rejects(db.exec("insert into jt_financial_views(title,source_file_name) values('DENIED','x.xlsx')"), /row-level security/)
    await assert.rejects(db.exec(`select jt_change_financial_view('${view}','2. 1Q DE DEZEMBRO','deactivate','Nao permitido')`), /permissao/)
    await db.exec(`reset role; insert into user_module_permissions(user_id,financeiro_view) values('${user}',true) on conflict(user_id) do update set financeiro_view=true; set role authenticated;`)
    assert.equal((await db.query('select * from jt_financial_periods')).rows.length, 1)
    await assert.rejects(db.exec("insert into jt_financial_views(title,source_file_name) values('DENIED','x.xlsx')"), /row-level security/)
    await db.exec(`reset role; update user_module_permissions set financeiro_manage=true where user_id='${user}'; set role authenticated;
      select jt_change_financial_view('${view}','2. 1Q DE DEZEMBRO','deactivate','Cancelamento de teste');`)
    assert.equal((await db.query('select is_active from jt_financial_drop_items')).rows[0].is_active, false)
    assert.equal((await db.query('select count(*) from jt_financial_view_changes')).rows[0].count, 2)
    await db.exec('reset role; set role service_role')
    await assert.rejects(db.exec('delete from jt_financial_drop_items'), /Exclus/)
    await db.exec('reset role; set role anon')
    await assert.rejects(db.exec('select * from jt_financial_periods'), /permission denied/)
    await db.exec('reset role')
    for (const table of Object.keys(imileBefore)) {
      const rows = (await db.query(`select * from ${table} where id <> '${other}' order by id`)).rows
      assert.deepEqual(rows, imileBefore[table], `iMile data changed in ${table}`)
    }
    await db.exec(migration)
    assert.equal((await db.query('select count(*) from jt_financial_drop_items')).rows[0].count, 1)
  } finally { await db.close() }
})
