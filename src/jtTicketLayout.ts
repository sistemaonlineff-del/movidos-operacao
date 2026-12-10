import { emptyTicket, recipientPhone, ticketDriverPhone, ticketDriverPhoneSpan, ticketFields, withTicketDeadline, type TicketValues } from './jtTicketData'

export type TicketLayout = 'auto' | 'tiktok' | 'common'
export type Box = { x0: number; y0: number; x1: number; y1: number }
export type OcrWord = { text: string; bbox: Box; confidence: number; symbols?: { text: string; bbox: Box }[] }
export type TicketRegion = {
  key: keyof TicketValues
  box: Box
  digits?: boolean
  inline?: boolean
  firstRow?: boolean
}
export type TicketExtraction = { values: TicketValues; warnings: string[]; layout: TicketLayout | 'labels' }
type Anchor = Box & { text: string }
const normalized = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim()

export function driverPhoneBox(words: OcrWord[]): Box | null {
  let text = ''
  const parts: { start: number; end: number; box: Box }[] = []
  for (const word of words) {
    if (text) text += ' '
    const symbols = word.symbols?.map(symbol => symbol.text).join('') === word.text ? word.symbols : [word]
    for (const symbol of symbols ?? [word]) {
      const start = text.length
      text += symbol.text
      parts.push({ start, end: text.length, box: symbol.bbox })
    }
  }
  const contact = ticketDriverPhoneSpan(text)
  if (!contact) return null
  const digits = parts.filter(part => part.end > contact.start && part.start < contact.end && /[\dOIlSBZ]/i.test(text.slice(part.start, part.end)))
  if (!digits.length) return null
  return { x0: Math.min(...digits.map(part => part.box.x0)), y0: Math.min(...digits.map(part => part.box.y0)),
    x1: Math.max(...digits.map(part => part.box.x1)), y1: Math.max(...digits.map(part => part.box.y1)) }
}

export function findAnchors(lines: OcrWord[][], pattern: RegExp): Anchor[] {
  const matches: Anchor[] = []
  for (const words of lines) {
    for (let start = 0; start < words.length; start++) {
      for (let count = 1; count <= Math.min(7, words.length - start); count++) {
        const group = words.slice(start, start + count)
        const text = group.map(word => word.text).join(' ')
        if (!pattern.test(normalized(text))) continue
        matches.push({ text, x0: Math.min(...group.map(word => word.bbox.x0)), y0: Math.min(...group.map(word => word.bbox.y0)),
          x1: Math.max(...group.map(word => word.bbox.x1)), y1: Math.max(...group.map(word => word.bbox.y1)) })
        break
      }
    }
  }
  return matches
}

