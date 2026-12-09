import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { build } from 'vite'
import { chromium } from 'playwright'

test('OCR saves shared tickets, survives reload, prevents stale writes and prepares confirmed WhatsApp messages', async () => {
  const result = await build({
    configFile: false, logLevel: 'error',
    plugins: [{
      name: 'ticket-test-entry',
      resolveId: id => id === 'virtual:ticket-entry' ? '\0virtual:ticket-entry' : null,
      load: id => id === '\0virtual:ticket-entry'
        ? `import React, {StrictMode} from 'react'; import {createRoot} from 'react-dom/client'; import JtTickets from '${process.cwd().replaceAll('\\', '/')}/src/JtTickets.tsx'; createRoot(document.getElementById('ticket-root')).render(React.createElement(StrictMode, null, React.createElement(JtTickets)));`
        : null,
    }],
    build: { write: false, rollupOptions: { input: 'virtual:ticket-entry' } },
  })
  const output = result.output
  const entry = output.find(file => file.type === 'chunk' && file.isEntry)
  const server = createServer((request, response) => {
    const path = decodeURIComponent((request.url ?? '/').split('?')[0]).replace(/^\//, '')
    if (!path) {
      response.setHeader('Content-Type', 'text/html')
      response.end(`<div id="ticket-root"></div><script type="module" src="/${entry.fileName}"></script>`)
      return
    }
    const asset = output.find(file => file.fileName === path)
    if (!asset) { response.statusCode = 404; response.end(); return }
    response.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'application/octet-stream')
    response.end(asset.type === 'chunk' ? asset.code : asset.source)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}/`
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    const context = await browser.newContext()
    const records = [], history = []
    let failSave = false, missingMigration = false, loseResponse = false
    const database = async route => {
      const request = route.request(), url = new URL(request.url())
      const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) })
      assert.equal(url.hostname, 'hcpvmahmiqipghceylle.supabase.co')
      if (missingMigration) return json({ code: 'PGRST205', message: 'Missing table' }, 404)
      if (url.pathname === '/rest/v1/last_mile_ticket_history') return json(history.filter(item => item.ticket_id === url.searchParams.get('ticket_id')?.slice(3)).toReversed())
      assert.equal(url.pathname, '/rest/v1/last_mile_tickets')
      if (request.method() === 'GET') return json(records)
      assert.ok(['POST', 'PATCH'].includes(request.method()))
      const body = request.postDataJSON()
      assert.ok(!JSON.stringify(body).includes('data:image'))
      if (failSave) return json({ message: 'Falha sintética ao salvar' }, 500)
      let row
      if (request.method() === 'POST') {
        if (records.some(item => item.id === body.id || (body.content.values.remessa && item.content.values.remessa === body.content.values.remessa))) return json({ code: '23505', message: 'Duplicate' }, 409)
        row = { ...body, version: 1, updated_at: new Date().toISOString() }
        records.push(row)
      } else {
        row = records.find(item => item.id === url.searchParams.get('id')?.slice(3) && item.version === Number(url.searchParams.get('version')?.slice(3)))
        if (!row) return json(null)
        row.content = body.content; row.version++; row.updated_at = new Date().toISOString()
      }
      history.push({ ticket_id: row.id, version: row.version, changed_by: 'synthetic-user', changed_at: row.updated_at, content: structuredClone(row.content) })
      if (loseResponse) { loseResponse = false; return route.abort('failed') }
      return json(row, request.method() === 'POST' ? 201 : 200)
    }
    await context.route('https://hcpvmahmiqipghceylle.supabase.co/**', database)
    const page = await context.newPage()
    const outgoing = []
    const errors = []
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(origin)
    await page.getByRole('heading', { name: /Tickets Last Mile Várzea/ }).waitFor()
    page.on('request', request => {
      if (!request.url().startsWith(origin) && !request.url().startsWith('blob:') && !request.url().startsWith('https://hcpvmahmiqipghceylle.supabase.co/rest/v1/last_mile_')) outgoing.push(request.url())
    })
    const image = await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 1200; canvas.height = 320
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#000'; ctx.font = '44px Arial'
      ctx.fillText('Remessa: 123456789012345', 35, 100)
      ctx.fillText('Situacao: Pendente', 35, 180)
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
      return [...new Uint8Array(await blob.arrayBuffer())]
    })
    await page.getByLabel(/Imagens dos tickets/).setInputFiles({ name: 'print-sintetico.png', mimeType: 'image/png', buffer: Buffer.from(image) })
    const importImage = async () => {
      await page.getByLabel(/Imagens dos tickets/).setInputFiles({ name: 'print-sintetico.png', mimeType: 'image/png', buffer: Buffer.from(image) })
      await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).click()
      await page.getByRole('status').getByText(/1 ticket\(s\) salvo/).waitFor({ timeout: 20000 })
    }
    await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).click()
    try {
      await page.waitForFunction(() => /imagens lidas|tiveram salvamento confirmado/.test(document.body.innerText), null, { timeout: 20000 })
    } catch (error) {
      throw new Error(`${error.message}; ${await page.locator('body').innerText()}; errors: ${errors.join(' | ')}; requests: ${outgoing.join(' | ')}`)
    }
    assert.match(await page.locator('body').innerText(), /1 imagens lidas/, `Browser errors: ${errors.join(' | ')}; requests: ${outgoing.join(' | ')}`)
    assert.equal(await page.getByLabel('Remessa', { exact: true }).inputValue(), '123456789012345')
    assert.equal(await page.getByAltText(/Print original print-sintetico.png/).count(), 1)
    assert.equal(records.length, 1)
    assert.equal(records[0].content.reviewed, false)
    assert.deepEqual(outgoing, [])
    await page.getByLabel('Remessas para conferir').fill('123456789012345, 000000000000006, inválida')
    await page.getByRole('status').getByText(/Já cadastradas: 123456789012345 · Novas: 000000000000006 · Inválidas: inválida/).waitFor()
    const open = page.getByRole('button', { name: 'Enviar pelo WhatsApp', exact: true })
    assert.equal(await open.isDisabled(), true)
    await page.getByLabel('Tel cliente').fill('(11) 99999-1234')
    await page.getByLabel('Número do motorista (DDD + número)').fill('(11) 98888-4321')
    await page.getByLabel('Observações do atendimento').fill('Conferir entrega com motorista')
    await page.getByLabel(/Conferi remessa/).check()
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('status').getByText('Ticket salvo na lista compartilhada.').waitFor()
    await page.getByLabel(/Confirmei que este telefone/).check()
    assert.equal(await open.isEnabled(), true)
    await context.route('https://wa.me/**', route => route.fulfill({ status: 200, body: 'Synthetic WhatsApp destination' }))
    const popupPromise = page.waitForEvent('popup')
    await open.click()
    const popup = await popupPromise
    assert.match(popup.url(), /^https:\/\/wa\.me\/5511999991234\?text=/)
    await popup.close()
    assert.equal(await open.isDisabled(), true)
    assert.equal(records[0].content.customerSent, false, 'Opening WhatsApp must not claim message sent')
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', { name: 'Já enviei · registrar envio' }).click()
    await page.getByRole('status').getByText('Ticket salvo na lista compartilhada.').waitFor()
    assert.equal(records[0].content.customerSent, true)
    await page.reload()
    await page.getByRole('button', { name: 'Analisar 123456789012345' }).click()
    assert.equal(await page.getByLabel('Observações do atendimento').inputValue(), 'Conferir entrega com motorista')
    assert.equal(await page.getByLabel('Número do motorista (DDD + número)').inputValue(), '(11) 98888-4321')
    assert.equal(await page.getByAltText(/Print original/).count(), 0)
    await page.getByRole('button', { name: 'Ver histórico' }).click()
    await page.getByRole('heading', { name: 'Histórico · últimas 50 versões' }).waitFor()
    assert.equal(await page.locator('details').count(), 3)
    await page.getByLabel('Observações do atendimento').fill('Resposta perdida')
    loseResponse = true
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('alert').getByText(/Não foi possível acessar os tickets/).waitFor()
    await page.getByRole('button', { name: 'Atualizar lista salva' }).click()
    await page.getByRole('status').getByText(/Lista atualizada/).waitFor()
    assert.equal(await page.getByText('Há alterações não salvas.', { exact: false }).count(), 0)
    assert.equal(await page.getByLabel('Observações do atendimento').inputValue(), 'Resposta perdida')
    await importImage()
    assert.equal(records.length, 1, 'Reimport updates the same saved remessa')
    assert.equal(records[0].content.values.telCliente, '(11) 99999-1234')
    assert.equal(records[0].content.notes, 'Resposta perdida')
    assert.equal(records[0].content.reviewed, false)
    await page.getByLabel('Observações do atendimento').fill('Alteração local')
    records[0].version++
    records[0].content.notes = 'Alteração da colega'
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('alert').getByText(/alterado por outra pessoa/).waitFor()
    assert.equal(await page.getByLabel('Observações do atendimento').inputValue(), 'Alteração local')
    assert.equal(records[0].content.notes, 'Alteração da colega')
    await page.getByRole('button', { name: 'Atualizar lista salva' }).click()
    await page.getByRole('status').getByText(/Lista atualizada/).waitFor()
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', { name: 'Descartar edições e carregar versão salva' }).click()
    assert.equal(await page.getByLabel('Observações do atendimento').inputValue(), 'Alteração da colega')
    await page.getByLabel('Situação', { exact: true }).fill('Resolvido')
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('status').getByText('Ticket salvo na lista compartilhada.').waitFor()
    await page.reload()
    await page.getByText('Nenhum ticket para este filtro.').waitFor()
    await page.getByLabel('Mostrar resolvidos').check()
    await page.getByRole('button', { name: 'Analisar 123456789012345' }).click()
    assert.equal(await page.getByLabel('Situação', { exact: true }).inputValue(), 'Resolvido')
    await page.getByLabel('Observações do atendimento').fill('Falha deve preservar esta edição')
    failSave = true
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('alert').getByText(/Falha sintética/).waitFor()
    assert.equal(await page.getByLabel('Observações do atendimento').inputValue(), 'Falha deve preservar esta edição')
    failSave = false
    await page.getByLabel('Remessa', { exact: true }).fill('invalid')
    assert.equal(await open.isDisabled(), true)
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('alert').getByText(/remessa deve ter 15/).waitFor()
    missingMigration = true
    page.once('dialog', dialog => dialog.accept())
    await page.reload()
    await page.getByRole('alert').getByText(/lista de tickets ainda não foi instalada/).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).isDisabled(), true)
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
