import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import * as XLSX from 'xlsx'

const deployment=JSON.parse(await readFile('vercel.json','utf8'))
const route=deployment.rewrites.find(entry=>entry.source==='/api/financial/last-mile')
const destination=new URL(route.destination,'https://local.invalid')
const query=Object.fromEntries(destination.searchParams)
await build({entryPoints:[`${destination.pathname.slice(1)}.ts`],outfile:'tmp/last-mile-tests/mail.cjs',bundle:true,platform:'node',format:'cjs',packages:'external'})
const module = await import(pathToFileURL(`${process.cwd()}/tmp/last-mile-tests/mail.cjs`).href)
const handler = module.default.default ?? module.default

test('Last Mile rewrite reuses an existing function within the Hobby deployment limit',async()=>{
  assert.equal(destination.pathname,'/api/financial/send-closing')
  assert.ok(deployment.rewrites.indexOf(route)<deployment.rewrites.findIndex(entry=>entry.source==='/(.*)'))
  const functions=(await readdir('api',{recursive:true})).filter(file=>/\.(ts|js|py)$/.test(file))
  assert.ok(functions.length<=12,`Deployment has ${functions.length} function entry points; Hobby allows 12`)
  let status
  const res={setHeader(){},status(value){status=value;return this},json(){return this}}
  await handler({method:'GET',query,headers:{}},res)
  assert.equal(status,405)
  await handler({method:'POST',query,headers:{},body:{}},res)
  assert.equal(status,401)
})

test('Last Mile direct mail recalculates PDF, validates access and recipient, and never retries uncertain sends', async () => {
  const originalFetch = globalThis.fetch
  const names = ['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','MAIL_PROVIDER','MAIL_FROM','MAIL_MS_TENANT_ID','MAIL_MS_CLIENT_ID','MAIL_MS_CLIENT_SECRET','MAIL_TEST_RECIPIENT']
  const original = Object.fromEntries(names.map(name => [name,process.env[name]]))
  Object.assign(process.env,{SUPABASE_URL:'https://mail-test.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'local-only',MAIL_PROVIDER:'microsoft365',MAIL_FROM:'sender@example.invalid',MAIL_MS_TENANT_ID:'local',MAIL_MS_CLIENT_ID:'local',MAIL_MS_CLIENT_SECRET:'local'})
  delete process.env.MAIL_TEST_RECIPIENT
  const user='11111111-1111-4111-8111-111111111111',contactId='22222222-2222-4222-8222-222222222222'
  const book=XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
    ['Numero de pedido JMS','Responsavel pela entrega','Codigo entregador','Horario da entrega'],
    ['1','F Ana Teste','001','21/11/2026'],['2','F Ana Teste','001','22/11/2026'],
  ]),'BASE DE DADOS')
  const body={workbook:XLSX.write(book,{type:'base64',bookType:'xlsx'}),driverCode:'001',contactId,expectedEmail:'driver@example.invalid',expectedCents:530,subject:'Fechamento teste',body:'Mensagem de teste',pdf:'forged',email:'forged@example.invalid'}
  let permission=true, screen=true, active=true, providerFails=false, finishFails=false, contactEmail=body.expectedEmail
  const logs=[],deliveries=[]
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input.url??String(input))
    const method=init?.method??input.method??'GET'
    if(url.origin==='https://mail-test.supabase.co'){
      if(url.pathname==='/auth/v1/user')return Response.json({id:user})
      if(url.pathname==='/rest/v1/user_profiles')return Response.json([{role:'operador',is_active:active}])
      if(url.pathname==='/rest/v1/user_module_permissions')return Response.json([{financeiro_view:true,cadastros_view:true,financeiro_manage:permission,screen_access_version:2,screen_access:{'/last-mile-varzea/fechamento-quinzenal':screen&&permission}}])
      if(url.pathname==='/rest/v1/drops')return Response.json([{id:contactId,email:contactEmail,registration_type:'last_mile',is_active:true}])
      assert.equal(url.pathname,'/rest/v1/last_mile_closing_mail')
      if(method==='POST'){
        if(logs.length)return Response.json({code:'23505'},{status:409})
        logs.push({id:crypto.randomUUID(),status:'enviando',...JSON.parse(init.body)})
        return Response.json(logs[0],{status:201})
      }
      if(method==='PATCH'){
        if(finishFails)return Response.json({message:'Synthetic failure'},{status:503})
        Object.assign(logs[0],JSON.parse(init.body));return new Response(null,{status:204})
      }
      return Response.json(logs)
    }
    if(url.origin==='https://login.microsoftonline.com')return Response.json({access_token:'local-only'})
    assert.equal(url.origin,'https://graph.microsoft.com')
    if(providerFails)return Response.json({error:'Synthetic failure'},{status:503})
    deliveries.push(JSON.parse(init.body).message)
    return new Response(null,{status:202})
  }
  const invoke=async(patch={},auth=true)=>{
    let status,payload
    const res={setHeader(){},status(value){status=value;return this},json(value){payload=value;return this}}
    await handler({method:'POST',query,headers:auth?{authorization:'Bearer local'}:{},body:{...body,...patch}},res)
    return {status,payload}
  }
  try {
    assert.equal((await invoke({},false)).status,401)
    active=false;assert.equal((await invoke()).status,403);active=true
    permission=false;assert.equal((await invoke()).status,403);permission=true
    screen=false;assert.equal((await invoke()).status,403);screen=true
    assert.equal((await invoke({expectedCents:531})).status,409)
    assert.equal((await invoke({driverCode:'missing'})).status,409)
    assert.equal((await invoke({subject:'bad\r\nBcc: forged@example.invalid'})).status,400)
    contactEmail='changed@example.invalid';assert.equal((await invoke()).status,409);contactEmail=body.expectedEmail
    process.env.MAIL_TEST_RECIPIENT='other@example.invalid';assert.equal((await invoke()).status,403);delete process.env.MAIL_TEST_RECIPIENT
    assert.equal(logs.length,0);assert.equal(deliveries.length,0)
    const results=await Promise.all([invoke(),invoke()])
    assert.ok(results.every(result=>[200,409].includes(result.status)))
    assert.equal(deliveries.length,1)
    assert.equal(logs[0].total_cents,530)
    assert.equal(logs[0].period_key,'2026-11-2')
    assert.equal(deliveries[0].toRecipients[0].emailAddress.address,body.expectedEmail)
    assert.equal(Buffer.from(deliveries[0].attachments[0].contentBytes,'base64').subarray(0,5).toString(),'%PDF-')
    assert.equal((await invoke()).payload.duplicate,true)
    logs.length=0;providerFails=true
    assert.equal((await invoke()).status,502)
    assert.equal((await invoke()).status,409)
    logs.length=0;providerFails=false;finishFails=true
    assert.equal((await invoke()).status,202)
    assert.equal((await invoke()).status,409)
  } finally {
    globalThis.fetch=originalFetch
    for(const name of names)if(original[name]===undefined)delete process.env[name];else process.env[name]=original[name]
  }
})