export function ticketRegions(lines: OcrWord[][], width: number, height: number, requested: TicketLayout = 'auto') {
  const anchors = (pattern: RegExp) => findAnchors(lines, pattern)
  const remessa = anchors(/^numero da remessa$/).sort((a, b) => a.y0 - b.y0)[0]
  const common = anchors(/^objeto de chamada$/).length > 0
  const tiktok = anchors(/^canal do ticket$/).length > 0
  const layout: TicketLayout = requested !== 'auto' ? requested : common ? 'common' : tiktok ? 'tiktok' : 'auto'
  const regions: TicketRegion[] = []
  let table: Box | undefined
  if (!remessa || layout === 'auto') return { regions, layout, table }
  const unit = Math.max(10, remessa.y1 - remessa.y0)
  const rightStart = remessa.x0 + (width - remessa.x0) * .38
  const left = (pattern: RegExp) => anchors(pattern).filter(anchor => anchor.x0 >= remessa.x0 - unit && anchor.x0 < rightStart && anchor.y0 >= remessa.y0 - unit)
  const right = (pattern: RegExp) => anchors(pattern).filter(anchor => anchor.x0 > rightStart && anchor.y0 > remessa.y0)
  const panelEdge = right(/^(?:tempo de|(?:tipo|tapo|trpo) de bip|nome do destinatario|receb\w+ info)/).sort((a, b) => a.x0 - b.x0)[0]
  const panelEnd = panelEdge ? panelEdge.x0 - unit : rightStart
  const below = (key: keyof TicketValues, anchor: Anchor | undefined, span: number, rows = 2, digits = false) => {
    if (!anchor) return
    const following = lines.flat().filter(word => word.bbox.x0 >= anchor.x0 - unit * .5 && word.bbox.x0 < anchor.x0 + span && word.bbox.y0 > anchor.y1 && word.bbox.y0 < anchor.y1 + unit * 4).sort((a, b) => a.bbox.y0 - b.bbox.y0)[0]
    const neighbor = lines.map(words => words[0]).filter(word => word && word.bbox.x0 > anchor.x1 + unit * .3 && Math.abs(word.bbox.y0 - anchor.y0) < unit * .6).sort((a, b) => a.bbox.x0 - b.bbox.x0)[0]
    const bottom = Math.max(anchor.y1 + unit * rows, following ? following.bbox.y1 + unit * .4 : 0)
    regions.push({ key, digits, box: { x0: anchor.x0 - unit * .3, y0: anchor.y1 + unit * .2, x1: Math.min(panelEnd, anchor.x0 + span, neighbor ? neighbor.bbox.x0 - unit * .5 : width), y1: Math.min(height, bottom) } })
  }
  below('remessa', remessa, remessa.x1 - remessa.x0 + unit * 2, 2, true)
  const type = left(/^(?:tipo|two) de (?:item|irem|mem|tem|stem) problem/).sort((a, b) => b.x0 - a.x0)[0]
  const register = left(/^data de (?:registro|regustro|vegustro|regrstro)$/)[0]
  below('tipo', type, register && type && register.x0 > type.x0 ? register.x0 - type.x0 - unit : unit * 10, layout === 'common' ? 2.5 : 4)
  below('registro', register, unit * 14)
  const complaint = left(/^descri(?:cao|nao) de (?:item|irem|tem)/)[0]
  const controls = anchors(/^fechar$/).filter(anchor => complaint && anchor.y0 > complaint.y1)[0]
  if (complaint && height - complaint.y1 > unit * 5) {
    regions.push({ key: 'reclamacao', box: { x0: complaint.x0 - unit * .3, y0: complaint.y1 + unit * .2,
      x1: rightStart - unit, y1: Math.min(controls ? controls.y0 - unit : height - unit * 3, complaint.y1 + unit * 12) } })
  }
  const name = right(/^nome do destinatario$/)[0]
  const address = right(/^endere[cg]o (?:de|do) des\w+$/)[0]
  const phone = right(/^(?:tel|telefone) (?:de|do) destinatario$/)[0]
  const value = right(/^valor mercadoria$/)[0]
  const billing = right(/^(?:liqu\w+ [in]\w*|peso co\w+)$/).filter(anchor => name && anchor.x0 > name.x1).sort((a, b) => a.x0 - b.x0)[0]
  const recipientEnd = billing ? billing.x0 - unit : name ? name.x0 + unit * 17 : width
  // Only the recipient card is read; sender, indemnity and billing fields are unrelated.
  for (const [key, anchor] of [['telCliente', phone], ['valor', value]] as const) {
    if (anchor) regions.push({ key, inline: key !== 'valor', box: { x0: key === 'valor' ? anchor.x1 + unit * .05 : anchor.x0 - unit * .3, y0: anchor.y0 - unit * .3, x1: key === 'valor' ? Math.min(width, anchor.x1 + unit * 8) : recipientEnd, y1: anchor.y1 + unit * .5 } })
  }
  if (address && phone && phone.y0 > address.y1) {
    regions.push({ key: 'endereco', inline: true, box: { x0: address.x0 - unit * .3, y0: address.y0 - unit * .4,
      x1: recipientEnd, y1: phone.y0 - unit * .2 } })
  }
  const description = right(/^desc(?:ri[cg]|nc)ao da etapa/)[0]
  const scanType = right(/^(?:tipo|trpo|lipo|tapo) de bip/)[0]
  const base = right(/^base de escaneamento$/)[0]
  if (description && scanType && base) {
    table = { x0: scanType.x0, x1: base.x0 - unit, y0: Math.max(description.y1, scanType.y1, base.y1), y1: height }
    regions.push({ key: 'bipagem', firstRow: true, box: { ...table, x0: scanType.x0 - unit * .3, x1: description.x0 - unit } })
    regions.push({ key: 'ultimaBipagem', firstRow: true, box: { ...table, x0: description.x0 - unit * .3 } })
  }
  return { regions: regions.map(region => ({ ...region, box: {
    x0: Math.max(0, Math.floor(region.box.x0)), y0: Math.max(0, Math.floor(region.box.y0)),
    x1: Math.min(width, Math.ceil(region.box.x1)), y1: Math.min(height, Math.ceil(region.box.y1)),
  } })).filter(region => region.box.x1 > region.box.x0 && region.box.y1 > region.box.y0), layout, table }
}

export function firstTableRow(pixels: Uint8ClampedArray, width: number, table: Box): { y0: number; y1: number } | null {
  let bandStart = -1, top = -1
  const left = Math.ceil(table.x0), right = Math.floor(table.x1)
  for (let y = Math.ceil(table.y0); y < table.y1; y++) {
    let gray = 0
    for (let x = left; x < right; x++) {
      const value = pixels[(y * width + x) * 4]
      if (value > 210 && value < 249) gray++
    }
    if (gray / (right - left) > .95) {
      if (bandStart < 0) bandStart = y
    } else if (bandStart >= 0) {
      if (y - bandStart >= 2) {
        if (top >= 0 && bandStart - top > Math.max(12, (right - left) * .08)) return { y0: top, y1: bandStart }
        top = y
      }
      bandStart = -1
    }
  }
  return null
}

