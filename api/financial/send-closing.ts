import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createHash } from 'node:crypto'
import { jsPDF } from 'jspdf'
import { configuredMailer, MailError, mailFailureMessage, verifyMailConnection, type ClosingMail } from '../../server/closing-mail.js'
import { buildDetails, financialPartner, key, type DataRow } from '../../src/financialData.js'
import { createClosingPdf } from '../../src/financialReport.js'
import { financialTable, type FinancialScope } from '../../src/financialScope.js'
import { screenAllowed } from '../../src/screenPermissions.js'
import lastMileHandler from '../../server/last-mile-closing-mail.js'
import { mailReviewRecipient as testRecipient } from '../../src/maisEnviosRecipients.js'

export const config = { maxDuration: 60 }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const emailAddress = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/

async function deliver(admin: SupabaseClient, res: VercelResponse, record: Record<string, unknown>, mail: ClosingMail, send: ReturnType<typeof configuredMailer>, offerTestRetry = false, scope: FinancialScope = 'imile') {
  const logTable = financialTable('email_logs', scope)
  const { data: log, error: reserveError } = await admin.from(logTable).insert(record).select('id').single()
  if (reserveError) {
    if (reserveError.code !== '23505') throw new MailError(503, 'Não foi possível registrar o envio. Nenhum e-mail foi disparado.')
    const { data: previous, error } = await admin.from(logTable).select('id,status,error_message').eq('delivery_key', record.delivery_key).maybeSingle()
    if (error || !previous) throw new MailError(503, 'Não foi possível conferir o envio anterior. Não repita o disparo.')
    if (previous.status === 'aceito') return res.status(200).json({ status: 'aceito', duplicate: true })
    return res.status(409).json({ status: 'incerto', error: previous.error_message || 'Há um envio em andamento ou sem confirmação. Confira a caixa remetente antes de repetir.', retryOf: offerTestRetry && previous.status === 'incerto' ? previous.id : undefined })
  }
  try {
    await send(mail)
  } catch (caught) {
    const message = `${mailFailureMessage(caught)} Confira a caixa remetente; não houve tentativa automática de reenvio.`
    await admin.from(logTable).update({ status: 'incerto', error_message: message }).eq('id', log.id)
    return res.status(502).json({ status: 'incerto', error: message, retryOf: offerTestRetry ? log.id : undefined })
  }
  const { error: finishError } = await admin.from(logTable).update({ status: 'aceito', sent_at: new Date().toISOString(), error_message: null }).eq('id', log.id)
  if (finishError) return res.status(202).json({ status: 'incerto', error: 'O provedor aceitou o e-mail, mas o registro final falhou. Não reenvie; confira a caixa remetente.' })
  return res.status(200).json({ status: 'aceito', duplicate: false })
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.query?.__lastMileClosing === '1') return lastMileHandler(req, res)
  res.setHeader('Cache-Control', 'no-store')
  if (!['GET', 'POST'].includes(req.method ?? '')) return res.status(405).json({ error: 'Método não permitido.' })
  try {
    const requestedScope = req.method === 'GET' ? req.query?.scope : req.body?.scope
    if (requestedScope != null && requestedScope !== 'imile' && requestedScope !== 'jt') throw new MailError(400, 'Fechamento inválido.')
    const scope: FinancialScope = requestedScope ?? 'imile'
    const table = (name: string) => financialTable(name, scope)
    const token = typeof req.headers.authorization === 'string' ? /^Bearer\s+(\S+)$/i.exec(req.headers.authorization)?.[1] : null
    if (!token) throw new MailError(401, 'Entre novamente no sistema.')
    const url = process.env.SUPABASE_URL
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !serviceKey) throw new MailError(503, 'O serviço de e-mail ainda não está configurado no servidor.')
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    const { data: auth, error: authError } = await admin.auth.getUser(token)
    if (authError || !auth.user) throw new MailError(401, 'Sessão inválida. Entre novamente no sistema.')
    const { data: profile, error: profileError } = await admin.from('user_profiles').select('role,is_active').eq('id', auth.user.id).maybeSingle()
    if (profileError) throw new MailError(503, 'Não foi possível conferir o acesso financeiro.')
    if (profile?.is_active !== true) throw new MailError(403, 'Usuário sem permissão de envio.')
    if (profile.role !== 'admin') {
      const { data: permission, error } = await admin.from('user_module_permissions').select('financeiro_manage,screen_access').eq('user_id', auth.user.id).maybeSingle()
      if (error) throw new MailError(503, 'Não foi possível conferir a permissão financeira.')
      if (permission?.financeiro_manage !== true) throw new MailError(403, 'É necessária permissão para gerenciar o financeiro.')
      const prefix = scope === 'jt' ? '/financeiro/jt' : '/financeiro'
      if (!screenAllowed(permission?.screen_access, `${prefix}/pagamento-detalhes`) && !screenAllowed(permission?.screen_access, `${prefix}/pagamento-total`)) throw new MailError(403, 'As telas de pagamento foram desabilitadas para esta conta.')
    }
    if (req.method === 'POST' && req.body?.mode === 'verify') {
      if (profile.role !== 'admin') throw new MailError(403, 'Somente administrador pode verificar a conexão de e-mail.')
      await verifyMailConnection()
      return res.status(200).json({ status: 'verified', message: 'Conexão e autenticação SMTP verificadas. Nenhum e-mail foi enviado. Isso não confirma a entrega da tentativa anterior nem libera seu reenvio.' })
    }
    const send = configuredMailer()
    const { error: schemaError } = await admin.from(table('email_logs')).select('delivery_key').limit(1)
    if (schemaError) throw new MailError(503, 'A atualização do banco para envio direto ainda não foi aplicada.')
    const restrictedRecipient = process.env.MAIL_TEST_RECIPIENT?.trim().toLowerCase() || null
    if (req.method === 'GET') return res.status(200).json({ configured: true, from: process.env.MAIL_FROM?.trim(), testRecipient: restrictedRecipient })
    const input = req.body ?? {}
    if (input.mode === 'test') {
      if (profile.role !== 'admin') throw new MailError(403, 'Somente administrador pode enviar o e-mail de teste.')
      if (restrictedRecipient && restrictedRecipient !== testRecipient) throw new MailError(403, 'O destinatário de teste configurado no servidor difere do destinatário autorizado.')
      const subject = 'MOVIDOS - Teste de envio de e-mail'
      let deliveryKey = createHash('sha256').update(`mail-test:${testRecipient}:${new Date().toISOString().slice(0, 10)}`).digest('hex')
      const retryRequested = input.retryOf != null
      if (retryRequested) {
        if (typeof input.retryOf !== 'string' || !uuid.test(input.retryOf) || input.reconciled !== true) throw new MailError(400, 'Confirme a conferência das caixas de e-mail antes de autorizar uma repetição do teste.')
        const { data: previous, error } = await admin.from(table('email_logs')).select('id,delivery_key,status,sent_at,recipient_email,subject,attachment_name,drop_name_snapshot,drop_id,financial_period_id').eq('id', input.retryOf).maybeSingle()
        if (error) throw new MailError(503, 'Não foi possível conferir a tentativa anterior. Nenhum e-mail foi enviado.')
        if (!previous || previous.status !== 'incerto' || previous.recipient_email !== testRecipient || previous.subject !== subject || previous.attachment_name !== 'movidos-teste-email.pdf' || previous.drop_name_snapshot !== 'TESTE FICTICIO' || previous.drop_id != null || previous.financial_period_id != null || !previous.sent_at || !Number.isFinite(Date.parse(previous.sent_at))) throw new MailError(409, 'Somente o teste fictício original sem confirmação pode ter uma repetição autorizada.')
        const originalKey = createHash('sha256').update(`mail-test:${testRecipient}:${new Date(previous.sent_at).toISOString().slice(0, 10)}`).digest('hex')
        if (previous.delivery_key !== originalKey) throw new MailError(409, 'Esta tentativa não permite outra repetição. Confira as caixas de e-mail antes de qualquer nova ação.')
        deliveryKey = createHash('sha256').update(`mail-test-retry:${previous.id.toLowerCase()}`).digest('hex')
      }
      const body = 'Este e um teste autorizado do envio direto do sistema MOVIDOS. O PDF anexo contem somente dados ficticios. Nenhum fechamento real foi enviado.'
      const document = new jsPDF()
      document.text(['MOVIDOS - TESTE DE E-MAIL', '', 'Documento ficticio, sem valor financeiro.', 'Nenhum dado de DROP ou fechamento real.', `Destinatario: ${testRecipient}`], 20, 25)
      const pdf = Buffer.from(document.output('arraybuffer'))
      const attachmentName = 'movidos-teste-email.pdf'
      return await deliver(admin, res, { delivery_key: deliveryKey, recipient_email: testRecipient, subject, attachment_name: attachmentName, drop_name_snapshot: 'TESTE FICTICIO', status: 'enviando', created_by: auth.user.id }, { to: testRecipient, subject, body, attachmentName, pdf }, send, !retryRequested, scope)
    }
    if (input.mode != null) throw new MailError(400, 'Modo de envio inválido.')
    if (!uuid.test(input.dropId ?? '') || !uuid.test(input.periodId ?? '')) throw new MailError(400, 'DROP ou período inválido.')
    const subject = typeof input.subject === 'string' ? input.subject.trim() : ''
    const body = typeof input.body === 'string' ? input.body.trim() : ''
    if (!subject || subject.length > 200 || /[\r\n]/.test(subject) || !body || body.length > 30000) throw new MailError(400, 'Confira o assunto e o texto do e-mail.')
    if (!Array.isArray(input.detailIds) || !input.detailIds.length || input.detailIds.length > 1000 || input.detailIds.some((id: unknown) => typeof id !== 'string' || !uuid.test(id)) || new Set(input.detailIds).size !== input.detailIds.length) throw new MailError(400, 'Atualize a tela e selecione os pagamentos do fechamento antes de enviar.')
    const { data: period, error: periodError } = await admin.from(table('financial_periods')).select('*').eq('id', input.periodId).eq('is_active', true).maybeSingle()
    if (periodError) throw new MailError(503, 'Não foi possível conferir os dados do fechamento.')
    if (!period || period.label !== input.period || financialPartner(period) !== input.partner) throw new MailError(400, 'O DROP ou período não corresponde ao fechamento selecionado.')
    const views: DataRow[] = []
    if (period.financial_view_id) {
      const view = await admin.from(table('financial_views')).select('id,notes').eq('id', period.financial_view_id).eq('is_active', true).maybeSingle()
      if (view.error) throw new MailError(503, 'Não foi possível conferir a View.')
      if (!view.data) throw new MailError(400, 'Fechamento inativo.')
      views.push(view.data)
    }
    const read = async (table: string, unlinked = false) => {
      const rows: DataRow[] = []
      for (let offset = 0; ; offset += 1000) {
        const query = admin.from(financialTable(table, scope)).select('*').eq('is_active', true)
        const scoped = unlinked
          ? query.is('financial_period_id', null).eq('period_label', period.label)
          : query.eq('financial_period_id', period.id)
        const result = await scoped.order('id').range(offset, offset + 999)
        if (result.error) throw new MailError(503, 'Não foi possível carregar os dados salvos para gerar o fechamento. Nenhum e-mail foi enviado.')
        rows.push(...result.data)
        if (result.data.length < 1000) return rows
      }
    }
    const [history, items] = await Promise.all([read('financial_payment_history'), read('financial_drop_items')])
    const ids = new Set(input.detailIds)
    const selected = buildDetails(history, items, [], [period]).filter(row => ids.has(row.id))
    const saved = selected[0]
    if (selected.length !== ids.size || !saved || selected.some(row => row.dropId !== input.dropId || row.period !== input.period || row.partner !== input.partner || key(row.drop) !== key(saved.drop) || row.email.toLowerCase() !== saved.email.toLowerCase() || row.responsible !== saved.responsible || row.referenceCnpj !== saved.referenceCnpj)) throw new MailError(400, 'Os pagamentos não correspondem ao mesmo destinatário salvo no fechamento. Atualize a tela e confira o período e o DROP.')
    const drop = { id: saved.dropId, name: saved.drop, email: saved.email, responsible: saved.responsible }
    if (!emailAddress.test(drop.email)) throw new MailError(400, 'Confira o e-mail salvo neste pagamento pela edição do financeiro antes de enviar.')
    if (restrictedRecipient && drop.email.toLowerCase() !== restrictedRecipient) throw new MailError(403, 'Modo de teste ativo: envio para clientes bloqueado por MAIL_TEST_RECIPIENT. O administrador deve remover essa variável na Vercel e fazer redeploy para liberar os destinatários cadastrados. Nenhum e-mail foi enviado.')
    const [linkedLosses, unlinkedLosses] = await Promise.all([read('loss_events'), read('loss_events', true)])
    const losses = [...linkedLosses, ...unlinkedLosses]
    const details = buildDetails(history, items, losses, [period], [], views).filter(row => ids.has(row.id))
    let pdf: Buffer
    try {
      pdf = Buffer.from(createClosingPdf(details, losses, [period], scope).output('arraybuffer'))
    } catch {
      throw new MailError(422, 'Não foi possível gerar o PDF com os pagamentos salvos. Confira o fechamento. Nenhum e-mail foi enviado.')
    }
    if (pdf.length > 1_050_000) throw new MailError(400, 'O PDF do fechamento excede 1 MB. Reduza a seleção antes de enviar. Nenhum e-mail foi enviado.')
    const attachmentName = 'fechamento.pdf'
    const deliveryKey = createHash('sha256').update(JSON.stringify([period.financial_view_id || period.id, period.label, input.partner, drop.id])).digest('hex')
    return await deliver(admin, res, { delivery_key: deliveryKey, financial_period_id: period.id, drop_id: drop.id, recipient_email: drop.email, period_label: period.label, partner: input.partner, drop_name_snapshot: drop.name, responsible: drop.responsible, subject, attachment_name: attachmentName, status: 'enviando', created_by: auth.user.id }, { to: drop.email, subject, body, attachmentName, pdf }, send, false, scope)
  } catch (error) {
    return res.status(error instanceof MailError ? error.status : 500).json({ error: error instanceof MailError ? error.message : 'Não foi possível concluir a solicitação de envio.' })
  }
}