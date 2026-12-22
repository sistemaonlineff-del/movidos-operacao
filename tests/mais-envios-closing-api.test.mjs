import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { createHash } from 'node:crypto'

await build({entryPoints:['api/financial/mais-envios.ts'],outfile:'tmp/mais-envios-tests/api.cjs',bundle:true,platform:'node',format:'cjs',packages:'external'})
const module=await import(pathToFileURL(`${process.cwd()}/tmp/mais-envios-tests/api.cjs`).href)
const handler=module.default.default??module.default
await build({entryPoints:['src/maisEnviosReport.ts'],outfile:'tmp/mais-envios-tests/review-report.cjs',bundle:true,platform:'node',format:'cjs',packages:'external'})
const {createMaisEnviosPdf}=await import(pathToFileURL(`${process.cwd()}/tmp/mais-envios-tests/review-report.cjs`).href)

test('Reversa appears as a separate PDF section and adds to the marketplace total', async () => {
  const rows = [
    { kind: 'marketplace', period: 'Teste', smart: 'Smart A', code: 'AB123456789BR', values: ['1', '', '', '', 'Smart A', 'AB123456789BR', 'Loja'], validity: 'valid', valueCents: 0 },
    { kind: 'marketplace', category: 'reversa', period: 'Teste', smart: 'Smart A', code: 'AP123456789', values: ['2', '', '', '', 'Smart A', 'AP123456789', 'Reversa'], validity: 'valid', valueCents: 0 },
  ]
  const bytes = createMaisEnviosPdf({ period: 'Teste', rows }, 'Smart A').output('arraybuffer')
  const loading = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true })
  try {
    const pdf = await loading.promise
    const text = (await (await pdf.getPage(1)).getTextContent()).items.map(item => item.str).join(' ')
    assert.match(text, /2\s+pacotes x 0,50 =\s+R\$\s*1,00/)
    assert.match(text, /OBJETOS MARKETPLACE.*AB123456789BR.*REVERSA.*AP123456789/)
  } finally { await loading.destroy() }
})

test('review PDF compression keeps all pages and text while fitting the mail attachment budget',async()=>{
  const closing={period:'Novembro/2026',rows:Array.from({length:1200},(_,index)=>({
    id:String(index),kind:'marketplace',period:'Novembro/2026',smart:'Smart revisao com muitos pacotes',code:`AB${100000000+index}BR`,createdAt:'2026-11-01',valueCents:0,validity:'valid',
    values:[String(index),'Cliente ficticio para conferencia','0011','cliente@example.invalid','Smart revisao com muitos pacotes',`AB${100000000+index}BR`,'Marketplace','2026-11-01'],
  }))}
  const plain=createMaisEnviosPdf(closing,'Smart revisao com muitos pacotes').output('arraybuffer')
  const compressed=createMaisEnviosPdf(closing,'Smart revisao com muitos pacotes',true).output('arraybuffer')
  assert.ok(plain.byteLength>2000000,`Uncompressed fixture must exceed the real limit: ${plain.byteLength}`)
  assert.ok(compressed.byteLength<2000000,`Compressed PDF exceeds mail budget: ${compressed.byteLength}`)
  const taskA=getDocument({data:new Uint8Array(plain),useSystemFonts:true}),taskB=getDocument({data:new Uint8Array(compressed),useSystemFonts:true})
  const a=await taskA.promise,b=await taskB.promise
  try{
    assert.equal(a.numPages,b.numPages)
    for(let i=1;i<=a.numPages;i++){
      const text=async doc=>(await(await doc.getPage(i)).getTextContent()).items.map(item=>item.str).join(' ')
      assert.equal(await text(a),await text(b))
    }
  }finally{await taskA.destroy();await taskB.destroy()}
})

