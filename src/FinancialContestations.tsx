import { useEffect, useRef, useState } from 'react'
import { useAccess } from './access'
import { supabase } from './lib/supabase'
import { contestationCsv, contestationXlsx, type ExportContestation } from './contestationExport'
import { CONTESTATION_PARTNERS, evidenceDownloadName, evidenceFormat, evidenceSizeLimit, evidenceType, isContestationPartner, MAX_VIDEO_EVIDENCE_BYTES, MAX_EVIDENCE_FILES, safeContestationName, validateContestation, type ContestationPartner } from './contestationShared'
import './invoices.css'
import './contestations.css'

type Period = { id: string; label: string; partner: ContestationPartner }
type Catalog = { eligible: Period[]; history: string[]; open: Period[] }
type Evidence = ExportContestation['files'][number] & { type: string }
type Submission = Omit<ExportContestation, 'files'> & { files: Evidence[]; review_note: string | null }
const partners = Object.keys(CONTESTATION_PARTNERS) as ContestationPartner[]
type ContestationItem = { id: string; identifier: string; observation: string; files: File[] }
const newContestationItem = (): ContestationItem => ({ id: crypto.randomUUID(), identifier: '', observation: '', files: [] })

async function request(body?: Record<string, unknown>, query = '', authorized = false) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (authorized) {
    const session = await supabase?.auth.getSession()
    if (!session?.data.session) throw new Error('Entre novamente no sistema.')
    headers.Authorization = `Bearer ${session.data.session.access_token}`
  }
  const response = await fetch(`/api/financial/contestations${query}`, {
    method: body ? 'POST' : 'GET', headers, ...(body ? { body: JSON.stringify(body) } : {}),
    referrerPolicy: 'no-referrer', cache: 'no-store',
  })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('API de contestações indisponível.')
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Não foi possível concluir.')
  return result
}

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
const sha256 = async (value: ArrayBuffer | string) => hex(await crypto.subtle.digest('SHA-256', typeof value === 'string' ? new TextEncoder().encode(value) : value))
const saveDownload = (name: string, content: Blob) => {
  const url = URL.createObjectURL(content)
  const anchor = document.createElement('a')
  anchor.href = url; anchor.download = name
  document.body.append(anchor); anchor.click(); anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

export function ContestationUpload() {
  const [periods, setPeriods] = useState<Period[]>([])
  const fixed = new URLSearchParams(location.search).get('partner')
  const [dropName, setDropName] = useState(''), [responsible, setResponsible] = useState('')
  const [partner, setPartner] = useState<ContestationPartner | ''>(isContestationPartner(fixed) ? fixed : '')
  const period = periods.find(period => period.partner === partner)
  const [observation, setObservation] = useState('')
  const [entries, setEntries] = useState<ContestationItem[]>(() => [newContestationItem()])
  const [localVideo, setLocalVideo] = useState<{ entryId: string; file: File } | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const form = useRef<HTMLFormElement>(null), submitting = useRef(false)
  const fileCount = entries.reduce((sum, entry) => sum + entry.files.length, 0)
  const putEntry = (id: string, values: Partial<Pick<ContestationItem, 'identifier' | 'observation' | 'files'>>) =>
    setEntries(previous => previous.map(entry => entry.id === id ? { ...entry, ...values } : entry))
  useEffect(() => {
    let active = true
    const query = new URLSearchParams({ public: 'periods', ...(fixed !== null ? { partner: fixed } : {}) })
    void request(undefined, `?${query}`).then(result => { if (active) setPeriods(result.periods) }).catch(caught => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [fixed])
  const submit = async () => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true); setError(''); setMessage('')
    try {
      if (!supabase) throw new Error('Armazenamento indisponível.')
      if (!period) throw new Error('Não há período aberto para este parceiro.')
      const evidence = entries.flatMap(entry => entry.files.map(file => ({ file, identifier: entry.identifier.trim() })))
      const files = evidence.map(entry => entry.file)
      if (files.length > MAX_EVIDENCE_FILES) throw new Error(`Selecione até ${MAX_EVIDENCE_FILES} arquivos no total, somando todos os Waybills/sacas.`)
      const manifests = []
      for (const { file, identifier } of evidence) {
        const type = file.type || evidenceType(file.name)
        if (!evidenceFormat(file.name, type) || !file.size || file.size > evidenceSizeLimit(type)) throw new Error('Selecione vídeos MP4, MOV ou WebM de até 50 MB, ou fotos JPEG, PNG, WebP e PDFs de até 25 MB por arquivo.')
        manifests.push({ name: file.name, type, size: file.size, digest: await sha256(await file.arrayBuffer()), identifier })
      }
      const fields = validateContestation({
        dropName, responsible, periodId: period.id, identifiers: entries.map(entry => entry.identifier.trim()), observation, files: manifests,
        identifierObservations: entries.map(entry => ({ identifier: entry.identifier.trim(), observation: entry.observation })),
      })
      const contentHash = await sha256(JSON.stringify(fields))
      const clientId = `${contentHash.slice(0, 8)}-${contentHash.slice(8, 12)}-${contentHash.slice(12, 16)}-${contentHash.slice(16, 20)}-${contentHash.slice(20, 32)}`
      const reservation = await request({ mode: 'reserve', clientId, partner, ...fields })
      if (reservation.status === 'uploading') {
        for (let index = 0; index < files.length; index++) {
          const upload = reservation.uploads[index]
          const result = await supabase.storage.from('financial-contestations').uploadToSignedUrl(upload.path, upload.token, files[index], { contentType: manifests[index].type })
          if (result.error && !/already exists|duplicate/i.test(result.error.message)) throw new Error(`Não foi possível enviar ${files[index].name}: ${result.error.message}`)
        }
      }
      const confirmed = await request({ mode: 'finalize', clientId, contentHash })
      setMessage(`Contestação recebida para conferência, sem alteração automática de valores. Protocolo: ${confirmed.protocol}`)
      form.current?.querySelectorAll<HTMLInputElement>('input[type="file"]').forEach(input => { input.value = '' })
      setEntries(previous => previous.map(entry => ({ ...entry, files: [] })))
    } catch (caught) { setError((caught as Error).message) }
    finally { submitting.current = false; setBusy(false) }
  }
  const visibleVideo = localVideo && entries.some(entry => entry.id === localVideo.entryId && entry.files.includes(localVideo.file)) ? localVideo : null
  return <main className={`invoice-public contestation-public${partner ? ` contestation-${partner}` : ''}`}>
    <img src="/brand/movidos-fish.png" alt="Movidos" />
    <h1>Contestar fechamento{partner ? ` · ${CONTESTATION_PARTNERS[partner]}` : ''}</h1>
    <p>Informe cada Waybill ou saca junto de sua observação e seus comprovantes. Cada arquivo fica vinculado ao código da mesma linha. O envio não altera valores nem aprova solicitações automaticamente.</p>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <form ref={form} onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>Sigla do DROP<input required maxLength={160} value={dropName} disabled={busy} onChange={event => setDropName(event.target.value)} /></label>
      <label>Nome do responsável<input required maxLength={160} value={responsible} disabled={busy} onChange={event => setResponsible(event.target.value)} /></label>
      {isContestationPartner(fixed) ? <p>Parceiro: {CONTESTATION_PARTNERS[fixed]}</p>
        : <label>Parceiro<select required value={partner} disabled={busy} onChange={event => setPartner(event.target.value as ContestationPartner | '')}>
          <option value="">Selecione o parceiro</option>{partners.map(key => <option key={key} value={key}>{CONTESTATION_PARTNERS[key]}</option>)}
        </select></label>}
      <p>Fechamento: {period?.label ?? (partner ? 'Nenhum período aberto' : 'Selecione o parceiro')}</p>
      <p>Até 100 Waybills/sacas e {MAX_EVIDENCE_FILES} arquivos no total por envio. Limite por arquivo: 50 MB para vídeos e 25 MB para fotos ou PDF. Selecionados: {fileCount} de {MAX_EVIDENCE_FILES} arquivos.</p>
      {fileCount > MAX_EVIDENCE_FILES && <p role="alert">Remova arquivos para continuar. O limite é de {MAX_EVIDENCE_FILES} por envio.</p>}
      {entries.map((entry, index) => <fieldset className="contestation-item" key={entry.id} disabled={busy}>
        <legend>Pacote/saca {index + 1}</legend>
        <div className="contestation-item-fields">
          <label>Waybill ou saca {index + 1}<input required maxLength={120} value={entry.identifier} onChange={event => putEntry(entry.id, { identifier: event.target.value })}/></label>
          <label>Comprovantes do pacote/saca {index + 1}<input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.mp4,.mov,.webm,image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/quicktime,video/webm" onChange={event => putEntry(entry.id, { files: Array.from(event.target.files ?? []) })}/></label>
          <label>Observação do pacote/saca {index + 1}<textarea aria-label={`Observação do pacote/saca ${index + 1}`} rows={3} maxLength={2000} value={entry.observation} onChange={event => putEntry(entry.id, { observation: event.target.value })}/></label>
        </div>
        {entry.files.length > 0 && <ul className="contestation-local-files">{entry.files.map((file, fileIndex) => {
          const format = evidenceFormat(file.name, file.type || evidenceType(file.name))
          const playing = visibleVideo?.entryId === entry.id && visibleVideo.file === file
          return <li key={fileIndex}>{file.name}{format?.mime.startsWith('video/') && <>
            <button type="button" aria-expanded={playing} onClick={() => setLocalVideo(playing ? null : { entryId: entry.id, file })}>{playing ? 'Fechar vídeo' : `Ver vídeo: ${file.name}`}</button>
            {playing && <VideoPreview content={file} />}
          </>}</li>
        })}</ul>}
        <button type="button" disabled={entries.length === 1} aria-label={`Remover pacote/saca ${index + 1}`} onClick={() => setEntries(previous => previous.filter(item => item.id !== entry.id))}>Remover linha</button>
      </fieldset>)}
      <button type="button" disabled={busy || entries.length >= 100} onClick={() => setEntries(previous => [...previous, newContestationItem()])}>Adicionar Waybill/saca</button>
      <label>Observações gerais (opcional)<textarea rows={3} maxLength={2000} value={observation} disabled={busy} onChange={event => setObservation(event.target.value)}/></label>
      <button type="submit" disabled={busy || !period || fileCount > MAX_EVIDENCE_FILES}>{busy ? 'Enviando e conferindo...' : 'Enviar contestação'}</button>
    </form>
  </main>
}

function VideoPreview({ content }: { content: Blob }) {
  const [url, setUrl] = useState('')
  const [unplayable, setUnplayable] = useState(false)
  useEffect(() => {
    const objectUrl = URL.createObjectURL(content)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [content])
  return <>
    <video className="contestation-video" src={url || undefined} controls playsInline preload="metadata" onError={() => { if (url) setUnplayable(true) }} />
    {unplayable && <p role="status">Este navegador não consegue reproduzir o vídeo. Você ainda pode conferir o arquivo fora do sistema.</p>}
  </>
}

export default function FinancialContestations() {
  const { can } = useAccess()
  const [items, setItems] = useState<Submission[]>([]), [next, setNext] = useState<number | null>(null)
  const [catalog, setCatalog] = useState<Catalog>({ eligible: [], history: [], open: [] })
  const [period, setPeriod] = useState(''), [partner, setPartner] = useState('')
  const [drafts, setDrafts] = useState<Partial<Record<ContestationPartner, string>>>({})
  const [expanded, setExpanded] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ id: string; index: number; content: Blob } | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const loadCatalog = async () => {
    const result = await request(undefined, '?admin=periods', true) as Catalog
    setCatalog(result)
  }
  const filters = (selectedPeriod: string, selectedPartner: string, offset: number, exporting = false) =>
    new URLSearchParams({ periodLabel: selectedPeriod, offset: String(offset), ...(selectedPartner ? { partner: selectedPartner } : {}), ...(exporting ? { export: '1' } : {}) })
  const load = async (selectedPeriod: string, selectedPartner: string, offset = 0) => {
    if (!selectedPeriod) return
    const result = await request(undefined, `?${filters(selectedPeriod, selectedPartner, offset)}`, true)
    setItems(previous => offset ? [...previous, ...result.submissions] : result.submissions)
    setNext(result.nextOffset)
  }
  const act = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setMessage('')
    try { await action() } catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void act(loadCatalog) }, [])
  const changeFilters = (selectedPeriod: string, selectedPartner: string) => {
    setPeriod(selectedPeriod); setPartner(selectedPartner); setItems([]); setNext(null); setExpanded(null); setPreview(null)
    void act(() => load(selectedPeriod, selectedPartner))
  }
  const downloadGroup = async (archive: boolean) => {
    if (!period) throw new Error('Selecione um período.')
    const records: Submission[] = []
    let offset: number | null = 0
    while (offset !== null) {
      const query = filters(period, '', offset, true)
      const page = await request(undefined, `?${query}`, true)
      records.push(...page.submissions)
      offset = page.nextOffset
    }
    if (!records.length) throw new Error('Nenhuma contestação encontrada para este período.')
    const stem = safeContestationName(period)
    if (!archive) {
      saveDownload(`${stem}_contestacoes.xlsx`, new Blob([await contestationXlsx(records)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      setMessage(`${records.length} contestação(ões) incluídas na planilha.`)
      return
    }
    const csv = contestationCsv(records)
    const { default: PizZip } = await import('pizzip')
    let zip = new PizZip(), bytes = 0, part = 1, saved = 0
    zip.file('contestacoes.csv', csv)
    const flush = () => {
      saveDownload(`${stem}_comprovantes_parte_${part}.zip`, zip.generate({ type: 'blob', compression: 'STORE' }))
      saved++; part++; bytes = 0
      zip = new PizZip(); zip.file('contestacoes.csv', csv)
    }
    for (const record of records) {
      for (const [index, file] of record.files.entries()) {
        if (bytes && bytes + file.size > 150 * 1024 * 1024) flush()
        setMessage(`Baixando comprovante ${record.id.slice(0, 8)} · ${file.identifier}…`)
        const signed = await request({ mode: 'download', id: record.id, fileIndex: index }, '', true)
        const response = await fetch(signed.url, { referrerPolicy: 'no-referrer', cache: 'no-store', credentials: 'omit' })
        if (!response.ok) throw new Error(`Não foi possível baixar ${file.name}. Tente novamente.`)
        const content = await response.arrayBuffer()
        if (content.byteLength !== file.size || await sha256(content) !== file.digest) throw new Error(`O arquivo ${file.name} não corresponde ao envio original.`)
        zip.file(evidenceDownloadName(record.drop_name, file.identifier, file.name, record.id, index), content, { binary: true })
        bytes += content.byteLength
      }
    }
    flush()
    setMessage(`${records.length} contestação(ões) exportadas em ${saved} ZIP(s) com planilha. Se necessário, autorize múltiplos downloads no navegador.`)
  }
  const openVideo = async (item: Submission, index: number) => {
    setPreview(null)
    const file = item.files[index]
    const mime = evidenceFormat(file.name, file.type)?.mime
    if (!mime?.startsWith('video/') || file.size < 1 || file.size > MAX_VIDEO_EVIDENCE_BYTES) throw new Error('Vídeo indisponível.')
    const signed = await request({ mode: 'preview', id: item.id, fileIndex: index }, '', true)
    const response = await fetch(signed.url, { referrerPolicy: 'no-referrer', cache: 'no-store', credentials: 'omit' })
    if (!response.ok || !response.body) throw new Error('Não foi possível carregar o vídeo.')
    const reader = response.body.getReader()
    const content = new Uint8Array(file.size)
    let received = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (received + value.byteLength > content.byteLength) {
          await reader.cancel()
          throw new Error('Vídeo divergente do envio original.')
        }
        content.set(value, received)
        received += value.byteLength
      }
    } finally { reader.releaseLock() }
    if (received !== file.size || await sha256(content.buffer) !== file.digest) throw new Error('Vídeo divergente do envio original.')
    setPreview({ id: item.id, index, content: new Blob([content], { type: mime }) })
  }
  const grouped = new Map<string, Submission[]>()
  for (const item of items) {
    const group = grouped.get(item.drop_name) ?? []
    group.push(item); grouped.set(item.drop_name, group)
  }
  const periods = [...new Set([...catalog.history, ...catalog.eligible.map(entry => entry.label)])].sort((a, b) => b.localeCompare(a, 'pt-BR', { numeric: true }))
  const partnerLabel = (key?: ContestationPartner | null) => key ? CONTESTATION_PARTNERS[key] : 'Não identificado'
  const details = (item: Submission) => <article className={`invoice-reconciliation contestation-partner-card${item.partner ? ` contestation-${item.partner}` : ''}`} key={item.id}>
    <h3>{partnerLabel(item.partner)} · {item.responsible}</h3>
    <p>{new Date(item.created_at).toLocaleString('pt-BR')} · {item.status === 'pending' ? 'Pendente' : item.status === 'reviewed' ? 'Revisada' : 'Rejeitada'}</p>
    {item.observation && <p>Observações do DROP: {item.observation}</p>}
    <p>Protocolo: {item.id}</p>
    {[...item.identifiers, ...(item.files.some(file => !item.identifiers.includes(file.identifier ?? '')) ? [null] : [])].map(identifier => {
      const observation = item.identifier_observations?.find(entry => entry.identifier === identifier)?.observation
      const files = item.files.map((file, index) => ({ file, index })).filter(({ file }) => identifier === null ? !item.identifiers.includes(file.identifier ?? '') : file.identifier === identifier)
      return <section className="contestation-evidence" key={identifier === null ? 'unmapped' : `identifier-${identifier}`}>
        <h4>{identifier ? `Waybill/saca: ${identifier}` : 'Arquivos sem código informado'}</h4>
        {observation && <p>Observação deste pacote/saca: {observation}</p>}
        {files.map(({ file, index }) => <div key={index}>
          <button type="button" disabled={busy} onClick={() => void act(async () => {
            const result = await request({ mode: 'download', id: item.id, fileIndex: index }, '', true)
            window.location.assign(result.url)
          })}>{file.identifier || 'Código não informado'} · {file.name}</button>
          {evidenceFormat(file.name, file.type)?.mime.startsWith('video/') && <button type="button" disabled={busy}
            onClick={() => preview?.id === item.id && preview.index === index ? setPreview(null) : void act(() => openVideo(item, index))}>
            {preview?.id === item.id && preview.index === index ? 'Fechar vídeo' : `Ver vídeo: ${file.name}`}
          </button>}
          {preview?.id === item.id && preview.index === index && <VideoPreview content={preview.content} />}
        </div>)}
      </section>
    })}
    {item.review_note && <p>Revisão: {item.review_note}</p>}
    {item.status === 'pending' && can('financeiro_manage') && <div><label>Nota da revisão<textarea maxLength={2000} value={notes[item.id] || ''} disabled={busy} onChange={event => setNotes({ ...notes, [item.id]: event.target.value })} /></label>
      {(['reviewed', 'rejected'] as const).map(status => <button key={status} type="button" disabled={busy || (notes[item.id] || '').trim().length < 3} onClick={() => void act(async () => {
        await request({ mode: 'review', id: item.id, status, note: notes[item.id] }, '', true)
        await load(period, partner)
        setMessage('Revisão registrada. Nenhum valor financeiro foi alterado.')
      })}>{status === 'reviewed' ? 'Registrar revisão' : 'Rejeitar contestação'}</button>)}</div>}
  </article>
  return <section className="invoice-management">
    <header><h1>Contestações financeiras</h1><button type="button" disabled={busy} onClick={() => void act(async () => { await loadCatalog(); await load(period, partner) })}>Atualizar</button></header>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <div className="invoice-filters">
      <label>Período<select aria-label="Período" value={period} disabled={busy} onChange={event => changeFilters(event.target.value, '')}><option value="">Selecione o período</option>{periods.map(label => <option key={label}>{label}</option>)}</select></label>
      <label>Parceiro<select aria-label="Parceiro" value={partner} disabled={busy || !period} onChange={event => changeFilters(period, event.target.value)}><option value="">Todos os parceiros</option>{partners.map(key => <option value={key} key={key}>{partnerLabel(key)}</option>)}</select></label>
      <button type="button" disabled={busy || !period} onClick={() => void act(() => downloadGroup(false))}>Baixar XLSX consolidado do período</button>
      <button type="button" disabled={busy || !period} onClick={() => void act(() => downloadGroup(true))}>Baixar ZIP com comprovantes e planilha</button>
    </div>
    {period && <p>As exportações incluem todos os DROPs e parceiros do período, mesmo quando a tabela estiver filtrada.</p>}
    {period && <div className="contestation-partner-nav" aria-label="Visualização por parceiro">
      <button type="button" aria-pressed={!partner} disabled={busy} onClick={() => changeFilters(period, '')}>Visão geral</button>
      {partners.map(key => <button type="button" key={key} className={`contestation-${key}`} aria-pressed={partner === key} disabled={busy} onClick={() => changeFilters(period, key)}>{partnerLabel(key)}</button>)}
    </div>}
    {!!grouped.size && <div className="contestation-table"><table>
      <thead><tr><th scope="col">DROP</th><th scope="col">Parceiros</th><th scope="col">Contestações carregadas</th><th scope="col">Detalhes</th></tr></thead>
      {Array.from(grouped, ([drop, records], index) => <tbody key={drop}>
        <tr><th scope="row">{drop}</th><td>{[...new Set(records.map(item => partnerLabel(item.partner)))].join(', ')}</td><td>{records.length}</td>
          <td><button type="button" disabled={busy} aria-expanded={expanded === drop} aria-controls={`contestation-drop-${index}`}
            onClick={() => { setPreview(null); setExpanded(expanded === drop ? null : drop) }}>{expanded === drop ? 'Recolher' : 'Expandir'} {drop}</button></td></tr>
        <tr id={`contestation-drop-${index}`} hidden={expanded !== drop}><td colSpan={4}>{expanded === drop && records.map(details)}</td></tr>
      </tbody>)}
    </table></div>}
    {period && !busy && !grouped.size && <p>Nenhuma contestação para os filtros selecionados.</p>}
    {next !== null && <button type="button" disabled={busy} onClick={() => void act(() => load(period, partner, next))}>Carregar mais</button>}
    <section className="contestation-links">
      <h2>Links fixos de recebimento</h2>
      <p>Trocar ou fechar um período não altera os links nem remove o histórico recebido.</p>
      {partners.map(key => {
        const link = `${window.location.origin}/contestar-fechamento?partner=${key}`
        const open = catalog.open.find(entry => entry.partner === key)
        const value = drafts[key] ?? open?.id ?? ''
        return <div key={key} className={`contestation-partner-card contestation-${key}`}>
          <h3>{partnerLabel(key)}</h3>
          <div className="invoice-link"><label>Link público · {partnerLabel(key)}<input readOnly value={link} onFocus={event => event.target.select()} /></label>
            <button type="button" disabled={busy} onClick={() => void act(async () => { await navigator.clipboard.writeText(link); setMessage('Link copiado.') })}>Copiar link</button></div>
          <p>Período aberto para {partnerLabel(key)}: {open?.label ?? 'Nenhum'}</p>
          {can('financeiro_manage') && <div className="invoice-filters">
            <label>Recebimento · {partnerLabel(key)}<select value={value} disabled={busy} onChange={event => setDrafts({ ...drafts, [key]: event.target.value })}>
              <option value="">Fechar recebimento</option>
              {catalog.eligible.filter(entry => entry.partner === key).map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select></label>
            <button type="button" disabled={busy || value === (open?.id ?? '')} onClick={() => void act(async () => {
              await request({ mode: 'set-period', partner: key, periodId: value || null }, '', true)
              await loadCatalog()
              setDrafts(previous => ({ ...previous, [key]: undefined }))
              setMessage(`Recebimento de ${partnerLabel(key)} atualizado.`)
            })}>Salvar período de {partnerLabel(key)}</button>
          </div>}
        </div>
      })}
    </section>
  </section>
}
