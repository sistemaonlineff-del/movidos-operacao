import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { classifyTicket, doubleCheckRemessas, emptyTicket, filterTickets, mergeDuplicateDrafts, mergeTicket, recipientPhone, ticketFields, ticketMessageOptions, ticketMessages, ticketSourceHash, ticketStatuses, withTicketDeadline, withTicketDriverPhone, type TicketDraft, type TicketKey, type TicketMessageOption } from './jtTicketData'
import { recognizeTicketImages } from './jtTicketOcr'
import type { TicketLayout } from './jtTicketLayout'
import { loadTicketHistory, loadTickets, saveTicket, ticketContent, type TicketHistory } from './jtTicketStore'
import './jt-tickets.css'

const maxFiles = 20
const maxSize = 10 * 1024 * 1024
const sameContent = (a: TicketDraft, b: TicketDraft) => a.customerMessage === b.customerMessage && JSON.stringify(ticketContent(a)) === JSON.stringify(ticketContent(b))
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível concluir. Tente novamente e confira a lista salva.'
const sourceLabel = (source: string) => source.replace(/ · SHA256:[a-f0-9]{64}$/, '')

export default function JtTickets() {
  const [drafts, setDrafts] = useState<TicketDraft[]>([])
  const [saved, setSaved] = useState<TicketDraft[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [layout, setLayout] = useState<TicketLayout>('auto')
  const [images, setImages] = useState<{ source: string; url: string }[]>([])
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
  const alive = useRef(true)
  const imageUrls = useRef<string[]>([])
  const isDirty = (draft: TicketDraft) => {
    const original = saved.find(item => item.id === draft.id)
    return !original || !sameContent(draft, original)
  }
  const unsaved = drafts.some(isDirty)

  useEffect(() => {
    alive.current = true
    void loadTickets().then(rows => {
      if (!alive.current) return
      setDrafts(rows); setSaved(rows); setLoaded(true)
    }).catch(caught => { if (alive.current) setError(errorText(caught)) })
    return () => { alive.current = false; imageUrls.current.forEach(url => URL.revokeObjectURL(url)) }
  }, [])
  useEffect(() => {
    if (!unsaved && !busy) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [unsaved, busy])

  const active = drafts.find(item => item.id === selected)
  const dirty = active ? isDirty(active) : false
  const duplicate = active?.values.remessa
    ? drafts.some(item => item.id !== active.id && item.values.remessa === active.values.remessa)
    : false
  const phone = channel === 'customer' ? active?.values.telCliente ?? '' : active?.driverPhone ?? ''
  const normalizedPhone = recipientPhone(phone)
  const generated = active ? ticketMessages(active.values, option) : { customer: '', driver: '' }
  const message = active ? (channel === 'customer' ? active.customerMessage || generated.customer : active.driverMessage || generated.driver) : ''
  const canMessage = Boolean(active?.version && active.reviewed && !dirty && !busy && normalizedPhone && /^\d{15}$/.test(active.values.remessa) && !duplicate)
  const statusOptions = [...new Set([...ticketStatuses, ...drafts.map(item => item.values.situacao.trim()).filter(Boolean)])]
  const visibleDrafts = filterTickets(drafts, statusFilter).filter(item =>
    !search.trim() || Object.values(item.values).some(value => value.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
  const checkedRemessas = doubleCheckRemessas(checkInput, drafts)
  const select = (id: string) => { setSelected(id); setOption('initial'); setHistory(null) }
  const updateDraft = (changes: Partial<TicketDraft>) => {
    setDrafts(previous => previous.map(item => item.id === selected ? { ...item, reviewed: false, ...changes } : item))
    setHistory(null)
  }
  const update = (key: TicketKey, value: string) => {
    if (!active) return
    const updated = withTicketDriverPhone({ ...active, values: withTicketDeadline({ ...active.values, [key]: value }) })
    updateDraft({ values: updated.values, driverPhone: updated.driverPhone, driverSent: updated.driverSent, warnings: updated.warnings, customerMessage: '', driverMessage: '' })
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
  const selectFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? [])
    event.target.value = ''
    setError(''); setProgress('')
    if (!picked.length) return
    if (picked.length > maxFiles || picked.some(file => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > maxSize)) {
      setFiles([]); setError('Selecione até 20 imagens PNG, JPEG ou WebP, de até 10 MB cada.'); return
    }
    setFiles(picked); setHistory(null)
  }
  const process = async (reread = false) => {
    if (unsaved) { setError('Salve ou descarte as edições pendentes antes de importar outro lote.'); return }
    setBusy(true); setError(''); setProgress('Conferindo imagens já importadas…')
    let savedCount = 0
    try {
      const rows = await loadTickets()
      const knownHashes = new Map(rows.flatMap(row => row.sources.flatMap(source => {
        const hash = ticketSourceHash(source)
        return hash ? [[hash, row.id] as const] : []
      })))
      const pending: { file: File; source: string }[] = []
      const batchHashes = new Set<string>()
      let skipped = 0, existingId: string | undefined
      for (const file of files) {
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
        const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        if (batchHashes.has(hash)) { skipped++; continue }
        batchHashes.add(hash)
        if (knownHashes.has(hash)) {
          existingId ||= knownHashes.get(hash)
          if (!reread) { skipped++; continue }
        }
        knownHashes.set(hash, '')
        pending.push({ file, source: `${file.name.slice(0, 200)} · SHA256:${hash}` })
      }
      if (!alive.current) return
      if (!pending.length) {
        setDrafts(rows); setSaved(rows); setSelected(existingId ?? null); setOption('initial'); setFiles([]); setHistory(null)
        setProgress(`${skipped} imagem(ns) já importada(s). Nenhum ticket novo criado e nenhuma leitura repetida.`)
        return
      }
      const readings = await recognizeTicketImages(pending.map(item => item.file), (done, total) => {
        if (alive.current) setProgress(`OCR local: ${done}/${total} imagens`)
      }, layout)
      if (!alive.current) return
      const previews = pending.map(({ file, source }) => ({ source, url: URL.createObjectURL(file) }))
      imageUrls.current.push(...previews.map(preview => preview.url))
      let next = readings.reduce((items, reading, index) => mergeTicket(items, reading.values, previews[index].source, reading.warnings), rows)
      const touched = new Set(next.filter(item => !rows.some(row => row.id === item.id && sameContent(row, item))).map(item => item.id))
      next = next.map(item => touched.has(item.id) ? {
        ...item, reviewed: false, customerMessage: reread ? item.customerMessage : '', driverMessage: reread ? item.driverMessage : '',
      } : item)
      setImages(previous => [...previous, ...previews]); setDrafts(next); setSaved(rows)
      setSelected(next.find(item => touched.has(item.id))?.id ?? existingId ?? null); setOption('initial'); setFiles([]); setHistory(null)
      for (const item of next.filter(item => touched.has(item.id))) {
        const row = await saveTicket(item)
        savedCount++
        if (!alive.current) return
        acceptSaved(row)
      }
      setProgress(`${readings.length} imagens lidas. ${savedCount} ticket(s) salvo(s) na lista.${skipped ? ` ${skipped} imagem(ns) repetida(s) ignorada(s).` : ''} Confira os campos e marque como revisado antes de enviar.`)
    } catch (caught) {
      if (alive.current) {
        setError(`${errorText(caught)} ${savedCount} ticket(s) tiveram salvamento confirmado neste lote. Os demais rascunhos permanecem nesta tela; não feche antes de salvar ou conferir a lista.`)
        setProgress('')
      }
    } finally { if (alive.current) setBusy(false) }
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
  const applyTemplate = () => {
    if (!active) return
    if ((active.customerMessage || active.driverMessage) && !window.confirm('Substituir os textos deste ticket pelo modelo selecionado?')) return
    const messages = ticketMessages(active.values, option)
    updateDraft({ customerMessage: messages.customer, driverMessage: messages.driver })
  }
  return <section className="jt-tickets">
    <header>
      <h1>Tickets Last Mile Várzea · lista e atendimento</h1>
      <p>Os tickets ficam salvos no Movidos e compartilhados com a equipe autorizada. Os prints são lidos pelo OCR local e não são armazenados; os dados extraídos são salvos automaticamente como pendentes de revisão. Confira antes de enviar mensagens. Não há sincronização com o JMS.</p>
    </header>
    {error && <p role="alert">{error}</p>}
    {progress && <p role="status">{progress}</p>}
    {!loaded && <p>Lista ainda não carregada. Aguarde ou tente atualizar; não importe antes do carregamento.</p>}
    <button type="button" disabled={busy} onClick={() => void refresh()}>Atualizar lista salva</button>
    {unsaved && <p className="jt-ticket-warning">Há alterações não salvas. Use Salvar ticket antes de sair desta página.</p>}
    <div className="jt-ticket-panel">
      <label>Modelo dos prints<select disabled={busy} value={layout} onChange={event => {
        const value = event.target.value
        if (value === 'auto' || value === 'tiktok' || value === 'common') setLayout(value)
      }}><option value="auto">Detectar automaticamente (TikTok ou comum)</option><option value="tiktok">Ticket TikTok</option><option value="common">Ticket comum</option></select></label>
      <label>Imagens dos tickets (até {maxFiles})<input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy || !loaded} onChange={selectFiles} /></label>
      <p>{files.length ? `${files.length} imagens selecionadas` : 'Selecione os dois prints por remessa; valores conflitantes não sobrescrevem os que já estão salvos.'}</p>
      <p>Envie as duas páginas em boa resolução. O vencimento é calculado automaticamente 22 horas após o registro. O nome do cliente é opcional e não é preenchido pelo OCR. Endereço incerto e descrições ilegíveis ficam para conferência manual; valor ausente aparece como Não informado.</p>
      <button type="button" disabled={busy || !loaded || !files.length} onClick={() => void process()}>Importar prints e salvar tickets</button>{' '}
      <button type="button" disabled={busy || !loaded || !files.length} onClick={() => void process(true)}>Reler prints selecionados</button>
      <p>Se o telefone não estiver no texto já salvo, selecione novamente os prints e use Reler prints selecionados. A releitura mantém o mesmo ticket; não substitui campos já preenchidos.</p>
      <button type="button" disabled={busy || !loaded} onClick={addManual}>Novo ticket manual</button>
    </div>
    <div className="jt-ticket-panel">
      <h2>Conferir lista de remessas</h2>
      <p>Cole os números do JMS separados por espaço, vírgula ou linha. A comparação inclui a lista salva carregada e as edições desta tela.</p>
      <label>Remessas para conferir<textarea value={checkInput} onChange={event => setCheckInput(event.target.value)} /></label>
      {checkInput.trim() && loaded && <p role="status">Já cadastradas: {checkedRemessas.registered.join(', ') || 'nenhuma'} · Novas: {checkedRemessas.newRemessas.join(', ') || 'nenhuma'} · Inválidas: {checkedRemessas.invalid.join(', ') || 'nenhuma'}</p>}
    </div>
    <div className="jt-ticket-panel">
      <h2>Lista de tickets ({drafts.length})</h2>
      <label>Pesquisar remessa, motorista ou cliente<input value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>Filtrar por situação<select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
        <option value="open">Em aberto (não resolvidos)</option><option value="all">Todos</option>
        {statusOptions.map(status => <option key={status} value={status}>{status}</option>)}
      </select></label>
      <p>Os tickets em aberto com vencimento mais próximo aparecem primeiro. Tickets vencidos vêm antes dos próximos a vencer; sem data válida ficam no fim dos em aberto.</p>
      <div className="table-wrap"><table className="jt-ticket-table"><thead><tr>
        <th>Remessa</th><th>Situação</th><th>Vencimento</th><th>Tipo</th><th>Motorista</th><th>Cliente</th><th>Valor</th><th>Revisão</th><th>Envio informado</th><th>Ação</th>
      </tr></thead><tbody>{visibleDrafts.map(item => <tr key={item.id} className={selected === item.id ? 'selected' : ''}>
        <td>{item.values.remessa || 'Não identificada'}</td><td>{item.values.situacao || 'Pendente'}</td>
        <td>{item.values.vencimento || 'Registro com horário não informado'}</td><td>{item.values.tipo}</td><td>{item.values.motorista}</td><td>{item.values.cliente}</td><td>{item.values.valor || 'Não informado'}</td>
        <td>{isDirty(item) ? 'Não salvo' : item.reviewed ? 'Revisado' : 'Conferir'}</td>
        <td>Cliente: {item.customerSent ? 'sim' : 'não'} · Motorista: {item.driverSent ? 'sim' : 'não'}</td>
        <td><button type="button" disabled={busy} onClick={() => select(item.id)}>Analisar {item.values.remessa || 'ticket sem remessa'}</button></td>
      </tr>)}</tbody></table></div>
      {loaded && !visibleDrafts.length && <p>Nenhum ticket para este filtro.</p>}
    </div>
    {active && <div className="jt-ticket-panel">
      <h2>Análise do ticket {active.values.remessa || 'sem remessa'}</h2>
      <p>{active.version ? `Salvo · versão ${active.version} · ${active.updatedAt ? new Date(active.updatedAt).toLocaleString('pt-BR') : ''}` : 'Ainda não salvo'}{dirty && ' · existem alterações não salvas'}</p>
      <p>Origem: {active.sources.map(sourceLabel).join(', ') || 'manual'}. Os prints ficam disponíveis só nesta sessão; a lista e os campos salvos permanecem após sair.</p>
      <div className="jt-ticket-originals">{active.sources.map(source => {
        const image = images.find(item => item.source === source)
        return image && <figure key={source}><img src={image.url} alt={`Print original ${sourceLabel(source)}`} /><figcaption>{sourceLabel(source)}</figcaption></figure>
      })}</div>
      {active.warnings.map(warning => <p className="jt-ticket-warning" key={warning}>{warning}</p>)}
      {duplicate && <p role="alert">Já existe outro ticket com esta remessa. Abra o registro existente para conferir; não é permitido sobrescrevê-lo por duplicação.</p>}
      {duplicate && !active.version && <button type="button" disabled={busy} onClick={mergeDuplicate}>Unificar com o outro ticket</button>}
      <div className="jt-ticket-fields">{ticketFields.map(([key, label]) => <label key={key}>{label}<input disabled={busy} readOnly={key === 'vencimento'} placeholder={key === 'valor' ? 'Não informado' : undefined} value={active.values[key]} onChange={event => update(key, event.target.value)} list={key === 'situacao' ? 'ticket-statuses' : undefined} /></label>)}</div>
      <p>Vencimento = registro + 22 horas. Informe a data de registro com horário (DD/MM/AAAA HH:mm:ss); sem registro válido, o prazo não é inventado.</p>
      <datalist id="ticket-statuses">{ticketStatuses.map(value => <option key={value} value={value} />)}</datalist>
      <p>Possíveis categorias para conferir: {classifyTicket(active.values).join(' · ') || 'nenhuma'}</p>
      <label>Observações do atendimento<textarea disabled={busy} value={active.notes ?? ''} onChange={event => updateDraft({ notes: event.target.value })} /></label>
      <label>Número do motorista (DDD + número)<input type="tel" disabled={busy} value={active.driverPhone ?? ''} onChange={event => updateDraft({ driverPhone: event.target.value, driverSent: false })} /></label>
      <p>O telefone do motorista é localizado no trecho do entregador na última bipagem. Não usamos o telefone do cliente, o código do entregador nem o escaneador. Se estiver ausente, mascarado ou ambíguo, informe manualmente; um telefone já preenchido não é substituído.</p>
      <h2>Mensagens para envio</h2>
      <p>Os textos são editáveis e ficam salvos neste ticket. Alterar os campos do ticket regenera os textos para evitar remessa ou destinatário incorreto. Confira o modelo e o destinatário antes de salvar e enviar.</p>
      <p>Modelos fornecidos pela operação, sem campo de data nas mensagens ao cliente. Ajuste o nome Talita se outra pessoa atender. O primeiro contato e a pesquisa citam o TikTok; use-os somente quando corresponder à compra.</p>
      <label>Modelo de mensagem<select disabled={busy} value={option} onChange={event => {
        const chosen = ticketMessageOptions.find(([key]) => key === event.target.value)
        if (chosen) setOption(chosen[0])
      }}>{ticketMessageOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <button type="button" disabled={busy} onClick={applyTemplate}>Aplicar modelo neste ticket</button>
      <div className="jt-ticket-previews">
        <label>Mensagem para motorista<textarea disabled={busy} value={active.driverMessage || generated.driver} onChange={event => updateDraft({ driverMessage: event.target.value, driverSent: false })} /></label>
        <label>Mensagem para cliente<textarea disabled={busy} value={active.customerMessage || generated.customer} onChange={event => updateDraft({ customerMessage: event.target.value, customerSent: false })} /></label>
      </div>
      <label><input type="checkbox" disabled={busy || !/^\d{15}$/.test(active.values.remessa)} checked={active.reviewed ?? false} onChange={event => updateDraft({ reviewed: event.target.checked })} /> Conferi remessa, campos e textos com a fonte original.</label>
      <button type="button" disabled={busy || duplicate} onClick={() => void saveCurrent()}>Salvar ticket</button>
      <button type="button" disabled={busy || !dirty} onClick={discard}>{active.version ? 'Descartar edições e carregar versão salva' : 'Descartar rascunho não salvo'}</button>
      <button type="button" disabled={busy || !active.version} onClick={() => void showHistory()}>Ver histórico</button>
      <fieldset disabled={busy}><legend>Destinatário para enviar pelo WhatsApp</legend>
        <label><input type="radio" name="ticket-recipient" checked={channel === 'customer'} onChange={() => setChannel('customer')} /> Cliente</label>
        <label><input type="radio" name="ticket-recipient" checked={channel === 'driver'} onChange={() => setChannel('driver')} /> Motorista</label>
      </fieldset>
      <p>Telefone selecionado: {phone || 'não informado'} {phone && !normalizedPhone && '· inválido; confira DDD e número'}</p>
      <button type="button" disabled={!canMessage} onClick={openWhatsApp}>Enviar pelo WhatsApp</button>
      <button type="button" disabled={!canMessage} onClick={() => void copy()}>Copiar mensagem selecionada</button>
      <button type="button" disabled={!canMessage || (channel === 'customer' ? active.customerSent : active.driverSent)} onClick={markSent}>Já enviei · registrar envio</button>
      <p>Salve o ticket revisado antes de enviar. O botão abre o WhatsApp com o texto pronto; clique em enviar no WhatsApp. A confirmação de envio aqui é manual, não confirmação de entrega nem leitura. Não há automação de respostas.</p>
      {history && <div><h3>Histórico · últimas 50 versões</h3>{history.map(entry => <details key={entry.version}>
        <summary>Versão {entry.version} · {new Date(entry.changed_at).toLocaleString('pt-BR')} · {entry.content.values.situacao || 'Pendente'}</summary>
        <p>Responsável (ID): {entry.changed_by}</p>
        <dl>{ticketFields.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{entry.content.values[key] || '—'}</dd></div>)}</dl>
        <p>Observações: {entry.content.notes}</p><p>Envio informado · cliente: {entry.content.customerSent ? 'sim' : 'não'} · motorista: {entry.content.driverSent ? 'sim' : 'não'}</p>
        <pre>{entry.content.customerMessage}</pre><pre>{entry.content.driverMessage}</pre>
      </details>)}</div>}
    </div>}
  </section>
}
