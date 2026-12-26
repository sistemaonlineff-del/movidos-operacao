import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'

const { outputFiles } = buildSync({
  stdin: {
    contents: `import { readFinancialRows } from './src/financialStore'; export { readFinancialRows };`,
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  external: ['./lib/supabase'],
})
const mock = `
export let backend;
export const setBackend = value => { backend = value };
const supabase = { from: table => {
  const request = { table };
  const query = {
    select: () => query,
    eq: () => query,
    gt: (field, value) => { request.cursor = value; return query },
    order: field => { request.order = field; return query },
    range: (start, end) => { request.start = start; request.size = end - start + 1; return query },
    returns: () => backend(request),
  };
  return query;
} };
`
const moduleSource = outputFiles[0].text.replace(/^import .* from ["']\.\/lib\/supabase["'];$/m, mock)
const { readFinancialRows, setBackend } = await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`)
const timeout = { data: null, error: { code: '57014', message: 'statement timeout' } }
const rows = Array.from({ length: 1320 }, (_, i) => ({ id: String(i + 1).padStart(5, '0') }))

test('iMile resumes a timed-out page from the same cursor in smaller batches without losing data', async () => {
  const requests = []
  setBackend(async request => {
    const { cursor, start, size, order } = request
    requests.push([cursor, size])
    assert.equal(start, 0)
    assert.equal(order, 'id')
    if (cursor && size === 1000) return timeout
    return { data: rows.filter(row => !cursor || row.id > cursor).slice(0, size), error: null }
  })
  assert.deepEqual(await readFinancialRows('financial_drop_items'), rows)
  assert.deepEqual(requests, [[undefined, 1000], ['01000', 1000], ['01000', 250], ['01250', 250]])
})

test('persistent timeout rejects the load rather than returning partial payments and allows a fresh refresh', async () => {
  const sizes = []
  setBackend(async ({ cursor, size }) => {
    sizes.push(size)
    return cursor ? timeout : { data: rows.slice(0, size), error: null }
  })
  await assert.rejects(readFinancialRows('financial_payment_history'), { code: '57014' })
  assert.deepEqual(sizes, [1000, 1000, 250, 100])
  setBackend(async () => ({ data: rows.slice(0, 1), error: null }))
  assert.deepEqual(await readFinancialRows('financial_payment_history'), rows.slice(0, 1))
})
