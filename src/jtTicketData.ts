export const ticketFields = [
  ['remessa', 'Remessa'], ['situacao', 'Situação'], ['registro', 'Data de registro'],
  ['vencimento', 'Data de vencimento'],
  ['tipo', 'Tipo de ticket'], ['motorista', 'Motorista'], ['cliente', 'Nome do cliente (opcional)'],
  ['telCliente', 'Tel cliente'], ['endereco', 'Endereço'], ['valor', 'Valor'],
  ['reclamacao', 'Reclamação do cliente'], ['bipagem', 'Tipo de bipagem'],
  ['ultimaBipagem', 'Último tipo de bipagem'],
] as const
export type TicketKey = (typeof ticketFields)[number][0]
export type TicketValues = Record<TicketKey, string>
export type TicketDraft = {
  id: string; values: TicketValues; sources: string[]; warnings: string[]
  driverPhone?: string; notes?: string; customerMessage?: string; driverMessage?: string
  reviewed?: boolean; customerSent?: boolean; driverSent?: boolean
  version?: number; updatedAt?: string
}

export const emptyTicket = (): TicketValues => Object.fromEntries(ticketFields.map(([key]) => [key, ''])) as TicketValues

const patterns: Partial<Record<TicketKey, RegExp>> = {
  remessa: /^(?:n[uú]mero\s*(?:da\s*)?remessa|remessa|waybill|tracking)\s*[:：#-]?\s*(.*)/i,
  situacao: /^situa[çc][ãa]o\s*[:：-]?\s*(.*)/i,
  vencimento: /^(?:data\s*de\s*)?vencimento\s*[:：-]?\s*(.*)/i,
  registro: /^data\s*de\s*registro\s*[:：-]?\s*(.*)/i,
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
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  for (const [index, line] of lines.entries()) {
    for (const [key, pattern] of Object.entries(patterns) as [TicketKey, RegExp][]) {
      const match = line.match(pattern)
      if (match?.[1]?.trim() && !values[key]) values[key] = match[1].trim()
      else if (key === 'remessa' && match && !match[1].trim() && !values.remessa && /^(?:\d[ \t-]*){15}$/.test(lines[index + 1] ?? '')) values.remessa = lines[index + 1]
    }
  }
  const id = values.remessa.replace(/[ \t-]/g, '')
  values.remessa = /^\d{15}$/.test(id) && !/^(\d)\1{14}$/.test(id) ? id : ''
  const phone = values.telCliente.replace(/\D/g, '')
  if (phone.length < 10 || phone.length > 13) values.telCliente = ''
  return withTicketDeadline(values)
}

export function mergeTicket(drafts: TicketDraft[], incoming: TicketValues, source: string, incomingWarnings: string[] = []): TicketDraft[] {
  incoming = withTicketDeadline(incoming)
  const remessa = incoming.remessa
  const hash = ticketSourceHash(source)
  const sourceIndex = hash ? drafts.findIndex(item => item.sources.some(previous => ticketSourceHash(previous) === hash)) : -1
  const remessaIndex = remessa ? drafts.findIndex(item => item.values.remessa === remessa) : -1
  if (sourceIndex >= 0 && ((remessaIndex >= 0 && remessaIndex !== sourceIndex) || (remessa && drafts[sourceIndex].values.remessa && drafts[sourceIndex].values.remessa !== remessa)))
    throw new Error('A imagem e a remessa apontam para tickets diferentes. Confira os registros antes de reler; nenhum registro foi sobrescrito.')
  const index = remessaIndex >= 0 ? remessaIndex : sourceIndex
  if (index < 0) return [...drafts, withTicketDriverPhone({ id: crypto.randomUUID(), values: incoming, sources: [source], warnings: [...new Set([...incomingWarnings, ...(remessa ? [] : ['Remessa não identificada: preencha manualmente e confira duplicatas.'])])] })]
  const previous = drafts[index]
  const values = { ...previous.values }
  const warnings = [...new Set([...previous.warnings, ...incomingWarnings])]
  for (const [key, label] of ticketFields) {
    if (key === 'vencimento') continue
    if (!values[key]) values[key] = incoming[key]
    else if (incoming[key] && values[key].toLocaleLowerCase() !== incoming[key].toLocaleLowerCase() && key !== 'remessa') {
      const warning = `${label}: valores diferentes nos prints; o primeiro foi preservado. Confira manualmente.`
      if (!warnings.includes(warning)) warnings.push(warning)
    }
  }
  return drafts.map((item, position) => position === index ? withTicketDriverPhone({ ...item, values: withTicketDeadline(values), sources: [...new Set([...item.sources, source])], warnings }, incoming.ultimaBipagem || values.ultimaBipagem) : item)
}

export function mergeDuplicateDrafts(drafts: TicketDraft[], duplicateId: string): TicketDraft[] {
  const duplicate = drafts.find(item => item.id === duplicateId)
  const original = drafts.find(item => item.id !== duplicateId && item.values.remessa && item.values.remessa === duplicate?.values.remessa)
  if (!duplicate || !original) throw new Error('Selecione dois rascunhos da mesma remessa para unificar.')
  const values = { ...original.values }
  const warnings = [...new Set([...original.warnings, ...duplicate.warnings])]
  if (original.driverPhone && duplicate.driverPhone && recipientPhone(original.driverPhone) !== recipientPhone(duplicate.driverPhone)) warnings.push('Telefone do motorista: valores diferentes nos rascunhos; o primeiro foi preservado. Confira manualmente.')
  for (const [key, label] of ticketFields) {
    if (key === 'vencimento') continue
    if (!values[key]) values[key] = duplicate.values[key]
    else if (duplicate.values[key] && values[key].toLocaleLowerCase() !== duplicate.values[key].toLocaleLowerCase()) {
      warnings.push(`${label}: valores diferentes nos rascunhos; o primeiro foi preservado. Confira manualmente.`)
    }
  }
  return drafts.filter(item => item.id !== duplicateId).map(item => item.id === original.id
    ? withTicketDriverPhone({ ...item, values: withTicketDeadline(values), driverPhone: original.driverPhone || duplicate.driverPhone, sources: [...new Set([...item.sources, ...duplicate.sources])], warnings: [...new Set(warnings)] })
    : item)
}

function dueDate(value: string): number | null {
  const match = value.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/) ?? value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/)
  if (!match) return null
  const iso = value.includes('-')
  const year = Number(match[iso ? 1 : 3]), month = Number(match[2]), day = Number(match[iso ? 3 : 1])
  const hour = Number(match[4] ?? 0), minute = Number(match[5] ?? 0), second = Number(match[6] ?? 0)
  if (hour > 23 || minute > 59 || second > 59) return null
  const date = Date.UTC(year, month - 1, day, hour, minute, second)
  const verified = new Date(date)
  return verified.getUTCFullYear() === year && verified.getUTCMonth() === month - 1 && verified.getUTCDate() === day ? date : null
}

