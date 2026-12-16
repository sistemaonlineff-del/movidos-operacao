import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'
import { chromium } from 'playwright'

test('Last Mile tickets have independent navigation and permissions in the real App', async () => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0 } })
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    for (const scenario of [
      { role: 'operador', active: true, tickets: true, finance: false, allowed: true },
      { role: 'operador', active: true, tickets: false, finance: true, allowed: false },
      { role: 'operador', active: true, tickets: true, finance: true, screenDenied: true, allowed: false },
      { role: 'operador', active: false, tickets: true, finance: false, allowed: false },
      { role: 'admin', active: true, tickets: false, finance: false, screenDenied: true, allowed: true },
    ]) {
      const context = await browser.newContext()
      const user = { id: '11111111-1111-4111-8111-111111111111', email: 'tickets@example.invalid', aud: 'authenticated' }
      const errors = []
      await context.addInitScript(({ origin, user }) => {
        if (location.origin === origin) localStorage.setItem('sb-hcpvmahmiqipghceylle-auth-token', JSON.stringify({
          access_token: 'local-test', refresh_token: 'local-test', token_type: 'bearer',
          expires_at: Math.floor(Date.now() / 1000) + 3600, user,
        }))
      }, { origin, user })
      await context.routeWebSocket('**/*', socket => socket.close())
      await context.route('**/*', async route => {
        const request = route.request()
        const url = new URL(request.url())
        const json = data => route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) })
        if (url.hostname === 'hcpvmahmiqipghceylle.supabase.co') {
          if (url.pathname === '/auth/v1/user') return json(user)
          if (url.pathname === '/rest/v1/user_profiles') return json({ ...user, role: scenario.role, is_active: scenario.active })
          if (url.pathname === '/rest/v1/user_module_permissions') return json({
            user_id: user.id, last_mile_tickets_access: scenario.tickets, financeiro_view: scenario.finance,
            screen_access: scenario.screenDenied ? {'/last-mile-varzea/tickets': false} : {},
          })
          if (url.pathname === '/rest/v1/last_mile_tickets' && scenario.allowed && request.method() === 'GET') return json([])
        } else if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue()
        errors.push(`Unexpected request: ${request.method()} ${url.pathname}`)
        return route.abort()
      })
      const page = await context.newPage()
      page.on('pageerror', error => errors.push(error.message))
      try {
        await page.goto(`${origin}/financeiro/jt/tickets`)
        if (scenario.allowed) {
          await page.getByRole('heading', { name: /Tickets Last Mile Várzea/ }).waitFor()
          await page.getByRole('button', { name: '+ Novo ticket', exact: true }).waitFor()
          assert.equal(await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).count(), 0)
          assert.equal(new URL(page.url()).pathname, '/last-mile-varzea/tickets')
          const nav = page.locator('aside nav')
          await nav.getByRole('group', { name: 'Last Mile Várzea' }).getByRole('button', { name: 'Tickets', exact: true }).click()
          if (scenario.role !== 'admin') {
            assert.equal(await nav.getByRole('button', { name: 'Motoristas', exact: true }).count(), 0)
            assert.equal(await nav.getByRole('button', { name: 'Fechamento', exact: true }).count(), 0)
            assert.equal(await nav.getByRole('button', { name: 'Financeiro', exact: true }).count(), 0)
            await page.goto(`${origin}/financeiro`)
            await page.getByRole('heading', { name: 'Sem permissão', exact: true }).waitFor()
          } else {
            assert.equal(await nav.getByRole('group', { name: 'Last Mile Várzea' }).getByRole('button', { name: 'Motoristas', exact: true }).count(), 1)
            assert.equal(await nav.getByRole('button', { name: 'Novo cadastro', exact: true }).count(), 0)
            for (const name of ['Cadastros', 'Last Mile Várzea']) {
              const toggle = nav.getByRole('button', { name, exact: true })
              const submenu = toggle.locator('xpath=following-sibling::*[1]').and(nav.locator('.nav-submenu'))
              assert.equal(await toggle.locator('svg.lucide-chevron-right').count(), 1)
              for (let i = 0; i < 2; i++) {
                const expanded = await toggle.getAttribute('aria-expanded') === 'true'
                await toggle.press('Enter')
                assert.equal(await toggle.getAttribute('aria-expanded'), String(!expanded))
                assert.equal(await submenu.isVisible(), !expanded)
                assert.equal(await toggle.locator('svg.nav-chevron-open').count(), expanded ? 0 : 1)
                assert.equal(new URL(page.url()).pathname, '/last-mile-varzea/tickets')
              }
            }
            const closing = nav.getByRole('button', { name: 'Fechamento', exact: true })
            if (await closing.getAttribute('aria-expanded') !== 'true') await closing.click()
            const jt = nav.getByRole('button', { name: 'J&T Express', exact: true })
            if (await jt.getAttribute('aria-expanded') !== 'true') await jt.click()
            assert.equal(await nav.getByRole('group', { name: 'Fechamento J&T Express' }).getByRole('button', { name: 'Tickets', exact: true }).count(), 0)
            for (const label of ['Pagamento total','Pagamento detalhes']) assert.equal(await nav.getByRole('group', { name:'Fechamento J&T Express' }).getByRole('button', { name:label, exact:true }).isEnabled(), true)
          }
        } else if (scenario.active) {
          await page.getByRole('heading', { name: 'Sem permissão', exact: true }).waitFor()
          const operations = page.locator('aside nav').getByRole('group', { name: 'Last Mile Várzea' })
          assert.equal(await operations.count(), scenario.finance ? 1 : 0)
          assert.equal(await operations.getByRole('button', { name: 'Tickets', exact: true }).count(), 0)
        } else {
          await page.waitForURL('**/bipar')
        }
        if (!scenario.allowed) assert.equal(await page.getByRole('button', { name: '+ Novo ticket', exact: true }).count(), 0)
        assert.deepEqual(errors, [])
        if (scenario.active) {
          await page.goto(`${origin}/financeiro/jt/monitoramento`)
          await page.getByRole('heading', { name: scenario.finance || scenario.role === 'admin' ? 'J&T · Monitoramento de entregas' : 'Sem permissão', exact: true }).waitFor()
          if (scenario.finance || scenario.role === 'admin') {
            const operations = page.locator('aside nav').getByRole('group', { name: 'Last Mile Várzea' })
            assert.deepEqual(await operations.getByRole('button').allTextContents(),
              [...(scenario.role === 'admin' ? ['Motoristas', 'Fechamento quinzenal'] : []), ...(scenario.allowed ? ['Tickets'] : []), 'Indicadores SLA', 'Fim de expedição', 'Monitoramento de entregas'])
          }
          assert.deepEqual(errors, [])
        }
      } finally { await context.close() }
    }
  } finally { await browser?.close(); await server.close() }
})
