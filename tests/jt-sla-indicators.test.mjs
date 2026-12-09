import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { build } from 'esbuild'
import XLSX from 'xlsx'
import { unlink } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const output = `${process.cwd()}\\tmp\\jt-sla-tests\\data.cjs`
await build({ entryPoints: ['src/jtSlaData.ts'], outfile: output, bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
const { summarizeSlaWorkbook, summarizeSlaSheet, parseSlaPercent, slaWeekDates } =
  await import(pathToFileURL(output).href)
after(() => unlink(output))

const workbook = (sheetName, rows) => {
  const file = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(file, XLSX.utils.aoa_to_sheet(rows), sheetName)
  const buffer = XLSX.write(file, { type: 'buffer', bookType: 'xlsx' })
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
}

test('JMS workbook counts shipment IDs by problem type and missing delivery time separately', async () => {
  const rows = [
    ['Indicadores de negócios'], ['Data', 'outro'],
    ['Número da Remessa', 'Tipo Problemático', 'Horário da entrega'],
    ['A1', 'Atraso', '10:30'], ['A2', 'Atraso', ''], ['A3', 'Sem movimento', 0.5],
    ['A4', '', null], ['', 'Atraso', '11:00'],
  ]
  const result = await summarizeSlaWorkbook(workbook('sheet0', rows))
  assert.deepEqual(result, { total: 4, delivered: 2, withoutDeliveryTime: 2,
    problems: [{ name: 'Atraso', count: 2 }, { name: 'Sem movimento', count: 1 }, { name: 'Sem tipo informado', count: 1 }] })
  assert.equal(result.problems.reduce((sum, item) => sum + item.count, 0), result.total)
})

test('rejects the model workbook, malformed headers, and exports without shipments', async () => {
  await assert.rejects(summarizeSlaWorkbook(workbook('SLA Diário', [['Número da Remessa', 'Tipo Problemático', 'Horário da entrega'], ['X', 'A', '']])), /sheet0/)
  await assert.rejects(summarizeSlaWorkbook(workbook('sheet0', [['Número da Remessa', 'Tipo Problemático', 'Outra coluna'], ['X', 'A', '']])), /Arquivo não reconhecido/)
  assert.throws(() => summarizeSlaSheet([['Número da Remessa', 'Tipo Problemático', 'Horário da entrega'], ['', 'A', '10:30']]), /Nenhuma remessa/)
  assert.throws(() => summarizeSlaSheet([['Número da Remessa', 'Tipo Problemático', 'Horário da entrega', 'Número da Remessa'], ['X', 'A', '', 'X']]), /colunas repetidas/)
  assert.throws(() => summarizeSlaSheet([...Array.from({ length: 30 }, () => ['descrição']), ['Número da Remessa', 'Tipo Problemático', 'Horário da entrega'], ['X', 'A', '']]), /Arquivo não reconhecido/)
})

test('accepts the macro header variants and validates operator-entered week and rates', () => {
  assert.equal(summarizeSlaSheet([['Número_da-Remessa', 'Tipo. Problemático', 'Hora de entrega'], ['X', 'Outros', '']]).withoutDeliveryTime, 1)
  assert.deepEqual(slaWeekDates('2026-12-07'), ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
  assert.equal(parseSlaPercent('91,71'), 91.71)
  assert.equal(parseSlaPercent(''), null)
  assert.throws(() => parseSlaPercent('101'), /porcentagem/)
  assert.throws(() => slaWeekDates('2026-02-30'), /Data da semana/)
})
