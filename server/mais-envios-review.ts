import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { VercelResponse } from '@vercel/node'
import { configuredMailer, MailError, mailFailureMessage, type ClosingMail } from './closing-mail.js'
import { createCnabInter } from '../src/cnabInter.js'
import { beneficiaryIssue, loadSmartCnab, smartCnabPayments, type CnabRow } from '../src/maisEnviosCnab.js'
import { maisEnviosSmartKey, maisEnviosSummaries, type MaisEnviosClosing } from '../src/maisEnviosClosing.js'
import { createMaisEnviosPdf, maisEnviosMoney } from '../src/maisEnviosReport.js'
import { isMaisEnviosEmail, mailReviewRecipient } from '../src/maisEnviosRecipients.js'

export function reviewCnab(rows: CnabRow[], generatedAt = new Date()) {
  if (!rows.length) throw new MailError(400, 'Nenhuma Smart a pagar neste fechamento.')
  const missing = rows.map(row => Boolean(beneficiaryIssue(row.beneficiary)))
  const date = generatedAt.toISOString().slice(0, 10)
  const payments = rows.map((row, index) => {
    if (!Number.isSafeInteger(row.cents) || row.cents <= 0) throw new MailError(400, 'Valor invalido na previa CNAB.')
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

export async function sendMaisEnviosReview(admin: SupabaseClient, actor: string, closing: MaisEnviosClosing, res: VercelResponse, options: { sampleSmart?: string; reviewerId?: string } = {}) {
  let recipient = mailReviewRecipient
  if (options.reviewerId) {
    const reviewer = await admin.from('user_profiles').select('email,role,is_active').eq('id', options.reviewerId).maybeSingle()
    if (reviewer.error) throw new MailError(503, 'Nao foi possivel conferir o administrador destinatario.')
    if (reviewer.data?.role !== 'admin' || reviewer.data.is_active !== true || typeof reviewer.data.email !== 'string' || !isMaisEnviosEmail(reviewer.data.email.trim())) throw new MailError(403, 'O destinatario da revisao deve ser um administrador ativo com e-mail valido no cadastro.')
    recipient = reviewer.data.email.trim()
  }
  if (options.sampleSmart) {
    const smartKey = maisEnviosSmartKey(options.sampleSmart)
    const rows = closing.rows.filter(row => maisEnviosSmartKey(row.smart) === smartKey)
    if (!rows.length) throw new MailError(400, 'Smart da amostra nao encontrada no fechamento salvo.')
    closing = { ...closing, rows, contacts: closing.contacts.filter(contact => maisEnviosSmartKey(contact.smart) === smartKey) }
  }
  const restricted = process.env.MAIL_TEST_RECIPIENT?.trim().toLowerCase()
  if (restricted && restricted !== recipient.toLowerCase()) throw new MailError(403, 'O destinatario de revisao difere do destinatario de teste autorizado no servidor.')
  let rows: CnabRow[]
  try { rows = await loadSmartCnab(admin, closing) }
  catch { throw new MailError(503, 'Nao foi possivel conferir os cadastros Pix. Nenhum documento foi enviado.') }
  const summaries = maisEnviosSummaries(closing.rows, closing.period)
  const draft = Buffer.from(reviewCnab(rows), 'utf8')
  const files = summaries.map((summary, index) => ({
    name: `fechamento-mais-envios-${index + 1}.pdf`,
    content: Buffer.from(createMaisEnviosPdf(closing, summary.smart, true).output('arraybuffer')),
    contentType: 'application/pdf' as const,
  }))
  if (!files.length) throw new MailError(400, 'Fechamento sem documentos.')
  if (files.reduce((sum, file) => sum + file.content.length, draft.length) > 2_000_000) throw new MailError(413, 'Os documentos excedem 2 MB. Baixe os PDFs e encaminhe manualmente.')
  const subject = `MOVIDOS - ${options.sampleSmart ? 'AMOSTRA REAL' : 'Revisao'} Mais Envios - ${closing.period.replace(/[\r\n]/g, ' ')}`.slice(0, 200)
  const missing = rows.filter(row => beneficiaryIssue(row.beneficiary))
  const body = [
    `Seguem os ${files.length} PDFs reais ${options.sampleSmart ? 'da Smart selecionada' : ''} do fechamento ${closing.period} e o rascunho CNAB para conferencia.`,
    `O rascunho inclui ${rows.length} Smarts a pagar, total ${maisEnviosMoney(rows.reduce((sum, row) => sum + row.cents, 0))}.`,
    'NAO IMPORTAR O RASCUNHO NO BANCO. Ele tem aviso fora do layout bancario, datas em branco e nao autoriza pagamento.',
    `${missing.length} beneficiario(s) pendente(s). Os respectivos campos ficaram em branco, sem excluir valores ou inventar Pix.`,
    ...missing.map(row => `- ${row.smart}: ${beneficiaryIssue(row.beneficiary)} (${row.source})`),
    'Envio somente para revisao administrativa. Nenhum destinatario das Smarts foi alterado e nenhum envio a cliente foi registrado.',
  ].join('\n\n')
  const mail: ClosingMail = {
    to: recipient, subject, body, attachmentName: files[0].name, pdf: files[0].content,
    additionalAttachments: [...files.slice(1), { name: 'RASCUNHO_CNAB_NAO_IMPORTAR_NO_BANCO.txt', content: draft, contentType: 'text/plain' }],
  }
  const send = configuredMailer()
  const deliveryKey = createHash('sha256').update(JSON.stringify(['mais-envios-review-v1', closing.id, recipient.toLowerCase(), closing.rows, rows])).digest('hex')
  const reserved = await admin.from('email_logs').insert({
    delivery_key: deliveryKey, recipient_email: mail.to, subject, attachment_name: mail.attachmentName,
    drop_name_snapshot: 'REVISAO MAIS ENVIOS', status: 'enviando', created_by: actor,
  }).select('id').single()
  if (reserved.error) {
    if (reserved.error.code !== '23505') throw new MailError(503, 'Nao foi possivel registrar a revisao. Nenhum e-mail foi disparado.')
    const previous = await admin.from('email_logs').select('status').eq('delivery_key', deliveryKey).maybeSingle()
    if (previous.error || !previous.data) throw new MailError(503, 'Nao foi possivel conferir a revisao anterior. Nao reenvie.')
    if (previous.data.status === 'aceito') return res.status(200).json({ status: 'aceito', duplicate: true, recipient: mail.to })
    throw new MailError(409, 'Revisao em andamento ou sem confirmacao. Confira a caixa remetente antes de qualquer reenvio.')
  }
  try { await send(mail) }
  catch (error) {
    const message = `${mailFailureMessage(error)} Confira a caixa remetente. Nao houve reenvio automatico.`
    await admin.from('email_logs').update({ status: 'incerto', error_message: message }).eq('id', reserved.data.id)
    return res.status(502).json({ status: 'incerto', error: message })
  }
  const finished = await admin.from('email_logs').update({ status: 'aceito', sent_at: new Date().toISOString(), error_message: null }).eq('id', reserved.data.id)
  if (finished.error) return res.status(202).json({ status: 'incerto', error: 'O provedor aceitou a revisao, mas o registro final falhou. Nao reenvie; confira a caixa remetente.' })
  return res.status(200).json({ status: 'aceito', duplicate: false, recipient: mail.to, pdfs: files.length, pending: missing.length })
}
