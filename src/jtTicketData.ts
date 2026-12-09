export const ticketFields = [
  ['remessa', 'Remessa'], ['situacao', 'Situação'], ['vencimento', 'Data de vencimento'],
  ['tipo', 'Tipo de ticket'], ['motorista', 'Motorista'], ['cliente', 'Nome do cliente'],
  ['telCliente', 'Tel cliente'], ['endereco', 'Endereço'], ['valor', 'Valor'],
  ['reclamacao', 'Reclamação do cliente'], ['bipagem', 'Tipo de bipagem'],
  ['ultimaBipagem', 'Último tipo de bipagem'],
] as const
export type TicketKey = (typeof ticketFields)[number][0]
export type TicketValues = Record<TicketKey, string>
export type TicketDraft = { id: string; values: TicketValues; sources: string[]; warnings: string[] }

export const emptyTicket = (): TicketValues => Object.fromEntries(ticketFields.map(([key]) => [key, ''])) as TicketValues

const patterns: Partial<Record<TicketKey, RegExp>> = {
  remessa: /^(?:n[uú]mero\s*(?:da\s*)?remessa|remessa|waybill|tracking)\s*[:：#-]?\s*(.*)/i,
  situacao: /^situa[çc][ãa]o\s*[:：-]?\s*(.*)/i,
  vencimento: /^(?:data\s*de\s*)?vencimento\s*[:：-]?\s*(.*)/i,
  tipo: /^tipo\s*de\s*ticket\s*[:：-]?\s*(.*)/i,
  motorista: /^motorista\s*[:：-]?\s*(.*)/i,
  cliente: /^(?:nome\s*(?:do\s*)?)?cliente\s*[:：-]?\s*(.*)/i,
  telCliente: /^(?:tel(?:efone)?\.?\s*(?:do\s*)?cliente|celular\s*(?:do\s*)?cliente)\s*[:：-]?\s*(.*)/i,
  endereco: /^endere[çc]o\s*[:：-]?\s*(.*)/i,
  valor: /^valor\s*[:：-]?\s*(.*)/i,
  reclamacao: /^reclama[çc][ãa]o\s*(?:do\s*cliente)?\s*[:：-]?\s*(.*)/i,
  bipagem: /^tipo\s*de\s*bipagem\s*[:：-]?\s*(.*)/i,
  ultimaBipagem: /^[uú]ltimo\s*tipo\s*de\s*bipagem\s*[:：-]?\s*(.*)/i,
}

export function extractTicket(text: string): TicketValues {
  const values = emptyTicket()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    for (const [key, pattern] of Object.entries(patterns) as [TicketKey, RegExp][]) {
      const match = line.match(pattern)
      if (match?.[1]?.trim() && !values[key]) values[key] = match[1].trim()
    }
  }
  const ids = text.match(/(?<!\d)(?:\d[ \t-]*){14}\d(?!\d)/g)?.map(value => value.replace(/\D/g, '')) ?? []
  values.remessa = ids.find(value => value.length === 15 && !/^(\d)\1{14}$/.test(value)) ?? ''
  const phone = values.telCliente.replace(/\D/g, '')
  if (phone.length < 10 || phone.length > 13) values.telCliente = ''
  return values
}

export function mergeTicket(drafts: TicketDraft[], incoming: TicketValues, source: string): TicketDraft[] {
  const remessa = incoming.remessa
  const index = remessa ? drafts.findIndex(item => item.values.remessa === remessa) : -1
  if (index < 0) return [...drafts, { id: crypto.randomUUID(), values: incoming, sources: [source], warnings: remessa ? [] : ['Remessa não identificada: preencha manualmente e confira duplicatas.'] }]
  const previous = drafts[index]
  const values = { ...previous.values }
  const warnings = [...previous.warnings]
  for (const [key, label] of ticketFields) {
    if (!values[key]) values[key] = incoming[key]
    else if (incoming[key] && values[key].toLocaleLowerCase() !== incoming[key].toLocaleLowerCase() && key !== 'remessa') {
      const warning = `${label}: valores diferentes nos prints; o primeiro foi preservado. Confira manualmente.`
      if (!warnings.includes(warning)) warnings.push(warning)
    }
  }
  return drafts.map((item, position) => position === index ? { ...item, values, sources: [...item.sources, source], warnings } : item)
}

