import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { buildSync } from 'esbuild'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { routeDatabase, asUser, owner, other, stops, saveSql, manageSql, readSql, migration, syntheticPdf } from './shared-route-harness.mjs'

function compile(entry) {
  const code = buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'esm', write: false, external: ['pdfjs-dist', 'pdfjs-dist/*'] })
  return import(`data:text/javascript;base64,${Buffer.from(code.outputFiles[0].text).toString('base64')}`)
}
const { parseRouteCsv, parseRoutalPdf, completeSharedRoute } = await compile('src/sharedRouteImport.ts')
const { validateRoute, routeNavigation } = await compile('src/sharedRoute.ts')
const { parseManualRoute, groupManualRoute } = await compile('src/sharedRouteManual.ts')

test('manual address list preserves input order and groups nearby street labels without claiming driving optimization', () => {
  const draft = validateRoute(parseManualRoute('Entregas', 'Rua Flores 120; Centro\nRua Arco 20; Jardim\nRua Flores 3; Centro\nRua Arco 2; Jardim', 'Várzea Paulista', 'SP'))
  assert.deepEqual(draft.stops.map(stop => stop.address), ['Rua Flores 120, Centro', 'Rua Arco 20, Jardim', 'Rua Flores 3, Centro', 'Rua Arco 2, Jardim'])
  const grouped = validateRoute(groupManualRoute(draft))
  assert.deepEqual(grouped.stops.map(stop => stop.address), ['Rua Flores 3, Centro', 'Rua Flores 120, Centro', 'Rua Arco 2, Jardim', 'Rua Arco 20, Jardim'])
  assert.deepEqual(grouped.stops.map(stop => stop.order), [1, 2, 3, 4])
  assert.deepEqual(draft.stops.map(stop => stop.order), [1, 2, 3, 4])
  assert.throws(() => parseManualRoute('Rota', 'Rua Flores; Centro', 'Várzea Paulista', 'SP'), /linha 1/)
  assert.throws(() => parseManualRoute('Rota', 'Rua Flores 5', 'Várzea Paulista', 'SP'), /linha 1/)
  assert.throws(() => parseManualRoute('Rota', Array.from({ length: 201 }, () => 'Rua Flores 5; Centro').join('\n'), 'Várzea Paulista', 'SP'), /200/)
})

test('Routal PDF extraction preserves every numbered stop across pages and rejects incomplete exports', async () => {
  const task = getDocument({ data: new Uint8Array(syntheticPdf(13)) })
  try {
    const pdf = await task.promise, pages = []
    for (let page = 1; page <= pdf.numPages; page++) {
      const text = await (await pdf.getPage(page)).getTextContent()
      pages.push(text.items.filter(item => 'str' in item).map(item => ({ text: item.str, x: item.transform[4], y: item.transform[5] })))
    }
    const route = parseRoutalPdf(pages, 'Teste')
    assert.equal(route.stops.length, 13)
    assert.equal(route.stops[0].address, 'Rua Sintetica 13 00000-001, Sao Paulo, Brazil')
    assert.equal(route.stops[12].address, 'Rua Sintetica 1 00000-001, Sao Paulo, Brazil')
    assert.ok(route.stops.every(stop => !stop.address.includes('routal.com')))
    assert.ok(route.stops.every(stop => stop.city === '' && stop.state === ''))
    assert.throws(() => parseRoutalPdf(pages.slice(0, 1), 'Teste'), /conferir todas/)
    assert.throws(() => parseRoutalPdf([[]], 'Teste'), /não reconhecido/)
  } finally { await task.destroy() }
})

