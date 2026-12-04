import { useEffect, useRef, useState } from 'react'
import { useAccess } from './access'
import { supabase } from './lib/supabase'
import { contestationCsv } from './contestationExport'
import { evidenceDownloadName, evidenceFormat, evidenceType, MAX_EVIDENCE_BYTES, MAX_EVIDENCE_FILES, safeContestationName, validateContestation } from './contestationShared'
import './invoices.css'

type Period = { id: string; label: string; partner: string }
type Submission = {
  id: string; financial_period_id: string; drop_name: string; responsible: string; period_label: string; identifiers: string[]
  observation: string; files: { name: string; path: string; size: number; digest: string; identifier?: string }[]
  status: string; created_at: string; review_note: string | null
}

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
  const [dropName, setDropName] = useState(''), [responsible, setResponsible] = useState('')
  const [periodId, setPeriodId] = useState(''), [identifiers, setIdentifiers] = useState('')
  const [observation, setObservation] = useState(''), [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [fileIdentifiers, setFileIdentifiers] = useState<string[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('')
  const filesInput = useRef<HTMLInputElement>(null)
  const identifierOptions = [...new Set(identifiers.split(/[\n,;]+/).map(value => value.trim()).filter(Boolean))]
  useEffect(() => {
    let active = true
    void request(undefined, '?public=periods').then(result => { if (active) setPeriods(result.periods) }).catch(caught => { if (active) setError(caught.message) })
    return () => { active = false }
  }, [])
  const submit = async () => {
    setBusy(true); setError(''); setMessage('')
    try {
      if (!supabase) throw new Error('Armazenamento indisponível.')
      const files = selectedFiles
      if (files.length > MAX_EVIDENCE_FILES) throw new Error('Selecione até 5 arquivos.')
      const manifests = []
      for (const [index, file] of files.entries()) {
        const type = file.type || evidenceType(file.name)
        if (!evidenceFormat(file.name, type) || !file.size || file.size > MAX_EVIDENCE_BYTES) throw new Error('Selecione JPEG, PNG, WebP, PDF, MP4, MOV ou WebM de até 25 MB por arquivo.')
        manifests.push({ name: file.name, type, size: file.size, digest: await sha256(await file.arrayBuffer()), identifier: fileIdentifiers[index] ?? '' })
      }
      const fields = validateContestation({
        dropName, responsible, periodId, identifiers: identifierOptions, observation, files: manifests,
      })
      const contentHash = await sha256(JSON.stringify(fields))
      const clientId = `${contentHash.slice(0, 8)}-${contentHash.slice(8, 12)}-${contentHash.slice(12, 16)}-${contentHash.slice(16, 20)}-${contentHash.slice(20, 32)}`
      const reservation = await request({ mode: 'reserve', clientId, ...fields })
      if (reservation.status === 'uploading') {
        for (let index = 0; index < files.length; index++) {
          const upload = reservation.uploads[index]
          const result = await supabase.storage.from('financial-contestations').uploadToSignedUrl(upload.path, upload.token, files[index], { contentType: manifests[index].type })
          if (result.error && !/already exists|duplicate/i.test(result.error.message)) throw new Error(`Não foi possível enviar ${files[index].name}: ${result.error.message}`)
        }
      }
      const confirmed = await request({ mode: 'finalize', clientId, contentHash })
      setMessage(`Contestação recebida para conferência, sem alteração automática de valores. Protocolo: ${confirmed.protocol}`)
      if (filesInput.current) filesInput.current.value = ''
      setSelectedFiles([]); setFileIdentifiers([])
    } catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }
  return <main className="invoice-public">
    <img src="/brand/movidos-fish.png" alt="Movidos" />
    <h1>Contestar fechamento</h1>
    <p>Informe o DROP, o responsável e os Waybills ou sacas. Se anexar arquivos, indique o código de cada um. O envio não altera valores nem aprova solicitações automaticamente.</p>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <label>Sigla do DROP<input required maxLength={160} value={dropName} disabled={busy} onChange={event => setDropName(event.target.value)} /></label>
      <label>Nome do responsável<input required maxLength={160} value={responsible} disabled={busy} onChange={event => setResponsible(event.target.value)} /></label>
      <label>Fechamento<select required value={periodId} disabled={busy} onChange={event => setPeriodId(event.target.value)}>
        <option value="">Selecione o período</option>{periods.map(period => <option key={period.id} value={period.id}>{period.label} · {period.partner}</option>)}
      </select></label>
      <label>Waybills ou sacas (um por linha; até 100)<textarea required rows={5} value={identifiers} disabled={busy} onChange={event => setIdentifiers(event.target.value)} /></label>
      <label>Observações ou explicações do DROP<textarea rows={4} maxLength={2000} value={observation} disabled={busy} onChange={event => setObservation(event.target.value)} /></label>
      <label>Evidências (até 5; 25 MB por arquivo)<input ref={filesInput} type="file" multiple disabled={busy} accept=".jpg,.jpeg,.png,.webp,.pdf,.mp4,.mov,.webm,image/jpeg,image/png,image/webp,application/pdf,video/mp4,video/quicktime,video/webm" onChange={event => {
        const files = Array.from(event.target.files ?? [])
        setSelectedFiles(files)
        setFileIdentifiers(files.map(() => identifierOptions.length === 1 ? identifierOptions[0] : ''))
      }} /></label>
      {selectedFiles.map((file, index) => <label key={`${index}-${file.name}`}>Código referente a {file.name}
        <select required disabled={busy} value={fileIdentifiers[index] ?? ''} onChange={event => setFileIdentifiers(previous => previous.map((value, position) => position === index ? event.target.value : value))}>
          <option value="">Selecione o Waybill ou saca</option>{identifierOptions.map(identifier => <option key={identifier} value={identifier}>{identifier}</option>)}
        </select>
      </label>)}
      <button type="submit" disabled={busy || !periods.length}>{busy ? 'Enviando e conferindo...' : 'Enviar contestação'}</button>
    </form>
  </main>
}

export default function FinancialContestations() {
  const { can } = useAccess()
  const [items, setItems] = useState<Submission[]>([]), [next, setNext] = useState<number | null>(null)
  const [exportDrop, setExportDrop] = useState(''), [exportPeriod, setExportPeriod] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const load = async (offset = 0) => {
    setBusy(true); setError('')
    try {
      const result = await request(undefined, `?offset=${offset}`, true)
      setItems(previous => offset ? [...previous, ...result.submissions] : result.submissions)
      setNext(result.nextOffset)
    } catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [])
  const act = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setMessage('')
    try { await action() } catch (caught) { setError((caught as Error).message) }
    finally { setBusy(false) }
  }
  const downloadGroup = async (archive: boolean) => {
    if (!exportDrop || !exportPeriod) throw new Error('Selecione um DROP e um período.')
    const records: Submission[] = []
    let offset: number | null = 0
    while (offset !== null) {
      const query = new URLSearchParams({ export: '1', drop: exportDrop, periodId: exportPeriod, offset: String(offset) })
      const page = await request(undefined, `?${query}`, true)
      records.push(...page.submissions)
      offset = page.nextOffset
    }
    if (!records.length) throw new Error('Nenhuma contestação encontrada para este DROP e período.')
    const csv = contestationCsv(records)
    const stem = `${safeContestationName(exportDrop)}_${safeContestationName(records[0].period_label)}`
    if (!archive) {
      saveDownload(`${stem}_contestacoes.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8' }))
      setMessage(`${records.length} contestação(ões) incluídas na planilha.`)
      return
    }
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
  const drops = [...new Set(items.map(item => item.drop_name))].sort((a, b) => a.localeCompare(b, 'pt-BR'))
  const periods = [...new Map(items.filter(item => item.drop_name === exportDrop).map(item => [item.financial_period_id, { id: item.financial_period_id, label: item.period_label }])).values()]
  const link = `${window.location.origin}/contestar-fechamento`
  return <section className="invoice-management">
    <header><h1>Contestações financeiras</h1><button type="button" disabled={busy} onClick={() => void load()}>Atualizar</button></header>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <div className="invoice-link"><label>Link público compartilhado<input readOnly value={link} onFocus={event => event.target.select()} /></label><button type="button" onClick={() => void act(async () => { await navigator.clipboard.writeText(link); setMessage('Link copiado.') })}>Copiar link</button></div>
    <div className="invoice-filters"><label>DROP para exportar<select aria-label="DROP para exportar" value={exportDrop} disabled={busy} onChange={event => { setExportDrop(event.target.value); setExportPeriod('') }}><option value="">Selecione</option>{drops.map(drop => <option key={drop}>{drop}</option>)}</select></label>
      <label>Período para exportar<select aria-label="Período para exportar" value={exportPeriod} disabled={busy || !exportDrop} onChange={event => setExportPeriod(event.target.value)}><option value="">Selecione</option>{periods.map(period => <option key={period.id} value={period.id}>{period.label}</option>)}</select></label>
      <button type="button" disabled={busy || !exportPeriod} onClick={() => void act(() => downloadGroup(false))}>Baixar planilha CSV</button>
      <button type="button" disabled={busy || !exportPeriod} onClick={() => void act(() => downloadGroup(true))}>Baixar ZIP com arquivos e planilha</button>
    </div>
    <p>Selecione um DROP e período da lista carregada. Se faltar algum mais antigo, clique em Carregar mais. ZIPs grandes são divididos em partes de até 150 MB.</p>
    {items.map(item => <article className="invoice-reconciliation" key={item.id}>
      <h2>{item.drop_name} · {item.period_label}</h2>
      <p>Responsável: {item.responsible} · {new Date(item.created_at).toLocaleString('pt-BR')} · {item.status === 'pending' ? 'Pendente' : item.status === 'reviewed' ? 'Revisada' : 'Rejeitada'}</p>
      <p>Waybills/sacas: {item.identifiers.join(', ')}</p>
      {item.observation && <p>Observações do DROP: {item.observation}</p>}
      <p>Protocolo: {item.id}</p>
      {item.files.map((file, index) => <button key={file.path} type="button" disabled={busy} onClick={() => void act(async () => {
        const result = await request({ mode: 'download', id: item.id, fileIndex: index }, '', true)
        window.location.assign(result.url)
      })}>{file.identifier || 'Código não informado'} · {file.name}</button>)}
      {item.review_note && <p>Revisão: {item.review_note}</p>}
      {item.status === 'pending' && can('financeiro_manage') && <div><label>Nota da revisão<textarea maxLength={2000} value={notes[item.id] || ''} disabled={busy} onChange={event => setNotes({ ...notes, [item.id]: event.target.value })} /></label>
        {(['reviewed', 'rejected'] as const).map(status => <button key={status} type="button" disabled={busy || (notes[item.id] || '').trim().length < 3} onClick={() => void act(async () => {
          await request({ mode: 'review', id: item.id, status, note: notes[item.id] }, '', true)
          await load()
          setMessage('Revisão registrada. Nenhum valor financeiro foi alterado.')
        })}>{status === 'reviewed' ? 'Registrar revisão' : 'Rejeitar contestação'}</button>)}</div>}
    </article>)}
    {next !== null && <button type="button" disabled={busy} onClick={() => void load(next)}>Carregar mais</button>}
  </section>
}
