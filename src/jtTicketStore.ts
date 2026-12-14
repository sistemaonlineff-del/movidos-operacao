import { supabase } from './lib/supabase'
import { recipientPhone, ticketFields, ticketMessageOptions, withTicketDeadline, withTicketDriverPhone, withoutTicketDatePlaceholder, type TicketDraft, type TicketTemplateKey, type TicketTemplates, type TicketValues } from './jtTicketData'

export type TicketDriver = { id: string; name: string; phone: string | null }

export async function loadTicketDrivers(): Promise<TicketDriver[]> {
  if (!supabase) throw new Error('Supabase indisponível.')
  const drivers: TicketDriver[] = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from('drops').select('id,name,phone,alternate_phone')
      .eq('registration_type', 'last_mile').eq('is_active', true)
      .order('name').order('id').range(offset, offset + 499)
    if (error || !data) throw new Error('Não foi possível carregar os motoristas. Confira o acesso em Cadastros ou informe o telefone manualmente.')
    for (const { id, name, phone, alternate_phone } of data) {
      if (name?.trim()) drivers.push({ id, name: name.trim(), phone: recipientPhone(phone ?? '') || recipientPhone(alternate_phone ?? '') || null })
    }
    if (data.length < 500) return drivers
  }
}

export async function loadTicketTemplates(): Promise<TicketTemplates> {
  if (!supabase) throw new Error('Supabase indisponível.')
  const { data, error } = await supabase.from('last_mile_ticket_templates').select('key,body')
  if (error || !data) throw new Error('Não foi possível carregar os modelos de tickets.')
  const templates: TicketTemplates = {}
  for (const { key, body } of data) {
    if (typeof body === 'string' && body.trim() && (key === 'driver' || ticketMessageOptions.some(([option]) => option === key))) templates[key as TicketTemplateKey] = body
  }
  return templates
}

export async function saveTicketTemplate(key: TicketTemplateKey, body: string): Promise<void> {
  if (!supabase) throw new Error('Supabase indisponível.')
  if (!body.trim() || body.length > 6000) throw new Error('Informe um texto de até 6.000 caracteres.')
  const { error } = await supabase.from('last_mile_ticket_templates').upsert({ key, body })
  if (error) throw new Error('Não foi possível salvar o modelo compartilhado. Confira sua permissão e tente novamente.')
}

export type TicketContent = {
  values: TicketValues; sources: string[]; warnings: string[]
  driverPhone: string; notes: string; customerMessage: string; driverMessage: string
  reviewed: boolean; customerSent: boolean; driverSent: boolean
}
export type TicketHistory = { version: number; changed_at: string; changed_by: string; content: TicketContent }

export const ticketContent = (draft: TicketDraft): TicketContent => ({
  values: withTicketDeadline({ ...draft.values, registro: draft.values.registro ?? '' }), sources: [...new Set(draft.sources)], warnings: [...new Set(draft.warnings)],
  driverPhone: draft.driverPhone ?? '', notes: draft.notes ?? '',
  customerMessage: withoutTicketDatePlaceholder(draft.customerMessage ?? ''), driverMessage: draft.driverMessage ?? '',
  reviewed: draft.reviewed ?? false, customerSent: draft.customerSent ?? false, driverSent: draft.driverSent ?? false,
})

export function validateTicketContent(content: unknown): asserts content is TicketContent {
  if (!content || typeof content !== 'object' || !('values' in content) || !content.values || typeof content.values !== 'object') throw new Error('Conteúdo do ticket inválido.')
  const values = content.values
  for (const [key, label] of ticketFields) {
    if (!(key in values) || typeof Reflect.get(values, key) !== 'string' || Reflect.get(values, key).length > 4000) throw new Error(`Confira o campo ${label} (até 4.000 caracteres).`)
  }
  const remessa = Reflect.get(values, 'remessa')
  if (remessa && !/^\d{15}$/.test(remessa)) throw new Error('A remessa deve ter 15 dígitos. Corrija ou deixe vazia para salvar como pendência de revisão.')
  for (const key of ['driverPhone', 'notes', 'customerMessage', 'driverMessage']) {
    if (!(key in content) || typeof Reflect.get(content, key) !== 'string' || Reflect.get(content, key).length > 6000) throw new Error(`Confira ${key}: texto de até 6.000 caracteres.`)
  }
  for (const key of ['reviewed', 'customerSent', 'driverSent']) {
    if (!(key in content) || typeof Reflect.get(content, key) !== 'boolean') throw new Error('Confirmação do ticket inválida.')
  }
  for (const key of ['sources', 'warnings']) {
    const items: unknown = Reflect.get(content, key)
    if (!Array.isArray(items) || items.length > 200 || items.some(item => typeof item !== 'string' || item.length > 1000)) throw new Error('Limite de origens ou avisos excedido. Revise este ticket antes de salvar.')
  }
  if (Reflect.get(content, 'reviewed') && !remessa) throw new Error('Informe a remessa antes de marcar como revisado.')
  if (new TextEncoder().encode(JSON.stringify(content)).length > 60000) throw new Error('Ticket muito grande. Reduza as observações antes de salvar.')
}

