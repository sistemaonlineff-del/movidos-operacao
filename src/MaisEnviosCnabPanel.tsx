import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { downloadCnabPayments } from './cnabInter'
import { beneficiaryIssue, loadSmartCnab, pixTypes, smartCnabPayments, type Beneficiary, type CnabRow, type SmartRegistration } from './maisEnviosCnab'
import { maisEnviosSmartKey, type MaisEnviosClosing } from './maisEnviosClosing'
import { maisEnviosMoney } from './maisEnviosReport'
import { mailReviewRecipient } from './maisEnviosRecipients'
import { reviewCnab } from './maisEnviosCnabReview'
import { useAccess } from './access'

export default function MaisEnviosCnabPanel({ closing }: { closing: MaisEnviosClosing }) {
  const { isAdmin, can } = useAccess()
  const sending = useRef(false)
  const [sendingReview, setSendingReview] = useState(false)
  const [reviewSent, setReviewSent] = useState(false)
  const [rows, setRows] = useState<CnabRow[] | null>(null)
  const [registrations, setRegistrations] = useState<SmartRegistration[]>([])
  const [chosenLinks, setChosenLinks] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [date, setDate] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [editing, setEditing] = useState(false)
  const pending = rows?.filter(row => beneficiaryIssue(row.beneficiary)).length ?? 0
  const total = rows?.reduce((sum, row) => sum + row.cents, 0) ?? 0
  const unsavedLinks = rows?.some(row => chosenLinks[row.smart] !== undefined && chosenLinks[row.smart] !== (row.registrationId ?? '')) ?? false

  const preview = async () => {
    if (loading || sending.current || ((editing || unsavedLinks) && !window.confirm('Atualizar a prévia e descartar os dados e vínculos ainda não salvos?'))) return
    setRows(null); setLoading(true); setError(''); setNotice(''); setReviewed(false); setEditing(false)
    try {
      if (!supabase) throw new Error('Conexão indisponível.')
      const data = await loadSmartCnab(supabase, closing)
      setRows(data.rows); setRegistrations(data.registrations); setChosenLinks({})
    }
    catch { setError('Não foi possível consultar os dados Pix. Confira o acesso, a conexão e a migração 20261216130000_mais_envios_cnab_links.sql antes de atualizar.') }
    finally { setLoading(false) }
  }
  const edit = (index: number, patch: Partial<Beneficiary>) => {
    setEditing(true); setReviewed(false); setNotice(''); setError('')
    setRows(current => current?.map((row, i) => i === index ? { ...row, beneficiary: { ...row.beneficiary, ...patch }, source: 'Dados informados nesta prévia' } : row) ?? null)
  }
  const saveLink = async (row: CnabRow) => {
    if (loading || sending.current || !supabase) return
    const registration = registrations.find(item => item.id === chosenLinks[row.smart])
    if (!registration) { setError('Selecione o cadastro correspondente a esta Smart.'); return }
    if (!window.confirm(`Vincular ${row.smart} ao cadastro ${registration.smart} (${registration.responsavel || 'responsavel nao informado'}) neste fechamento? O Pix sera lido desse cadastro, sem mudar valores nem o snapshot original. Outros ajustes e selecoes nao salvos desta previa serao descartados.`)) return
    sending.current = true; setLoading(true); setRows(null); setReviewed(false); setError(''); setNotice('')
    let saved = false
    try {
      const result = await supabase.rpc('save_mais_envios_cnab_link', {
        p_closing_id: closing.id, p_smart_key: maisEnviosSmartKey(row.smart),
        p_registration_id: registration.id, p_expected: row.linkRegistrationId ?? null,
      })
      if (result.error) throw result.error
      if (result.data !== registration.id) throw new Error('Vinculo sem confirmacao. Atualize antes de tentar novamente.')
      saved = true
      const data = await loadSmartCnab(supabase, closing)
      setRows(data.rows); setRegistrations(data.registrations); setChosenLinks({}); setEditing(false)
      setNotice('Vinculo salvo neste fechamento. Pix carregado do cadastro; confira os dados e a data antes de baixar o CNAB. Nenhum pagamento enviado.')
    } catch (failure) {
      const detail = failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : 'Nao foi possivel confirmar o vinculo.'
      setError(`${saved ? 'Vinculo salvo, mas a atualizacao da previa falhou. ' : ''}${detail} Atualize a previa antes de continuar.`)
    } finally { sending.current = false; setLoading(false) }
  }
  const download = () => {
    if (!rows || pending || !reviewed || unsavedLinks) return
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
    if (sending.current || reviewSent || unsavedLinks) return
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
    if (unsavedLinks || !rows?.length || !window.confirm('Baixar rascunho CNAB para conferencia? Datas e Pix incompletos ficam em branco. NAO IMPORTAR NO BANCO. Nenhuma Smart a pagar sera excluida.')) return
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
      <button type="button" disabled={sendingReview || reviewSent || loading || unsavedLinks} onClick={() => void sendReview()}>{sendingReview ? 'Enviando revisão…' : reviewSent ? 'Revisão aceita pelo provedor' : 'Enviar PDFs e rascunho CNAB'}</button>
    </details>}
    {rows && !rows.length && <p>Nenhuma Smart a pagar neste fechamento.</p>}
    {!!rows?.length && <>
      <p role="status"><strong>{rows.length} Smart(s) · {maisEnviosMoney(total)} · {pending} pendência(s)</strong></p>
      <label>Data de pagamento<input type="date" value={date} onChange={event => { setDate(event.target.value); setReviewed(false) }}/></label>
      <label className="mef-cnab-review"><input type="checkbox" checked={reviewed} disabled={pending > 0 || !date || unsavedLinks} onChange={event => setReviewed(event.target.checked)}/> Conferi a data, os valores e os titulares de todas as chaves Pix. Antes de importar no banco, vou conferir se o lote já foi enviado.</label>
      <button type="button" className="primary compact" disabled={pending > 0 || !date || !reviewed || unsavedLinks} onClick={download}>Baixar CNAB Banco Inter</button>
      {unsavedLinks && <p className="mef-error">Ha um vinculo selecionado e ainda nao salvo. Salve o vinculo ou restaure a selecao antes de baixar.</p>}
      {pending > 0 && <p>O CNAB bancario esta bloqueado por {pending} pendencia(s). Se o Pix ja foi cadastrado com outro nome, selecione o cadastro correto abaixo e clique em Salvar vinculo. Nao precisa cadastrar o Pix novamente.</p>}
      <details><summary>Rascunho de conferencia (nao bancario)</summary>
        <button type="button" disabled={unsavedLinks} onClick={downloadReview}>Baixar rascunho CNAB (nao bancario)</button>
        <p>Somente para conferencia: Pix incompletos e datas ficam em branco. NAO IMPORTAR NO BANCO. Para pagamento, use Baixar CNAB Banco Inter acima.</p>
      </details>
      {pending > 0 && <details className="ui-help"><summary>Ajuda com os dados Pix</summary><p>Cadastre o Pix em <Link to="/cadastros/mais-envios">Cadastros Mais Envios</Link> e depois atualize a prévia. Sem Pix próprio da Smart, a prévia ainda pode buscar em <Link to="/cadastros">Cadastros Drop off</Link> pelo CNPJ vinculado. Se não houver um cadastro correspondente, confira o nome da Smart ou complete os dados do titular só nesta prévia.</p></details>}
      <div className="mef-contact-grid">{rows.map((row, index) => {
        const issue = beneficiaryIssue(row.beneficiary)
        const { key, type, holder, document } = row.beneficiary
        return <fieldset key={row.smart}>
          <legend>{row.smart} — {maisEnviosMoney(row.cents)}</legend>
          {issue && <p>{row.source}</p>}
          {row.registrationName && row.registrationName !== row.smart && <p>Cadastro: {row.registrationName}</p>}
          {row.registrationId && can('cadastros_edit') && <Link to={`/cadastros/mais-envios/novo?edit=${encodeURIComponent(row.registrationId)}`}>Editar Pix no cadastro</Link>}
          <details open={!row.registrationId ? true : undefined}><summary>Vincular cadastro existente</summary>
            <label>Cadastro para esta Smart<select aria-label={`Cadastro CNAB ${row.smart}`} value={chosenLinks[row.smart] ?? row.registrationId ?? ''} disabled={loading || sendingReview} onChange={event => {
              setChosenLinks(value => ({ ...value, [row.smart]: event.target.value })); setReviewed(false)
            }}><option value="">Selecionar cadastro</option>{registrations.map(registration => <option key={registration.id} value={registration.id}>{registration.smart} — {registration.responsavel || 'responsavel nao informado'}</option>)}</select></label>
            <button type="button" disabled={loading || sendingReview || !chosenLinks[row.smart] || chosenLinks[row.smart] === row.registrationId} onClick={() => void saveLink(row)}>Salvar vinculo</button>
            <p>Salvo neste fechamento, sem alterar o nome ou o Pix do cadastro.</p>
          </details>
          <p className={`mef-state ${issue ? '' : 'mef-confirmed'}`}>{issue ? `Pendente: ${issue}` : 'Dados completos — conferir antes de baixar'}</p>
          <details open={issue ? true : undefined}>
            <summary>Dados do beneficiário</summary>
            {!issue && <p>{row.source}</p>}
            <p>Alteracoes manuais abaixo valem somente para esta previa. Para guardar o Pix, edite o cadastro Mais Envios e atualize os dados.</p>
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
    </>}
  </section>
}
