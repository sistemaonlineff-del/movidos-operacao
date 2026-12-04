import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { routeDatabase, asUser, owner, other, saveSql, manageSql, readSql, syntheticPdf } from './shared-route-harness.mjs'

const missingModernPdfApis = `
  delete Promise.try;
  delete Map.prototype.getOrInsertComputed;
  delete Map.prototype.getOrInsert;
  delete WeakMap.prototype.getOrInsertComputed;
  delete WeakMap.prototype.getOrInsert;
`

for (const legacyBrowser of [false, true]) {
test(`real UI and SQL (${legacyBrowser ? 'legacy browser APIs' : 'modern browser APIs'}): import-only PDF/CSV sharing, CEP recovery, idempotency and anonymous navigation`, { timeout: 120000 }, async () => {
  const db = await routeDatabase()
  const server = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const browser = await chromium.launch({ channel: 'msedge', headless: true })
  const failures = [], external = [], requests = [], postalRequests = []
  let legacyWorkerRequests = 0
  let lostResponse = false, unavailable = false, postalUnavailable = false
  async function context(userId, width = 1440) {
    const ctx = await browser.newContext({ viewport: { width, height: 850 }, isMobile: width < 600, serviceWorkers: 'block' })
    if (legacyBrowser) await ctx.addInitScript({ content: missingModernPdfApis })
    if (userId) {
      const user = { id: userId, email: userId === owner ? 'manager@example.invalid' : 'viewer@example.invalid', aud: 'authenticated' }
      const jwt = ['header', Buffer.from(JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url'), 'test'].join('.')
      await ctx.addInitScript(({ user, jwt, origin }) => {
        if (location.origin !== origin) return
        localStorage.setItem('sb-hcpvmahmiqipghceylle-auth-token', JSON.stringify({ access_token: jwt, refresh_token: 'test', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 3600, user }))
      }, { user, jwt, origin })
    }
    await ctx.route('**/*', async route => {
      const req = route.request(), url = new URL(req.url())
      const json = (value, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, body: JSON.stringify(value) })
      try {
        if (url.hostname === 'viacep.com.br') {
          assert.equal(url.pathname, '/ws/00000001/json/')
          assert.equal(req.headers().referer, undefined)
          postalRequests.push(url.pathname)
          return postalUnavailable ? json({ error: 'Indisponivel' }, 503) : json({ cep: '00000-001', localidade: 'Cidade Teste', uf: 'SP' })
        }
        if (url.hostname.endsWith('.supabase.co')) {
          requests.push({ path: url.pathname, body: req.postDataJSON() })
          if (url.pathname === '/auth/v1/user') return json({ id: userId, email: 'manager@example.invalid' })
          if (url.pathname.endsWith('/user_profiles')) return json({ id: userId, role: 'operator', is_active: true, email: 'manager@example.invalid', full_name: 'Teste' })
          if (url.pathname.endsWith('/user_module_permissions')) return json({ delivery_routes_manage: userId === owner, cadastros_view: true })
          if (url.pathname.endsWith('/shared_delivery_routes')) {
            const result = await asUser(db, userId, 'select id,title,version,created_at,expires_at,revoked_at from shared_delivery_routes order by created_at desc,id limit 50 offset $1', [Number(url.searchParams.get('offset') || 0)])
            return json(result.rows)
          }
          const body = req.postDataJSON()
          let result
          if (url.pathname.endsWith('/save_shared_delivery_route')) {
            result = await asUser(db, userId, saveSql, [body.route_id, body.route_title, JSON.stringify(body.route_stops), body.access_token])
            if (lostResponse) { lostResponse = false; return route.abort('failed') }
          } else if (url.pathname.endsWith('/manage_shared_delivery_route')) result = await asUser(db, userId, manageSql, [body.route_id, body.expected_version, body.action, body.access_token])
          else if (url.pathname.endsWith('/read_shared_delivery_route')) {
            if (unavailable) return json({ message: 'Indisponivel' }, 503)
            result = await asUser(db, userId, readSql, [body.access_token])
          } else throw new Error(`Unexpected request: ${url.pathname}`)
          return json(result.rows[0].value)
        }
        if (url.origin === origin) {
          assert.ok(!url.pathname.startsWith('/api/'), `Unexpected API: ${url.pathname}`)
          if (legacyBrowser && /\/pdf\.worker(?:\.min)?\.mjs$/.test(url.pathname)) {
            const response = await route.fetch()
            legacyWorkerRequests++
            return route.fulfill({ response, body: missingModernPdfApis + await response.text() })
          }
          return route.continue()
        }
        external.push(url.origin)
        return route.abort('blockedbyclient')
      } catch (error) { failures.push(error.message); return json({ message: error.message }, 500) }
    })
    ctx.on('page', page => page.on('pageerror', error => failures.push(error.message)))
    return ctx
  }
  try {
    const adminContext = await context(owner), admin = await adminContext.newPage()
    await admin.goto(`${origin}/rotas-compartilhadas`)
    await admin.getByRole('heading', { name: 'Importar e compartilhar roteiro' }).waitFor()
    lostResponse = true
    await admin.getByLabel('Importar roteiro PDF ou CSV').setInputFiles({ name: 'Teste.pdf', mimeType: 'application/pdf', buffer: syntheticPdf(13) })
    try { await admin.getByRole('alert').waitFor() }
    catch (error) { console.log('Import diagnostics:', await admin.locator('body').innerText(), failures); throw error }
    assert.match(await admin.getByRole('alert').innerText(), /resposta pode ter sido perdida/)
    assert.equal(await admin.getByLabel('Endereço da parada 1', { exact: true }).inputValue(), 'Rua Sintetica 13 00000-001, Sao Paulo, Brazil')
    assert.equal(await admin.getByLabel('Endereço da parada 13', { exact: true }).inputValue(), 'Rua Sintetica 1 00000-001, Sao Paulo, Brazil')
    assert.equal(await admin.getByLabel('Município da parada 1', { exact: true }).inputValue(), 'Cidade Teste')
    assert.equal(await admin.getByLabel('UF da parada 1', { exact: true }).inputValue(), 'SP')
    assert.equal(await admin.getByRole('checkbox').count(), 0)
    assert.equal(postalRequests.length, 1)
    assert.equal(await admin.getByLabel('Endereço da parada 1', { exact: true }).isDisabled(), true)
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 1)
    await admin.getByRole('button', { name: 'Repetir confirmação', exact: true }).click()
    await admin.getByLabel('Link para o motorista', { exact: true }).waitFor()
    const link = await admin.getByLabel('Link para o motorista', { exact: true }).inputValue()
    assert.match(link, /\/roteiro#[a-f0-9]{64}$/)
    const saved = (await db.query('select id,stops from shared_delivery_routes')).rows[0]
    assert.equal(saved.stops.length, 13)
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 1)

    for (const width of [390, 1440]) {
      const driverContext = await context(null, width), driver = await driverContext.newPage()
      await driver.goto(link)
      await driver.getByRole('heading', { name: 'Parada 1 de 13', exact: true }).waitFor()
      assert.equal(await driver.locator('aside').count(), 0)
      const destination = new URL(await driver.getByRole('link', { name: 'Abrir Google Maps' }).getAttribute('href')).searchParams.get('destination')
      assert.equal(destination, `${saved.stops[0].address}, Cidade Teste, SP, Brasil`)
      await driver.getByRole('button', { name: 'Próxima parada', exact: true }).click()
      await driver.getByRole('heading', { name: 'Parada 2 de 13', exact: true }).waitFor()
      const waze = new URL(await driver.getByRole('link', { name: 'Abrir Waze' }).getAttribute('href'))
      assert.equal(waze.searchParams.get('q'), `${saved.stops[1].address}, Cidade Teste, SP, Brasil`)
      assert.equal(await driver.getByRole('link', { name: 'Abrir Waze' }).getAttribute('referrerpolicy'), 'no-referrer')
      await driver.reload()
      await driver.getByRole('heading', { name: 'Parada 2 de 13', exact: true }).waitFor()
      await driver.locator('.sr-driver-stops button').last().click()
      assert.equal(await driver.getByRole('button', { name: 'Próxima parada', exact: true }).isDisabled(), true)
      const bounds = await driver.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }))
      assert.ok(bounds.scroll <= bounds.width + 1, JSON.stringify(bounds))
      if (width === 390) assert.equal(bounds.width, 390)
      if (width === 390 && process.env.SHARED_ROUTE_SCREENSHOT) await driver.screenshot({ path: process.env.SHARED_ROUTE_SCREENSHOT, fullPage: true })
      unavailable = true
      await driver.getByRole('button', { name: 'Atualizar roteiro' }).click()
      await driver.getByRole('alert').waitFor()
      assert.equal(await driver.getByRole('link', { name: 'Abrir Waze' }).count(), 0)
      unavailable = false
      await driver.getByRole('button', { name: 'Atualizar roteiro' }).click()
      await driver.getByRole('heading', { name: 'Parada 13 de 13', exact: true }).waitFor()
      await driver.evaluate(() => {
        for (const method of ['getItem', 'setItem']) {
          const original = Storage.prototype[method]
          Storage.prototype[method] = function (key, ...args) {
            if (key.startsWith('route-position:')) throw new Error('Storage blocked')
            return original.call(this, key, ...args)
          }
        }
      })
      await driver.getByRole('button', { name: 'Parada anterior', exact: true }).click()
      await driver.getByRole('alert').filter({ hasText: 'Não foi possível guardar a parada' }).waitFor()
      await driver.getByRole('button', { name: 'Atualizar roteiro' }).click()
      await driver.getByRole('heading', { name: 'Parada 12 de 13', exact: true }).waitFor()
      await driverContext.close()
    }

    admin.on('dialog', dialog => dialog.accept())
    await admin.reload()
    await admin.getByRole('button', { name: 'Gerar novo link', exact: true }).waitFor()
    await admin.getByRole('button', { name: 'Gerar novo link', exact: true }).click()
    await admin.getByLabel('Link para o motorista', { exact: true }).waitFor()
    const newLink = await admin.getByLabel('Link para o motorista', { exact: true }).inputValue()
    assert.notEqual(newLink, link)
    const driverContext = await context(null, 390), driver = await driverContext.newPage()
    await driver.goto(link)
    await driver.getByRole('alert').filter({ hasText: 'expirado, revogado ou indisponível' }).waitFor()
    await driver.goto(newLink)
    await driver.getByRole('heading', { name: 'Parada 1 de 13', exact: true }).waitFor()
    await admin.getByRole('button', { name: 'Revogar link', exact: true }).click()
    await admin.getByRole('status').filter({ hasText: 'Link revogado' }).waitFor()
    await driver.getByRole('button', { name: 'Atualizar roteiro' }).click()
    await driver.getByRole('alert').filter({ hasText: 'expirado, revogado ou indisponível' }).waitFor()
    assert.equal(await driver.getByRole('link', { name: 'Abrir Waze' }).count(), 0)
    await driverContext.close()

    const viewerContext = await context(other), viewer = await viewerContext.newPage()
    await viewer.goto(`${origin}/rotas-compartilhadas`)
    await viewer.getByRole('heading', { name: 'Sem permissão', exact: true }).waitFor()
    assert.equal(await viewer.getByLabel('Importar roteiro PDF ou CSV').count(), 0)
    await viewerContext.close()
    await admin.getByLabel('Importar roteiro PDF ou CSV').setInputFiles({ name: 'CSV.csv', mimeType: 'text/csv', buffer: Buffer.from('Ordem;Endereço;Município;UF\n1;Rua Teste 30;Cidade Teste;SP\n2;Rua Teste 10;Cidade Teste;SP') })
    await admin.getByRole('region', { name: 'Link do motorista' }).getByRole('heading', { name: 'CSV', exact: true }).waitFor()
    assert.equal(await admin.getByLabel('Endereço da parada 1', { exact: true }).count(), 0)
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 2)
    assert.equal(postalRequests.length, 1, 'Complete CSV must not call CEP service')

    postalUnavailable = true
    await admin.getByLabel('Importar roteiro PDF ou CSV').setInputFiles({ name: 'Recuperacao.pdf', mimeType: 'application/pdf', buffer: syntheticPdf(2) })
    await admin.getByRole('alert').filter({ hasText: 'Nenhum link foi criado' }).waitFor()
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 2)
    assert.equal(await admin.getByLabel('Município da parada 1', { exact: true }).inputValue(), '')
    postalUnavailable = false
    await admin.getByRole('button', { name: 'Tentar completar automaticamente', exact: true }).click()
    await admin.getByRole('region', { name: 'Link do motorista' }).getByRole('heading', { name: 'Recuperacao', exact: true }).waitFor()
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 3)
    assert.equal(await admin.getByLabel('Município da parada 1', { exact: true }).count(), 0)
    const postalBeforeManual = postalRequests.length
    await admin.getByLabel('Endereços do roteiro').fill('Rua Flores 120; Centro\nRua Arco 20; Jardim\nRua Flores 3; Centro')
    await admin.getByRole('group', { name: 'Montar roteiro sem PDF' }).getByLabel('Nome do roteiro').fill('Rota digitada')
    await admin.getByRole('button', { name: 'Conferir lista' }).click()
    assert.equal(await admin.getByLabel('Endereço da parada 1', { exact: true }).inputValue(), 'Rua Flores 120, Centro')
    await admin.getByRole('button', { name: 'Agrupar por bairro e rua' }).click()
    assert.equal(await admin.getByLabel('Endereço da parada 1', { exact: true }).inputValue(), 'Rua Flores 3, Centro')
    await admin.getByRole('button', { name: 'Salvar correções e gerar link' }).click()
    await admin.getByRole('region', { name: 'Link do motorista' }).getByRole('heading', { name: 'Rota digitada', exact: true }).waitFor()
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 4)
    assert.equal(postalRequests.length, postalBeforeManual, 'Manual route must not call CEP service')
    assert.deepEqual(external, [])
    assert.deepEqual(failures, [])
    if (legacyBrowser) assert.ok(legacyWorkerRequests > 0, 'Exercise the PDF worker without modern APIs too')
    assert.equal(requests.filter(req => req.path.endsWith('/save_shared_delivery_route')).length, 5)
    assert.ok(requests.filter(req => req.path.endsWith('/read_shared_delivery_route')).every(req => req.body.access_token && !req.path.includes(req.body.access_token)))
    await adminContext.close()
  } finally { await browser.close(); await server.close(); await db.close() }
})
}
