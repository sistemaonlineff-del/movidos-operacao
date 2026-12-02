import Papa from 'papaparse'
import { MAX_ROUTE_STOPS, ROUTE_STATES, type RouteDraft, type RouteStop } from './sharedRoute'
import { lookupPostalCode } from './postalCode'

export type PdfRouteItem = { text: string; x: number; y: number }
const normalized = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
const header = (value: string) => normalized(value).replace(/[^a-z0-9#]/g, '')
function checkSequence(stops: RouteStop[], total = stops.length) {
  if (!stops.length || stops.length > MAX_ROUTE_STOPS || stops.length !== total || stops.some((stop, index) => stop.order !== index + 1 || !stop.address.trim())) {
    throw new Error(`Não foi possível conferir todas as paradas na ordem original. São permitidas até ${MAX_ROUTE_STOPS} paradas, numeradas de 1 em diante, sem lacunas. Confira o arquivo ou exporte CSV.`)
  }
  return stops
}

export function parseRouteCsv(contents: string, title: string): RouteDraft {
  const parsed = Papa.parse<string[]>(contents.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' })
  if (parsed.errors.length) throw new Error('CSV inválido. Confira as aspas, colunas e separadores do arquivo.')
  const [names, ...rows] = parsed.data
  if (!names?.length || !rows.length) throw new Error('CSV vazio.')
  const keys = names.map(header)
  const column = (aliases: string[]) => {
    const matches = keys.map((key, index) => aliases.includes(key) ? index : -1).filter(index => index >= 0)
    if (matches.length > 1) throw new Error('CSV com colunas ambíguas. Mantenha uma coluna de ordem, endereço, município e UF.')
    return matches[0] ?? -1
  }
  const order = column(['#', 'ordem', 'sequencia', 'order', 'stoporder', 'sequence'])
  const address = column(['localizacao', 'endereco', 'enderecoentrega', 'location', 'address'])
  const city = column(['municipio', 'cidade', 'city'])
  const state = column(['uf', 'state'])
  if (order < 0 || address < 0) throw new Error('O CSV precisa das colunas Ordem (ou #) e Endereço (ou Localização). Município e UF podem ser completados automaticamente pelo CEP do endereço.')
  return { title, stops: checkSequence(rows.map((row, index) => {
    if (row.length !== names.length || !/^\d+$/.test(row[order].trim())) throw new Error(`Confira as colunas e a ordem da linha ${index + 2} do CSV.`)
    return { order: Number(row[order]), address: row[address].replace(/\s+/g, ' ').trim(), city: city < 0 ? '' : row[city].trim(), state: state < 0 ? '' : row[state].trim().toUpperCase() }
  })) }
}

export function parseRoutalPdf(pages: PdfRouteItem[][], title: string): RouteDraft {
  const stops: RouteStop[] = []
  let total: number | undefined
  for (const raw of pages) {
    const items = raw.filter(item => item.text.trim())
    const totalLabel = items.find(item => /^(total de paragens|total de paradas|total stops|total number of stops):?$/i.test(normalized(item.text)))
    if (totalLabel) {
      const value = items.filter(item => Math.abs(item.y - totalLabel.y) < 3 && item.x > totalLabel.x).sort((a, b) => a.x - b.x).map(item => item.text).join('').trim()
      if (!/^\d+$/.test(value) || (total !== undefined && total !== Number(value))) throw new Error('Total de paradas inválido no PDF.')
      total = Number(value)
    }
    const location = items.find(item => ['localizacao', 'location'].includes(normalized(item.text)))
    const report = items.find(item => ['hora do relatorio', 'report time'].includes(normalized(item.text)))
    const number = items.find(item => item.text === '#' && location && Math.abs(item.y - location.y) < 3)
    if (!location || !report || !number || report.x <= location.x) throw new Error('PDF não reconhecido. Use o relatório de rota do Routal com tabela de paradas ou exporte CSV. PDFs escaneados não são aceitos.')
    const footer = items.find(item => /^https?:\/\/(?:www\.)?routal\.com\/?$/i.test(item.text.trim()))
    const markers = items.filter(item => item.y < number.y - 5 && item.y > 40 && Math.abs(item.x - number.x) < 10 && /^\d+$/.test(item.text.trim())).sort((a, b) => b.y - a.y)
    markers.forEach((marker, index) => {
      const top = index === 0 ? location.y - 5 : (markers[index - 1].y + marker.y) / 2
      const bottom = index === markers.length - 1 ? Math.max(40, footer ? footer.y + 4 : 40) : (marker.y + markers[index + 1].y) / 2
      const address = items.filter(item => item.x >= location.x - 3 && item.x < report.x - 5 && item.y < top && item.y > bottom)
        .sort((a, b) => Math.abs(a.y - b.y) < 2 ? a.x - b.x : b.y - a.y).map(item => item.text).join(' ').replace(/\s+/g, ' ').trim()
      stops.push({ order: Number(marker.text), address, city: '', state: '' })
    })
  }
  if (total === undefined) throw new Error('O PDF não informa o total de paradas. Exporte o relatório completo ou CSV.')
  return { title, stops: checkSequence(stops, total) }
}

export async function importSharedRoute(file: File): Promise<RouteDraft> {
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('Escolha um arquivo PDF ou CSV de até 10 MB.')
  const title = file.name.replace(/\.(pdf|csv)$/i, '').slice(0, 120)
  if (/\.csv$/i.test(file.name)) return parseRouteCsv(await file.text(), title)
  if (!/\.pdf$/i.test(file.name)) throw new Error('Formato não suportado. Escolha PDF Routal ou CSV.')
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  try {
    const pdf = await task.promise
    if (pdf.numPages > 30) throw new Error('O PDF excede 30 páginas. Exporte uma rota por arquivo.')
    const pages: PdfRouteItem[][] = []
    for (let index = 1; index <= pdf.numPages; index++) {
      const page = await pdf.getPage(index)
      const content = await page.getTextContent()
      pages.push(content.items.flatMap(item => 'str' in item ? [{ text: item.str, x: item.transform[4], y: item.transform[5] }] : []))
      page.cleanup()
    }
    return parseRoutalPdf(pages, title)
  } finally { await task.destroy() }
}

export async function completeSharedRoute(draft: RouteDraft, options: {
  signal?: AbortSignal;
  lookup?: typeof lookupPostalCode;
  onProgress?: (completed: number, total: number) => void;
} = {}) {
  const lookup = options.lookup ?? lookupPostalCode
  const cache = new Map<string, ReturnType<typeof lookupPostalCode>>()
  const stops = draft.stops.map(stop => ({ ...stop }))
  const issues: { order: number; message: string }[] = []
  let next = 0, completed = 0
  const worker = async () => {
    while (next < stops.length) {
      options.signal?.throwIfAborted()
      const stop = stops[next++]
      try {
        const ceps = [...new Set((stop.address.match(/\b\d{5}-?\d{3}\b/g) ?? []).map(value => value.replace('-', '')))]
        if (!/\d|\bs\s*\/\s*n\b/i.test(stop.address.replace(/\b\d{5}-?\d{3}\b/g, ''))) throw new Error('Confira o número do endereço; o CEP sozinho não informa o número da entrega.')
        if (!stop.city.trim() || !stop.state.trim()) {
          if (ceps.length !== 1) throw new Error(ceps.length ? 'Mais de um CEP no endereço. Confira o município e a UF.' : 'Sem CEP para completar automaticamente. Informe município e UF.')
          const cep = ceps[0]
          let request = cache.get(cep)
          if (!request) { request = lookup(cep, { signal: options.signal }); cache.set(cep, request) }
          const found = await request
          options.signal?.throwIfAborted()
          if (!found?.city || !ROUTE_STATES.includes(found.state)) throw new Error('CEP não encontrado ou sem município/UF. Confira o endereço ou tente novamente.')
          if ((stop.city.trim() && normalized(stop.city) !== normalized(found.city)) || (stop.state.trim() && stop.state !== found.state)) throw new Error('O município ou a UF informados divergem do CEP. Confira antes de compartilhar.')
          stop.city = stop.city.trim() || found.city
          stop.state = stop.state.trim() || found.state
        }
      } catch (failure) {
        if (options.signal?.aborted) throw failure
        issues.push({ order: stop.order, message: failure instanceof Error ? failure.message : 'Não foi possível completar este endereço.' })
      }
      completed++
      options.onProgress?.(completed, stops.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, stops.length) }, worker))
  return { draft: { ...draft, stops }, issues: issues.sort((a, b) => a.order - b.order) }
}