test('CSV retains supplied order, quoted multiline addresses and duplicates without sorting or guessing', () => {
  const csv = '\uFEFFOrdem;Endereço;Município;UF\r\n1;"Rua Teste, 30\nBloco A";Cidade Teste;sp\r\n2;"Rua Teste, 30\nBloco A";Cidade Teste;sp\r\n3;Rua Teste 10;;'
  const route = parseRouteCsv(csv, 'Teste')
  assert.equal(route.stops.length, 3)
  assert.equal(route.stops[0].address, 'Rua Teste, 30 Bloco A')
  assert.equal(route.stops[1].address, route.stops[0].address)
  assert.equal(route.stops[2].city, '')
  assert.throws(() => parseRouteCsv('Endereço,Município\nRua Teste,Cidade Teste', 'Teste'), /colunas Ordem/)
  for (const csv of ['Ordem,Endereço\n2,Rua Teste\n1,Rua Outra', 'Ordem,Endereço\n1,Rua Teste\n1,Rua Outra', 'Ordem,Endereço\n1,', 'Ordem,Endereço\n1,Rua,Extra']) assert.throws(() => parseRouteCsv(csv, 'Teste'))
  assert.throws(() => parseRouteCsv('Ordem,Endereço\n' + Array.from({ length: 201 }, (_, index) => `${index + 1},Rua Teste`).join('\n'), 'Teste'), /até 200/)
  assert.equal(parseRouteCsv('Ordem,Endereço\n' + Array.from({ length: 200 }, (_, index) => `${index + 1},Rua Teste`).join('\n'), 'Teste').stops.length, 200)
})

test('review requires municipality and UF and navigation safely encodes the selected stop only', () => {
  assert.throws(() => validateRoute({ title: 'Rota', stops: [{ ...stops[0], city: '' }] }), /município/)
  assert.throws(() => validateRoute({ title: 'Rota', stops: [{ ...stops[0], state: 'XX' }] }), /UF/)
  assert.throws(() => validateRoute({ title: 'Rota', stops: [{ ...stops[0], order: 2 }] }), /sequência/)
  const stop = { ...stops[0], address: 'Rua A & B, 10 # fundos' }
  const draft = validateRoute({ title: ' Rota ', stops: [stop] })
  assert.equal(draft.title, 'Rota')
  const links = routeNavigation(stop)
  assert.equal(new URL(links.google).searchParams.get('destination'), 'Rua A & B, 10 # fundos, Cidade Teste, SP, Brasil')
  assert.equal(new URL(links.waze).searchParams.get('q'), 'Rua A & B, 10 # fundos, Cidade Teste, SP, Brasil')
  assert.equal(new URL(links.google).searchParams.has('waypoints'), false)
  assert.throws(() => validateRoute({ title: 'Rota', stops: [{ ...stops[0], address: '中'.repeat(500) }] }), /longo demais/)
})

test('automatic completion resolves each CEP once, preserves order and number, and skips already complete CSV fields', async () => {
  const input = { title: 'Automatica', stops: [
    { order: 1, address: 'Rua B 30, complemento 2, 01001-000, Sao Paulo, Brazil', city: '', state: '' },
    { order: 2, address: 'Rua A 10, 01001000', city: '', state: '' },
    { order: 3, address: 'Rua Outra 4, 02002-000', city: '', state: 'SP' },
    { order: 4, address: 'Rua Completa 9', city: 'Outra cidade', state: 'RJ' },
  ] }
  const original = structuredClone(input), calls = []
  const result = await completeSharedRoute(input, { lookup: async cep => {
    calls.push(cep)
    return { street: 'Nao substituir', neighborhood: '', city: cep === '01001000' ? 'Cidade Um' : 'Cidade Dois', state: 'SP' }
  } })
  assert.deepEqual(result.issues, [])
  assert.deepEqual(calls.sort(), ['01001000', '02002000'])
  assert.deepEqual(result.draft.stops.map(stop => [stop.order, stop.address]), input.stops.map(stop => [stop.order, stop.address]))
  assert.deepEqual(result.draft.stops.map(stop => stop.city), ['Cidade Um', 'Cidade Um', 'Cidade Dois', 'Outra cidade'])
  assert.deepEqual(input, original)
  assert.deepEqual(validateRoute(result.draft), result.draft)
})

