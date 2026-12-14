import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'

const code = buildSync({ entryPoints: ['src/jtTicketData.ts'], bundle: true, platform: 'node', format: 'esm', write: false }).outputFiles[0].text
const { extractTicket, mergeTicket, mergeDuplicateDrafts, orderTickets, filterTickets, doubleCheckRemessas, emptyTicket, ticketMessages, ticketMessageOptions, ticketDeadline, ticketSourceHash, ticketDriverPhone, withTicketDriverPhone, withoutTicketDatePlaceholder, recipientPhone, classifyTicket } =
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
  assert.match(messages.driver, /Cliente: Cliente Sintético/)
  assert.match(messages.driver, /Endereço: Rua Sintética, 1/)
  assert.match(messages.driver, /Reclamação: Avaria/)
  assert.match(messages.customer, /Aqui é a equipe de atendimento/)
  assert.match(messages.customer, /pedido 123456789012345, realizado no TikTok Shop/)
  assert.equal(messages.customer.split('\n').filter(line => /^[1-7]- /.test(line)).length, 7)
  assert.match(ticketMessages(values, 'address').customer, /Caro Cliente Cliente Sintético/)
  assert.match(ticketMessages(emptyTicket(), 'address').customer, /^Caro Cliente\n/)
  assert.match(messages.driver, /Valor: Não informado/)
  assert.deepEqual(classifyTicket(values), ['Possível avaria'])
  assert.equal(recipientPhone('(11) 99999-1234'), '5511999991234')
  assert.equal(recipientPhone('55 11 99999-1234'), '5511999991234')
  assert.equal(recipientPhone('(11) 3333-1234'), '551133331234')
  assert.equal(recipientPhone('119999912345'), null)
  assert.equal(recipientPhone('12345'), null)
})

test('uses all supplied customer scripts with the order number and no date requirement', () => {
  const values = { ...emptyTicket(), remessa: '123456789012345', registro: '09/12/2026 15:24:28' }
  const expected = {
    satisfaction: /avaliação sobre o nosso atendimento no TikTok/,
    address: /endereço incompleto/,
    'no-number': /não possui número/,
    'wrong-address': /divergências no endereço/,
    'imprecise-address': /endereço impreciso/,
    'exact-location': /endereço exato informado/,
    damaged: /aceite do recebimento do pacote nas condições atuais/,
    absent: /confirmação do melhor horário/,
    'address-not-found': /não foi possível localizar o endereço informado/,
    inaccessible: /não foi possível acessar o endereço informado/,
    'out-for-delivery': /já está em rota de entrega/,
    lost: /foi extraviado.*processo logístico/,
    refused: /2 - Não, a encomenda não foi recusada/,
    'sorting-error': /até 7 dias corridos/,
  }
  for (const [option] of ticketMessageOptions) {
    const text = ticketMessages(values, option).customer
    assert.ok(!text.includes('undefined'))
    assert.ok(!text.includes('(nome do cliente)'))
    assert.doesNotMatch(text, /\[data da ocorrência\]|na data de|09\/12\/2026/)
    if (expected[option]) assert.match(text, expected[option], option)
    if (option !== 'satisfaction') assert.ok(text.includes(values.remessa), option)
  }
  assert.equal(withoutTicketDatePlaceholder('O pacote 123, na data de [data da ocorrência], não foi entregue.'), 'O pacote 123 não foi entregue.')
  const custom = 'Contato manual na data de 09/12/2026 conforme combinado'
  assert.equal(withoutTicketDatePlaceholder(custom), custom)
})

test('locates only the phone belonging to the labeled delivery driver, not driver IDs, customers or scanners', () => {
  for (const contact of [
    'O entregador é [11900001111-F ANA TESTE[11988884321]]',
    'O entregador e (123456-F ANA\nTESTE/11988884321)',
    "O entregador é [123456-F JOÃO D'ÁVILA(+55 (11) 98888-4321)]",
  ]) assert.equal(ticketDriverPhone(`Cliente: 11999991234. ${contact} escaneador [777-F OUTRA PESSOA[11977771234]]`), '5511988884321')
  for (const missing of [
    'TEL do cliente: 11999991234',
    'Escaneador [123456-F ANA TESTE[11988884321]]',
    'O entregador é [11900001111-F ANA TESTE]',
    'O entregador é [123456-F ANA TESTE[119****4321]]',
    'O entregador é [123456-F ANA TESTE[ll988884321]]',
    'O entregador é [123456-F ANA TESTE[11988884321',
    'O entregador é [123456-F ANA TESTE[11988884321]] e o entregador é [123457-F OUTRO NOME[11977771234]]',
  ]) assert.equal(ticketDriverPhone(missing), '', missing)
})