test('administrative review sends actual PDFs and an explicitly non-bank draft without modifying client recipients',async()=>{
  const originalFetch=globalThis.fetch,originalEnv={...process.env}
  Object.assign(process.env,{SUPABASE_URL:'https://review.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'local',MAIL_PROVIDER:'microsoft365',MAIL_FROM:'sender@example.invalid',MAIL_MS_TENANT_ID:'local',MAIL_MS_CLIENT_ID:'local',MAIL_MS_CLIENT_SECRET:'local'})
  Object.assign(process.env,{MAIS_ENVIOS_RECEIVING_CNPJ:'12.345.678/0001-95',MAIS_ENVIOS_RECEIVING_HOLDER:'Beneficiario de teste'})
  delete process.env.MAIL_TEST_RECIPIENT
  const closingId='22222222-2222-4222-8222-222222222222'
  const market=(smart,code)=>({id:crypto.randomUUID(),kind:'marketplace',period:'Novembro/2026',values:['001','Cliente ficticio','','',smart,code,'Loja','2026-11-01'],originalCode:code,code,smart,createdAt:'2026-11-01',valueCents:0,validity:'valid',manual:null})
  const closing={id:closingId,period:'Novembro/2026',subject:'Original',body:'Original',rows:[
    market('Smart A','AB123456789BR'),market('Smart A','AB123456788BR'),market('Smart B','AB123456787BR'),
    {...market('Smart C','P1'),kind:'posting',valueCents:10000,values:['P1','Entregue','Origem','Destino','2026-11-01','2026-11-01','1','Servico','100,00']},
  ],contacts:['Smart A','Smart B','Smart C'].map(smart=>({smart,email:'',responsible:'',registrationId:null}))}
  const before=structuredClone(closing),logs=[],deliveries=[]
  const reviewerId='33333333-3333-4333-8333-333333333333'
  let reviewer={email:'reviewer@example.invalid',role:'admin',is_active:true}
  let role='admin',active=true,failProvider=false,failFinish=false,failRead=false
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input.url??String(input)),method=init?.method??input.method??'GET'
    const body=init?.body&&typeof init.body==='string'?JSON.parse(init.body):null
    if(url.origin==='https://review.supabase.co'){
      if(url.pathname==='/auth/v1/user')return Response.json({id:'11111111-1111-4111-8111-111111111111',email:'fabioaf9@gmail.com'})
      if(url.pathname==='/rest/v1/user_profiles')return Response.json(url.searchParams.get('id')===`eq.${reviewerId}`?[reviewer]:url.searchParams.get('id')==='eq.11111111-1111-4111-8111-111111111111'?[{role,is_active:active}]:[])
      if(url.pathname==='/rest/v1/user_module_permissions')return Response.json([{financeiro_manage:true}])
      if(url.pathname==='/rest/v1/mais_envios_closings')return Response.json([closing])
      if(url.pathname==='/rest/v1/mais_envios_cnab_links')return Response.json([{smart_key:'smart a',registration_id:'a'}])
      if(url.pathname==='/rest/v1/mais_envios_registrations'){
        if(failRead)return Response.json({message:'synthetic failure'},{status:503})
        return Response.json([{id:'a',smart:'PDV com nome diferente',cnpj:null,pix_key:'52998224725',pix_key_type:'CPF',pix_holder_name:'Titular ficticio',pix_holder_document:'52998224725'}])
      }
      assert.equal(url.pathname,'/rest/v1/email_logs','Review must not modify closing/client send/recipient tables')
      if(method==='POST'){
        if(logs.some(log=>log.delivery_key===body.delivery_key))return Response.json({code:'23505'},{status:409})
        logs.push({id:crypto.randomUUID(),...body});return Response.json(logs.at(-1),{status:201})
      }
      if(method==='PATCH'){
        if(failFinish)return Response.json({message:'synthetic failure'},{status:503})
        Object.assign(logs.find(log=>`eq.${log.id}`===url.searchParams.get('id')),body)
        return new Response(null,{status:204})
      }
      return Response.json(logs.filter(log=>`eq.${log.delivery_key}`===url.searchParams.get('delivery_key')))
    }
    if(url.origin==='https://login.microsoftonline.com')return Response.json({access_token:'local'})
    assert.equal(url.origin,'https://graph.microsoft.com')
    if(failProvider)return Response.json({error:'synthetic failure'},{status:503})
    deliveries.push(body.message);return new Response(null,{status:202})
  }
  const invoke=async(patch={})=>{
    let status,payload
    await handler({method:'POST',headers:{authorization:'Bearer local'},body:{closingId,mode:'review',confirmReview:true,email:'forged@example.invalid',pdf:'forged',...patch}},{
      setHeader(){},status(value){status=value;return this},json(value){payload=value;return this},
    })
    return{status,payload}
  }
  try{
    role='operador';assert.equal((await invoke()).status,403);role='admin'
    assert.deepEqual(await invoke({mode:'collection-pix'}), {status:200,payload:{cnpj:'12.345.678/0001-95',holder:'Beneficiario de teste'}})
    active=false;assert.equal((await invoke({mode:'collection-pix'})).status,403);active=true
    active=false;assert.equal((await invoke()).status,403);active=true
    assert.equal((await invoke({confirmReview:false})).status,400)
    assert.equal((await invoke({mode:'other'})).status,400)
    assert.equal((await invoke({sampleSmart:''})).status,400)
    assert.equal((await invoke({sampleSmart:'Unknown Smart'})).status,400)
    assert.equal((await invoke({sampleSmart:'Smart C'})).status,400)
    assert.equal((await invoke({reviewerId:'not-an-id'})).status,400)
    assert.equal((await invoke({reviewerId:'44444444-4444-4444-8444-444444444444'})).status,403)
    reviewer.is_active=false;assert.equal((await invoke({reviewerId})).status,403);reviewer.is_active=true
    reviewer.role='operador';assert.equal((await invoke({reviewerId})).status,403);reviewer.role='admin'
    reviewer.email='invalid';assert.equal((await invoke({reviewerId})).status,403);reviewer.email='reviewer@example.invalid'
    failRead=true;assert.equal((await invoke()).status,503);failRead=false
    process.env.MAIL_TEST_RECIPIENT='other@example.invalid';assert.equal((await invoke()).status,403);delete process.env.MAIL_TEST_RECIPIENT
    process.env.MAIL_TEST_RECIPIENT='fabioaf9@gmail.com';assert.equal((await invoke({reviewerId})).status,403);delete process.env.MAIL_TEST_RECIPIENT
    assert.equal(logs.length,0);assert.equal(deliveries.length,0)
    const attempts=await Promise.all([invoke(),invoke()])
    assert.ok(attempts.every(result=>[200,409].includes(result.status)))
    assert.equal(deliveries.length,1);assert.equal(logs.length,1)
    const historicalRows=[
      {smart:'Smart A',cents:100,beneficiary:{key:'52998224725',type:'CPF',holder:'PDV com nome diferente',document:''},source:'Pix do cadastro Mais Envios'},
      {smart:'Smart B',cents:50,beneficiary:{key:'',type:'',holder:'',document:''},source:'Smart sem cadastro vinculado com CNPJ'},
    ]
    assert.equal(logs[0].delivery_key,createHash('sha256').update(JSON.stringify(['mais-envios-review-v1',closing.id,'fabioaf9@gmail.com',closing.rows,historicalRows])).digest('hex'),'Registration metadata must not invalidate historical send reservations')
    const sent=deliveries[0]
    assert.equal(sent.toRecipients[0].emailAddress.address,'fabioaf9@gmail.com')
    assert.equal(sent.attachments.length,4)
    for(let index=0;index<3;index++){
      const bytes=Buffer.from(sent.attachments[index].contentBytes,'base64')
      assert.equal(bytes.subarray(0,5).toString(),'%PDF-')
      const loading=getDocument({data:new Uint8Array(bytes),useSystemFonts:true})
      const pdf=await loading.promise
      try {
        const text=(await(await pdf.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ')
        assert.ok(text.includes(`Smart ${'ABC'[index]}`))
        assert.equal(text.includes('PIX para pagamento: 12.345.678/0001-95'), index===2)
        assert.equal(text.includes('Beneficiario de teste'), index===2)
      }
      finally { await loading.destroy() }
    }
    const attachment=sent.attachments[3]
    assert.equal(attachment.name,'RASCUNHO_CNAB_NAO_IMPORTAR_NO_BANCO.txt')
    const draft=Buffer.from(attachment.contentBytes,'base64').toString('utf8')
    assert.ok(draft.startsWith('RASCUNHO CNAB - NAO IMPORTAR NO BANCO'))
    assert.ok(draft.includes('Smart A'));assert.ok(draft.includes('Smart B'));assert.ok(!draft.includes('Smart C'))
    const records=draft.split('\r\n').slice(draft.split('\r\n').findIndex(line=>line.startsWith('--- REGISTROS'))+1,-1)
    assert.equal(records.length,8);assert.ok(records.every(line=>line.length===240))
    assert.equal(records[2].slice(93,101),' '.repeat(8));assert.equal(records[4].slice(93,101),' '.repeat(8))
    assert.equal(records[3].slice(127,226).trim(),'','A missing company CNPJ must not emit a payable beneficiary')
    assert.equal(records[5].slice(127,226),' '.repeat(99));assert.equal(records[5].slice(14,32),' '.repeat(18))
    assert.equal(Number(records[6].slice(29,47)),150)
    assert.equal((await invoke()).payload.duplicate,true);assert.equal(deliveries.length,1)
    const sample={sampleSmart:'Smart B'}
    assert.equal((await invoke(sample)).status,200)
    assert.equal(deliveries.length,2)
    assert.equal(deliveries[1].toRecipients[0].emailAddress.address,'fabioaf9@gmail.com')
    const sampleResult=await invoke({...sample,reviewerId})
    assert.equal(sampleResult.status,200);assert.equal(sampleResult.payload.pdfs,1)
    assert.equal(deliveries.length,3)
    assert.equal(deliveries[2].toRecipients[0].emailAddress.address,reviewer.email)
    assert.match(deliveries[2].subject,/AMOSTRA REAL/)
    assert.equal(deliveries[2].attachments.length,2)
    const sampleDraft=Buffer.from(deliveries[2].attachments[1].contentBytes,'base64').toString('utf8')
    assert.ok(sampleDraft.includes('Smart B'));assert.ok(!sampleDraft.includes('Smart A'));assert.ok(!sampleDraft.includes('Smart C'))
    const pdfTask=getDocument({data:new Uint8Array(Buffer.from(deliveries[2].attachments[0].contentBytes,'base64')),useSystemFonts:true})
    try{
      const pdf=await pdfTask.promise
      const text=(await(await pdf.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ')
      assert.ok(text.includes('Smart B'));assert.ok(!text.includes('Smart A'))
    }finally{await pdfTask.destroy()}
    assert.equal((await invoke({...sample,reviewerId})).payload.duplicate,true);assert.equal(deliveries.length,3)
    reviewer.email='REVIEWER@example.invalid'
    assert.equal((await invoke({...sample,reviewerId})).payload.duplicate,true);assert.equal(deliveries.length,3)
    assert.equal((await invoke(sample)).payload.duplicate,true);assert.equal(deliveries.length,3)
    const edited={...sample,reviewerId,subject:'Modelo editado de novembro',body:'Texto revisado para os clientes.'}
    assert.equal((await invoke(edited)).status,200)
    assert.equal(deliveries.length,4)
    assert.equal(deliveries.at(-1).subject,'AMOSTRA REAL - Modelo editado de novembro')
    assert.ok(deliveries.at(-1).body.content.includes(edited.body))
    assert.equal((await invoke(edited)).payload.duplicate,true);assert.equal(deliveries.length,4)
    assert.equal((await invoke({...edited,body:'Outra versao para testar.'})).status,200)
    assert.equal(deliveries.length,5)
    assert.deepEqual(closing,before)
    closing.quantity_revision=2
    closing.quantity_adjustments=[
      {smart_key:'smart a',packages:81,reason:'Conferencia Smart A',revision:1},
      {smart_key:'smart b',packages:81,reason:'Conferencia Smart B',revision:2},
    ]
    assert.equal((await invoke({...sample,reviewerId})).payload.duplicate,false)
    assert.equal(deliveries.length,6)
    assert.equal((await invoke({...sample,reviewerId})).payload.duplicate,true)
    closing.quantity_revision=3;closing.quantity_adjustments[1]={...closing.quantity_adjustments[1],packages:82,revision:3}
    assert.equal((await invoke({...sample,reviewerId})).payload.duplicate,false)
    closing.quantity_revision=4;closing.quantity_adjustments[1]={...closing.quantity_adjustments[1],packages:81,revision:4}
    assert.equal((await invoke({...sample,reviewerId})).payload.duplicate,false)
    assert.equal(deliveries.length,8)
    delete closing.quantity_revision;delete closing.quantity_adjustments
    logs.length=0;failProvider=true
    assert.equal((await invoke()).status,502);assert.equal((await invoke()).status,409)
    logs.length=0;failProvider=false;failFinish=true
    assert.equal((await invoke()).status,202);assert.equal((await invoke()).status,409)
  }finally{
    globalThis.fetch=originalFetch
    for(const name of Object.keys(process.env))if(!(name in originalEnv))delete process.env[name]
    Object.assign(process.env,originalEnv)
  }
})

test('Mais Envios mail authenticates, uses immutable saved contact/PDF, restricts test recipients and reserves at most once',async()=>{
  const originalFetch=globalThis.fetch
  const names=['SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY','MAIL_PROVIDER','MAIL_FROM','MAIL_MS_TENANT_ID','MAIL_MS_CLIENT_ID','MAIL_MS_CLIENT_SECRET','MAIL_TEST_RECIPIENT']
  const original=Object.fromEntries(names.map(name=>[name,process.env[name]]))
  Object.assign(process.env,{SUPABASE_URL:'https://synthetic.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'synthetic-local-only',MAIL_PROVIDER:'microsoft365',MAIL_FROM:'remetente@example.invalid',MAIL_MS_TENANT_ID:'synthetic',MAIL_MS_CLIENT_ID:'local-only',MAIL_MS_CLIENT_SECRET:'local-only'})
  delete process.env.MAIL_TEST_RECIPIENT
  const user='11111111-1111-4111-8111-111111111111',closingId='22222222-2222-4222-8222-222222222222'
  const closing={id:closingId,period:'Outubro',subject:'Fechamento sintetico',body:'Mensagem sintetica',rows:[{id:crypto.randomUUID(),kind:'marketplace',period:'Outubro',values:['001','Pessoa','000','pessoa@example.invalid','Smart A','AB123456789BR','Loja','2026-10-01'],originalCode:'AB123456789BR',code:'AB123456789BR',smart:'Smart A',createdAt:'2026-10-01',valueCents:0,validity:'valid',manual:null}],contacts:[{smart:'Smart A',email:'destino@example.invalid',responsible:'Pessoa sintetica',registrationId:null}]}
  let active=true,manage=true,screen=true,detailsScreen=false,failProvider=false,failFinish=false,recipient='corrigido@example.invalid',race=false,reserveError=null
  const logs=[],deliveries=[],requests=[]
  globalThis.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input.url??String(input))
    const method=init?.method??input.method??'GET',body=init?.body?JSON.parse(typeof init.body==='string'?init.body:'null'):null
    requests.push(url.pathname)
    if(url.origin==='https://synthetic.supabase.co'){
      if(url.pathname==='/auth/v1/user')return Response.json({id:user,email:'admin@example.invalid'})
      if(url.pathname==='/rest/v1/user_profiles')return Response.json([{role:'operador',is_active:active}])
      if(url.pathname==='/rest/v1/user_module_permissions')return Response.json([{financeiro_manage:manage,screen_access_version:2,screen_access:{'/financeiro/mais-envios/pagamento-total':screen&&manage,'/financeiro/mais-envios/pagamento-detalhes':detailsScreen&&manage}}])
      if(url.pathname==='/rest/v1/mais_envios_closings')return Response.json([closing])
      if(url.pathname==='/rest/v1/mais_envios_mail_recipients')return Response.json([{recipient}])
      assert.equal(url.pathname,'/rest/v1/mais_envios_closing_mail')
      if(method==='POST'){
        if(race)return Response.json({code:'40001'},{status:500})
        if(reserveError)return Response.json({code:reserveError},{status:400})
        if(logs.some(log=>log.quantity_revision===body.quantity_revision))return Response.json({code:'23505'},{status:409})
        logs.push({id:crypto.randomUUID(),...body});return Response.json(logs.at(-1),{status:201})
      }
      if(method==='PATCH'){
        if(failFinish)return Response.json({message:'local failure'},{status:503})
        Object.assign(logs.find(log=>`eq.${log.id}`===url.searchParams.get('id')),body);return new Response(null,{status:204})
      }
      return Response.json(logs.filter(log=>`eq.${log.quantity_revision}`===url.searchParams.get('quantity_revision')))
    }
    if(url.origin==='https://login.microsoftonline.com')return Response.json({access_token:'synthetic-only'})
    assert.equal(url.origin,'https://graph.microsoft.com')
    if(failProvider)return Response.json({error:'local failure'},{status:503})
    deliveries.push(body.message)
    return new Response(null,{status:202})
  }
  const invoke=async(auth=true,expectedRecipient=recipient,patch={})=>{
    let status,payload
    const res={setHeader(){},status(value){status=value;return this},json(value){payload=value;return this}}
    await handler({method:'POST',headers:auth?{authorization:'Bearer synthetic'}:{},body:{closingId,smart:'smart a',expectedRecipient,email:'attacker@example.invalid',pdf:'forged',...patch}},res)
    return{status,payload}
  }
  try{
    assert.equal((await invoke(false)).status,401);assert.equal(requests.length,0)
    active=false;assert.equal((await invoke()).status,403)
    active=true;manage=false;assert.equal((await invoke()).status,403)
    manage=true;screen=false;assert.equal((await invoke()).status,403);screen=true
    manage=true;process.env.MAIL_TEST_RECIPIENT='other@example.invalid';assert.equal((await invoke()).status,403);assert.equal(logs.length,0)
    delete process.env.MAIL_TEST_RECIPIENT
    const before=structuredClone(closing)
    for(const patch of [{subject:''},{subject:'x'.repeat(201)},{subject:'Injecao\r\nBcc: forged@example.invalid'},{subject:42},{body:null},{body:''},{body:'x'.repeat(30001)}]) assert.equal((await invoke(true,recipient,patch)).status,400)
    assert.equal((await invoke(true,recipient,{mode:'verify'})).status,403)
    screen=false;detailsScreen=true
    const config=await invoke(true,recipient,{mode:'configuration'})
    assert.equal(config.status,200);assert.equal(config.payload.configured,true)
    assert.equal(config.payload.from,'remetente@example.invalid')
    assert.equal(config.payload.testRecipient,null)
    screen=true;detailsScreen=false
    assert.equal((await invoke(true,'destino@example.invalid')).status,409)
    race=true;assert.equal((await invoke()).status,409);race=false
    reserveError='PGRST204'
    const missingSql=await invoke()
    assert.equal(missingSql.status,503);assert.match(missingSql.payload.error,/20261216120000_mais_envios_mail_content.sql/)
    reserveError=null
    assert.equal(deliveries.length,0);assert.equal(logs.length,0)
    const edited={subject:'Assunto editado apos confirmar',body:'Mensagem editada, sem mudar o financeiro.'}
    const attempts=await Promise.all([invoke(true,recipient,edited),invoke(true,recipient,edited)])
    assert.ok(attempts.every(attempt=>[200,409].includes(attempt.status)))
    assert.equal(deliveries.length,1);assert.equal(logs.length,1)
    assert.equal(deliveries[0].toRecipients[0].emailAddress.address,recipient)
    assert.equal(deliveries[0].subject,edited.subject);assert.equal(deliveries[0].body.content,edited.body)
    assert.equal(logs[0].subject,edited.subject);assert.equal(logs[0].body,edited.body)
    assert.deepEqual(closing,before)
    assert.ok(Buffer.from(deliveries[0].attachments[0].contentBytes,'base64').subarray(0,5).equals(Buffer.from('%PDF-')))
    assert.equal((await invoke()).payload.duplicate,true);assert.equal(deliveries.length,1)
    closing.quantity_revision=1
    closing.quantity_adjustments=[{smart_key:'smart a',packages:81,reason:'Conferencia dos comprovantes',revision:1}]
    const stale=await invoke()
    assert.equal(stale.status,409);assert.equal(stale.payload.status,'not_sent')
    assert.equal(deliveries.length,1);assert.equal(logs.length,1)
    const corrected={expectedQuantityRevision:1}
    assert.equal((await invoke(true,recipient,corrected)).payload.duplicate,false)
    assert.equal(deliveries.length,2);assert.deepEqual(logs.map(log=>log.quantity_revision),[0,1])
    assert.ok(logs.every(log=>log.status==='aceito'))
    assert.equal((await invoke(true,recipient,corrected)).payload.duplicate,true)
    assert.equal(deliveries.length,2)
    const loading=getDocument({data:new Uint8Array(Buffer.from(deliveries[1].attachments[0].contentBytes,'base64')),useSystemFonts:true})
    try {
      const pdf=await loading.promise
      const text=(await(await pdf.getPage(1)).getTextContent()).items.map(item=>item.str).join(' ')
      assert.match(text,/81/);assert.match(text,/40,50/);assert.match(text,/Conferencia dos comprovantes/)
    }finally{await loading.destroy()}
    assert.deepEqual(closing.rows,before.rows)
    delete closing.quantity_revision;delete closing.quantity_adjustments;deliveries.length=1
    logs.length=0;failProvider=true
    assert.equal((await invoke()).status,502);assert.equal(logs[0].status,'incerto')
    assert.equal(logs[0].subject,closing.subject);assert.equal(logs[0].body,closing.body)
    assert.equal((await invoke()).status,409);assert.equal(deliveries.length,1)
    logs.length=0;failProvider=false;failFinish=true
    assert.equal((await invoke()).status,202)
    assert.equal((await invoke()).status,409)
  }finally{
    globalThis.fetch=originalFetch
    for(const name of names)if(original[name]===undefined)delete process.env[name];else process.env[name]=original[name]
  }
})