test('automatic completion retains unresolved stops and never invents locality on missing, conflicting or unavailable CEPs', async () => {
  const input = { title: 'Pendencias', stops: [
    { order: 1, address: 'Rua B 30', city: '', state: '' },
    { order: 2, address: 'Rua C 10, 01001-000 e 02002-000', city: '', state: '' },
    { order: 3, address: 'Rua D 5, 03003-000', city: '', state: 'RJ' },
    { order: 4, address: 'Rua E 10, 04004-000', city: '', state: '' },
    { order: 5, address: 'Rua F 10, 05005-000', city: '', state: '' },
    { order: 6, address: 'Rua Sem Numero, 06006-000', city: '', state: '' },
  ] }
  const result = await completeSharedRoute(input, { lookup: async cep => {
    if (cep === '04004000') return null
    if (cep === '05005000') throw new Error('Servico indisponivel')
    return { street: '', neighborhood: '', city: 'Cidade Teste', state: 'SP' }
  } })
  assert.equal(result.issues.length, 6)
  assert.match(result.issues[0].message, /Sem CEP/)
  assert.match(result.issues[1].message, /Mais de um CEP/)
  assert.match(result.issues[2].message, /divergem/)
  assert.match(result.issues[3].message, /não encontrado/)
  assert.match(result.issues[4].message, /indisponivel/)
  assert.match(result.issues[5].message, /número/)
  assert.deepEqual(result.draft, input)
})

test('CEP requests are bounded to three in flight and cancellation prevents completion', async () => {
  const input = { title: 'Lote', stops: Array.from({ length: 9 }, (_, index) => ({ order: index + 1, address: `Rua ${index + 1}, ${String(index + 10000000)}`, city: '', state: '' })) }
  let active = 0, maximum = 0
  const result = await completeSharedRoute(input, { lookup: async () => {
    active++; maximum = Math.max(maximum, active)
    await new Promise(resolve => setTimeout(resolve, 5))
    active--
    return { street: '', neighborhood: '', city: 'Cidade', state: 'SP' }
  } })
  assert.equal(maximum, 3)
  assert.equal(result.issues.length, 0)
  const controller = new AbortController()
  const pending = completeSharedRoute(input, { signal: controller.signal, lookup: async () => {
    controller.abort()
    return { street: '', neighborhood: '', city: 'Cidade', state: 'SP' }
  } })
  await assert.rejects(pending, { name: 'AbortError' })
})

