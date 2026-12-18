import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { build } from 'esbuild'
import XLSX from 'xlsx'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const output = `${process.cwd()}\\tmp\\jt-sla-tests\\data.cjs`
await build({ entryPoints: ['src/jtSlaData.ts'], outfile: output, bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
const { summarizeSlaWorkbook, summarizeSlaSheet, parseSlaPercent, slaWeekDates, slaRate } =
  await import(pathToFileURL(output).href)
after(() => unlink(output))

const workbook = (sheetName, rows) => {
  const file = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(file, XLSX.utils.aoa_to_sheet(rows), sheetName)
  const buffer = XLSX.write(file, { type: 'buffer', bookType: 'xlsx' })
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
}

const headers = ['Número da Remessa', 'Tipo Problemático', 'Data prevista de entrega', 'Entregue no prazo？', 'Horário da entrega']
const day = '2026-12-01'

test('JMS SLA uses the deadline flag, not the presence of delivery time', async () => {
  const rows = [
    ['Indicadores de negócios'], ['Data', 'outro'],
    headers,
    ['A1', 'Atraso', 46357.99998842592, 'N', '10:30'], ['A2', 'Atraso', '01/12/2026 23:59', 'Y', ''],
    ['A3', 'Sem movimento', day, 'Y', 0.5], ['A4', '', day, '', null], ['', 'Atraso', '', '', '11:00'],
  ]
  const result = await summarizeSlaWorkbook(workbook('sheet0', rows))
  assert.deepEqual(result, { day, total: 4, delivered: 2, outsideDeadline: 2,
    problems: [{ name: 'Atraso', count: 2 }, { name: 'Sem movimento', count: 1 }, { name: 'Sem tipo informado', count: 1 }] })
  assert.equal(result.problems.reduce((sum, item) => sum + item.count, 0), result.total)
})

test('rejects the model workbook, malformed headers, and exports without shipments', async () => {
  await assert.rejects(summarizeSlaWorkbook(workbook('SLA Diário', [['Número da Remessa', 'Tipo Problemático', 'Horário da entrega'], ['X', 'A', '']])), /sheet0/)
  await assert.rejects(summarizeSlaWorkbook(workbook('sheet0', [['Número da Remessa', 'Tipo Problemático', 'Outra coluna'], ['X', 'A', '']])), /Arquivo não reconhecido/)
  assert.throws(() => summarizeSlaSheet([headers, ['', 'A', day, 'Y']]), /Nenhuma remessa/)
  assert.throws(() => summarizeSlaSheet([[...headers, 'Número da Remessa'], ['X', 'A', day, 'Y']]), /colunas repetidas/)
  assert.throws(() => summarizeSlaSheet([headers, ['X', 'A', day, 'Y'], ['Z', 'B', '2026-12-02', 'Y']]), /mais de uma data/)
  assert.throws(() => summarizeSlaSheet([headers, ['X', 'A', day, 'talvez']]), /valores desconhecidos/)
  assert.throws(() => summarizeSlaSheet([...Array.from({ length: 30 }, () => ['descrição']), ['Número da Remessa', 'Tipo Problemático', 'Horário da entrega'], ['X', 'A', '']]), /Arquivo não reconhecido/)
})

test('accepts the macro header variants and validates operator-entered week and rates', () => {
  assert.equal(summarizeSlaSheet([['Número_da-Remessa', 'Tipo. Problemático', ...headers.slice(2)], ['X', 'Outros', day, 'Não']]).outsideDeadline, 1)
  assert.deepEqual(slaWeekDates('2026-12-07'), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
  assert.equal(parseSlaPercent('91,71'), 91.71)
  assert.equal(parseSlaPercent(''), null)
  assert.throws(() => parseSlaPercent('101'), /porcentagem/)
  assert.throws(() => slaWeekDates('2026-02-30'), /Data da semana/)
})

test('the three client exports match the JMS totals, dates and percentages', { skip: !process.env.SLA_REFERENCE_DIR }, async () => {
  for (const [suffix, expectedDay, total, onTime, percent] of [
    ['055248', '2026-12-01', 677, 647, '95.57'], ['055256', '2026-12-02', 1467, 1366, '93.12'], ['055308', '2026-12-03', 1761, 1583, '89.89'],
  ]) {
    const bytes = await readFile(join(process.env.SLA_REFERENCE_DIR, `Entrega realizada(Detalhes)34915720261218${suffix}.xlsx`))
    const result = await summarizeSlaWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
    assert.deepEqual([result.day, result.total, result.delivered, result.outsideDeadline, slaRate(result).toFixed(2)], [expectedDay, total, onTime, total - onTime, percent])
  }
})
