import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInThisContext } from 'node:vm'
import { PGlite } from '@electric-sql/pglite'
import { build } from 'esbuild'

const makeId = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [issuer, driver, anotherDriver, drop, requestId, fileId] = [1, 2, 3, 4, 5, 6].map(makeId)
const hash = value => createHash('sha256').update(value).digest('hex')
const [token, secondToken, thirdToken] = ['a', 'b', 'c'].map(c => c.repeat(64))
const period = '2026-12-2'
const expiresAt = new Date(Date.now() + 86_400_000).toISOString()

test('database binds link and receipts to one driver and fortnight, and rejects stale writes', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.user_profiles(id uuid primary key);
      create table public.drops(id uuid primary key,name text,registration_type text);
      insert into user_profiles values ('${issuer}');
      insert into drops values ('${driver}','Motorista A','last_mile'),('${anotherDriver}','Motorista B','last_mile'),('${drop}','Drop A','drop_off');
      grant select,update on drops to service_role;
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/20261220112000_last_mile_driver_invoices.sql', import.meta.url), 'utf8'))
    const issue = async (driverId, key, link, days = 7) =>
      (await db.query('select issue_last_mile_invoice_link($1,$2,$3,$4,$5) as id', [driverId, key, hash(link), days, issuer])).rows[0].id
    const reserve = async (link, digest = hash('example invoice')) =>
      (await db.query('select * from reserve_last_mile_invoice($1,$2,$3,$4,$5)', [hash(link), digest, 'NF.pdf', 'application/pdf', 100])).rows[0]
    const finish = async (link, id) =>
      (await db.query('select finish_last_mile_invoice($1,$2) as ok', [hash(link), id])).rows[0].ok
    await db.exec('set role anon')
    await assert.rejects(db.query('select * from last_mile_invoice_requests'), /permission denied/)
    await assert.rejects(reserve(token), /permission denied/)
    await db.exec('set role authenticated')
    await assert.rejects(db.query('select * from last_mile_invoice_receipts'), /permission denied/)
    await assert.rejects(issue(driver, period, token), /permission denied/)
    await db.exec('set role service_role')
    assert.equal(await issue(drop, period, token), null)
    assert.equal(await issue(driver, period, token, 31), null)
    const issued = await issue(driver, period, token)
    assert.ok(issued)
    assert.equal(await issue(driver, period, secondToken), null)
    const other = await issue(anotherDriver, period, thirdToken)
    const otherPeriod = await issue(driver, '2027-01-1', 'd'.repeat(64))
    assert.notEqual(issued, other); assert.notEqual(issued, otherPeriod)
    const reservation = await reserve(token)
    assert.equal(reservation.request_id, issued)
    assert.equal(reservation.received_at, null)
    assert.equal(await finish(thirdToken, reservation.id), false)
    assert.equal(await finish('d'.repeat(64), reservation.id), false)
    await db.query('update last_mile_invoice_requests set revoked_at = now() where id = $1', [issued])
    assert.equal(await reserve(token), undefined)
    assert.equal(await finish(token, reservation.id), false)
    assert.equal(await issue(driver, period, secondToken), issued)
    assert.equal(await reserve(token), undefined)
    assert.equal((await reserve(secondToken)).id, reservation.id)
    assert.equal(await finish(secondToken, reservation.id), true)
    assert.ok((await reserve(secondToken)).received_at instanceof Date)
    for (let i = 0; i < 19; i++) assert.ok(await reserve(secondToken, hash(String(i))))
    assert.equal(await reserve(secondToken, hash('over limit')), undefined)
    await db.query('update last_mile_invoice_requests set expires_at = now() where id = $1', [issued])
    assert.equal(await reserve(secondToken), undefined)
    assert.equal(await finish(secondToken, reservation.id), false)
    await db.query("update drops set registration_type = 'drop_off' where id = $1", [anotherDriver])
    assert.equal(await reserve(thirdToken), undefined)
  } finally { await db.close() }
})

