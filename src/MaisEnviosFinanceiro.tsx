import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Download, FileDown, Mail, Plus, RefreshCw, Save, Send, Upload } from 'lucide-react'
import PizZip from 'pizzip'
import { supabase } from './lib/supabase'
import { useAccess } from './access'
import MaisEnviosCnabPanel from './MaisEnviosCnabPanel'
import MaisEnviosQuantityEditor from './MaisEnviosQuantityEditor'
import { isMaisEnviosEmail, maisEnviosTemplateKey, suggestMaisEnviosEmail, validateMaisEnviosMailText } from './maisEnviosRecipients'
import { createOutlookDraft, downloadOutlookDraft, safeFileName } from './emailDraft'
import { assertMaisEnviosClosing, importMaisEnviosCsv, maisEnviosEffectiveRows, maisEnviosRowValidity, maisEnviosQuantityRevision, maisEnviosSmartKey, maisEnviosSummaries, matchMaisEnviosPostingSmarts, validateMaisEnviosRows,
  type MaisEnviosClosing, type MaisEnviosClosingContact, type MaisEnviosClosingRow } from './maisEnviosClosing'
import { createMaisEnviosPdf, maisEnviosMarketHeaders, maisEnviosMoney, maisEnviosPostingHeaders, maisEnviosValidityLabel, parseMaisEnviosCollectionPix } from './maisEnviosReport'
import './mais-envios-financeiro.css'

type Registration = { id: string; smart: string; email: string; responsavel: string }
type MailLog = { smart_key: string; status: string; quantity_revision?: number; error_message?: string }
const BASE = '/financeiro/mais-envios'
const message = (error: unknown) => error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Nao foi possivel concluir a operacao.'
const defaultBody = (period: string) => `Boa tarde!\n\nSegue em anexo o fechamento da Mais Envios referente ao periodo ${period}. O Resultado final mostra se ha valores a pagar ou a receber.\n\nEm caso de duvidas, estou a disposicao.\n\nAtenciosamente,`
const fingerprint = (closing: MaisEnviosClosing) => JSON.stringify([closing.id, closing.period, closing.subject, closing.body,
  closing.rows.map(row => [row.id, row.kind, row.period, row.values, row.originalCode, row.code, row.smart, row.createdAt, row.valueCents, row.validity, row.manual, row.category]),
  closing.contacts.map(contact => [contact.smart, contact.email, contact.responsible, contact.registrationId])])

async function readAll<T>(table: string, columns = '*', order = 'id'): Promise<T[]> {
  if (!supabase) throw new Error('Conexao indisponivel.')
  const rows: T[] = []
  for (let offset = 0; ; offset += 100) {
    const result = await supabase.from(table).select(columns).order(order).order('id').range(offset, offset + 99)
    if (result.error) throw result.error
    rows.push(...result.data as T[])
    if (result.data.length < 100) return rows
  }
}

