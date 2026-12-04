import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import PizZip from 'pizzip'

test('public form uploads evidence directly, then private finance reviews without changing amounts', async () => {
  const period = '22222222-2222-4222-8222-222222222222'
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
    if (url.pathname.endsWith('/user_profiles')) return Response.json([{ role: 'admin', is_active: true }])
    if (url.pathname.endsWith('/financial_periods')) return Response.json(url.searchParams.has('id')
      ? [{ id: period, label: '35. 1Q', partner: 'Private Partner', financial_view_id: null }]
      : [{ id: period, label: '35. 1Q', partner: 'Private Partner', financial_view_id: null },
        { id: '55555555-5555-4555-8555-555555555555', label: '35. 1Q', partner: 'Other Private Name', financial_view_id: null }])
    if (url.pathname.endsWith('/financial_views')) return Response.json([])
    if (url.pathname.endsWith('/rpc/reserve_financial_contestation')) return Response.json(true)
    if (url.pathname.endsWith('/financial_contestations')) {
      if (init?.method === 'POST') { record = { status: 'uploading', created_at: new Date().toISOString(), ...JSON.parse(init.body) }; return Response.json(record) }
      if (init?.method === 'PATCH') { Object.assign(record, JSON.parse(init.body)); return Response.json([record]) }
      return Response.json(record ? [record] : [])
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
        return route.fulfill({ status: 200, body: url.searchParams.get('download')?.includes('SACA2') ? Buffer.from('%PDF-1.7\nSecond evidence\n%%EOF') : Buffer.from('%PDF-1.7\nSynthetic evidence\n%%EOF'), headers: { 'Access-Control-Allow-Origin': '*' } })
      return route.abort()
    })
    const page = await context.newPage()
    await page.goto(`${base}/contestar-fechamento`)
    await page.getByLabel('Fechamento').locator('option').nth(1).waitFor({ state: 'attached' })
    assert.deepEqual(await page.getByLabel('Fechamento').locator('option').allTextContents(), ['Selecione o período', '35. 1Q'])
    await page.getByLabel('Sigla do DROP').fill('DRP')
    await page.getByLabel('Nome do responsável').fill('Maria')
    await page.getByLabel('Fechamento').selectOption(period)
    await page.getByLabel(/Waybills ou sacas/).fill('WB1\nSACA2')
    await page.getByLabel('Observações ou explicações do DROP').fill('Vídeo da primeira entrega')
    const file = Buffer.from('%PDF-1.7\nSynthetic evidence\n%%EOF')
    const secondFile = Buffer.from('%PDF-1.7\nSecond evidence\n%%EOF')
    await page.getByLabel(/^Evidências/).setInputFiles([
      { name: 'prova.pdf', mimeType: 'application/pdf', buffer: file },
      { name: 'segunda.pdf', mimeType: 'application/pdf', buffer: secondFile },
    ])
    await page.getByLabel('Código referente a prova.pdf').selectOption('WB1')
    await page.getByLabel('Código referente a segunda.pdf').selectOption('SACA2')
    await page.getByRole('button', { name: 'Enviar contestação' }).click()
    await page.getByRole('status').filter({ hasText: 'Contestação recebida' }).waitFor()
    assert.equal(record.status, 'pending')
    assert.deepEqual(record.identifiers, ['WB1', 'SACA2'])
    assert.equal(record.observation, 'Vídeo da primeira entrega')
    assert.equal(record.files[0].identifier, 'WB1')
    assert.equal(record.files[1].identifier, 'SACA2')
    assert.equal(storage.size, 2)
    assert.ok(apiCalls.every(call => call.size < 65536), 'evidence never passes through API')
    await page.goto(`${base}/financeiro/contestacoes`)
    await page.getByText('Waybills/sacas: WB1, SACA2').waitFor()
    await page.getByText('Observações do DROP: Vídeo da primeira entrega').waitFor()
    await page.getByLabel('DROP para exportar').selectOption('DRP')
    await page.getByLabel('Período para exportar').selectOption(period)
    const zipDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Baixar ZIP com arquivos e planilha' }).click()
    const zipArtifact = await zipDownload
    const archive = new PizZip(await readFile(await zipArtifact.path()))
    assert.match(Object.keys(archive.files).find(name => name.endsWith('_prova.pdf')), /^DRP_WB1_/)
    assert.match(Object.keys(archive.files).find(name => name.endsWith('_segunda.pdf')), /^DRP_SACA2_/)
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
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
    globalThis.fetch = originalFetch
    for (const key of Object.keys(process.env)) if (!(key in environment)) delete process.env[key]
    Object.assign(process.env, environment)
  }
})