const inlineValue = (text: string, key: keyof TicketValues) => {
  const label = key === 'cliente' ? /^nome\s+do\s+destinat[aá]\p{L}+\s*[:!'"]?\s*/iu
    : key === 'telCliente' ? /^(?:tel|telefone)\s+(?:de|do)\s+destinat[aá]\p{L}+\s*[:!'"]?\s*/iu
    : key === 'endereco' ? /^endere[çc]o\s+(?:de|do)\s+des\p{L}+\s*[:!'"]?\s*/iu
    : /^valor\s+mercadoria\s*[:!'"]?\s*/i
  return label.test(text) ? text.replace(label, '').trim() : ''
}

export function extractTicketRegions(readings: { region: TicketRegion; text: string; confidence: number }[], layout: TicketLayout): TicketExtraction {
  const values = emptyTicket()
  const warnings: string[] = []
  for (const { region, text, confidence } of readings) {
    const clean = text.trim().replace(/\n+/g, ' ').replace(/\s+/g, ' ')
    let value = region.inline ? inlineValue(clean, region.key) : clean
    if (region.key === 'remessa') {
      value = clean.replace(/\s/g, '')
      if (!/^\d{15}$/.test(value) || /^(\d)\1{14}$/.test(value)) value = ''
    }
    if (region.key === 'telCliente') {
      if (/[^+\d\s().-]/.test(value)) value = ''
      else value = recipientPhone(value) ?? ''
    }
    if (region.key === 'registro' || region.key === 'vencimento') {
      const match = value.match(/\b(20\d{2})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?\b/)
      if (match) {
        const [, year, month, day, hour, minute, second = '00'] = match
        const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}Z`
        const date = new Date(iso)
        value = !Number.isNaN(date.getTime()) && date.toISOString().startsWith(iso.slice(0, -1)) ? `${day}/${month}/${year} ${hour}:${minute}:${second}` : ''
      } else value = ''
    }
    if (region.key === 'valor') {
      const amount = value.match(/^(?:R\$\s*)?(\d+(?:[.,]\d{2})?)$/)
      value = amount ? amount[1].replace('.', ',') : ''
    }
    if (region.key === 'endereco' && confidence < 85) value = ''
    if (region.key === 'reclamacao' && /user\s*note\s*empt/i.test(value)) value = ''
    if (region.key === 'tipo') {
      value = value.replace(/(Receiv?)\s+ed\b/i, '$1ed')
      if (layout === 'tiktok' && /^del[a-z]?vered but not rece[a-z]{0,3}\s*ed$/i.test(value) && value !== 'Delivered But Not Received') {
        value = 'Delivered But Not Received'
        warnings.push('Tipo TikTok normalizado a partir do OCR. Confira no print antes de usar.')
      }
    }
    if (value) values[region.key] = value
    const label = ticketFields.find(([key]) => key === region.key)![1]
    if (confidence < 80 && value) warnings.push(`Leitura incerta em ${label}: confira no print antes de usar.`)
    if (!value && !['remessa', 'reclamacao', 'valor'].includes(region.key)) warnings.push(`${label} não foi lido com segurança. Confira e preencha manualmente.`)
  }
  const driver = values.ultimaBipagem.match(/entregador\s*[ée:]*\s*[\[(].{1,40}?-\s*F\s+([^\d()[\]/]+)/i)
  if (driver) values.motorista = driver[1].trim()
  if (values.motorista) warnings.push('Confira o nome do motorista no último registro; quebras de linha e letras pequenas podem afetar a leitura.')
  if (values.ultimaBipagem && !ticketDriverPhone(values.ultimaBipagem)) warnings.push('Telefone do motorista não identificado com segurança no trecho do entregador. Confira e preencha manualmente.')
  if (!values.remessa) warnings.push('Remessa não identificada com segurança no campo Número da Remessa. Preencha manualmente; números da URL ou da busca do navegador não foram usados.')
  if (!values.reclamacao) warnings.push('Descrição/reclamação ausente, vazia ou cortada no print. Complete manualmente; nenhum trecho foi inventado.')
  if (!values.registro) warnings.push('Informe a data de registro com horário para calcular o vencimento de 22 horas.')
  if (!values.motorista && values.ultimaBipagem) warnings.push('Motorista não identificado com segurança no último registro. Confira e preencha manualmente.')
  return { values: withTicketDeadline(values), warnings, layout }
}
