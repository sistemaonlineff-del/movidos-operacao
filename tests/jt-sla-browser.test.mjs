import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import XLSX from 'xlsx'
import { readFile } from 'node:fs/promises'

test('J&T indicators store the full daily SLA and generate its PNG in another browser context', async () => {
  const reports = new Map()
  const bundle = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import SlaIndicators from './src/SlaIndicators';createRoot(document.getElementById('root')).render(<SlaIndicators userId="test-user"/>);`,
    resolveDir: process.cwd(), loader: 'tsx' }, outdir: 'tmp/jt-sla-tests', bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{
      name: 'local-sla-storage',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/lib\/supabase$/ }, () => ({ path: 'sla-store', namespace: 'test' }))
        builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: `
          export const supabase = { from: table => ({
            select: () => ({ gte: (_, first) => ({ lte: (_, last) => fetch('/'+table+'?first='+first+'&last='+last).then(r=>r.json()) }) }),
            upsert: report => fetch('/'+table,{ method:'POST',body:JSON.stringify(report) }).then(r=>r.json())
          }) }
        ` }))
      },
    }] })
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).contents
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.contents
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost')
    if (url.pathname === '/jt_sla_daily') {
      response.setHeader('Content-Type', 'application/json')
      if (request.method === 'POST') {
        const chunks = []
        for await (const chunk of request) chunks.push(chunk)
        const report = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        reports.set(report.day, report)
        response.end(JSON.stringify({ error: null }))
      } else {
        const [first, last] = ['first', 'last'].map(key => url.searchParams.get(key))
        response.end(JSON.stringify({ data: [...reports.values()].filter(report => report.day >= first && report.day <= last), error: null }))
      }
      return
    }
    if (request.url === '/app.js') { response.setHeader('Content-Type', 'text/javascript'); response.end(js) }
    else if (request.url === '/app.css') { response.setHeader('Content-Type', 'text/css'); response.end(css) }
    else { response.setHeader('Content-Type', 'text/html'); response.end('<link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>') }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' })
    const context = await browser.newContext({ acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })
    const page = await context.newPage()
    await page.addInitScript(() => {
      window.reportTexts = []
      const original = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        window.reportTexts.push([text, this.fillStyle])
        return original.call(this, text, ...args)
      }
    })
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    await page.getByText(/Entrega realizada.*Deve ser assinado/).waitFor()
    const excel = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(excel, XLSX.utils.aoa_to_sheet([
      ['Número da Remessa', 'Tipo Problemático', 'Horário da entrega', 'Data prevista de entrega', 'Entregue no prazo？'],
      ['TEST-1', 'Atraso', '10:00', '09/12/2026', 'N'], ['TEST-2', 'Outro', '12:00', '09/12/2026', 'Y'], ['TEST-3', '', '', '09/12/2026', ''],
    ]), 'sheet0')
    await page.getByLabel(/Relatório exportado do JMS/).setInputFiles({ name: 'relatorio.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(excel, { type: 'buffer', bookType: 'xlsx' }) })
    await page.getByLabel('2026-12-09', { exact: true }).getByText('33,33%').waitFor()
    assert.equal(await page.getByLabel('Data do relatório').inputValue(), '2026-12-09')
    await page.getByRole('button', { name: 'Gerar imagem' }).click()
    await page.getByAltText('Imagem do relatório SLA diário').waitFor()
    const sizes = await page.locator('.sla-previews img').evaluateAll(images => images.map(image => [image.naturalWidth, image.naturalHeight]))
    assert.deepEqual(sizes, [[1100, 761]])
    const drawn = await page.evaluate(() => window.reportTexts)
    assert.ok(drawn.some(([text, color]) => text === '33,33%' && color === '#ff0000'))
    assert.ok(drawn.some(([text]) => text === 'Qtd. de entregas no prazo: 1'))
    assert.ok(drawn.some(([text]) => text === 'Fora do prazo: 2'))
    assert.ok(!drawn.some(([text]) => text.includes('Não compara com o prazo prometido')))
    assert.deepEqual(drawn.map(([text]) => text).filter(text => ['Atraso', 'Outro', 'Sem tipo informado'].includes(text)), ['Atraso', 'Outro'])
    await page.getByRole('article').filter({ hasText: 'SLA diário' }).getByRole('button', { name: 'Copiar imagem' }).click()
    await page.getByText('Imagem copiada. Cole no WhatsApp e confira antes de enviar.').waitFor()
    assert.ok(await page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('image/png')).size > 1000))
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Baixar PNG' }).click()
    const download = await downloadPromise
    assert.equal(download.suggestedFilename(), 'jt-sla-2026-12-09.png')
    assert.deepEqual((await readFile(await download.path())).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    assert.equal(await page.getByRole('alert').count(), 0)
    const fresh = await browser.newContext()
    const history = await fresh.newPage()
    await history.goto(`http://127.0.0.1:${server.address().port}`)
    await history.getByLabel('Mês do calendário').fill('2026-12')
    await history.getByRole('button', { name: 'Selecionar relatório de 2026-12-09' }).click()
    assert.equal(await history.getByLabel('Data do relatório').inputValue(), '2026-12-09')
    await history.getByRole('button', { name: 'Gerar imagem' }).click()
    await history.getByAltText('Imagem do relatório SLA diário').waitFor()
    assert.deepEqual(reports.get('2026-12-09').problems, [{ name: 'Atraso', count: 1 }, { name: 'Outro', count: 1 }, { name: 'Sem tipo informado', count: 1 }])
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
