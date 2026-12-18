import type { WorkBook, WorkSheet } from 'xlsx'

export const retainedPath = '/last-mile-varzea/retidos-sem-movimentacao'
export const retainedBase = 'F VZPA-SP'
export const retainedLeftMessage = 'Pacote saiu da lista de retidos e sem movimentação'
export const retainedHeaders = ['Número da Remessa', 'Tratativas', 'Tipos de problemas de primeiro nível', 'Dias', 'Base', 'Responsável', 'Data', 'Status', 'Análise']
export type RetainedStatus = 'Retido' | 'Sem movimentação'
export type RetainedInput = { shipment: string; problem: string; days: number; base: string; responsible: string; status: RetainedStatus }
export type RetainedRow = RetainedInput & { handling: string; imported_on: string; analysis: string }
export type RetainedBatch = { records: RetainedInput[]; seen: string[]; categories: RetainedStatus[]; files: string[]; duplicates: number; filtered: number; invalidDays: number }
export type RetainedSnapshot = { revision: number; rows: RetainedRow[] }
export const retainedToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const key = (value: unknown) => String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s\u200b\u202f.\-_:;/()]/g, '')
const text = (value: unknown) => String(value ?? '').trim()
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const objects = (value: unknown) => (Array.isArray(value) ? value : value ? [value] : []).map(object)
const retainedDays = ['Dias retido', 'Dias retidos', 'Dia retido', 'Dia retidos', 'Dias de retenção', 'Dias de retido', 'Quantidade de dias retido']
const unmovedDays = ['Dias sem movimentação', 'Dia sem movimentação', 'Dias sem movimento', 'Dia sem movimento', 'Dias sem movimentações', 'Dias sem mov']
const aliases = {
  shipment: ['Número da Remessa', 'Número de Remessa', 'Número de rastreamento'],
  problem: ['Tipos de problemas de primeiro nível', 'Tipos de problema de primeiro nível', 'Tipo de problema de primeiro nível', 'Tipo de problemas de primeiro nível', 'Tipos de problemas', 'Tipos de problema', 'Tipo de problema', 'Tipo de problemas', 'Nome de pacote problemático', 'Nome do pacote problemático', 'Tipo de pacote problemático', 'Tipo problemático', 'Tipo da última operação', 'Tipo de última operação', 'Tipo última operação', 'Última operação', 'Motivo da retenção', 'Motivo do retido', 'Motivo da retenção do pacote'],
  days: [...retainedDays, ...unmovedDays, 'Dias', 'Dia'],
  base: ['Base', 'Bases', 'Base de entrega', 'Base de entregas', 'Bases de entrega', 'Bases de entregas'],
  responsible: ['Responsável', 'Responsáveis', 'Nome do responsável', 'Nome dos responsáveis', 'Nome responsável', 'Nome responsáveis'],
}
const column = (headers: unknown[], names: readonly string[]) => names.map(name => headers.findIndex(header => key(header) === key(name))).find(index => index >= 0) ?? -1
const namedCategory = (name: string): RetainedStatus | null => {
  const normalized = key(name), retained = normalized.includes('retido'), unmoved = normalized.includes('semmov')
  return retained === unmoved ? null : retained ? 'Retido' : 'Sem movimentação'
}
function colorCategory(rgb: string): RetainedStatus | null {
  if (!/^(?:[A-F0-9]{2})?[A-F0-9]{6}$/i.test(rgb)) return null
  const hex = rgb.slice(-6), red = parseInt(hex.slice(0, 2), 16), green = parseInt(hex.slice(2, 4), 16), blue = parseInt(hex.slice(4), 16)
  return red > green + 20 && red > blue + 20 ? 'Retido' : blue > red + 20 && blue > green + 10 ? 'Sem movimentação' : null
}
const majority = (colors: string[]) => {
  const categories = colors.map(colorCategory), retained = categories.filter(value => value === 'Retido').length, unmoved = categories.filter(value => value === 'Sem movimentação').length
  return retained === unmoved ? null : retained > unmoved ? 'Retido' : 'Sem movimentação'
}
export function retainedCategory(headers: unknown[], sheetName: string, fileName: string, colors: { fills?: string[]; fonts?: string[]; tab?: string } = {}): RetainedStatus | null {
  const bySheet = namedCategory(sheetName)
  if (bySheet) return bySheet
  const retained = column(headers, retainedDays) >= 0, unmoved = column(headers, unmovedDays) >= 0
  if (retained !== unmoved) return retained ? 'Retido' : 'Sem movimentação'
  return namedCategory(fileName) ?? majority(colors.fills ?? []) ?? majority(colors.fonts ?? []) ?? colorCategory(colors.tab ?? '')
}
function boundedText(value: unknown, field: string, max = 2000) {
  const result = text(value)
  if (result.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result)) throw new Error(`Campo ${field} inválido ou acima de ${max} caracteres.`)
  return result
}
export function collectRetainedSheets(sheets: { name: string; fileName: string; rows: unknown[][]; category: RetainedStatus }[]): RetainedBatch {
  const records = new Map<string, RetainedInput>(), seen = new Set<string>(), categories = new Set<RetainedStatus>()
  let duplicates = 0, filtered = 0, invalidDays = 0, total = 0
  for (const sheet of sheets) {
    const header = sheet.rows[0] ?? []
    const indexes = Object.fromEntries(Object.entries(aliases).map(([field, names]) => [field, column(header, names)]))
    const missing = Object.entries(indexes).filter(([, index]) => index < 0).map(([field]) => field)
    if (missing.length) throw new Error(`${sheet.fileName} / ${sheet.name}: faltam colunas (${missing.join(', ')}). Nenhuma alteração salva.`)
    categories.add(sheet.category)
    for (const [index, row] of sheet.rows.slice(1).entries()) {
      if (++total > 20000) throw new Error('Limite de 20.000 linhas por lote. Não importe listas parciais: isso poderia marcar pacotes como ausentes.')
      if (!text(row[indexes.shipment])) continue
      if (!text(row[indexes.base])) throw new Error(`${sheet.fileName} / ${sheet.name}: remessa sem base na linha ${index + 2}. Exporte o relatório completo novamente. Nenhuma alteração salva.`)
      if (key(row[indexes.base]) !== key(retainedBase)) { filtered++; continue }
      const source = row[indexes.shipment]
      if (typeof source === 'number' && (!Number.isSafeInteger(source) || source < 0 || source >= 1e15)) throw new Error('Remessa numérica sem precisão segura. Exporte os códigos como texto, sem arredondamento.')
      const shipment = boundedText(source, 'remessa', 100).toUpperCase()
      seen.add(shipment)
      const value = row[indexes.days], raw = text(value)
      const days = typeof value === 'number' ? value : /^[+]?\d+(?:[.,]\d+)?$/.test(raw) ? Number(raw.replace(',', '.')) : NaN
      if (!Number.isFinite(days) || days < 0 || days > 1000000) { filtered++; invalidDays++; continue }
      const record: RetainedInput = { shipment, problem: boundedText(row[indexes.problem], 'problema'), days, base: retainedBase, responsible: boundedText(row[indexes.responsible], 'responsável'), status: sheet.category }
      const previous = records.get(shipment)
      if (previous) {
        duplicates++
        if (record.status === 'Retido' && previous.status !== 'Retido' || record.status === previous.status && days > previous.days) records.set(shipment, record)
      } else records.set(shipment, record)
    }
  }
  if (!categories.size) throw new Error('Nenhuma aba de relatório reconhecida.')
  return { records: [...records.values()], seen: [...seen], categories: [...categories], files: [...new Set(sheets.map(sheet => sheet.fileName))], duplicates, filtered, invalidDays }
}
export const sortRetained = (rows: RetainedRow[]) => [...rows].sort((a, b) =>
  Number(Boolean(a.analysis.trim())) - Number(Boolean(b.analysis.trim())) || Number(a.status !== 'Retido') - Number(b.status !== 'Retido') || b.days - a.days || a.shipment.localeCompare(b.shipment))
