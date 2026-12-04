import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { supabase } from './lib/supabase'
import { completeSharedRoute, importSharedRoute } from './sharedRouteImport'
import { groupManualRoute, parseManualRoute } from './sharedRouteManual'
import { ROUTE_STATES, routeToken, validateRoute, type ManagedRoute, type RouteDraft, type RouteStop } from './sharedRoute'
import './shared-route.css'

type Summary = Omit<ManagedRoute, 'stops'>
type Pending =
  | { action: 'create'; id: string; token: string; draft: RouteDraft }
  | { action: 'renew'; id: string; version: number; token: string; title: string }
  | { action: 'revoke'; id: string; version: number }
const listColumns = 'id,title,version,created_at,expires_at,revoked_at'
function errorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error && ['PGRST202', 'PGRST205', '42P01', '42883'].includes(String(error.code))) return 'O banco precisa da migração de roteiros compartilhados. Avise o administrador.'
  if (error && typeof error === 'object' && 'message' in error) return String(error.message)
  return 'Não foi possível concluir. Confira a conexão e tente novamente.'
}

export default function SharedRouteManager() {
  const [draft, setDraft] = useState<RouteDraft | null>(null)
  const [manualDraft, setManualDraft] = useState(false)
  const [issues, setIssues] = useState<{ order: number; message: string }[]>([])
  const importController = useRef<AbortController | null>(null)
  const [city, setCity] = useState(''), [state, setState] = useState('')
  const [manualTitle, setManualTitle] = useState(''), [manualLines, setManualLines] = useState('')
  const [manualCity, setManualCity] = useState('Várzea Paulista'), [manualState, setManualState] = useState('SP')
  const [busy, setBusy] = useState(false), busyRef = useRef(false)
  const [error, setError] = useState(''), [listError, setListError] = useState(''), [message, setMessage] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  const [shared, setShared] = useState<{ url: string; title: string; expires: string } | null>(null)
  const [routes, setRoutes] = useState<Summary[]>([]), [page, setPage] = useState(0), [refresh, setRefresh] = useState(0), [loading, setLoading] = useState(true)
  useEffect(() => () => importController.current?.abort(), [])
  useEffect(() => {
    let current = true
    setLoading(true); setListError(''); setRoutes([])
    const load = async () => {
      try {
        if (!supabase) throw new Error('Não foi possível conectar ao sistema.')
        const result = await supabase.from('shared_delivery_routes').select(listColumns).order('created_at', { ascending: false }).order('id').range(page * 50, page * 50 + 49).returns<Summary[]>()
        if (result.error) throw result.error
        if (current) setRoutes(result.data)
      } catch (failure) { if (current) setListError(errorMessage(failure)) }
      finally { if (current) setLoading(false) }
    }
    void load()
    return () => { current = false }
  }, [page, refresh])
  const prepare = async (read: () => Promise<RouteDraft>) => {
    if (busyRef.current || pending) return
    const controller = new AbortController()
    importController.current = controller
    busyRef.current = true; setBusy(true); setError(''); setMessage('Lendo o roteiro…'); setShared(null); setIssues([])
    try {
      const next = await read()
      controller.signal.throwIfAborted()
      setDraft(next); setManualDraft(false); setCity(''); setState('')
      const result = await completeSharedRoute(next, { signal: controller.signal, onProgress: (completed, total) => setMessage(`Preparando endereços: ${completed} de ${total} paradas…`) })
      controller.signal.throwIfAborted()
      setDraft(result.draft); setIssues(result.issues); setMessage('')
      if (result.issues.length) {
        setError(`${result.issues.length} parada(s) precisam de atenção. Nenhum link foi criado. Tente completar novamente ou corrija somente as pendências abaixo.`)
        return
      }
      await saveAttempt({ action: 'create', id: crypto.randomUUID(), token: routeToken(), draft: validateRoute(result.draft) })
    } catch (failure) { if (!controller.signal.aborted) { setMessage(''); setError(errorMessage(failure)) } }
    finally { busyRef.current = false; setBusy(false) }
  }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busyRef.current || pending) return
    if (draft && !window.confirm('Substituir a importação pendente pelo novo arquivo?')) return
    await prepare(() => importSharedRoute(file))
  }
  const editStop = (index: number, field: keyof Omit<RouteStop, 'order'>, value: string) => {
    setDraft(current => current && ({ ...current, stops: current.stops.map((stop, position) => position === index ? { ...stop, [field]: value } : stop) }))
  }
  const makeManualDraft = () => {
    if (busyRef.current || pending) return
    try {
      const next = parseManualRoute(manualTitle, manualLines, manualCity, manualState)
      const checked = validateRoute(next)
      if (draft && !window.confirm('Substituir o roteiro pendente pela lista digitada?')) return
      setDraft(checked); setManualDraft(true); setIssues([]); setShared(null); setError(''); setMessage('Confira a ordem e os endereços antes de gerar o link.')
    } catch (failure) { setError(errorMessage(failure)) }
  }
  const groupDraft = () => {
    if (!draft) return
    try {
      setDraft(groupManualRoute(draft))
      setIssues([]); setError('')
      setMessage('Agrupado por bairro, rua e número. Isso não calcula distância nem trânsito; confira a ordem antes de compartilhar.')
    } catch (failure) { setError(errorMessage(failure)) }
  }
  const moveStop = (index: number, offset: number) => {
    setDraft(current => {
      if (!current || index + offset < 0 || index + offset >= current.stops.length) return current
      const stops = [...current.stops]
      const selected = stops[index]
      stops[index] = stops[index + offset]
      stops[index + offset] = selected
      return { ...current, stops: stops.map((stop, position) => ({ ...stop, order: position + 1 })) }
    })
    setIssues([]); setError('')
  }
  const saveAttempt = async (job: Pending) => {
    setPending(job); setError(''); setMessage(''); setShared(null)
    try {
      if (!supabase) throw new Error('Não foi possível conectar ao sistema.')
      const result = job.action === 'create'
        ? await supabase.rpc('save_shared_delivery_route', { route_id: job.id, route_title: job.draft.title, route_stops: job.draft.stops, access_token: job.token })
        : await supabase.rpc('manage_shared_delivery_route', { route_id: job.id, expected_version: job.version, action: job.action, access_token: job.action === 'renew' ? job.token : null })
      if (result.error) throw result.error
      if (result.data?.id !== job.id || (job.action === 'revoke' ? result.data.revoked !== true : !Number.isInteger(result.data.version) || !Number.isFinite(Date.parse(result.data.expires_at)))) throw new Error('O banco não confirmou a operação.')
      if (job.action === 'revoke') setMessage('Link revogado. Ele não permite mais consultar o roteiro.')
      else {
        setShared({ url: `${window.location.origin}/roteiro#${job.token}`, title: job.action === 'create' ? job.draft.title : job.title, expires: result.data.expires_at })
        setMessage(job.action === 'create' ? 'Roteiro salvo. Copie o link abaixo para o motorista.' : 'Novo link gerado. O link anterior deixou de funcionar.')
      }
      if (job.action === 'create') { setDraft(null); setManualDraft(false); setIssues([]) }
      setPending(null); setRefresh(value => value + 1)
    } catch (failure) { setError(`${errorMessage(failure)} A resposta pode ter sido perdida após a gravação. Use Repetir confirmação para consultar a mesma tentativa sem duplicar.`) }
  }
  const execute = async (job: Pending) => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(true)
    try { await saveAttempt(job) }
    finally { busyRef.current = false; setBusy(false) }
  }
  const publish = () => {
    if (!draft || pending) return
    try { void execute({ action: 'create', id: crypto.randomUUID(), token: routeToken(), draft: validateRoute(draft) }) }
    catch (failure) { setError(errorMessage(failure)) }
  }
  const copyLink = async () => {
    if (!shared) return
    try { await navigator.clipboard.writeText(shared.url); setMessage('Link copiado. Cole na conversa do motorista.') }
    catch { setError('Não foi possível copiar automaticamente. Selecione e copie o link acima.') }
  }
  return <section className="shared-route-manager">
    <h2>Importar e compartilhar roteiro</h2>
    <p>Use uma rota já organizada no Routal. O sistema mantém a sequência do arquivo e não recalcula a melhor ordem.</p>
    <fieldset className="card sr-manual">
      <legend>Montar roteiro sem PDF</legend>
      <p>Digite um endereço por linha no formato Rua e número; bairro. Município e UF podem ser ajustados abaixo. Não precisa de foto nem CEP.</p>
      <label>Nome do roteiro<input value={manualTitle} maxLength={120} disabled={busy || !!pending} onChange={event => setManualTitle(event.target.value)} /></label>
      <label>Endereços<textarea aria-label="Endereços do roteiro" rows={6} value={manualLines} disabled={busy || !!pending} placeholder={'Rua Princesa Isabel 84; Centro\nRua das Flores 120; Jardim Exemplo'} onChange={event => setManualLines(event.target.value)} /></label>
      <div className="sr-actions"><label>Município<input value={manualCity} maxLength={100} disabled={busy || !!pending} onChange={event => setManualCity(event.target.value)} /></label><label>UF<select value={manualState} disabled={busy || !!pending} onChange={event => setManualState(event.target.value)}>{ROUTE_STATES.map(uf => <option key={uf}>{uf}</option>)}</select></label></div>
      <button type="button" disabled={busy || !!pending} onClick={makeManualDraft}>Conferir lista</button>
      <p>O agrupamento gratuito por bairro e rua não conhece a distância real das vias. Não é uma otimização do Google.</p>
    </fieldset>
    <p>Importe e receba o link pronto. Município e UF são completados pelo CEP automaticamente. Só pedimos correção se houver alguma pendência.</p>
    <p>Ao importar, você autoriza salvar o roteiro e gerar um link de acesso aos endereços por 7 dias. Somente os CEPs necessários são consultados no ViaCEP; o arquivo é lido neste navegador. Nenhuma entrega é cadastrada na bipagem.</p>
    <label className="sr-file">Importar e gerar link<input type="file" accept=".pdf,.csv" aria-label="Importar roteiro PDF ou CSV" disabled={busy || !!pending} onChange={event => void importFile(event)} /></label>
    <details><summary>Formato aceito e privacidade</summary>
      <p>PDF Routal com texto e tabela numerada, até 30 páginas. CSV com Ordem ou # e Endereço ou Localização. Município e UF já informados são preservados; quando faltam, o CEP do endereço é consultado automaticamente. Até 200 paradas e 10 MB por arquivo. Não use um PDF escaneado.</p>
      <p>Qualquer pessoa com o link poderá ver os endereços por 7 dias. Envie somente ao motorista responsável. Você pode revogar o link ou gerar outro, invalidando o anterior. Isso não apaga informações que alguém já tenha copiado.</p>
    </details>
    {busy && <p role="status">Processando…</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {message && <p role="status">{message}</p>}
    {pending && !busy && <div className="sr-actions">
      <button onClick={() => void execute(pending)}>Repetir confirmação</button>
      <button onClick={() => { setPending(null); setDraft(null); setIssues([]); setError(''); setRefresh(value => value + 1); }}>Fechar tentativa e conferir lista</button>
    </div>}
    {draft && !busy && <fieldset disabled={!!pending} className="card sr-review">
      <legend>Roteiro pendente · {draft.stops.length} paradas</legend>
      <label>Nome do roteiro<input value={draft.title} maxLength={120} onChange={event => setDraft({ ...draft, title: event.target.value })} /></label>
      <p>Os campos identificados já foram preenchidos. Corrija as pendências ou repita a consulta se o serviço de CEP estava indisponível.</p>
      {!manualDraft && <button type="button" onClick={() => void prepare(async () => draft)}>Tentar completar automaticamente</button>}
      {manualDraft && <button type="button" onClick={groupDraft}>Agrupar por bairro e rua</button>}
      <div className="sr-actions">
        <label>Município para campos vazios<input value={city} maxLength={100} onChange={event => setCity(event.target.value)} /></label>
        <label>UF para campos vazios<select aria-label="UF para campos vazios" value={state} onChange={event => setState(event.target.value)}><option value="">Selecionar</option>{ROUTE_STATES.map(uf => <option key={uf}>{uf}</option>)}</select></label>
        <button type="button" disabled={!city.trim() || !state} onClick={() => setDraft({ ...draft, stops: draft.stops.map(stop => ({ ...stop, city: stop.city || city.trim(), state: stop.state || state })) })}>Preencher campos vazios</button>
      </div>
      <ol className="sr-stop-review">{draft.stops.map((stop, index) => <li key={stop.order}>
        <strong>Parada {stop.order}</strong>
        {issues.find(issue => issue.order === stop.order) && <p className="error">{issues.find(issue => issue.order === stop.order)?.message}</p>}
        <label>Endereço<input aria-label={`Endereço da parada ${stop.order}`} value={stop.address} maxLength={600} onChange={event => editStop(index, 'address', event.target.value)} /></label>
        <label>Município<input aria-label={`Município da parada ${stop.order}`} value={stop.city} maxLength={100} onChange={event => editStop(index, 'city', event.target.value)} /></label>
        <label>UF<select aria-label={`UF da parada ${stop.order}`} value={stop.state} onChange={event => editStop(index, 'state', event.target.value)}><option value="">Selecionar</option>{ROUTE_STATES.map(uf => <option key={uf}>{uf}</option>)}</select></label>
        <div className="sr-order"><button type="button" disabled={index === 0} onClick={() => moveStop(index, -1)} aria-label={`Mover parada ${stop.order} para cima`}>↑</button><button type="button" disabled={index === draft.stops.length - 1} onClick={() => moveStop(index, 1)} aria-label={`Mover parada ${stop.order} para baixo`}>↓</button></div>
      </li>)}</ol>
      <button type="button" className="primary" onClick={publish}>Salvar correções e gerar link</button>
    </fieldset>}
    {shared && <section className="card sr-share" aria-label="Link do motorista">
      <h3>{shared.title}</h3><p>Disponível até {new Date(shared.expires).toLocaleString('pt-BR')}. Copie agora; se perder o link, gere outro na lista.</p>
      <label>Link para o motorista<input readOnly value={shared.url} onFocus={event => event.target.select()} /></label>
      <button onClick={() => void copyLink()}>Copiar link</button>
    </section>}
    <section className="card">
      <h3>Meus roteiros compartilhados</h3>
      <button disabled={busy || !!pending || loading} onClick={() => setRefresh(value => value + 1)}>Atualizar roteiros</button>
      {listError && <p role="alert" className="error">{listError}</p>}
      {!loading && !listError && !routes.length && <p>Nenhum roteiro nesta página.</p>}
      <ul className="sr-saved">{routes.map(route => <li key={route.id}>
        <strong>{route.title}</strong><span>{route.revoked_at ? 'Revogado' : Date.parse(route.expires_at) <= Date.now() ? 'Expirado' : `Válido até ${new Date(route.expires_at).toLocaleString('pt-BR')}`}</span>
        {!route.revoked_at && <div className="sr-actions">
          <button disabled={busy || !!pending} onClick={() => { if (window.confirm('Gerar outro link por 7 dias? O link anterior deixará de funcionar.')) void execute({ action: 'renew', id: route.id, version: route.version, title: route.title, token: routeToken() }) }}>Gerar novo link</button>
          <button disabled={busy || !!pending} onClick={() => { if (window.confirm('Revogar o acesso a este roteiro?')) void execute({ action: 'revoke', id: route.id, version: route.version }) }}>Revogar link</button>
        </div>}
      </li>)}</ul>
      <div className="sr-actions"><button disabled={busy || !!pending || loading || !page} onClick={() => setPage(value => value - 1)}>Anterior</button><span>Página {page + 1}</span><button disabled={busy || !!pending || loading || routes.length < 50} onClick={() => setPage(value => value + 1)}>Próxima</button></div>
    </section>
  </section>
}
