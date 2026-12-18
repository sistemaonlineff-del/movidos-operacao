import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { actor, batchMigration, other, retainedDatabase } from './last-mile-retained-fixture.mjs'
import * as XLSX from 'xlsx'
import Zip from 'pizzip'

await build({entryPoints:['src/lastMileRetainedData.ts'],outfile:'tmp/retained-tests/domain.cjs',bundle:true,platform:'node',format:'cjs',packages:'external'})
const domain=await import(pathToFileURL(`${process.cwd()}/tmp/retained-tests/domain.cjs`).href)
const {retainedBase:base,retainedLeftMessage:left,collectRetainedSheets:collect,previewRetained:preview}=domain
const headers=['Número da Remessa','Tipo de problema','Dias','Bases de entregas','Nome dos responsáveis']
const row=(shipment,status='Retido',analysis='')=>({shipment,problem:'Problema original',days:10,base,responsible:'Responsavel original',status,handling:'Tratativa original',analysis,imported_on:'2026-10-03'})
const initial=[row('000000000000001','Sem movimentação','Revisado'),row('000000000000004','Retido',left),row('000000000000006','Retido','Analise que precisa permanecer no historico'),row('000000000000007','Sem movimentação')]
const sources=[
  {name:'Retidos',fileName:'retidos.xlsx',category:'Retido',rows:[headers,
    ['000000000000001','Novo problema',4,base,'Outro responsavel'],
    ['000000000000002','Novo',3,base,'Pessoa'],
    ['000000000000003','Fora',8,'Outra base','Pessoa'],
    ['000000000000004','Dias invalidos','erro',base,'Pessoa'],
  ]},
  {name:'Sem movimentação',fileName:'sem-mov.xlsx',category:'Sem movimentação',rows:[headers,
    ['000000000000001','Menor prioridade',15,base,'Pessoa'],
    ['000000000000005','Novo',6,' F VZPA - SP ','Pessoa'],
    ['000000000000005','Maior prazo',8,base,'Pessoa'],
  ]},
]
const makeFile=(name,sheetName,rows)=>{const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),sheetName);return {name,bytes:XLSX.write(wb,{type:'array',bookType:'xlsx'})}}

test('import follows macro precedence, four-day threshold, original notes/date preservation and category-scoped departures',()=>{
  const batch=collect(sources),before=structuredClone(initial),result=preview(initial,batch,'2026-12-17')
  assert.equal(batch.duplicates,2);assert.equal(batch.invalidDays,1)
  assert.deepEqual([result.added,result.updated,result.removed,result.filtered],[1,1,2,3])
  assert.deepEqual(result.rows.find(item=>item.shipment===initial[0].shipment),{...initial[0],days:4,status:'Retido'})
  assert.equal(result.rows.find(item=>item.shipment===initial[1].shipment).analysis,'')
  assert.equal(result.rows.find(item=>item.shipment===initial[1].shipment).days,10)
  assert.equal(result.rows.find(item=>item.shipment===initial[2].shipment).analysis,left)
  assert.equal(result.rows.find(item=>item.shipment.endsWith('5')).days,8)
  assert.equal(result.rows.find(item=>item.shipment.endsWith('5')).imported_on,'2026-12-17')
  assert.deepEqual(initial,before)
  const retainedOnly=preview(initial,collect(sources.slice(0,1)),'2026-12-17')
  assert.deepEqual(retainedOnly.rows.find(item=>item.shipment.endsWith('7')),initial[3])
  const returning=preview(result.rows,collect([{...sources[0],rows:[headers,['000000000000006','Changed',2,base,'Changed']]}]),'2026-12-18')
  assert.equal(returning.rows.find(item=>item.shipment.endsWith('6')).analysis,'')
  assert.equal(returning.rows.find(item=>item.shipment.endsWith('6')).days,2,'Existing parcels still update below four days')
  assert.equal(result.rows[0].shipment,'000000000000004','Empty analysis, retained status, then descending days')
})