export function previewRetained(current: RetainedRow[], batch: RetainedBatch, day: string) {
  const rows = new Map(current.map(row => [row.shipment, { ...row }])), seen = new Set(batch.seen)
  let added = 0, updated = 0, removed = 0, filtered = batch.filtered
  for (const input of batch.records) {
    const previous = rows.get(input.shipment)
    if (previous) { rows.set(input.shipment, { ...previous, days: input.days, status: input.status }); updated++ }
    else if (input.days >= 4) { rows.set(input.shipment, { ...input, imported_on: day, handling: '', analysis: '' }); added++ }
    else filtered++
  }
  for (const row of rows.values()) {
    if (seen.has(row.shipment)) {
      if (row.analysis === retainedLeftMessage) row.analysis = ''
    } else if (batch.categories.includes(row.status) && row.analysis !== retainedLeftMessage) {
      row.analysis = retainedLeftMessage; removed++
    }
  }
  return { rows: sortRetained([...rows.values()]), added, updated, removed, filtered }
}
export function assertRetainedSnapshot(value: unknown): asserts value is RetainedSnapshot {
  const snapshot = object(value)
  if (!Number.isSafeInteger(snapshot.revision) || Number(snapshot.revision) < 0 || !Array.isArray(snapshot.rows)) throw new Error('Resposta da lista inválida. Atualize antes de continuar.')
  for (const value of snapshot.rows) {
    const row = object(value)
    if (typeof row.shipment !== 'string' || !row.shipment || typeof row.days !== 'number' || !Number.isFinite(row.days) || row.days < 0 ||
      row.base !== retainedBase || !['Retido', 'Sem movimentação'].includes(String(row.status)) ||
      ['problem', 'responsible', 'handling', 'analysis'].some(field => typeof row[field] !== 'string') ||
      typeof row.imported_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.imported_on)) throw new Error('Registro salvo inválido. Não exporte; atualize a lista.')
  }
  if (new Set(snapshot.rows.map(row => object(row).shipment)).size !== snapshot.rows.length) throw new Error('A lista retornou remessas duplicadas.')
}

