import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from './lib/supabase'
import { assertMaisEnviosClosing, maisEnviosSmartKey, maisEnviosSummaries, type MaisEnviosClosing } from './maisEnviosClosing'
import { maisEnviosMoney } from './maisEnviosReport'

type History = { revision: number; original_packages: number; previous_packages: number; packages: number; reason: string; created_by: string; created_at: string }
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
  const packages = /^\d+$/.test(quantity) ? Number(quantity) : NaN
  const valid = Number.isInteger(packages) && packages >= 0 && packages <= 2147483647 && packages !== current?.packages && reason.trim().length >= 5 && reason.trim().length <= 1000
  const proposed = open && valid ? maisEnviosSummaries(closing.rows, closing.period, [
    ...(closing.quantity_adjustments ?? []).filter(item => item.smart_key !== key),
    { smart_key: key, packages, reason: reason.trim(), revision: (closing.quantity_revision ?? 0) + 1 },
  ]).find(row => maisEnviosSmartKey(row.smart) === key) : null
  useEffect(() => {
    if (!open) return
    let active = true
    setLoading(true); setFailed(false); setError('')
    const load = async () => {
      try {
        if (!supabase) throw new Error('Conexao indisponivel.')
        const result = await supabase.from('mais_envios_quantity_history').select('revision,original_packages,previous_packages,packages,reason,created_by,created_at')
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
    if (!window.confirm(`Corrigir ${smart} de ${current.packages} para ${packages} pacotes?\nResultado: ${maisEnviosMoney(proposed.resultCents)} - ${proposed.direction}\n\nO original sera preservado. A previa CNAB sera descartada e devera ser gerada novamente. Nenhum e-mail ou pagamento sera enviado automaticamente.`)) return
    lock.current = true; setSaving(true); setError('')
    try {
      const result = await supabase.rpc('correct_mais_envios_quantity', {
        p_closing_id: closing.id, p_smart_key: key, p_packages: packages, p_reason: reason.trim(), p_expected_revision: closing.quantity_revision ?? 0,
      })
      if (result.error) throw result.error
      const updated: MaisEnviosClosing = result.data
      if (!updated || updated.id !== closing.id || updated.quantity_revision !== (closing.quantity_revision ?? 0) + 1 ||
        !updated.quantity_adjustments?.some(item => item.smart_key === key && item.packages === packages && item.reason === reason.trim())) {
        throw new Error('O banco nao confirmou a correcao esperada. Atualize antes de tentar novamente.')
      }
      assertMaisEnviosClosing(updated)
      onSaved(updated); setOpen(false)
    } catch (failure) { setError(`${errorMessage(failure)} Nenhum reenvio foi solicitado. Confira a quantidade salva antes de repetir.`) }
    finally { lock.current = false; setSaving(false) }
  }
  return <>
    <button type="button" disabled={disabled} aria-label={`Editar quantidade ${smart}`} onClick={() => {
      setQuantity(String(current?.packages ?? 0)); setReason(''); setHistory([]); setOpen(true)
    }}>Editar quantidade</button>
    {open && createPortal(<dialog ref={dialog} className="modal mef-quantity-modal" aria-label={`Corrigir quantidade ${smart}`} onCancel={event => { event.preventDefault(); if (!lock.current) setOpen(false) }}>
      <h2>Corrigir quantidade - {smart}</h2>
      <p>Base original: {current?.originalPackages} pacotes. Quantidade atual: {current?.packages}.</p>
      <p>Informe a quantidade conferida. As linhas importadas nao serao inventadas nem apagadas. O motivo aparecera no PDF.</p>
      <label>Quantidade corrigida<input autoFocus aria-label="Quantidade corrigida" type="number" min="0" max="2147483647" step="1" value={quantity} disabled={saving} onChange={event => setQuantity(event.target.value)}/></label>
      <label>Motivo da correcao<textarea aria-label="Motivo da correcao" minLength={5} maxLength={1000} value={reason} disabled={saving} onChange={event => setReason(event.target.value)}/></label>
      {proposed && <p role="status">Novo resultado: {maisEnviosMoney(proposed.resultCents)} - {proposed.direction}</p>}
      <p>Depois de salvar, confira o PDF e use Enviar ou Reenviar correcao. Se ja gerou CNAB, nao use o arquivo antigo. Se ja enviou ao banco, confira o pagamento antes de gerar outro.</p>
      {loading && <p role="status">Consultando historico...</p>}
      {error && <p role="alert" className="mef-error">{error}</p>}
      {!loading && !failed && <details><summary>Historico de alteracoes (ultimas 50)</summary>
        {!history.length ? <p>Nenhuma correcao anterior.</p> : <ol>{history.map(item => <li key={item.revision}>
          Revisao {item.revision}: {item.previous_packages} para {item.packages} pacotes<br/>
          {item.reason}<br/><small>{new Date(item.created_at).toLocaleString('pt-BR')} - Usuario {item.created_by}</small>
        </li>)}</ol>}
      </details>}
      <div className="modal-actions"><button type="button" disabled={saving} onClick={() => setOpen(false)}>Cancelar</button>
        <button type="button" className="primary compact" disabled={disabled || saving || loading || failed || !valid} onClick={() => void save()}>{saving ? 'Salvando...' : 'Salvar correcao'}</button></div>
    </dialog>, document.body)}
  </>
}
