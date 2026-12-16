import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import * as XLSX from 'xlsx'
import PizZip from 'pizzip'

const origin=process.env.MAIS_ENVIOS_BASE_URL||'http://127.0.0.1:5175'
const output='tmp/mais-envios-tests'
await mkdir(`${output}/screenshots`,{recursive:true})
const user={id:'11111111-1111-4111-8111-111111111111',email:'financeiro@example.invalid',aud:'authenticated'}
const jwt=['local',Buffer.from(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'test'].join('.')
const market='Id;Cliente;Telefone;E-mail;Atendente;Codigo de Rastreio;Marketplace;Data de Criacao\n001;Pessoa;0011;teste@example.invalid;Smart A;AB123456789BR;Loja;02/10/2026 10:00:00\n002;;;;Smart A;AB123456789BR;Loja;01/10/2026 10:00:00\n003;;;;Smart A;12345;Loja;03/10/2026 10:00:00\n004;;;;Smart A;BR123456789012A;Loja;04/10/2026 10:00:00'
const posting='Etiqueta;Status;Remetente;Destinatario;Data Criacao;Data Postagem;Peso;Servico;Valor\nP1;Entregue;Origem;Destino;2026-10-01;2026-10-02;1;Servico;100,00\np1;Entregue;Origem;Destino;2026-10-01;2026-10-02;1;Servico;100,00\nP2;Etiqueta expirada;Origem;Destino;2026-10-01;2026-10-02;1;Servico;50,00\nP3;Em transito;Origem;Destino;2026-10-01;2026-10-02;1;Servico;10,00'
const browser=await chromium.launch({channel:'msedge',headless:true})
const diagnostics=[]
async function fixture({mobile=false,manage=true,cadastros=manage,active=true,admin=false,source=[]}={}){
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'})
  const state={records:structuredClone(source),logs:[],recipients:[],writes:[],sends:[],reviews:[],errors:[],loseInsert:false,registrations:[{id:'33333333-3333-4333-8333-333333333333',smart:'Smart A',email:'a@example.invalid',responsavel:'Pessoa A'},{id:'44444444-4444-4444-8444-444444444444',smart:'Smart B',email:'b@example.invalid',responsavel:'Pessoa B'}]}
  state.templates={};state.mailActions=[];state.failSmart='';state.failTemplate=false;state.testRecipient=null
  await context.addInitScript(({origin,user,jwt})=>{if(location.origin===origin)localStorage.setItem('sb-hcpvmahmiqipghceylle-auth-token',JSON.stringify({access_token:jwt,refresh_token:'local-only',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,user}))},{origin,user,jwt})
  await context.routeWebSocket('**/*',socket=>{if(new URL(socket.url()).origin===origin.replace('http:','ws:'))socket.connectToServer();else socket.close()})
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url())
    const json=(data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)})
    try{
      if(url.origin===origin && ['/node_modules/pdfjs-dist/build/pdf.mjs','/node_modules/pdfjs-dist/build/pdf.worker.mjs'].includes(url.pathname)) {
        return route.fulfill({contentType:'text/javascript',body:await readFile(`node_modules/pdfjs-dist/build/${url.pathname.split('/').at(-1)}`)})
      }
      if(url.hostname==='hcpvmahmiqipghceylle.supabase.co'){
        if(url.pathname==='/auth/v1/user')return json(user)
        assert.ok(url.pathname.startsWith('/rest/v1/'))
        const table=url.pathname.split('/').at(-1)
        if(table==='user_profiles')return json({...user,role:admin?'admin':'operador',is_active:active})
        if(table==='user_module_permissions')return json({user_id:user.id,financeiro_view:true,financeiro_manage:manage,cadastros_view:cadastros})
        assert.ok(active,'Inactive user fetched finance data')
        if(table==='email_templates'){
          if(request.method()==='POST'){
            assert.ok(manage)
            if(state.failTemplate)return json({message:'Falha sintetica ao salvar modelo' },503)
            const template=request.postDataJSON()
            assert.equal(template.key,'mais_envios_closing');assert.equal(template.updated_by,user.id)
            state.templates[template.key]=template
            return json(template,201)
          }
          assert.equal(url.searchParams.get('key'),'eq.mais_envios_closing')
          return json(state.templates.mais_envios_closing??null)
        }
        if(table==='mais_envios_registrations')return json(state.registrations)
        if(table==='drops'){
          assert.ok(manage&&cadastros)
          assert.equal(request.method(),'GET')
          assert.equal(url.searchParams.get('registration_type'),'eq.drop_off')
          assert.match(url.searchParams.get('or'),/cnpj\.match\.\^/)
          return json(state.drops??[])
        }
        if(table==='mais_envios_closing_mail')return json(state.logs)
        if(table==='mais_envios_mail_recipients')return json(state.recipients)
        if(table==='save_mais_envios_mail_recipient'){
          const body=request.postDataJSON()
          assert.ok(manage)
          assert.equal(body.p_closing_id,state.records[0].id)
          assert.equal(body.p_smart_key,'smart b')
          assert.equal(body.p_expected,'')
          state.recipients.push({smart_key:body.p_smart_key,recipient:body.p_recipient})
          return json(body.p_recipient)
        }
        assert.equal(table,'mais_envios_closings','No other business tables may be read or changed')
        if(request.method()==='POST'){
          assert.ok(manage)
          const record=request.postDataJSON()
          assert.equal(record.created_by,user.id)
          assert.ok(!record.rows.some(row=>row.validity==='pending'))
          state.writes.push(record)
          state.records.push({...record,created_at:'2026-11-09T12:00:00Z',rows:record.rows.map(row=>Object.fromEntries(Object.entries(row).reverse()))})
          if(state.loseInsert){state.loseInsert=false;return route.abort('failed')}
          return json(state.records.at(-1),201)
        }
        assert.equal(request.method(),'GET')
        const id=url.searchParams.get('id')?.replace(/^eq\./,'')
        if(id)return json(state.records.find(row=>row.id===id)??null)
        const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||100)
        return json(state.records.slice(offset,offset+limit))
      }
      assert.equal(url.origin,origin,`External request ${url.origin}`)
      if(url.pathname==='/api/financial/mais-envios'){
        assert.ok(active&&manage);assert.equal(request.headers().authorization,`Bearer ${jwt}`)
        const payload=request.postDataJSON(),closing=state.records.find(row=>row.id===payload.closingId)
        if(payload.mode==='configuration'){
          state.mailActions.push(payload)
          return json({configured:true,from:'sender@example.invalid',testRecipient:state.testRecipient})
        }
        if(payload.mode==='verify'){
          assert.ok(admin);state.mailActions.push(payload)
          return json({status:'verified',message:'Conexao verificada. Nenhum e-mail enviado.'})
        }
        if(payload.mode==='review'){
          assert.ok(admin&&closing)
          if(payload.sampleSmart){
            assert.equal(payload.reviewerId,user.id);assert.equal(payload.confirmReview,true)
            assert.ok(payload.subject&&payload.body)
          }else assert.deepEqual(payload,{mode:'review',closingId:closing.id,confirmReview:true})
          state.reviews.push(payload)
          return json({status:'aceito',duplicate:false})
        }
        assert.ok(closing)
        const key=payload.smart.toLowerCase(),contact=closing.contacts.find(contact=>contact.smart===payload.smart)
        assert.ok(contact);assert.ok(payload.subject&&payload.body)
        assert.equal(payload.expectedRecipient,state.recipients.find(row=>row.smart_key===key)?.recipient??contact.email)
        state.sends.push(payload)
        if(state.failSmart===payload.smart){
          state.logs.push({smart_key:key,status:'incerto',error_message:'Conexao interrompida. Confira a caixa remetente.'})
          return json({status:'incerto',error:'Conexao interrompida. Confira a caixa remetente.'},502)
        }
        state.logs.push({smart_key:key,status:'aceito'})
        return json({status:'aceito',duplicate:false})
      }
      assert.ok(!url.pathname.startsWith('/api/'),`Unmocked API ${url.pathname}`)
      return route.continue()
    }catch(error){state.errors.push(error.message);return route.abort()}
  })
  const page=await context.newPage();diagnostics.push({page,state});page.on('pageerror',error=>state.errors.push(error.message))
  return{page,context,state}
}
const download=async(page,button)=>{
  const waiting=page.waitForEvent('download');await button.click();const file=await waiting,path=`${output}/${file.suggestedFilename()}`;await file.saveAs(path);return readFile(path)
}
try{
  const {page,context,state}=await fixture()
  await page.goto(`${origin}/financeiro/mais-envios/pagamento-total`)
  const sidebar=page.locator('aside nav')
  await sidebar.getByRole('button',{name:'Fechamento',exact:true}).waitFor()
  assert.equal(await sidebar.getByRole('button',{name:'Finanças',exact:true}).count(),0)
  assert.equal(await sidebar.getByRole('button',{name:'Financeiro',exact:true}).count(),0)
  assert.equal(await sidebar.getByRole('button',{name:'Mais Envios',exact:true}).getAttribute('aria-expanded'),'true')
  await sidebar.getByRole('button',{name:'iMile',exact:true}).click()
  await sidebar.getByRole('group',{name:'Fechamento iMile',exact:true}).getByRole('button',{name:'Importar base',exact:true}).waitFor()
  assert.equal(await sidebar.getByRole('group',{name:'Fechamento Mais Envios',exact:true}).count(),0)
  const company=await sidebar.getByRole('button',{name:'iMile',exact:true}).boundingBox(),entry=await sidebar.getByRole('group',{name:'Fechamento iMile',exact:true}).getByRole('button',{name:'Pagamento Total',exact:true}).boundingBox()
  assert.ok(entry.x>company.x+10,'Company links must be visibly indented')
  await sidebar.getByRole('button',{name:'J&T Express',exact:true}).click()
  assert.equal(await sidebar.getByRole('group',{name:'Fechamento J&T Express',exact:true}).getByRole('button',{name:'Pagamento total',exact:true}).isEnabled(),true)
  await sidebar.getByRole('button',{name:'Mais Envios',exact:true}).click()
  await sidebar.getByRole('group',{name:'Fechamento Mais Envios',exact:true}).getByRole('button',{name:'Pagamento total',exact:true}).click()
  await sidebar.getByRole('group',{name:'Fechamento Mais Envios',exact:true}).getByRole('button',{name:'Pagamento detalhes',exact:true}).click()
  await page.waitForURL(url=>url.pathname==='/financeiro/mais-envios/pagamento-detalhes')
  await sidebar.getByRole('button',{name:'iMile',exact:true}).click()
  await page.goBack()
  await sidebar.locator('button[aria-label="Mais Envios"][aria-expanded="true"]').waitFor()
  await page.reload()
  await sidebar.locator('button[aria-label="Mais Envios"][aria-expanded="true"]').waitFor()
  await page.screenshot({path:`${output}/screenshots/closing-menu-desktop.png`,fullPage:true})
  await page.getByRole('button',{name:'Novo fechamento',exact:true}).click()
  await page.getByLabel('Periodo Mais Envios',{exact:true}).fill('Outubro/2026')
  const [postingHeader,...postingRows]=posting.split('\n')
  const csvFile=(name,text)=>({name,mimeType:'text/csv',buffer:Buffer.from(text)})
  await page.getByLabel('Importar CSVs Mais Envios',{exact:true}).setInputFiles([
    csvFile('postagens-a.csv',`${postingHeader};Smart\nPA;Entregue;;;;;1;Servico;0,10;Smárt A`),
    csvFile('postagens-b.csv',[`${postingHeader};smart`,...postingRows.map(row=>`${row};Smart B`)].join('\n')),
    csvFile('marketplace.csv',market),
  ])
  await page.getByRole('status').filter({hasText:'8 linhas importadas. 1 etiquetas'}).waitFor()
  assert.equal(await page.getByLabel('Smart das postagens',{exact:true}).inputValue(),'')
  assert.equal(await page.getByRole('button',{name:'Confirmar fechamento',exact:true}).isDisabled(),true)
  assert.equal(await page.getByRole('button',{name:'Preparar CNAB',exact:true}).count(),0)
  assert.equal(state.writes.length,0)
  await page.getByRole('navigation',{name:'Financeiro Mais Envios',exact:true}).getByRole('link',{name:'Pagamento detalhes',exact:true}).click()
  const manual=page.locator('tbody tr').filter({has:page.locator('input[value="12345"]')})
  await manual.locator('select').selectOption('valid')
  const correction=page.locator('tbody tr').filter({has:page.locator('input[value="BR123456789012A"]')})
  const correctionLabel=await correction.locator('input[aria-label^="Codigo"]').getAttribute('aria-label')
  await correction.getByRole('textbox').last().fill('99999')
  await page.getByLabel(correctionLabel.replace('Codigo ','Validacao '),{exact:true}).selectOption('invalid')
  await page.getByLabel('Tipo',{exact:true}).selectOption('posting')
  await page.locator('tbody tr').filter({hasText:'Em transito'}).locator('select').selectOption('invalid')
  assert.equal(await page.getByRole('button',{name:'Confirmar fechamento',exact:true}).isEnabled(),true)
  const excel=await download(page,page.getByRole('button',{name:'Excel',exact:true}))
  const workbook=XLSX.read(excel,{type:'buffer'})
  assert.deepEqual(workbook.SheetNames,['Marketplace','Postagens','Resumo Final'])
  assert.equal(workbook.Sheets.Marketplace.B2.v,'001');assert.equal(workbook.Sheets.Marketplace.B2.t,'s')
  await page.getByRole('navigation',{name:'Financeiro Mais Envios',exact:true}).getByRole('link',{name:'Pagamento total',exact:true}).click()
  await page.getByRole('row').filter({hasText:'Smart A'}).getByText('R$\u00a00,10',{exact:true}).waitFor()
  await page.getByRole('row').filter({hasText:'Smart B'}).getByText('R$\u00a085,00',{exact:true}).first().waitFor()
  const pdf=await download(page,page.getByRole('button',{name:'PDF Smart A',exact:true}))
  assert.ok(pdf.subarray(0,5).equals(Buffer.from('%PDF-')))
  const pdfCheck=await page.evaluate(async bytes=>{
    const pdfjs=await import('/node_modules/pdfjs-dist/build/pdf.mjs');pdfjs.GlobalWorkerOptions.workerSrc='/node_modules/pdfjs-dist/build/pdf.worker.mjs'
    const pdf=await pdfjs.getDocument({data:new Uint8Array(bytes),useSystemFonts:true}).promise
    const page=await pdf.getPage(1),text=(await page.getTextContent()).items.map(item=>item.str).join(' ')
    const canvas=document.createElement('canvas'),viewport=page.getViewport({scale:1.3});canvas.id='me-pdf-test';canvas.width=viewport.width;canvas.height=viewport.height;canvas.style.cssText='display:block;position:relative;z-index:9999;background:white'
    document.body.prepend(canvas);await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise
    const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
    let yellow=0,ink=0;for(let index=0;index<pixels.length;index+=4){if(pixels[index]>220&&pixels[index+1]>200&&pixels[index+2]<80)yellow++;if(pixels[index]<100&&pixels[index+1]<100&&pixels[index+2]<100)ink++}
    return{text,pages:pdf.numPages,width:viewport.width,height:viewport.height,yellow,ink}
  },[...pdf])
  assert.ok(pdfCheck.text.indexOf('POSTAGENS PAGAS')<pdfCheck.text.indexOf('OBJETOS MARKETPLACE'))
  assert.ok(pdfCheck.text.includes('Smart A'));assert.ok(pdfCheck.text.includes('+Envios paga para Smart'))
  assert.ok(pdfCheck.width<pdfCheck.height&&pdfCheck.yellow>1000&&pdfCheck.ink>1000,JSON.stringify(pdfCheck))
  await page.locator('#me-pdf-test').screenshot({path:`${output}/screenshots/pdf-smart-a.png`});await page.locator('#me-pdf-test').evaluate(element=>element.remove())
  const zip=await download(page,page.getByRole('button',{name:'PDFs (ZIP)',exact:true}));assert.equal(zip.subarray(0,2).toString(),'PK')
  const eml=await download(page,page.getByRole('button',{name:'Rascunho Smart A',exact:true}));assert.ok(eml.toString().includes('X-Unsent: 1'));assert.ok(eml.toString().includes('To: a@example.invalid'));assert.ok(eml.toString().includes('application/pdf'));assert.equal(state.sends.length,0)
  state.loseInsert=true;page.once('dialog',dialog=>dialog.accept())
  await page.getByLabel('E-mail Smart B',{exact:true}).fill('')
  await page.getByRole('button',{name:'Confirmar fechamento',exact:true}).click()
  await page.getByRole('status').filter({hasText:'Fechamento confirmado.'}).waitFor()
  assert.equal(state.records.length,1);assert.equal(state.writes.length,1)
  const stored=structuredClone(state.records[0])
  assert.equal(stored.rows.find(row=>row.originalCode==='BR123456789012A').code,'99999')
  assert.equal(stored.contacts.find(row=>row.smart==='Smart A').email,'a@example.invalid')
  state.registrations[0].email='alterado@example.invalid'
  await page.screenshot({path:`${output}/screenshots/summary-desktop.png`,fullPage:true})
  await page.reload();await page.getByLabel('Fechamento salvo',{exact:true}).selectOption(stored.id)
  state.registrations[0].cnpj='11222333000181'
  state.drops=[{cnpj:'11.222.333/0001-81',cpf:null,pix_key:'pix@example.invalid',pix_holder_name:'Titular A',pix_key_type:null,is_active:true}]
  const cnab=page.getByRole('region',{name:'CNAB Banco Inter'})
  await cnab.getByRole('button',{name:'Preparar CNAB'}).click()
  await cnab.getByText('Pendente: Informe o CPF ou CNPJ do titular da chave Pix',{exact:true}).waitFor()
  assert.equal(await cnab.locator('fieldset').count(),1)
  assert.equal(await cnab.getByLabel('Chave Pix',{exact:true}).inputValue(),'pix@example.invalid')
  assert.equal(await cnab.getByLabel('CPF/CNPJ do titular',{exact:true}).inputValue(),'')
  const cnabButton=cnab.getByRole('button',{name:'Baixar CNAB Banco Inter'})
  assert.equal(await cnabButton.isDisabled(),true)
  page.once('dialog',dialog=>{assert.match(dialog.message(),/NAO IMPORTAR NO BANCO/);return dialog.accept()})
  const reviewDraft=(await download(page,cnab.getByRole('button',{name:'Baixar rascunho CNAB (nao bancario)',exact:true}))).toString()
  assert.ok(reviewDraft.startsWith('RASCUNHO CNAB - NAO IMPORTAR NO BANCO'))
  const draftRecords=reviewDraft.split('\r\n').slice(reviewDraft.split('\r\n').findIndex(line=>line.startsWith('--- REGISTROS'))+1,-1)
  assert.equal(draftRecords.length,6);assert.ok(draftRecords.every(line=>line.length===240))
  assert.equal(draftRecords[2].slice(93,101),' '.repeat(8));assert.equal(draftRecords[3].slice(14,32),' '.repeat(18))
  assert.equal(draftRecords[3].slice(127,226),' '.repeat(99));assert.equal(draftRecords[2].slice(119,134),'000000000000092')
  assert.equal(await cnabButton.isDisabled(),true)
  await cnab.getByLabel('CPF/CNPJ do titular',{exact:true}).fill('52998224725')
  if (!await cnab.getByLabel('CPF/CNPJ do titular',{exact:true}).isVisible()) await cnab.getByText('Dados do beneficiário',{exact:true}).click()
  await cnab.getByLabel('Data de pagamento',{exact:true}).fill('2026-12-17')
  assert.equal(await cnabButton.isDisabled(),true)
  await cnab.getByRole('checkbox').check()
  const remittance=(await download(page,cnabButton)).toString().trimEnd().split('\r\n')
  assert.equal(remittance.length,6)
  assert.equal(remittance[2].slice(93,101),'17122026')
  assert.equal(remittance[3].slice(14,32),'02 100052998224725')
  assert.equal(remittance[2].slice(119,134),'000000000000092')
  Object.assign(state.registrations[0],{pix_key:'smart@example.invalid',pix_key_type:'E-mail',pix_holder_name:'Titular Smart',pix_holder_document:'52998224725'})
  page.once('dialog',dialog=>dialog.accept())
  await cnab.getByRole('button',{name:'Atualizar dados Pix'}).click()
  await cnab.getByText('Pix do cadastro Mais Envios',{exact:true}).waitFor()
  await cnab.getByRole('checkbox').check()
  const smartRemittance=(await download(page,cnabButton)).toString().split('\r\n')
  assert.equal(smartRemittance[3].slice(127,226).trim(),'SMART@EXAMPLE.INVALID')
  assert.equal(smartRemittance[2].slice(119,134),'000000000000092')
  assert.equal(state.writes.length,1)
  assert.equal(state.sends.length,0)
  await page.getByText('Contatos e e-mail do fechamento',{exact:true}).click()
  assert.equal(await page.getByLabel('E-mail Smart A',{exact:true}).inputValue(),'a@example.invalid')
  const smartB=page.locator('fieldset').filter({has:page.getByLabel('E-mail Smart B',{exact:true})})
  await smartB.getByText('Sugestao do cadastro. Confira antes de salvar.').waitFor()
  assert.equal(await smartB.getByLabel('E-mail Smart B',{exact:true}).inputValue(),'b@example.invalid')
  assert.equal(await page.getByRole('button',{name:'Enviar e-mail Smart B',exact:true}).isDisabled(),true)
  await smartB.getByRole('button',{name:'Salvar e-mail'}).click()
  await page.getByRole('status').filter({hasText:'Destinatario salvo.'}).waitFor()
  assert.equal(state.sends.length,0)
  await page.reload();await page.getByLabel('Fechamento salvo',{exact:true}).selectOption(stored.id)
  const correctedDraft=await download(page,page.getByRole('button',{name:'Rascunho Smart B',exact:true}))
  assert.match(correctedDraft.toString(),/To: b@example.invalid/)
  page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'Enviar e-mail Smart A',exact:true}).click()
  await page.getByRole('status').filter({hasText:'E-mail aceito pelo provedor'}).waitFor()
  assert.equal(state.sends.length,1);assert.equal(await page.getByRole('button',{name:'Enviar e-mail Smart A',exact:true}).isDisabled(),true)
  await page.getByRole('button',{name:'Novo fechamento',exact:true}).click();await page.getByLabel('Periodo Mais Envios',{exact:true}).fill('Novembro/2026')
  await page.getByLabel('Importar CSVs Mais Envios',{exact:true}).setInputFiles({name:'repeat.csv',mimeType:'text/csv',buffer:Buffer.from(market.split('\n').slice(0,2).join('\n'))})
  await page.getByRole('navigation',{name:'Financeiro Mais Envios',exact:true}).getByRole('link',{name:'Pagamento detalhes',exact:true}).click()
  await page.getByLabel('Validacao',{exact:true}).selectOption('duplicate')
  await page.locator('tbody select[aria-label^="Validacao"]').first().waitFor()
  assert.equal(await page.locator('tbody select[aria-label^="Validacao"]').first().inputValue(),'duplicate')
  assert.deepEqual(state.records[0],stored)
  assert.deepEqual(state.errors,[])
  assert.equal(await page.getByText('Enviar documentos para revisão',{exact:true}).count(),0)
  await context.close()
  const review=await fixture({admin:true,source:[stored]})
  await review.page.goto(`${origin}/financeiro/mais-envios/pagamento-total`)
  await review.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(stored.id)
  await review.page.getByText('Enviar documentos para revisão',{exact:true}).click()
  const sendReview=review.page.getByRole('button',{name:'Enviar PDFs e rascunho CNAB',exact:true})
  review.page.once('dialog',dialog=>dialog.dismiss())
  await sendReview.click();assert.equal(review.state.reviews.length,0)
  review.page.once('dialog',dialog=>{
    assert.match(dialog.message(),/fabioaf9@gmail\.com/)
    assert.match(dialog.message(),/NÃO IMPORTAR NO BANCO/)
    return dialog.accept()
  })
  await sendReview.click()
  await review.page.getByRole('status').filter({hasText:'O provedor aceitou os PDFs e o rascunho CNAB'}).waitFor()
  assert.equal(review.state.reviews.length,1)
  assert.equal(await review.page.getByRole('button',{name:'Revisão aceita pelo provedor',exact:true}).isDisabled(),true)
  assert.equal(review.state.writes.length,0);assert.equal(review.state.sends.length,0)
  assert.deepEqual(review.state.errors,[]);assert.deepEqual(review.state.records,[stored])
  await review.context.close()
  const outbound=structuredClone(stored)
  outbound.contacts.find(contact=>contact.smart==='Smart B').email='b@example.invalid'
  const extra=structuredClone(outbound.rows.find(row=>row.kind==='marketplace'&&row.validity==='valid'))
  Object.assign(extra,{id:crypto.randomUUID(),smart:'Smart C',code:'AB123456780BR',originalCode:'AB123456780BR'})
  extra.values[4]=extra.smart;extra.values[5]=extra.code
  outbound.rows.push(extra);outbound.contacts.push({smart:'Smart C',email:'c@example.invalid',responsible:'Pessoa C',registrationId:null})
  const editor=await fixture({admin:true,source:[outbound]})
  await editor.page.goto(`${origin}/financeiro/mais-envios/pagamento-total`)
  await editor.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(outbound.id)
  const panel=editor.page.getByRole('region',{name:'Enviar fechamento por e-mail',exact:true})
  await panel.getByLabel('Assunto Mais Envios',{exact:true}).fill('Novo fechamento - {periodo}')
  await panel.getByLabel('Texto Mais Envios',{exact:true}).fill('Texto editado para {periodo}.\nFavor conferir o PDF.')
  const edited={subject:`Novo fechamento - ${outbound.period}`,body:`Texto editado para ${outbound.period}.\nFavor conferir o PDF.`}
  for(const name of['Verificar conexao','Enviar teste','Salvar modelo','Baixar rascunhos Outlook','Enviar e-mails']) assert.equal(await panel.getByRole('button',{name,exact:true}).isVisible(),true)
  await panel.getByRole('button',{name:'Salvar modelo',exact:true}).click()
  await editor.page.getByRole('status').filter({hasText:'Modelo Mais Envios salvo.'}).waitFor()
  assert.equal(editor.state.sends.length,0)
  await editor.page.reload();await editor.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(outbound.id)
  await panel.getByRole('button',{name:'Salvar modelo',exact:true}).waitFor()
  await editor.page.waitForFunction(()=>document.querySelector('[aria-label="Assunto Mais Envios"]')?.value==='Novo fechamento - {periodo}')
  assert.equal(await panel.getByLabel('Texto Mais Envios',{exact:true}).inputValue(),'Texto editado para {periodo}.\nFavor conferir o PDF.')
  editor.state.failTemplate=true
  await panel.getByRole('button',{name:'Salvar modelo',exact:true}).click()
  await editor.page.getByRole('alert').filter({hasText:'Falha sintetica ao salvar modelo'}).waitFor()
  editor.state.failTemplate=false
  await panel.getByRole('button',{name:'Verificar conexao',exact:true}).click()
  await editor.page.getByRole('status').filter({hasText:'Conexao verificada.'}).waitFor()
  assert.equal(editor.state.sends.length,0);assert.equal(editor.state.reviews.length,0)
  editor.page.once('dialog',dialog=>dialog.dismiss())
  await panel.getByRole('button',{name:'Enviar teste',exact:true}).click()
  assert.equal(editor.state.reviews.length,0)
  editor.page.once('dialog',dialog=>{assert.match(dialog.message(),/financeiro@example.invalid/);assert.match(dialog.message(),/Nenhum cliente/);return dialog.accept()})
  await panel.getByRole('button',{name:'Enviar teste',exact:true}).click()
  await editor.page.getByRole('status').filter({hasText:'Teste aceito pelo provedor'}).waitFor()
  assert.equal(editor.state.reviews.length,1);assert.equal(editor.state.sends.length,0);assert.equal(editor.state.logs.length,0)
  assert.equal(editor.state.reviews[0].subject,edited.subject);assert.equal(editor.state.reviews[0].body,edited.body)
  const editedDraft=await download(editor.page,editor.page.getByRole('button',{name:'Rascunho Smart A',exact:true}))
  assert.ok(editedDraft.toString().includes(Buffer.from(edited.subject).toString('base64')))
  assert.ok(editedDraft.toString().includes(Buffer.from(edited.body).toString('base64')))
  await panel.getByLabel('Selecionar e-mail Smart A',{exact:true}).check()
  await panel.getByLabel('Selecionar e-mail Smart B',{exact:true}).check()
  const outlookZip=new PizZip(await download(editor.page,panel.getByRole('button',{name:'Baixar rascunhos Outlook',exact:true})))
  assert.equal(Object.keys(outlookZip.files).length,2)
  Object.values(outlookZip.files).forEach(file=>{assert.ok(file.asText().includes(Buffer.from(edited.subject).toString('base64')));assert.ok(file.asText().includes('application/pdf'))})
  assert.equal(editor.state.sends.length,0)
  editor.state.testRecipient='admin-only@example.invalid'
  await panel.getByRole('button',{name:'Enviar e-mails',exact:true}).click()
  await editor.page.getByRole('alert').filter({hasText:'MAIL_TEST_RECIPIENT'}).waitFor()
  assert.equal(editor.state.sends.length,0);editor.state.testRecipient=null
  const cancelledBatch=editor.page.waitForEvent('dialog')
  await panel.getByRole('button',{name:'Enviar e-mails',exact:true}).click()
  await (await cancelledBatch).dismiss()
  assert.equal(editor.state.sends.length,0)
  editor.page.once('dialog',dialog=>{
    assert.match(dialog.message(),/Smart A: a@example.invalid/);assert.match(dialog.message(),/Smart B: b@example.invalid/)
    assert.ok(!dialog.message().includes('c@example.invalid'));assert.ok(dialog.message().includes(edited.subject))
    return dialog.accept()
  })
  await panel.getByRole('button',{name:'Enviar e-mails',exact:true}).click()
  await editor.page.getByRole('status').filter({hasText:'2 e-mail(s) aceito(s)'}).waitFor()
  assert.deepEqual(editor.state.sends.map(row=>row.smart),['Smart A','Smart B'])
  for(const sent of editor.state.sends){assert.equal(sent.subject,edited.subject);assert.equal(sent.body,edited.body)}
  assert.equal(await panel.getByLabel('Selecionar e-mail Smart A',{exact:true}).isDisabled(),true)
  assert.equal(await panel.getByLabel('Selecionar e-mail Smart C',{exact:true}).isEnabled(),true)
  assert.deepEqual(editor.state.records,[outbound]);assert.equal(editor.state.writes.length,0);assert.deepEqual(editor.state.errors,[])
  await editor.page.screenshot({path:`output/screenshots/email-operational-desktop.png`.replace('output',output),fullPage:true})
  await editor.context.close()
  const mobileEditor=await fixture({mobile:true,admin:true,source:[outbound]})
  await mobileEditor.page.goto(`${origin}/financeiro/mais-envios/pagamento-total`)
  await mobileEditor.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(outbound.id)
  const mobilePanel=mobileEditor.page.getByRole('region',{name:'Enviar fechamento por e-mail',exact:true})
  await mobilePanel.getByLabel('Assunto Mais Envios',{exact:true}).fill('Teste em celular')
  await mobilePanel.getByRole('button',{name:'Salvar modelo',exact:true}).click()
  await mobileEditor.page.getByRole('status').filter({hasText:'Modelo Mais Envios salvo.'}).waitFor()
  await mobileEditor.page.reload();await mobileEditor.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(outbound.id)
  await mobileEditor.page.waitForFunction(()=>document.querySelector('[aria-label="Assunto Mais Envios"]')?.value==='Teste em celular')
  await mobilePanel.getByLabel('Selecionar e-mail Smart A',{exact:true}).check()
  assert.equal(await mobilePanel.getByRole('button',{name:'Enviar e-mails',exact:true}).isEnabled(),true)
  assert.ok(await mobileEditor.page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1))
  await mobilePanel.screenshot({path:`output/screenshots/email-operational-mobile.png`.replace('output',output)})
  assert.deepEqual(mobileEditor.state.errors,[]);assert.equal(mobileEditor.state.sends.length,0)
  await mobileEditor.context.close()
  const partial=await fixture({source:[outbound]})
  partial.state.failSmart='Smart B'
  await partial.page.goto(`${origin}/financeiro/mais-envios/pagamento-detalhes`)
  await partial.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(outbound.id)
  const partialPanel=partial.page.getByRole('region',{name:'Enviar fechamento por e-mail',exact:true})
  await partialPanel.getByLabel('Selecionar todos os aptos',{exact:true}).check()
  partial.page.once('dialog',dialog=>dialog.accept())
  await partialPanel.getByRole('button',{name:'Enviar e-mails',exact:true}).click()
  await partial.page.getByRole('alert').filter({hasText:'Lote interrompido: 1 de 3'}).waitFor()
  assert.deepEqual(partial.state.sends.map(row=>row.smart),['Smart A','Smart B'])
  assert.equal(await partialPanel.getByLabel('Selecionar e-mail Smart B',{exact:true}).isDisabled(),true)
  assert.equal(await partialPanel.getByLabel('Selecionar e-mail Smart C',{exact:true}).isEnabled(),true)
  assert.equal(await partialPanel.getByRole('button',{name:'Enviar teste',exact:true}).count(),0)
  assert.deepEqual(partial.state.errors,[]);assert.deepEqual(partial.state.records,[outbound])
  await partial.context.close()
  for(const mobile of[true,false]){
    const viewer=await fixture({mobile,manage:false,source:[stored]})
    await viewer.page.goto(`${origin}/financeiro/mais-envios/pagamento-total`);await viewer.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(stored.id)
    await viewer.page.getByRole('button',{name:'PDF Smart A',exact:true}).waitFor()
    assert.equal(await viewer.page.getByRole('button',{name:'Novo fechamento',exact:true}).count(),0)
    assert.equal(await viewer.page.getByRole('button',{name:'Preparar CNAB',exact:true}).count(),0)
    assert.equal(await viewer.page.getByRole('button',{name:'Enviar e-mail Smart A',exact:true}).count(),0)
    const geometry=await viewer.page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}))
    assert.ok(geometry.scroll<=geometry.width+1,JSON.stringify(geometry))
    await viewer.page.screenshot({path:`${output}/screenshots/viewer-${mobile?'mobile':'desktop'}.png`,fullPage:true})
    if(!mobile){
      await viewer.page.setViewportSize({width:800,height:900})
      assert.equal(await viewer.page.locator('.nav-closing-companies').evaluate(element=>getComputedStyle(element).display),'grid')
      assert.equal(await viewer.page.locator('.nav-closing-companies > .nav-company').first().evaluate(element=>getComputedStyle(element).display),'flex')
      await viewer.page.locator('.app > aside').screenshot({path:`${output}/screenshots/closing-menu-800.png`})
    }
    const financeOnly=await fixture({cadastros:false,source:[stored]})
    await financeOnly.page.goto(`${origin}/financeiro/mais-envios/pagamento-total`)
    await financeOnly.page.getByLabel('Fechamento salvo',{exact:true}).selectOption(stored.id)
    assert.equal(await financeOnly.page.getByRole('button',{name:'Preparar CNAB',exact:true}).count(),0)
    assert.deepEqual(financeOnly.state.errors,[]);await financeOnly.context.close()
    assert.deepEqual(viewer.state.errors,[]);assert.equal(viewer.state.writes.length,0);await viewer.context.close()
  }
  const inactive=await fixture({active:false})
  await inactive.page.goto(`${origin}/financeiro/mais-envios/pagamento-total`);await inactive.page.getByRole('heading',{name:'Acesso restrito',exact:true}).waitFor()
  assert.deepEqual(inactive.state.errors,[]);await inactive.context.close()
  console.log('PASS built App Mais Envios: editable saved closing, model persistence on desktop/mobile, edited EML/ZIP and selected-client sends, cancelled batches, administrative sample, test-recipient restriction, uncertain batch stop, valid/draft CNAB downloads; preserved CSV/PDF/XLSX, immutable snapshots, recipients, permissions and send-once behavior. No real writes, payments or emails.')
}catch(error){
  for(const{page,state}of diagnostics.filter(({page})=>!page.isClosed())){console.error(JSON.stringify({errors:state.errors,writes:state.writes.length,sends:state.sends.length}),await page.locator('body').innerText());await page.screenshot({path:`output/screenshots/failure.png`.replace('output',output),fullPage:true})}
  throw error
}finally{await browser.close()}