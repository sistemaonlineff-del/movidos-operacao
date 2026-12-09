import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'

const code = buildSync({ entryPoints: ['src/jtTicketData.ts'], bundle: true, platform: 'node', format: 'esm', write: false }).outputFiles[0].text
const { extractTicket, mergeTicket, mergeDuplicateDrafts, orderTickets, doubleCheckRemessas, emptyTicket, ticketMessages, recipientPhone, classifyTicket } =
  await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)

test('extracts a 15-digit remessa and distinct labeled values without confusing customer phone with name', () => {
  const first = extractTicket('Remessa: 12345 67890 12345\nSituação: Pendente\nTel Cliente: (11) 99999-1234\nNome do Cliente: Cliente Sintético\nÚltimo tipo de bipagem: Tentativa')
  assert.equal(first.remessa, '123456789012345')
  assert.equal(first.telCliente, '(11) 99999-1234')
  assert.equal(first.cliente, 'Cliente Sintético')
  assert.equal(first.ultimaBipagem, 'Tentativa')
  assert.equal(extractTicket('Remessa: 1234567890123456').remessa, '')
  assert.equal(extractTicket('Remessa: 111111111111111').remessa, '')
})

test('only accepts the labeled remessa, including sparse OCR with the value on the next line', () => {
  assert.equal(extractTicket('https://jms.invalid/987654321098765\nNúmero da Remessa:\n\n123456789012345\nBusca: 987654321098765').remessa, '123456789012345')
  assert.equal(extractTicket('Número da Remessa:\nNúmero do pedido: 987654321098765\n123456789012345').remessa, '')
  assert.equal(extractTicket('URL: 987654321098765\nBusca: 123456789012345').remessa, '')
  const draft = mergeTicket([], { ...emptyTicket(), remessa: '123456789012345' }, 'a.png', ['Conferir OCR'])
  assert.deepEqual(mergeTicket(draft, draft[0].values, 'b.png', ['Conferir OCR'])[0].warnings, ['Conferir OCR'])
})

test('groups two prints by remessa, preserves existing values and flags conflicts', () => {
  const first = extractTicket('Remessa: 123456789012345\nSituação: Pendente')
  const second = extractTicket('Remessa: 123456789012345\nSituação: Resolvido\nTipo de ticket: Avaria')
  const drafts = mergeTicket(mergeTicket([], first, 'a.png'), second, 'b.png')
  assert.equal(drafts.length, 1)
  assert.deepEqual(drafts[0].sources, ['a.png', 'b.png'])
  assert.equal(drafts[0].values.situacao, 'Pendente')
  assert.equal(drafts[0].values.tipo, 'Avaria')
  assert.match(drafts[0].warnings.join(' '), /Situação/)
  assert.equal(mergeTicket(drafts, extractTicket('Motorista: A'), 'sem-id.png').length, 2)
})

test('unifies corrected duplicate drafts without discarding prints or overwriting reviewed fields', () => {
  const first = mergeTicket([], { ...emptyTicket(), remessa: '123456789012345', situacao: 'Pendente' }, 'a.png')
  const second = mergeTicket(first, { ...emptyTicket(), cliente: 'Cliente Sintético', situacao: 'Resolvido' }, 'b.png')
  second[1].values.remessa = '123456789012345'
  const merged = mergeDuplicateDrafts(second, second[1].id)
  assert.equal(merged.length, 1)
  assert.deepEqual(merged[0].sources, ['a.png', 'b.png'])
  assert.equal(merged[0].values.situacao, 'Pendente')
  assert.equal(merged[0].values.cliente, 'Cliente Sintético')
  assert.match(merged[0].warnings.join(' '), /Situação/)
})

test('sorts pending oldest first and resolved newest first, leaving invalid dates last; double-check preserves IDs', () => {
  const draft = (id, situacao, vencimento) => ({ id, values: { ...emptyTicket(), remessa: id, situacao, vencimento }, sources: [], warnings: [] })
  const rows = [
    draft('000000000000001', 'Resolvido', '02/12/2026'),
    draft('000000000000002', 'Pendente', '2026-12-03'),
    draft('000000000000003', 'Pendente', '01/12/2026'),
    draft('000000000000004', 'Resolvido', '2026-12-04'),
    draft('000000000000005', 'Pendente', '31/02/2026'),
  ]
  assert.deepEqual(orderTickets(rows).map(row => row.id), [
    '000000000000003', '000000000000002', '000000000000005', '000000000000004', '000000000000001',
  ])
  assert.deepEqual(doubleCheckRemessas('000000000000003, 000000000000006\n000000000000003; 123', rows), {
    registered: ['000000000000003'], newRemessas: ['000000000000006'], invalid: ['123'],
  })
})

test('prepares distinct driver details and customer response templates using the selected remessa', () => {
  const values = { ...emptyTicket(), remessa: '123456789012345', cliente: 'Cliente Sintético', reclamacao: 'Avaria', endereco: 'Rua Sintética, 1' }
  const messages = ticketMessages(values)
  assert.match(messages.customer, /Cliente Sintético/)
  assert.match(messages.driver, /Cliente: Cliente Sintético/)
  assert.match(messages.driver, /Endereço: Rua Sintética, 1/)
  assert.match(messages.driver, /Reclamação: Avaria/)
  assert.match(messages.customer, /informe se o pedido já foi recebido/)
  assert.match(ticketMessages(values, 'resolved').customer, /confirmar se o problema foi resolvido/)
  assert.match(ticketMessages(values, 'not-received').customer, /portaria/)
  assert.deepEqual(classifyTicket(values), ['Possível avaria'])
  assert.equal(recipientPhone('(11) 99999-1234'), '5511999991234')
  assert.equal(recipientPhone('55 11 99999-1234'), '5511999991234')
  assert.equal(recipientPhone('(11) 3333-1234'), '551133331234')
  assert.equal(recipientPhone('119999912345'), null)
  assert.equal(recipientPhone('12345'), null)
})

test('orders real JMS deadlines including time without treating them as invalid dates', () => {
  const draft = (id, vencimento) => ({ id, values: { ...emptyTicket(), situacao: 'Pendente', vencimento }, sources: [], warnings: [] })
  assert.deepEqual(orderTickets([draft('b', '08/12/2026 18:26:00'), draft('a', '08/12/2026 18:12:17'), draft('bad', '08/12/2026 25:00')]).map(item => item.id), ['a', 'b', 'bad'])
})
