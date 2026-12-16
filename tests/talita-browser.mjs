import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const origin=process.env.TALITA_BASE_URL || 'http://127.0.0.1:5187'
const user={id:'11111111-1111-4111-8111-111111111111',email:'admin@example.invalid',aud:'authenticated'}
const operator={id:'22222222-2222-4222-8222-222222222222',email:'operator@example.invalid',role:'operador',is_active:true}
const driver={id:'33333333-3333-4333-8333-333333333333',name:'MOTORISTA TESTE',cpf:'00000000000',registration_type:'last_mile',status:'ATIVO',is_active:true,updated_at:'2026-12-01T12:00:00Z',vehicle_type:'Moto',vehicle_plate:'ABC1D23',work_days:'Seg, Qua',bank_name:'Banco teste',bank_branch:'0001',bank_account:'000123-4',cnh_registration:'000123',cnh_issued_at:'2020-01-02',weekly_package_value:2.4,partner:'J&T EXPRESS LTDA',operation_started_at:'2026-01-01',operation_ended_at:null}
const permission={user_id:operator.id,cadastros_view:true,cadastros_create:true,cadastros_edit:true,financeiro_view:true,financeiro_manage:true,screen_access:{}}
let role='admin', savedPermissions=0, saves=0
const errors=[]
const browser=await chromium.launch({channel:'msedge',headless:true})
try {
  const context=await browser.newContext({serviceWorkers:'block'})
  await context.addInitScript(({origin,user})=>{
    if(location.origin===origin)localStorage.setItem('sb-hcpvmahmiqipghceylle-auth-token',JSON.stringify({access_token:'local-test',refresh_token:'local-test',token_type:'bearer',expires_at:Math.floor(Date.now()/1000)+3600,user}))
  },{origin,user})
  await context.routeWebSocket('**/*',socket=>socket.close())
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),method=request.method()
    const json=(body,status=200,headers={})=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body),headers})
    try {
      if(url.origin===origin){
        if(url.pathname==='/api/bootstrap-admin')return json({})
        if(url.pathname==='/api/contract-templates'){
          assert.equal(method,'GET')
          assert.equal(url.searchParams.get('scope'),'last_mile')
          return json({serviceTemplatePath:'',terminationTemplatePath:''})
        }
        assert.ok(!url.pathname.startsWith('/api/'),url.pathname)
        return route.continue()
      }
      assert.equal(url.hostname,'hcpvmahmiqipghceylle.supabase.co')
      if(url.pathname==='/auth/v1/user')return json(user)
      const table=url.pathname.split('/').at(-1)
      const one=request.headers().accept?.includes('vnd.pgrst.object')
      if(table==='user_profiles'){
        const rows=[{...user,role,is_active:true},operator]
        return json(url.searchParams.has('id') ? rows[0] : rows)
      }
      if(table==='user_module_permissions'){
        if(method==='POST'){
          Object.assign(permission,request.postDataJSON());savedPermissions++
          return json(permission)
        }
        return json(url.searchParams.has('user_id') ? role==='admin'?{user_id:user.id}:permission : [permission])
      }
      if(table==='drop_documents')return json([])
      if(['financial_views','financial_periods','financial_drop_items','financial_payment_history','loss_events','app_notes'].includes(table))return json(one?null:[])
      assert.equal(table,'drops')
      if(method==='PATCH'){
        Object.assign(driver,request.postDataJSON());saves++
        return json(one?driver:[driver])
      }
      assert.equal(method,'GET')
      return json(one?driver:[driver],200,{'content-range':'0-0/1'})
    }catch(error){errors.push(error.message);return route.abort()}
  })
  const page=await context.newPage()
  page.on('pageerror',error=>errors.push(error.message))
  page.setDefaultTimeout(10000)
  await page.goto(`${origin}/cadastros/novo?edit=${driver.id}`)
  await page.getByLabel('Nome do motorista',{exact:true}).waitFor()
  for(const name of ['Agência','Número da conta','Número de registro da CNH','Data de emissão da CNH'])assert.ok(await page.getByLabel(name,{exact:true}).isVisible())
  assert.equal(await page.getByLabel('Agência',{exact:true}).inputValue(),'0001')
  assert.equal(await page.getByLabel('Seg',{exact:true}).isChecked(),true)
  for(const name of ['Início da operação','Fim da operação','Parceiro logístico'])assert.equal(await page.getByLabel(name,{exact:true}).count(),0)
  assert.equal(await page.locator('.drop-photos').count(),0)
  await page.getByLabel('Agência',{exact:true}).fill('0002')
  await page.getByLabel('Número da conta',{exact:true}).fill('000999-1')
  await page.getByLabel('Ter',{exact:true}).check()
  await page.getByRole('button',{name:'Salvar e permanecer',exact:true}).click()
  await page.getByRole('status').filter({hasText:'Cadastro salvo com sucesso.'}).waitFor()
  assert.equal(saves,1)
  assert.equal(driver.bank_branch,'0002')
  assert.equal(driver.weekly_package_value,2.4)
  assert.equal(driver.partner,'J&T EXPRESS LTDA')
  assert.equal(driver.operation_started_at,'2026-01-01')
  await page.reload()
  assert.equal(await page.getByLabel('Agência',{exact:true}).inputValue(),'0002')
  assert.equal(await page.getByLabel('Ter',{exact:true}).isChecked(),true)
  const model=page.getByRole('region',{name:'Modelo de contrato',exact:true})
  await model.getByText('Envie o modelo de Last Mile. O modelo de Drop off não será utilizado.',{exact:true}).waitFor()
  assert.equal(await model.getByRole('button',{name:'1. Baixar modelo para editar (Word)',exact:true}).isDisabled(),true)
  await page.goto(`${origin}/cadastros/last-mile`)
  await page.getByRole('cell',{name:'MOTORISTA TESTE',exact:true}).waitFor()
  assert.deepEqual(await page.locator('thead th').allTextContents(),['ID','Status','Motorista','CPF','Telefone','Placa','Cidade','Ações'])
  assert.equal(await page.getByLabel('Parceiro',{exact:true}).count(),0)
  assert.equal(await page.getByLabel('Zona',{exact:true}).count(),0)
  assert.equal(await page.locator('aside nav').getByRole('button',{name:'Novo cadastro',exact:true}).count(),0)
  await page.goto(`${origin}/configuracoes`)
  await page.getByRole('row').filter({hasText:operator.email}).getByRole('button',{name:'Configurar',exact:true}).click()
  await page.getByLabel('Last Mile Várzea - Fechamento quinzenal',{exact:true}).uncheck()
  await page.getByRole('button',{name:'Salvar permissões',exact:true}).click()
  await page.getByText(/Permissões salvas/).waitFor()
  assert.equal(savedPermissions,1)
  assert.equal(permission.cadastros_view,true)
  assert.equal(permission.screen_access['/last-mile-varzea/fechamento-quinzenal'],false)
  role='operador'
  await page.goto(`${origin}/last-mile-varzea/fechamento-quinzenal#teste`)
  await page.getByRole('heading',{name:'Sem permissão',exact:true}).waitFor()
  assert.equal(await page.getByLabel('Planilha de fechamento').count(),0)
  const nav=page.locator('aside nav')
  assert.equal(await nav.getByRole('button',{name:'Fechamento quinzenal',exact:true}).count(),0)
  assert.equal(await nav.getByRole('button',{name:'Motoristas',exact:true}).count(),1)
  await page.goto(`${origin}/financas`)
  await page.getByRole('heading',{name:'Acesso restrito',exact:true}).waitFor()
  permission.screen_access['/financeiro']=false
  await page.goto(`${origin}/financeiro#reembolso`)
  await page.getByLabel('View do fechamento',{exact:true}).waitFor()
  assert.equal(await page.locator('.finance-upload').count(),0)
  await page.goto(`${origin}/financeiro`)
  await page.getByRole('heading',{name:'Sem permissão',exact:true}).waitFor()
  assert.deepEqual(errors,[])
  console.log('PASS: real App driver edit/reload preserves hidden data; driver columns; no photos; independent template requirement; saved per-screen restriction blocks direct URLs without revoking Motoristas or granting private finance.')
}finally{await browser.close()}
