import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { build } from 'vite'
import { chromium } from 'playwright'

test('manual tickets and shared templates work without OCR or live requests', async () => {
  const root = process.cwd().replaceAll('\\', '/')
  const { output } = await build({
    configFile: false, logLevel: 'error',
    plugins: [{
      name: 'ticket-test-entry',
      enforce: 'pre',
      resolveId: id => id === 'virtual:ticket-entry' ? '\0virtual:ticket-entry'
        : id === './access' ? '\0virtual:ticket-access' : null,
      load: id => id === '\0virtual:ticket-entry'
        ? `import React from 'react'; import {createRoot} from 'react-dom/client'; import JtTickets from '${root}/src/JtTickets.tsx'; import '${root}/src/jt-tickets.css'; createRoot(document.getElementById('ticket-root')).render(React.createElement(React.StrictMode, null, React.createElement(JtTickets)));`
        : id === '\0virtual:ticket-access' ? 'export const useAccess = () => ({ isAdmin: !location.search.includes("operator"), can: key => key === "cadastros_view" && !location.search.includes("operator") });' : null,
    }],
    build: { write: false, rollupOptions: { input: 'virtual:ticket-entry' } },
  })
  assert.ok(!output.some(asset => /tesseract|traineddata|\.wasm/i.test(asset.fileName)))
  const entry = output.find(file => file.type === 'chunk' && file.isEntry)
  const css = output.find(file => file.fileName.endsWith('.css'))
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname.slice(1)
    if (!path) {
      response.setHeader('Content-Type', 'text/html')
      response.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/${css.fileName}"><div id="ticket-root"></div><script type="module" src="/${entry.fileName}"></script>`)
      return
    }
    const asset = output.find(file => file.fileName === path)
    if (!asset) { response.statusCode = 404; response.end(); return }
    response.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : 'text/css')
    response.end(asset.type === 'chunk' ? asset.code : asset.source)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}/`
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    const context = await browser.newContext({ timezoneId: 'America/Sao_Paulo' })
    const remessa = '123456789012345'
    const legacy = '123456789012346'
    const records = [{
      id: crypto.randomUUID(), version: 1, updated_at: '2026-12-10T12:00:00Z',
      content: {
        values: { remessa: legacy, situacao: 'Resolvido', vencimento: '', tipo: 'Avaria', motorista: 'Motorista teste',
          cliente: '', telCliente: '', endereco: '', valor: '', reclamacao: 'Embalagem aberta', bipagem: '', ultimaBipagem: '' },
        sources: ['legado.png'], warnings: [], driverPhone: '', notes: 'Contato feito',
        customerMessage: 'Texto salvo anteriormente', driverMessage: 'Texto antigo do motorista',
        reviewed: true, customerSent: true, driverSent: false,
      },
    }]
    const templates = new Map(), history = [], blocked = []
    let failSave = false, missingTemplates = false, driverRequests = 0, emptyDrivers = false
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url())
      if (url.origin === new URL(origin).origin) return route.continue()
      if (url.hostname === 'wa.me') return route.fulfill({ status: 200, body: 'Synthetic WhatsApp destination' })
      const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
      if (url.hostname === 'hcpvmahmiqipghceylle.supabase.co') {
        if (url.pathname === '/rest/v1/drops') {
          driverRequests++
          assert.equal(url.searchParams.get('registration_type'), 'eq.last_mile')
          assert.equal(url.searchParams.get('is_active'), 'eq.true')
          assert.equal(url.searchParams.get('select'), 'id,name,phone,alternate_phone')
          if (emptyDrivers) return json([])
          return json([
            { id: 'driver-a', name: 'Ana Teste', phone: '(11) 98888-4321' },
            { id: 'driver-b', name: 'Ana Teste', phone: null, alternate_phone: '(11) 98888-5555' },
            { id: 'driver-c', name: 'Sem telefone', phone: null },
          ])
        }
        if (url.pathname === '/rest/v1/last_mile_ticket_templates') {
          if (missingTemplates) return json({ code: 'PGRST205', message: 'Missing table' }, 404)
          if (request.method() === 'GET') return json(Array.from(templates, ([key, body]) => ({ key, body })))
          const { key, body } = request.postDataJSON()
          templates.set(key, body)
          return json(null, 201)
        }
        if (url.pathname === '/rest/v1/last_mile_ticket_history') return json(history.filter(item => item.ticket_id === url.searchParams.get('ticket_id')?.slice(3)).toReversed())
        if (url.pathname === '/rest/v1/last_mile_tickets') {
          if (request.method() === 'GET') return json(records)
          if (failSave) return json({ message: 'Falha sintética ao salvar' }, 500)
          const body = request.postDataJSON()
          let row
          if (request.method() === 'POST') {
            row = { ...body, version: 1, updated_at: new Date().toISOString() }
            records.push(row)
          } else {
            assert.equal(request.method(), 'PATCH')
            row = records.find(item => item.id === url.searchParams.get('id')?.slice(3) && item.version === Number(url.searchParams.get('version')?.slice(3)))
            if (!row) return json([])
            row.content = body.content; row.version++; row.updated_at = new Date().toISOString()
          }
          history.push({ ticket_id: row.id, version: row.version, changed_by: 'synthetic-user', changed_at: row.updated_at, content: structuredClone(row.content) })
          return json(request.method() === 'POST' ? row : [row])
        }
      }
      blocked.push(request.url())
      return route.abort()
    })
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const button = name => page.getByRole('button', { name, exact: true })
    const field = name => name === 'Texto do modelo'
      ? page.getByRole('textbox', { name })
      : page.getByLabel(name, { exact: name === 'Remessa' })
    const saved = () => page.getByText('Ticket salvo na lista compartilhada.').waitFor()
    await page.goto(origin)
    assert.equal(await page.locator('input[type=file]').count(), 0)
    assert.deepEqual(await page.locator('th').allTextContents(), ['Remessa', 'Situação', 'Vencimento', 'Tipo', 'Motorista', 'Reclamação do cliente', 'Tratativa/observações', 'Ação'])
    const search = field('Pesquisar remessa, motorista ou cliente')
    const filter = field('Filtrar por situação')
    const y = async locator => (await locator.boundingBox()).y
    assert.equal(await y(search), await y(filter))
    assert.ok(await y(page.getByRole('heading', { name: /Lista de tickets/ })) < await y(page.getByRole('heading', { name: 'Conferir lista de remessas' })))
    await filter.selectOption('Resolvido')
    await search.fill('Motorista teste')
    const old = page.getByRole('row').filter({ hasText: legacy })
    await old.getByText('Embalagem aberta').waitFor()
    await old.getByText('Contato feito').waitFor()
    await button(`Analisar ${legacy}`).click()
    assert.equal(await field('Mensagem para cliente').inputValue(), 'Texto salvo anteriormente')
    assert.equal(records[0].version, 1, 'Opening old tickets does not migrate or overwrite saved data')
    await search.clear()
    await filter.selectOption('open')
    await button('+ Novo ticket').click()
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Análise do ticket sem remessa')
    await field('Remessa').fill(remessa)
    await field('Data de registro').fill('09/12/2026 15:24:28')
    assert.equal(await field('Data de vencimento').inputValue(), '10/12/2026 13:24:28')
    await field('Tel cliente').fill('(11) 99999-1234')
    for (const hidden of ['Valor', 'Tipo de bipagem', 'Último tipo de bipagem']) assert.equal(await page.getByLabel(hidden, { exact: true }).count(), 0)
    const formFields = await page.locator('.jt-ticket-fields > label').allTextContents()
    assert.ok(formFields.indexOf('Data de registro') < formFields.indexOf('Data de vencimento'))
    const driver = field('Motorista do cadastro')
    await driver.selectOption('driver-b')
    assert.equal(await driver.locator('option[value="driver-c"]:disabled').count(), 1)
    assert.equal(await page.getByRole('textbox', { name: 'Motorista', exact: true }).inputValue(), 'Ana Teste')
    assert.equal(await field('Número do motorista (DDD + número)').inputValue(), '5511988885555')
    assert.equal(await button('Atualizar motoristas do cadastro').count(), 0)
    await field('Reclamação do cliente').fill('Não recebi\nConferir a entrega')
    await field('Tratativa/observações').fill('Conferir com motorista')
    await field('Nome de quem atende (opcional)').fill('Marina')
    assert.match(await field('Mensagem para cliente').inputValue(), /Aqui é Marina/)
    await field('Modelo de mensagem').selectOption('address')
    await button('Editar modelo do cliente').click()
    const upload = field('Carregar texto do modelo (.txt UTF-8)')
    await upload.setInputFiles({ name: 'arquivo.png', mimeType: 'image/png', buffer: Buffer.from([1, 2]) })
    await page.getByText(/Selecione um arquivo .txt/).waitFor()
    await upload.setInputFiles({ name: 'endereco.txt', mimeType: 'text/plain', buffer: Buffer.from('Olá! Confirme o endereço da remessa {{remessa}}.') })
    await page.getByText(/Texto carregado no editor/).waitFor()
    assert.equal(templates.size, 0, 'Uploading only stages text locally')
    await field('Texto do modelo').fill(`${await field('Texto do modelo').inputValue()} Obrigado!`)
    await button('Salvar modelo compartilhado').click()
    await page.getByText(/Modelo compartilhado salvo/).waitFor()
    assert.match(templates.get('address'), /\{\{remessa\}\}/)
    await button('Editar modelo do motorista').click()
    assert.match(await field('Texto do modelo').inputValue(), /\{\{detalhes_ticket\}\}/)
    await button('Cancelar edição do modelo').click()
    const customer = field('Mensagem para cliente')
    assert.equal(await button('Aplicar modelo neste ticket').count(), 0)
    assert.equal(await customer.inputValue(), `Olá! Confirme o endereço da remessa ${remessa}. Obrigado!`)
    assert.equal(await customer.getAttribute('readonly'), '')
    await button('Editar msg para cliente').click()
    await customer.fill('Mensagem editada para teste')
    await field('Modelo de mensagem').selectOption('initial')
    await field('Modelo de mensagem').selectOption('address')
    assert.equal(await customer.inputValue(), `Olá! Confirme o endereço da remessa ${remessa}. Obrigado!`)
    assert.equal(await customer.getAttribute('readonly'), '')
    assert.equal(await page.locator('[aria-label="Mensagens para envio"]').getByRole('button', { name: 'Salvar ticket', exact: true }).count(), 0)
    assert.equal(await page.locator('[aria-label="Análise do ticket"]').getByLabel('Reclamação do cliente').count(), 1)
    const open = button('Enviar pelo WhatsApp')
    assert.equal(await open.isDisabled(), true)
    assert.equal(await page.getByLabel(/Conferi remessa/).count(), 0)
    await button('Salvar ticket').click()
    await saved()
    assert.equal(records[1].content.driverPhone, '5511988885555')
    assert.equal(records[1].content.values.motorista, 'Ana Teste')
    assert.equal(await open.isEnabled(), true)
    const popupPromise = page.waitForEvent('popup')
    await open.click()
    const popup = await popupPromise
    assert.match(popup.url(), /^https:\/\/wa\.me\/5511999991234\?text=/)
    await popup.close()
    assert.equal(records[1].content.customerSent, false)
    await page.getByText('Histórico e outras opções', { exact: true }).click()
    page.once('dialog', dialog => dialog.accept())
    await button('Já enviei · registrar envio').click()
    await saved()
    assert.equal(records[1].content.customerSent, true)
    await button('Ver histórico').click()
    await page.getByRole('heading', { name: 'Histórico · últimas 50 versões' }).waitFor()
    assert.equal(await page.locator('details > summary').filter({ hasText: /^Versão \d/ }).count(), 2)
    await field('Tratativa/observações').fill('Preservar esta edição')
    failSave = true
    await button('Salvar ticket').click()
    await page.getByText(/Falha sintética ao salvar/).waitFor()
    assert.equal(await field('Tratativa/observações').inputValue(), 'Preservar esta edição')
    await button('+ Novo ticket').click()
    await field('Remessa').fill(remessa)
    assert.equal(await button('Salvar ticket').isDisabled(), true, 'Duplicate waybills cannot overwrite saved tickets')
    page.on('dialog', dialog => dialog.accept())
    const permittedDriverRequests = driverRequests
    await page.goto(`${origin}?operator`)
    await button(`Analisar ${remessa}`).click()
    assert.equal(await field('Motorista do cadastro').count(), 0)
    await page.getByRole('status').filter({ hasText:'peça a liberação de Ver cadastros' }).waitFor()
    assert.equal(await field('Número do motorista (DDD + número)').inputValue(), '5511988885555')
    assert.equal(await field('Tratativa/observações').inputValue(), 'Conferir com motorista')
    assert.equal(await button('Editar modelo do cliente').count(), 0)
    await field('Modelo de mensagem').selectOption('address')
    assert.match(await customer.inputValue(), /Obrigado!$/)
    await page.setViewportSize({ width: 390, height: 844 })
    assert.ok(await y(search) < await y(filter), 'Filters stack on mobile')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Table scroll stays inside its panel')
    missingTemplates = true
    await page.reload()
    await button(`Analisar ${remessa}`).click()
    await page.getByText(/Os modelos padrão continuam disponíveis/).waitFor()
    await field('Modelo de mensagem').selectOption('address')
    assert.equal(await button('Aplicar modelo neste ticket').count(), 0)
    assert.equal(driverRequests, permittedDriverRequests, 'Users without Cadastros do not query the directory')
    assert.deepEqual(blocked, [])
    assert.deepEqual(errors, [])
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
