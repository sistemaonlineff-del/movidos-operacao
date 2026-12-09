import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('manual dispatch generates a local horizontal PNG, copies/downloads, and invalidates on change', async () => {
  const bundle = await build({ stdin: {
    contents: `import React from 'react';import{createRoot}from'react-dom/client';import JtDispatch from './src/JtDispatch';createRoot(document.getElementById('root')).render(<JtDispatch/>);`,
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
    const context = await browser.newContext({ acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })
    const page = await context.newPage()
    const unexpected = []
    page.on('request', request => { if (!request.url().startsWith('blob:') && !['/app.js', '/app.css', '/'].includes(new URL(request.url()).pathname)) unexpected.push(request.url()) })
    await page.goto(`http://127.0.0.1:${server.address().port}`)
    await page.getByLabel('ID / base').fill('BASE-SINTETICA')
    await page.getByLabel('Data do relatório').fill('2026-12-09')
    await page.getByLabel('Horário de chegada do caminhão').fill('13:40')
    await page.getByLabel('Status').selectOption('Concluído')
    for (const label of ['Recebimento JMS', 'Quantidade de sacas', 'Avarias', 'Erros de triagem', 'Expedição JMS', 'Volume avulso', 'Não chegados', 'Backlog', 'Quantidade de motoristas'])
      await page.getByLabel(label, { exact: true }).fill('0')
    await page.getByRole('button', { name: 'Gerar imagem' }).click()
    await page.getByRole('alert').getByText(/foto da chegada/).waitFor()
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 2; canvas.height = 2
      return Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0))
    }))
    const photo = { name: 'sintetica.png', mimeType: 'image/png', buffer: png }
    await page.getByLabel('Foto da chegada do caminhão').setInputFiles(photo)
    await page.getByLabel('Foto do piso limpo').setInputFiles(photo)
    await page.getByRole('button', { name: 'Gerar imagem' }).click()
    const image = page.getByAltText('Imagem do relatório de fim de expedição')
    await image.waitFor()
    assert.deepEqual(await image.evaluate(image => [image.naturalWidth, image.naturalHeight]), [1800, 900])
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
    assert.deepEqual(unexpected, [])
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
