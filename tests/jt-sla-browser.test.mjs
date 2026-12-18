import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import XLSX from 'xlsx'
import { readFile } from 'node:fs/promises'

test('J&T indicators store the calculated daily SLA and download one combined PNG', async () => {
  const bundle = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import SlaIndicators from './src/SlaIndicators';createRoot(document.getElementById('root')).render(<SlaIndicators/>);`,
    resolveDir: process.cwd(), loader: 'tsx' }, outdir: 'tmp/jt-sla-tests', bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } })
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).contents
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.contents
  const server = createServer((request, response) => {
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
    await page.reload()
    await page.getByLabel('Mês do calendário').fill('2026-12')
    await page.getByLabel('2026-12-09', { exact: true }).getByText('33,33%').waitFor()
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
