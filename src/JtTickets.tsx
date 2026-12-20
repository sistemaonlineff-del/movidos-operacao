import { useEffect, useRef, useState } from 'react'
import { doubleCheckRemessas, emptyTicket, filterTickets, mergeDuplicateDrafts, recipientPhone, ticketFields, ticketMessages, ticketStatuses, withTicketDeadline, type TicketDraft, type TicketKey, type TicketMessageOption, type TicketTemplates } from './jtTicketData'
import { useAccess } from './access'
import JtTicketTemplates from './JtTicketTemplates'
import { loadTicketDrivers, loadTicketHistory, loadTickets, saveTicket, ticketContent, type TicketDriver, type TicketHistory } from './jtTicketStore'
import './jt-tickets.css'

const sameContent = (a: TicketDraft, b: TicketDraft) => a.customerMessage === b.customerMessage && JSON.stringify(ticketContent(a)) === JSON.stringify(ticketContent(b))
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível concluir. Tente novamente e confira a lista salva.'
const sourceLabel = (source: string) => source.replace(/ · SHA256:[a-f0-9]{64}$/, '')
const analysisFields = ticketFields
  .filter(([key]) => !['reclamacao', 'ultimaBipagem', 'bipagem', 'valor'].includes(key))

export default function JtTickets() {
  const { can } = useAccess()
  const canReadDrivers = can('cadastros_view')
  const [drivers, setDrivers] = useState<TicketDriver[] | null>(null)
  const [driverError, setDriverError] = useState('')
  const [driverRefresh, setDriverRefresh] = useState(0)
  const [drafts, setDrafts] = useState<TicketDraft[]>([])
  const [saved, setSaved] = useState<TicketDraft[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [channel, setChannel] = useState<'driver' | 'customer'>('customer')
  const [statusFilter, setStatusFilter] = useState('open')
  const [search, setSearch] = useState('')
  const [checkInput, setCheckInput] = useState('')
  const [history, setHistory] = useState<TicketHistory[] | null>(null)
  const [option, setOption] = useState<TicketMessageOption>('initial')
  const [attendant, setAttendant] = useState('')
  const [sharedTemplates, setSharedTemplates] = useState<TicketTemplates>({})
  const [editingCustomer, setEditingCustomer] = useState(false)
  const [editingDriver, setEditingDriver] = useState(false)
  const analysis = useRef<HTMLHeadingElement>(null)
  const isDirty = (draft: TicketDraft) => {
    const original = saved.find(item => item.id === draft.id)
    return !original || !sameContent(draft, original)
  }
  const unsaved = drafts.some(isDirty)

  useEffect(() => {
    let alive = true
    void loadTickets().then(rows => {
      if (!alive) return
      setDrafts(rows); setSaved(rows); setLoaded(true)
    }).catch(caught => { if (alive) setError(errorText(caught)) })
    return () => { alive = false }
  }, [])
  useEffect(() => { if (selected) analysis.current?.focus() }, [selected])
  useEffect(() => {
    if (!unsaved && !busy) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [unsaved, busy])

  const active = drafts.find(item => item.id === selected)
  const analysisOpen = Boolean(active)
  useEffect(() => {
    if (!canReadDrivers || !analysisOpen) return
    let alive = true
    setDrivers(null)
    setDriverError('')
    void loadTicketDrivers().then(rows => { if (alive) setDrivers(rows) })
      .catch(caught => { if (alive) setDriverError(errorText(caught)) })
    return () => { alive = false }
  }, [canReadDrivers, analysisOpen, driverRefresh])
  const dirty = active ? isDirty(active) : false
  const duplicate = active?.values.remessa
    ? drafts.some(item => item.id !== active.id && item.values.remessa === active.values.remessa)
    : false
  const phone = channel === 'customer' ? active?.values.telCliente ?? '' : active?.driverPhone ?? ''
  const normalizedPhone = recipientPhone(phone)
  const generated = active ? ticketMessages(active.values, option, sharedTemplates, attendant) : { customer: '', driver: '' }
  const message = active ? (channel === 'customer' ? active.customerMessage || generated.customer : active.driverMessage || generated.driver) : ''
  const canMessage = Boolean(active?.version && !dirty && !busy && normalizedPhone && message.trim() && /^\d{15}$/.test(active.values.remessa) && !duplicate)
  const statusOptions = [...new Set([...ticketStatuses, ...drafts.map(item => item.values.situacao.trim()).filter(Boolean)])]
  const visibleDrafts = filterTickets(drafts, statusFilter).filter(item =>
    !search.trim() || Object.values(item.values).some(value => value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
  const checkedRemessas = doubleCheckRemessas(checkInput, drafts)
  const select = (id: string) => { setSelected(id); setOption('initial'); setHistory(null); setEditingCustomer(false); setEditingDriver(false) }
  const updateDraft = (changes: Partial<TicketDraft>) => {
    setDrafts(previous => previous.map(item => item.id === selected ? { ...item, reviewed: false, ...changes } : item))
    setHistory(null)
  }
  const update = (key: TicketKey, value: string) => {
    if (!active) return
    updateDraft({ values: withTicketDeadline({ ...active.values, [key]: value }), customerMessage: '', driverMessage: '', ...(key === 'motorista' ? { driverPhone: '', driverSent: false } : {}) })
  }
  const chooseDriver = (id: string) => {
    const driver = drivers?.find(item => item.id === id)
    if (!active || !driver?.phone) return
    updateDraft({
      values: { ...active.values, motorista: driver.name }, driverPhone: driver.phone,
      driverSent: false, driverMessage: '',
    })
  }
  const acceptSaved = (row: TicketDraft) => {
    setDrafts(previous => previous.map(item => item.id === row.id ? row : item))
    setSaved(previous => [...previous.filter(item => item.id !== row.id), row])
  }
  const refresh = async () => {
    setBusy(true); setError('')
    try {
      const rows = await loadTickets()
      setDrafts(previous => [...rows.map(row => {
        const local = previous.find(item => item.id === row.id)
        return local && isDirty(local) && !sameContent(local, row) ? local : row
      }), ...previous.filter(item => !rows.some(row => row.id === item.id))])
      setSaved(rows); setLoaded(true)
      setProgress('Lista atualizada. Edições não salvas foram mantidas; descarte-as no ticket para carregar a versão do servidor.')
    } catch (caught) { setError(errorText(caught)) }
    finally { setBusy(false) }
  }
  const addManual = () => {
    const id = crypto.randomUUID()
    setDrafts(previous => [...previous, { id, values: { ...emptyTicket(), situacao: 'Pendente' }, sources: [], warnings: [] }])
    select(id)
  }
  const saveCurrent = async (changes: Partial<TicketDraft> = {}) => {
    if (!active) return
    setBusy(true); setError(''); setProgress('')
    const candidate = {
      ...active, customerMessage: active.customerMessage || generated.customer,
      driverMessage: active.driverMessage || generated.driver, ...changes,
    }
    setDrafts(previous => previous.map(item => item.id === candidate.id ? candidate : item))
    try {
      const row = await saveTicket(candidate)
      acceptSaved(row); setHistory(null); setProgress('Ticket salvo na lista compartilhada.')
    } catch (caught) { setError(errorText(caught)) }
    finally { setBusy(false) }
  }
  const discard = () => {
    if (!active || !window.confirm('Descartar as edições locais deste ticket?')) return
    const original = saved.find(item => item.id === active.id)
    setDrafts(previous => original ? previous.map(item => item.id === active.id ? original : item) : previous.filter(item => item.id !== active.id))
    if (!original) setSelected(null)
    setHistory(null)
  }
  const mergeDuplicate = () => {
    if (!active || !duplicate || active.version) return
    const original = drafts.find(item => item.id !== active.id && item.values.remessa === active.values.remessa)
    if (!original) return
    setDrafts(previous => mergeDuplicateDrafts(previous, active.id).map(item => item.id === original.id ? { ...item, reviewed: false, customerMessage: '', driverMessage: '' } : item))
    select(original.id)
  }
  const openWhatsApp = () => {
    if (!canMessage) return
    window.open(`https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
    setProgress('Conversa solicitada ao WhatsApp. Confira e clique em enviar lá. Depois registre o envio aqui; abrir a conversa não comprova envio.')
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(message); setProgress('Mensagem copiada. Confira o destinatário antes de colar no WhatsApp.') }
    catch { setError('Não foi possível copiar. Selecione o texto da mensagem e copie manualmente.') }
  }
  const markSent = () => {
    if (!canMessage || !window.confirm(`Você confirma que enviou a mensagem ao ${channel === 'customer' ? 'cliente' : 'motorista'} no WhatsApp? Este registro é manual e não comprova entrega.`)) return
    void saveCurrent(channel === 'customer' ? { customerSent: true } : { driverSent: true })
  }
  const showHistory = async () => {
    if (!active) return
    setBusy(true); setError('')
    try { setHistory(await loadTicketHistory(active.id)) }
    catch (caught) { setError(errorText(caught)) }
    finally { setBusy(false) }
  }
  const applyTemplate = (messages: { customer: string; driver: string }) => {
    if (!active) return
    if ([messages.customer, messages.driver].some(text => !text.trim() || text.length > 6000)) {
      setError('A mensagem preenchida deve ter entre 1 e 6.000 caracteres. Confira o modelo e os campos do ticket.')
      return
    }
    setError('')
    setEditingCustomer(false); setEditingDriver(false)
    updateDraft({ customerMessage: messages.customer, driverMessage: messages.driver, customerSent: false, driverSent: false })
  }
  return <section className="jt-tickets">
    <header>
      <h1>Tickets Last Mile Várzea · lista e atendimento</h1>
      <p>Copie os dados do JMS, cole nos campos e salve na lista compartilhada. Não há sincronização automática com o JMS.</p>
      <p><a href="https://jtexpress.sg.feishu.cn/docx/PEeFdCkIGopryuxX5Krl6q0Egpc" target="_blank" rel="noreferrer">Treinamento de Tickets</a></p>
      <div className="jt-ticket-actions">
        <button type="button" className="jt-ticket-new" disabled={busy || !loaded} onClick={addManual}>+ Novo ticket</button>
        <button type="button" disabled={busy} onClick={() => void refresh()}>Atualizar lista salva</button>
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    {progress && <p role="status">{progress}</p>}
    {!loaded && <p>Lista ainda não carregada. Aguarde ou tente atualizar.</p>}
    {unsaved && <p className="jt-ticket-warning">Há alterações não salvas. Use Salvar ticket antes de sair desta página.</p>}
    <div className="jt-ticket-panel">
      <h2>Lista de tickets ({drafts.length})</h2>
      <div className="jt-ticket-filters">
        <label>Pesquisar remessa, motorista ou cliente<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>Filtrar por situação<select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
          <option value="open">Em aberto (não resolvidos)</option><option value="all">Todos</option>
          {statusOptions.map(status => <option key={status} value={status}>{status}</option>)}
        </select></label>
      </div>
      <p>Os tickets em aberto com vencimento mais próximo aparecem primeiro. Tickets vencidos vêm antes dos próximos a vencer; sem data válida ficam no fim dos em aberto.</p>
      <div className="table-wrap"><table className="jt-ticket-table"><thead><tr>
        <th>Remessa</th><th>Situação</th><th>Vencimento</th><th>Tipo</th><th>Motorista</th><th>Reclamação do cliente</th><th>Tratativa/observações</th><th>Ação</th>
      </tr></thead><tbody>{visibleDrafts.map(item => <tr key={item.id} className={selected === item.id ? 'selected' : ''}>
        <td>{item.values.remessa || 'Não identificada'}</td><td>{item.values.situacao || 'Pendente'}</td>
        <td>{item.values.vencimento || 'Registro com horário não informado'}</td><td>{item.values.tipo}</td><td>{item.values.motorista}</td>
        <td className="jt-ticket-long">{item.values.reclamacao || '—'}</td><td className="jt-ticket-long">{item.notes || '—'}</td>
        <td><button type="button" disabled={busy} onClick={() => selected === item.id ? analysis.current?.focus() : select(item.id)}>Analisar {item.values.remessa || 'ticket sem remessa'}</button></td>
      </tr>)}</tbody></table></div>
      {loaded && !visibleDrafts.length && <p>Nenhum ticket para este filtro.</p>}
    </div>
    <div className="jt-ticket-panel">
      <h2>Conferir lista de remessas</h2>
      <p>Cole os números do JMS separados por espaço, vírgula ou linha. A comparação inclui a lista salva carregada e as edições desta tela.</p>
      <label>Remessas para conferir<textarea value={checkInput} onChange={event => setCheckInput(event.target.value)} /></label>
      {checkInput.trim() && loaded && <p role="status">Já cadastradas: {checkedRemessas.registered.join(', ') || 'nenhuma'} · Novas: {checkedRemessas.newRemessas.join(', ') || 'nenhuma'} · Inválidas: {checkedRemessas.invalid.join(', ') || 'nenhuma'}</p>}
    </div>
    {active && <>
    <div className="jt-ticket-panel" aria-label="Análise do ticket">
      <h2 tabIndex={-1} ref={analysis}>Análise do ticket {active.values.remessa || 'sem remessa'}</h2>
      {active.warnings.map(warning => <p className="jt-ticket-warning" key={warning}>{warning}</p>)}
      {duplicate && <p role="alert">Já existe outro ticket com esta remessa. Abra o registro existente para conferir; não é permitido sobrescrevê-lo por duplicação.</p>}
      {duplicate && !active.version && <button type="button" disabled={busy} onClick={mergeDuplicate}>Unificar com o outro ticket</button>}
      <div className="jt-ticket-fields">
        {analysisFields.map(([key, label]) => <label key={key}>{label}<input disabled={busy} readOnly={key === 'vencimento'} placeholder={key === 'registro' ? 'DD/MM/AAAA HH:mm:ss' : undefined} aria-describedby={key === 'registro' || key === 'vencimento' ? 'jt-ticket-deadline-help' : undefined} value={active.values[key]} onChange={event => update(key, event.target.value)} list={key === 'situacao' ? 'ticket-statuses' : undefined} /></label>)}
        {canReadDrivers && <label>Motorista do cadastro<select disabled={busy || !drivers?.length} value="" onChange={event => chooseDriver(event.target.value)}>
          <option value="" disabled>{driverError ? 'Lista indisponível' : !drivers ? 'Carregando…' : !drivers.length ? 'Nenhum motorista encontrado' : 'Selecionar motorista'}</option>
          {drivers?.map(driver => <option key={driver.id} value={driver.id} disabled={!driver.phone}>{driver.name} · {driver.phone ? `final ${driver.phone.slice(-4)}` : 'sem telefone válido'}</option>)}
        </select></label>}
        <label>Reclamação do cliente<textarea rows={3} disabled={busy} value={active.values.reclamacao} onChange={event => update('reclamacao', event.target.value)} /></label>
        <label>Tratativa/observações<textarea rows={3} disabled={busy} value={active.notes ?? ''} onChange={event => updateDraft({ notes: event.target.value })} /></label>
      </div>
      {canReadDrivers && driverError && <p role="alert">{driverError}</p>}
      {canReadDrivers && drivers?.length === 0 && <p role="status">Nenhum cadastro Last Mile disponível. Cadastre o motorista em Last Mile Várzea → Motoristas e atualize a lista aqui.</p>}
      {canReadDrivers && driverError && <button type="button" disabled={busy} onClick={() => setDriverRefresh(value => value + 1)}>Tentar carregar motoristas novamente</button>}
      {!canReadDrivers && <p role="status">Para selecionar um motorista cadastrado, peça a liberação de Ver cadastros. O preenchimento manual continua disponível.</p>}
        <label>Número do motorista (DDD + número)<input type="tel" disabled={busy} value={active.driverPhone ?? ''} onChange={event => updateDraft({ driverPhone: event.target.value, driverSent: false })} /></label>
      <span className="sr-only" id="jt-ticket-deadline-help">Vencimento = registro + 22 horas. Sem data e horário válidos, não há prazo calculado.</span>
      <datalist id="ticket-statuses">{ticketStatuses.map(value => <option key={value} value={value} />)}</datalist>
    </div>
    <div className="jt-ticket-panel" aria-label="Mensagens para envio">
      <h2>Mensagens para envio</h2>
      <label>Nome de quem atende (opcional)<input value={attendant} maxLength={100} disabled={busy} onChange={event => setAttendant(event.target.value)} /></label>
      {active.customerMessage && attendant.trim() && <p className="jt-ticket-help">Escolha o modelo para usar este nome no texto já preenchido.</p>}
      <JtTicketTemplates values={active.values} option={option} attendant={attendant} onOption={setOption} onApply={applyTemplate} onLoaded={setSharedTemplates} disabled={busy} />
      <div className="jt-ticket-previews">
        <div><button type="button" disabled={busy} onClick={() => setEditingDriver(value => !value)}>{editingDriver ? 'Concluir edição do motorista' : 'Editar msg para motorista'}</button><label>Mensagem para motorista<textarea disabled={busy} readOnly={!editingDriver} value={active.driverMessage || generated.driver} onChange={event => updateDraft({ driverMessage: event.target.value, driverSent: false })} /></label></div>
        <div><button type="button" disabled={busy} onClick={() => setEditingCustomer(value => !value)}>{editingCustomer ? 'Concluir edição do cliente' : 'Editar msg para cliente'}</button><label>Mensagem para cliente<textarea disabled={busy} readOnly={!editingCustomer} value={active.customerMessage || generated.customer} onChange={event => updateDraft({ customerMessage: event.target.value, customerSent: false })} /></label></div>
      </div>
      <fieldset disabled={busy}><legend>Destinatário para enviar pelo WhatsApp</legend>
        <label><input type="radio" name="ticket-recipient" checked={channel === 'customer'} onChange={() => setChannel('customer')} /> Cliente</label>
        <label><input type="radio" name="ticket-recipient" checked={channel === 'driver'} onChange={() => setChannel('driver')} /> Motorista</label>
      </fieldset>
      {!normalizedPhone && <p role="alert">Informe um telefone válido para o destinatário selecionado.</p>}
      <button type="button" disabled={!canMessage} onClick={openWhatsApp}>Enviar pelo WhatsApp</button>
      <button type="button" disabled={!canMessage} onClick={() => void copy()}>Copiar mensagem selecionada</button>
      {dirty && <p>Salve o ticket para liberar o WhatsApp.</p>}
    </div>
    <div className="jt-ticket-actions"><button type="button" disabled={busy || duplicate} onClick={() => void saveCurrent()}>Salvar ticket</button></div>
    <details className="jt-ticket-panel"><summary>Histórico e outras opções</summary>
      <p>{active.version ? `Salvo · versão ${active.version}` : 'Ainda não salvo'}</p>
      {active.sources.length > 0 && <p>Origem registrada: {active.sources.map(sourceLabel).join(', ')}</p>}
      <button type="button" disabled={busy || !dirty} onClick={discard}>{active.version ? 'Descartar edições e carregar versão salva' : 'Descartar rascunho não salvo'}</button>
      <button type="button" disabled={busy || !active.version} onClick={() => void showHistory()}>Ver histórico</button>
      <button type="button" disabled={!canMessage || (channel === 'customer' ? active.customerSent : active.driverSent)} onClick={markSent}>Já enviei · registrar envio</button>
      {history && <div><h3>Histórico · últimas 50 versões</h3>{history.map(entry => <details key={entry.version}>
        <summary>Versão {entry.version} · {new Date(entry.changed_at).toLocaleString('pt-BR')} · {entry.content.values.situacao || 'Pendente'}</summary>
        <p>Responsável (ID): {entry.changed_by}</p>
        <dl>{ticketFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{entry.content.values[key] || '—'}</dd></div>)}</dl>
        <p>Observações: {entry.content.notes}</p><p>Envio informado · cliente: {entry.content.customerSent ? 'sim' : 'não'} · motorista: {entry.content.driverSent ? 'sim' : 'não'}</p>
        <pre>{entry.content.customerMessage}</pre><pre>{entry.content.driverMessage}</pre>
      </details>)}</div>}
    </details></>}
  </section>
}
