import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'

const code = buildSync({ entryPoints: ['src/jtDispatchData.ts'], bundle: true, platform: 'node', format: 'esm', write: false }).outputFiles[0].text
const { validateDispatch, validateDispatchPhoto } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const input = () => ({
  base: '  BASE-TESTE  ', id: 'ID-SINTETICO', day: '2026-12-09', arrival: '14:25', status: 'Concluído', floorNote: 'Voltam para buscar os volumes',
  numbers: Object.fromEntries(['received', 'sacks', 'damaged', 'sortingErrors', 'dispatched', 'loose', 'notArrived', 'backlog', 'drivers'].map(key => [key, '0'])),
})

test('requires explicit manually verified values and valid operational metadata', () => {
  const valid = input()
  valid.numbers.received = '24'
  assert.equal(validateDispatch(valid).numbers.received, 24)
  assert.equal(validateDispatch(valid).base, 'BASE-TESTE')
  assert.equal(validateDispatch(valid).id, 'ID-SINTETICO')
  valid.numbers.dispatched = '686'
  assert.equal(validateDispatch(valid).totalDispatched, 686)
  for (const raw of ['', '-1', '1.2', '1e3', '999999999']) {
    const invalid = input(); invalid.numbers.loose = raw
    assert.throws(() => validateDispatch(invalid), /Volume avulso/)
  }
  for (const day of ['2026-02-30', '2026-13-01', '']) {
    const invalid = input(); invalid.day = day
    assert.throws(() => validateDispatch(invalid), /data válida/)
  }
  for (const [field, value] of [['id', ''], ['base', ''], ['floorNote', 'a'.repeat(161)], ['floorNote', 'duas\nlinhas'], ['arrival', '25:01'], ['status', 'Enviado']]) {
    const invalid = input(); invalid[field] = value
    assert.throws(() => validateDispatch(invalid))
  }
})

test('photo validation rejects missing, oversized, empty and forged image files', async () => {
  await assert.rejects(validateDispatchPhoto(null, 'foto'), /foto/)
  await assert.rejects(validateDispatchPhoto(new File([], 'empty.png', { type: 'image/png' }), 'foto'), /foto/)
  await assert.rejects(validateDispatchPhoto(new File(['not a png'], 'fake.png', { type: 'image/png' }), 'foto'), /conteúdo/)
  await assert.rejects(validateDispatchPhoto(new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }), 'foto'), /foto/)
  const png = new File([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0])], 'ok.png', { type: 'image/png' })
  assert.equal(await validateDispatchPhoto(png, 'foto'), png)
})