test('category detection respects worksheet/header/filename and red/blue precedence instead of guessing',()=>{
  const detect=domain.retainedCategory
  assert.equal(detect(['Dias retidos'],'Sem movimentação','retidos.xlsx'),'Sem movimentação')
  assert.equal(detect(['Dias retidos'],'sheet0','sem-mov.xlsx'),'Retido')
  assert.equal(detect(headers,'sheet0','Retidos.xlsx'),'Retido')
  assert.equal(detect(headers,'sheet0','jms.xlsx',{fills:['FF0000','FF0000','0000FF']}),'Retido')
  assert.equal(detect(headers,'sheet0','jms.xlsx',{fills:['FF0000','0000FF'],fonts:['0000FF']}),'Sem movimentação')
  assert.equal(detect(headers,'sheet0','jms.xlsx',{tab:'FF0000'}),'Retido')
  assert.equal(detect(headers,'Retidos e Sem Mov.','retidos-sem-mov.xlsx'),null)
})

test('real Excel parser reads several reports atomically, aliases, colors and literal shipment codes',async()=>{
  const files=sources.map(source=>makeFile(source.fileName,source.name,source.rows))
  assert.deepEqual(await domain.readRetainedFiles(files),collect(sources))
  for(const kind of ['fill','font','tab']){
    const file=makeFile('jms.xlsx','sheet0',[headers,['000000000000123','Problema',4,base,'Pessoa']]),zip=new Zip(file.bytes)
    if(kind==='fill')zip.file('xl/styles.xml',zip.file('xl/styles.xml').asText().replace('<patternFill patternType="none"/>','<patternFill patternType="solid"><fgColor rgb="FFFF0000"/></patternFill>'))
    if(kind==='font')zip.file('xl/styles.xml',zip.file('xl/styles.xml').asText().replace(/<color[^>]*\/>/,'<color rgb="FFFF0000"/>'))
    if(kind==='tab')zip.file('xl/worksheets/sheet1.xml',zip.file('xl/worksheets/sheet1.xml').asText().replace(/(<worksheet[^>]*>)/,'$1<sheetPr><tabColor rgb="FF0000FF"/></sheetPr>'))
    file.bytes=zip.generate({type:'arraybuffer'})
    assert.deepEqual((await domain.readRetainedFiles([file])).categories,[kind==='tab'?'Sem movimentação':'Retido'],kind)
  }
  await assert.rejects(domain.readRetainedFiles([...files,makeFile('bad.xlsx','sheet0',[['Outro'],['valor']])]),/Nenhuma alteração/)
  await assert.rejects(domain.readRetainedFiles([...files,makeFile('retidos.xlsx','Retidos',[headers,['123','Problema',4,'','Pessoa']])]),/remessa sem base/)
  const hidden=makeFile('retidos.xlsx','Retidos',[headers,['123','Problema',4,base,'Pessoa']]),hiddenZip=new Zip(hidden.bytes)
  hiddenZip.file('xl/worksheets/sheet1.xml',hiddenZip.file('xl/worksheets/sheet1.xml').asText().replace('<row r="2">','<row r="2" hidden="1">'))
  await assert.rejects(domain.readRetainedFiles([{...hidden,bytes:hiddenZip.generate({type:'arraybuffer'})}]),/linhas ocultas/)
  await assert.rejects(domain.readRetainedFiles([makeFile('jms.xlsx','sheet0',[headers,['123','Problema',4,base,'Pessoa']])]),/categoria não identificada/)
  const conditional=makeFile('jms.xlsx','sheet0',[headers,['123','Problema',4,base,'Pessoa']]),zip=new Zip(conditional.bytes)
  zip.file('xl/worksheets/sheet1.xml',zip.file('xl/worksheets/sheet1.xml').asText().replace('</worksheet>','<conditionalFormatting sqref="A1:E1"><cfRule type="expression" priority="1"><formula>1=1</formula></cfRule></conditionalFormatting></worksheet>'))
  await assert.rejects(domain.readRetainedFiles([{...conditional,bytes:zip.generate({type:'arraybuffer'})}]),/cor condicional/)
  await assert.rejects(domain.readRetainedFiles([makeFile('base.xlsm','Retidos e Sem Mov.',[domain.retainedHeaders])]),/histórico do XLSM/)
  assert.throws(()=>collect([{...sources[0],rows:[headers,[9999999999999999,'Problema',4,base,'Pessoa']]}]),/precisão segura/)
  assert.throws(()=>collect([{...sources[0],rows:[headers.slice(0,3)]}]),/faltam colunas/)
})