test('mail database blocks browser writes, duplicates and changed recipients; migrations preserve old grants and driver data',async()=>{
  const db=new PGlite()
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$select current_setting('test.user',true)::uuid$$;
      grant usage on schema public,auth to authenticated,service_role;
      create table user_profiles(id uuid primary key,role text,is_active boolean);
      create table user_module_permissions(user_id uuid primary key,financeiro_view boolean,cadastros_view boolean);
      create table drops(id uuid primary key,email text,is_active boolean,registration_type text,weekly_package_value numeric);
      grant select on user_profiles,user_module_permissions to authenticated;
      insert into auth.users values('11111111-1111-4111-8111-111111111111');
      insert into user_profiles values('11111111-1111-4111-8111-111111111111','operador',true);
      insert into user_module_permissions values('11111111-1111-4111-8111-111111111111',true,true);
      insert into drops values('22222222-2222-4222-8222-222222222222','driver@example.invalid',true,'last_mile',2.4);`)
    for(const file of ['20261216090000_last_mile_driver_fields.sql','20261216091000_screen_access.sql','20261216092000_last_mile_closing_mail.sql']){
      const migration=await readFile(`supabase/migrations/${file}`,'utf8')
      await db.exec(migration);await db.exec(migration)
    }
    assert.deepEqual((await db.query('select financeiro_view,cadastros_view,screen_access from user_module_permissions')).rows,[{financeiro_view:true,cadastros_view:true,screen_access:{}}])
    await db.exec(`update drops set cnh_issued_at='2020-01-02',cnh_registration='000123',bank_name='Banco teste',bank_branch='0001',bank_account='000123-4'`)
    assert.equal((await db.query('select weekly_package_value,bank_branch from drops')).rows[0].bank_branch,'0001')
    const insert=`insert into last_mile_closing_mail(period_key,driver_code,drop_id,recipient,workbook_hash,driver_snapshot,subject,body,total_cents,requested_by) values('2026-11-2','001','22222222-2222-4222-8222-222222222222','driver@example.invalid','hash','{}','Assunto','Mensagem',530,'11111111-1111-4111-8111-111111111111')`
    await db.exec(insert)
    await assert.rejects(db.exec(insert),/duplicate key/)
    await db.exec(`select set_config('test.user','11111111-1111-4111-8111-111111111111',false);set role authenticated`)
    assert.equal((await db.query('select * from last_mile_closing_mail')).rows.length,1)
    await assert.rejects(db.exec(insert),/permission denied/)
    await db.exec(`reset role;update user_module_permissions set screen_access='{"/last-mile-varzea/fechamento-quinzenal":false}';set role authenticated`)
    assert.equal((await db.query('select * from last_mile_closing_mail')).rows.length,0)
    await db.exec(`reset role;delete from last_mile_closing_mail;update drops set email='changed@example.invalid'`)
    await assert.rejects(db.exec(insert),/Cadastro alterado/)
  }finally{await db.close()}
})
