import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { build } from 'vite'
import { chromium } from 'playwright'

test('local OCR creates a reviewable draft; WhatsApp opens only after recipient confirmation', async () => {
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
    const page = await context.newPage()
    const outgoing = []
    const errors = []
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(origin)
    await page.getByRole('heading', { name: /Tickets Last Mile Várzea/ }).waitFor()
    page.on('request', request => { if (!request.url().startsWith(origin) && !request.url().startsWith('blob:')) outgoing.push(request.url()) })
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
    await page.getByRole('button', { name: /Extrair rascunhos/ }).click()
    try {
      await page.waitForFunction(() => /imagens lidas|Falha no OCR local/.test(document.body.innerText), null, { timeout: 20000 })
    } catch (error) {
      throw new Error(`${error.message}; ${await page.locator('body').innerText()}; errors: ${errors.join(' | ')}; requests: ${outgoing.join(' | ')}`)
    }
    assert.match(await page.locator('body').innerText(), /1 imagens lidas/, `Browser errors: ${errors.join(' | ')}; requests: ${outgoing.join(' | ')}`)
    assert.equal(await page.getByLabel('Remessa', { exact: true }).inputValue(), '123456789012345')
    assert.equal(await page.getByAltText(/Print original print-sintetico.png/).count(), 1)
    assert.deepEqual(outgoing, [])
    await page.getByLabel('Remessas para conferir').fill('123456789012345, 000000000000006, inválida')
    await page.getByRole('status').getByText(/Já cadastradas: 123456789012345 · Novas: 000000000000006 · Inválidas: inválida/).waitFor()
    await page.getByLabel('Situação').fill('Resolvido')
    assert.equal(await page.getByRole('button', { name: /123456789012345 · 1 print/ }).count(), 0)
    await page.getByLabel('Mostrar resolvidos').check()
    assert.equal(await page.getByRole('button', { name: /123456789012345 · 1 print/ }).count(), 1)
    const open = page.getByRole('button', { name: /Abrir WhatsApp/ })
    assert.equal(await open.isDisabled(), true)
    await page.getByLabel('Tel cliente').fill('(11) 99999-1234')
    await page.getByLabel(/Conferi remessa/).check()
    await page.getByLabel(/Confirmei que este telefone/).check()
    assert.equal(await open.isEnabled(), true)
    await context.route('https://wa.me/**', route => route.fulfill({ status: 200, body: 'Synthetic WhatsApp destination' }))
    const popupPromise = page.waitForEvent('popup')
    await open.click()
    const popup = await popupPromise
    assert.match(popup.url(), /^https:\/\/wa\.me\/5511999991234\?text=/)
    await popup.close()
    assert.equal(await open.isDisabled(), true)
    await page.getByLabel('Remessa', { exact: true }).fill('invalid')
    assert.equal(await open.isDisabled(), true)
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
