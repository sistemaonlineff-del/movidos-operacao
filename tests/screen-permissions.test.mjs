import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { buildSync } from 'esbuild'
import { PGlite } from '@electric-sql/pglite'

const code=buildSync({entryPoints:['src/screenPermissions.ts'],bundle:true,format:'esm',platform:'node',write:false}).outputFiles[0].text
const {screenAllowed,hasScreenGrant,screenPermission,screenCapabilities,setScreenGrant}=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
test('screen grants deny by default, require the reset version and resolve aliases without granting other screens',()=>{
  for(const path of ['/','/mensagens','/documentos','/financeiro','/cadastros/last-mile']) {
    assert.equal(screenAllowed({},path),false)
    assert.equal(hasScreenGrant({financeiro_manage:true,screen_access:{[path]:true}},path),false)
  }
  const grants={'/last-mile-varzea/tickets':true,'/leitor-etiquetas':true,'/financeiro#reembolso':true}
  assert.equal(screenAllowed(grants,'/financeiro/jt/tickets'),true)
  assert.equal(screenAllowed(grants,'/bipar'),true)
  assert.equal(screenAllowed(grants,'/financeiro'),false)
  assert.equal(screenAllowed(grants,'/financeiro#reembolso'),true)
  assert.equal(hasScreenGrant({screen_access_version:2,screen_access:{'/financas':true}},'/financas'),false)
  assert.equal(screenAllowed({'/unknown':true},'/unknown'),false)
  assert.equal(screenPermission({'/financeiro/jt/indicadores':true},'financeiro_view','/'),false)
  assert.equal(screenPermission({'/financeiro/jt/indicadores':true},'financeiro_view','/financeiro/jt/indicadores'),true)
  const edited=setScreenGrant({},'/cadastros/last-mile/novo',true)
  assert.deepEqual(edited,{'/cadastros/last-mile':true,'/cadastros/last-mile/novo':true})
  assert.equal(setScreenGrant(edited,'/cadastros/last-mile',false)['/cadastros/last-mile/novo'],false)
})

const tables=[
  'financial_views','financial_periods','financial_drop_items','financial_payment_history','loss_events','email_logs','financial_view_changes',
  'jt_financial_views','jt_financial_periods','jt_financial_drop_items','jt_financial_payment_history','jt_loss_events','jt_email_logs','jt_financial_view_changes',
  'mais_envios_registrations','mais_envios_stage_history','mais_envios_closings','mais_envios_closing_mail','mais_envios_mail_recipients','mais_envios_cnab_links',
  'last_mile_closing_mail','last_mile_tickets','last_mile_ticket_history','last_mile_ticket_templates',
  'employees','employee_dependents','employee_documents','delivery_route_base','route_postal_changes','shared_delivery_routes','delivery_volumes',
  'financial_invoice_requests','financial_invoice_files','financial_invoice_intake','financial_contestations',
  'drops','drop_documents','drop_photos','drop_registration_intake','app_notes','email_templates',
]
const flags=['cadastros_view','cadastros_create','cadastros_edit','cadastros_delete','financeiro_view','financeiro_manage',
  'funcionarios_view','funcionarios_manage','configuracoes_manage','label_reader_access','delivery_routes_manage','last_mile_tickets_access']