export default function MaisEnviosFinanceiro() {
  const access = useAccess(), location = useLocation()
  const details = location.pathname.endsWith('/pagamento-detalhes')
  const manage = Boolean(access.profile?.is_active && access.can('financeiro_manage'))
  const view = Boolean(access.profile?.is_active && access.can('financeiro_view'))
  const [history, setHistory] = useState<MaisEnviosClosing[]>([]), [registrations, setRegistrations] = useState<Registration[]>([])
  const [draft, setDraft] = useState<MaisEnviosClosing | null>(null), [savedId, setSavedId] = useState('')
  const [loading, setLoading] = useState(true), [loadFailed, setLoadFailed] = useState(false), [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(''), [error, setError] = useState(''), [postingSmart, setPostingSmart] = useState('')
  const [smart, setSmart] = useState(''), [kind, setKind] = useState<'marketplace' | 'posting'>('marketplace'), [validity, setValidity] = useState(''), [page, setPage] = useState(0)
  const [mailLogs, setMailLogs] = useState<MailLog[]>([])
  const [recipients, setRecipients] = useState<{ id: string; values: Record<string, string> } | null>(null)
  const [recipientEdits, setRecipientEdits] = useState<Record<string, string>>({})
  const [mailContent, setMailContent] = useState<{ id: string; subject: string; body: string } | null>(null)
  const [selectedMail, setSelectedMail] = useState<string[]>([])
  const contactsPanel = useRef<HTMLDetailsElement>(null)
  const lock = useRef(false), alive = useRef(true)
  const current = draft ?? history.find(row => row.id === savedId) ?? null
  const saved = Boolean(current && !draft)
  const recipientsReady = saved && recipients?.id === current?.id
  const recipientFor = (contact: MaisEnviosClosingContact) =>
    (recipientsReady ? recipients?.values[maisEnviosSmartKey(contact.smart)] : undefined) ?? contact.email
  const mailReady = Boolean(saved && current && mailContent?.id === current.id && recipientsReady && !loading && !loadFailed)
  const currentMailLog = (smart: string) => mailLogs.find(log => log.smart_key === maisEnviosSmartKey(smart) &&
    (log.quantity_revision ?? 0) === (current ? maisEnviosQuantityRevision(current, smart) : 0))
  const eligibleContacts = current?.contacts.filter(contact => {
    const key = maisEnviosSmartKey(contact.smart)
    return mailReady && isMaisEnviosEmail(recipientFor(contact)) && recipientEdits[key] === undefined && !currentMailLog(contact.smart)
  }) ?? []
  const historyRows = history.flatMap(closing => closing.rows)
  const summaries = current ? maisEnviosSummaries(current.rows, current.period, current.quantity_adjustments) : []
  const pending = current?.rows.filter(row => row.validity === 'pending' || !row.smart.trim()).length ?? 0
  const smartNames = [...new Set([...registrations.map(row => row.smart), ...(current?.rows.map(row => row.smart) ?? [])].filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const effectiveRows = current ? maisEnviosEffectiveRows(current.rows, current.quantity_adjustments) : []
  const visible = effectiveRows.filter(row => row.kind === kind && (!smart || maisEnviosSmartKey(row.smart) === maisEnviosSmartKey(smart)) && (!validity || row.validity === validity))
  const pages = Math.max(1, Math.ceil(visible.length / 50)), actualPage = Math.min(page, pages - 1)
  const load = async () => {
    setLoading(true); setLoadFailed(false); setError('')
    try {
      const [closings, contacts] = await Promise.all([readAll<MaisEnviosClosing>('mais_envios_closings', '*', 'created_at'), access.can('cadastros_view') ? readAll<Registration>('mais_envios_registrations', 'id,smart,email,responsavel', 'smart') : Promise.resolve([])])
      if (alive.current) { setHistory(closings); setRegistrations(contacts) }
    } catch { if (alive.current) { setLoadFailed(true); setError('Nao foi possivel carregar Mais Envios. Confira a conexao e a migracao 20261109130000_mais_envios_closings.sql antes de importar.') } }
    finally { if (alive.current) setLoading(false) }
  }
  useEffect(() => { alive.current = true; if (view) void load(); else setLoading(false); return () => { alive.current = false } }, [view])
  useEffect(() => {
    if (!draft?.rows.length) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draft?.rows.length])
  useEffect(() => {
    let active = true
    setMailLogs([]); setRecipients(null); setRecipientEdits({})
    if (savedId && !draft && supabase) void Promise.all([
      supabase.from('mais_envios_closing_mail').select('smart_key,status,error_message,quantity_revision').eq('closing_id', savedId),
      supabase.from('mais_envios_mail_recipients').select('smart_key,recipient').eq('closing_id', savedId),
    ]).then(([logs, corrections]) => {
      if (!active) return
      if (logs.error || corrections.error) setError('Nao foi possivel carregar os destinatarios e envios. Confira a migracao e tente atualizar.')
      else {
        setMailLogs(logs.data)
        setRecipients({ id: savedId, values: Object.fromEntries(corrections.data.map(row => [row.smart_key, row.recipient])) })
      }
    })
    return () => { active = false }
  }, [savedId, Boolean(draft), history])
  useEffect(() => {
    let active = true
    setMailContent(null); setSelectedMail([])
    if (saved && current && supabase) void supabase.from('email_templates').select('subject,body').eq('key', maisEnviosTemplateKey).maybeSingle().then(({ data, error }) => {
      if (!active) return
      if (error) setError('Nao foi possivel carregar o modelo de e-mail. Atualize os fechamentos antes de enviar.')
      else setMailContent({ id: current.id, subject: data?.subject ?? current.subject, body: data?.body ?? current.body })
    })
    return () => { active = false }
  }, [savedId, saved, history])
  const mailText = () => {
    if (!current || (saved && (!mailReady || !mailContent))) throw new Error('Aguarde o carregamento do modelo e dos destinatarios.')
    const content = saved && mailContent ? mailContent : current
    return validateMaisEnviosMailText(content.subject.split('{periodo}').join(current.period), content.body.split('{periodo}').join(current.period))
  }
  const requestMail = async (payload: Record<string, unknown>) => {
    const session = await supabase?.auth.getSession()
    const token = session?.data.session?.access_token
    if (!token) throw new Error('Entre novamente no sistema.')
    const response = await fetch('/api/financial/mais-envios', {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(60_000),
    })
    const pixRequest = payload.mode === 'collection-pix'
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error(pixRequest ? 'Não foi possível consultar o Pix de recebimento.' : 'API de e-mail indisponivel. Nenhum envio confirmado; confira a caixa remetente antes de repetir.')
    const result = await response.json()
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error(pixRequest ? 'Resposta inválida ao consultar o Pix de recebimento.' : 'Resposta de e-mail invalida. Confira a caixa remetente antes de repetir.')
    return { ...result, ok: response.ok, httpStatus: response.status }
  }
  const collectionPixFor = async (names: string[]) => {
    const keys = new Set(names.map(maisEnviosSmartKey))
    if (!summaries.some(row => keys.has(maisEnviosSmartKey(row.smart)) && row.direction === 'Smart paga para +Envios')) return null
    const result = await requestMail({ mode: 'collection-pix' })
    const pix = result.ok ? parseMaisEnviosCollectionPix(result.cnpj, result.holder) : null
    if (!pix) throw new Error(result.error || 'Não foi possível conferir o Pix de recebimento.')
    return pix
  }
  const sendOne = async (contact: MaisEnviosClosingContact) => {
    if (!current || !mailReady) throw new Error('Atualize o fechamento antes de enviar.')
    const key = maisEnviosSmartKey(contact.smart), content = mailText()
    const revision = maisEnviosQuantityRevision(current, contact.smart)
    const record = (status: string, error_message?: string) => {
      setMailLogs(value => [...value.filter(log => log.smart_key !== key || (log.quantity_revision ?? 0) !== revision), { smart_key: key, quantity_revision: revision, status, error_message }])
      setSelectedMail(value => value.filter(item => item !== key))
    }
    let result
    try { result = await requestMail({ closingId: current.id, smart: contact.smart, expectedRecipient: recipientFor(contact), expectedQuantityRevision: revision, ...content }) }
    catch (failure) {
      record('incerto', message(failure))
      throw new Error(`${message(failure)} Lote interrompido; confira a caixa remetente e atualize os envios antes de tentar novamente.`)
    }
    if (!result.ok || result.status !== 'aceito') {
      if (result.status === 'incerto' || result.status === 'enviando' || (result.httpStatus === 409 && result.status !== 'not_sent') || (result.httpStatus >= 500 && result.httpStatus !== 503) || result.ok) record('incerto', result.error)
      throw new Error(result.error || 'Envio sem confirmacao. Confira a caixa remetente; nao repita.')
    }
    record('aceito')
    return result
  }
  const mailAction = async (action: 'save' | 'verify' | 'test' | 'send' | 'drafts') => {
    if (!current || !saved || !manage || !mailReady || lock.current) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    let accepted = 0
    try {
      if (action === 'save') {
        if (!supabase || !mailContent || !access.profile) throw new Error('Entre novamente no sistema.')
        const content = validateMaisEnviosMailText(mailContent.subject, mailContent.body)
        const result = await supabase.from('email_templates').upsert({ key: maisEnviosTemplateKey, ...content, updated_by: access.profile.id })
        if (result.error) throw result.error
        setNotice('Modelo Mais Envios salvo. Nenhum e-mail enviado; o fechamento original nao foi alterado.')
      } else if (action === 'verify') {
        const result = await requestMail({ mode: 'verify' })
        if (!result.ok || result.status !== 'verified') throw new Error(result.error || 'Nao foi possivel verificar a conexao. Nenhum e-mail enviado.')
        setNotice(result.message)
      } else if (action === 'test') {
        const payable = summaries.filter(row => row.direction === '+Envios paga para Smart' && row.resultCents > 0)
        const sample = payable.find(row => selectedMail.includes(maisEnviosSmartKey(row.smart))) ?? payable[0]
        if (!access.isAdmin || !access.profile?.email || !sample) throw new Error('O teste requer administrador ativo e uma Smart com saldo a pagar.')
        const content = mailText()
        if (!window.confirm(`Enviar uma amostra REAL de ${sample.smart} (${current.period}) para ${access.profile.email}? Inclui o texto editado, PDF e rascunho CNAB NAO BANCARIO. Nenhum cliente recebera este teste.`)) return
        const result = await requestMail({ mode: 'review', closingId: current.id, confirmReview: true, sampleSmart: sample.smart, reviewerId: access.profile.id, ...content })
        if (!result.ok || result.status !== 'aceito') throw new Error(result.error || 'Teste sem confirmacao. Confira a caixa remetente antes de repetir.')
        setNotice(result.duplicate ? 'Este teste ja foi aceito pelo provedor; nao foi reenviado.' : `Teste aceito pelo provedor para ${access.profile.email}. Confira a entrada e o spam. Nenhum cliente foi marcado como enviado.`)
      } else {
        const contacts = eligibleContacts.filter(contact => selectedMail.includes(maisEnviosSmartKey(contact.smart)))
        if (!contacts.length || contacts.length !== selectedMail.length) throw new Error('Selecione os destinatarios e confira os e-mails salvos e as tentativas anteriores.')
        const content = mailText()
        if (action === 'drafts') {
          const pix = await collectionPixFor(contacts.map(contact => contact.smart))
          const zip = new PizZip()
          contacts.forEach((contact, index) => zip.file(`${index + 1}-${safeFileName(contact.smart)}.eml`, createOutlookDraft({
            to: recipientFor(contact), ...content, attachmentName: `${safeFileName(`${contact.smart} - ${current.period}`)}.pdf`, pdf: createMaisEnviosPdf(current, contact.smart, true, pix),
          })))
          const url = URL.createObjectURL(zip.generate({ type: 'blob' })), link = document.createElement('a')
          link.href = url; link.download = `${safeFileName(current.period)}-rascunhos-outlook.zip`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
          setNotice(`${contacts.length} rascunho(s) Outlook baixado(s) com PDF anexo. Nenhum envio realizado pelo aplicativo.`)
        } else {
          const config = await requestMail({ mode: 'configuration' })
          if (!config.ok || config.configured !== true || !config.from) throw new Error(config.error || 'Envio nao configurado. Nenhum e-mail enviado.')
          if (config.testRecipient && contacts.some(contact => recipientFor(contact).toLowerCase() !== String(config.testRecipient).toLowerCase())) throw new Error('Modo de teste MAIL_TEST_RECIPIENT ativo. O envio para clientes esta bloqueado.')
          if (!window.confirm(`Enviar ${contacts.length} fechamento(s) de ${current.period}?\nRemetente: ${config.from}\nAssunto: ${content.subject}\n\n${contacts.map(contact => `${contact.smart}: ${recipientFor(contact)}${maisEnviosQuantityRevision(current, contact.smart) ? ' (quantidade corrigida - novo PDF)' : ''}`).join('\n')}\n\nApenas os selecionados receberao seu proprio PDF. Se ja enviou manualmente pelo Outlook, nao repita aqui.`)) return
          for (const contact of contacts) {
            if (!alive.current) return
            setNotice(`Enviando ${accepted + 1} de ${contacts.length}: ${contact.smart}...`)
            await sendOne(contact); accepted++
          }
          setNotice(`${accepted} e-mail(s) aceito(s) pelo provedor, incluindo os ja aceitos anteriormente. Nenhum duplicado foi reenviado. A entrega na caixa do destinatario ainda precisa ser conferida.`)
        }
      }
    } catch (failure) {
      setNotice('')
      setError(`${action === 'send' ? `Lote interrompido: ${accepted} de ${selectedMail.length} aceito(s) pelo provedor. ` : ''}${message(failure)}`)
    } finally { lock.current = false; setBusy(false) }
  }
  const saveRecipient = async (contact: MaisEnviosClosingContact, email: string) => {
    if (!supabase || !current || !recipientsReady || !manage || lock.current) return
    const key = maisEnviosSmartKey(contact.smart)
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const result = await supabase.rpc('save_mais_envios_mail_recipient', {
        p_closing_id: current.id, p_smart_key: key, p_recipient: email.trim(), p_expected: recipientFor(contact),
      })
      if (result.error) throw result.error
      if (typeof result.data !== 'string' || !isMaisEnviosEmail(result.data)) throw new Error('Nao foi possivel confirmar o destinatario salvo.')
      const recipient = result.data
      setRecipients(value => value?.id === current.id ? { ...value, values: { ...value.values, [key]: recipient } } : value)
      setRecipientEdits(value => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)))
      setNotice('Destinatario salvo. Nenhum e-mail enviado.')
    } catch (failure) { setError(message(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  const withRows = (closing: MaisEnviosClosing, rows: MaisEnviosClosingRow[]) => {
    const validated = validateMaisEnviosRows(rows, historyRows)
    const contacts = maisEnviosSummaries(validated, closing.period).map(summary => {
      const previous = closing.contacts.find(contact => maisEnviosSmartKey(contact.smart) === maisEnviosSmartKey(summary.smart))
      if (previous) return previous
      const matches = registrations.filter(row => maisEnviosSmartKey(row.smart) === maisEnviosSmartKey(summary.smart))
      return { smart: summary.smart, email: matches.length === 1 ? matches[0].email || '' : '', responsible: matches.length === 1 ? matches[0].responsavel || '' : '', registrationId: matches.length === 1 ? matches[0].id : null }
    })
    return { ...closing, rows: validated, contacts }
  }
  const start = () => {
    if (draft?.rows.length && !window.confirm('Descartar este fechamento ainda nao confirmado?')) return
    setDraft({ id: crypto.randomUUID(), period: '', rows: [], contacts: [], subject: '', body: defaultBody('') }); setSavedId(''); setSmart(''); setNotice(''); setError(''); setPage(0)
  }
  const importFiles = async (files: File[]) => {
    if (!draft || lock.current || !manage) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try {
      if (!files.length) return
      let candidate = [...draft.rows], skipped = 0
      for (const file of files) {
        if (!/\.csv$/i.test(file.name) || file.size > 8000000) throw new Error('Selecione CSVs de ate 8 MB.')
        const bytes = await file.arrayBuffer()
        let text: string
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { text = new TextDecoder('windows-1252').decode(bytes) }
        const imported = importMaisEnviosCsv(text, draft.period, [...historyRows, ...candidate], postingSmart)
        candidate = [...imported.rows, ...candidate]; skipped += imported.skipped
        if (candidate.length > 20000 || new TextEncoder().encode(JSON.stringify(candidate)).length > 3000000) throw new Error('O fechamento excede 20.000 linhas ou 3 MB.')
      }
      setDraft(withRows(draft, matchMaisEnviosPostingSmarts(candidate))); setPage(0)
      setNotice(`${candidate.length - draft.rows.length} linhas importadas. ${skipped} etiquetas de postagem repetidas ignoradas.`)
    } catch (failure) { setError(message(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  const updateRow = (id: string, patch: Partial<MaisEnviosClosingRow>) => {
    if (!draft || busy) return
    setDraft(withRows(draft, draft.rows.map(row => row.id === id ? { ...row, ...patch } : row)))
  }
  const updateContact = (name: string, patch: Partial<MaisEnviosClosingContact>) => {
    setDraft(value => value ? { ...value, contacts: value.contacts.map(contact => maisEnviosSmartKey(contact.smart) === maisEnviosSmartKey(name) ? { ...contact, ...patch } : contact) } : value)
  }
  const confirm = async () => {
    if (!draft || !manage || lock.current || !supabase) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const candidate = withRows(draft, draft.rows)
      assertMaisEnviosClosing(candidate)
      if (!window.confirm(`Confirmar ${candidate.period}? O snapshot, os contatos e o texto do e-mail ficarao preservados. Nenhum e-mail sera enviado agora.`)) return
      const auth = await supabase.auth.getUser()
      if (!auth.data.user || auth.error) throw new Error('Entre novamente no sistema.')
      const result = await supabase.from('mais_envios_closings').insert({ ...candidate, created_by: auth.data.user.id }).select('*').single()
      if (result.error) {
        const recovered = await supabase.from('mais_envios_closings').select('*').eq('id', candidate.id).maybeSingle()
        if (recovered.error || !recovered.data || fingerprint(recovered.data as MaisEnviosClosing) !== fingerprint(candidate)) throw result.error
      }
      setDraft(null); setSavedId(candidate.id); await load(); setNotice('Fechamento confirmado. Nenhum e-mail enviado.')
    } catch (failure) { setError(message(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  const output = async (action: 'pdf' | 'draft' | 'send', name: string) => {
    if (!current || lock.current) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try {
      const contact = current.contacts.find(row => maisEnviosSmartKey(row.smart) === maisEnviosSmartKey(name))
      const filename = `${safeFileName(`${name} - ${current.period}`) || 'fechamento-mais-envios'}.pdf`
      if (action === 'pdf') await createMaisEnviosPdf(current, name, false, await collectionPixFor([name])).save(filename, { returnPromise: true })
      else {
        const recipient = contact ? recipientFor(contact) : ''
        if ((saved && (!recipientsReady || recipientEdits[maisEnviosSmartKey(name)] !== undefined)) || !isMaisEnviosEmail(recipient)) throw new Error('Confira e salve o e-mail da Smart antes de preparar o envio.')
        if (action === 'draft') { downloadOutlookDraft({ to: recipient, ...mailText(), attachmentName: filename, pdf: createMaisEnviosPdf(current, name, true, await collectionPixFor([name])) }); setNotice('Rascunho baixado com PDF anexo. Nenhum envio realizado pelo aplicativo.') }
        else {
          if (!saved || !manage || !contact) throw new Error('Confirme o fechamento antes de enviar.')
          const corrected = maisEnviosQuantityRevision(current, name) > 0
          if (!window.confirm(`${corrected ? 'Enviar a versao corrigida' : 'Enviar o PDF'} de ${name} para ${recipient}?${corrected ? '\nO destinatario recebera os valores corrigidos. O envio anterior permanece no historico.' : ''}\nSe ja enviou o rascunho manualmente, nao repita o envio aqui.`)) return
          const result = await sendOne(contact)
          setNotice(result.duplicate ? 'O provedor ja havia aceitado este envio. Nenhum novo disparo.' : 'E-mail aceito pelo provedor. A entrega na caixa do destinatario nao e confirmada pelo aplicativo.')
        }
      }
    } catch (failure) { setError(message(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  const exportAll = async (excel = false) => {
    if (!current || lock.current) return
    lock.current = true; setBusy(true); setError('')
    try {
      if (excel) {
        const XLSX = await import('xlsx'), workbook = XLSX.utils.book_new()
        const marketplace = effectiveRows.filter(row => row.kind === 'marketplace').map(row => [row.period, ...row.values.slice(0, 4), row.smart, row.code, row.values[6], row.createdAt, maisEnviosValidityLabel[row.validity]])
        const postings = effectiveRows.filter(row => row.kind === 'posting').map(row => [row.period, row.code, ...row.values.slice(1, 8), row.valueCents / 100, maisEnviosValidityLabel[row.validity], row.smart])
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([maisEnviosMarketHeaders, ...marketplace]), 'Marketplace')
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([maisEnviosPostingHeaders, ...postings]), 'Postagens')
        XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Smart', 'Pacotes', 'Objetos Marketplace', 'Postagem paga', '15% Smart', '85% +Envios', 'Resultado', 'Situacao', 'Pacotes originais', 'Ajuste de pacotes', 'Motivo', 'Revisao'], ...summaries.map(row => [row.smart, row.packages, row.marketplaceCents / 100, row.postingCents / 100, row.smartShareCents / 100, row.companyShareCents / 100, row.resultCents / 100, row.direction, row.originalPackages, row.packages - row.originalPackages, row.adjustment?.reason ?? '', row.adjustment?.revision ?? 0])]), 'Resumo Final')
        XLSX.writeFile(workbook, `${safeFileName(current.period)}-mais-envios.xlsx`)
      } else {
        const pix = await collectionPixFor(summaries.map(row => row.smart))
        const zip = new PizZip()
        summaries.forEach((row, index) => zip.file(`${index + 1}-${safeFileName(row.smart)}.pdf`, createMaisEnviosPdf(current, row.smart, false, pix).output('arraybuffer')))
        const url = URL.createObjectURL(zip.generate({ type: 'blob' })), link = document.createElement('a')
        link.href = url; link.download = `${safeFileName(current.period)}-mais-envios.zip`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (failure) { setError(message(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  if (!view) return <section className="card"><h2>Acesso restrito</h2></section>
  return <section className="mais-envios-finance">
    <header className="mef-heading"><div><p className="eyebrow">FINANCEIRO</p><h1>Mais Envios</h1></div><div className="mef-actions"><button type="button" title="Atualizar fechamentos" aria-label="Atualizar fechamentos" disabled={busy || loading} onClick={() => void load()}><RefreshCw size={18}/></button>{manage && <button type="button" className="primary compact" disabled={busy || loading || loadFailed} onClick={start}><Plus size={18}/> Novo fechamento</button>}</div></header>
    <nav className="mef-tabs" aria-label="Financeiro Mais Envios">{access.canScreen(`${BASE}/pagamento-total`) && <NavLink to={`${BASE}/pagamento-total`}>Pagamento total</NavLink>}{access.canScreen(`${BASE}/pagamento-detalhes`) && <NavLink to={`${BASE}/pagamento-detalhes`}>Pagamento detalhes</NavLink>}</nav>
    <div className="mef-toolbar"><label>Fechamento salvo<select aria-label="Fechamento salvo" value={savedId} disabled={busy || loading} onChange={event => {
      if (draft?.rows.length && !window.confirm('Descartar o fechamento ainda nao confirmado?')) return
      setDraft(null); setSavedId(event.target.value); setSmart(''); setPage(0); setError(''); setNotice('')
    }}><option value="">Selecionar</option>{history.map(row => <option key={row.id} value={row.id}>{row.period}</option>)}</select></label>{current && <><span className={`mef-state ${saved ? 'mef-confirmed' : ''}`}>{saved ? 'Confirmado' : `Em revisao - ${pending} pendencia(s)`}</span><button type="button" disabled={busy || !current.rows.length} onClick={() => void exportAll(true)}><Download size={17}/> Excel</button><button type="button" disabled={busy || !summaries.length || pending > 0} onClick={() => void exportAll()}><FileDown size={17}/> PDFs (ZIP)</button></>}</div>
    {loading && <p role="status">Carregando fechamentos...</p>}{error && <p className="mef-error" role="alert">{error}</p>}{notice && <p className="mef-notice" role="status">{notice}</p>}
    {!loading && !current && !loadFailed && <p className="mef-empty">Nenhum fechamento selecionado.</p>}
    {draft && <section className="mef-import"><label>Periodo<input aria-label="Periodo Mais Envios" maxLength={100} value={draft.period} disabled={busy || draft.rows.length > 0} onChange={event => { const period = event.target.value; setDraft({ ...draft, period, subject: `Fechamento Mais Envios - ${period}`, body: defaultBody(period) }) }}/></label><label>Smart das postagens<input aria-label="Smart das postagens" list="mef-smarts" maxLength={200} value={postingSmart} disabled={busy} onChange={event => setPostingSmart(event.target.value)}/></label><label className={`mef-upload ${busy || !draft.period.trim() ? 'mef-disabled' : ''}`}><Upload size={18}/> Importar CSVs<input aria-label="Importar CSVs Mais Envios" type="file" accept=".csv,text/csv" multiple disabled={busy || !draft.period.trim()} onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void importFiles(files) }}/></label><button type="button" className="primary compact" disabled={busy || pending > 0 || !draft.rows.length} onClick={() => void confirm()}><Save size={18}/> Confirmar fechamento</button></section>}
    <datalist id="mef-smarts">{smartNames.map(name => <option key={name} value={name}/>)}</datalist>
    {draft && <details className="ui-help"><summary>Ajuda com a importacao</summary><p>Importe os CSVs de Marketplace, Reversa e Postagem juntos ou separadamente. A Reversa usa o Atendente como Smart e os objetos válidos entram no total de Marketplace a R$ 0,50 cada. Use Smart das postagens só para linhas de postagem sem Smart.</p></details>}
    {current && saved && !loading && !loadFailed && manage && access.can('cadastros_view') && <MaisEnviosCnabPanel key={`${current.id}:${current.quantity_revision ?? 0}`} closing={current}/>}
    {current && <>
      {!details ? <div className="mef-table-scroll"><table><thead><tr>{['Smart', 'Pacotes', 'Objetos Marketplace', 'Postagem paga', '15% Smart', '85% +Envios', 'Resultado', 'Situacao', 'Documentos'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{summaries.map(row => {
        const log = currentMailLog(row.smart)
        const unresolved = current.rows.some(item => maisEnviosSmartKey(item.smart) === maisEnviosSmartKey(row.smart) && item.validity === 'pending')
        const key = maisEnviosSmartKey(row.smart)
        const contact = current.contacts.find(item => maisEnviosSmartKey(item.smart) === key)
        const recipientReady = !saved || Boolean(mailReady && contact && isMaisEnviosEmail(recipientFor(contact)) && recipientEdits[key] === undefined)
        const revision = row.adjustment?.revision ?? 0
        const resend = mailLogs.some(item => item.smart_key === key && item.status === 'aceito' && (item.quantity_revision ?? 0) < revision)
        const sendLabel = `${resend ? 'Reenviar correcao' : 'Enviar e-mail'} ${row.smart}`
        return <tr key={row.smart}><th scope="row">{row.smart}</th><td>{row.packages}{row.adjustment && <small>Base {row.originalPackages} - revisao {row.adjustment.revision}</small>}
          {saved && manage && <MaisEnviosQuantityEditor closing={current} current={row} disabled={busy || loading || loadFailed || !recipientsReady || mailLogs.some(item => item.smart_key === key && item.status !== 'aceito')} onSaved={updated => {
            setHistory(values => values.map(item => item.id === updated.id ? updated : item)); setError(''); setNotice('Quantidade corrigida e historico salvo. Confira o PDF e gere novamente o CNAB. O reenvio depende da sua confirmacao.')
          }}/>}
        </td>{[row.marketplaceCents, row.postingCents, row.smartShareCents, row.companyShareCents, row.resultCents].map((value, index) => <td className="mef-number" key={index}>{maisEnviosMoney(value)}</td>)}<td><span className="mef-direction" data-direction={row.direction}>{row.direction}</span>{log && <small>{log.status === 'aceito' ? 'E-mail aceito pelo provedor' : 'Envio sem confirmacao'}</small>}{resend && !log && <small>Versao anterior enviada. Correcao aguardando reenvio.</small>}{saved && manage && recipientsReady && !log && contact && !isMaisEnviosEmail(recipientFor(contact)) && <small>E-mail pendente</small>}</td><td><div className="mef-actions"><button type="button" title={`PDF ${row.smart}`} aria-label={`PDF ${row.smart}`} disabled={busy || unresolved} onClick={() => void output('pdf', row.smart)}><FileDown size={17}/></button><button type="button" title={`Rascunho ${row.smart}`} aria-label={`Rascunho ${row.smart}`} disabled={busy || unresolved || !manage || !recipientReady} onClick={() => void output('draft', row.smart)}><Mail size={17}/></button>{saved && manage && <button type="button" title={sendLabel} aria-label={sendLabel} disabled={busy || Boolean(log) || !recipientReady} onClick={() => void output('send', row.smart)}><Send size={17}/>{resend && 'Reenviar correcao'}</button>}</div></td></tr>
      })}</tbody></table></div> : <>
        <div className="mef-toolbar"><label>Tipo<select aria-label="Tipo" value={kind} onChange={event => { setKind(event.target.value as typeof kind); setPage(0) }}><option value="marketplace">Objetos Marketplace</option><option value="posting">Postagens pagas</option></select></label><label>Smart<select aria-label="Smart" value={smart} onChange={event => { setSmart(event.target.value); setPage(0) }}><option value="">Todas</option>{smartNames.map(name => <option key={name}>{name}</option>)}</select></label><label>Validacao<select aria-label="Validacao" value={validity} onChange={event => { setValidity(event.target.value); setPage(0) }}><option value="">Todas</option>{Object.entries(maisEnviosValidityLabel).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label></div>
        <div className="mef-table-scroll"><table><thead><tr>{(kind === 'marketplace' ? maisEnviosMarketHeaders : maisEnviosPostingHeaders).map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{visible.slice(actualPage * 50, (actualPage + 1) * 50).map(row => {
          const automatic = maisEnviosRowValidity(row)
          const cells = row.kind === 'marketplace' ? [row.period, ...row.values.slice(0, 4), row.smart, row.code, row.values[6], row.createdAt, maisEnviosValidityLabel[row.validity]] : [row.period, row.code, ...row.values.slice(1, 8), maisEnviosMoney(row.valueCents), maisEnviosValidityLabel[row.validity], row.smart]
          const smartColumn = row.kind === 'marketplace' ? 5 : 11, codeColumn = row.kind === 'marketplace' ? 6 : 1, validityColumn = row.kind === 'marketplace' ? 9 : 10
          return <tr key={row.id} className={row.validity === 'pending' || !row.smart.trim() ? 'mef-pending-row' : ''}>{cells.map((value, index) => <td key={index}>{!saved && manage && index === smartColumn ? <input aria-label={`Smart ${row.id}`} list="mef-smarts" value={row.smart} disabled={busy} maxLength={200} onChange={event => updateRow(row.id, { smart: event.target.value })}/> : !saved && manage && row.kind === 'marketplace' && index === codeColumn ? <input aria-label={`Codigo ${row.id}`} title={`Original: ${row.originalCode}`} value={row.code} disabled={busy} maxLength={2000} onChange={event => updateRow(row.id, { code: event.target.value, manual: null })}/> : !saved && manage && index === validityColumn ? <select aria-label={`Validacao ${row.id}`} value={row.validity} disabled={busy || automatic !== 'pending' || row.validity === 'duplicate'} onChange={event => updateRow(row.id, { manual: event.target.value === 'pending' ? null : event.target.value as 'valid' | 'invalid' })}>{Object.entries(maisEnviosValidityLabel).map(([key, label]) => <option value={key} key={key} disabled={key === 'duplicate'}>{label}</option>)}</select> : value || '-'}</td>)}</tr>
        })}</tbody></table></div><div className="mef-pagination"><span>{visible.length} linha(s) - Pagina {actualPage + 1} de {pages}</span><button type="button" disabled={actualPage === 0} onClick={() => setPage(actualPage - 1)}>Anterior</button><button type="button" disabled={actualPage + 1 >= pages} onClick={() => setPage(actualPage + 1)}>Proxima</button></div>
      </>}
      {saved && manage && <section className="card mef-email" aria-label="Enviar fechamento por e-mail">
        <h2>Enviar fechamento por e-mail</h2>
        <p>Selecione os clientes. Cada Smart recebe somente seu proprio PDF.</p>
        <details className="ui-help"><summary>Ajuda com o modelo de e-mail</summary><p>Edite a mensagem antes de enviar. O modelo e separado do fechamento confirmado; confira o periodo. Use {'{periodo}'} para preencher o periodo selecionado automaticamente. Salvar modelo nao dispara e-mails.</p></details>
        <label>Assunto<input aria-label="Assunto Mais Envios" value={mailContent?.subject ?? ''} maxLength={200} disabled={busy || !mailReady} onChange={event => setMailContent(value => value ? { ...value, subject: event.target.value } : value)}/></label>
        <label>Texto<textarea aria-label="Texto Mais Envios" value={mailContent?.body ?? ''} maxLength={30000} disabled={busy || !mailReady} onChange={event => setMailContent(value => value ? { ...value, body: event.target.value } : value)}/></label>
        <div className="mef-toolbar">
          {access.isAdmin && <><button type="button" disabled={busy || !mailReady} onClick={() => void mailAction('verify')}>Verificar conexao</button><button type="button" disabled={busy || !mailReady || !summaries.some(row => row.direction === '+Envios paga para Smart' && row.resultCents > 0)} onClick={() => void mailAction('test')}>Enviar teste</button></>}
          <button type="button" disabled={busy || !mailReady} onClick={() => void mailAction('save')}>Salvar modelo</button>
          <button type="button" disabled={busy || !mailReady || !selectedMail.length} onClick={() => void mailAction('drafts')}>Baixar rascunhos Outlook</button>
          <button type="button" className="primary compact" disabled={busy || !mailReady || !selectedMail.length} onClick={() => void mailAction('send')}>Enviar e-mails</button>
        </div>
        <p>{selectedMail.length} selecionado(s) · {eligibleContacts.length} apto(s) · {current.contacts.length - eligibleContacts.length} com e-mail pendente ou tentativa anterior. Salvar modelo nao dispara e-mails.</p>
        <button type="button" disabled={busy} onClick={() => { if (contactsPanel.current) { contactsPanel.current.open = true; contactsPanel.current.scrollIntoView({ block: 'start', behavior: 'smooth' }) } }}>Conferir destinatarios</button>
        <label className="mef-mail-choice"><input type="checkbox" checked={eligibleContacts.length > 0 && eligibleContacts.every(contact => selectedMail.includes(maisEnviosSmartKey(contact.smart)))} disabled={busy || !eligibleContacts.length} onChange={event => setSelectedMail(event.target.checked ? eligibleContacts.map(contact => maisEnviosSmartKey(contact.smart)) : [])}/> Selecionar todos os aptos</label>
        <div className="mef-contact-grid">{current.contacts.map(contact => {
          const key = maisEnviosSmartKey(contact.smart), log = currentMailLog(contact.smart)
          const eligible = eligibleContacts.some(row => maisEnviosSmartKey(row.smart) === key)
          return <div key={key}><label className="mef-mail-choice"><input type="checkbox" aria-label={`Selecionar e-mail ${contact.smart}`} checked={selectedMail.includes(key)} disabled={busy || !eligible} onChange={event => setSelectedMail(value => event.target.checked ? [...value, key] : value.filter(item => item !== key))}/><span>{contact.smart}<br/>{recipientFor(contact) || 'E-mail pendente'}</span></label><small>{log ? log.status === 'aceito' ? 'Aceito pelo provedor; nao sera reenviado.' : `Envio sem confirmacao. ${log.error_message || 'Confira a caixa remetente antes de repetir.'}` : eligible ? 'Pronto para selecionar' : 'Confira e salve o destinatario antes de enviar.'}</small></div>
        })}</div>
      </section>}
      <details ref={contactsPanel} className="mef-email" open={!saved}><summary>Contatos e e-mail do fechamento</summary>
        {saved && manage && <p>Confira e salve o e-mail de cada Smart antes de enviar. Salvar nao envia o PDF nem altera os valores do fechamento.</p>}
        <div className="mef-contact-grid">{current.contacts.map(contact => {
          const key = maisEnviosSmartKey(contact.smart)
          const recipient = recipientFor(contact)
          const editable = saved && manage && recipientsReady && !mailLogs.some(log => log.smart_key === key)
          const suggestion = editable && !isMaisEnviosEmail(recipient) ? suggestMaisEnviosEmail(contact, registrations) : ''
          const value = recipientEdits[key] ?? (suggestion || recipient)
          return <fieldset key={contact.smart}><legend>{contact.smart}</legend>{!saved && registrations.length > 0 && <label>Cadastro<select aria-label={`Cadastro ${contact.smart}`} value={contact.registrationId ?? ''} disabled={busy} onChange={event => { const registration = registrations.find(row => row.id === event.target.value); updateContact(contact.smart, { registrationId: registration?.id ?? null, email: registration?.email ?? '', responsible: registration?.responsavel ?? '' }) }}><option value="">Contato manual</option>{registrations.map(registration => <option key={registration.id} value={registration.id}>{registration.smart}</option>)}</select></label>}
            <label>Responsavel<input aria-label={`Responsavel ${contact.smart}`} value={contact.responsible} disabled={saved || busy || !manage} maxLength={200} onChange={event => updateContact(contact.smart, { responsible: event.target.value })}/></label>
            <label>E-mail<input aria-label={`E-mail ${contact.smart}`} type="email" value={value} disabled={busy || !manage || (saved && !editable)} maxLength={254} onChange={event => {
              const email = event.target.value
              if (saved) setRecipientEdits(previous => email === recipient ? Object.fromEntries(Object.entries(previous).filter(([name]) => name !== key)) : { ...previous, [key]: email })
              else updateContact(contact.smart, { email, registrationId: null })
            }}/></label>
            {editable && suggestion && recipientEdits[key] === undefined && <p>Sugestao do cadastro. Confira antes de salvar.</p>}
            {editable && !suggestion && !isMaisEnviosEmail(recipient) && <p>Pendente: informe o e-mail confirmado da Smart.</p>}
            {editable && <button type="button" disabled={busy || !isMaisEnviosEmail(value.trim()) || value.trim() === recipient} onClick={() => void saveRecipient(contact, value)}>Salvar e-mail</button>}
          </fieldset>
        })}</div>{(!saved || !manage) && <><label>Assunto<input aria-label="Assunto Mais Envios" value={current.subject} maxLength={200} disabled={saved || busy || !manage} onChange={event => setDraft(value => value ? { ...value, subject: event.target.value } : value)}/></label><label>Texto<textarea aria-label="Texto Mais Envios" value={current.body} maxLength={30000} disabled={saved || busy || !manage} onChange={event => setDraft(value => value ? { ...value, body: event.target.value } : value)}/></label></>}</details>
    </>}
  </section>
}