test('autofills the driver phone during import and unification but preserves manual numbers and requires review', () => {
  const values = { ...emptyTicket(), remessa: '123456789012345', telCliente: '11999991234', ultimaBipagem: 'O entregador é [123456-F ANA TESTE[11988884321]]' }
  const imported = mergeTicket([], values, 'a.png')[0]
  assert.equal(imported.driverPhone, '5511988884321')
  assert.equal(imported.values.telCliente, '11999991234')
  const legacy = withTicketDriverPhone({ ...imported, driverPhone: '', reviewed: true, driverSent: true })
  assert.equal(legacy.driverPhone, '5511988884321')
  assert.equal(legacy.reviewed, false)
  assert.equal(legacy.driverSent, false)
  const manual = withTicketDriverPhone({ ...imported, driverPhone: '(11) 97777-1234', reviewed: true })
  assert.equal(manual.driverPhone, '(11) 97777-1234')
  assert.match(manual.warnings.join(' '), /telefone existente foi preservado/)
  const drafts = mergeTicket([ { ...imported, driverPhone: '', values: { ...values, ultimaBipagem: '' } } ], { ...emptyTicket() }, 'b.png')
  drafts[1].values.remessa = values.remessa
  drafts[1].driverPhone = '(11) 98888-4321'
  assert.equal(mergeDuplicateDrafts(drafts, drafts[1].id)[0].driverPhone, '(11) 98888-4321')
})

test('rereading an image fills a missing driver phone without duplicating tickets or replacing saved scan text', () => {
  const source = `same.png · SHA256:${'a'.repeat(64)}`
  const original = { ...emptyTicket(), remessa: '123456789012345', ultimaBipagem: 'O entregador é [123456-F ANA TESTE[11988BB4321]]' }
  const drafts = mergeTicket([], original, source)
  const corrected = { ...original, ultimaBipagem: 'O entregador é [123456-F ANA TESTE[11988884321]]' }
  const result = mergeTicket(drafts, corrected, source)
  assert.equal(result.length, 1)
  assert.equal(result[0].id, drafts[0].id)
  assert.equal(result[0].driverPhone, '5511988884321')
  assert.equal(result[0].values.ultimaBipagem, original.ultimaBipagem)
  const unknown = mergeTicket([], emptyTicket(), source)
  assert.equal(mergeTicket(unknown, emptyTicket(), source).length, 1)
  assert.throws(() => mergeTicket(drafts, { ...corrected, remessa: '000000000000006' }, source), /tickets diferentes/)
  const distinct = mergeTicket(unknown, corrected, 'other.png')
  assert.throws(() => mergeTicket(distinct, corrected, source), /tickets diferentes/)
})
test('derives exactly 22 hours from complete registration across month/year/leap boundaries and rejects uncertain dates', () => {
  for (const [registro, expected] of [
    ['09/12/2026 15:24:28', '10/12/2026 13:24:28'],
    ['2026-12-31T23:59:59', '01/01/2027 21:59:59'],
    ['28/02/2028 03:20', '29/02/2028 01:20:00'],
    ['28/02/2026 03:20', '01/03/2026 01:20:00'],
  ]) assert.equal(ticketDeadline(registro), expected)
  for (const invalid of ['', '09/12/2026', '31/02/2026 12:00', '09/12/2026 25:00', '09/12/2026 12:60', 'incerto']) assert.equal(ticketDeadline(invalid), '')
  const extracted = extractTicket('Data de registro: 2026-12-09 15:24:28\nVencimento: 20/12/2026 12:00')
  assert.equal(extracted.vencimento, '10/12/2026 13:24:28')
  const first = mergeTicket([], { ...emptyTicket(), remessa: '123456789012345' }, 'a.png')
  const merged = mergeTicket(first, { ...emptyTicket(), remessa: '123456789012345', registro: '09/12/2026 15:24:28' }, 'b.png')
  assert.equal(merged[0].values.vencimento, '10/12/2026 13:24:28')
})

test('filters pending, waiting, all and open tickets while ordering by the derived urgent deadline', () => {
  const draft = (id, situacao, registro) => ({ id, values: { ...emptyTicket(), situacao, registro, vencimento: '01/01/2030' }, sources: [], warnings: [] })
  const rows = [
    draft('later', 'Pendente', '09/12/2026 15:24:28'),
    draft('waiting', 'Aguardando resposta do cliente', '08/12/2026 10:00'),
    draft('earlier', ' pendente ', '09/12/2026 10:00'),
    draft('closed', 'Resolvido', '07/12/2026 10:00'),
    { ...draft('unknown', '', ''), values: emptyTicket() },
  ]
  assert.deepEqual(filterTickets(rows, 'Pendente').map(row => row.id), ['earlier', 'later', 'unknown'])
  assert.deepEqual(filterTickets(rows, 'open').map(row => row.id), ['waiting', 'earlier', 'later', 'unknown'])
  assert.deepEqual(filterTickets(rows, 'all').map(row => row.id), ['waiting', 'earlier', 'later', 'unknown', 'closed'])
  assert.deepEqual(filterTickets(rows, 'Resolvido').map(row => row.id), ['closed'])
  assert.deepEqual(filterTickets(rows, 'Aguardando resposta do cliente').map(row => row.id), ['waiting'])
  assert.equal(ticketSourceHash(`renamed.png · SHA256:${'a'.repeat(64)}`), 'a'.repeat(64))
  assert.equal(ticketSourceHash('legacy.png · batch-1'), undefined)
})

test('orders real JMS deadlines including time without treating them as invalid dates', () => {
  const draft = (id, vencimento) => ({ id, values: { ...emptyTicket(), situacao: 'Pendente', vencimento }, sources: [], warnings: [] })
  assert.deepEqual(orderTickets([draft('b', '08/12/2026 18:26:00'), draft('a', '08/12/2026 18:12:17'), draft('bad', '08/12/2026 25:00')]).map(item => item.id), ['a', 'b', 'bad'])
})