const owner='11111111-1111-4111-8111-111111111111', formerAdmin='22222222-2222-4222-8222-222222222222', other='33333333-3333-4333-8333-333333333333'
for(const existingPostalHistory of [false,true]) test(`SQL reset, RLS and definer writes preserve scope and history (existing postal audit: ${existingPostalHistory})`,async()=>{
  const db=new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create schema storage;
      grant usage on schema auth,storage to authenticated,anon,service_role;
      create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.user',true),'')::uuid$$;
      create function auth.role() returns text language sql as $$select current_setting('role',true)$$;
      create table auth.users(id uuid primary key,email text);
      create table user_profiles(id uuid primary key references auth.users(id),email text unique,full_name text,role text default 'operador',is_active boolean default true);
      create function is_admin() returns boolean language sql stable security definer as $$select exists(select 1 from user_profiles where id=auth.uid() and role='admin' and is_active)$$;
      alter table user_profiles enable row level security;
      create policy admin_profiles on user_profiles for all to authenticated using(is_admin()) with check(is_admin());
      grant select,update on user_profiles to authenticated;
      create table user_module_permissions(user_id uuid primary key references user_profiles(id),screen_access jsonb not null default '{}',updated_at timestamptz default now(),${flags.map(name=>`${name} boolean not null default true`).join(',')});
      alter table user_module_permissions enable row level security;
      create policy admin_permissions on user_module_permissions for all to authenticated using(is_admin()) with check(is_admin());
      create policy own_permissions on user_module_permissions for select to authenticated using(user_id=auth.uid());
      grant all on user_module_permissions to authenticated;
      insert into auth.users values('${owner}','fabioaf9@gmail.com'),('${formerAdmin}','old-admin@example.invalid'),('${other}','new-user@example.invalid');
      insert into user_profiles(id,email,role) select id,email,case when id='${owner}' then 'operador' else 'admin' end from auth.users;
      insert into user_module_permissions(user_id,screen_access) select id,'{"/":true,"/financeiro":true}' from auth.users;
      create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
      alter table storage.objects enable row level security;
      create policy legacy_storage on storage.objects for all to authenticated using(true) with check(true);
      grant all on storage.objects to authenticated;
      insert into storage.objects(bucket_id,name) values('movidos-documents','private-document');
    `)
    for(const name of tables.filter(name=>name!=='route_postal_changes')) await db.exec(`
      create table ${name}(id uuid primary key default gen_random_uuid(),name text,title text,amount numeric default 123.45,registration_type text,drop_id uuid,key text,created_by uuid);
      alter table ${name} enable row level security;
      create policy legacy_all on ${name} for all to authenticated using(true) with check(true);
      grant all on ${name} to authenticated;
      insert into ${name}(name,title,key,registration_type) values('Preserved','Original','financial','drop_off');
    `)
    await db.exec("insert into drops(name,registration_type) values('Driver','last_mile'); insert into app_notes(key) values('general'); insert into email_templates(key) values('ready-message-test')")
    await db.exec("alter table employees add column access_role text, add column personal_email text")
    const oldPostalValues=[{id:'55555555-5555-4555-8555-555555555555',postal_code:'08600-000'}]
    if(existingPostalHistory) {
      await db.exec(`
        create table route_postal_changes(id uuid primary key default gen_random_uuid(),reason text not null,previous_values jsonb not null,created_by uuid references user_profiles(id),created_at timestamptz not null default now());
        alter table route_postal_changes enable row level security;
        create policy route_postal_changes_read on route_postal_changes for select to authenticated using(true);
        grant select on route_postal_changes to authenticated;
      `)
      await db.query('insert into route_postal_changes(reason,previous_values,created_by) values($1,$2,$3)',['Original correction',JSON.stringify(oldPostalValues),owner])
    }
    const migration=await readFile('supabase/migrations/20261216170000_screen_permissions_authority.sql','utf8')
    if(!existingPostalHistory) {
      await db.exec('alter table shared_delivery_routes rename to held_routes; alter table financial_invoice_intake rename to held_intake')
      await assert.rejects(db.exec(migration),error=>error.message.includes('financial_invoice_intake')&&error.message.includes('shared_delivery_routes'))
      await db.exec('rollback')
      assert.deepEqual((await db.query('select role from user_profiles order by id')).rows.map(row=>row.role),['operador','admin','admin'],'Failed migration must not reset existing roles')
      assert.deepEqual((await db.query('select screen_access from user_module_permissions where user_id=$1',[formerAdmin])).rows[0].screen_access,{'/':true,'/financeiro':true})
      assert.equal((await db.query("select to_regclass('public.route_postal_changes') name")).rows[0].name,null)
      await db.exec('alter table held_routes rename to shared_delivery_routes; alter table held_intake rename to financial_invoice_intake')
    }
    await db.exec(migration)
    await db.exec(await readFile('supabase/migrations/20261217110000_last_mile_retained.sql','utf8'))
    await db.exec(await readFile('supabase/migrations/20261220110000_last_mile_routine.sql','utf8'))
    await db.exec(`drop policy legacy_all on financial_drop_items;
      create policy financial_items_read on financial_drop_items for select to authenticated using(has_module_permission('financeiro_view'));
      create policy financial_items_write on financial_drop_items for all to authenticated using(has_module_permission('financeiro_manage')) with check(has_module_permission('financeiro_manage'))`)
    const timeoutMigration = await readFile('supabase/migrations/20261225223000_imile_financial_read_timeout.sql','utf8')
    await db.exec(timeoutMigration)
    await db.exec(timeoutMigration)
    assert.equal((await db.query('select count(*) from route_postal_changes')).rows[0].count,existingPostalHistory?1:0)
    assert.deepEqual((await db.query('select role from user_profiles order by id')).rows.map(r=>r.role),['admin','operador','operador'])
    const ruleRows=(await db.query('select * from screen_permission_rules()')).rows
    assert.deepEqual(Object.fromEntries(ruleRows.map(row=>[row.screen,row.capabilities])),screenCapabilities,'Browser and database capabilities must agree')
    const account=async(id)=>db.exec(`reset role; select set_config('test.user','${id}',false); set role authenticated`)
    const grant=async(screens)=>{
      await account(owner)
      await db.query('update user_module_permissions set screen_access=$1::jsonb where user_id=$2',[JSON.stringify(screens),formerAdmin])
      await account(formerAdmin)
    }
    await account(formerAdmin)
    const revoked=(await db.query('select * from user_module_permissions where user_id=auth.uid()')).rows[0]
    assert.equal(revoked.screen_access_version,2)
    assert.deepEqual(revoked.screen_access,{})
    assert.ok(flags.every(name=>revoked[name]===false))
    for(const name of tables.filter(name=>!['drop_documents','drop_photos'].includes(name))) assert.equal((await db.query(`select id from ${name}`)).rows.length,0,name)
    assert.equal((await db.query('select * from storage.objects')).rows.length,0)
    await db.exec(`reset role; create function cross_scope_write() returns void language plpgsql security definer as $$begin update public.financial_views set title='Changed'; end$$; grant execute on function cross_scope_write() to authenticated;`)
    await grant({'/financeiro/jt/indicadores':true})
    assert.equal((await db.query("select has_module_permission('financeiro_view') allowed")).rows[0].allowed,true)
    assert.equal((await db.query('select id from financial_drop_items')).rows.length,0)
    await grant({'/financeiro/pagamento-detalhes':true})
    assert.equal((await db.query('select id from financial_drop_items')).rows.length,1)
    const plan = (await db.query('explain select id from financial_drop_items')).rows.map(row=>row['QUERY PLAN']).join('\n')
    assert.equal((plan.match(/^\s+InitPlan \d+/gm) ?? []).length, 3, 'The screen guard and module permissions are evaluated once per query')
    await grant({'/financeiro/jt/indicadores':true})
    for(const name of ['financial_views','jt_financial_views','mais_envios_closings']) assert.equal((await db.query(`select id from ${name}`)).rows.length,0)
    await assert.rejects(db.query('select cross_scope_write()'),/Sem permissao/)
    await grant({'/financeiro/mais-envios/pagamento-total':true})
    assert.equal((await db.query('select id from mais_envios_closings')).rows.length,1)
    assert.equal((await db.query('select id from financial_views')).rows.length,0)
    assert.equal((await db.query('select id from jt_financial_views')).rows.length,0)
    await assert.rejects(db.query('select cross_scope_write()'),/Sem permissao/)
    await grant({'/cadastros/last-mile':true,'/cadastros/last-mile/novo':true})
    assert.deepEqual((await db.query('select name from drops')).rows.map(r=>r.name),['Driver'])
    await assert.rejects(db.query("update drops set registration_type='drop_off'"),/Sem permissao/)
    await grant({'/cadastros/last-mile':true,'/last-mile-varzea/importar-motoristas':true,'/cadastros/mais-envios':true,'/cadastros/mais-envios/novo':true})
    await assert.rejects(db.query("update drops set name='Changed'"),/nao permite editar/)
    await grant({'/cadastros/pre-cadastros':true})
    await assert.rejects(db.query("update drops set name='Changed'"),/Sem permissao/)
    await db.exec(`reset role; create function record_postal_change() returns void language sql security definer as $$insert into public.route_postal_changes(reason,previous_values,created_by) values('New correction','[]',auth.uid())$$; grant execute on function record_postal_change() to authenticated;`)
    await grant({'/rotas-compartilhadas':true})
    assert.equal((await db.query('select * from route_postal_changes')).rows.length,0)
    await assert.rejects(db.query('select record_postal_change()'),/Sem permissao/)
    await grant({'/rotas-entrega':true})
    assert.equal((await db.query('select * from route_postal_changes')).rows.length,existingPostalHistory?1:0)
    await assert.rejects(db.query("insert into route_postal_changes(reason,previous_values) values('Direct write','[]')"),/permission denied|row-level security/)
    await db.query('select record_postal_change()')
    await account(owner)
    await assert.rejects(db.query("update user_profiles set role='admin' where id=$1",[formerAdmin]),/Somente Fabio/)
    await assert.rejects(db.query("update user_module_permissions set screen_access='{\"/financas\":true}' where user_id=$1",[formerAdmin]),/exclusivos/)
    await assert.rejects(db.query("update user_module_permissions set screen_access='{\"/cadastros/novo\":true}' where user_id=$1",[formerAdmin]),/Conceda a lista/)
    await grant({'/mensagens':true})
    assert.deepEqual((await db.query('select key from email_templates')).rows.map(r=>r.key),['ready-message-test'])
    await db.exec("reset role; select set_config('test.user','',false)")
    await db.exec(migration)
    assert.equal((await db.query('select count(*) from route_postal_changes')).rows[0].count,existingPostalHistory?2:1,'Reapplying must preserve postal audit rows')
    if(existingPostalHistory) assert.deepEqual((await db.query("select previous_values from route_postal_changes where reason='Original correction'")).rows[0].previous_values,oldPostalValues)
    await account(formerAdmin)
    assert.equal((await db.query("select has_screen_access('/mensagens') allowed")).rows[0].allowed,true,'Reapplying must not clear new grants')
    await db.exec(`reset role; update user_profiles set is_active=false where id='${formerAdmin}';`)
    await account(formerAdmin)
    assert.equal((await db.query('select id from email_templates')).rows.length,0)
    await db.exec('reset role')
    assert.equal((await db.query('select title from financial_views')).rows[0].title,'Original')
    assert.equal((await db.query('select amount from financial_periods')).rows[0].amount,'123.45')
    await db.query('update user_module_permissions set financeiro_manage=true,label_reader_access=true where user_id=$1',[other])
    assert.ok((await db.query('select financeiro_manage,label_reader_access,screen_access from user_module_permissions where user_id=$1',[other])).rows.every(row=>!row.financeiro_manage&&!row.label_reader_access&&Object.keys(row.screen_access).length===0))
    await db.query('update user_profiles set is_active=false,login_deleted_at=now() where id=$1',[other])
    await assert.rejects(db.query('update user_profiles set is_active=true where id=$1',[other]),/nao pode ser reativado/)
    const replacement='44444444-4444-4444-8444-444444444444'
    await db.query('insert into auth.users(id,email) values($1,$2)',[replacement,'new-user@example.invalid'])
    await db.query('insert into user_profiles(id,email) values($1,$2)',[replacement,'new-user@example.invalid'])
    await db.query('insert into user_module_permissions(user_id) values($1)',[replacement])
    assert.equal((await db.query('select count(*) from user_profiles where email=$1',['new-user@example.invalid'])).rows[0].count,2)
    assert.deepEqual((await db.query('select screen_access from user_module_permissions where user_id=$1',[replacement])).rows[0].screen_access,{})
  } finally {await db.close()}
})
