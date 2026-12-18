import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAccess } from './access'
import { supabase } from './lib/supabase'
import { assertRetainedSnapshot, previewRetained, readRetainedFiles, retainedExport, retainedHeaders, retainedPath, retainedToday, sortRetained, type RetainedRow, type RetainedSnapshot } from './lastMileRetainedData'
import './last-mile-retained.css'

const pageSize = 50
const failureText = (failure: unknown) => failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : 'Não foi possível concluir.'
async function request(name: string, params: Record<string, unknown> = {}): Promise<RetainedSnapshot> {
  if (!supabase) throw new Error('Conexão indisponível.')
  const response = await supabase.rpc(name, params)
  if (response.error) throw response.error
  assertRetainedSnapshot(response.data)
  return response.data
}
type History = { revision: number; before_value: RetainedRow | null; after_value: RetainedRow; changed_by: string; changed_at: string }
type Editor = { shipment: string } | { bulk: true }

export default function LastMileRetained() {
  const { canScreen } = useAccess(), allowed = canScreen(retainedPath)
  const [snapshot, setSnapshot] = useState<RetainedSnapshot | null>(null)
  const [busy, setBusy] = useState(false), [needsRefresh, setNeedsRefresh] = useState(false)
  const [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [search, setSearch] = useState(''), [status, setStatus] = useState(''), [analysis, setAnalysis] = useState(''), [page, setPage] = useState(0)
  const [editor, setEditor] = useState<Editor | null>(null), [drafts, setDrafts] = useState(new Map<string, string>())
  const [history, setHistory] = useState<History[] | null>(null), [editPage, setEditPage] = useState(0)
  const lock = useRef(false), dialog = useRef<HTMLDialogElement>(null), upload = useRef<HTMLInputElement>(null)
  const fields = useRef(new Map<string, HTMLTextAreaElement>()), focusNext = useRef<string | null>(null)
  const ready = Boolean(snapshot && !needsRefresh)
  const rows = useMemo(() => sortRetained(snapshot?.rows ?? []), [snapshot])
  const byShipment = useMemo(() => new Map(rows.map(row => [row.shipment, row])), [rows])
  const pending = useMemo(() => rows.filter(row => !row.handling.trim()), [rows])
  const bulk = editor !== null && 'bulk' in editor
  const selected = editor && 'shipment' in editor ? byShipment.get(editor.shipment) : undefined
  const editRows = bulk ? rows.filter(row => !row.handling.trim() || drafts.has(row.shipment)) : selected ? [selected] : []
  const changes = Array.from(drafts, ([shipment, draft]) => ({ shipment, handling: draft.trim() }))
    .filter(change => byShipment.has(change.shipment) && change.handling !== byShipment.get(change.shipment)?.handling)
  const editPages = Math.max(1, Math.ceil(editRows.length / pageSize))
  const currentEditPage = Math.min(editPage, editPages - 1)

  useEffect(() => {
    if (!allowed) return
    let active = true
    void request('read_last_mile_retained').then(value => { if (active) setSnapshot(value) }).catch(failure => { if (active) setError(failureText(failure)) })
    return () => { active = false }
  }, [allowed])
  useEffect(() => { if (editor) dialog.current?.showModal() }, [editor])
  useEffect(() => {
    if (!focusNext.current) return
    fields.current.get(focusNext.current)?.focus()
    focusNext.current = null
  }, [currentEditPage])
  const dirty = changes.length > 0
  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  const run = async (action: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true; setBusy(true); setError(''); setNotice('')
    try { await action() }
    catch (failure) { setError(failureText(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  const write = async (name: string, params: Record<string, unknown>) => {
    try { return await request(name, params) }
    catch (failure) {
      setNeedsRefresh(true)
      throw new Error(`${failureText(failure)} Atualize a lista para verificar o que foi salvo antes de tentar novamente.`)
    }
  }
  const refresh = () => run(async () => {
    const current = await request('read_last_mile_retained')
    const saved = new Map(current.rows.map(row => [row.shipment, row.handling]))
    setSnapshot(current); setNeedsRefresh(false)
    setDrafts(previous => new Map([...previous].filter(([shipment, draft]) => saved.has(shipment) && saved.get(shipment) !== draft.trim())))
    setNotice(editor ? 'Lista atualizada. Confira as tratativas salvas antes de gravar os rascunhos restantes.' : 'Lista atualizada.')
  })
  const importFiles = (files: File[]) => run(async () => {
    if (!snapshot || !ready) return
    if (files.length > 20 || files.reduce((sum, file) => sum + file.size, 0) > 80 * 1024 * 1024) throw new Error('Selecione de 1 a 20 relatórios, até 80 MB no total.')
    const input = []
    for (const file of files) input.push({ name: file.name, bytes: await file.arrayBuffer() })
    const batch = await readRetainedFiles(input)
    const result = previewRetained(snapshot.rows, batch, retainedToday())
    setSnapshot(await write('import_last_mile_retained', { p_batch: batch, p_expected_revision: snapshot.revision }))
    setPage(0)
    setNotice(`Importação salva (${batch.categories.join(' / ')}): ${result.added} novos, ${result.updated} atualizados e ${result.removed} saíram da lista.${batch.invalidDays ? ` ${batch.invalidDays} linha(s) com dias inválidos não atualizaram valores, mas contaram como presença.` : ''}`)
  })
  const closeEditor = () => { if (!lock.current) { setEditor(null); setDrafts(new Map()); setHistory(null); setNotice(''); setError('') } }
  const openEditor = (next: Editor) => {
    setEditor(next); setDrafts(new Map()); setHistory(null); setEditPage(0); setError(''); setNotice('')
  }
  const saveHandling = () => run(async () => {
    if (!snapshot || !ready || !changes.length) return
    setSnapshot(await write('save_last_mile_retained_handling', { p_changes: changes, p_expected_revision: snapshot.revision }))
    setEditor(null); setHistory(null); setDrafts(new Map())
    setNotice(`Tratativas salvas no sistema: ${changes.length} remessa(s).`)
  })
  const exportFile = () => run(async () => {
    const current = await request('read_last_mile_retained')
    setSnapshot(current)
    const bytes = await retainedExport(current.rows)
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const url = URL.createObjectURL(blob), link = document.createElement('a')
    link.href = url; link.download = `Retidos_Sem_Movim_${retainedToday().split('-').reverse().join('')}_FVZPA-SP.xlsx`; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setNotice('Excel gerado somente com os pacotes sem análise. Os filtros da tela não limitam a exportação.')
  })
  const showHistory = () => run(async () => {
    if (!supabase || !selected) throw new Error('Selecione uma remessa.')
    const result = await supabase.from('last_mile_retained_history').select('revision,before_value,after_value,changed_by,changed_at').eq('shipment', selected.shipment).order('revision', { ascending: false }).limit(50)
    if (result.error) throw result.error
    setHistory(result.data)
  })
  const query = search.trim().toLocaleLowerCase('pt-BR')
  const filtered = rows.filter(row => (!status || row.status === status) &&
    (!analysis || (analysis === 'empty' ? !row.analysis.trim() : Boolean(row.analysis.trim()))) &&
    (!query || [row.shipment, row.responsible, row.problem, row.handling, row.analysis].some(value => value.toLocaleLowerCase('pt-BR').includes(query))))
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)), currentPage = Math.min(page, pages - 1)
  if (!allowed) return <section className="card"><h2>Sem permissão</h2></section>
  return <section className="lm-retained">
    <header><h1>Retidos e sem movimentação</h1><p>F VZPA-SP · Lista compartilhada. A análise de saída é atualizada pelo sistema.</p></header>
    <div className="lm-retained-actions">
      <button type="button" disabled={busy || !ready} aria-describedby="lm-retained-import-warning" onClick={() => upload.current?.click()}>Importar relatórios</button>
      <input ref={upload} hidden aria-label="Importar relatórios" type="file" accept=".xlsx,.xlsm,.xls" multiple disabled={busy || !ready} onChange={event => {
        const files = Array.from(event.target.files ?? []); event.target.value = ''; if (files.length) void importFiles(files)
      }}/>
      <button type="button" disabled={busy || !ready || !rows.some(row => !row.analysis.trim())} onClick={() => void exportFile()}>Exportar</button>
      <button type="button" disabled={busy || !ready || !pending.length} onClick={() => openEditor({ bulk: true })}>Tratar em lote ({pending.length})</button>
      {!editor && (needsRefresh || (!snapshot && error)) && <button type="button" disabled={busy} onClick={() => void refresh()}>Atualizar lista</button>}
    </div>
    <p id="lm-retained-import-warning">Selecione somente relatórios completos do JMS. A importação é automática e marca como saídas as remessas ausentes nas categorias importadas.</p>
    {!snapshot && !error && <p role="status">Carregando lista...</p>}
    {busy && !editor && <p role="status">Processando...</p>}
    {!editor && error && <p role="alert">{error}</p>}
    {!editor && notice && <p role="status">{notice}</p>}
    <details className="ui-help"><summary>Regras da importação e exportação</summary>
      <p>Selecione juntos todos os relatórios das categorias que deseja atualizar. Somente F VZPA-SP entra na lista; novos pacotes precisam ter pelo menos 4 dias. Remessas existentes atualizam dias e status, preservando tratativas, data, responsável e problema originais.</p>
      <p>Duplicadas: Retido tem prioridade; na mesma categoria vale o maior número de dias. Se um pacote voltar, a mensagem automática de saída é limpa. Nenhum registro é apagado, e os valores anteriores ficam no histórico.</p>
      <p>A exportação traz todas as remessas sem análise, independentemente dos filtros. Não importe o histórico do XLSM nem relatórios filtrados ou parciais. Se a categoria não for reconhecida, nomeie a aba Retidos ou Sem movimentação.</p>
    </details>
    {snapshot && <><p>{rows.length} registros salvos · {rows.filter(row => !row.analysis.trim()).length} sem análise · revisão {snapshot.revision}</p>
      <div className="lm-retained-filters">
        <label>Buscar remessa ou responsável<input value={search} onChange={event => { setSearch(event.target.value); setPage(0) }}/></label>
        <label>Status<select value={status} onChange={event => { setStatus(event.target.value); setPage(0) }}><option value="">Todos</option><option>Retido</option><option>Sem movimentação</option></select></label>
        <label>Análise<select value={analysis} onChange={event => { setAnalysis(event.target.value); setPage(0) }}><option value="">Todas</option><option value="empty">Sem análise</option><option value="filled">Com análise</option></select></label>
      </div>
      <div className="lm-retained-table"><table><thead><tr>{retainedHeaders.map(label => <th key={label}>{label}</th>)}<th>Ações</th></tr></thead><tbody>
        {filtered.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(row => <tr key={row.shipment}><th scope="row">{row.shipment}</th><td className="lm-retained-handling">{row.handling}</td><td>{row.problem}</td><td>{row.days.toLocaleString('pt-BR')}</td><td>{row.base}</td><td>{row.responsible}</td><td>{row.imported_on.split('-').reverse().join('/')}</td><td>{row.status}</td><td>{row.analysis}</td><td><button type="button" aria-label={`Editar ${row.shipment}`} disabled={busy || !ready} onClick={() => openEditor({ shipment: row.shipment })}>Tratar</button></td></tr>)}
      </tbody></table></div>
      {!rows.length && <p>Nenhum registro salvo. Importe os relatórios de origem do JMS para começar.</p>}
      <div className="lm-retained-actions"><span>{filtered.length} encontrados · Página {currentPage + 1}/{pages}</span><button type="button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Anterior</button><button type="button" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>Próxima</button></div>
    </>}
    {editor && createPortal(<dialog ref={dialog} className="modal lm-retained-dialog" aria-labelledby="lm-retained-editor-title" onCancel={event => { event.preventDefault(); closeEditor() }}>
      <h2 id="lm-retained-editor-title">{bulk ? 'Tratar remessas em lote' : `Remessa ${selected?.shipment}`}</h2>
      {bulk && <p>Preencha as tratativas pendentes. Enter ou Tab avança para a próxima remessa; Shift+Enter insere uma quebra de linha. Salve tudo de uma vez.</p>}
      {editRows.slice(currentEditPage * pageSize, (currentEditPage + 1) * pageSize).map((row, index) => <div key={row.shipment} className="lm-retained-field">
        <label htmlFor={`lm-retained-handling-${index}`}>{bulk ? `Tratativas — ${row.shipment}` : 'Tratativas'}</label>
          <textarea id={`lm-retained-handling-${index}`} maxLength={4000} value={drafts.get(row.shipment) ?? row.handling} disabled={busy || !ready} ref={element => { if (element) fields.current.set(row.shipment, element); else fields.current.delete(row.shipment) }}
            onChange={event => { const value = event.target.value; setDrafts(previous => new Map(previous).set(row.shipment, value)) }}
            onKeyDown={event => {
              if (!bulk || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey ||
                !(event.key === 'Enter' && !event.shiftKey || event.key === 'Tab')) return
              const nextIndex = currentEditPage * pageSize + index + (event.shiftKey ? -1 : 1)
              const next = editRows[nextIndex]
              if (!next) {
                if (event.key === 'Enter') { event.preventDefault(); dialog.current?.querySelector<HTMLButtonElement>('.primary')?.focus() }
                return
              }
              event.preventDefault()
              if (Math.floor(nextIndex / pageSize) === currentEditPage) fields.current.get(next.shipment)?.focus()
              else { focusNext.current = next.shipment; setEditPage(Math.floor(nextIndex / pageSize)) }
            }}/>
        {bulk && row.handling.trim() && <p>Tratativa atualmente salva: {row.handling}</p>}
      </div>)}
      {bulk && !editRows.length && <p>Nenhuma tratativa pendente.</p>}
      {editPages > 1 && <div className="lm-retained-actions"><span>Página {currentEditPage + 1}/{editPages}</span><button type="button" disabled={!currentEditPage || busy} onClick={() => setEditPage(currentEditPage - 1)}>Anterior</button><button type="button" disabled={currentEditPage + 1 >= editPages || busy} onClick={() => setEditPage(currentEditPage + 1)}>Próxima</button></div>}
      {selected && <><p>Análise (somente leitura): {selected.analysis || '(vazia)'}</p>
        <p>Tratativa atualmente salva: {selected.handling || '(vazia)'}</p>
        <button type="button" disabled={busy} onClick={() => void showHistory()}>Consultar histórico</button></>}
      {history && <ol>{history.map(item => <li key={item.revision}>Revisão {item.revision} · {new Date(item.changed_at).toLocaleString('pt-BR')} · Usuário {item.changed_by}<br/>
        Tratativas anteriores: {item.before_value?.handling || '(vazia)'}<br/>Análise anterior: {item.before_value?.analysis || '(vazia)'}<br/>
        Tratativas salvas: {item.after_value.handling || '(vazia)'}<br/>Análise salva: {item.after_value.analysis || '(vazia)'}</li>)}</ol>}
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      {needsRefresh && <button type="button" disabled={busy} onClick={() => void refresh()}>Atualizar lista</button>}
      <div className="modal-actions"><button type="button" disabled={busy} onClick={closeEditor}>{dirty ? 'Descartar rascunhos' : 'Fechar'}</button><button type="button" className="primary compact" disabled={busy || !ready || !dirty} onClick={() => void saveHandling()}>Salvar tratativas{bulk ? ` (${changes.length})` : ''}</button></div>
    </dialog>, document.body)}
  </section>
}