test('routed API validates scope, stores files privately, and authorizes internal receipts', async () => {
  const bundled = await build({ entryPoints: ['api/financial/invoices.ts'], write: false, platform: 'node', bundle: true, format: 'cjs', packages: 'external' })
  const target = { exports: {} }
  runInThisContext(`(function(require, module, exports) { ${bundled.outputFiles[0].text}\n })`)(createRequire(import.meta.url), target, target.exports)
  const handler = target.exports.default
  const pdf = Buffer.from('%PDF-1.7\nSynthetic test invoice\n%%EOF')
  const payload = { mode: 'upload', content: pdf.toString('base64'), fileName: '../nota.pdf', driverId: anotherDriver, period: '2027-01-2' }
  const originalFetch = globalThis.fetch
  const original = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY }
  const path = `/storage/v1/object/financial-invoices/last-mile/${requestId}/${fileId}.pdf`
  let permitted = false, active = true, revoked = false, expires = expiresAt, receipt = null, stored = false, writes = 0, signed = 0
  let currentHash = hash(token)
  const invoke = async ({ body, link, auth = false, query } = {}) => {
    const headers = {}
    const response = {
      setHeader(key, value) { headers[key] = value },
      status(code) { this.code = code; return this },
      json(data) { this.data = data; return this },
    }
    await handler({
      method: body ? 'POST' : 'GET', body, query: { __lastMileDriverInvoices: '1', ...query },
      headers: { ...(link !== undefined && { 'x-driver-invoice-token': link }), ...(auth && { authorization: 'Bearer test-only' }) },
    }, response)
    assert.equal(headers['Cache-Control'], 'no-store')
    assert.equal(headers['Referrer-Policy'], 'no-referrer')
    return { status: response.code, data: response.data }
  }
  try {
    Object.assign(process.env, { SUPABASE_URL: 'https://invoice-fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' })
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
      assert.equal(url.hostname, 'invoice-fixture.invalid')
      const method = init?.method ?? 'GET', endpoint = url.pathname, filters = url.searchParams
      if (endpoint === '/auth/v1/user') return Response.json({ id: issuer, email: 'employee@example.invalid' })
      if (endpoint.endsWith('/user_profiles')) return Response.json([{ role: 'employee', is_active: active }])
      if (endpoint.endsWith('/user_module_permissions')) return Response.json([{
        screen_access_version: 2,
        screen_access: { '/last-mile-varzea/notas-fiscais': permitted, '/financeiro/notas-fiscais': true },
      }])
      if (endpoint.endsWith('/drops')) {
        assert.equal(filters.get('registration_type'), 'eq.last_mile')
        return Response.json([{ id: driver, name: 'Motorista teste' }])
      }
      if (endpoint.endsWith('/last_mile_invoice_requests')) {
        if (method === 'PATCH') {
          assert.equal(filters.get('id'), `eq.${requestId}`)
          assert.equal(filters.get('expires_at'), `eq.${expiresAt}`)
          revoked = true
          return Response.json([{ id: requestId }])
        }
        const publicRead = filters.has('token_hash')
        if (publicRead) {
          assert.equal(filters.get('revoked_at'), 'is.null')
          assert.equal(filters.get('drops.registration_type'), 'eq.last_mile')
          if (revoked || filters.get('token_hash') !== `eq.${currentHash}` || Date.parse(expires) <= Date.now()) return Response.json([])
        } else assert.equal(filters.get('period_key'), `eq.${period}`)
        return Response.json([{
          id: requestId, driver_name: 'Motorista teste', period_key: period, expires_at: expires,
          last_mile_invoice_receipts: receipt?.received_at ? [{ file_name: 'NF.pdf', received_at: receipt.received_at }] : [],
        }])
      }
      if (endpoint.endsWith('/rpc/issue_last_mile_invoice_link')) {
        const args = JSON.parse(init.body)
        assert.equal(args.p_driver, driver); assert.equal(args.p_period, period); assert.equal(args.p_issuer, issuer)
        currentHash = args.p_hash
        return Response.json(requestId)
      }
      if (endpoint.endsWith('/rpc/reserve_last_mile_invoice')) {
        const data = JSON.parse(init.body)
        assert.deepEqual(data, { p_hash: currentHash, p_digest: hash(pdf), p_name: '.._nota.pdf', p_type: 'application/pdf', p_size: pdf.length })
        receipt ??= { id: fileId, request_id: requestId, content_type: 'application/pdf', received_at: null }
        return Response.json([receipt])
      }
      if (endpoint.endsWith('/rpc/finish_last_mile_invoice')) {
        assert.deepEqual(JSON.parse(init.body), { p_hash: currentHash, p_file: fileId })
        receipt.received_at = expiresAt
        return Response.json(true)
      }
      if (endpoint === path) {
        assert.equal(method, 'POST')
        assert.deepEqual(Buffer.from(init.body), pdf)
        assert.equal(new Headers(init.headers).get('x-upsert'), 'false')
        writes++; stored = true
        return Response.json({ Key: 'private' })
      }
      if (endpoint.endsWith('/last_mile_invoice_receipts')) {
        assert.equal(filters.get('id'), `eq.${fileId}`)
        assert.equal(filters.get('received_at'), 'not.is.null')
        return Response.json(receipt?.received_at ? [{ ...receipt, file_name: 'NF.pdf' }] : [])
      }
      if (endpoint === path.replace('/object/', '/object/sign/')) {
        assert.equal(stored, true); assert.deepEqual(JSON.parse(init.body), { expiresIn: 60 })
        signed++
        return Response.json({ signedURL: '/object/sign/test-only' })
      }
      assert.fail(`Unexpected request ${method} ${endpoint}`)
    }
    assert.equal((await invoke({ query: { period } })).status, 401)
    assert.equal((await invoke({ auth: true, query: { period } })).status, 403)
    permitted = true; active = false
    assert.equal((await invoke({ auth: true, query: { period } })).status, 403)
    active = true
    assert.equal((await invoke({ auth: true, query: { period } })).status, 200)
    assert.equal((await invoke({ auth: true, body: { mode: 'download', fileId } })).status, 404)
    assert.equal((await invoke({ link: 'malformed' })).status, 404)
    assert.equal((await invoke({ link: secondToken })).status, 410)
    expires = '2026-01-01T00:00:00Z'
    assert.equal((await invoke({ link: token, body: payload })).status, 410)
    expires = expiresAt
    const issued = await invoke({ auth: true, body: { mode: 'create', driverId: driver, period, days: 7 } })
    assert.equal(issued.status, 201)
    const link = issued.data.token
    assert.match(link, /^[a-f0-9]{64}$/); assert.equal(currentHash, hash(link))
    assert.deepEqual((await invoke({ link })).data, { driver: 'Motorista teste', period, expiresAt, files: [] })
    assert.equal((await invoke({ link, body: { mode: 'download', fileId } })).status, 400)
    assert.equal((await invoke({ link, body: { ...payload, content: Buffer.from('<invalid />').toString('base64') } })).status, 400)
    assert.equal(writes, 0)
    assert.deepEqual((await invoke({ link, body: payload })).data, { status: 'received', duplicate: false })
    assert.deepEqual((await invoke({ link, body: payload })).data, { status: 'received', duplicate: true })
    assert.equal(writes, 1)
    assert.equal((await invoke({ link })).data.files.length, 1)
    assert.equal((await invoke({ auth: true, body: { mode: 'download', fileId } })).status, 200)
    assert.equal(signed, 1)
    assert.equal((await invoke({ auth: true, body: { mode: 'revoke', requestId, expiresAt } })).status, 200)
    assert.equal((await invoke({ link, body: payload })).status, 410)
    assert.equal(writes, 1)
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
