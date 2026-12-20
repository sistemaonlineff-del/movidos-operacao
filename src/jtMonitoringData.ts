export type MonitoringCounts = { pending: number; delivered: number; unsuccessful: number; total: number }
export type MonitoringDriver = MonitoringCounts & { name: string; rate: number }
export type MonitoringSummary = MonitoringCounts & { rate: number; drivers: MonitoringDriver[]; duplicateRows: number; usedDeliveryTime: boolean }

const headerKey = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const columns = [
  ['shipment', ['NUMERODEPEDIDOJMS', 'NUMERODAREMESSA']],
  ['driver', ['ENTREGADOR']],
  ['delivered', ['TEMPODEDIGITACAO']],
  ['unsuccessful', ['HORARIOREGISTROPACOTEPROBLEMATICO']],
  ['reason', ['MOTIVOSDOSPACOTESPROBLEMATICOS']],
] as const
const emptyCounts = (): MonitoringCounts => ({ pending: 0, delivered: 0, unsuccessful: 0, total: 0 })
const deliveryFailureReasons = [
  'Ausência do destinatário',
  'Endereço incorreto',
  'Impossibilidade de chegar no endereço informado',
  'Impossibilidade de finalizar a entrega',
  'Recusa de recebimento pelo cliente destinatário',
].map(headerKey)
const failureReasonKey = (value: unknown) => headerKey(String(value ?? '').split(/\p{Script=Han}/u, 1)[0])

export function summarizeMonitoringSheet(rows: unknown[][]): MonitoringSummary {
  const header = rows.slice(0, 30).findIndex(row => columns.every(([, names]) => row.some(value => names.some(name => name === headerKey(value)))))
  if (header < 0) throw new Error('Exporte do JMS a aba sheet0 com Número de pedido JMS, Entregador, Tempo de digitação, Horário Registro Pacote Problemático e Motivos dos pacotes problemáticos.')
  const keys = rows[header].map(headerKey)
  const indexes = columns.map(([, names]) => keys.flatMap((key, index) => names.some(name => key === name) ? [index] : []))
  if (indexes.some(matches => matches.length !== 1)) throw new Error('Há colunas repetidas no monitoramento. Confira os cabeçalhos exportados do JMS.')
  if (rows.length - header - 1 > 20000) throw new Error('Monitoramento acima de 20.000 linhas. Divida a exportação.')
  const [shipmentColumn, driverColumn, scanColumn, unsuccessfulColumn, reasonColumn] = indexes.map(matches => matches[0])
  const dataRows = rows.slice(header + 1)
  const filled = (value: unknown) => Boolean(String(value ?? '').trim())
  const deliveryColumns = keys.flatMap((key, index) => ['HORARIODAENTREGA', 'HORARIODEENTREGA'].includes(key) ? [index] : [])
  const scanMissing = !dataRows.some(row => filled(row[shipmentColumn]) && filled(row[scanColumn]))
  if (scanMissing && deliveryColumns.length > 1) throw new Error('Há mais de uma coluna de horário da entrega. Confira a exportação do JMS.')
  const usedDeliveryTime = scanMissing && deliveryColumns.length === 1
  const deliveredColumn = usedDeliveryTime ? deliveryColumns[0] : scanColumn
  const totals = emptyCounts(), drivers = new Map<string, MonitoringCounts>(), shipments = new Set<string>()
  let duplicateRows = 0
  for (const row of dataRows) {
    const shipment = String(row[shipmentColumn] ?? '').trim()
    if (!shipment) continue
    if (shipments.has(shipment)) duplicateRows++
    shipments.add(shipment)
    const name = String(row[driverColumn] ?? '').trim() || 'Sem motorista informado'
    if (name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('Nome do entregador inválido ou acima de 200 caracteres. Confira a exportação.')
    const status = filled(row[deliveredColumn]) ? 'delivered'
      : filled(row[unsuccessfulColumn]) && deliveryFailureReasons.includes(failureReasonKey(row[reasonColumn])) ? 'unsuccessful' : 'pending'
    const driver = drivers.get(name) ?? emptyCounts()
    driver[status]++; driver.total++; totals[status]++; totals.total++
    drivers.set(name, driver)
    if (drivers.size > 200) throw new Error('Monitoramento acima de 200 motoristas. Divida a exportação antes de gerar as imagens.')
  }
  if (!totals.total) throw new Error('Nenhuma remessa encontrada no monitoramento.')
  return { ...totals, rate: totals.delivered / totals.total * 100, duplicateRows, usedDeliveryTime,
    drivers: [...drivers].map(([name, counts]) => ({ name, ...counts, rate: counts.delivered / counts.total * 100 }))
      .sort((a, b) => b.rate - a.rate || a.name.localeCompare(b.name, 'pt-BR')) }
}

export async function summarizeMonitoringWorkbook(bytes: ArrayBuffer): Promise<MonitoringSummary> {
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(bytes, { type: 'array', sheets: ['sheet0'] })
  const sheet = workbook.Sheets.sheet0
  if (!sheet) throw new Error('A exportação do JMS precisa conter a aba sheet0. Não selecione a planilha de trabalho F VZPA-SP.')
  if (sheet['!ref']) {
    const range = XLSX.utils.decode_range(sheet['!ref'])
    if (range.e.r > 20030 || range.e.c > 200) throw new Error('Exportação muito grande. Limite a 20.000 linhas e 201 colunas.')
  }
  return summarizeMonitoringSheet(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' }))
}

export function validateMonitoringHeader(base: string, day: string, time: string) {
  const name = base.trim()
  if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error('Informe uma base de até 60 caracteres, sem quebras de linha.')
  const date = new Date(`${day}T12:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw new Error('Informe uma data válida para o monitoramento.')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Informe um horário válido para o monitoramento.')
  return { base: name, day, time }
}
