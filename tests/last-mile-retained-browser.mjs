import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import * as XLSX from 'xlsx'
import { actor, retainedDatabase, retainedTestPath } from './last-mile-retained-fixture.mjs'

const origin=process.env.RETAINED_BASE_URL||'http://127.0.0.1:5187',output='tmp/retained-tests'
await mkdir(output,{recursive:true})
const db=await retainedDatabase()
await db.exec('set role authenticated')
const browser=await chromium.launch({channel:'msedge',headless:true})
const user={id:actor,email:'retained@example.invalid',aud:'authenticated'}
const jwt=['local',Buffer.from(JSON.stringify({sub:actor,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'test'].join('.')
const errors=[],calls=[]
let loseSave=false,failRead=false,competeImport=false,competeSave=false
const snapshot=async()=>(await db.query('select read_last_mile_retained() result')).rows[0].result
const save=(changes,revision)=>db.query('select save_last_mile_retained_handling($1,$2) result',[JSON.stringify(changes),revision])
async function fixture({mobile=false,allowed=true}={}){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  await context.addInitScript(({origin,user,jwt})=>{if(location.origin===origin)localStorage.setItem('sb-hcpvmahmiqipghceylle-auth-token',JSON.stringify({access_token:jwt,refresh_token:'local-only',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,user}))},{origin,user,jwt})
  await context.routeWebSocket('**/*',socket=>{if(socket.url().startsWith(origin.replace('http:','ws:')))socket.connectToServer();else socket.close()})
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),reply=(value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)})
    try{
      if(url.origin===origin){assert.ok(!url.pathname.startsWith('/api/'));return route.continue()}
      assert.equal(url.origin,'https://hcpvmahmiqipghceylle.supabase.co','No external traffic is permitted')
      if(url.pathname==='/auth/v1/user')return reply(user)
      if(url.pathname==='/rest/v1/user_profiles')return reply({...user,role:'operador',is_active:true,full_name:'Operador de teste'})
      if(url.pathname==='/rest/v1/user_module_permissions')return reply({user_id:actor,screen_access_version:2,screen_access:allowed?{[retainedTestPath]:true}:{}})
      assert.ok(allowed,'Unauthorized UI attempted to load retained data')
      const name=url.pathname.split('/').at(-1)
      calls.push(name)
      if(name==='last_mile_retained_history'){
        assert.equal(request.method(),'GET')
        return reply((await db.query('select * from last_mile_retained_history where shipment=$1 order by revision desc limit 50',[url.searchParams.get('shipment').slice(3)])).rows)
      }
      assert.ok(['read_last_mile_retained','import_last_mile_retained','save_last_mile_retained_handling'].includes(name),name)
      const body=request.postDataJSON()
      try{
        let result
        if(name==='read_last_mile_retained'){
          if(failRead){failRead=false;return reply({code:'503',message:'Leitura temporariamente indisponivel'},503)}
          result=await snapshot()
        }
        if(name==='import_last_mile_retained'){
          assert.equal('p_complete' in body,false)
          if(competeImport){competeImport=false;await save([{shipment:'000000000000001',handling:'Anotacao de outra sessao'}],body.p_expected_revision)}
          result=(await db.query('select import_last_mile_retained($1,$2) result',[JSON.stringify(body.p_batch),body.p_expected_revision])).rows[0].result
        }
        if(name==='save_last_mile_retained_handling'){
          if(competeSave){competeSave=false;await save([{shipment:'000000000000005',handling:'Concorrente'}],body.p_expected_revision)}
          result=(await save(body.p_changes,body.p_expected_revision)).rows[0].result
          if(loseSave){loseSave=false;return route.abort('failed')}
        }
        return reply(result)
      }catch(error){return reply({code:error.code,message:error.message},error.code==='42501'?403:409)}
    }catch(error){errors.push(error.message);return route.abort()}
  })
  const page=await context.newPage()
  page.on('pageerror',error=>errors.push(error.message))
  page.on('dialog',async dialog=>{errors.push(`Unexpected ${dialog.type()}: ${dialog.message()}`);await dialog.dismiss()})
  return{page,context}
}
const excel=(name,sheetName,rows)=>{
  const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),sheetName)
  return{name,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:XLSX.write(wb,{type:'buffer',bookType:'xlsx'})}
}
const header=['Número da Remessa','Tipo de problema','Dias','Base','Responsável']
const record=(id,days)=>[String(id).padStart(15,'0'),'Problema original',days,'F VZPA-SP','Responsavel sintetico']
const imports=[excel('retidos.xlsx','Retidos',[header,record(1,4),record(2,3),record(3,5)]),excel('sem-mov.xlsx','Sem movimentação',[header,record(1,10),record(4,9)])]
try{
  const {page,context}=await fixture()
  await page.goto(origin+retainedTestPath)
  await page.getByText('Nenhum registro salvo.',{exact:false}).waitFor()
  await page.locator('aside nav').getByRole('button',{name:'Retidos e sem movimentação',exact:true}).waitFor()
  assert.equal(await page.locator('aside nav').getByRole('button',{name:'Financeiro',exact:true}).count(),0)
  const upload=page.getByLabel('Importar relatórios',{exact:true})
  assert.equal(await page.getByRole('button',{name:'Atualizar lista',exact:true}).count(),0)
  await upload.setInputFiles([...imports,excel('invalido.xlsx','sheet0',[['Outro campo']])])
  await page.getByRole('alert').filter({hasText:'nenhuma aba'}).waitFor()
  assert.equal((await snapshot()).revision,0);assert.equal(await page.getByRole('button',{name:'Confirmar importação',exact:true}).count(),0)
  const picker=page.waitForEvent('filechooser')
  await page.getByRole('button',{name:'Importar relatórios',exact:true}).click()
  await (await picker).setFiles(imports)
  await page.getByRole('status').filter({hasText:'Importação salva'}).waitFor()
  const first=await snapshot();assert.equal(first.rows.length,3);assert.equal(first.revision,1)
  await page.reload();await page.getByText(/3 registros salvos/).waitFor()
  await page.getByRole('button',{name:'Tratar em lote (3)',exact:true}).click()
  let dialog=page.getByRole('dialog',{name:'Tratar remessas em lote',exact:true})
  const bulkFields=dialog.getByRole('textbox')
  assert.equal(await bulkFields.count(),3)
  await bulkFields.nth(0).fill('Primeira tratativa')
  await bulkFields.nth(0).press('Enter')
  assert.equal(await bulkFields.nth(1).evaluate(element=>document.activeElement===element),true)
  await bulkFields.nth(1).fill('Conferir com a base')
  await bulkFields.nth(1).press('Tab')
  assert.equal(await bulkFields.nth(2).evaluate(element=>document.activeElement===element),true)
  assert.equal((await snapshot()).revision,1)
  await dialog.getByRole('button',{name:'Salvar tratativas (2)',exact:true}).click()
  await page.getByRole('status').filter({hasText:'Tratativas salvas'}).waitFor()
  assert.equal((await snapshot()).revision,2)
  assert.equal(calls.filter(name=>name==='save_last_mile_retained_handling').length,1)
  const nextReport=excel('retidos-dia2.xlsx','Retidos',[header,record(1,2),record(5,4)])
  competeImport=true
  await upload.setInputFiles(nextReport)
  await page.getByRole('alert').filter({hasText:'A lista mudou'}).waitFor()
  assert.equal((await snapshot()).rows.length,3);assert.equal((await snapshot()).revision,3)
  assert.equal(await page.getByRole('button',{name:'Exportar',exact:true}).isDisabled(),true)
  await page.getByRole('button',{name:'Atualizar lista',exact:true}).click()
  await page.getByRole('status').filter({hasText:'Lista atualizada'}).waitFor()
  assert.equal((await snapshot()).revision,3,'Refresh never replays the prior files')
  await upload.setInputFiles(nextReport)
  await page.getByRole('status').filter({hasText:'Importação salva'}).waitFor()
  const second=await snapshot()
  assert.equal(second.revision,4);assert.equal(second.rows.length,4)
  assert.equal(second.rows.find(row=>row.shipment.endsWith('1')).handling,'Anotacao de outra sessao')
  assert.equal(second.rows.find(row=>row.shipment.endsWith('1')).days,2)
  assert.equal(second.rows.find(row=>row.shipment.endsWith('1')).imported_on,first.rows.find(row=>row.shipment.endsWith('1')).imported_on)
  assert.equal(second.rows.find(row=>row.shipment.endsWith('4')).analysis,'','An absent category must remain untouched')
  await page.getByRole('button',{name:'Editar 000000000000003',exact:true}).click()
  dialog=page.getByRole('dialog',{name:'Remessa 000000000000003',exact:true})
  assert.equal(await dialog.getByRole('textbox').count(),1,'Analysis has no editable field')
  await dialog.getByText(/Análise \(somente leitura\): Pacote saiu/).waitFor()
  await dialog.getByRole('button',{name:'Consultar histórico',exact:true}).click()
  await dialog.getByText(/Tratativas anteriores: Primeira tratativa/).waitFor()
  await dialog.getByText(/Análise salva: Pacote saiu da lista/).waitFor()
  await dialog.getByRole('button',{name:'Fechar',exact:true}).click()

  await page.getByRole('combobox',{name:/^Status/}).selectOption('Sem movimentação')
  const downloading=page.waitForEvent('download')
  await page.getByRole('button',{name:'Exportar',exact:true}).click()
  const download=await downloading
  assert.match(download.suggestedFilename(),/^Retidos_Sem_Movim_\d{8}_FVZPA-SP\.xlsx$/)
  const file=await readFile(await download.path()),wb=XLSX.read(file,{type:'buffer',cellStyles:true})
  const exported=XLSX.utils.sheet_to_json(wb.Sheets['Retidos e Sem Mov.'],{header:1})
  assert.deepEqual(exported.slice(1).map(row=>row[0]),['000000000000005','000000000000001','000000000000004'],'Export ignores filters and omits departures')
  await page.getByRole('combobox',{name:/^Status/}).selectOption('')

  await page.getByRole('button',{name:'Editar 000000000000005',exact:true}).click()
  dialog=page.getByRole('dialog',{name:'Remessa 000000000000005',exact:true})
  await dialog.getByLabel('Tratativas',{exact:true}).fill('Salvo mesmo com resposta perdida')
  competeSave=true;await dialog.getByRole('button',{name:'Salvar tratativas',exact:true}).click()
  await dialog.getByRole('alert').filter({hasText:'Atualize a lista'}).waitFor()
  assert.equal((await snapshot()).revision,5)
  await dialog.getByRole('button',{name:'Atualizar lista',exact:true}).click()
  await dialog.getByText('Tratativa atualmente salva: Concorrente').waitFor()
  assert.equal(await dialog.getByLabel('Tratativas',{exact:true}).inputValue(),'Salvo mesmo com resposta perdida')
  loseSave=true;await dialog.getByRole('button',{name:'Salvar tratativas',exact:true}).click()
  await dialog.getByRole('alert').filter({hasText:'Atualize a lista'}).waitFor()
  assert.equal((await snapshot()).revision,6)
  assert.equal(await dialog.getByRole('button',{name:'Salvar tratativas',exact:true}).isDisabled(),true)
  await dialog.getByRole('button',{name:'Atualizar lista',exact:true}).click()
  await dialog.getByRole('status').filter({hasText:'Lista atualizada'}).waitFor()
  assert.equal(await dialog.getByRole('textbox',{name:/^Tratativas/}).inputValue(),'Salvo mesmo com resposta perdida')
  assert.equal(await dialog.getByRole('button',{name:'Salvar tratativas',exact:true}).isDisabled(),true)
  await dialog.getByRole('button',{name:'Fechar',exact:true}).click()
  await page.screenshot({path:`${output}/retained-desktop.png`,fullPage:true})
  await context.close()

  const mobile=await fixture({mobile:true})
  await mobile.page.goto(origin+retainedTestPath)
  await mobile.page.getByText(/4 registros salvos/).waitFor()
  await mobile.page.getByRole('button',{name:'Editar 000000000000005',exact:true}).click()
  const mobileDialog=mobile.page.getByRole('dialog')
  assert.equal(await mobileDialog.getByRole('textbox',{name:/^Tratativas/}).inputValue(),'Salvo mesmo com resposta perdida')
  const bounds=await mobileDialog.boundingBox(),viewport=await mobile.page.evaluate(()=>({width:innerWidth,height:innerHeight}))
  assert.ok(bounds.x>=0&&bounds.y>=0&&bounds.x+bounds.width<=viewport.width+1&&bounds.y+bounds.height<=viewport.height+1)
  await mobileDialog.screenshot({path:`${output}/retained-mobile.png`})
  await mobileDialog.getByRole('button',{name:'Fechar',exact:true}).click()
  assert.ok(await mobile.page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1))
  failRead=true
  await mobile.page.reload()
  await mobile.page.getByRole('alert').filter({hasText:'Leitura temporariamente indisponivel'}).waitFor()
  assert.equal(await mobile.page.getByLabel('Importar relatórios',{exact:true}).isDisabled(),true)
  assert.equal(await mobile.page.getByRole('button',{name:'Exportar',exact:true}).isDisabled(),true)
  await mobile.page.getByRole('button',{name:'Atualizar lista',exact:true}).click()
  await mobile.page.getByText(/4 registros salvos/).waitFor()
  assert.equal(await mobile.page.getByLabel('Importar relatórios',{exact:true}).isDisabled(),false)
  await mobile.context.close()
  const denied=await fixture({allowed:false}),beforeCalls=calls.length
  await denied.page.goto(origin+retainedTestPath)
  await denied.page.getByRole('heading',{name:'Sem permissão',exact:true}).waitFor()
  assert.equal(calls.length,beforeCalls)
  assert.deepEqual(errors,[])
  await denied.context.close()
  console.log('PASS built App + local PostgreSQL: automatic multi-file import, keyboard bulk save, shared persistence, read-only analysis and departure history, export, stale-write recovery, lost save response, mobile and screen denial. No production traffic.')
}catch(error){
  console.error('Intercepted request/page errors:',errors)
  for(const context of browser.contexts())for(const page of context.pages())console.error(page.url(),await page.locator('body').innerText())
  throw error
}finally{await browser.close();await db.close()}
