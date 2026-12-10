import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { build } from 'vite'
import { chromium } from 'playwright'

test('OCR saves shared tickets with deadlines, filters, duplicate protection and the supplied WhatsApp scripts', async () => {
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
    const context = await browser.newContext({ timezoneId: 'America/Sao_Paulo' })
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
      await page.getByRole('status').getByText(/já importada\(s\)/).waitFor({ timeout: 20000 })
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
    await page.getByLabel('Último tipo de bipagem', { exact: true }).fill('O entregador é [123456-F ANA TESTE[11988884321]] escaneador [777-F OUTRA PESSOA[11977771234]]')
    assert.equal(await page.getByLabel('Número do motorista (DDD + número)').inputValue(), '5511988884321')
    await page.getByLabel('Número do motorista (DDD + número)').fill('(11) 98888-4321')
    await page.getByLabel('Observações do atendimento').fill('Conferir entrega com motorista')
    await page.getByLabel('Data de registro', { exact: true }).fill('09/12/2026 15:24:28')
    assert.equal(await page.getByLabel('Data de vencimento', { exact: true }).inputValue(), '10/12/2026 13:24:28')
    assert.equal(await page.getByLabel('Data de vencimento', { exact: true }).getAttribute('readonly'), '')
    assert.equal(await page.getByLabel('Valor', { exact: true }).getAttribute('placeholder'), 'Não informado')
    assert.equal(await page.getByLabel(/Confirmei que este telefone/).count(), 0)
    assert.match(await page.getByLabel('Mensagem para cliente').inputValue(), /7- Recebi o produto com defeito/)
    await page.getByLabel('Modelo de mensagem').selectOption('address')
    await page.getByRole('button', { name: 'Aplicar modelo neste ticket' }).click()
    const addressMessage = page.getByLabel('Mensagem para cliente')
    assert.doesNotMatch(await addressMessage.inputValue(), /\[data da ocorrência\]|na data de/)
    assert.match(await addressMessage.inputValue(), /123456789012345 possui endereço incompleto/)
    await page.getByLabel(/Conferi remessa/).check()
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('status').getByText('Ticket salvo na lista compartilhada.').waitFor()
    assert.equal(await open.isEnabled(), true, 'The supplied customer template no longer requires an occurrence date')
    const datedCopy = (await addressMessage.inputValue()).replace('123456789012345 possui', '123456789012345, na data de [data da ocorrência], possui')
    await addressMessage.fill(datedCopy)
    await page.getByLabel(/Conferi remessa/).check()
    assert.equal(await open.isDisabled(), true, 'A pasted legacy template is still an unsaved edit even if its serialized text is normalized')
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('status').getByText('Ticket salvo na lista compartilhada.').waitFor()
    assert.doesNotMatch(await addressMessage.inputValue(), /\[data da ocorrência\]/)
    assert.equal(records[0].content.values.vencimento, '10/12/2026 13:24:28')
    assert.equal(await open.isEnabled(), true)
    await context.route('https://wa.me/**', route => route.fulfill({ status: 200, body: 'Synthetic WhatsApp destination' }))
    const popupPromise = page.waitForEvent('popup')
    await open.click()
    const popup = await popupPromise
    assert.match(popup.url(), /^https:\/\/wa\.me\/5511999991234\?text=/)
    await popup.close()
    assert.equal(await open.isEnabled(), true, 'No separate phone confirmation checkbox is required')
    assert.equal(records[0].content.customerSent, false, 'Opening WhatsApp must not claim message sent')
    await page.getByRole('radio', { name: 'Motorista', exact: true }).check()
    const driverPopupPromise = page.waitForEvent('popup')
    await open.click()
    const driverPopup = await driverPopupPromise
    assert.match(driverPopup.url(), /^https:\/\/wa\.me\/5511988884321\?text=/)
    assert.match(new URL(driverPopup.url()).searchParams.get('text'), /Vencimento: 10\/12\/2026 13:24:28/)
    await driverPopup.close()
    assert.equal(records[0].content.driverSent, false)
    await page.getByRole('radio', { name: 'Cliente', exact: true }).check()
    page.once('dialog', dialog => dialog.accept())
    await page.getByRole('button', { name: 'Já enviei · registrar envio' }).click()
    await page.getByRole('status').getByText('Ticket salvo na lista compartilhada.').waitFor()
    assert.equal(records[0].content.customerSent, true)
    delete records[0].content.values.registro
    history.forEach(row => { delete row.content.values.registro })
    await page.reload()
    await page.getByRole('button', { name: 'Analisar 123456789012345' }).click()
    assert.equal(await page.getByLabel('Data de registro', { exact: true }).inputValue(), '')
    assert.equal(await page.getByLabel('Observações do atendimento').inputValue(), 'Conferir entrega com motorista')
    assert.equal(await page.getByLabel('Número do motorista (DDD + número)').inputValue(), '(11) 98888-4321')
    assert.equal(await page.getByAltText(/Print original/).count(), 0)
    await page.getByRole('button', { name: 'Ver histórico' }).click()
    await page.getByRole('heading', { name: 'Histórico · últimas 50 versões' }).waitFor()
    assert.equal(await page.locator('details').count(), 4)
    await page.getByLabel('Observações do atendimento').fill('Resposta perdida')
    loseResponse = true
    await page.getByRole('button', { name: 'Salvar ticket', exact: true }).click()
    await page.getByRole('alert').getByText(/Não foi possível acessar os tickets/).waitFor()
    await page.getByRole('button', { name: 'Atualizar lista salva' }).click()
    await page.getByRole('status').getByText(/Lista atualizada/).waitFor()
    assert.equal(await page.getByText('Há alterações não salvas.', { exact: false }).count(), 0)
    assert.equal(await page.getByLabel('Observações do atendimento').inputValue(), 'Resposta perdida')
    const beforeDuplicate = records[0].version
    await importImage()
    assert.equal(records.length, 1, 'Reimport updates the same saved remessa')
    assert.equal(records[0].version, beforeDuplicate, 'An identical image is skipped without another OCR or database write')
    assert.equal(records[0].content.values.telCliente, '(11) 99999-1234')
    assert.equal(records[0].content.notes, 'Resposta perdida')
    assert.equal(records[0].content.reviewed, false)
    const changedCapture = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 320
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#000'; ctx.font = '44px Arial'
      ctx.fillText('Remessa: 123456789012345', 35, 100)
      ctx.fillText('Situacao: Resolvido', 35, 180)
      return canvas.toDataURL().split(',')[1]
    })
    await page.getByLabel(/Imagens dos tickets/).setInputFiles({ name: 'nova-captura.png', mimeType: 'image/png', buffer: Buffer.from(changedCapture, 'base64') })
    await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).click()
    await page.getByRole('status').getByText(/1 ticket\(s\) salvo/).waitFor({ timeout: 20000 })
    assert.equal(records.length, 1, 'A different capture of the same remessa still updates the existing ticket')
    assert.equal(records[0].content.values.situacao, 'Pendente', 'Reimport must not overwrite previously saved fields')
    assert.equal(records[0].content.notes, 'Resposta perdida')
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
    await page.getByLabel('Filtrar por situação').selectOption('Resolvido')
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
    missingMigration = false
    await page.reload()
    await page.getByRole('button', { name: 'Novo ticket manual' }).waitFor()
    const layoutImages = await page.evaluate(() => {
      return ['tiktok', 'common'].flatMap(layout => [1, 2].map(number => {
        const canvas = document.createElement('canvas')
        canvas.width = 2200; canvas.height = 1300
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 2200, 1300)
        ctx.fillStyle = 'black'; ctx.font = '20px Arial'
        const text = (value, x, y) => ctx.fillText(value, x, y)
        text('JMS https://jms.invalid/987654321098765', 100, 50)
        text('Numero da Remessa', 480, 300)
        text(layout === 'common' ? '000000000000002' : '000000000000003', 480, 340)
        text('Numero do pedido', 730, 300); text('987654321098765', 730, 340)
        text(layout === 'common' ? 'Objeto de chamada' : 'Canal do Ticket', 480, 400)
        text('Tipo de item problem', 480, 650); text('Tipo de item problem', 730, 650)
        text('Categoria geral', 480, 690); text('Avaria', 730, 690)
        text('data de registro', layout === 'common' ? 480 : 960, layout === 'common' ? 880 : 650)
        text(layout === 'common' ? '2026-12-09 10:00:00' : '2026-12-09 12:30:00', layout === 'common' ? 480 : 960, layout === 'common' ? 920 : 690)
        text('Descricao de item', 480, 1290)
        text('Busca: 987654321098765', 50, 1230)
        if (number === 1) {
          ctx.fillStyle = '#ebebeb'; ctx.fillRect(1210, 450, 940, 4); ctx.fillRect(1210, 650, 940, 4)
          ctx.fillStyle = 'black'
          text('Tipo de bipagem', 1250, 420)
          text('Descricao da etapa', 1450, 420)
          text('Base de escaneamento', 1880, 420)
          text('Assinatura', 1250, 500)
          text('O entregador e', 1450, 490)
          text('[00000000000-F ANA', 1450, 525)
          text('TESTE(11966661234)]', 1450, 560)
          text('ESCANEADOR IGNORADO', 1450, 720)
        } else {
          text('Nome do Cliente: REMETENTE', 1700, 450)
          text('TEL de remessa: 11988880000', 1700, 500)
          text('Valor de Indenizacao', 960, 1040); text('9999', 960, 1080)
          text('Recebimento info', 1210, 780); text('Liquidacao info', 1700, 780)
          text('Nome do destinatario: Ana Teste', 1210, 830)
          text('Peso cobravel: 100', 1700, 830)
          text('Endereco de destinatario: Rua Teste', 1210, 880)
          text('100 Centro', 1210, 910)
          text('TEL de destinatario: (11) 99999-0000', 1210, 960)
          text('Valor Mercadoria: 238.38', 1700, 960)
        }
        return { name: `${layout}-${number}.png`, data: canvas.toDataURL().split(',')[1] }
      }))
    })
    await page.getByLabel(/Imagens dos tickets/).setInputFiles(layoutImages.map(image => ({ name: image.name, mimeType: 'image/png', buffer: Buffer.from(image.data, 'base64') })))
    await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).click()
    await page.waitForFunction(() => /4 imagens lidas|tiveram salvamento confirmado/.test(document.body.innerText), null, { timeout: 90000 })
    assert.match(await page.locator('body').innerText(), /4 imagens lidas. 2 ticket\(s\) salvo/, JSON.stringify(records.map(row => row.content.values)))
    for (const remessa of ['000000000000002', '000000000000003']) {
      const row = records.find(row => row.content.values.remessa === remessa)
      assert.ok(row)
      assert.equal(row.content.sources.length, 2)
      assert.equal(row.content.values.cliente, '')
      assert.equal(row.content.values.telCliente, '5511999990000')
      assert.equal(row.content.values.endereco, 'Rua Teste 100 Centro')
      assert.equal(row.content.values.valor, '238,38')
      assert.equal(row.content.values.registro, remessa.endsWith('2') ? '09/12/2026 10:00:00' : '09/12/2026 12:30:00')
      assert.equal(row.content.values.vencimento, remessa.endsWith('2') ? '10/12/2026 08:00:00' : '10/12/2026 10:30:00')
      assert.equal(row.content.values.reclamacao, '')
      assert.equal(row.content.values.motorista, 'ANA TESTE')
      assert.equal(row.content.driverPhone, '5511966661234')
      assert.ok(!row.content.values.ultimaBipagem.includes('ESCANEADOR IGNORADO'))
      assert.equal(row.content.reviewed, false)
    }
    const versions = records.map(row => row.version)
    await page.getByLabel(/Imagens dos tickets/).setInputFiles(layoutImages.slice(0, 2).map((image, index) => ({ name: `renomeado-${index}.png`, mimeType: 'image/png', buffer: Buffer.from(image.data, 'base64') })))
    await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).click()
    await page.getByRole('status').getByText(/2 imagem\(ns\) já importada/).waitFor()
    assert.deepEqual(records.map(row => row.version), versions, 'Renaming an image must not defeat duplicate protection')
    const oldScan = 'O entregador e [123456-F ANA TESTE[11966BB1234]]'
    const legacyDriver = records.find(row => row.content.values.remessa === '000000000000003')
    legacyDriver.content.driverPhone = ''
    legacyDriver.content.values.ultimaBipagem = oldScan
    legacyDriver.content.customerMessage = 'Mensagem ajustada para o cliente'
    legacyDriver.content.driverMessage = 'Mensagem ajustada para o motorista'
    await page.getByLabel(/Imagens dos tickets/).setInputFiles({ name: layoutImages[0].name, mimeType: 'image/png', buffer: Buffer.from(layoutImages[0].data, 'base64') })
    await page.getByRole('button', { name: 'Reler prints selecionados', exact: true }).click()
    await page.getByRole('status').getByText(/1 ticket\(s\) salvo/).waitFor({ timeout: 30000 })
    assert.equal(records.length, 3)
    assert.equal(legacyDriver.content.driverPhone, '5511966661234')
    assert.equal(legacyDriver.content.values.ultimaBipagem, oldScan)
    assert.equal(legacyDriver.content.customerMessage, 'Mensagem ajustada para o cliente')
    assert.equal(legacyDriver.content.driverMessage, 'Mensagem ajustada para o motorista')
    const seed = structuredClone(records.find(row => row.content.values.remessa === '000000000000002'))
    for (const [remessa, situacao, registro] of [['000000000000004', 'Aguardando resposta do cliente', '08/12/2026 14:00:00'], ['000000000000005', 'Pendente', '']]) {
      const row = structuredClone(seed)
      row.id = crypto.randomUUID(); row.content.values = { ...row.content.values, remessa, situacao, registro, vencimento: '' }
      row.content.reviewed = true
      row.content.driverPhone = ''
      row.content.customerMessage = remessa.endsWith('4') ? 'O pacote de teste, na data de [data da ocorrência], não foi entregue.' : 'Texto salvo pela operação sem alterações'
      row.content.warnings = ['A data lida é a data de registro. O vencimento não aparece neste print e deve ser conferido no JMS.', 'Valor não foi lido com segurança. Confira e preencha manualmente.']
      records.push(row)
    }
    await page.reload()
    const listed = () => page.locator('tbody tr td:first-child').allTextContents()
    await page.getByRole('button', { name: 'Analisar 000000000000004' }).waitFor()
    assert.deepEqual(await listed(), ['000000000000004', '000000000000002', '000000000000003', '000000000000005'])
    await page.getByRole('button', { name: 'Analisar 000000000000004' }).click()
    assert.equal(await page.getByLabel('Data de vencimento', { exact: true }).inputValue(), '09/12/2026 12:00:00')
    assert.equal(await page.getByLabel(/Conferi remessa/).isChecked(), false, 'A recalculated legacy deadline needs another review')
    assert.equal(await page.getByLabel('Mensagem para cliente').inputValue(), 'O pacote de teste não foi entregue.')
    assert.equal(await page.getByLabel('Número do motorista (DDD + número)').inputValue(), '5511966661234', 'Legacy tickets reuse the last scan without reimporting images')
    assert.equal(records.find(row => row.content.values.remessa === '000000000000004').content.driverPhone, '', 'Loading must not save the detected phone automatically')
    assert.match(records.find(row => row.content.values.remessa === '000000000000004').content.customerMessage, /\[data da ocorrência\]/, 'Loading must preserve the stored original until saving')
    assert.equal(await page.getByText('Valor não foi lido com segurança. Confira e preencha manualmente.', { exact: true }).count(), 0)
    assert.equal(await page.getByText('A data lida é a data de registro. O vencimento não aparece neste print e deve ser conferido no JMS.', { exact: true }).count(), 0)
    assert.equal(records.find(row => row.content.values.remessa === '000000000000004').content.values.vencimento, '', 'Loading must not rewrite persisted records or historical snapshots')
    await page.getByLabel('Filtrar por situação').selectOption('Pendente')
    assert.deepEqual(await listed(), ['000000000000002', '000000000000003', '000000000000005'])
    await page.getByLabel('Filtrar por situação').selectOption('all')
    assert.equal((await listed()).at(-1), '123456789012345')
    await page.getByLabel('Filtrar por situação').selectOption('Aguardando resposta do cliente')
    assert.deepEqual(await listed(), ['000000000000004'])
    const noIdImage = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 240
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#000'; ctx.font = '44px Arial'; ctx.fillText('Remessa: ilegivel', 35, 100)
      return canvas.toDataURL().split(',')[1]
    })
    const beforeNoId = records.length
    for (const [index, name] of ['sem-id.png', 'sem-id-renomeado.png'].entries()) {
      const input = { name, mimeType: 'image/png', buffer: Buffer.from(noIdImage, 'base64') }
      await page.getByLabel(/Imagens dos tickets/).setInputFiles(index ? input : [input, { ...input, name: 'igual-no-lote.png' }])
      await page.getByRole('button', { name: 'Importar prints e salvar tickets' }).click()
      await page.getByRole('status').getByText(index ? /1 imagem\(ns\) já importada/ : /1 ticket\(s\) salvo/).waitFor({ timeout: 20000 })
      assert.equal(records.length, beforeNoId + 1, 'Even an unreadable remessa must not duplicate the same image on reimport')
    }
    await page.getByLabel(/Imagens dos tickets/).setInputFiles({ name: 'sem-id-releitura.png', mimeType: 'image/png', buffer: Buffer.from(noIdImage, 'base64') })
    await page.getByRole('button', { name: 'Reler prints selecionados', exact: true }).click()
    await page.getByRole('status').getByText(/1 imagens lidas/).waitFor({ timeout: 20000 })
    assert.equal(records.length, beforeNoId + 1, 'Explicit rereading also reuses image identity when no remessa is available')
    assert.deepEqual(outgoing.filter(url => !url.startsWith('https://wa.me/')), [])
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)) }
})