test('XLSX export keeps nine columns, dates, text identifiers and treatment colors, and removes every analyzed parcel',async()=>{
  const rows=[{...row('000000000000001'),handling:'=NAO_EXECUTAR()'},{...row('999999999999999','Sem movimentação'),days:9},row('000000000000003','Retido','Resolvido'),row('000000000000004','Retido',left)]
  const bytes=await domain.retainedExport(rows),zip=new Zip(bytes)
  assert.ok(!Object.keys(zip.files).some(name=>/vbaProject|ctrlProp|vmlDrawing/.test(name)))
  const wb=XLSX.read(bytes,{type:'array',cellStyles:true,cellNF:true}),sheet=wb.Sheets['Retidos e Sem Mov.']
  assert.deepEqual(XLSX.utils.sheet_to_json(sheet,{header:1})[0],domain.retainedHeaders)
  assert.equal(XLSX.utils.sheet_to_json(sheet,{header:1}).length,3)
  assert.equal(sheet.A2.v,'000000000000001');assert.equal(sheet.A2.t,'s')
  assert.equal(sheet.B2.v,'=NAO_EXECUTAR()');assert.equal(sheet.B2.f,undefined)
  assert.equal(sheet.G2.w,'03/10/2026');assert.equal(sheet.G2.t,'n')
  assert.equal(sheet.B2.s.fgColor.rgb,'FFF2CC');assert.equal(sheet.A1.s.fgColor.rgb,'0070C0')
  await assert.rejects(domain.retainedExport([row('1','Retido','Resolvido')]),/Não há pacotes/)
})

