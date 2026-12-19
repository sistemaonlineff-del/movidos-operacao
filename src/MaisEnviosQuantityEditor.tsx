import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from './lib/supabase'
import { assertMaisEnviosClosing, maisEnviosEffectiveRows, maisEnviosSmartKey, maisEnviosSummaries, type MaisEnviosClosing, type MaisEnviosValidityEdits } from './maisEnviosClosing'
import { maisEnviosMarketHeaders, maisEnviosMoney, maisEnviosPostingHeaders, maisEnviosReportCells } from './maisEnviosReport'

type History = { revision: number; original_packages: number; previous_packages: number; packages: number; reason: string; created_by: string; created_at: string; validity_edits: MaisEnviosValidityEdits | null }
const errorMessage = (error: unknown) => error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Nao foi possivel confirmar a correcao. Atualize antes de tentar novamente.'

export default function MaisEnviosQuantityEditor({ closing, current, disabled, onSaved }: {
  closing: MaisEnviosClosing; current: ReturnType<typeof maisEnviosSummaries>[number]; disabled: boolean; onSaved: (closing: MaisEnviosClosing) => void
}) {
  const [open, setOpen] = useState(false), [quantity, setQuantity] = useState(''), [reason, setReason] = useState('')
  const [history, setHistory] = useState<History[]>([]), [error, setError] = useState('')
  const [loading, setLoading] = useState(false), [failed, setFailed] = useState(false), [saving, setSaving] = useState(false)
  const lock = useRef(false)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { if (open) dialog.current?.showModal() }, [open])
  const smart = current.smart, key = maisEnviosSmartKey(smart)
  const [edits, setEdits] = useState<MaisEnviosValidityEdits>({})
  const original = current.adjustment?.validity_edits
  const baseline = original ?? {}
  const byCode = Object.keys(edits).length !== Object.keys(baseline).length || Object.entries(edits).some(([id, value]) => baseline[id] !== value)
  const rows = open ? closing.rows.filter(row => maisEnviosSmartKey(row.smart) === key) : []
  const overrides = { smart_key: key, packages: 0, reason: reason.trim(), revision: (closing.quantity_revision ?? 0) + 1, validity_edits: edits }
  const effective = maisEnviosEffectiveRows(rows, [overrides])
  const packages = byCode ? effective.filter(row => row.kind === 'marketplace' && row.validity === 'valid').length : /^\d+$/.test(quantity) ? Number(quantity) : NaN
  const valid = Number.isInteger(packages) && packages >= 0 && packages <= 2147483647 && (byCode || (!original && packages !== current.packages)) && reason.trim().length >= 5 && reason.trim().length <= 1000
  const proposed = open && valid ? maisEnviosSummaries(rows, closing.period, [
    byCode ? { ...overrides, packages } : { smart_key: key, packages, reason: reason.trim(), revision: overrides.revision },
  ])[0] : null
  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true); setFailed(false); setError('')
    const load = async () => {
      try {
        if (!supabase) throw new Error('Conexao indisponivel.')
        const result = await supabase.from('mais_envios_quantity_history').select('revision,original_packages,previous_packages,packages,reason,created_by,created_at,validity_edits')
          .eq('closing_id', closing.id).eq('smart_key', key).order('revision', { ascending: false }).limit(50)
        if (result.error) throw result.error
        if (active) setHistory(result.data)
      } catch (failure) {
        if (active) { setFailed(true); setError(`Nao foi possivel consultar o historico. Confira a migracao 20261216190000_mais_envios_quantity_corrections.sql. ${errorMessage(failure)}`) }
      } finally { if (active) setLoading(false) }
    }
    void load()
    return () => { active = false }
  }, [open, closing.id, key])
  const save = async () => {
    if (!supabase || disabled || !valid || !proposed || loading || failed || lock.current) return
    const action = byCode ? `Salvar a correção de validade dos códigos de ${smart}?` : `Corrigir ${smart} de ${current.packages} para ${packages} pacotes?`
    if (!window.confirm(`${action}\nResultado: ${maisEnviosMoney(proposed.resultCents)} - ${proposed.direction}\n\nO original sera preservado. A previa CNAB sera descartada e devera ser gerada novamente. Nenhum e-mail ou pagamento sera enviado automaticamente.`)) return
    lock.current = true; setSaving(true); setError('')
    try {
      const args = { p_closing_id: closing.id, p_smart_key: key, p_reason: reason.trim(), p_expected_revision: closing.quantity_revision ?? 0 }
      const result = byCode ? await supabase.rpc('correct_mais_envios_validity', { ...args, p_edits: edits })
        : await supabase.rpc('correct_mais_envios_quantity', { ...args, p_packages: packages })
      if (result.error) throw result.error
      const updated: MaisEnviosClosing = result.data
      const saved = updated?.quantity_adjustments?.find(item => item.smart_key === key)
      if (!updated || updated.id !== closing.id || updated.quantity_revision !== (closing.quantity_revision ?? 0) + 1 ||
        !saved || saved.revision !== updated.quantity_revision || saved.packages !== packages || saved.reason !== reason.trim() ||
        (byCode && (!saved.validity_edits || Object.keys(saved.validity_edits).length !== Object.keys(edits).length ||
          Object.entries(edits).some(([id, value]) => saved.validity_edits?.[id] !== value)))) {
        throw new Error('O banco nao confirmou a correcao esperada. Atualize antes de tentar novamente.')
      }
      assertMaisEnviosClosing(updated)
      onSaved(updated); setOpen(false)
    } catch (failure) { setError(`${errorMessage(failure)} Nenhum reenvio foi solicitado. Confira a quantidade salva antes de repetir.`) }
    finally { lock.current = false; setSaving(false) }
  }
  return <>
    <button type="button" disabled={disabled} aria-label={`Editar quantidade ${smart}`} onClick={() => {
      setEdits(original ?? {}); setQuantity(String(current.packages)); setReason(''); setHistory([]); setOpen(true)
    }}>Editar quantidade</button>
    {open && createPortal(<dialog ref={dialog} className="modal mef-quantity-modal" aria-label={`Corrigir quantidade ${smart}`} onCancel={event => { event.preventDefault(); if (!lock.current) setOpen(false) }}>
      <h2>Corrigir quantidade - {smart}</h2>
      <p>Base original: {current?.originalPackages} pacotes. Quantidade atual: {current?.packages}.</p>
      <p>Edite a coluna Válido? para recalcular pelos códigos. Isso substitui eventual ajuste manual de quantidade. A base original é preservada.</p>
      {(['posting', 'marketplace'] as const).map(kind => {
        const headers = kind === 'posting' ? maisEnviosPostingHeaders : maisEnviosMarketHeaders
        const records = effective.filter(row => row.kind === kind)
        const validityColumn = kind === 'posting' ? 10 : 9
        return <section key={kind}><h3>{kind === 'posting' ? 'Postagens pagas' : 'Objetos Marketplace'}</h3>
          {records.length ? <div className="mef-code-table" tabIndex={0} aria-label={kind === 'posting' ? 'Códigos de postagem' : 'Códigos de marketplace'}><table><thead><tr>{headers.map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
            <tbody>{records.map(row => <tr key={row.id}>{maisEnviosReportCells(row).map((value, index) => <td key={index}>{index === validityColumn && row.validity !== 'duplicate'
              ? <select aria-label={`Válido? ${row.code}`} value={row.validity} disabled={saving} onChange={event => {
                const value = event.target.value === 'valid' ? 'valid' : 'invalid'
                const source = closing.rows.find(item => item.id === row.id)
                setEdits(previous => { const next = { ...previous }; if (source?.validity === value) delete next[row.id]; else next[row.id] = value; return next })
              }}><option value="valid">Sim</option><option value="invalid">Não</option></select> : value || '-'}</td>)}</tr>)}</tbody></table></div>
            : <p>Nenhum registro encontrado.</p>}
        </section>
      })}
      <label>Quantidade corrigida<input aria-label="Quantidade corrigida" type="number" min="0" max="2147483647" step="1" value={byCode ? packages : quantity} disabled={saving || byCode || !!original} onChange={event => setQuantity(event.target.value)}/></label>
      <label>Motivo da correcao<textarea aria-label="Motivo da correcao" minLength={5} maxLength={1000} value={reason} disabled={saving} onChange={event => setReason(event.target.value)}/></label>
      {proposed && <p role="status">Novo resultado: {maisEnviosMoney(proposed.resultCents)} - {proposed.direction}</p>}
      <p>Depois de salvar, confira o PDF e use Enviar ou Reenviar correcao. Se ja gerou CNAB, nao use o arquivo antigo. Se ja enviou ao banco, confira o pagamento antes de gerar outro.</p>
      {loading && <p role="status">Consultando historico...</p>}
      {error && <p role="alert" className="mef-error">{error}</p>}
      {!loading && !failed && <details><summary>Historico de alteracoes (ultimas 50)</summary>
        {!history.length ? <p>Nenhuma correcao anterior.</p> : <ol>{history.map(item => <li key={item.revision}>
          Revisao {item.revision}: {item.previous_packages} para {item.packages} pacotes{item.validity_edits !== null && item.validity_edits !== undefined ? ' · validade por código' : ''}<br/>
          {item.reason}<br/><small>{new Date(item.created_at).toLocaleString('pt-BR')} - Usuario {item.created_by}</small>
        </li>)}</ol>}
      </details>}
      <div className="modal-actions"><button type="button" disabled={saving} onClick={() => setOpen(false)}>Cancelar</button>
        <button type="button" className="primary compact" disabled={disabled || saving || loading || failed || !valid} onClick={() => void save()}>{saving ? 'Salvando...' : 'Salvar correcao'}</button></div>
    </dialog>, document.body)}
  </>
}
