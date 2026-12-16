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
  const targets=docs.map((cnpj,index)=>({smart:`Smart ${index}`,cents:414,cnpj,ambiguous:false}))
  const drop={pix_key:'529.982.247-25',pix_key_type:'CPF',cpf:'52998224725',pix_holder_name:'Titular fictício',is_active:true}
  const rows=cnab.prepareSmartCnab(targets,[
    {...drop,cnpj:docs[0]},
    {...drop,cnpj:docs[0],pix_key:'52998224725'},
    {...drop,cnpj:docs[1]},
    {...drop,cnpj:docs[1],pix_holder_name:'Outro titular'},
    {...drop,cnpj:docs[2],is_active:false},
  ])
  assert.equal(cnab.beneficiaryIssue(rows[0].beneficiary),'')
  assert.match(rows[1].source,/divergentes/)
  assert.match(rows[2].source,/desativado/)
  assert.throws(()=>cnab.smartCnabPayments(rows,'2026-12-17'),/lote completo/)
  assert.throws(()=>cnab.smartCnabPayments(rows.slice(0,1),'2026-02-31'),/data/)
  assert.deepEqual(cnab.smartCnabPayments(rows.slice(0,1),'2026-12-17').map(({value,pixType,pix})=>[value,pixType,pix]),[[4.14,'03','52998224725']])
  const [email]=cnab.prepareSmartCnab(targets,[{...drop,cnpj:docs[0],pix_key:'pix@example.invalid',pix_key_type:null}])
  assert.equal(email.beneficiary.document,'')
  assert.match(cnab.beneficiaryIssue(email.beneficiary),/CPF ou CNPJ/)
  const phone = { ...rows[0], beneficiary: { ...rows[0].beneficiary, type: 'Telefone', key: '(11) 99999-0000' } }
  const [payment] = cnab.smartCnabPayments([phone],'2026-12-17')
  assert.equal(payment.pixType,'01')
  assert.equal(payment.pix,'+5511999990000')
})

test('Mais Envios code rules match VBA M_Inserir_Fechamento instead of the audio transcription',()=>{
  for(const code of ['AB123456789BR','ab123456789br','0123456789','01234567890'])assert.equal(domain.maisEnviosCodeValidity(code),'valid',code)
  for(const code of ['01234-567','01234567','BR1234567890123','br123456789012A'])assert.equal(domain.maisEnviosCodeValidity(code),'invalid',code)
  for(const code of ['12345','','123456789','BR1234','unknown'])assert.equal(domain.maisEnviosCodeValidity(code),'pending',code)
  assert.equal(domain.maisEnviosPostingValidity(' Entregue '),'valid')
  assert.equal(domain.maisEnviosPostingValidity('ETIQUETA EXPIRADA'),'invalid')
  assert.equal(domain.maisEnviosPostingValidity('Em transito'),'pending')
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
    await db.exec("reset role;update user_profiles set is_active=false;set role authenticated")
    assert.equal((await db.query('select count(*) from mais_envios_closings')).rows[0].count,0)
    assert.equal((await db.query('select count(*) from mais_envios_mail_recipients')).rows[0].count,0)
  }finally{await db.close()}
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