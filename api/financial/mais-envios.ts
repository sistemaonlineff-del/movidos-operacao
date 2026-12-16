import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient } from '@supabase/supabase-js'
import { configuredMailer, MailError, mailFailureMessage, verifyMailConnection } from '../../server/closing-mail.js'
import { assertMaisEnviosClosing, maisEnviosSmartKey, type MaisEnviosClosing } from '../../src/maisEnviosClosing.js'
import { createMaisEnviosPdf } from '../../src/maisEnviosReport.js'
import { isMaisEnviosEmail, validateMaisEnviosMailText } from '../../src/maisEnviosRecipients.js'
import { screenAllowed } from '../../src/screenPermissions.js'
import { sendMaisEnviosReview } from '../../server/mais-envios-review.js'

export const config = { maxDuration: 60 }

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('Vary', 'Authorization')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Metodo nao permitido.' }) }
  try {
    const token = typeof req.headers.authorization === 'string' ? /^Bearer\s+(\S+)$/i.exec(req.headers.authorization)?.[1] : null
    if (!token) throw new MailError(401, 'Entre novamente no sistema.')
    const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) throw new MailError(503, 'Servico financeiro indisponivel no servidor.')
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    const auth = await admin.auth.getUser(token)
    if (auth.error || !auth.data.user) throw new MailError(401, 'Sessao invalida.')
    const user = auth.data.user
    const profile = await admin.from('user_profiles').select('role,is_active').eq('id', user.id).maybeSingle()
    if (profile.error) throw new MailError(503, 'Nao foi possivel conferir o perfil financeiro.')
    if (profile.data?.is_active !== true) throw new MailError(403, 'Perfil sem acesso financeiro.')
    if (profile.data.role !== 'admin') {
      const permissions = await admin.from('user_module_permissions').select('financeiro_manage,screen_access').eq('user_id', user.id).maybeSingle()
      if (permissions.error) throw new MailError(503, 'Nao foi possivel conferir a permissao financeira.')
      if (permissions.data?.financeiro_manage !== true) throw new MailError(403, 'Requer permissao para gerenciar o financeiro.')
      if (!screenAllowed(permissions.data.screen_access, '/financeiro/mais-envios/pagamento-total') && !screenAllowed(permissions.data.screen_access, '/financeiro/mais-envios/pagamento-detalhes')) throw new MailError(403, 'As telas de pagamento Mais Envios foram desabilitadas para esta conta.')
    }
    const input = req.body ?? {}
    if (input.mode === 'verify') {
      if (profile.data.role !== 'admin') throw new MailError(403, 'Somente administrador pode verificar a conexao de e-mail.')
      await verifyMailConnection()
      return res.status(200).json({ status: 'verified', message: 'Conexao e autenticacao SMTP verificadas. Nenhum e-mail foi enviado; isso nao confirma recebimento.' })
    }
    if (input.mode === 'configuration') {
      configuredMailer()
      return res.status(200).json({ configured: true, from: process.env.MAIL_FROM?.trim(), testRecipient: process.env.MAIL_TEST_RECIPIENT?.trim() || null })
    }
    const review = input.mode === 'review'
    if (input.mode != null && !review) throw new MailError(400, 'Modo de envio invalido.')
    if (review && profile.data.role !== 'admin') throw new MailError(403, 'Somente administrador pode enviar documentos para revisao.')
    if (review && input.confirmReview !== true) throw new MailError(400, 'Confirme o envio dos PDFs reais e do rascunho nao bancario para revisao.')
    if (review && input.sampleSmart != null && (typeof input.sampleSmart !== 'string' || !input.sampleSmart.trim() || input.sampleSmart.length > 200)) throw new MailError(400, 'Selecione uma Smart valida para a amostra.')
    if (review && input.reviewerId != null && (typeof input.reviewerId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.reviewerId))) throw new MailError(400, 'Selecione um administrador cadastrado para receber a revisao.')
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.closingId ?? '') || (!review && (typeof input.smart !== 'string' || !input.smart.trim() || input.smart.length > 200))) throw new MailError(400, 'Confira o fechamento e a Smart.')
    const saved = await admin.from('mais_envios_closings').select('*').eq('id', input.closingId).maybeSingle()
    if (saved.error) throw new MailError(503, 'Nao foi possivel ler o fechamento Mais Envios. Confira a migracao do banco.')
    if (!saved.data) throw new MailError(404, 'Fechamento nao encontrado.')
    const closing = saved.data as MaisEnviosClosing
    assertMaisEnviosClosing(closing)
    let mailText: ReturnType<typeof validateMaisEnviosMailText>
    try { mailText = validateMaisEnviosMailText(input.subject === undefined ? closing.subject : input.subject, input.body === undefined ? closing.body : input.body) }
    catch (error) { throw new MailError(400, error instanceof Error ? error.message : 'Confira o texto do e-mail.') }
    if (review) return await sendMaisEnviosReview(admin, user.id, closing, res, { sampleSmart: input.sampleSmart, reviewerId: input.reviewerId, mailText: input.subject !== undefined || input.body !== undefined ? mailText : undefined })
    const smartKey = maisEnviosSmartKey(input.smart)
    const contact = closing.contacts.find(row => maisEnviosSmartKey(row.smart) === smartKey)
    if (!contact) throw new MailError(400, 'Smart nao encontrada neste fechamento.')
    const correction = await admin.from('mais_envios_mail_recipients').select('recipient').eq('closing_id', closing.id).eq('smart_key', smartKey).maybeSingle()
    if (correction.error) throw new MailError(503, 'Nao foi possivel conferir o destinatario salvo.')
    const recipient = correction.data?.recipient ?? contact.email
    if (!isMaisEnviosEmail(recipient)) throw new MailError(400, 'A Smart nao possui e-mail valido salvo neste fechamento.')
    if (input.expectedRecipient !== recipient) throw new MailError(409, 'O destinatario mudou. Atualize a tela e confira o e-mail antes de enviar.')
    const restricted = process.env.MAIL_TEST_RECIPIENT?.trim().toLowerCase()
    if (restricted && recipient.toLowerCase() !== restricted) throw new MailError(403, 'Modo de teste ativo no servidor: envio para este destinatario bloqueado.')
    const send = configuredMailer()
    const pdf = Buffer.from(createMaisEnviosPdf(closing, contact.smart, true).output('arraybuffer'))
    if (pdf.length > 2000000) throw new MailError(413, 'PDF maior que 2 MB. Baixe o rascunho para envio manual.')
    const reserved = await admin.from('mais_envios_closing_mail').insert({ closing_id: closing.id, smart_key: smartKey, recipient, subject: mailText.subject, body: mailText.body, status: 'enviando', created_by: user.id }).select('id').single()
    if (reserved.error) {
      if (reserved.error.code === '40001') throw new MailError(409, 'O destinatario mudou. Atualize a tela. Nenhum e-mail disparado.')
      if (['PGRST204', '42703'].includes(reserved.error.code)) throw new MailError(503, 'Aplique a migracao 20261216120000_mais_envios_mail_content.sql antes de enviar. Nenhum e-mail disparado.')
      if (reserved.error.code !== '23505') throw new MailError(503, 'Nao foi possivel registrar o envio. Nenhum e-mail disparado.')
      const previous = await admin.from('mais_envios_closing_mail').select('status,error_message').eq('closing_id', closing.id).eq('smart_key', smartKey).maybeSingle()
      if (previous.error || !previous.data) throw new MailError(503, 'Nao foi possivel conferir a tentativa anterior. Nao reenvie.')
      if (previous.data.status === 'aceito') return res.status(200).json({ status: 'aceito', duplicate: true })
      throw new MailError(409, 'Envio em andamento ou sem confirmacao. Confira a caixa remetente; nenhum reenvio automatico foi realizado.')
    }
    try { await send({ to: recipient, ...mailText, attachmentName: 'fechamento-mais-envios.pdf', pdf }) }
    catch (error) {
      const message = `${mailFailureMessage(error)} Confira a caixa remetente antes de qualquer nova acao.`
      await admin.from('mais_envios_closing_mail').update({ status: 'incerto', error_message: message }).eq('id', reserved.data.id)
      return res.status(502).json({ status: 'incerto', error: message })
    }
    const finished = await admin.from('mais_envios_closing_mail').update({ status: 'aceito', accepted_at: new Date().toISOString(), error_message: null }).eq('id', reserved.data.id)
    if (finished.error) return res.status(202).json({ status: 'incerto', error: 'Provedor aceitou o e-mail, mas o registro final falhou. Nao reenvie; confira a caixa remetente.' })
    return res.status(200).json({ status: 'aceito', duplicate: false })
  } catch (error) {
    return res.status(error instanceof MailError ? error.status : 500).json({ error: error instanceof MailError ? error.message : 'Nao foi possivel concluir o envio Mais Envios.' })
  }
}