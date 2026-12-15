import { useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { downloadCnabPayments } from './cnabInter'
import { beneficiaryIssue, cnabTargets, fallbackDropCnabDocuments, pixTypes, prepareSmartCnab, smartCnabPayments, type Beneficiary, type CnabRow, type DropPix, type SmartRegistration } from './maisEnviosCnab'
import type { MaisEnviosClosing } from './maisEnviosClosing'
import { maisEnviosMoney } from './maisEnviosReport'

async function loadRows(closing: MaisEnviosClosing) {
  if (!supabase) throw new Error('Conexão indisponível.')
  const db = supabase
  const registrations: SmartRegistration[] = []
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db.from('mais_envios_registrations').select('id,smart,cnpj,pix_key,pix_key_type,pix_holder_name,pix_holder_document').order('id').range(offset, offset + 99)
    if (error) throw error
    registrations.push(...data)
    if (data.length < 100) break
  }
  const targets = cnabTargets(closing, registrations)
  const docs = fallbackDropCnabDocuments(targets)
  const drops: DropPix[] = []
  for (let start = 0; start < docs.length; start += 5) {
    // Match the complete CNPJ, including legacy formatted values, without reading unrelated Pix data.
    const filters = docs.slice(start, start + 5).map(doc => `cnpj.match.^[ ./-]*${[...doc].join('[ ./-]*')}[ ./-]*$`).join(',')
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await db.from('drops').select('cnpj,cpf,pix_key,pix_holder_name,pix_key_type,is_active')
        .eq('registration_type', 'drop_off').or(filters).order('id').range(offset, offset + 99)
      if (error) throw error
      drops.push(...data)
      if (data.length < 100) break
    }
  }
  return prepareSmartCnab(targets, drops)
}

export default function MaisEnviosCnabPanel({ closing }: { closing: MaisEnviosClosing }) {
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
    try { setRows(await loadRows(closing)) }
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
  return <section className="mef-email mef-cnab" aria-label="CNAB Banco Inter">
    <h2>CNAB Banco Inter</h2>
    <p>Inclui somente os valores de <strong>+Envios paga para Smart</strong> deste fechamento confirmado.</p>
    <button type="button" onClick={() => void preview()} disabled={loading}>{rows ? 'Atualizar dados Pix' : 'Preparar CNAB'}</button>
    {loading && <p role="status">Consultando os dados Pix…</p>}
    {error && <p className="mef-error" role="alert">{error}</p>}
    {notice && <p className="mef-notice" role="status">{notice}</p>}
    {rows && !rows.length && <p>Nenhuma Smart a pagar neste fechamento.</p>}
    {!!rows?.length && <>
      <p role="status"><strong>{rows.length} Smart(s) · {maisEnviosMoney(total)} · {pending} pendência(s)</strong></p>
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