export function readTicketContent(raw: unknown): TicketContent {
  let content = raw
  if (content && typeof content === 'object' && 'values' in content && content.values && typeof content.values === 'object' && !('registro' in content.values)) {
    content = { ...content, values: { ...content.values, registro: '' } }
  }
  validateTicketContent(content)
  return content
}

function readTicket(row: { id: string; content: unknown; version: number; updated_at: string }): TicketDraft {
  const content = readTicketContent(row.content)
  const customerMessage = withoutTicketDatePlaceholder(content.customerMessage)
  const messageChanged = customerMessage !== content.customerMessage
  const values = withTicketDeadline(content.values)
  const changed = values.vencimento !== content.values.vencimento
  const warnings = content.warnings.filter(warning => ![
    'A data lida é a data de registro. O vencimento não aparece neste print e deve ser conferido no JMS.',
    'Valor não foi lido com segurança. Confira e preencha manualmente.',
  ].includes(warning))
  const deadlineWarning = values.vencimento
    ? 'Vencimento atualizado pela regra de registro + 22 horas. Confira os textos e salve o ticket novamente.'
    : 'Vencimento não calculado: informe a data de registro com horário e salve o ticket novamente.'
  return withTicketDriverPhone({
    id: row.id, ...content, values, customerMessage, reviewed: content.reviewed && !changed && !messageChanged,
    customerSent: content.customerSent && !messageChanged,
    warnings: changed ? [...new Set([...warnings, deadlineWarning])] : warnings,
    version: row.version, updatedAt: row.updated_at,
  })
}

function databaseError(error: { code?: string; message: string }): Error {
  if (['42P01', 'PGRST205'].includes(error.code ?? '')) return new Error('A lista de tickets ainda não foi instalada. Aplique o SQL 20261209203000_last_mile_tickets.sql no Supabase e tente novamente.')
  if (error.code === '23505') return new Error('Esta remessa já foi salva por outra pessoa ou tentativa. Atualize a lista antes de repetir; nenhum ticket existente foi sobrescrito.')
  return new Error(`Não foi possível acessar os tickets: ${error.message}`)
}

export async function loadTickets(): Promise<TicketDraft[]> {
  if (!supabase) throw new Error('Supabase indisponível.')
  const tickets: TicketDraft[] = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from('last_mile_tickets').select('id,content,version,updated_at').order('id').range(offset, offset + 499)
    if (error) throw databaseError(error)
    if (!data) throw new Error('O servidor não retornou a lista de tickets.')
    tickets.push(...data.map(readTicket))
    if (data.length < 500) return tickets
  }
}

export async function saveTicket(draft: TicketDraft): Promise<TicketDraft> {
  if (!supabase) throw new Error('Supabase indisponível.')
  const content = ticketContent(draft)
  validateTicketContent(content)
  const result = draft.version
    ? await supabase.from('last_mile_tickets').update({ content }).eq('id', draft.id).eq('version', draft.version).select('id,content,version,updated_at').maybeSingle()
    : await supabase.from('last_mile_tickets').insert({ id: draft.id, content }).select('id,content,version,updated_at').single()
  if (result.error) throw databaseError(result.error)
  if (!result.data) throw new Error('O ticket foi alterado por outra pessoa ou seu acesso mudou. Atualize a lista e confira a versão salva; suas edições ainda estão nesta tela.')
  return readTicket(result.data)
}

export async function loadTicketHistory(id: string): Promise<TicketHistory[]> {
  if (!supabase) throw new Error('Supabase indisponível.')
  const { data, error } = await supabase.from('last_mile_ticket_history').select('version,changed_at,changed_by,content').eq('ticket_id', id).order('version', { ascending: false }).limit(50)
  if (error) throw databaseError(error)
  if (!data) throw new Error('O servidor não retornou o histórico.')
  return data.map(row => ({ ...row, content: readTicketContent(row.content) }))
}
