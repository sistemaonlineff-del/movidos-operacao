import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import PizZip from 'pizzip'
import XLSX from 'xlsx'

test('public form uploads evidence directly, then private finance reviews without changing amounts', async () => {
  const period = '22222222-2222-4222-8222-222222222222'
  const secondPeriod = '55555555-5555-4555-8555-555555555555'
  const historical = { id: '66666666-6666-4666-8666-666666666666', financial_period_id: null, jt_financial_period_id: secondPeriod, partner: 'jt',
    drop_name: 'DRP-B', responsible: 'Synthetic', period_label: '35. 1Q', identifiers: ['=1+1'], observation: '', files: [], status: 'pending', created_at: '2026-12-01T12:00:00Z' }
  const storage = new Map(), apiCalls = []
  let record = null, downloaded = false
  const environment = { ...process.env }, originalFetch = globalThis.fetch
  const plugin = { name: 'contest-browser-stubs', setup(builder) {
    builder.onResolve({ filter: /^\.\/(access|lib\/supabase)$/ }, args => ({ path: args.path, namespace: 'stub' }))
    builder.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: args.path === './access'
      ? 'export const useAccess=()=>({can:()=>true})'
      : `export const supabase={auth:{getSession:async()=>({data:{session:{access_token:'synthetic-user'}}})},storage:{from:()=>({uploadToSignedUrl:async(path,token,file)=>{const response=await fetch('/__upload?path='+encodeURIComponent(path),{method:'PUT',body:file});return response.ok?{data:{},error:null}:{data:null,error:new Error('Upload failed')}}})}}` }))
  } }
  const bundle = await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import Review,{ContestationUpload}from './src/FinancialContestations';createRoot(document.getElementById('root')).render(location.pathname==='/contestar-fechamento'?<ContestationUpload/>:<Review/>);`, resolveDir: process.cwd(), loader: 'tsx' }, outfile: 'tmp/contestations-tests/browser.js', bundle: true, write: false, platform: 'browser', format: 'esm', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [plugin] })
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).contents
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.contents
  await build({ entryPoints: ['api/financial/invoices.ts'], outfile: 'tmp/contestations-tests/browser-api.cjs', bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
  const module = await import(pathToFileURL(`${process.cwd()}/tmp/contestations-tests/browser-api.cjs`).href)
  const handler = module.default.default ?? module.default
  Object.assign(process.env, { SUPABASE_URL: 'https://synthetic-contest.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-key' })
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
    assert.equal(url.hostname, 'synthetic-contest.supabase.co')
    if (url.pathname === '/auth/v1/user') return Response.json({ id: '33333333-3333-4333-8333-333333333333' })
    if (url.pathname.endsWith('/user_profiles')) return Response.json([{ role: 'operator', is_active: true }])
    if (url.pathname.endsWith('/user_module_permissions')) return Response.json([{ screen_access_version: 2, screen_access: { '/financeiro/contestacoes': true } }])
    if (url.pathname.endsWith('/financial_contestation_open_periods')) return Response.json([{ partner: 'imile', period_id: period }])
    if (url.pathname.endsWith('/financial_contestation_period_catalog')) return Response.json([
      { id: period, label: '35. 1Q', partner: 'imile' }, { id: secondPeriod, label: '35. 1Q', partner: 'jt' },
    ].filter(entry => !url.searchParams.has('id') || url.searchParams.get('id').includes(entry.id)))
    if (url.pathname.endsWith('/financial_contestation_history_periods')) return Response.json([{ label: '35. 1Q' }])
    if (url.pathname.endsWith('/rpc/reserve_financial_contestation')) return Response.json(true)
    if (url.pathname.endsWith('/financial_contestations')) {
      if (init?.method === 'POST') { record = { status: 'uploading', created_at: new Date().toISOString(), ...JSON.parse(init.body) }; return Response.json(record) }
      if (init?.method === 'PATCH') { Object.assign(record, JSON.parse(init.body)); return Response.json([record]) }
      if (url.searchParams.has('id')) return Response.json(record && url.searchParams.get('id') === `eq.${record.id}` ? [record] : [])
      return Response.json([record, historical].filter(entry => entry && (!url.searchParams.has('partner') || url.searchParams.get('partner') === `eq.${entry.partner}`)))
    }
    if (url.pathname.includes('/storage/v1/object/upload/sign/')) return Response.json({ url: '/signed?token=test-token' })
    if (url.pathname.includes('/storage/v1/object/sign/')) { downloaded = true; return Response.json({ signedURL: '/private-download?token=test-token' }) }
    if (url.pathname.includes('/storage/v1/object/financial-contestations/')) {
      const path = url.pathname.split('/financial-contestations/')[1]
      return storage.has(path) ? new Response(storage.get(path)) : Response.json({ error: 'missing' }, { status: 404 })
    }
    throw new Error(`Unexpected ${url.pathname}`)
  }
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1')
      if (url.pathname === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); return res.end(js) }
      if (url.pathname === '/bundle.css') { res.setHeader('Content-Type', 'text/css'); return res.end(css) }
      if (url.pathname.startsWith('/brand/')) { res.setHeader('Content-Type', 'image/png'); return res.end(await readFile(`public${url.pathname}`)) }
      if (url.pathname === '/__upload') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk)
        storage.set(url.searchParams.get('path'), Buffer.concat(chunks))
        res.statusCode = 201; return res.end()
      }
      if (url.pathname === '/api/financial/contestations') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk)
        req.body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
        req.query = { ...Object.fromEntries(url.searchParams), __financialContestations: '1' }
        apiCalls.push({ mode: req.body?.mode, size: Buffer.concat(chunks).length })
        res.status = code => { res.statusCode = code; return res }
        res.json = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); return res }
        return await handler(req, res)
      }
      res.setHeader('Content-Type', 'text/html')
      res.end('<html><head><link rel="stylesheet" href="/bundle.css"/></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')
    } catch (error) { res.statusCode = 500; res.end(String(error)) }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
    const context = await browser.newContext()
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === base) return route.continue()
      if (url.hostname === 'synthetic-contest.supabase.co' && url.pathname.endsWith('/private-download'))
        return route.fulfill({ status: 200, body: url.searchParams.get('download')?.includes('SACA2') ? secondVideo : url.searchParams.get('download')?.endsWith('.pdf') ? file : firstVideo, headers: { 'Access-Control-Allow-Origin': '*' } })
      return route.abort()
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(`${base}/contestar-fechamento?partner=imile`)
    await page.getByText('Fechamento: 35. 1Q').waitFor()
    assert.equal(await page.locator('select').count(), 0, 'the fixed partner link locks the assigned period')
    await page.getByLabel('Sigla do DROP').fill('DRP')
    await page.getByLabel('Nome do responsável').fill('Maria')
    const file = Buffer.from('%PDF-1.7\nSynthetic evidence\n%%EOF')
    const firstVideo = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisomSynthetic video WB1')])
    const secondVideo = Buffer.alloc(26 * 1024 * 1024)
    Buffer.from([0, 0, 0, 24]).copy(secondVideo)
    secondVideo.write('ftypisomSynthetic video SACA2', 4)
    await page.getByLabel('Waybill ou saca 1', { exact: true }).fill('WB1')
    await page.getByLabel('Observação do pacote/saca 1', { exact: true }).fill('Vídeo da primeira entrega')
    await page.getByLabel('Observações gerais (opcional)', { exact: true }).fill('Conferir todas as evidências')
    await page.getByLabel('Comprovantes do pacote/saca 1', { exact: true }).setInputFiles([
      { name: 'video.mp4', mimeType: 'video/mp4', buffer: firstVideo },
      { name: 'prova.pdf', mimeType: 'application/pdf', buffer: file },
    ])
    await page.getByRole('button', { name: 'Adicionar Waybill/saca' }).click()
    await page.getByLabel('Waybill ou saca 2', { exact: true }).fill('REMOVER')
    await page.getByLabel('Observação do pacote/saca 2', { exact: true }).fill('Não deve ser enviada')
    await page.getByRole('button', { name: 'Adicionar Waybill/saca' }).click()
    await page.getByLabel('Waybill ou saca 3', { exact: true }).fill('SACA2')
    await page.getByLabel('Observação do pacote/saca 3', { exact: true }).fill('Saca devolvida ao remetente')
    await page.getByLabel('Comprovantes do pacote/saca 3', { exact: true }).setInputFiles({ name: 'video.mp4', mimeType: 'video/mp4', buffer: secondVideo })
    await page.getByRole('button', { name: 'Ver vídeo: video.mp4', exact: true }).first().click()
    await page.waitForFunction(() => document.querySelector('video')?.getAttribute('src')?.startsWith('blob:'))
    await page.getByRole('button', { name: 'Fechar vídeo', exact: true }).click()
    assert.equal(await page.locator('video').count(), 0)
    await page.getByRole('button', { name: 'Remover pacote/saca 2', exact: true }).click()
    assert.equal(await page.getByLabel('Waybill ou saca 2', { exact: true }).inputValue(), 'SACA2')
    assert.equal(await page.getByLabel('Observação do pacote/saca 2', { exact: true }).inputValue(), 'Saca devolvida ao remetente')
    await page.getByRole('button', { name: 'Adicionar Waybill/saca' }).click()
    await page.getByLabel('Waybill ou saca 3', { exact: true }).fill('wb1')
    await page.getByRole('button', { name: 'Enviar contestação' }).click()
    await page.getByRole('alert').filter({ hasText: /distintos/ }).waitFor()
    assert.equal(apiCalls.filter(call => call.mode === 'reserve').length, 0)
    await page.getByLabel('Waybill ou saca 3', { exact: true }).fill('SEM-ARQUIVO')
    await page.getByLabel('Observação do pacote/saca 3', { exact: true }).fill('Sem vídeo disponível')
    await page.getByLabel('Comprovantes do pacote/saca 3', { exact: true }).setInputFiles(Array.from({ length: 8 }, (_, index) => ({ name: `extra-${index}.pdf`, mimeType: 'application/pdf', buffer: file })))
    await page.getByText(/Selecionados: 11 de 10/).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Enviar contestação' }).isDisabled(), true)
    assert.equal(apiCalls.filter(call => call.mode === 'reserve').length, 0)
    await page.getByLabel('Comprovantes do pacote/saca 3', { exact: true }).setInputFiles([])
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    }
    await page.getByRole('button', { name: 'Enviar contestação' }).click()
    await page.getByRole('status').filter({ hasText: 'Contestação recebida' }).waitFor()
    assert.equal(record.status, 'pending')
    assert.deepEqual(record.identifiers, ['WB1', 'SACA2', 'SEM-ARQUIVO'])
    assert.equal(record.observation, 'Conferir todas as evidências')
    assert.deepEqual(record.identifier_observations, [
      { identifier: 'WB1', observation: 'Vídeo da primeira entrega' },
      { identifier: 'SACA2', observation: 'Saca devolvida ao remetente' },
      { identifier: 'SEM-ARQUIVO', observation: 'Sem vídeo disponível' },
    ])
    assert.equal(record.files[0].identifier, 'WB1')
    assert.equal(record.files[1].identifier, 'WB1')
    assert.equal(record.files[2].identifier, 'SACA2')
    assert.equal(storage.size, 3)
    assert.ok(apiCalls.every(call => call.size < 65536), 'evidence never passes through API')
    await page.goto(`${base}/financeiro/contestacoes`)
    await page.getByLabel('Período', { exact: true }).selectOption('35. 1Q')
    await page.getByRole('rowheader', { name: 'DRP-B', exact: true }).waitFor()
    await page.getByLabel('Parceiro', { exact: true }).selectOption('imile')
    await page.getByRole('rowheader', { name: 'DRP', exact: true }).waitFor()
    assert.equal(await page.getByRole('rowheader', { name: 'DRP-B', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Expandir DRP', exact: true }).click()
    const firstGroup = page.locator('.contestation-evidence').filter({ has: page.getByRole('heading', { name: 'Waybill/saca: WB1', exact: true }) })
    await firstGroup.getByText('Observação deste pacote/saca: Vídeo da primeira entrega').waitFor()
    assert.equal(await firstGroup.getByRole('button').count(), 3)
    const secondGroup = page.locator('.contestation-evidence').filter({ has: page.getByRole('heading', { name: 'Waybill/saca: SACA2', exact: true }) })
    await secondGroup.getByText('Observação deste pacote/saca: Saca devolvida ao remetente').waitFor()
    assert.equal(await secondGroup.getByRole('button').count(), 2)
    await firstGroup.getByRole('button', { name: 'Ver vídeo: video.mp4' }).click()
    await firstGroup.locator('video[src^="blob:"]').waitFor()
    assert.equal(await firstGroup.locator('video').getAttribute('controls'), '')
    await firstGroup.getByRole('button', { name: 'Fechar vídeo' }).click()
    assert.equal(await firstGroup.locator('video').count(), 0)
    await page.getByText('Observação deste pacote/saca: Sem vídeo disponível').waitFor()
    const xlsxDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Baixar XLSX consolidado do período' }).click()
    const xlsxFile = await xlsxDownload
    assert.match(xlsxFile.suggestedFilename(), /\.xlsx$/)
    const workbook = XLSX.read(await readFile(await xlsxFile.path()))
    const sheet = workbook.Sheets[workbook.SheetNames[0]]
    const rows = XLSX.utils.sheet_to_json(sheet)
    assert.deepEqual(rows.filter(row => row.DROP === 'DRP').map(row => [row['Waybill ou saca'], row['Observações do Waybill/saca']]), [
      ['WB1', 'Vídeo da primeira entrega'], ['WB1', 'Vídeo da primeira entrega'], ['SACA2', 'Saca devolvida ao remetente'], ['SEM-ARQUIVO', 'Sem vídeo disponível'],
    ])
    assert.equal(rows.find(row => row.DROP === 'DRP-B').Parceiro, 'J&T')
    assert.equal(rows.find(row => row.DROP === 'DRP-B')['Waybill ou saca'], '=1+1')
    assert.ok(Object.values(sheet).every(cell => !cell?.f), 'XLSX cells are text, not formulas')
    const zipDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Baixar ZIP com comprovantes e planilha' }).click()
    const zipArtifact = await zipDownload
    const archive = new PizZip(await readFile(await zipArtifact.path()))
    assert.match(Object.keys(archive.files).find(name => name.endsWith('_prova.pdf')), /^DRP_WB1_/)
    const firstVideoName = Object.keys(archive.files).find(name => name.startsWith('DRP_WB1_') && name.endsWith('.mp4'))
    const secondVideoName = Object.keys(archive.files).find(name => name.startsWith('DRP_SACA2_') && name.endsWith('.mp4'))
    assert.ok(firstVideoName); assert.ok(secondVideoName)
    assert.deepEqual(archive.file(firstVideoName).asNodeBuffer(), firstVideo)
    assert.deepEqual(archive.file(secondVideoName).asNodeBuffer(), secondVideo)
    assert.match(archive.file('contestacoes.csv').asText(), /Vídeo da primeira entrega/)
    assert.match(archive.file('contestacoes.csv').asText(), /SACA2/)
    await page.getByLabel('Nota da revisão').fill('Conferido manualmente')
    await page.getByRole('button', { name: 'Registrar revisão' }).click()
    await page.getByText('Revisão: Conferido manualmente').waitFor()
    assert.equal(record.status, 'reviewed')
    assert.equal(record.amount, undefined)
    const download = page.waitForResponse(response => response.url().includes('/api/financial/contestations') && response.request().postDataJSON()?.mode === 'download')
    await page.getByRole('button', { name: 'WB1 · prova.pdf' }).click()
    await download
    assert.equal(downloaded, true)
    delete record.identifier_observations
    delete record.files[1].identifier
    await page.goto(`${base}/financeiro/contestacoes`)
    await page.getByLabel('Período', { exact: true }).selectOption('35. 1Q')
    await page.getByRole('button', { name: 'Expandir DRP', exact: true }).click()
    await page.getByRole('heading', { name: 'Arquivos sem código informado' }).waitFor()
    assert.equal(await page.getByText(/Observação deste pacote\/saca:/).count(), 0)
    await page.getByText('Observações do DROP: Conferir todas as evidências').waitFor()
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
    globalThis.fetch = originalFetch
    for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key]
    Object.assign(process.env, environment)
  }
})