async function colorHints(bytes: ArrayBuffer, workbook: WorkBook, sheet: WorkSheet, sheetName: string, headers: unknown[]) {
  const XLSX = await import('xlsx')
  const fills = headers.flatMap((header, col) => {
    if (!text(header)) return []
    const fill = object(sheet[XLSX.utils.encode_cell({ r: 0, c: col })]?.s)
    return fill.patternType && fill.patternType !== 'none' ? [text(object(fill.fgColor).rgb)] : []
  })
  if (new Uint8Array(bytes)[0] !== 0x50) return {}
  const [{ default: Zip }, { XMLParser }] = await Promise.all([import('pizzip'), import('fast-xml-parser')])
  const zip = new Zip(bytes), parser = new XMLParser({ ignoreAttributes: false })
  const read = (path: string) => { const file = zip.file(path); if (!file) throw new Error('Estrutura do Excel incompleta. Exporte novamente do JMS.'); return file.asText() }
  const root = object(object(parser.parse(read('xl/workbook.xml'))).workbook)
  const entry = objects(object(root.sheets).sheet).find(item => item['@_name'] === sheetName)
  const relationships = objects(object(object(parser.parse(read('xl/_rels/workbook.xml.rels'))).Relationships).Relationship)
  const target = text(relationships.find(item => item['@_Id'] === entry?.['@_r:id'])?.['@_Target'])
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
  const xml = read(path), firstRow = xml.match(/<row\b[^>]*\br="1"[^>]*>[\s\S]*?<\/row>/)?.[0] ?? ''
  const conditionalHeader = [...xml.matchAll(/<conditionalFormatting\b[^>]*\bsqref="([^"]+)"/g)].some(match =>
    match[1].split(/\s+/).some(ref => !/^\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?$/.test(ref) || XLSX.utils.decode_range(ref).s.r === 0))
  if (conditionalHeader) throw new Error('Cabeçalho identificado apenas por cor condicional. Nomeie a aba Retidos ou Sem movimentação conforme o relatório para não adivinhar a categoria.')
  if (majority(fills)) return { fills }
  const styles = object(object(workbook).Styles), fonts = objects(styles.Fonts), formats = objects(styles.CellXf)
  const fontColors = [...firstRow.matchAll(/<c\b([^>]*)>/g)].flatMap(match => {
    const address = /\br="([^"]+)"/.exec(match[1])?.[1] ?? ''
    if (!text(sheet[address]?.v)) return []
    const style = Number(/\bs="(\d+)"/.exec(match[1])?.[1] ?? 0)
    return [text(object(fonts[Number(formats[style]?.fontId)]?.color).rgb)]
  })
  const properties = object(object(parser.parse(xml.match(/<sheetPr\b[\s\S]*?<\/sheetPr>/)?.[0] ?? '<sheetPr/>')).sheetPr)
  const color = object(properties.tabColor), themes = objects(object(object(object(workbook).Themes).themeElements).clrScheme)
  return { fills, fonts: fontColors, tab: text(color['@_rgb'] ?? themes[Number(color['@_theme'])]?.rgb) }
}
export async function readRetainedFiles(files: { name: string; bytes: ArrayBuffer }[]): Promise<RetainedBatch> {
  if (!files.length || files.length > 20 || files.reduce((sum, file) => sum + file.bytes.byteLength, 0) > 80 * 1024 * 1024) throw new Error('Selecione de 1 a 20 relatórios, até 80 MB no total.')
  const XLSX = await import('xlsx')
  const sheets: Parameters<typeof collectRetainedSheets>[0] = []
  for (const file of files) {
    if (!/\.(xlsx|xlsm|xls)$/i.test(file.name) || !file.bytes.byteLength || file.bytes.byteLength > 40 * 1024 * 1024) throw new Error(`${file.name}: selecione um Excel válido de até 40 MB.`)
    const workbook = XLSX.read(file.bytes, { type: 'array', cellStyles: true, sheetRows: 20002 })
    if (workbook.SheetNames.length > 50) throw new Error('Relatório com mais de 50 abas.')
    if (workbook.SheetNames.some(name => key(name).includes('retido') && key(name).includes('semmov'))) throw new Error('Selecione os relatórios de origem do JMS. O histórico do XLSM não será importado.')
    let found = false
    for (const name of workbook.SheetNames) {
      const sheet = workbook.Sheets[name]
      const range = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref'] ?? 'A1')
      const headers = Array.from({ length: Math.min(range.e.c, 200) + 1 }, (_, col) => sheet[XLSX.utils.encode_cell({ r: 0, c: col })]?.v ?? '')
      if (column(headers, aliases.shipment) < 0) continue
      if (key(name).includes('retido') && key(name).includes('semmov') || ['Tratativas', 'Análise', 'Status', 'Data'].every(label => column(headers, [label]) >= 0)) {
        throw new Error('Selecione os relatórios de origem do JMS, não a planilha de trabalho ou o arquivo já exportado. O histórico do XLSM não será importado.')
      }
      if (range.e.r > 20000 || range.e.c > 200) throw new Error(`${file.name} / ${name}: limite de 20.000 linhas e 201 colunas. Não importe listas parciais.`)
      if (sheet['!rows']?.some((row, index) => index > 0 && row?.hidden && text(sheet[XLSX.utils.encode_cell({ r: index, c: column(headers, aliases.shipment) })]?.v))) {
        throw new Error(`${file.name} / ${name}: há remessas em linhas ocultas. Exporte o relatório completo sem filtros. Nenhuma alteração salva.`)
      }
      const category = retainedCategory(headers, name, file.name) ?? retainedCategory(headers, name, file.name, await colorHints(file.bytes, workbook, sheet, name, headers))
      if (!category) throw new Error(`${file.name} / ${name}: categoria não identificada. Nomeie a aba como Retidos ou Sem movimentação conforme o relatório, sem misturar categorias.`)
      sheets.push({ name, fileName: file.name, category, rows: XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: true }) }); found = true
    }
    if (!found) throw new Error(`${file.name}: nenhuma aba com Número da Remessa encontrada. Nenhuma alteração salva.`)
  }
  return collectRetainedSheets(sheets)
}
export async function retainedExport(rows: RetainedRow[]) {
  const XLSX = await import('xlsx'), { default: Zip } = await import('pizzip')
  const selected = sortRetained(rows).filter(row => !row.analysis.trim())
  if (!selected.length) throw new Error('Não há pacotes sem análise para exportar.')
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([retainedHeaders, ...selected.map(row => [
    row.shipment, row.handling, row.problem, row.days, row.base, row.responsible,
    Math.round((Date.parse(`${row.imported_on}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400000), row.status, row.analysis,
  ])])
  sheet['!cols'] = [23, 45, 55, 10, 18, 30, 15, 24, 55].map(wch => ({ wch }))
  sheet['!autofilter'] = { ref: `A1:I${selected.length + 1}` }
  XLSX.utils.book_append_sheet(workbook, sheet, 'Retidos e Sem Mov.')
  const zip = new Zip(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }))
  zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0070C0"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"><alignment wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')
  const xml = zip.file('xl/worksheets/sheet1.xml')
  if (!xml) throw new Error('Falha ao montar a planilha de exportação.')
  zip.file('xl/worksheets/sheet1.xml', xml.asText().replace(/<c\b([^>]*\br="([A-Z]+)(\d+)"[^>]*)>/g, (_match, attrs: string, col: string, row: string) =>
    `<c${attrs.replace(/\s+s="\d+"/g, '')} s="${row === '1' ? 2 : col === 'B' ? 3 : col === 'G' ? 1 : 0}">`))
  return zip.generate({ type: 'uint8array', compression: 'DEFLATE' })
}
