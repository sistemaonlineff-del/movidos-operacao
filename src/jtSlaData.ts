export type SlaSummary = {
  total: number
  delivered: number
  withoutDeliveryTime: number
  problems: { name: string; count: number }[]
}

export const slaRate = (summary: Pick<SlaSummary, 'delivered' | 'total'>) => summary.delivered / summary.total * 100
export const visibleSlaProblems = (summary: SlaSummary) => summary.problems.filter(row => row.name !== 'Sem tipo informado')
  .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

const headerKey = (value: unknown) => String(value ?? '').trim().toUpperCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[\s_.-]/g, '')

const deliveryHeaders = new Set([
  'HORARIODAENTREGA', 'HORARIODEENTREGA', 'HORARIOENTREGA',
  'HORADENTREGA', 'HORADAENTREGA', 'HORADEENTREGA', 'HORAENTREGA',
])

export function summarizeSlaSheet(rows: unknown[][]): SlaSummary {
  const headerIndex = rows.slice(0, 30).findIndex(row => {
    const keys = row.map(headerKey)
    return keys.some(key => key.includes('NUMERO') && key.includes('REMESSA'))
      && keys.some(key => key.includes('TIPO') && key.includes('PROBLEMATICO'))
      && keys.some(key => deliveryHeaders.has(key))
  })
  if (headerIndex < 0) throw new Error('Arquivo não reconhecido. Exporte do JMS a planilha sheet0 com Número da Remessa, Tipo Problemático e Horário da entrega.')
  const keys = rows[headerIndex].map(headerKey)
  const shipments = keys.flatMap((key, index) => key.includes('NUMERO') && key.includes('REMESSA') ? [index] : [])
  const problems = keys.flatMap((key, index) => key.includes('TIPO') && key.includes('PROBLEMATICO') ? [index] : [])
  const deliveries = keys.flatMap((key, index) => deliveryHeaders.has(key) ? [index] : [])
  if ([shipments, problems, deliveries].some(columns => columns.length !== 1)) throw new Error('Há colunas repetidas no relatório. Confira o cabeçalho exportado do JMS.')
  const [shipment] = shipments, [problem] = problems, [delivery] = deliveries
  if (new Set([shipment, problem, delivery]).size !== 3) throw new Error('As três colunas do relatório precisam ser distintas.')
  if (rows.length - headerIndex - 1 > 20000) throw new Error('Relatório acima de 20.000 linhas. Divida o arquivo antes de importar.')

  const counts = new Map<string, number>()
  let total = 0, withoutDeliveryTime = 0
  for (const row of rows.slice(headerIndex + 1)) {
    if (!String(row[shipment] ?? '').trim()) continue
    total++
    if (!String(row[delivery] ?? '').trim()) withoutDeliveryTime++
    const name = String(row[problem] ?? '').trim() || 'Sem tipo informado'
    if (name.length > 200) throw new Error('Tipo problemático acima de 200 caracteres. Revise a exportação.')
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  if (!total) throw new Error('Nenhuma remessa encontrada no relatório. Confira a exportação.')
  if (counts.size > 60) throw new Error('O relatório contém mais de 60 tipos de problema. Revise a exportação antes de gerar a imagem.')
  return { total, delivered: total - withoutDeliveryTime, withoutDeliveryTime,
    problems: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR')) }
}

export async function summarizeSlaWorkbook(bytes: ArrayBuffer): Promise<SlaSummary> {
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(bytes, { type: 'array' })
  const sheet = workbook.Sheets.sheet0
  if (!sheet) throw new Error('A planilha exportada precisa conter a aba sheet0. A planilha de trabalho F VZPA-SP não é o arquivo de importação.')
  if (sheet['!ref'] && XLSX.utils.decode_range(sheet['!ref']).e.r > 20030) throw new Error('Relatório acima de 20.000 linhas. Divida o arquivo antes de importar.')
  return summarizeSlaSheet(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' }))
}

export function parseSlaPercent(value: string): number | null {
  if (!value.trim()) return null
  const normalized = value.trim().replace(',', '.')
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(normalized) || Number(normalized) > 100)
    throw new Error('Informe uma porcentagem de 0 a 100, com até duas casas decimais.')
  return Number(normalized)
}

export function slaWeekDates(start: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error('Informe o primeiro dia da semana.')
  const day = new Date(`${start}T00:00:00Z`)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== start) throw new Error('Data da semana inválida.')
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(day); date.setUTCDate(date.getUTCDate() + index)
    return date.toISOString().slice(0, 10)
  })
}
