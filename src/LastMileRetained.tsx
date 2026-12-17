import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAccess } from './access'
import { supabase } from './lib/supabase'
import { assertRetainedSnapshot, previewRetained, readRetainedFiles, retainedExport, retainedHeaders, retainedPath, retainedToday, sortRetained, type RetainedBatch, type RetainedRow, type RetainedSnapshot } from './lastMileRetainedData'
import './last-mile-retained.css'

const failureText = (failure: unknown) => failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : 'Não foi possível concluir. Atualize a lista antes de repetir.'
async function request(name: string, params: Record<string, unknown> = {}): Promise<RetainedSnapshot> {
  if (!supabase) throw new Error('Conexão indisponível.')
  const response = await supabase.rpc(name, params)
  if (response.error) throw new Error(`${response.error.message} Confira a migração 20261217110000_last_mile_retained.sql se a função não existir.`)
  assertRetainedSnapshot(response.data)
  return response.data
}
type History = { revision: number; before_value: RetainedRow | null; after_value: RetainedRow; changed_by: string; changed_at: string }
export default function LastMileRetained() {
  const { canScreen } = useAccess(), allowed = canScreen(retainedPath)
  const [snapshot, setSnapshot] = useState<RetainedSnapshot | null>(null), [batch, setBatch] = useState<RetainedBatch | null>(null)
  const [busy, setBusy] = useState(false), [needsRefresh, setNeedsRefresh] = useState(false), [complete, setComplete] = useState(false)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [search, setSearch] = useState(''), [status, setStatus] = useState(''), [analysis, setAnalysis] = useState(''), [page, setPage] = useState(0)
  const [editing, setEditing] = useState<{ shipment: string; handling: string; analysis: string } | null>(null)
  const [history, setHistory] = useState<History[] | null>(null)
  const lock = useRef(false), dialog = useRef<HTMLDialogElement>(null)
  const ready = Boolean(snapshot && !needsRefresh), rows = snapshot?.rows ?? []
  const saved = rows.find(row => row.shipment === editing?.shipment)
  const dirty = Boolean(editing && saved && (editing.handling !== saved.handling || editing.analysis !== saved.analysis))
  useEffect(() => {
    if (!allowed) return
    let active = true
    void request('read_last_mile_retained').then(value => { if (active) setSnapshot(value) }).catch(failure => { if (active) setError(failureText(failure)) })
    return () => { active = false }
  }, [allowed])
  useEffect(() => { if (editing) dialog.current?.showModal() }, [Boolean(editing)])
  useEffect(() => {
    if (!dirty && !batch && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, batch, busy])
  const run = async (action: () => Promise<void>, writing = false) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try { await action() }
    catch (failure) {
      if (writing) setNeedsRefresh(true)
      setError(`${failureText(failure)}${writing ? ' Atualize a lista para conferir o que ficou salvo antes de tentar novamente.' : ''}`)
    } finally { lock.current = false; setBusy(false) }
  }
  const refresh = () => run(async () => {
    setSnapshot(await request('read_last_mile_retained')); setNeedsRefresh(false); setComplete(false)
    setNotice('Lista atualizada. Confira os valores salvos e a prévia antes de confirmar alterações.')
  })
  const prepare = (files: File[]) => run(async () => {
    setBatch(null); setComplete(false)
    if (files.reduce((sum, file) => sum + file.size, 0) > 80 * 1024 * 1024) throw new Error('Selecione relatórios de até 80 MB no total.')
    const input = []
    for (const file of files) input.push({ name: file.name, bytes: await file.arrayBuffer() })
    setBatch(await readRetainedFiles(input)); setNotice('Prévia preparada. Nenhum registro foi alterado.')
  })
  const preview = snapshot && batch ? previewRetained(snapshot.rows, batch, retainedToday()) : null
  const confirmImport = () => run(async () => {
    if (!ready || !snapshot || !batch || !preview || !complete) throw new Error('Confira a prévia e confirme os relatórios completos.')
    if (!window.confirm(`Importar ${batch.categories.join(' e ')}?\n${preview.added} novos, ${preview.updated} atualizados, ${preview.removed} saíram da lista.\n\nAs análises dos ausentes dessas categorias serão substituídas pela mensagem de saída; os valores anteriores ficam no histórico. As outras categorias não serão encerradas. Confirme somente relatórios completos.`)) return
    setSnapshot(await request('import_last_mile_retained', { p_batch: batch, p_expected_revision: snapshot.revision, p_complete: true }))
    setBatch(null); setComplete(false); setNeedsRefresh(false); setPage(0); setNotice('Importação salva na lista compartilhada. Nenhum e-mail ou pagamento enviado.')
  }, true)
  const saveNotes = () => run(async () => {
    if (!editing || !snapshot || !ready) throw new Error('Atualize a lista e confira as anotações salvas.')
    if (!window.confirm(`Salvar tratativas e análise da remessa ${editing.shipment}? Confira os valores salvos antes de substituir as anotações.`)) return
    setSnapshot(await request('save_last_mile_retained_notes', { p_shipment: editing.shipment, p_handling: editing.handling, p_analysis: editing.analysis, p_expected_revision: snapshot.revision }))
    setEditing(null); setNotice('Tratativas e análise salvas no sistema.')
  }, true)
  const exportFile = () => run(async () => {
    const current = await request('read_last_mile_retained')
    setSnapshot(current); setNeedsRefresh(false)
    const bytes = await retainedExport(current.rows)
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob), link = document.createElement('a')
    link.href = url; link.download = `Retidos_Sem_Movim_${retainedToday().split('-').reverse().join('')}_FVZPA-SP.xlsx`; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('Excel gerado somente com os pacotes sem análise. Os filtros da tela não limitam a exportação.')
  })
  const showHistory = () => run(async () => {
    if (!supabase || !editing) throw new Error('Selecione uma remessa.')
    const result = await supabase.from('last_mile_retained_history').select('revision,before_value,after_value,changed_by,changed_at').eq('shipment', editing.shipment).order('revision', { ascending: false }).limit(50)
    if (result.error) throw result.error
    setHistory(result.data)
  })
  const closeEditor = () => { if (!busy && (!dirty || window.confirm('Descartar as anotações ainda não salvas?'))) setEditing(null) }
  const filtered = sortRetained(rows).filter(row => (!status || row.status === status) &&
    (!analysis || (analysis === 'empty' ? !row.analysis.trim() : Boolean(row.analysis.trim()))) &&
    (!search.trim() || [row.shipment, row.responsible, row.problem, row.handling, row.analysis].some(value => value.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')))))
  const pages = Math.max(1, Math.ceil(filtered.length / 50)), currentPage = Math.min(page, pages - 1)
  if (!allowed) return <section className="card"><h2>Sem permissão</h2></section>
  return <section className="lm-retained">
    <header><h1>Retidos e sem movimentação</h1><p>F VZPA-SP · Lista compartilhada, com tratativas e análises salvas no sistema.</p></header>
    <div className="lm-retained-actions">
      <button type="button" disabled={busy} onClick={() => void refresh()}>Atualizar lista</button>
      <label className="lm-retained-upload">Importar relatórios JMS<input aria-label="Importar relatórios JMS" type="file" accept=".xlsx,.xlsm,.xls" multiple disabled={busy || !ready} onChange={event => {
        const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void prepare(files)
      }}/></label>
      <button type="button" disabled={busy || !ready || Boolean(batch) || !rows.some(row => !row.analysis.trim())} onClick={() => void exportFile()}>Exportar sem análise</button>
    </div>
    {!snapshot && !error && <p role="status">Carregando lista...</p>}
    {!editing && error && <p role="alert">{error}</p>}
    {!editing && notice && <p role="status">{notice}</p>}
    <details className="ui-help"><summary>Regras da importação e exportação</summary>
      <p>Selecione juntos todos os relatórios completos das categorias que deseja atualizar. Somente F VZPA-SP entra na lista; novos pacotes precisam ter pelo menos 4 dias. Remessas existentes atualizam dias e status, preservando tratativas, data, responsável e problema originais.</p>
      <p>Duplicadas: Retido tem prioridade; na mesma categoria vale o maior número de dias. Ausentes recebem a mensagem de saída apenas nas categorias importadas. Se voltarem, a mensagem automática é limpa. Nenhum registro é apagado.</p>
      <p>A exportação traz todas as remessas sem análise, nas mesmas nove colunas da planilha, independentemente dos filtros. Não importa o histórico do XLSM nem executa macros. Em arquivo identificado só por cores, confira a categoria na prévia; se não for reconhecida, nomeie a aba Retidos ou Sem movimentação.</p>
    </details>
    {batch && preview && <section className="card lm-retained-preview" aria-label="Prévia da importação">
      <h2>Conferir antes de importar</h2>
      <p>{batch.files.join(' · ')}<br/>Categorias: {batch.categories.join(' / ')}</p>
      <p>{preview.added} novos · {preview.updated} atualizados · {batch.duplicates} duplicados · {preview.filtered} fora dos critérios · {preview.removed} saíram da lista</p>
      {batch.invalidDays > 0 && <p role="alert">{batch.invalidDays} linha(s) com dias inválidos não atualizam valores. Sua presença foi considerada para não marcar essas remessas como ausentes.</p>}
      {preview.removed > 0 && <p>Os {preview.removed} ausentes receberão a mensagem de saída na análise; anotações anteriores ficam no histórico.</p>}
      <label><input type="checkbox" checked={complete} disabled={busy} onChange={event => setComplete(event.target.checked)}/>Conferi que os relatórios das categorias selecionadas estão completos e a prévia está correta</label>
      <div className="lm-retained-actions"><button type="button" disabled={busy || !ready || !complete} onClick={() => void confirmImport()}>Confirmar importação</button><button type="button" disabled={busy} onClick={() => { setBatch(null); setComplete(false) }}>Cancelar importação</button></div>
    </section>}
    {snapshot && <><p>{rows.length} registros salvos · {rows.filter(row => !row.analysis.trim()).length} sem análise · revisão {snapshot.revision}</p>
      <div className="lm-retained-filters">
        <label>Buscar remessa ou responsável<input value={search} onChange={event => { setSearch(event.target.value); setPage(0) }}/></label>
        <label>Status<select value={status} onChange={event => { setStatus(event.target.value); setPage(0) }}><option value="">Todos</option><option>Retido</option><option>Sem movimentação</option></select></label>
        <label>Análise<select value={analysis} onChange={event => { setAnalysis(event.target.value); setPage(0) }}><option value="">Todas</option><option value="empty">Sem análise</option><option value="filled">Com análise</option></select></label>
      </div>
      <div className="lm-retained-table"><table><thead><tr>{retainedHeaders.map(label => <th key={label}>{label}</th>)}<th>Ações</th></tr></thead><tbody>
        {filtered.slice(currentPage * 50, (currentPage + 1) * 50).map(row => <tr key={row.shipment}><th scope="row">{row.shipment}</th><td className="lm-retained-handling">{row.handling}</td><td>{row.problem}</td><td>{row.days.toLocaleString('pt-BR')}</td><td>{row.base}</td><td>{row.responsible}</td><td>{row.imported_on.split('-').reverse().join('/')}</td><td>{row.status}</td><td>{row.analysis}</td><td><button type="button" aria-label={`Editar ${row.shipment}`} disabled={busy || !ready || Boolean(batch)} onClick={() => { setEditing({ shipment: row.shipment, handling: row.handling, analysis: row.analysis }); setHistory(null); setError(''); setNotice('') }}>Tratar</button></td></tr>)}
      </tbody></table></div>
      {!rows.length && <p>Nenhum registro salvo. Importe os relatórios de origem do JMS para começar.</p>}
      <div className="lm-retained-actions"><span>{filtered.length} encontrados · Página {currentPage + 1}/{pages}</span><button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Anterior</button><button type="button" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>Próxima</button></div>
    </>}
    {editing && createPortal(<dialog ref={dialog} className="modal lm-retained-dialog" aria-label={`Tratar remessa ${editing.shipment}`} onCancel={event => { event.preventDefault(); closeEditor() }}>
      <h2>Remessa {editing.shipment}</h2>
      <label>Tratativas<textarea maxLength={4000} value={editing.handling} disabled={busy} onChange={event => setEditing({ ...editing, handling: event.target.value })}/></label>
      <label>Análise<textarea maxLength={4000} value={editing.analysis} disabled={busy} onChange={event => setEditing({ ...editing, analysis: event.target.value })}/></label>
      <p>Preencher Análise retira a remessa da exportação. Salvar mantém as versões anteriores no histórico.</p>
      <details><summary>Anotações atualmente salvas</summary><p>Tratativas: {saved?.handling || '(vazia)'}</p><p>Análise: {saved?.analysis || '(vazia)'}</p></details>
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      {needsRefresh && <button type="button" disabled={busy} onClick={() => void refresh()}>Atualizar lista</button>}
      <button type="button" disabled={busy} onClick={() => void showHistory()}>Consultar histórico</button>
      {history && <ol>{history.map(item => <li key={item.revision}>Revisão {item.revision} · {new Date(item.changed_at).toLocaleString('pt-BR')} · Usuário {item.changed_by}<br/>
        Tratativas anteriores: {item.before_value?.handling || '(vazia)'}<br/>Análise anterior: {item.before_value?.analysis || '(vazia)'}<br/>
        Tratativas salvas: {item.after_value.handling || '(vazia)'}<br/>Análise salva: {item.after_value.analysis || '(vazia)'}</li>)}</ol>}
      <div className="modal-actions"><button type="button" disabled={busy} onClick={closeEditor}>Cancelar</button><button type="button" className="primary compact" disabled={busy || !ready || !dirty} onClick={() => void saveNotes()}>Salvar tratativas</button></div>
    </dialog>, document.body)}
  </section>
}
