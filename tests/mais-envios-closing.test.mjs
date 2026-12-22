import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const compiled=buildSync({entryPoints:['src/maisEnviosClosing.ts'],bundle:true,platform:'node',format:'esm',write:false})
const domain=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`)
const cnabBuild=buildSync({entryPoints:['src/maisEnviosCnab.ts'],bundle:true,platform:'node',format:'esm',write:false})
const cnab=await import(`data:text/javascript;base64,${Buffer.from(cnabBuild.outputFiles[0].text).toString('base64')}`)

test('Smart CNAB refuses incomplete, conflicting or inactive payees and keeps only agreed account data',()=>{
  const docs=['11222333000181','11444777000161','04252011000110']
  const targets=docs.map((cnpj,index)=>({smart:`Smart ${index}`,cents:414,cnpj,ambiguous:false,registration:{id:`company-${index}`,smart:`Smart ${index}`,cnpj}}))
  const drop={pix_key:'11.222.333/0001-81',pix_key_type:'CNPJ',cpf:'52998224725',pix_holder_name:'Titular fictício',is_active:true}
  const rows=cnab.prepareSmartCnab(targets,[
    {...drop,cnpj:docs[0]},
    {...drop,cnpj:docs[0],pix_key:'11222333000181'},
    {...drop,cnpj:docs[1]},
    {...drop,cnpj:docs[1],pix_key:'other@example.invalid'},
    {...drop,cnpj:docs[2],is_active:false},
  ])
  assert.equal(cnab.beneficiaryIssue(rows[0].beneficiary),'')
  assert.match(rows[1].source,/divergentes/)
  assert.match(rows[2].source,/desativado/)
  assert.throws(()=>cnab.smartCnabPayments(rows,'2026-12-17'),/lote completo/)
  assert.throws(()=>cnab.smartCnabPayments(rows.slice(0,1),'2026-02-31'),/data/)
  assert.deepEqual(cnab.smartCnabPayments(rows.slice(0,1),'2026-12-17').map(({value,pixType,pix})=>[value,pixType,pix]),[[4.14,'03','11222333000181']])
  const [email]=cnab.prepareSmartCnab(targets,[{...drop,cnpj:docs[0],pix_key:'pix@example.invalid',pix_key_type:null}])
  assert.equal(email.beneficiary.document,docs[0])
  assert.equal(cnab.smartCnabRowIssue(email),'')
  const phone = { ...rows[0], beneficiary: { ...rows[0].beneficiary, type: 'Telefone', key: '(11) 99999-0000' } }
  const [payment] = cnab.smartCnabPayments([phone],'2026-12-17')
  assert.equal(payment.pixType,'01')
  assert.equal(payment.pix,'+5511999990000')
  assert.equal(payment.document,docs[0])
  assert.throws(()=>cnab.smartCnabPayments([{...phone,beneficiary:{...phone.beneficiary,document:'52998224725'}}],'2026-12-17'),/lote completo/)
})

test('key-only Pix derives the company and separates saving a key from bank eligibility',()=>{
  const company={id:'company',smart:'Empresa contratada',cnpj:'11222333000181'}
  for(const key of ['pix@example.invalid','(11) 99999-0000','11999990000','11.222.333/0001-81','b3e2bb13-71fc-4f02-a77c-776d6626b941']) {
    const result=cnab.companySmartPix({...company,pix_key:key,pix_holder_name:'Ignorar titular antigo',pix_holder_document:'52998224725'})
    assert.equal(result.issue,undefined,key);assert.equal(result.bankIssue,'',key)
    assert.equal(result.values.pix_holder_name,company.smart)
    assert.equal(result.values.pix_holder_document,company.cnpj)
  }
  const pending=cnab.companySmartPix({...company,cnpj:'11222333000182',pix_key:'11999990000'})
  assert.equal(pending.issue,undefined);assert.match(pending.bankIssue,/Corrija o CNPJ/)
  const [row]=cnab.prepareSmartCnab([{smart:company.smart,cents:100,cnpj:'11222333000182',ambiguous:false,registration:{...company,cnpj:'11222333000182',...pending.values}}],[])
  assert.throws(()=>cnab.smartCnabPayments([row],'2026-12-17'),/lote completo/)
  assert.match(cnab.companySmartPix({...company,pix_key:'529.982.247-25'}).bankIssue,/difere do CNPJ/)
})

test('Mais Envios code rules match VBA M_Inserir_Fechamento instead of the audio transcription',()=>{
  for(const code of ['AB123456789BR','ab123456789br','0123456789','01234567890'])assert.equal(domain.maisEnviosCodeValidity(code),'valid',code)
  for(const code of ['01234-567','01234567','BR1234567890123','br123456789012A'])assert.equal(domain.maisEnviosCodeValidity(code),'invalid',code)
  for(const code of ['12345','','123456789','BR1234','unknown'])assert.equal(domain.maisEnviosCodeValidity(code),'pending',code)
  assert.equal(domain.maisEnviosPostingValidity(' Entregue '),'valid')
  assert.equal(domain.maisEnviosPostingValidity('ETIQUETA EXPIRADA'),'invalid')
  assert.equal(domain.maisEnviosPostingValidity('Em transito'),'pending')
})

test('explicit CNAB link uses existing Pix despite different PDV and closing names without guessing the holder',()=>{
  const smart='LICENCA SMART CLIENTE DE CARVAL\u041d\u041e 186'
  const registration={id:'registered-pdv',smart:'PDV SMART MAIS ENVIO 186 ABC',responsavel:'Cliente de Carvalho',cnpj:'11222333000181',
    pix_key:'(11) 99999-0000',pix_key_type:'Telefone',pix_holder_name:'Titular autorizado',pix_holder_document:'52998224725'}
  const closing={id:'closing',period:'Novembro',contacts:[{smart,registrationId:null}],
    rows:[{kind:'marketplace',smart,period:'Novembro',validity:'valid',valueCents:0}]}
  const original=structuredClone(closing),originalRegistration=structuredClone(registration)
  const unlinked=cnab.prepareSmartCnab(cnab.cnabTargets(closing,[registration]),[])
  assert.equal(unlinked[0].beneficiary.key,'')
  const links=[{smart_key:domain.maisEnviosSmartKey(smart),registration_id:registration.id}]
  const linked=cnab.prepareSmartCnab(cnab.cnabTargets(closing,[registration],links),[])
  assert.equal(linked[0].registrationId,registration.id)
  assert.equal(linked[0].linkRegistrationId,registration.id)
  assert.equal(cnab.beneficiaryIssue(linked[0].beneficiary),'')
  assert.deepEqual(cnab.smartCnabPayments(linked,'2026-12-17').map(({value,pix,pixType})=>({value,pix,pixType})),
    [{value:0.50,pix:'+5511999990000',pixType:'01'}])
  const missing=cnab.prepareSmartCnab(cnab.cnabTargets(closing,[{...registration,id:'other',smart}],links),[])
  assert.equal(missing[0].beneficiary.key,'','A missing explicit ID must not fall back to another payee by name')
  assert.deepEqual(closing,original);assert.deepEqual(registration,originalRegistration)
})

test('one distinct postal code is extracted across newlines, repeated copies are not multiple candidates',()=>{
  assert.equal(domain.extractMaisEnviosCode('label ab12345\r\n6789br AB123456789BR'),'AB123456789BR')
  assert.equal(domain.maisEnviosCodeValidity('label AB123456789BR AB123456789BR'),'valid')
  const ambiguous='AB123456789BR CD123456789BR'
  assert.equal(domain.extractMaisEnviosCode(ambiguous),ambiguous)
  assert.equal(domain.maisEnviosCodeValidity(ambiguous),'pending')
})

const market='Id;Cliente;Telefone;E-mail;Atendente;Codigo de Rastreio;Marketplace;Data de Criacao\n'
const posting='Etiqueta;Status;Remetente;Destinatario;Data Criacao;Data Postagem;Peso;Servico;Valor\n'
const reversa='Id;Numero;Etiqueta;Atendimento;Nome;Telefone;Email;CPF/CNPJ;Conteudo;Atendente;Data Criacao\n'
test('Reversa reads Numero and Atendente, adds R$ 0,50 per valid object and does not double-count Marketplace',()=>{
  const source=reversa+'1;AP123456789;;;Pessoa;;;;;Smart A;02/10/2026 10:00:00;\n2;1234567890123;;;;;;;;Smart A;03/10/2026 10:00:00;\n3;0123456789;;;;;;;;Smart A;04/10/2026 10:00:00;'
  const marketRows=domain.importMaisEnviosCsv(market+'1;;;;Smart A;0123456789;Loja;01/10/2026 10:00:00','Outubro',[]).rows
  const reversed=domain.importMaisEnviosCsv(source,'Outubro',[]).rows
  assert.deepEqual(reversed.map(row=>[row.category,row.smart,row.createdAt]), [
    ['reversa','Smart A','02/10/2026 10:00:00'], ['reversa','Smart A','03/10/2026 10:00:00'], ['reversa','Smart A','04/10/2026 10:00:00'],
  ])
  const rows=domain.validateMaisEnviosRows([...reversed,...marketRows])
  assert.deepEqual(rows.map(row=>row.validity),['valid','valid','duplicate','valid'])
  assert.equal(domain.maisEnviosSummaries(rows,'Outubro')[0].marketplaceCents,150)
  assert.equal(domain.maisEnviosCodeValidity('AP123456789'),'pending')
  assert.throws(()=>domain.importMaisEnviosCsv(source+';deslocado','Outubro',[]),/CSV de Reversa/)
  assert.ok(domain.validateMaisEnviosRows(reversed,rows).every(row=>row.validity==='duplicate'))
})

test('the private Reversa export has 50 objects worth R$ 25,00 before cross-file deduplication', {skip:!process.env.MAIS_ENVIOS_REVERSA_CSV},async()=>{
  const {rows}=domain.importMaisEnviosCsv(await readFile(process.env.MAIS_ENVIOS_REVERSA_CSV,'utf8'),'Teste',[])
  const valid=domain.validateMaisEnviosRows(rows)
  assert.equal(valid.length,50)
  assert.ok(valid.every(row=>row.category==='reversa' && row.validity==='valid'))
  assert.equal(domain.maisEnviosSummaries(valid,'Teste').reduce((n,row)=>n+row.marketplaceCents,0),2500)
})
test('CSV preserves literal codes, keeps marketplace duplicates and chooses oldest creation, last row on tie',()=>{
  const imported=domain.importMaisEnviosCsv(market+'001;Pessoa;0011;teste@example.invalid;Smart A;0123456789;Loja;02/10/2026 10:00:00\n002;;;;Smart A;0123456789;Loja;01/10/2026 10:00:00\n003;;;;Smart A;0123456789;Loja;01/10/2026 10:00:00','Outubro',[])
  assert.equal(imported.rows[0].values[0],'001')
  const validated=domain.validateMaisEnviosRows(imported.rows)
  assert.deepEqual(validated.map(row=>row.validity),['duplicate','duplicate','valid'])
  const next=domain.validateMaisEnviosRows([imported.rows[0]],validated)
  assert.equal(next[0].validity,'duplicate')
  assert.equal(domain.validateMaisEnviosRows([{...imported.rows[0],code:''}])[0].validity,'pending')
  assert.equal(domain.maisEnviosDate('31/02/2026'),0)
  assert.ok(domain.maisEnviosDate('28/02/2026')>0)
})
test('posting labels deduplicate case-insensitively and only exact recognized status is automatic',()=>{
  const imported=domain.importMaisEnviosCsv(posting+'XX001;Etiqueta expirada;A;B;2026-10-01;2026-10-02;1;Servico;1.234,56\nxx001;Entregue;A;B;2026-10-01;2026-10-02;1;Servico;2,00\nYY002;Em transito;A;B;2026-10-01;2026-10-02;1;Servico;10,00','Outubro',[],'Smart B')
  assert.equal(imported.skipped,1)
  const rows=domain.validateMaisEnviosRows(imported.rows)
  assert.deepEqual(rows.map(row=>row.validity),['valid','pending'])
  assert.equal(rows[0].valueCents,200)
  assert.equal(rows[0].values[1],'Entregue')
  assert.equal(domain.importMaisEnviosCsv(posting+'XX001;Entregue;A;B;2026-10-01;2026-10-02;1;Servico;1,00','Novembro',rows,'Smart B').skipped,1)
})
test('postage reads Smart per row, falls back only for blanks, and rejects duplicate Smart headers',()=>{
  const header=posting.trimEnd()+'; sMaRt \n'
  const csv=header+'X;Entregue;;;;;1;Servico;31,60;LICENÇA SMART A\nY;Entregue;;;;;1;Servico;46,48;Smart B\nZ;Etiqueta expirada;;;;;1;Servico;26,90;'
  const {rows}=domain.importMaisEnviosCsv(csv,'Novembro',[],'Smart manual')
  assert.deepEqual(rows.map(row=>row.smart),['LICENÇA SMART A','Smart B','Smart manual'])
  assert.equal(domain.importMaisEnviosCsv(csv,'Novembro',[]).rows[2].smart,'')
  assert.throws(()=>domain.importMaisEnviosCsv(header.trimEnd()+';Smart\n','Novembro',[]),/mais de uma coluna Smart/)
  const marketRows=domain.importMaisEnviosCsv(market+'1;;;;LICENCA SMART A;0123456789;Loja;01/11/2026','Novembro',[]).rows
  const mixed=domain.validateMaisEnviosRows(domain.matchMaisEnviosPostingSmarts([...rows,...marketRows]))
  assert.deepEqual(domain.maisEnviosSummaries(mixed,'Novembro').map(r=>[r.smart,r.packages,r.postingCents]),[
    ['LICENCA SMART A',1,3160],['Smart B',0,4648],['Smart manual',0,0]])
  assert.throws(()=>domain.matchMaisEnviosPostingSmarts([
    ...marketRows,{...marketRows[0],smart:'LICÊNCA SMART A'},rows[0]
  ]),/ambigua/)
})
test('summary uses each row period, includes posting-only Smarts, computes exact cents and settlement direction',()=>{
  const packages=domain.importMaisEnviosCsv(market+'001;;;;Smart A;0123456789;Loja;01/10/2026','Outubro',[]).rows
  const paid=domain.importMaisEnviosCsv(posting+'X;Entregue;A;B;2026-10-01;2026-10-02;1;Servico;100,00','Outubro',[],'Smart B').rows
  const other=domain.importMaisEnviosCsv(posting+'Y;Entregue;A;B;2026-11-01;2026-11-02;1;Servico;999,00','Novembro',[],'Smart B').rows
  const summary=domain.maisEnviosSummaries(domain.validateMaisEnviosRows([...packages,...paid,...other]),'Outubro')
  assert.deepEqual(summary.map(row=>[row.smart,row.packages,row.marketplaceCents,row.postingCents,row.smartShareCents,row.companyShareCents,row.resultCents,row.direction]),[
    ['Smart A',1,50,0,0,0,50,'+Envios paga para Smart'],['Smart B',0,0,10000,1500,8500,8500,'Smart paga para +Envios']])
  const fractions=domain.maisEnviosSummaries([{...paid[0],valueCents:10,validity:'valid'},{...packages[0],validity:'valid',smart:'Smart B'}],'Outubro')[0]
  assert.equal(fractions.resultCents,42)
  assert.throws(()=>domain.maisEnviosCents('1,234'),/invalido/)
  assert.throws(()=>domain.importMaisEnviosCsv('unknown;a;b','Outubro',[]),/nao reconhecido/)
})

test('Mais Envios migration is isolated, repeatable, financial-only, immutable and blocks cross-period double charges',async()=>{
  const db=new PGlite()
  const id='11111111-1111-4111-8111-111111111111'
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
      create function auth.uid() returns uuid language sql as $$select '${id}'::uuid$$;
      create table user_profiles(id uuid primary key,role text,is_active boolean);
      create table user_module_permissions(user_id uuid,financeiro_view boolean,financeiro_manage boolean);
      insert into user_profiles values('${id}','operador',true);
      insert into user_module_permissions values('${id}',true,false);`)
    const sql=await readFile('supabase/migrations/20261109130000_mais_envios_closings.sql','utf8')
    await db.exec(sql);await db.exec(sql)
    const rows=domain.validateMaisEnviosRows(domain.importMaisEnviosCsv(market+'001;;;;Smart A;0123456789;Loja;01/10/2026','Outubro',[]).rows)
    const contacts=[{smart:'Smart A',email:'teste@example.invalid',responsible:'Pessoa sintetica',registrationId:null}]
    const insert=(period='Outubro',data=rows)=>db.query('insert into mais_envios_closings(id,period,rows,contacts,subject,body,created_by) values($1,$2,$3,$4,$5,$6,$7)',[crypto.randomUUID(),period,JSON.stringify(data),JSON.stringify(contacts),'Fechamento','Texto sintetico',id])
    await db.exec('set role anon');await assert.rejects(db.exec('select * from mais_envios_closings'),/permission denied/)
    await db.exec('reset role;set role authenticated')
    assert.equal((await db.query('select count(*) from mais_envios_closings')).rows[0].count,0)
    await assert.rejects(insert(),/Sem permissao|row-level security/)
    await db.exec("reset role;update user_module_permissions set financeiro_manage=true;set role authenticated")
    await insert()
    await assert.rejects(insert('Novembro',rows.map(row=>({...row,period:'Novembro'}))),/ja confirmado/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=false;set role authenticated')
    await assert.rejects(insert('Novembro',rows.map(row=>({...row,period:'Novembro'}))),/Sem permissao/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=true;set role authenticated')
    await assert.rejects(db.exec("update mais_envios_closings set subject='Alterado'"),/permission denied/)
    await assert.rejects(db.exec('delete from mais_envios_closings'),/permission denied/)
    await assert.rejects(db.exec("insert into mais_envios_closing_mail(closing_id,smart_key,recipient,status,created_by) select id,'smart a','teste@example.invalid','aceito',created_by from mais_envios_closings"),/permission denied/)
    const snapshot=(await db.query('select * from mais_envios_closings')).rows
    const mailSql=await readFile('supabase/migrations/20261215210000_mais_envios_mail_recipients.sql','utf8')
    await db.exec('reset role');await db.exec(sql);await db.exec(mailSql);await db.exec(mailSql)
    const closingId=snapshot[0].id
    const save=(email,previous='teste@example.invalid',smart='smart a')=>db.query('select save_mais_envios_mail_recipient($1,$2,$3,$4)',[closingId,smart,email,previous])
    await db.exec('set role anon');await assert.rejects(save('new@example.invalid'),/permission denied/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=false;set role authenticated')
    await assert.rejects(save('new@example.invalid'),/Sem permissao/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=true;set role authenticated')
    await assert.rejects(db.exec('insert into mais_envios_mail_recipients select id,period,period,created_by,now() from mais_envios_closings'),/permission denied/)
    await assert.rejects(save('not-an-email'),/e-mail valido/)
    await assert.rejects(save('new@example.invalid','teste@example.invalid','not a smart'),/nao encontrada/)
    await save('new@example.invalid')
    await assert.rejects(save('other@example.invalid'),/mudou/)
    await db.exec('reset role;set role service_role')
    const reserve=email=>db.query("insert into mais_envios_closing_mail(closing_id,smart_key,recipient,status,created_by) values($1,'smart a',$2,'enviando',$3)",[closingId,email,id])
    await assert.rejects(reserve('teste@example.invalid'),error=>error.code==='40001')
    await reserve('new@example.invalid')
    await db.exec('reset role')
    const contentSql=await readFile('supabase/migrations/20261216120000_mais_envios_mail_content.sql','utf8')
    await db.exec(contentSql);await db.exec(contentSql)
    assert.deepEqual((await db.query('select subject,body from mais_envios_closing_mail')).rows,[{subject:null,body:null}])
    await db.exec('set role service_role')
    await assert.rejects(db.query('update mais_envios_closing_mail set subject=$1',['Header\r\nBcc: forged@example.invalid']),/check constraint/)
    await db.query('update mais_envios_closing_mail set subject=$1,body=$2',['Texto revisado','Mensagem revisada'])
    assert.deepEqual((await db.query('select subject,body from mais_envios_closing_mail')).rows,[{subject:'Texto revisado',body:'Mensagem revisada'}])
    await db.exec('reset role;set role authenticated')
    await assert.rejects(db.exec("update mais_envios_closing_mail set body='forjado'"),/permission denied/)
    await assert.rejects(save('other@example.invalid','new@example.invalid'),/tentativa de envio/)
    assert.equal((await db.query('select recipient from mais_envios_mail_recipients')).rows[0].recipient,'new@example.invalid')
    assert.deepEqual((await db.query('select * from mais_envios_closings')).rows,snapshot)
    await db.exec(`reset role;
      create table mais_envios_registrations(id uuid primary key);
      insert into mais_envios_registrations values('33333333-3333-4333-8333-333333333333'),('44444444-4444-4444-8444-444444444444');
      alter table user_module_permissions add column cadastros_view boolean default true;
      create function has_module_permission(permission text) returns boolean language sql security definer set search_path=public
        as $$select exists(select 1 from user_module_permissions where user_id=auth.uid() and cadastros_view and permission='cadastros_view')$$;`)
    const linkSql=await readFile('supabase/migrations/20261216130000_mais_envios_cnab_links.sql','utf8')
    await db.exec(linkSql);await db.exec(linkSql)
    const first='33333333-3333-4333-8333-333333333333',second='44444444-4444-4444-8444-444444444444'
    const link=(registration=first,expected=null,smart='smart a')=>db.query('select save_mais_envios_cnab_link($1,$2,$3,$4)',[closingId,smart,registration,expected])
    await db.exec('set role anon');await assert.rejects(link(),/permission denied/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=false;set role authenticated')
    await assert.rejects(link(),/Sem permissao/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=true,cadastros_view=false;set role authenticated')
    await assert.rejects(link(),/Sem permissao/)
    await db.exec('reset role;update user_module_permissions set cadastros_view=true;set role authenticated')
    await assert.rejects(link(first,null,'other smart'),/Smart nao encontrada/)
    await assert.rejects(link('55555555-5555-4555-8555-555555555555'),/Cadastro Mais Envios nao encontrado/)
    await assert.rejects(db.query('insert into mais_envios_cnab_links(closing_id,smart_key,registration_id,updated_by) values($1,$2,$3,$4)',[closingId,'smart a',first,id]),/permission denied/)
    await link()
    assert.deepEqual((await db.query('select registration_id from mais_envios_cnab_links')).rows,[{registration_id:first}])
    await assert.rejects(link(second),/vinculo mudou/)
    await link(second,first)
    await assert.rejects(db.exec("update mais_envios_cnab_links set smart_key='forjado'"),/permission denied/)
    await db.exec('reset role;set role service_role')
    assert.deepEqual((await db.query('select registration_id from mais_envios_cnab_links')).rows,[{registration_id:second}])
    assert.deepEqual((await db.query('select * from mais_envios_closings')).rows,snapshot)
    await db.exec("reset role;update user_profiles set is_active=false;set role authenticated")
    assert.equal((await db.query('select count(*) from mais_envios_closings')).rows[0].count,0)
    assert.equal((await db.query('select count(*) from mais_envios_mail_recipients')).rows[0].count,0)
    assert.equal((await db.query('select count(*) from mais_envios_cnab_links')).rows[0].count,0)
    await assert.rejects(link(first,second),/Sem permissao/)
  }finally{await db.close()}
})

test('quantity correction preserves the imported rows and recalculates totals and corporate CNAB targets',()=>{
  const rows=domain.validateMaisEnviosRows(domain.importMaisEnviosCsv(market+Array.from({length:62},(_,i)=>`${i};;;;Smart A;${1000000000+i};Loja;01/10/2026`).join('\n'),'Outubro',[]).rows)
  const original=structuredClone(rows)
  const adjustment={smart_key:'smart a',packages:81,reason:'Conferencia dos comprovantes',revision:1}
  const [summary]=domain.maisEnviosSummaries(rows,'Outubro',[adjustment])
  assert.equal(summary.originalPackages,62);assert.equal(summary.packages,81)
  assert.equal(summary.marketplaceCents,4050);assert.equal(summary.resultCents,4050)
  assert.equal(summary.direction,'+Envios paga para Smart')
  assert.deepEqual(rows,original)
  assert.equal(domain.maisEnviosSummaries(rows,'Outubro')[0].packages,62)
  const closing={id:'closing',period:'Outubro',rows,contacts:[{smart:'Smart A',registrationId:'company'}],quantity_revision:1,quantity_adjustments:[adjustment]}
  const bankRows=cnab.prepareSmartCnab(cnab.cnabTargets(closing,[{id:'company',smart:'Smart A',cnpj:'11222333000181',pix_key:'pix@example.invalid'}]),[])
  assert.equal(cnab.smartCnabPayments(bankRows,'2026-12-17')[0].value,40.5)
  for(const packages of [-1,1.5,NaN,2147483648])assert.throws(()=>domain.maisEnviosSummaries(rows,'Outubro',[{...adjustment,packages}]),/invalido/)
  assert.throws(()=>domain.maisEnviosSummaries(rows,'Outubro',[adjustment,adjustment]),/invalido/)
  assert.throws(()=>domain.maisEnviosSummaries(rows,'Outubro',[{...adjustment,smart_key:'other'}]),/invalido/)
  assert.throws(()=>domain.maisEnviosSummaries(rows,'Outubro',[null]),/invalido/)
})

test('audited quantity revisions preserve snapshots, prevent stale edits and allow only one explicit mail per corrected version',async()=>{
  const db=new PGlite(),id='11111111-1111-4111-8111-111111111111',closingId='22222222-2222-4222-8222-222222222222'
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
      create function auth.uid() returns uuid language sql as $$select '${id}'::uuid$$;
      create table user_profiles(id uuid primary key,role text,is_active boolean);
      create table user_module_permissions(user_id uuid,financeiro_view boolean,financeiro_manage boolean);
      insert into user_profiles values('${id}','operador',true);
      insert into user_module_permissions values('${id}',true,true);`)
    for(const name of ['20261109130000_mais_envios_closings.sql','20261215210000_mais_envios_mail_recipients.sql'])
      await db.exec(await readFile(`supabase/migrations/${name}`,'utf8'))
    const migration=await readFile('supabase/migrations/20261216190000_mais_envios_quantity_corrections.sql','utf8')
    await db.exec(migration)
    const rows=domain.validateMaisEnviosRows(domain.importMaisEnviosCsv(market+Array.from({length:62},(_,i)=>`${i};;;;Smart A;${1000000000+i};Loja;01/10/2026`).join('\n'),'Outubro',[]).rows)
    const contacts=[{smart:'Smart A',email:'test@example.invalid',responsible:'Teste',registrationId:null}]
    rows.push(...domain.validateMaisEnviosRows(domain.importMaisEnviosCsv(market+'B;;;;Smart B;1999999999;Loja;01/10/2026','Outubro',[]).rows))
    contacts.push({...contacts[0],smart:'Smart B'})
    const invalidPosting={...rows[0],id:crypto.randomUUID(),kind:'posting',code:'P-TESTE',originalCode:'P-TESTE',
      values:['P-TESTE','Etiqueta expirada','Origem','Destino','2026-10-01','2026-10-02','1','Servico','100,00'],valueCents:10000,validity:'invalid'}
    rows.unshift(invalidPosting)
    await db.exec('set role authenticated')
    await db.query("insert into mais_envios_closings(id,period,rows,contacts,subject,body,created_by) values($1,'Outubro',$2,$3,'Fechamento','Texto',$4)",[closingId,JSON.stringify(rows),JSON.stringify(contacts),id])
    const snapshot=await db.query('select rows,contacts,subject,body,created_by,created_at from mais_envios_closings')
    const correct=(packages=81,revision=0,reason='Conferencia dos comprovantes',smart='smart a')=>
      db.query('select correct_mais_envios_quantity($1,$2,$3,$4,$5) result',[closingId,smart,packages,reason,revision])
    const send=(revision,status='aceito',smart='smart a')=>db.query("insert into mais_envios_closing_mail(closing_id,smart_key,quantity_revision,recipient,status,created_by) values($1,$5,$2,'test@example.invalid',$3,$4)",[closingId,revision,status,id,smart])
    await db.exec('reset role;set role anon');await assert.rejects(correct(),/permission denied/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=false;set role authenticated')
    await assert.rejects(correct(),/Sem permissao/)
    await db.exec('reset role;update user_module_permissions set financeiro_manage=true;set role authenticated')
    await assert.rejects(correct(-1),/quantidade inteira/)
    await assert.rejects(correct(81,0,'x'),/motivo/)
    await assert.rejects(correct(81,0,'Conferencia','other'),/Smart nao encontrada/)
    await assert.rejects(correct(62),/ja e a atual/)
    await db.exec('reset role;set role service_role');await send(0);await send(0,'aceito','smart b')
    await db.exec('reset role;set role authenticated')
    const updated=(await correct()).rows[0].result
    assert.equal(updated.quantity_revision,1)
    assert.deepEqual(updated.quantity_adjustments,[{smart_key:'smart a',packages:81,reason:'Conferencia dos comprovantes',revision:1}])
    domain.assertMaisEnviosClosing(updated)
    assert.equal(domain.maisEnviosSummaries(updated.rows,updated.period,updated.quantity_adjustments)[0].resultCents,4050)
    assert.equal(domain.maisEnviosQuantityRevision(updated,' SMART A '),1)
    assert.equal(domain.maisEnviosQuantityRevision(updated,'other'),0)
    assert.deepEqual((await db.query('select original_packages,previous_packages,packages,created_by from mais_envios_quantity_history')).rows,[{original_packages:62,previous_packages:62,packages:81,created_by:id}])
    await assert.rejects(correct(82),error=>error.code==='40001')
    await assert.rejects(db.exec("update mais_envios_closings set subject='Forged'"),/permission denied/)
    await assert.rejects(db.exec("delete from mais_envios_quantity_history"),/permission denied/)
    await db.exec('reset role')
    await assert.rejects(db.exec("update mais_envios_quantity_history set reason='Forged reason'"),/imutavel/)
    await assert.rejects(db.exec("update mais_envios_closings set rows='[]',quantity_revision=2"),/Preserve/)
    await db.exec('set role service_role')
    await assert.rejects(send(0),error=>error.code==='40001')
    await send(1)
    await assert.rejects(send(0,'aceito','smart b'),error=>error.code==='23505')
    await assert.rejects(send(1,'aceito','smart b'),error=>error.code==='40001')
    await assert.rejects(send(1),error=>error.code==='23505')
    await assert.rejects(db.exec('update mais_envios_closing_mail set quantity_revision=9'),/versao/)
    await db.exec('reset role;set role authenticated')
    await correct(82,1)
    await db.exec('reset role;set role service_role');await send(2,'enviando')
    await db.exec('reset role;set role authenticated')
    await assert.rejects(correct(83,2),/envio em andamento/)
    await db.exec("reset role;set role service_role;update mais_envios_closing_mail set status='incerto' where quantity_revision=2;reset role;set role authenticated")
    await assert.rejects(correct(83,2),/sem confirmacao/)
    await db.exec("reset role;set role service_role;update mais_envios_closing_mail set status='aceito' where quantity_revision=2;reset role;set role authenticated")
    const zero=(await correct(0,2)).rows[0].result
    assert.equal(domain.maisEnviosSummaries(zero.rows,zero.period,zero.quantity_adjustments)[0].resultCents,0)
    assert.deepEqual((await db.query('select rows,contacts,subject,body,created_by,created_at from mais_envios_closings')).rows,snapshot.rows)
    await db.exec('reset role');await db.exec(migration)
    assert.equal((await db.query('select quantity_revision from mais_envios_closings')).rows[0].quantity_revision,3)
    assert.equal((await db.query('select count(*) from mais_envios_quantity_history')).rows[0].count,3)
    assert.deepEqual((await db.query('select quantity_revision from mais_envios_closing_mail order by quantity_revision')).rows,[{quantity_revision:0},{quantity_revision:0},{quantity_revision:1},{quantity_revision:2}])
    await db.exec("create table mais_envios_registrations(id uuid primary key);insert into mais_envios_registrations values('22222222-2222-4222-8222-222222222222')")
    const followup=await readFile('supabase/migrations/20261218232000_mais_envios_validity_agf.sql','utf8')
    await db.exec(followup); await db.exec(followup)
    assert.equal((await db.query('select agf_parceira from mais_envios_registrations')).rows[0].agf_parceira,'')
    const validate=(edits,revision=3)=>db.query('select correct_mais_envios_validity($1,$2,$3,$4,$5) result',[closingId,'smart a',JSON.stringify(edits),'Conferencia de validade',revision])
    await db.exec('set role anon');await assert.rejects(validate({[rows[1].id]:'invalid'}),/permission denied/)
    await db.exec('reset role;set role authenticated')
    await assert.rejects(validate({[rows.at(-1).id]:'invalid'}),/pertencer a Smart/)
    await assert.rejects(validate({[rows[1].id]:'pending'}),/Confira os codigos/)
    await assert.rejects(validate({[rows[1].id]:'invalid'},2),error=>error.code==='40001')
    const revised=(await validate({[rows[1].id]:'invalid',[invalidPosting.id]:'valid'})).rows[0].result
    domain.assertMaisEnviosClosing(revised)
    assert.equal(revised.rows[1].validity,'valid')
    assert.equal(revised.rows[0].validity,'invalid')
    assert.equal(domain.maisEnviosEffectiveRows(revised.rows,revised.quantity_adjustments)[1].validity,'invalid')
    assert.equal(domain.maisEnviosEffectiveRows(revised.rows,revised.quantity_adjustments)[0].validity,'valid')
    const revisedSummary=domain.maisEnviosSummaries(revised.rows,revised.period,revised.quantity_adjustments)[0]
    assert.equal(revisedSummary.postingCents,10000)
    assert.equal(revisedSummary.resultCents,5450)
    assert.equal(domain.maisEnviosQuantityRevision(revised,'Smart A'),4)
    await assert.rejects(correct(84,4),/validade por codigo/)
    const restored=(await validate({},4)).rows[0].result
    assert.equal(domain.maisEnviosSummaries(restored.rows,restored.period,restored.quantity_adjustments)[0].resultCents,3100)
    assert.deepEqual((await db.query('select rows,contacts,subject,body,created_by,created_at from mais_envios_closings')).rows,snapshot.rows)
    await db.exec('reset role')
    await db.exec('update user_profiles set is_active=false;set role authenticated')
    await assert.rejects(correct(84,5),/Sem permissao/)
    assert.equal((await db.query('select count(*) from mais_envios_quantity_history')).rows[0].count,0)
  } finally {await db.close()}
})

test('provided private XLSM cached summary agrees with the port without importing its records',{skip:!process.env.MAIS_ENVIOS_WORKBOOK},async()=>{
  const XLSX=await import('xlsx')
  const workbook=XLSX.read(await readFile(process.env.MAIS_ENVIOS_WORKBOOK),{type:'buffer',cellDates:true})
  const sheet=workbook.Sheets.Detalhamento,source=[]
  const value=(row,column)=>{
    const cell=sheet[XLSX.utils.encode_cell({r:row,c:column})]
    return cell?.v instanceof Date?cell.v.toISOString():String(cell?.v??'').trim()
  }
  const storedValidity=value=>value.toLowerCase()==='sim'?'valid':value.toLowerCase()==='duplicidade'?'duplicate':value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')==='nao'?'invalid':'pending'
  for(let row=2;row<=XLSX.utils.decode_range(sheet['!ref']).e.r;row++){
    for(const kind of['marketplace','posting']){
      const start=kind==='marketplace'?1:12,values=Array.from({length:kind==='marketplace'?8:9},(_,index)=>value(row,start+index))
      const code=values[kind==='marketplace'?5:0]
      if(!code)continue
      const validity=storedValidity(value(row,kind==='marketplace'?9:21))
      source.push({id:crypto.randomUUID(),kind,period:value(row,kind==='marketplace'?0:11),values,originalCode:code,code,smart:value(row,kind==='marketplace'?5:22),createdAt:values[kind==='marketplace'?7:4],valueCents:kind==='posting'?Math.round(Number(value(row,20))*100):0,validity,manual:['valid','invalid'].includes(validity)?validity:null})
    }
  }
  const validated=domain.validateMaisEnviosRows(source),summarySheet=workbook.Sheets['Resumo Final']
  const summaries=domain.maisEnviosSummaries(validated,String(summarySheet.B3.v))
  let compared=0,mismatches=0
  for(const[address,cell]of Object.entries(summarySheet)){
    if(!/^B\d+$/.test(address)||!cell.f?.startsWith('IFERROR(INDEX(')||!cell.v)continue
    const row=address.slice(1),summary=summaries.find(item=>domain.maisEnviosSmartKey(item.smart)===domain.maisEnviosSmartKey(String(cell.v)))
    if(!summary){mismatches++;continue}
    for(const[column,field]of[['E','marketplaceCents'],['F','postingCents'],['G','smartShareCents'],['H','companyShareCents'],['M','resultCents']]){
      compared++;if(Math.abs(summary[field]-Math.round(Number(summarySheet[column+row]?.v??0)*100))>1)mismatches++
    }
  }
  assert.ok(compared>0,'Expected cached summary formulas in the provided model')
  assert.equal(mismatches,0,`Differences beyond one-cent display rounding: ${mismatches}; compared values: ${compared}`)
  console.log(`Private XLSM reference: ${compared} cached financial values checked, zero differences beyond one cent; original file unchanged, no customer records copied.`)
})