export function mergeDuplicateDrafts(drafts: TicketDraft[], duplicateId: string): TicketDraft[] {
  const duplicate = drafts.find(item => item.id === duplicateId)
  const original = drafts.find(item => item.id !== duplicateId && item.values.remessa && item.values.remessa === duplicate?.values.remessa)
  if (!duplicate || !original) throw new Error('Selecione dois rascunhos da mesma remessa para unificar.')
  const values = { ...original.values }
  const warnings = [...new Set([...original.warnings, ...duplicate.warnings])]
  for (const [key, label] of ticketFields) {
    if (!values[key]) values[key] = duplicate.values[key]
    else if (duplicate.values[key] && values[key].toLocaleLowerCase() !== duplicate.values[key].toLocaleLowerCase()) {
      warnings.push(`${label}: valores diferentes nos rascunhos; o primeiro foi preservado. Confira manualmente.`)
    }
  }
  return drafts.filter(item => item.id !== duplicateId).map(item => item.id === original.id
    ? { ...item, values, sources: [...new Set([...item.sources, ...duplicate.sources])], warnings: [...new Set(warnings)] }
    : item)
}

function dueDate(value: string): number | null {
  const match = value.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/) ?? value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return null
  const iso = value.includes('-')
  const year = Number(match[iso ? 1 : 3]), month = Number(match[2]), day = Number(match[iso ? 3 : 1])
  const date = Date.UTC(year, month - 1, day)
  const verified = new Date(date)
  return verified.getUTCFullYear() === year && verified.getUTCMonth() === month - 1 && verified.getUTCDate() === day ? date : null
}

export function orderTickets(drafts: TicketDraft[]): TicketDraft[] {
  return drafts.map((draft, index) => ({ draft, index })).sort((a, b) => {
    const aResolved = a.draft.values.situacao.toLocaleLowerCase().includes('resolvido')
    const bResolved = b.draft.values.situacao.toLocaleLowerCase().includes('resolvido')
    if (aResolved !== bResolved) return aResolved ? 1 : -1
    const aDate = dueDate(a.draft.values.vencimento), bDate = dueDate(b.draft.values.vencimento)
    if (aDate === null || bDate === null) return aDate === null && bDate === null ? a.index - b.index : aDate === null ? 1 : -1
    return (aResolved ? bDate - aDate : aDate - bDate) || a.index - b.index
  }).map(({ draft }) => draft)
}

export function doubleCheckRemessas(text: string, drafts: TicketDraft[]) {
  const existing = new Set(drafts.map(item => item.values.remessa))
  const remessas = [...new Set(text.split(/[\s,;]+/).filter(Boolean))]
  return {
    registered: remessas.filter(value => /^\d{15}$/.test(value) && existing.has(value)),
    newRemessas: remessas.filter(value => /^\d{15}$/.test(value) && !existing.has(value)),
    invalid: remessas.filter(value => !/^\d{15}$/.test(value)),
  }
}

export function classifyTicket(values: TicketValues): string[] {
  const context = `${values.tipo} ${values.reclamacao} ${values.bipagem} ${values.ultimaBipagem}`.toLocaleLowerCase()
  const flags: string[] = []
  if (/extravi|perdid/.test(context)) flags.push('Possível extravio')
  if (/avari|danific/.test(context)) flags.push('Possível avaria')
  if (/atras|vencid/.test(context)) flags.push('Possível atraso')
  if (/endere[çc]o|destinat[aá]rio/.test(context)) flags.push('Conferir endereço/destinatário')
  return flags
}

export function recipientPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  const local = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits
  return /^[1-9]\d[1-9]\d{8,9}$/.test(local) ? `55${local}` : null
}

export function ticketMessages(values: TicketValues): { driver: string; customer: string } {
  const id = values.remessa.trim()
  return {
    driver: `Olá! Favor conferir o ticket da remessa ${id}. Situação: ${values.situacao || 'a confirmar'}. ${values.tipo ? `Tipo: ${values.tipo}. ` : ''}${values.vencimento ? `Vencimento: ${values.vencimento}. ` : ''}Por favor, verifique a ocorrência e retorne com a atualização. Não compartilhe dados do cliente sem necessidade.`,
    customer: `Olá${values.cliente ? `, ${values.cliente}` : ''}! Entramos em contato sobre a remessa ${id}. Identificamos uma ocorrência${values.tipo ? ` (${values.tipo})` : ''} e estamos verificando a situação. Retornaremos após a conferência. Não é necessário enviar dados pessoais por esta conversa.`,
  }
}
