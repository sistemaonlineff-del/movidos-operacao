import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'
import { readFileSync } from 'node:fs'
import * as XLSX from 'xlsx'

const code = buildSync({ entryPoints: ['src/jtMonitoringData.ts'], bundle: true, platform: 'node', format: 'esm', packages: 'external', write: false }).outputFiles[0].text
const { summarizeMonitoringSheet, validateMonitoringHeader } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const headers = ['Número de pedido JMS', 'Entregador', 'Tempo de digitação', 'Horário Registro Pacote Problemático', 'Horário da entrega', 'Motivos dos pacotes problemáticos']

test('monitoring follows scan-time formulas, delivery precedence and weighted total rate instead of SLA or a driver average', () => {
  const result = summarizeMonitoringSheet([['Relatório'], headers,
    ['001', 'Ana', 46000, 46001, ''],
    ['002', 'Bruno', '', 46001, 46000, 'Ausência.do.destinatário客户不在'],
    ['003', 'Bruno', '', '', 46000],
    ['004', 'Bruno', '', 46001, '', 'Erro.de.triagem.错分'],
    ['005', '', '', 46001, '', 'Ausência.do.Seller.客户不在C'],
    ['', 'Ignorar', 46000, '', ''],
  ])
  assert.deepEqual([result.pending, result.delivered, result.unsuccessful, result.total, result.rate], [3, 1, 1, 5, 20])
  assert.deepEqual(result.drivers.map(row => [row.name, row.total, row.rate]), [['Ana', 1, 100], ['Bruno', 3, 0], ['Sem motorista informado', 1, 0]])
  assert.equal(result.duplicateRows, 0)
  const duplicate = summarizeMonitoringSheet([headers, ['001', 'Ana', 46000], ['001', 'Ana', '']])
  assert.equal(duplicate.duplicateRows, 1)
  assert.equal(duplicate.total, 2)
})

test('monitoring rejects ambiguous, empty or oversized exports and invalid report metadata', () => {
  assert.throws(() => summarizeMonitoringSheet([['Entregador', 'Situação'], ['Ana', 'Entregue']]), /Tempo de digitação/)
  assert.throws(() => summarizeMonitoringSheet([[...headers, 'Entregador'], ['001', 'Ana']]), /repetidas/)
  assert.throws(() => summarizeMonitoringSheet([headers, ['', 'Ana']]), /Nenhuma remessa/)
  assert.throws(() => summarizeMonitoringSheet([headers, ['001', 'a'.repeat(201)]]), /200 caracteres/)
  assert.throws(() => summarizeMonitoringSheet([headers, ...Array(20001).fill(['001', 'Ana'])]), /20.000/)
  assert.throws(() => summarizeMonitoringSheet([headers, ...Array.from({ length: 201 }, (_, index) => [String(index), `Motorista ${index}`])]), /200 motoristas/)
  assert.deepEqual(validateMonitoringHeader(' BASE ', '2026-12-09', '15:24'), { base: 'BASE', day: '2026-12-09', time: '15:24' })
  for (const args of [['', '2026-12-09', '15:24'], ['BASE', '2026-02-31', '15:24'], ['BASE', '2026-12-09', '25:00']]) assert.throws(() => validateMonitoringHeader(...args))
})

test('monitoring uses actual delivery time when the export has no digitization events', () => {
  const summary = summarizeMonitoringSheet([headers,
    ['1', 'Ana', '', 46001, 46002],
    ['2', 'Ana', '', 46001, '', 'Endereço.incorreto地址信息错误'],
    ['3', 'Ana', '', '', ''],
  ])
  assert.equal(summary.usedDeliveryTime, true)
  assert.deepEqual([summary.delivered, summary.unsuccessful, summary.pending], [1, 1, 1])
  assert.throws(() => summarizeMonitoringSheet([[...headers, 'Horário de entrega'], ['1', 'Ana']]), /mais de uma coluna/)
})

test('real JMS reference separates delivery failures from collection and sorting events', { skip: !process.env.JT_MONITORING_EXPORT }, () => {
  const workbook = XLSX.read(readFileSync(process.env.JT_MONITORING_EXPORT), { type: 'buffer', sheets: ['sheet0'] })
  const rows = XLSX.utils.sheet_to_json(workbook.Sheets.sheet0, { header: 1, defval: '' })
  const result = summarizeMonitoringSheet(rows)
  assert.equal(result.usedDeliveryTime, true)
  assert.deepEqual([result.pending, result.delivered, result.unsuccessful, result.total], [1006, 711, 81, 1798])
})
