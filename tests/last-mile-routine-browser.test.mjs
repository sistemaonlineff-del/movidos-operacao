import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { chromium } from 'playwright'

test('Last Mile checklist shares checks and training with another browser; Salvados exports a red PNG', async () => {
  const bundle = await build({
    stdin: {
      contents: `import { createRoot } from 'react-dom/client'; import Checklist from './src/LastMileChecklist'; import Salvage from './src/LastMileSalvage'; createRoot(document.getElementById('root')).render(location.pathname === '/salvados' ? <Salvage /> : <Checklist />);`,
      resolveDir: process.cwd(), loader: 'tsx',
    },
    outdir: 'tmp/last-mile-routine-test', bundle: true, write: false, platform: 'browser', format: 'esm',
    jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'test-storage',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/lib\/supabase$/ }, () => ({ path: 'store', namespace: 'routine-test' }))
        builder.onLoad({ filter: /.*/, namespace: 'routine-test' }, () => ({ contents: `
          const get = path => fetch(path).then(r => r.json())
          const post = (path, data) => fetch(path, { method: 'POST', body: data }).then(r => r.json())
          export const supabase = {
            auth: { getUser: async () => ({data:{user:{id:'tester'}}}) },
            from: table => ({
              select: () => ({eq: (_, day) => get('/'+table+'?day='+day), order: () => get('/'+table)}),
              upsert: record => post('/'+table, JSON.stringify(record)),
              insert: record => post('/'+table, JSON.stringify(record))
            }),
            storage: { from: () => ({
              upload: (path, file) => post('/object/'+path, file),
              createSignedUrl: async path => ({data:{signedUrl:'/object/'+path}})
            }) }
          }
        ` }))
      },
    }],
  })
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text
  const checks = new Map(), files = [], objects = new Map()
  const browser = await chromium.launch({ headless: true, channel: 'chrome' })
  try {
    async function open(path, permissions = []) {
      const context = await browser.newContext({ acceptDownloads: true, permissions, serviceWorkers: 'block' })
      await context.route('https://routine.test/**', async route => {
        const request = route.request(), url = new URL(request.url())
        const post = request.method() === 'POST'
        if (url.pathname === '/bundle.js') return route.fulfill({ contentType: 'text/javascript', body: js })
        if (url.pathname === '/last_mile_daily_checks') {
          if (post) {
            const entry = request.postDataJSON()
            checks.set(`${entry.day}:${entry.task}`, entry)
          }
          return route.fulfill({ json: { data: [...checks.values()].filter(entry => entry.day === url.searchParams.get('day')) } })
        }
        if (url.pathname === '/last_mile_training_files') {
          if (post) files.push(request.postDataJSON())
          return route.fulfill({ json: { data: files } })
        }
        if (url.pathname.startsWith('/object/')) {
          if (post) {
            objects.set(url.pathname, request.postDataBuffer())
            return route.fulfill({ json: { error: null } })
          }
          return route.fulfill({ contentType: 'application/pdf', body: objects.get(url.pathname), headers: { 'content-disposition': 'attachment; filename="guia.pdf"' } })
        }
        if (['/', '/salvados'].includes(url.pathname)) return route.fulfill({
          contentType: 'text/html', body: '<div id="root"></div><script type="module" src="/bundle.js"></script>',
        })
        return route.abort()
      })
      const page = await context.newPage()
      await page.goto(`https://routine.test${path}`)
      return page
    }

    const first = await open('/')
    const task = /SLA: mandar o print/
    await first.getByRole('checkbox', { name: task }).click()
    await first.locator('fieldset:not([disabled]) input:checked').waitFor()
    const training = Buffer.from('%PDF-1.4\n% Test fixture\n')
    await first.getByLabel('Assunto').fill('Guia de teste')
    await first.getByLabel('Material', { exact: false }).setInputFiles({ name: 'guia.pdf', mimeType: 'application/pdf', buffer: training })
    await first.getByRole('button', { name: 'Publicar material' }).click()
    await first.getByText('Material publicado para a equipe.').waitFor()

    const teammate = await open('/')
    await teammate.getByText('Guia de teste · guia.pdf').waitFor()
    assert.equal(await teammate.getByRole('checkbox', { name: task }).isChecked(), true)
    await teammate.getByRole('checkbox', { name: task }).click()
    await teammate.locator('fieldset:not([disabled])').waitFor()
    assert.equal(await teammate.getByRole('checkbox', { name: task }).isChecked(), false)
    await first.getByRole('button', { name: 'Atualizar' }).click()
    await first.locator('fieldset:not([disabled])').waitFor()
    assert.equal(await first.getByRole('checkbox', { name: task }).isChecked(), false)
    const material = teammate.waitForEvent('download')
    await teammate.getByRole('button', { name: 'Baixar', exact: true }).click()
    assert.deepEqual(await readFile(await (await material).path()), training)

    const salvage = await open('/salvados', ['clipboard-read', 'clipboard-write'])
    const shipment = salvage.getByLabel('Número da remessa')
    await shipment.fill('test-01')
    await shipment.press('Enter')
    await shipment.fill('TEST-01')
    await shipment.press('Enter')
    await salvage.getByRole('alert').filter({ hasText: 'já está no relatório' }).waitFor()
    await salvage.getByRole('button', { name: 'Gerar imagem' }).click()
    const image = salvage.getByAltText('Relatório de Salvados e Avaria')
    await image.waitFor()
    const png = await image.evaluate(async img => {
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return { height: canvas.height, red: [...ctx.getImageData(2, 2, 1, 1).data] }
    })
    assert.deepEqual(png, { height: 144, red: [255, 0, 0, 255] })
    await salvage.getByRole('button', { name: 'Copiar imagem' }).click()
    await salvage.getByText('Imagem copiada.').waitFor()
    const download = salvage.waitForEvent('download')
    await salvage.getByRole('link', { name: 'Baixar PNG' }).click()
    assert.equal((await readFile(await (await download).path())).subarray(1, 4).toString('ascii'), 'PNG')
  } finally { await browser.close() }
})