export function ticketDeadline(registro: string): string {
  if (!/[ T]\d{2}:\d{2}/.test(registro)) return ''
  const registered = dueDate(registro)
  if (registered === null) return ''
  const date = new Date(registered + 22 * 60 * 60 * 1000)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`
}

export const withTicketDeadline = (values: TicketValues): TicketValues => ({ ...values, vencimento: ticketDeadline(values.registro) })
export const ticketSourceHash = (source: string): string | undefined => source.match(/ · SHA256:([a-f0-9]{64})$/)?.[1]
export const ticketStatuses = ['Pendente', 'Aguardando motorista ou cliente', 'Aguardando resposta do cliente', 'Aguardando retorno do motorista', 'Resolvido'] as const
const statusKey = (status: string) => status.trim().toLocaleLowerCase('pt-BR') || 'pendente'

export function filterTickets(drafts: TicketDraft[], status: string): TicketDraft[] {
  return orderTickets(drafts).filter(item => status === 'all' || (status === 'open'
    ? statusKey(item.values.situacao) !== 'resolvido'
    : statusKey(item.values.situacao) === statusKey(status)))
}

export function orderTickets(drafts: TicketDraft[]): TicketDraft[] {
  return drafts.map((draft, index) => ({ draft, index })).sort((a, b) => {
    const aResolved = statusKey(a.draft.values.situacao) === 'resolvido'
    const bResolved = statusKey(b.draft.values.situacao) === 'resolvido'
    if (aResolved !== bResolved) return aResolved ? 1 : -1
    const aDate = dueDate(ticketDeadline(a.draft.values.registro) || a.draft.values.vencimento), bDate = dueDate(ticketDeadline(b.draft.values.registro) || b.draft.values.vencimento)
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
  return /^[1-9]\d[1-9]\d{7,8}$/.test(local) ? `55${local}` : null
}

export function ticketDriverPhoneSpan(text: string): { start: number; end: number; raw: string } | null {
  const contacts = [...text.matchAll(/\bentregador\s*(?:[ée]\s*)?:?\s*[\[(]\s*[a-z\d.\s()-]{1,40}?-\s*F\s+[\p{L}\s.'’-]{2,120}?\s*(?:\/|\[|\()\s*([+\dOIlSBZ\s().-]{10,30})[\])]/giu)]
  if (contacts.length !== 1) return null
  const match = contacts[0], raw = match[1]
  const start = match.index + match[0].lastIndexOf(raw)
  return { start, end: start + raw.length, raw }
}

export function ticketDriverPhone(text: string): string {
  const contact = ticketDriverPhoneSpan(text)
  return contact && !/[^+\d\s().-]/.test(contact.raw) ? recipientPhone(contact.raw) ?? '' : ''
}

export function withTicketDriverPhone(draft: TicketDraft, latestScan = draft.values.ultimaBipagem): TicketDraft {
  const detected = ticketDriverPhone(latestScan)
  if (!detected) return draft
  if (draft.driverPhone?.trim()) {
    if (recipientPhone(draft.driverPhone) === detected) return draft
    return { ...draft, warnings: [...new Set([...draft.warnings, 'Telefone do motorista: o número da última bipagem difere do informado; o telefone existente foi preservado. Confira manualmente.'])] }
  }
  return {
    ...draft, driverPhone: detected, reviewed: false, driverSent: false,
    warnings: [...new Set([...draft.warnings, 'Telefone do motorista identificado na última bipagem. Confira o número antes de salvar e enviar.'])],
  }
}

export const withoutTicketDatePlaceholder = (message: string): string => message.replace(/,\s*na data de \[data da ocorrência\],/g, '')

export const ticketMessageOptions = [
  ['initial', 'Atendimento ao cliente · cliente ativo ou ticket TikTok'],
  ['satisfaction', 'Pesquisa de satisfação do cliente'],
  ['address', 'Endereço incompleto'], ['no-number', 'Ausência de número'],
  ['wrong-address', 'Endereço incorreto'], ['imprecise-address', 'Endereço impreciso'],
  ['exact-location', 'Impossibilidade de localizar o local exato'],
  ['damaged', 'Pacote avariado'], ['absent', 'Ausência do destinatário'],
  ['address-not-found', 'Impossibilidade de localizar no endereço informado'],
  ['inaccessible', 'Impossibilidade de acessar o endereço informado'],
  ['out-for-delivery', 'Pacote em rota'], ['lost', 'Confirmação de extravio'],
  ['refused', 'Recusa do pedido'], ['sorting-error', 'Erro de triagem'],
] as const
export type TicketMessageOption = (typeof ticketMessageOptions)[number][0]

export type TicketTemplateKey = TicketMessageOption | 'driver'
export type TicketTemplates = Partial<Record<TicketTemplateKey, string>>

export function defaultTicketTemplate(option: TicketTemplateKey): string {
  if (option === 'driver') return 'Olá{{saudacao_motorista}}! Precisamos verificar o ticket da remessa {{remessa}}.\n{{detalhes_ticket}}\nConfira a entrega e retorne com as informações e o comprovante disponível para tratarmos a ocorrência.'
  const id = '{{remessa}}'
  const greeting = '{{saudacao_cliente}}'
  const signature = 'Atenciosamente,\nEquipe de Atendimento ao Cliente – J&T Express'
  const addressMessage = (finding: string, request: string) => `${greeting}\nObrigado(a) por entrar em contato conosco.\nApós verificação, o pacote com número de rastreamento ${id} ${finding}.\nDessa forma, solicitamos, por gentileza, ${request}, para que possamos realizar uma nova tentativa de entrega.\n${signature}`
  const customerRequest: Record<TicketMessageOption, string> = {
    initial: `Olá, tudo bem?\n\nMeu nome é Talita, representante da transportadora J&T Express.\nVerificamos que você abriu uma reclamação referente ao pedido ${id}, realizado no TikTok Shop.\nPara que possamos auxiliar, escolha uma das opções abaixo e responda apenas com o n°:\n\n1- Recebi o produto.\n2- Recebi o produto, corretamente lacrado e embalado.\n3- Não recebi o produto.\n4- Recebi o produto com itens faltantes.\n5- Recebi o produto, porém com a embalagem externa em más condições.\n6- Recebi o produto diferente do que comprei.\n7- Recebi o produto com defeito.`,
    satisfaction: 'Olá! 😊\nFoi um prazer atendê-lo(a)!\nSe possível, deixe sua avaliação sobre o nosso atendimento no TikTok. Seu feedback faz toda a diferença para nossa equipe. 💙\nObrigado por escolher a J&T Express!',
    address: addressMessage('possui endereço incompleto', 'a confirmação do endereço completo, incluindo complemento, CEP e ponto de referência'),
    'no-number': addressMessage('não possui número no endereço informado', 'a confirmação do número correto do endereço, incluindo CEP e ponto de referência'),
    'wrong-address': addressMessage('possui divergências no endereço informado', 'a confirmação do endereço correto, incluindo CEP e ponto de referência'),
    'imprecise-address': addressMessage('possui endereço impreciso, impossibilitando a localização exata do destinatário', 'a confirmação do endereço completo, incluindo CEP e ponto de referência'),
    'exact-location': addressMessage('não teve o endereço exato informado localizado', 'a confirmação do endereço completo, incluindo CEP e ponto de referência'),
    damaged: `${greeting}\nObrigado(a) por entrar em contato conosco.\nApós verificação, o pacote com número de rastreamento ${id} apresentou avaria identificada durante o processo de entrega.\nDessa forma, realizamos contato com o cliente para confirmação sobre o aceite do recebimento do pacote nas condições atuais.\n${signature}`,
    absent: addressMessage('não foi entregue devido à ausência do destinatário no momento da tentativa de entrega', 'a confirmação do melhor horário para recebimento'),
    'address-not-found': `${greeting},\nObrigado(a) pelo seu contato.\nInformamos que o pacote de número de rastreamento ${id} não foi entregue, pois não foi possível localizar o endereço informado no momento da tentativa.\nPedimos, por gentileza, que confirme os dados do endereço e compartilhe informações complementares que possam auxiliar a equipe responsável na próxima tentativa de entrega.\n${signature}`,
    inaccessible: `${greeting},\nObrigado(a) pelo seu contato.\nInformamos que o pacote de número de rastreamento ${id} não foi entregue, pois não foi possível acessar o endereço informado no momento da tentativa.\nPedimos, por gentileza, que compartilhe informações complementares que possam auxiliar a equipe responsável na próxima tentativa de entrega.\n${signature}`,
    'out-for-delivery': `Olá! 📦\nTemos uma ótima notícia: seu pacote ${id} já está em rota de entrega e deve chegar ao seu endereço em breve!\nPor favor, certifique-se de que haverá alguém disponível para receber.\n\n${signature}`,
    lost: `Bom dia, tudo bem?\n\nMeu nome é Talita e sou representante da J&T Express Brasil.\n\nPedimos sinceras desculpas pelo transtorno. Após análise do caso, identificamos que o seu pedido ${id} foi extraviado durante o processo logístico, impossibilitando a conclusão da entrega.\nPara dar continuidade ao atendimento, orientamos que entre em contato com a loja responsável pela compra para verificar as opções disponíveis.\n\nAgradecemos pela compreensão e permanecemos à disposição.\n\n${signature}`,
    refused: `Bom dia, tudo bem?\n\nMeu nome é Talita e sou representante da transportadora J&T Express.\n\nEstamos entrando em contato referente ao seu pedido de rastreamento nº ${id}.\n\nNosso entregador registrou que a encomenda foi recusada no momento da entrega. Para que possamos dar andamento ao seu atendimento, poderia, por gentileza, confirmar se a recusa foi realmente realizada por você ou por algum responsável no endereço?\n\nResponda, por favor, com uma das opções abaixo:\n\n1 - Sim, a encomenda foi recusada por mim ou por um responsável no endereço.\n2 - Não, a encomenda não foi recusada e gostaria de receber o pedido.\n\nFicamos no aguardo do seu retorno para prosseguirmos com a tratativa.\n\n${signature}`,
    'sorting-error': `${greeting},\nObrigado(a) pelo seu contato.\n\nInformamos que o pacote de número de rastreamento ${id} apresentou uma divergência durante o processo de triagem operacional, ocasionando um atraso temporário em seu encaminhamento.\nEsclarecemos que a situação já foi identificada e o objeto está sendo tratado pela equipe responsável para regularização do fluxo logístico. O prazo estimado para que o pedido retorne ao fluxo normal de transporte é de até 7 dias corridos.\n\nLamentamos os transtornos causados e permanecemos à disposição para quaisquer esclarecimentos adicionais.\n\n${signature}`,
  }
  return customerRequest[option].replace('Meu nome é Talita', 'Aqui é {{atendente}}')
}

export function renderTicketTemplate(body: string, values: TicketValues, attendant = ''): string {
  const tokens: Record<string, string> = {
    remessa: values.remessa.trim(),
    cliente: values.cliente.trim(),
    motorista: values.motorista.trim(),
    atendente: attendant.trim() || 'a equipe de atendimento',
    saudacao_cliente: `Caro Cliente${values.cliente.trim() ? ` ${values.cliente.trim()}` : ''}`,
    saudacao_motorista: values.motorista ? `, ${values.motorista}` : '',
    detalhes_ticket: [
      `Situação: ${values.situacao || 'a confirmar'}`,
      ...[['Vencimento', values.vencimento], ['Tipo', values.tipo], ['Cliente', values.cliente],
        ['Telefone do cliente', values.telCliente], ['Endereço', values.endereco], ['Valor', values.valor || 'Não informado'],
        ['Reclamação', values.reclamacao], ['Bipagem', values.bipagem], ['Último registro', values.ultimaBipagem]]
        .filter(([, value]) => value.trim()).map(([label, value]) => `${label}: ${value}`),
    ].join('\n'),
  }
  return body.replace(/Meu nome é Talita(?=[, ]|$)/gi, 'Aqui é {{atendente}}')
    .replace(/\{\{(\w+)\}\}/g, (placeholder, name: string) => Object.hasOwn(tokens, name) ? tokens[name] : placeholder)
}

export function ticketMessages(values: TicketValues, option: TicketMessageOption = 'initial', templates: TicketTemplates = {}, attendant = ''): { driver: string; customer: string } {
  return {
    driver: renderTicketTemplate(templates.driver ?? defaultTicketTemplate('driver'), values, attendant),
    customer: renderTicketTemplate(templates[option] ?? defaultTicketTemplate(option), values, attendant),
  }
}
