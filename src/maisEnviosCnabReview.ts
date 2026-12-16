import { createCnabInter } from './cnabInter.js'
import { beneficiaryIssue, smartCnabPayments, type CnabRow } from './maisEnviosCnab.js'
import { maisEnviosMoney } from './maisEnviosReport.js'

export function reviewCnab(rows: CnabRow[], generatedAt = new Date()) {
  if (!rows.length) throw new Error('Nenhuma Smart a pagar neste fechamento.')
  const missing = rows.map(row => Boolean(beneficiaryIssue(row.beneficiary)))
  const date = generatedAt.toISOString().slice(0, 10)
  const payments = rows.map((row, index) => {
    if (!Number.isSafeInteger(row.cents) || row.cents <= 0) throw new Error('Valor invalido na previa CNAB.')
    return missing[index]
      ? { drop: row.smart, responsible: '', value: row.cents / 100, pix: '', pixHolderName: '', paymentDate: date, document: '' }
      : smartCnabPayments([row], date)[0]
  })
  const records = createCnabInter(payments, generatedAt).split('\r\n').slice(0, -1)
  for (let index = 0; index < rows.length; index++) {
    const a = 2 + index * 2, b = a + 1
    // A review is never a scheduled payment; missing beneficiary fields stay blank.
    records[a] = records[a].slice(0, 93) + ' '.repeat(8) + records[a].slice(101)
    if (missing[index]) records[b] = records[b].slice(0, 14) + ' '.repeat(18) + records[b].slice(32, 127) + ' '.repeat(99) + records[b].slice(226)
  }
  return [
    'RASCUNHO CNAB - NAO IMPORTAR NO BANCO - SEM AUTORIZACAO DE PAGAMENTO',
    'Datas de pagamento em branco. Beneficiarios pendentes em branco. Nenhuma Smart a pagar foi excluida.',
    ...rows.map(row => `${row.smart.replace(/[\r\n]/g, ' ')} | ${maisEnviosMoney(row.cents)} | ${beneficiaryIssue(row.beneficiary) || 'Dados cadastrados; conferir'}`),
    '--- REGISTROS PARA CONFERENCIA; ISTO NAO E UMA REMESSA BANCARIA ---',
    ...records, '',
  ].join('\r\n')
}
