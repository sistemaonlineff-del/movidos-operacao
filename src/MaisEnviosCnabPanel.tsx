import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { downloadCnabPayments } from './cnabInter'
import { beneficiaryIssue, loadSmartCnab, pixTypes, smartCnabPayments, type Beneficiary, type CnabRow } from './maisEnviosCnab'
import type { MaisEnviosClosing } from './maisEnviosClosing'
import { maisEnviosMoney } from './maisEnviosReport'
import { mailReviewRecipient } from './maisEnviosRecipients'
import { reviewCnab } from './maisEnviosCnabReview'
import { useAccess } from './access'

export default function MaisEnviosCnabPanel({ closing }: { closing: MaisEnviosClosing }) {
  const { isAdmin } = useAccess()
  const sending = useRef(false)
  const [sendingReview, setSendingReview] = useState(false)
  const [reviewSent, setReviewSent] = useState(false)
  const [rows, setRows] = useState<CnabRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [date, setDate] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [editing, setEditing] = useState(false)
  const pending = rows?.filter(row => beneficiaryIssue(row.beneficiary)).length ?? 0
  const total = rows?.reduce((sum, row) => sum + row.cents, 0) ?? 0

  const preview = async () => {
    if (loading || (editing && !window.confirm('Atualizar a prévia e descartar os dados inseridos manualmente?'))) return
    setRows(null); setLoading(true); setError(''); setNotice(''); setReviewed(false); setEditing(false)
    try {
      if (!supabase) throw new Error('Conexão indisponível.')
      setRows(await loadSmartCnab(supabase, closing))
    }
    catch { setError('Não foi possível consultar os dados Pix. Confira o acesso aos cadastros e tente novamente.') }
    finally { setLoading(false) }
  }
  const edit = (index: number, patch: Partial<Beneficiary>) => {
    setEditing(true); setReviewed(false); setNotice(''); setError('')
    setRows(current => current?.map((row, i) => i === index ? { ...row, beneficiary: { ...row.beneficiary, ...patch }, source: 'Dados informados nesta prévia' } : row) ?? null)
  }
  const download = () => {
    if (!rows || pending || !reviewed) return
    setError(''); setNotice('')
    try {
      const payments = smartCnabPayments(rows, date)
      downloadCnabPayments(payments)
      setReviewed(false)
      setNotice('Arquivo CNAB baixado. Nenhum pagamento foi enviado ao banco.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível gerar o CNAB.')
    }
  }
  const sendReview = async () => {
    if (sending.current || reviewSent) return
    if (!window.confirm(`Enviar os PDFs reais de ${closing.period} e o RASCUNHO CNAB para ${mailReviewRecipient}? Pix pendentes e datas ficam em branco no rascunho. NÃO IMPORTAR NO BANCO. Nenhum e-mail será enviado às Smarts.`)) return
    sending.current = true; setSendingReview(true); setError(''); setNotice('')
    try {
      if (!supabase) throw new Error('Conexão indisponível.')
      const session = await supabase.auth.getSession()
      if (session.error || !session.data.session) throw new Error('Entre novamente no sistema.')
      const response = await fetch('/api/financial/mais-envios', {
        method: 'POST', headers: { Authorization: `Bearer ${session.data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'review', closingId: closing.id, confirmReview: true }),
      })
      const result = await response.json()
      if (!response.ok || result.status !== 'aceito') throw new Error(result.error || 'Envio sem confirmação. Confira a caixa remetente antes de tentar novamente.')
      setReviewSent(true)
      setNotice(result.duplicate ? 'Esta revisão já foi aceita pelo provedor. Não houve novo envio.' : `O provedor aceitou os PDFs e o rascunho CNAB para ${mailReviewRecipient}. Confira o recebimento; nenhum pagamento foi enviado ao banco.`)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Envio sem confirmação. Confira a caixa remetente antes de tentar novamente.')
    } finally { sending.current = false; setSendingReview(false) }
  }
  const downloadReview = () => {
    if (!rows?.length || !window.confirm('Baixar rascunho CNAB para conferencia? Datas e Pix incompletos ficam em branco. NAO IMPORTAR NO BANCO. Nenhuma Smart a pagar sera excluida.')) return
    setError(''); setNotice('')
    try {
      const url = URL.createObjectURL(new Blob([reviewCnab(rows)], { type: 'text/plain;charset=utf-8' })), link = document.createElement('a')
      link.href = url; link.download = 'RASCUNHO_CNAB_NAO_IMPORTAR_NO_BANCO.txt'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      setNotice('Rascunho CNAB baixado somente para conferencia. NAO IMPORTAR NO BANCO. Nenhum pagamento enviado.')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Nao foi possivel gerar o rascunho CNAB.') }
  }
  return <section className="mef-email mef-cnab" aria-label="CNAB Banco Inter">
    <h2>CNAB Banco Inter</h2>
    <p>Inclui somente os valores de <strong>+Envios paga para Smart</strong> deste fechamento confirmado.</p>
    <button type="button" onClick={() => void preview()} disabled={loading}>{rows ? 'Atualizar dados Pix' : 'Preparar CNAB'}</button>
    {loading && <p role="status">Consultando os dados Pix…</p>}
    {error && <p className="mef-error" role="alert">{error}</p>}
    {notice && <p className="mef-notice" role="status">{notice}</p>}
    {isAdmin && <details>
      <summary>Enviar documentos para revisão</summary>
      <p>Envia os PDFs reais e um rascunho CNAB somente para {mailReviewRecipient}. Pix pendentes e datas ficam em branco. O rascunho NÃO pode ser importado no banco. Os destinatários das Smarts não são alterados.</p>
      <button type="button" disabled={sendingReview || reviewSent || loading} onClick={() => void sendReview()}>{sendingReview ? 'Enviando revisão…' : reviewSent ? 'Revisão aceita pelo provedor' : 'Enviar PDFs e rascunho CNAB'}</button>
    </details>}
    {rows && !rows.length && <p>Nenhuma Smart a pagar neste fechamento.</p>}
    {!!rows?.length && <>
      <p role="status"><strong>{rows.length} Smart(s) · {maisEnviosMoney(total)} · {pending} pendência(s)</strong></p>
      <button type="button" onClick={downloadReview}>Baixar rascunho CNAB (nao bancario)</button>
      <p>O rascunho pode ser baixado com Pix incompleto, mas nao pode ser importado no banco. Para pagamento, complete os dados e use Baixar CNAB Banco Inter abaixo.</p>
      {pending > 0 && <p>Cadastre o Pix em <Link to="/cadastros/mais-envios">Cadastros Mais Envios</Link> e depois atualize a prévia. Sem Pix próprio da Smart, a prévia ainda pode buscar em <Link to="/cadastros">Cadastros Drop off</Link> pelo CNPJ vinculado. Se não houver um cadastro correspondente, confira o nome da Smart ou complete os dados do titular só nesta prévia.</p>}
      <div className="mef-contact-grid">{rows.map((row, index) => {
        const issue = beneficiaryIssue(row.beneficiary)
        const { key, type, holder, document } = row.beneficiary
        return <fieldset key={row.smart}>
          <legend>{row.smart} — {maisEnviosMoney(row.cents)}</legend>
          <p>{row.source}</p>
          <p className={`mef-state ${issue ? '' : 'mef-confirmed'}`}>{issue ? `Pendente: ${issue}` : 'Dados completos — conferir antes de baixar'}</p>
          <details open={issue ? true : undefined}>
            <summary>Dados do beneficiário</summary>
            <label>Chave Pix<input autoComplete="off" value={key} maxLength={99} onChange={event => edit(index, { key: event.target.value })}/></label>
            <label>Tipo da chave Pix<select value={type} onChange={event => {
              const value = event.target.value
              const selected = Object.keys(pixTypes).find((option): option is keyof typeof pixTypes => option === value)
              edit(index, { type: selected ?? '' })
            }}><option value="">Selecionar</option>{Object.keys(pixTypes).map(option => <option key={option}>{option}</option>)}</select></label>
            <label>Titular do Pix<input autoComplete="off" value={holder} maxLength={150} onChange={event => edit(index, { holder: event.target.value })}/></label>
            <label>CPF/CNPJ do titular<input autoComplete="off" inputMode="numeric" value={document} maxLength={22} onChange={event => edit(index, { document: event.target.value })}/></label>
          </details>
        </fieldset>
      })}</div>
      <label>Data de pagamento<input type="date" value={date} onChange={event => { setDate(event.target.value); setReviewed(false) }}/></label>
      <label className="mef-cnab-review"><input type="checkbox" checked={reviewed} disabled={pending > 0 || !date} onChange={event => setReviewed(event.target.checked)}/> Conferi a data, os valores e os titulares de todas as chaves Pix. Antes de importar no banco, vou conferir se o lote já foi enviado.</label>
      <button type="button" className="primary compact" disabled={pending > 0 || !date || !reviewed} onClick={download}>Baixar CNAB Banco Inter</button>
    </>}
  </section>
}
