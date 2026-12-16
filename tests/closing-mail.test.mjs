import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'

await mkdir('tmp/mail-tests', { recursive: true })
await build({ entryPoints: ['server/closing-mail.ts'], outfile: 'tmp/mail-tests/mail.cjs', bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
await build({ entryPoints: ['api/financial/send-closing.ts'], outfile: 'tmp/mail-tests/handler.cjs', bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
await build({ entryPoints: ['api/financial/send-closing.ts', 'server/last-mile-closing-mail.ts', 'server/closing-mail.ts', 'src/financialData.ts', 'src/financialReport.ts', 'src/financialScope.ts', 'src/dropOptions.ts', 'src/screenPermissions.ts', 'src/lastMileClosingData.ts', 'src/lastMileClosingPdf.ts', 'src/maisEnviosRecipients.ts'], outdir: 'tmp/mail-tests/native', outbase: '.', bundle: false, platform: 'node', format: 'esm' })
await build({ entryPoints: ['api/financial/mais-envios.ts', 'server/mais-envios-review.ts', 'src/maisEnviosCnabReview.ts', 'src/maisEnviosCnab.ts', 'src/maisEnviosReport.ts', 'src/maisEnviosClosing.ts', 'src/cnabInter.ts'], outdir: 'tmp/mail-tests/native', outbase: '.', bundle: false, platform: 'node', format: 'esm' })
const { configuredMailer, mailFailureMessage, verifyMailConnection } = await import(pathToFileURL(`${process.cwd()}/tmp/mail-tests/mail.cjs`).href)

test('mail failures explain safe error categories without exposing provider responses or secrets', () => {
  assert.match(mailFailureMessage({ code: 'EAUTH' }), /senha de aplicativo/)
  assert.match(mailFailureMessage({ code: 'ETIMEDOUT' }), /conexão/)
  assert.match(mailFailureMessage({ code: 'EENVELOPE' }), /remetente ou destinatário/)
  assert.match(mailFailureMessage({ code: 'EMESSAGE' }), /conteúdo ou anexo/)
  for (const code of ['EAUTH', 'ESOCKET', 'UNKNOWN']) {
    assert.ok(!mailFailureMessage({ code, message: 'secret-password', response: 'secret-token' }).includes('secret'))
  }
  assert.match(mailFailureMessage(null), /não confirmou/)
})

test('mail connector blocks missing configuration and submits PDF to Microsoft only after authorization', async () => {
  const originalEnv = { ...process.env }
  const originalFetch = globalThis.fetch
  try {
    for (const name of Object.keys(process.env).filter(name => name.startsWith('MAIL_'))) delete process.env[name]
    assert.throws(configuredMailer, /remetente/)
    Object.assign(process.env, { MAIL_FROM: 'sender@example.com', MAIL_PROVIDER: 'microsoft365', MAIL_MS_TENANT_ID: 'test-tenant', MAIL_MS_CLIENT_ID: 'client', MAIL_MS_CLIENT_SECRET: 'test-secret' })
    let calls = 0
    let reject = false
    globalThis.fetch = async (url, init) => {
      calls++
      if (url.startsWith('https://login.microsoftonline.com/')) return Response.json({ access_token: 'test-only' })
      assert.equal(url, 'https://graph.microsoft.com/v1.0/users/sender%40example.com/sendMail')
      const payload = JSON.parse(init.body)
      assert.equal(payload.saveToSentItems, true)
      assert.equal(payload.message.toRecipients[0].emailAddress.address, 'drop@example.com')
      assert.equal(Buffer.from(payload.message.attachments[0].contentBytes, 'base64').toString(), '%PDF-test')
      assert.equal(payload.message.body.contentType, 'Text')
      return new Response(null, { status: reject ? 403 : 202 })
    }
    const mail = { to: 'drop@example.com', subject: 'Closing', body: 'Message', attachmentName: 'closing.pdf', pdf: Buffer.from('%PDF-test') }
    assert.equal(await configuredMailer()(mail), 'microsoft365')
    assert.equal(calls, 2)
    reject = true
    await assert.rejects(configuredMailer()(mail), /não confirmou/)
    globalThis.fetch = async () => new Response(null, { status: 401 })
    await assert.rejects(configuredMailer()(mail), /autorizar/)
  } finally {
    globalThis.fetch = originalFetch
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name]
    Object.assign(process.env, originalEnv)
  }
})

test('direct mail endpoint requires a bearer session before touching a provider', async () => {
  const module = await import(pathToFileURL(`${process.cwd()}/tmp/mail-tests/handler.cjs`).href)
  const handler = module.default.default ?? module.default
  let status
  const response = { setHeader() {}, status(value) { status = value; return this }, json() { return this } }
  await handler({ method: 'POST', headers: {}, body: {} }, response)
  assert.equal(status, 401)
  await handler({ method: 'DELETE', headers: {} }, response)
  assert.equal(status, 405)
})

test('SMTP requires verified TLS and sends supplied PDF and review attachments as buffers', async () => {
  const originalEnv = { ...process.env }
  let closed = false
  try {
    Object.assign(process.env, { MAIL_PROVIDER: 'smtp', MAIL_FROM: 'sender@example.com', MAIL_SMTP_HOST: 'smtp.example.com', MAIL_SMTP_PORT: '587', MAIL_SMTP_USER: 'sender@example.com', MAIL_SMTP_PASSWORD: 'test-only' })
    const createTransport = options => {
      assert.equal(options.requireTLS, true)
      assert.equal(options.tls.rejectUnauthorized, true)
      assert.equal(options.secure, false)
      return { close() { closed = true }, async sendMail(mail) {
        assert.equal(mail.to, 'drop@example.com')
        assert.equal(mail.disableFileAccess, true)
        assert.equal(mail.disableUrlAccess, true)
        assert.equal(mail.attachments[0].content.toString(), '%PDF-test')
        assert.equal(mail.attachments[1].filename, 'review.txt')
        assert.equal(mail.attachments[1].contentType, 'text/plain')
        assert.equal(mail.attachments[1].content.toString(), 'RASCUNHO')
        return { accepted: ['drop@example.com'], rejected: [] }
      } }
    }
    assert.equal(await configuredMailer(createTransport)({ to: 'drop@example.com', subject: 'Closing', body: 'Test', attachmentName: 'test.pdf', pdf: Buffer.from('%PDF-test'), additionalAttachments: [{ name: 'review.txt', content: Buffer.from('RASCUNHO'), contentType: 'text/plain' }] }), 'smtp')
    assert.equal(closed, true)
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name]
    Object.assign(process.env, originalEnv)
  }
})

test('SMTP diagnostic authenticates without sendMail, closes transport and sanitizes failures', async () => {
  const originalEnv = { ...process.env }
  let verified = 0, closed = 0, fail = false
  try {
    Object.assign(process.env, { MAIL_PROVIDER: 'smtp', MAIL_FROM: 'sender@example.com', MAIL_SMTP_HOST: 'smtp.example.com', MAIL_SMTP_PORT: '465', MAIL_SMTP_USER: 'sender@example.com', MAIL_SMTP_PASSWORD: 'secret-password' })
    const createTransport = options => {
      assert.equal(options.secure, true)
      assert.equal(options.tls.rejectUnauthorized, true)
      return {
        async verify() { verified++; if (fail) throw Object.assign(new Error('secret-password'), { code: 'EAUTH' }); return true },
        async sendMail() { assert.fail('Diagnostic must never send mail') },
        close() { closed++ },
      }
    }
    await verifyMailConnection(createTransport)
    assert.equal(verified, 1); assert.equal(closed, 1)
    fail = true
    await assert.rejects(verifyMailConnection(createTransport), error => error.status === 502 && /senha de aplicativo/.test(error.message) && !error.message.includes('secret-password'))
    assert.equal(verified, 2); assert.equal(closed, 2)
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name]
    Object.assign(process.env, originalEnv)
  }
})

for (const scope of ['imile', 'jt']) test(`API ${scope} isolates saved recipients, PDF and logs and never retries uncertain sends`, async () => {
  const originalEnv = { ...process.env }
  const originalFetch = globalThis.fetch
  const module = await import(pathToFileURL(`${process.cwd()}/tmp/mail-tests/handler.cjs`).href)
  const handler = module.default.default ?? module.default
  const userId = '11111111-1111-4111-8111-111111111111'
  const dropId = '22222222-2222-4222-8222-222222222222'
  const periodId = '33333333-3333-4333-8333-333333333333'
  const detailId = '44444444-4444-4444-8444-444444444444'
  const partner = scope === 'jt' ? 'J&T EXPRESS LTDA' : 'IMILE DELIVERY BRAZIL LTDA'
  let active = true, manage = false, providerFails = false, finishFails = false, testMode = false
  let role = 'operador'
  let sends = 0, reservations = 0, log = null
  let snapshotEmail = 'registered@example.com'
  let loseFinancialRead = false
  let detailDateOverride = false
  const payload = { dropId, periodId, detailIds: [detailId], period: 'SETEMBRO', partner, subject: 'Test', body: 'Message', to: 'untrusted@example.com' }
  const invoke = async (body = payload, method = 'POST') => {
    let result
    const response = { setHeader() {}, status(status) { this.statusCode = status; return this }, json(value) { result = { status: this.statusCode, body: value }; return this } }
    await handler({ method, headers: { authorization: 'Bearer test-token' }, query: { scope }, body: { ...body, scope } }, response)
    return result
  }
  try {
    Object.assign(process.env, { SUPABASE_URL: 'https://mail-test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-key', MAIL_PROVIDER: 'microsoft365', MAIL_FROM: 'sender@example.com', MAIL_MS_TENANT_ID: 'test-tenant', MAIL_MS_CLIENT_ID: 'test-client', MAIL_MS_CLIENT_SECRET: 'test-secret' })
    delete process.env.MAIL_TEST_RECIPIENT
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
      if (url.hostname === 'login.microsoftonline.com') return Response.json({ access_token: 'test-only' })
      if (url.hostname === 'graph.microsoft.com') {
        sends++
        const message = JSON.parse(init.body).message
        assert.equal(message.toRecipients[0].emailAddress.address, testMode ? 'fabioaf9@gmail.com' : 'registered@example.com')
        if (testMode) {
          assert.match(message.subject, /Teste/)
          assert.equal(message.attachments[0].name, 'movidos-teste-email.pdf')
          assert.match(Buffer.from(message.attachments[0].contentBytes, 'base64').toString('latin1'), /Documento ficticio/)
        } else {
          const pdf = Buffer.from(message.attachments[0].contentBytes, 'base64').toString('latin1')
          assert.match(pdf, /^%PDF-/)
          assert.match(pdf, detailDateOverride ? /12\/12\/2026/ : /10\/12\/2026/)
          assert.doesNotMatch(pdf, detailDateOverride ? /10\/12\/2026/ : /12\/12\/2026/)
          assert.doesNotMatch(pdf, /08\/12\/2026|DESATUALIZADO|OUTRO-WAYBILL/)
          assert.match(pdf, /WAYBILL-SALVO/)
          assert.match(pdf, scope === 'jt' ? /Fechamento por DROP - J&T/ : /Fechamento por DROP - iMile/)
          if (scope === 'jt') assert.doesNotMatch(pdf, /iMile|IMILE/)
        }
        if (providerFails) throw new Error('Simulated lost response')
        return new Response(null, { status: 202 })
      }
      assert.equal(url.origin, 'https://mail-test.supabase.co')
      if (url.pathname === '/auth/v1/user') return Response.json({ id: userId, email: 'fabioaf9@gmail.com' })
      if (url.pathname.endsWith('/user_profiles')) return Response.json([{ role, is_active: active }])
      if (testMode) assert.ok(!['/drops', '/financial_periods', '/financial_drop_items', '/financial_payment_history'].some(path => url.pathname.endsWith(path)))
      if (url.pathname.endsWith('/user_module_permissions')) return Response.json([{ screen_access_version:2, screen_access:{'/financeiro/pagamento-total':manage,'/financeiro/jt/pagamento-total':manage} }])
      const financialTables = ['financial_periods','financial_views','financial_drop_items','financial_payment_history','loss_events','email_logs']
      const requestedTable = url.pathname.split('/').at(-1)
      assert.ok(financialTables.map(name => scope === 'jt' ? `jt_${name}` : name).includes(requestedTable), `Unexpected table for ${scope}: ${requestedTable}`)
      if (scope === 'jt') url.pathname = url.pathname.replace('/jt_', '/')
      assert.ok(!url.pathname.endsWith('/drops'), 'Sending old closing must not read current registration')
      if (url.pathname.endsWith('/financial_periods')) return Response.json([{ id: periodId, label: 'SETEMBRO', partner, payment_date: '2026-12-08', financial_view_id: 'view' }])
      if (url.pathname.endsWith('/financial_views')) return Response.json([{ id: 'view', notes: JSON.stringify({ summary: { paymentDate: '2026-12-10' } }) }])
      if (url.pathname.endsWith('/financial_drop_items')) return Response.json([])
      if (url.pathname.endsWith('/financial_payment_history')) return Response.json([{ id: detailId, financial_period_id: periodId, drop_name_snapshot: 'DROP', drop_id: dropId, responsible: 'Davi', email: snapshotEmail, paid_at: '2026-12-12T15:00:00Z', observation: JSON.stringify({ movidosClosing: { paymentDateOverride: detailDateOverride } }) }])
      if (url.pathname.endsWith('/loss_events')) {
        if (loseFinancialRead) return Response.json({ message: 'Failed to read' }, { status: 503 })
        if (url.searchParams.get('financial_period_id') === 'is.null') return Response.json([])
        return Response.json([
          { financial_period_id: periodId, drop_id: dropId, drop_name_snapshot: 'DROP', waybill: 'WAYBILL-SALVO' },
          { financial_period_id: periodId, drop_id: userId, drop_name_snapshot: 'DROP', waybill: 'OUTRO-WAYBILL' },
        ])
      }
      assert.ok(url.pathname.endsWith('/email_logs'))
      if (init?.method === 'POST') {
        if (log) return Response.json({ code: '23505', message: 'Duplicate' }, { status: 409 })
        reservations++
        log = { id: 'log-id', ...JSON.parse(init.body) }
        assert.equal(log.status, 'enviando')
        return Response.json({ id: log.id })
      }
      if (init?.method === 'PATCH') {
        if (finishFails) return Response.json({ message: 'Write failed' }, { status: 503 })
        Object.assign(log, JSON.parse(init.body))
        return new Response(null, { status: 204 })
      }
      return Response.json(log ? [log] : [])
    }
    assert.equal((await invoke()).status, 403)
    manage = true; active = false
    assert.equal((await invoke()).status, 403)
    active = true
    assert.equal((await invoke({ ...payload, detailIds: ['55555555-5555-4555-8555-555555555555'] })).status, 400)
    assert.equal((await invoke({ ...payload, dropId: userId })).status, 400)
    snapshotEmail = ''
    assert.equal((await invoke()).status, 400)
    snapshotEmail = 'registered@example.com'
    process.env.MAIL_TEST_RECIPIENT = 'another@example.com'
    assert.deepEqual((await invoke(undefined, 'GET')).body, { configured: true, from: 'sender@example.com', testRecipient: 'another@example.com' })
    const blocked = await invoke()
    assert.equal(blocked.status, 403)
    assert.match(blocked.body.error, /MAIL_TEST_RECIPIENT.*redeploy/)
    assert.equal(sends, 0)
    assert.equal(reservations, 0)
    delete process.env.MAIL_TEST_RECIPIENT
    assert.equal((await invoke(undefined, 'GET')).body.testRecipient, null)
    process.env.MAIL_TEST_RECIPIENT = '   '
    assert.equal((await invoke(undefined, 'GET')).body.testRecipient, null)
    loseFinancialRead = true
    assert.equal((await invoke()).status, 503)
    assert.equal(reservations, 0)
    loseFinancialRead = false
    const stalePdf = Buffer.from('%PDF-1.7\nDESATUALIZADO 08/12/2026\n%%EOF').toString('base64')
    const concurrent = await Promise.all([invoke({ ...payload, pdf: stalePdf }), invoke({ ...payload, pdf: stalePdf })])
    delete process.env.MAIL_TEST_RECIPIENT
    assert.ok(concurrent.some(result => result.body.status === 'aceito'))
    assert.equal(sends, 1)
    assert.equal(reservations, 1)
    assert.equal(log.responsible, 'Davi')
    assert.equal(log.recipient_email, 'registered@example.com')
    assert.equal((await invoke()).body.duplicate, true)
    assert.equal(sends, 1)
    log = null; providerFails = true; detailDateOverride = true
    assert.equal((await invoke()).body.status, 'incerto')
    assert.equal((await invoke()).status, 409)
    assert.equal(sends, 2)
    assert.equal((await invoke()).body.retryOf, undefined)
    log = null; providerFails = false; finishFails = true
    assert.equal((await invoke()).body.status, 'incerto')
    assert.equal((await invoke()).status, 409)
    assert.equal(sends, 3)
    testMode = true; log = null; finishFails = false
    assert.equal((await invoke({ mode: 'verify' })).status, 403)
    const testPayload = { mode: 'test', to: 'forged@example.com', pdf: 'ignored', subject: 'ignored' }
    assert.equal((await invoke(testPayload)).status, 403)
    role = 'admin'
    assert.equal((await invoke({ mode: 'verify' })).status, 400)
    assert.equal(sends, 3)
    process.env.MAIL_TEST_RECIPIENT = 'another@example.com'
    assert.equal((await invoke(testPayload)).status, 403)
    delete process.env.MAIL_TEST_RECIPIENT
    assert.equal((await invoke(testPayload)).body.status, 'aceito')
    assert.equal(log.financial_period_id, undefined)
    assert.equal(log.drop_id, undefined)
    assert.equal(log.recipient_email, 'fabioaf9@gmail.com')
    assert.equal((await invoke(testPayload)).body.duplicate, true)
    assert.equal(sends, 4)
    log.status = 'incerto'
    assert.equal((await invoke(testPayload)).body.retryOf, log.id)
    log.status = 'enviando'
    assert.equal((await invoke(testPayload)).body.retryOf, undefined)
    assert.equal(sends, 4)
  } finally {
    globalThis.fetch = originalFetch
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name]
    Object.assign(process.env, originalEnv)
  }
})