test('SQL lifecycle enforces permissions, private ownership, hashed links, expiry, renewal, revocation and idempotency', async () => {
  const db = await routeDatabase(), id = randomUUID(), token = 'a'.repeat(64), renewed = 'b'.repeat(64)
  try {
    const params = [id, 'Roteiro teste', JSON.stringify(stops), token]
    for (const actor of [null, other]) await assert.rejects(asUser(db, actor, saveSql, params), /permission denied|Sem permissao/)
    const saved = (await asUser(db, owner, saveSql, params)).rows[0].value
    assert.equal(saved.id, id)
    assert.deepEqual((await asUser(db, owner, saveSql, params)).rows[0].value, saved)
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 1)
    await assert.rejects(asUser(db, owner, saveSql, [id, 'Diferente', JSON.stringify(stops), token]), /Protocolo/)
    const rowsBefore = (await db.query('select * from shared_delivery_routes')).rows
    await db.exec(migration)
    assert.deepEqual((await db.query('select * from shared_delivery_routes')).rows, rowsBefore)
    for (const actor of [null, other, owner]) {
      await assert.rejects(asUser(db, actor, 'select token_hash from shared_delivery_routes'), /permission denied/)
      await assert.rejects(asUser(db, actor, 'update shared_delivery_routes set revoked_at=now()'), /permission denied/)
    }
    assert.equal((await asUser(db, owner, 'select id from shared_delivery_routes')).rows.length, 1)
    assert.equal((await asUser(db, other, 'select id from shared_delivery_routes')).rows.length, 0)
    await assert.rejects(asUser(db, null, 'select id from shared_delivery_routes'), /permission denied/)
    await assert.rejects(asUser(db, other, manageSql, [id, 1, 'revoke', null]), /Sem permissao/)
    const read = (await asUser(db, null, readSql, [token])).rows[0].value
    assert.deepEqual(read.stops, stops)
    assert.deepEqual(Object.keys(read).sort(), ['id', 'title', 'stops', 'version', 'expires_at'].sort())
    for (const secret of ['', 'x'.repeat(64), 'c'.repeat(64), null]) assert.equal((await asUser(db, null, readSql, [secret])).rows[0].value, null)
    await db.exec(`update user_module_permissions set delivery_routes_manage=false where user_id='${owner}'`)
    assert.equal((await asUser(db, null, readSql, [token])).rows[0].value, null)
    await assert.rejects(asUser(db, owner, manageSql, [id, 1, 'renew', renewed]), /Sem permissao/)
    await db.exec(`update user_module_permissions set delivery_routes_manage=true where user_id='${owner}'; update user_profiles set is_active=false where id='${owner}'`)
    assert.equal((await asUser(db, null, readSql, [token])).rows[0].value, null)
    await db.exec(`update user_profiles set is_active=true where id='${owner}'; update shared_delivery_routes set expires_at=now()-interval '1 minute'`)
    assert.equal((await asUser(db, null, readSql, [token])).rows[0].value, null)
    const result = (await asUser(db, owner, manageSql, [id, 1, 'renew', renewed])).rows[0].value
    assert.equal(result.version, 2)
    assert.deepEqual((await asUser(db, owner, manageSql, [id, 1, 'renew', renewed])).rows[0].value, result)
    assert.equal((await asUser(db, null, readSql, [token])).rows[0].value, null)
    assert.equal((await asUser(db, null, readSql, [renewed])).rows[0].value.id, id)
    await assert.rejects(asUser(db, owner, manageSql, [id, 1, 'renew', 'd'.repeat(64)]), /Roteiro alterado/)
    const revoked = (await asUser(db, owner, manageSql, [id, 2, 'revoke', null])).rows[0].value
    assert.equal(revoked.revoked, true)
    assert.deepEqual((await asUser(db, owner, manageSql, [id, 2, 'revoke', null])).rows[0].value, revoked)
    assert.equal((await asUser(db, null, readSql, [renewed])).rows[0].value, null)
    await assert.rejects(asUser(db, owner, manageSql, [id, 3, 'renew', 'e'.repeat(64)]), /Roteiro alterado/)
  } finally { await db.close() }
})

test('SQL rejects malformed payloads atomically and another authorized manager cannot read or revoke a private route', async () => {
  const db = await routeDatabase()
  try {
    const bad = [[], [{ ...stops[0], order: 2 }], [{ ...stops[0], city: '' }], [{ ...stops[0], state: 'XX' }], [{ ...stops[0], extra: 'private' }], [{}], [null], [{ ...stops[0], address: 'x'.repeat(601) }]]
    for (const value of bad) await assert.rejects(asUser(db, owner, saveSql, [randomUUID(), 'Rota', JSON.stringify(value), 'a'.repeat(64)]))
    assert.equal((await db.query('select count(*) from shared_delivery_routes')).rows[0].count, 0)
    const id = randomUUID()
    await asUser(db, owner, saveSql, [id, 'Rota', JSON.stringify(stops), 'a'.repeat(64)])
    await db.exec(`update user_module_permissions set delivery_routes_manage=true where user_id='${other}'`)
    assert.equal((await asUser(db, other, 'select id from shared_delivery_routes')).rows.length, 0)
    await assert.rejects(asUser(db, other, manageSql, [id, 1, 'revoke', null]), /indisponivel/)
  } finally { await db.close() }
})
