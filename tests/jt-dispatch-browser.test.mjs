import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import * as XLSX from 'xlsx'

test('dispatch and monitoring generate local PNGs with video fields, copied/downloaded images and preview invalidation', async () => {
  const bundle = await build({ stdin: {
    contents: `import React from 'react';import{createRoot}from'react-dom/client';import JtDispatch from './src/JtDispatch';import JtMonitoring from './src/JtMonitoring';createRoot(document.getElementById('root')).render(location.pathname === '/monitoring' ? <JtMonitoring/> : <JtDispatch/>);`,
    resolveDir: process.cwd(), loader: 'tsx',
  }, outdir: 'tmp/jt-dispatch-tests', bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } })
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
    const context = await browser.newContext({ acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'], timezoneId: 'America/Sao_Paulo' })
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date('2026-12-10T01:20:00Z'))
    const unexpected = []
    page.on('request', request => { if (!request.url().startsWith('blob:') && !['/app.js', '/app.css', '/', '/monitoring'].includes(new URL(request.url()).pathname)) unexpected.push(request.url()) })
    await page.addInitScript(() => {
      window.drawnTexts = []
      window.drawnFonts = {}
      window.reportDots = []
      const arc = CanvasRenderingContext2D.prototype.arc
      CanvasRenderingContext2D.prototype.arc = function (...args) {
        window.reportDots.push(this.fillStyle)
        return arc.apply(this, args)
      }
      window.floorNotes = []
      const fillText = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        window.drawnTexts.push(text)
        window.drawnFonts[text] = this.font
        if (args[0] === 1260 && args[1] >= 207 && args[1] < 310) window.floorNotes.push(text)
        return fillText.call(this, text, ...args)
      }
    })
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    assert.equal(await page.getByLabel('Data do relatório').inputValue(), '2026-12-09')
    assert.equal(await page.getByLabel('Base', { exact: true }).inputValue(), 'F VZPA-SP')
    await page.getByLabel('ID do relatório').fill('ID-SINTETICO')
    await page.getByLabel('Data do relatório').fill('2026-12-09')
    await page.getByLabel('Horário de chegada do caminhão').fill('13:40')
    await page.getByLabel('Status').selectOption('Concluído')
    for (const label of ['Recebimento JMS', 'Quantidade de sacas', 'Avarias', 'Erros de triagem', 'Expedição JMS', 'Volume avulso', 'Não chegados', 'Backlog', 'Quantidade de motoristas'])
      await page.getByLabel(label, { exact: true }).fill('0')
    await page.getByLabel('Expedição JMS', { exact: true }).fill('686')
    assert.equal(await page.getByLabel('Total expedido (JMS)').inputValue(), '686')
    assert.equal(await page.getByLabel('Total expedido (JMS)').getAttribute('readonly'), '')
    const floorNote = 'Volumes aguardando retirada pelo motorista para concluir a limpeza do piso conforme conferencia da operacao'
    await page.getByLabel('Observação do piso limpo').fill(floorNote)
    await page.getByRole('button', { name: 'Gerar imagem' }).click()
    await page.getByRole('alert').getByText(/foto da chegada/).waitFor()
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2
      return Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0))
    }))
    const photo = { name: 'sintetica.png', mimeType: 'image/png', buffer: png }
    await page.getByLabel('Foto da chegada do caminhão').setInputFiles(photo)
    await page.getByLabel('Foto do piso limpo').setInputFiles(photo)
    await page.getByRole('button', { name: 'Salvar rascunho' }).click()
    await page.getByText('Rascunho salvo neste navegador.').waitFor()
    await page.reload()
    await page.getByText('Rascunho recuperado neste navegador.').waitFor()
    assert.equal(await page.getByLabel('Expedição JMS', { exact: true }).inputValue(), '686')
    await page.getByRole('button', { name: 'Gerar imagem' }).click()
    const image = page.getByAltText('Imagem do relatório de fim de expedição')
    await image.waitFor()
    assert.deepEqual(await image.evaluate(image => [image.naturalWidth, image.naturalHeight]), [1800, 900])
    const texts = await page.evaluate(() => window.drawnTexts)
    const headerFonts = await page.evaluate(() => [window.drawnFonts['FIM DE EXPEDIÇÃO'], window.drawnFonts['09/12/2026']])
    assert.match(headerFonts[0], /43px/)
    assert.equal(headerFonts[1], headerFonts[0])
    for (const expected of ['F VZPA-SP', 'ID: ID-SINTETICO', 'Total expedido (JMS)']) assert.ok(texts.includes(expected), expected)
    const expectedOrder = ['Recebimento JMS', 'Quantidade de sacas', 'Expedição JMS', 'Volume avulso', 'Não chegados', 'Avarias', 'Erros de triagem', 'Total expedido (JMS)', 'Horário de chegada do caminhão', 'Quantidade de motoristas', 'Backlog', 'Status']
    assert.deepEqual(texts.filter(text => expectedOrder.includes(text)), expectedOrder)
    const noteLines = await page.evaluate(() => window.floorNotes)
    assert.ok(noteLines.length > 1)
    assert.equal(noteLines.join(' '), floorNote)
    await page.getByRole('button', { name: 'Copiar imagem' }).click()
    await page.getByText('Imagem copiada. Cole no WhatsApp e confira antes de enviar.').waitFor()
    assert.ok(await page.evaluate(async () => (await (await navigator.clipboard.read())[0].getType('image/png')).size > 1000))
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Baixar PNG' }).click()
    const download = await downloading
    assert.equal(download.suggestedFilename(), 'jt-fim-expedicao-2026-12-09.png')
    assert.deepEqual((await readFile(await download.path())).subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    await page.getByLabel('Volume avulso', { exact: true }).fill('12')
    assert.equal(await image.count(), 0)
    await page.goto(`http://127.0.0.1:${server.address().port}/monitoring`)
    assert.equal(await page.getByLabel('Data do monitoramento').count(), 0)
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ['Número de pedido JMS', 'Entregador', 'Tempo de digitação', 'Horário Registro Pacote Problemático', 'Horário da entrega', 'Motivos dos pacotes problemáticos'],
      ...Array.from({ length: 36 }, (_, index) => [String(index + 1).padStart(15, '0'), `Motorista ${index + 1}`, index < 30 ? 46000 : '', 46000, 46000, index < 33 ? 'Ausência do destinatário' : 'Expedida mas não chegou']),
    ]), 'sheet0')
    const file = { name: 'monitoramento-sintetico.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) }
    await page.clock.setFixedTime(new Date('2026-12-10T02:24:00Z'))
    await page.getByLabel('Relatório de monitoramento do JMS').setInputFiles(file)
    await page.getByText('Baixa pendente: 3 · Entregue: 30 · Insucesso: 3 · Taxa de baixa: 83,33%').waitFor()
    assert.equal(await page.getByLabel('Base do monitoramento').inputValue(), 'F VZPA-SP')
    await page.getByAltText('Imagem do monitoramento página 2').waitFor()
    assert.equal(await page.getByAltText(/Imagem do monitoramento página/).count(), 2)
    const monitoringTexts = await page.evaluate(() => window.drawnTexts)
    for (const expected of ['Motorista 1', 'Motorista 36', 'Total geral', '83,33%', '09/12/2026', '23:24', 'TAXA BAIXA DE ENTREGA']) assert.ok(monitoringTexts.includes(expected), expected)
    const dots = await page.evaluate(() => window.reportDots)
    assert.ok(dots.includes('#63a889') && dots.includes('#f1683c'))
    await page.locator('.jt-dispatch-preview').first().getByRole('button', { name: 'Copiar imagem', exact: true }).click()
    await page.getByText('Imagem copiada. Cole no WhatsApp e confira antes de enviar.').waitFor()
    const monitoringDownload = page.waitForEvent('download')
    await page.locator('.jt-dispatch-preview').nth(1).getByRole('button', { name: 'Baixar PNG', exact: true }).click()
    assert.equal((await monitoringDownload).suggestedFilename(), 'jt-monitoramento-2026-12-09-2.png')
    await page.getByLabel('Relatório de monitoramento do JMS').setInputFiles({ name: 'invalido.xlsx', mimeType: file.mimeType, buffer: Buffer.from('not an export') })
    await page.getByRole('alert').waitFor()
    assert.equal(await page.getByAltText(/Imagem do monitoramento página/).count(), 0)
    assert.deepEqual(unexpected, [])
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