test('reconciled test retry preserves the original and reserves at most once, including concurrent or uncertain retries', async () => {
  const originalEnv = { ...process.env }
  const originalFetch = globalThis.fetch
  const module = await import(pathToFileURL(`${process.cwd()}/tmp/mail-tests/handler.cjs`).href)
  const handler = module.default.default ?? module.default
  const originalId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const retryId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const original = { id: originalId, status: 'incerto', sent_at: '2026-09-16T01:31:17.377Z', recipient_email: 'fabioaf9@gmail.com', subject: 'MOVIDOS - Teste de envio de e-mail', attachment_name: 'movidos-teste-email.pdf', drop_name_snapshot: 'TESTE FICTICIO', drop_id: null, financial_period_id: null, delivery_key: createHash('sha256').update('mail-test:fabioaf9@gmail.com:2026-09-16').digest('hex') }
  let prior = { ...original }, retryLog = null, active = true, role = 'admin', failSend = false, failFinish = false, failRead = false
  let sends = 0, reservations = 0
  const payload = { mode: 'test', retryOf: originalId, reconciled: true }
  const invoke = async (body = payload) => {
    let result
    const response = { setHeader() {}, status(status) { this.statusCode = status; return this }, json(value) { result = { status: this.statusCode, body: value }; return this } }
    await handler({ method: 'POST', headers: { authorization: 'Bearer test-token' }, body }, response)
    return result
  }
  try {
    Object.assign(process.env, { SUPABASE_URL: 'https://mail-test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-key', MAIL_PROVIDER: 'microsoft365', MAIL_FROM: 'sender@example.com', MAIL_MS_TENANT_ID: 'test-tenant', MAIL_MS_CLIENT_ID: 'test-client', MAIL_MS_CLIENT_SECRET: 'test-secret' })
    delete process.env.MAIL_TEST_RECIPIENT
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
      if (url.hostname === 'login.microsoftonline.com') return Response.json({ access_token: 'test-only' })
      if (url.hostname === 'graph.microsoft.com') {
        sends++
        const message = JSON.parse(init.body).message
        assert.equal(message.toRecipients[0].emailAddress.address, 'fabioaf9@gmail.com')
        assert.match(Buffer.from(message.attachments[0].contentBytes, 'base64').toString('latin1'), /Documento ficticio/)
        if (failSend) throw new Error('Simulated uncertain retry')
        return new Response(null, { status: 202 })
      }
      assert.equal(url.origin, 'https://mail-test.supabase.co')
      if (url.pathname === '/auth/v1/user') return Response.json({ id: '11111111-1111-4111-8111-111111111111', email:'fabioaf9@gmail.com' })
      if (url.pathname.endsWith('/user_profiles')) return Response.json([{ role, is_active: active }])
      if (url.pathname.endsWith('/user_module_permissions')) return Response.json([{ financeiro_manage: true }])
      assert.ok(url.pathname.endsWith('/email_logs'), 'No financial data may be accessed')
      if (init?.method === 'POST') {
        if (retryLog) return Response.json({ code: '23505' }, { status: 409 })
        reservations++
        retryLog = { id: retryId, sent_at: original.sent_at, ...JSON.parse(init.body) }
        assert.equal(retryLog.delivery_key, createHash('sha256').update(`mail-test-retry:${originalId}`).digest('hex'))
        assert.equal(retryLog.status, 'enviando')
        return Response.json({ id: retryId })
      }
      if (init?.method === 'PATCH') {
        assert.equal(url.searchParams.get('id'), `eq.${retryId}`, 'Original log must never be updated')
        if (failFinish) return Response.json({ message: 'Write failed' }, { status: 503 })
        Object.assign(retryLog, JSON.parse(init.body))
        return new Response(null, { status: 204 })
      }
      if (url.searchParams.has('id')) {
        if (failRead) return Response.json({ message: 'Read failed' }, { status: 503 })
        const selected = url.searchParams.get('id')?.toLowerCase() === `eq.${originalId}` ? prior : retryLog
        return Response.json(selected ? [selected] : [])
      }
      return Response.json(retryLog ? [retryLog] : [])
    }
    active = false; assert.equal((await invoke()).status, 403)
    active = true; role = 'operador'; assert.equal((await invoke()).status, 403)
    role = 'admin'
    for (const body of [{ ...payload, reconciled: false }, { ...payload, reconciled: 'true' }, { ...payload, retryOf: 'invalid' }]) assert.equal((await invoke(body)).status, 400)
    process.env.MAIL_TEST_RECIPIENT = 'another@example.com'; assert.equal((await invoke()).status, 403)
    delete process.env.MAIL_TEST_RECIPIENT
    failRead = true; assert.equal((await invoke()).status, 503); failRead = false
    prior = null; assert.equal((await invoke()).status, 409)
    for (const patch of [{ status: 'aceito' }, { status: 'enviando' }, { recipient_email: 'another@example.com' }, { drop_id: 'drop' }, { financial_period_id: 'period' }, { drop_name_snapshot: 'REAL' }, { subject: 'Closing' }, { attachment_name: 'real.pdf' }, { delivery_key: 'forged' }, { sent_at: null }]) {
      prior = { ...original, ...patch }
      assert.equal((await invoke()).status, 409)
    }
    assert.equal(sends, 0); assert.equal(reservations, 0)
    prior = { ...original }
    const concurrent = await Promise.all([invoke(), invoke({ ...payload, retryOf: originalId.toUpperCase(), to: 'forged@example.com', pdf: 'ignored' })])
    assert.ok(concurrent.some(result => result.body.status === 'aceito'))
    assert.equal(sends, 1); assert.equal(reservations, 1)
    assert.equal((await invoke()).body.duplicate, true)
    assert.equal((await invoke({ ...payload, retryOf: originalId.toUpperCase() })).body.duplicate, true)
    assert.deepEqual(prior, original)
    retryLog = null; failSend = true
    assert.equal((await invoke()).body.status, 'incerto')
    assert.equal((await invoke()).status, 409)
    assert.equal((await invoke()).body.retryOf, undefined)
    assert.equal((await invoke({ ...payload, retryOf: retryId })).status, 409)
    assert.equal(sends, 2); assert.equal(reservations, 2)
    retryLog = null; failSend = false; failFinish = true
    assert.equal((await invoke()).body.status, 'incerto')
    assert.equal((await invoke()).status, 409)
    assert.equal(sends, 3); assert.equal(reservations, 3)
    assert.deepEqual(prior, original)
  } finally {
    globalThis.fetch = originalFetch
    for (const name of Object.keys(process.env)) if (!(name in originalEnv)) delete process.env[name]
    Object.assign(process.env, originalEnv)
  }
})

test('mail API loads in native Node ESM without bundler extension resolution', async () => {
  assert.equal(typeof (await import(pathToFileURL(`${process.cwd()}/tmp/mail-tests/native/server/last-mile-closing-mail.js`).href)).default,'function')
  for (const name of ['send-closing', 'mais-envios']) {
    const { default: handler } = await import(pathToFileURL(`${process.cwd()}/tmp/mail-tests/native/api/financial/${name}.js`).href)
    let status
    const response = { setHeader() {}, status(value) { status = value; return this }, json() { return this } }
    await handler({ method: 'POST', headers: {} }, response)
    assert.equal(status, 401)
  }
})