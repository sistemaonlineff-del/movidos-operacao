import { SSF } from 'xlsx'

export type SlaSummary = {
  day: string
  total: number
  delivered: number
  outsideDeadline: number
  problems: { name: string; count: number }[]
}

export const slaRate = (summary: Pick<SlaSummary, 'delivered' | 'total'>) => summary.delivered / summary.total * 100
export const visibleSlaProblems = (summary: SlaSummary) => summary.problems.filter(row => row.name !== 'Sem tipo informado')
  .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))

const headerKey = (value: unknown) => String(value ?? '').trim().toUpperCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]/g, '')

function reportDay(value: unknown, date1904: boolean) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = SSF.parse_date_code(Math.floor(value), { date1904 })
    if (date) return `${date.y}-${String(date.m).padStart(2, '0')}-${String(date.d).padStart(2, '0')}`
  }
  const raw = String(value ?? '').trim()
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})(?:[ T]|$)/)
  const local = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})(?: |$)/)
  return iso?.[1] ?? (local ? `${local[3]}-${local[2]}-${local[1]}` : '')
}

export function summarizeSlaSheet(rows: unknown[][], date1904 = false): SlaSummary {
  const headerIndex = rows.slice(0, 30).findIndex(row => {
    const keys = row.map(headerKey)
    return keys.some(key => key.includes('NUMERO') && key.includes('REMESSA'))
      && keys.some(key => key.includes('TIPO') && key.includes('PROBLEMATICO'))
      && keys.includes('ENTREGUENOPRAZO') && keys.includes('DATAPREVISTADEENTREGA')
  })
  if (headerIndex < 0) throw new Error('Arquivo não reconhecido. Use a exportação com Data prevista de entrega e Entregue no prazo.')
  const keys = rows[headerIndex].map(headerKey)
  const shipments = keys.flatMap((key, index) => key.includes('NUMERO') && key.includes('REMESSA') ? [index] : [])
  const problems = keys.flatMap((key, index) => key.includes('TIPO') && key.includes('PROBLEMATICO') ? [index] : [])
  const deadlines = keys.flatMap((key, index) => key === 'ENTREGUENOPRAZO' ? [index] : [])
  const dates = keys.flatMap((key, index) => key === 'DATAPREVISTADEENTREGA' ? [index] : [])
  if ([shipments, problems, deadlines, dates].some(columns => columns.length !== 1)) throw new Error('Há colunas repetidas no relatório. Confira o cabeçalho exportado do JMS.')
  const [shipment] = shipments, [problem] = problems, [deadline] = deadlines, [date] = dates
  if (rows.length - headerIndex - 1 > 20000) throw new Error('Relatório acima de 20.000 linhas. Divida o arquivo antes de importar.')

  const counts = new Map<string, number>()
  let total = 0, delivered = 0, day = ''
  for (const row of rows.slice(headerIndex + 1)) {
    if (!String(row[shipment] ?? '').trim()) continue
    const parsed = reportDay(row[date], date1904)
    if (!parsed) throw new Error('Há remessas sem data prevista válida.')
    if (!day) { slaWeekDates(parsed); day = parsed }
    if (parsed !== day) throw new Error('O relatório contém mais de uma data prevista. Exporte um dia por arquivo.')
    const flag = headerKey(row[deadline])
    if (flag && !['Y', 'S', 'SIM', 'YES', 'N', 'NAO', 'NO'].includes(flag)) throw new Error('Há valores desconhecidos em Entregue no prazo.')
    total++
    if (['Y', 'S', 'SIM', 'YES'].includes(flag)) delivered++
    const name = String(row[problem] ?? '').trim() || 'Sem tipo informado'
    if (name.length > 200) throw new Error('Tipo problemático acima de 200 caracteres. Revise a exportação.')
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  if (!total) throw new Error('Nenhuma remessa encontrada no relatório. Confira a exportação.')
  if (counts.size > 60) throw new Error('O relatório contém mais de 60 tipos de problema. Revise a exportação antes de gerar a imagem.')
  return { day, total, delivered, outsideDeadline: total - delivered,
    problems: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR')) }
}

export async function summarizeSlaWorkbook(bytes: ArrayBuffer): Promise<SlaSummary> {
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(bytes, { type: 'array' })
  const sheet = workbook.Sheets.sheet0
  if (!sheet) throw new Error('A planilha exportada precisa conter a aba sheet0. A planilha de trabalho F VZPA-SP não é o arquivo de importação.')
  if (sheet['!ref'] && XLSX.utils.decode_range(sheet['!ref']).e.r > 20030) throw new Error('Relatório acima de 20.000 linhas. Divida o arquivo antes de importar.')
  return summarizeSlaSheet(XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' }), workbook.Workbook?.WBProps?.date1904 === true)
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
