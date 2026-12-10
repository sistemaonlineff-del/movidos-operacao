import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSync } from 'esbuild'

const code = buildSync({ entryPoints: ['src/jtTicketLayout.ts'], bundle: true, platform: 'node', format: 'esm', write: false }).outputFiles[0].text
const { ticketRegions, extractTicketRegions, firstTableRow, driverPhoneBox } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
const line = (text, x, y) => text.split(' ').map(text => {
  const word = { text, confidence: 95, bbox: { x0: x, y0: y, x1: x + text.length * 15, y1: y + 40 } }
  x = word.bbox.x1 + 10
  return word
})
const reading = (key, text, inline = false, confidence = 95) => ({ region: { key, inline, box: { x0: 0, y0: 0, x1: 400, y1: 200 } }, text, confidence })

test('both JMS layouts use labeled columns and the recipient card, not adjacent sender or billing values', () => {
  for (const layout of ['tiktok', 'common']) {
    const plan = ticketRegions([
      line('Número da Remessa', 938, 602),
      line(layout === 'common' ? 'Objeto de chamada' : 'Canal do Ticket', 938, 752),
      line('Tipo de item problem', 938, 1076), line('Tipo de item problem', 1364, 1076),
      line('data de registro', layout === 'common' ? 938 : 1791, layout === 'common' ? 1764 : 1078),
      line('Nome do Cliente', 3126, 916), line('TEL de remessa', 3126, 1190),
      line('Valor de Indenização', 1791, 1439),
      line('Nome do destinatário', 2372, 1647), line('Endereço de destinatário', 2372, 1699),
      line('TEL de destinatário', 2372, 1813), line('Liquidação info', 3126, 1508),
      line('Valor Mercadoria', 3126, 1813),
      line('Descrição de item', 938, 2490),
    ], 4264, 2532)
    assert.equal(plan.layout, layout)
    const region = key => plan.regions.find(region => region.key === key)
    assert.ok(region('remessa').box.x1 < 1364, 'must not include the adjacent order number')
    assert.ok(region('tipo').box.x0 > 1300, 'use the detailed second type column')
    assert.ok(region('registro').box.y0 > (layout === 'common' ? 1790 : 1100))
    assert.equal(region('cliente'), undefined, 'customer name is optional and is no longer populated by OCR')
    assert.ok(region('telCliente').box.y0 > 1600, 'must not read the sender')
    assert.ok(region('endereco').box.x1 < 3126, 'must not include the billing card')
    assert.ok(region('valor').box.x0 > 3000, 'must not read indemnity')
    assert.equal(region('vencimento'), undefined)
    assert.equal(region('reclamacao'), undefined, 'cut-off complaint is manual')
  }
  assert.equal(ticketRegions([line('Pedido 987654321098765', 100, 100)], 4264, 2532, 'common').regions.length, 0)
})

test('extracts separate registration, recipient, value and driver fields without inventing missing text', () => {
  const result = extractTicketRegions([
    reading('remessa', '123456789012345'),
    reading('registro', '2026-12-09 15:24:28'),
    reading('cliente', 'Nome do destinatário Ana Teste', true),
    reading('telCliente', 'TEL de destinatário: (+55)11999990000', true),
    reading('endereco', 'Endereço de destinatário: Rua Teste\n100 Centro', true),
    reading('valor', 'Valor Mercadoria: 238.38', true),
    reading('reclamacao', 'User Note Empty'),
    reading('ultimaBipagem', 'O entregador é (00000000000-F ANA\nTESTE/11999990000) escaneador [OUTRA PESSOA]'),
  ], 'common')
  assert.equal(result.values.registro, '09/12/2026 15:24:28')
  assert.equal(result.values.vencimento, '10/12/2026 13:24:28')
  assert.equal(result.values.cliente, 'Ana Teste')
  assert.equal(result.values.telCliente, '5511999990000')
  assert.equal(result.values.endereco, 'Rua Teste 100 Centro')
  assert.equal(result.values.valor, '238,38')
  assert.equal(result.values.motorista, 'ANA TESTE')
  assert.equal(result.values.reclamacao, '')
  assert.match(result.warnings.join(' '), /Complete manualmente/)
  const invalid = extractTicketRegions([
    reading('remessa', '111111111111111'), reading('registro', '2026-02-31 15:00:00'),
    reading('telCliente', 'TEL de destinatário: A11999990000E', true),
    reading('valor', 'Frete total: 238.38', true),
  ], 'common')
  for (const key of ['remessa', 'registro', 'telCliente', 'valor']) assert.equal(invalid.values[key], '')
  assert.match(invalid.warnings.join(' '), /não foi lido com segurança/)
  assert.equal(extractTicketRegions([reading('tipo', 'Delsvered But Not Receny\ned', false, 50)], 'tiktok').values.tipo, 'Delivered But Not Received')
  const uncertain = extractTicketRegions([
    reading('endereco', 'Endereço de destinatário: Rua incerta 100', true, 84),
    reading('valor', ''),
  ], 'tiktok')
  assert.equal(uncertain.values.endereco, '')
  assert.equal(uncertain.values.valor, '')
  assert.match(uncertain.warnings.join(' '), /Endereço não foi lido com segurança/)
  assert.ok(!uncertain.warnings.some(warning => warning.startsWith('Valor não foi lido')))
})

test('first trajectory row excludes wrapped headers and subsequent scan rows', () => {
  const width = 500, height = 350
  const pixels = new Uint8ClampedArray(width * height * 4).fill(255)
  const band = (top, bottom) => {
    for (let y = top; y < bottom; y++) for (let x = 20; x < 480; x++) {
      const index = (y * width + x) * 4
      pixels[index] = pixels[index + 1] = pixels[index + 2] = 235
    }
  }
  band(0, 20); band(35, 60); band(200, 204); band(300, 304)
  assert.deepEqual(firstTableRow(pixels, width, { x0: 20, y0: 0, x1: 480, y1: height }), { y0: 60, y1: 200 })
  pixels.fill(255)
  assert.equal(firstTableRow(pixels, width, { x0: 20, y0: 0, x1: 480, y1: height }), null)
})

test('driver number crops exclude the ID, attached surname and brackets without guessing OCR letters', () => {
  const words = line('O entregador e [123456-F ANA TESTE/11966BB1234)]', 100, 200)
  for (const word of words) word.symbols = [...word.text].map((text, index) => ({
    text, bbox: { ...word.bbox, x0: word.bbox.x0 + index * 15, x1: word.bbox.x0 + (index + 1) * 15 },
  }))
  const attached = words.at(-1), start = attached.text.indexOf('11966BB1234')
  assert.deepEqual(driverPhoneBox(words), {
    x0: attached.bbox.x0 + start * 15, x1: attached.bbox.x0 + (start + 11) * 15, y0: 200, y1: 240,
  })
  assert.equal(driverPhoneBox(line('Escaneador [123456-F OUTRA PESSOA/11999990000]', 100, 200)), null)
})