test('PostgreSQL persists shared state atomically, matches macro preview, preserves audit and denies other-screen/inactive users',async()=>{
  const db=await retainedDatabase({legacy:true})
  const migration=await readFile(batchMigration,'utf8')
  try{
    const permissions=(await db.query('select * from user_module_permissions order by user_id')).rows
    const read=async()=>{const result=(await db.query('select read_last_mile_retained() result')).rows[0].result;domain.assertRetainedSnapshot(result);return result}
    const legacySave=(shipment,handling,analysis,revision)=>db.query('select save_last_mile_retained_notes($1,$2,$3,$4) result',[shipment,handling,analysis,revision])
    const apply=(batch,revision)=>db.query('select import_last_mile_retained($1,$2) result',[JSON.stringify(batch),revision])
    const save=(changes,revision)=>db.query('select save_last_mile_retained_handling($1,$2) result',[JSON.stringify(changes),revision])
    await db.exec('set role authenticated');assert.deepEqual(await read(),{revision:0,rows:[]})
    await assert.rejects(db.exec("insert into last_mile_retained_state values(false,1)"),/permission denied/)
    const first=collect([{...sources[0],rows:[headers,...initial.map(item=>[item.shipment,item.problem,item.days,base,item.responsible])]}])
    const date=(await db.query("select (now() at time zone 'America/Sao_Paulo')::date::text as import_date")).rows[0].import_date
    await db.query('select import_last_mile_retained($1,$2,$3)',[JSON.stringify(first),0,true])
    assert.deepEqual(domain.sortRetained((await read()).rows),preview([],first,date).rows)
    await legacySave(initial[0].shipment,'Tratativa original','Revisado',1)
    await legacySave(initial[1].shipment,'Tratativa original',left,2)
    await legacySave(initial[2].shipment,'Tratativa original','Analise anterior',3)
    const before=await read(),batch=collect(sources)
    const oldAudit=(await db.query('select * from last_mile_retained_history order by revision,shipment')).rows
    await db.exec('reset role');await db.exec(migration);await db.exec('set role authenticated')
    assert.deepEqual(await read(),before)
    assert.deepEqual((await db.query('select * from last_mile_retained_history order by revision,shipment')).rows,oldAudit)
    await assert.rejects(legacySave(initial[0].shipment,'Bypass','Manual',4),/permission denied/)
    await assert.rejects(db.query('select import_last_mile_retained($1,$2,$3)',[JSON.stringify(first),4,true]),/permission denied/)
    await assert.rejects(apply({...batch,records:[{...batch.records[0],base:'Outra'}]},4),/Registro/)
    await assert.rejects(apply({...batch,records:[batch.records[0],batch.records[0]]},4),/repetidas/)
    assert.deepEqual(await read(),before)
    const result=(await apply(batch,4)).rows[0].result
    assert.deepEqual(domain.sortRetained(result.rows),preview(before.rows,batch,date).rows)
    assert.equal(result.revision,5)
    await assert.rejects(apply(batch,4),error=>error.code==='40001')
    const changes=[{shipment:initial[0].shipment,handling:'Nova tratativa'},{shipment:initial[1].shipment,handling:'Tratativa em lote'}]
    await assert.rejects(save(changes,4),error=>error.code==='40001')
    await assert.rejects(save([changes[0],{shipment:'NOT-FOUND',handling:'Invalida'}],5),/não encontradas/)
    await assert.rejects(save([changes[0],changes[0]],5),/repetidas/)
    await assert.rejects(save([changes[0],{...changes[1],handling:'x'.repeat(4001)}],5),/4.000 caracteres/)
    await assert.rejects(save([{...changes[0],analysis:'Manual'}],5),/4.000 caracteres/)
    assert.deepEqual(await read(),result)
    const departure=(await db.query('select * from last_mile_retained_history where shipment=$1 and revision=5',[initial[2].shipment])).rows[0]
    assert.equal(departure.before_value.analysis,'Analise anterior');assert.equal(departure.after_value.analysis,left);assert.equal(departure.changed_by,actor)
    const saved=(await save(changes,5)).rows[0].result
    assert.equal(saved.revision,6)
    assert.deepEqual(saved.rows,result.rows.map(row=>changes.find(change=>change.shipment===row.shipment)?{...row,...changes.find(change=>change.shipment===row.shipment)}:row))
    const batchAudit=(await db.query('select * from last_mile_retained_history where revision=6 order by shipment')).rows
    assert.equal(batchAudit.length,2)
    assert.ok(batchAudit.every(entry=>entry.before_value.analysis===entry.after_value.analysis&&entry.changed_by===actor))
    assert.deepEqual((await save(changes,6)).rows[0].result,saved,'No-op writes do not advance the revision')
    await assert.rejects(db.exec("update last_mile_retained set handling='Bypass'"),/permission denied/)
    await assert.rejects(db.exec('delete from last_mile_retained_history'),/permission denied/)
    await db.exec('reset role')
    await assert.rejects(db.exec("update last_mile_retained_history set after_value='{}'"),/imutavel/)
    await db.exec(migration)
    assert.deepEqual(await read(),saved)
    assert.deepEqual((await db.query('select * from user_module_permissions order by user_id')).rows,permissions)
    await db.exec(`select set_config('test.user','${other}',false);set role authenticated`)
    await assert.rejects(read(),/Sem permissao/);await assert.rejects(apply(batch,6),/Sem permissao/);await assert.rejects(save(changes,6),/Sem permissão/)
    assert.equal((await db.query('select * from last_mile_retained_history')).rows.length,0)
    await db.exec(`reset role;update user_profiles set is_active=false where id='${actor}';select set_config('test.user','${actor}',false);set role authenticated`)
    await assert.rejects(read(),/Sem permissao/);await assert.rejects(save(changes,6),/Sem permissão/)
    await db.exec('reset role;set role anon');await assert.rejects(read(),/permission denied/)
  }finally{await db.close()}
})

test('private workbook is a reference only: matching headers and no import of its existing history',{skip:!process.env.RETAINED_REFERENCE_WORKBOOK},async()=>{
  const bytes=await readFile(process.env.RETAINED_REFERENCE_WORKBOOK)
  const wb=XLSX.read(bytes,{type:'buffer',sheets:['Retidos e Sem Mov.'],sheetRows:1})
  assert.deepEqual(XLSX.utils.sheet_to_json(wb.Sheets['Retidos e Sem Mov.'],{header:1})[0],domain.retainedHeaders)
  await assert.rejects(domain.readRetainedFiles([{name:'_F VZPA- SP.xlsm',bytes:bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)}]),/histórico do XLSM/)
})
