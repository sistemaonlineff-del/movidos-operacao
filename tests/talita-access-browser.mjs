import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import * as XLSX from 'xlsx'

const origin=process.env.TALITA_BASE_URL||'http://127.0.0.1:5187'
const output='tmp/talita-access'
await mkdir(output,{recursive:true})
const browser=await chromium.launch({channel:'msedge'})
const id='11111111-1111-4111-8111-111111111111',staffId='22222222-2222-4222-8222-222222222222'
const jwt=[Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'test'].join('.')
async function fixture({logged=true,owner=false,mobile=false}={}) {
  const context=await browser.newContext({viewport:{width:mobile?390:1440,height:mobile?844:1000},serviceWorkers:'block'})
  const user={id,email:owner?'fabioaf9@gmail.com':'staff@example.invalid',aud:'authenticated'}
  const state={grants:{},version:2,role:owner?'admin':'operador',profileEmail:user.email,errors:[],reads:[],deniedReads:[],imports:[],drivers:[],driverWrites:[],auth:[],failRecovery:false,failPassword:false,permissionWrites:[],deletes:[]}
  const staff={id:staffId,email:'other@example.invalid',full_name:'Outro usuário',role:'operador',is_active:true,login_deleted_at:null}
  let staffPermissions={user_id:staffId,screen_access:{},screen_access_version:2,updated_at:'2026-12-16T00:00:00Z'}
  await context.addInitScript(({origin,user,jwt,logged})=>{
    if(location.origin===origin&&logged)localStorage.setItem('sb-hcpvmahmiqipghceylle-auth-token',JSON.stringify({access_token:jwt,refresh_token:'local',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,expires_in:3600,user}))
  },{origin,user,jwt,logged})
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),method=request.method()
    const json=(body,status=200)=>route.fulfill({status,json:body})
    try {
      if(url.origin===origin) {
        if(url.pathname==='/api/bootstrap-admin') {
          assert.ok(owner);const body=request.postDataJSON();assert.equal(body.action,'delete-user')
          assert.equal(body.userId,staffId);assert.equal(body.confirmationEmail,staff.email)
          state.deletes.push(body);staff.is_active=false;staff.login_deleted_at='2026-12-16T01:00:00Z'
          return json({deleted:true})
        }
        assert.ok(!url.pathname.startsWith('/api/'),`Unexpected local API ${url.pathname}`)
        return route.continue()
      }
      assert.equal(url.hostname,'hcpvmahmiqipghceylle.supabase.co')
      if(url.pathname.startsWith('/auth/v1/')) {
        state.auth.push({path:url.pathname,method,body:request.postData()})
        if(url.pathname==='/auth/v1/recover') {
          assert.equal(url.searchParams.get('redirect_to'),`${origin}/recuperar-senha`)
          assert.equal(request.postDataJSON().email,'staff@example.invalid')
          return json(state.failRecovery?{msg:'Falha simulada no envio',error_code:'over_email_send_rate_limit'}:{},state.failRecovery?400:200)
        }
        if(url.pathname==='/auth/v1/logout')return route.fulfill({status:204})
        assert.equal(url.pathname,'/auth/v1/user')
        if(method==='PUT') {
          assert.equal(request.postDataJSON().password,'new-password-123')
          if(state.failPassword)return json({msg:'Senha recusada no teste'},422)
        } else assert.equal(method,'GET')
        return json(user)
      }
      const table=url.pathname.replace('/rest/v1/','')
      const profile={...user,email:state.profileEmail,full_name:'Conta de teste',role:state.role,is_active:true,login_deleted_at:null}
      const permission={user_id:id,screen_access_version:state.version,screen_access:state.grants,financeiro_manage:true,label_reader_access:true}
      if(table==='user_profiles')return json(url.searchParams.has('id')?profile:[profile,staff])
      if(table==='user_module_permissions') {
        if(method==='PATCH') {
          assert.ok(owner);assert.equal(url.searchParams.get('user_id'),`eq.${staffId}`)
          assert.equal(url.searchParams.get('updated_at'),`eq.${staffPermissions.updated_at}`)
          const body=request.postDataJSON();assert.deepEqual(Object.keys(body),['screen_access'])
          state.permissionWrites.push(body);staffPermissions={...staffPermissions,...body,updated_at:'2026-12-16T01:00:00Z'}
          return json([staffPermissions])
        }
        return json(url.searchParams.has('user_id')?permission:[permission,staffPermissions])
      }
      if(table==='rpc/import_last_mile_drivers') {
        assert.ok(state.grants['/last-mile-varzea/importar-motoristas'])
        const body=request.postDataJSON();assert.equal(body.drivers.length,1)
        assert.equal(body.drivers[0].cpf,'01234567890');assert.equal(body.drivers[0].pix_key,'pix@example.invalid')
        assert.equal(body.drivers[0].vehicle_type,'Carro');state.imports.push(body)
        state.drivers=body.drivers.map(row=>({...row,id:'33333333-3333-4333-8333-333333333333',legacy_id:30,registration_type:'last_mile',status:'INTERESSADO',is_active:true}))
        return json({inserted:1,skipped:0})
      }
      if(table==='drops'&&method==='PATCH') {
        assert.ok(state.grants['/cadastros/last-mile/novo'])
        assert.equal(url.searchParams.get('id'),`eq.${state.drivers[0].id}`)
        const body=request.postDataJSON();state.driverWrites.push(body)
        Object.assign(state.drivers[0],body)
        return json(state.drivers[0])
      }
      assert.equal(method,'GET');state.reads.push(table)
      assert.ok(['drops','drop_documents','app_notes','email_templates'].includes(table),`Unexpected business read: ${table}`)
      if(!owner&&(state.version!==2||!Object.values(state.grants).some(Boolean))) {
        state.deniedReads.push(table)
        return json({message:'Access revoked'},403)
      }
      if(table==='drops') {
        if(url.searchParams.has('id'))return json(state.drivers.find(row=>`eq.${row.id}`===url.searchParams.get('id')))
        return json(state.drivers.filter(row=>!url.searchParams.has('status')||`eq.${row.status}`===url.searchParams.get('status')))
      }
      return json([])
    } catch(error) {state.errors.push(error.message);await route.abort()}
  })
  const page=await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror',error=>state.errors.push(error.message))
  return {context,page,state}
}
try {
  const reset=await fixture({logged:false})
  try {
    await reset.page.goto(origin)
    await reset.page.getByRole('button',{name:'Esqueci minha senha',exact:true}).click()
    await reset.page.getByLabel('E-mail',{exact:true}).fill('staff@example.invalid')
    reset.state.failRecovery=true
    await reset.page.getByRole('button',{name:'Enviar link de recuperação'}).click()
    await reset.page.getByRole('status').filter({hasText:'Falha simulada'}).waitFor()
    reset.state.failRecovery=false
    await reset.page.getByRole('button',{name:'Enviar link de recuperação'}).click()
    await reset.page.getByRole('status').filter({hasText:'Se o e-mail estiver cadastrado'}).waitFor()
    assert.equal(reset.state.auth.filter(row=>row.path.endsWith('/recover')).length,2)
    await reset.page.goto(`${origin}/recuperar-senha#access_token=${jwt}&refresh_token=local&expires_in=3600&token_type=bearer&type=recovery`)
    await reset.page.getByRole('heading',{name:'Criar nova senha'}).waitFor()
    const save=reset.page.getByRole('button',{name:'Salvar nova senha'})
    await reset.page.getByLabel('Nova senha',{exact:true}).fill('new-password-123')
    await reset.page.getByLabel('Confirmar nova senha',{exact:true}).fill('different-password')
    await save.click();await reset.page.getByRole('status').filter({hasText:'As senhas não conferem'}).waitFor()
    assert.equal(reset.state.auth.filter(row=>row.method==='PUT').length,0)
    await reset.page.getByLabel('Confirmar nova senha',{exact:true}).fill('new-password-123')
    reset.state.failPassword=true
    await save.click();await reset.page.getByRole('status').filter({hasText:'Senha recusada'}).waitFor()
    reset.state.failPassword=false
    await save.click();await reset.page.getByRole('button',{name:'Entrar no sistema'}).waitFor()
    assert.equal(reset.state.auth.filter(row=>row.path.endsWith('/logout')).length,1)
    assert.deepEqual(reset.state.errors,[])
    await reset.page.screenshot({path:`${output}/password-reset.png`})
  } finally {await reset.context.close()}
  const expired=await fixture()
  try {
    await expired.page.goto(`${origin}/recuperar-senha#error=access_denied&error_code=otp_expired&error_description=Expired`)
    await expired.page.getByRole('alert').filter({hasText:'Link inválido ou expirado'}).waitFor()
    assert.equal(await expired.page.getByRole('button',{name:'Salvar nova senha'}).isDisabled(),true)
    assert.equal(expired.state.auth.filter(row=>row.method==='PUT').length,0)
    assert.deepEqual(expired.state.reads,[]);assert.deepEqual(expired.state.errors,[])
  } finally {await expired.context.close()}
  const access=await fixture()
  try {
    access.state.role='admin';access.state.version=0;access.state.grants={'/':true,'/documentos':true,'/mensagens':true}
    await access.page.goto(origin);await access.page.getByRole('heading',{name:'Sem permissão'}).waitFor()
    assert.equal(await access.page.getByRole('navigation',{name:'Menu principal'}).getByRole('button').count(),0)
    assert.deepEqual(access.state.reads,[])
    access.state.version=2;access.state.role='operador';access.state.grants={'/mensagens':true}
    await access.page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await access.page.getByRole('button',{name:'Drop off',exact:true}).click()
    await access.page.getByRole('button',{name:'Mensagens prontas',exact:true}).click()
    await access.page.waitForURL(url=>url.pathname==='/mensagens')
    await access.page.getByRole('heading',{name:'Mensagens prontas',exact:true,level:1}).waitFor()
    assert.equal(await access.page.getByRole('button',{name:'Documentos',exact:true}).count(),0)
    access.state.grants={}
    await access.page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await access.page.getByRole('heading',{name:'Sem permissão'}).waitFor()
    access.state.grants={'/cadastros/last-mile':true,'/last-mile-varzea/importar-motoristas':true}
    await access.page.goto(`${origin}/cadastros/last-mile`)
    await access.page.getByRole('button',{name:'Importar motoristas',exact:true}).waitFor()
    assert.equal(await access.page.getByRole('button',{name:'+ Novo cadastro',exact:true}).count(),0)
    await access.page.getByRole('button',{name:'Importar motoristas',exact:true}).click()
    const book=XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([
      ['NOME COMPLETO','CPF','EMAIL','CELULAR','CHAVE PIX','CHAVE PIX 2','Tipo de veículo','Nº DE REGISTRO DA CNH:','NOME DO BANCO','AGÊNCIA','Nº DE CONTA CORRENTE'],
      ['Motorista válido','01234567890','test@example.invalid','11999990000','EMAIL','pix@example.invalid','Carro de Passeio','01234567890','Banco Teste','0123','12345-6'],
      ['Pendente','11111111111','invalido','123','','','Moto'],
    ]),'cadastro de motoristas')
    await access.page.getByLabel('Importar', {exact:true}).setInputFiles({name:'feishu-teste.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:XLSX.write(book,{type:'buffer',bookType:'xlsx'})})
    await access.page.getByRole('status').filter({hasText:'2 linha(s) na prévia'}).waitFor()
    const confirm=access.page.getByRole('button',{name:'Confirmar importação',exact:true})
    assert.equal(await confirm.isDisabled(),true)
    await access.page.getByRole('checkbox',{name:/Importar somente as 1 linhas válidas/}).check()
    const cancelled=access.page.waitForEvent('dialog'),cancelClick=confirm.click()
    await(await cancelled).dismiss();await cancelClick
    assert.equal(access.state.imports.length,0)
    const accepted=access.page.waitForEvent('dialog'),acceptClick=confirm.click();const dialog=await accepted
    assert.match(dialog.message(),/1 linha\(s\) válida/);assert.match(dialog.message(),/1 linha\(s\) com erro/);await dialog.accept();await acceptClick
    await access.page.getByRole('status').filter({hasText:'1 cadastro(s) criado(s)'}).waitFor()
    assert.equal(access.state.imports.length,1)
    assert.equal(await access.page.getByRole('table',{name:'Prévia dos cadastros'}).getByRole('row').count(),2)
    assert.equal(await confirm.isDisabled(),true)
    assert.deepEqual(access.state.errors,[])
    await access.page.screenshot({path:`${output}/feishu-pending.png`,fullPage:true})
    access.state.grants['/cadastros/last-mile/novo']=true
    await access.page.goto(`${origin}/cadastros/last-mile`)
    const openDriver=async()=>{
      await access.page.getByLabel('Status',{exact:true}).selectOption('')
      await access.page.getByRole('row').filter({hasText:'Motorista válido'}).click()
      await access.page.waitForURL(url=>url.pathname==='/cadastros/last-mile/novo'&&url.searchParams.get('edit')===access.state.drivers[0].id)
      await access.page.getByRole('heading',{name:'Editar cadastro',exact:true}).waitFor()
    }
    await openDriver()
    assert.equal((await access.page.getByLabel('CPF',{exact:true}).inputValue()).replace(/\D/g,''),'01234567890')
    assert.equal(await access.page.getByRole('combobox',{name:/Tipo de veículo/}).inputValue(),'Carro')
    assert.equal(await access.page.getByLabel('Número de registro da CNH',{exact:true}).inputValue(),'01234567890')
    assert.equal(await access.page.getByLabel('Banco',{exact:true}).inputValue(),'Banco Teste')
    await access.page.getByRole('button',{name:'Cancelar',exact:true}).click()
    await access.page.waitForURL(url=>url.pathname==='/cadastros/last-mile')
    assert.equal(access.state.driverWrites.length,0)
    await openDriver()
    await access.page.getByLabel('Banco',{exact:true}).fill('Banco Alterado')
    await access.page.getByRole('button',{name:'Salvar e sair',exact:true}).click()
    await access.page.waitForURL(url=>url.pathname==='/cadastros/last-mile')
    assert.equal(access.state.driverWrites.length,1)
    const saved=access.state.drivers[0]
    assert.equal(saved.bank_name,'BANCO ALTERADO');assert.equal(saved.bank_branch,'0123');assert.equal(saved.bank_account,'12345-6')
    assert.equal(saved.cpf,'01234567890');assert.equal(saved.pix_key,'pix@example.invalid');assert.equal(saved.vehicle_type,'Carro')
    assert.equal(saved.cnh_registration,'01234567890');assert.equal(saved.registration_type,'last_mile')
    assert.deepEqual(access.state.errors,[])
  } finally {await access.context.close()}
  for(const mobile of [false,true]) {
    const settings=await fixture({owner:true,mobile})
    try {
      await settings.page.goto(`${origin}/configuracoes`)
      for(const name of ['Visão geral','Financeiro','Funcionários','Configurações'])
        await settings.page.getByRole('navigation',{name:'Menu principal'}).getByRole('button',{name,exact:true}).waitFor()
      const row=settings.page.getByRole('row').filter({hasText:'other@example.invalid'})
      await row.getByRole('button',{name:'Configurar',exact:true}).click()
      const panel=settings.page.getByRole('dialog')
      assert.equal(await panel.getByRole('checkbox',{checked:true}).count(),0)
      assert.equal(await panel.getByText(/Permissões por módulo/).count(),0)
      await panel.getByRole('checkbox',{name:'Last Mile Várzea - Novo motorista / edição',exact:true}).check()
      await panel.getByRole('button',{name:'Salvar permissões',exact:true}).click()
      await panel.getByRole('status').filter({hasText:'Permissões salvas'}).waitFor()
      assert.equal(settings.state.permissionWrites.length,1)
      const grants=settings.state.permissionWrites[0].screen_access
      assert.equal(grants['/cadastros/last-mile'],true);assert.equal(grants['/cadastros/last-mile/novo'],true)
      await panel.getByRole('button',{name:'Fechar',exact:true}).click()
      assert.equal(await settings.page.getByRole('row').filter({hasText:'fabioaf9@gmail.com'}).getByRole('button',{name:'Excluir usuário'}).count(),0)
      const requested=settings.page.waitForEvent('dialog'),deleteClick=row.getByRole('button',{name:'Excluir usuário'}).click()
      await(await requested).accept('other@example.invalid');await deleteClick
      await row.getByText('Login excluído',{exact:true}).waitFor()
      assert.equal(settings.state.deletes.length,1)
      assert.deepEqual(settings.state.errors,[])
      await settings.page.screenshot({path:`${output}/settings-${mobile?'mobile':'desktop'}.png`,fullPage:true})
      const geometry=await settings.page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}))
      assert.ok(geometry.scroll<=geometry.width+1,JSON.stringify({mobile,...geometry}))
    } finally {await settings.context.close()}
  }
  console.log('PASS: password recovery, expired link, default deny, grant/revoke, valid-only Feishu import, screen settings and login deletion; no real external requests.')
} finally {await browser.close()}
