import { useEffect, useRef, useState, type FormEvent } from 'react'
import { supabase } from './lib/supabase'
import './invoices.css'

const apiPath = '/api/financial/last-mile-invoices'
const dateTime = (value: string) => new Date(value).toLocaleString('pt-BR')
const formatPeriod = (key: string) => {
  const [year, month, half] = key.split('-')
  return `${half}ª quinzena · ${month}/${year}`
}
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível concluir a operação.'
const accept = '.pdf,.xml,application/pdf,application/xml,text/xml'
type FileReceipt = { id: string; file_name: string; received_at: string }
type InvoiceRequest = { id: string; driver_name: string; expires_at: string; revoked_at: string | null; last_mile_invoice_receipts: FileReceipt[] }
type PublicScope = { driver: string; period: string; expiresAt: string; files: Omit<FileReceipt, 'id'>[] }
type InternalList = { drivers: { id: string; name: string }[]; requests: InvoiceRequest[] }

async function request<T>({ token, body, period }: { token?: string; body?: Record<string, unknown>; period?: string } = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (body) headers['Content-Type'] = 'application/json'
  if (token !== undefined) headers['X-Driver-Invoice-Token'] = token
  else {
    const session = await supabase?.auth.getSession()
    if (!session?.data.session) throw new Error('Entre novamente no sistema.')
    headers.Authorization = `Bearer ${session.data.session.access_token}`
  }
  const response = await fetch(`${apiPath}${period ? `?${new URLSearchParams({ period })}` : ''}`, {
    method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body), cache: 'no-store', referrerPolicy: 'no-referrer',
  })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Serviço de notas fiscais indisponível.')
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Não foi possível confirmar a operação.')
  return data
}

export function PublicLastMileDriverInvoice() {
  const [token] = useState(() => window.location.hash.slice(1))
  const [scope, setScope] = useState<PublicScope | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!/^[a-f0-9]{64}$/.test(token)) { setError('Abra o link individual enviado pelo financeiro.'); return }
    let current = true
    void request<PublicScope>({ token }).then(data => { if (current) setScope(data) })
      .catch(caught => { if (current) setError(errorText(caught)) })
    return () => { current = false }
  }, [token])

  const send = async (event: FormEvent) => {
    event.preventDefault()
    const file = fileInput.current?.files?.[0]
    if (!file || busy || !scope) return
    setError(''); setMessage('')
    if (!/\.(pdf|xml)$/i.test(file.name) || file.size < 1 || file.size > 3145728) {
      setError('Selecione um PDF ou XML de nota fiscal de até 3 MB.'); return
    }
    setBusy(true)
    try {
      const content = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'))
        reader.readAsDataURL(file)
      })
      const receipt = await request<{ duplicate: boolean }>({ token, body: { mode: 'upload', fileName: file.name, content } })
      if (fileInput.current) fileInput.current.value = ''
      setMessage(receipt.duplicate ? 'Esta nota já foi recebida. Nenhuma cópia foi criada.' : 'Nota fiscal recebida.')
      setScope(await request<PublicScope>({ token }))
    } catch (caught) { setError(errorText(caught)) }
    finally { setBusy(false) }
  }

  return <main className="invoice-public">
    <img src="/brand/movidos-fish.png" alt="Movidos" />
    <h1>Enviar nota fiscal · Last Mile</h1>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {!scope && !error && <p role="status">Conferindo link…</p>}
    {scope && <>
      <h2>{scope.driver}</h2>
      <dl className="invoice-scope">
        <div><dt>Quinzena</dt><dd>{formatPeriod(scope.period)}</dd></div>
        <div><dt>Validade do link</dt><dd>{dateTime(scope.expiresAt)}</dd></div>
      </dl>
      <form onSubmit={send}>
        <label>Nota fiscal (PDF ou XML, até 3 MB)<input ref={fileInput} type="file" accept={accept} required disabled={busy} /></label>
        <button type="submit" disabled={busy}>{busy ? 'Enviando…' : 'Enviar nota fiscal'}</button>
      </form>
      <h2>Notas recebidas ({scope.files.length})</h2>
      {scope.files.length ? <ul>{scope.files.map((file, index) => <li key={index}>{file.file_name}<small>{dateTime(file.received_at)}</small></li>)}</ul> : <p>Nenhuma nota recebida.</p>}
    </>}
  </main>
}

function currentPeriod() {
  const now = new Date()
  return [`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`, now.getDate() <= 15 ? '1' : '2']
}

export function LastMileDriverInvoices() {
  const [[defaultMonth, defaultHalf]] = useState(currentPeriod)
  const [month, setMonth] = useState(defaultMonth)
  const [half, setHalf] = useState(defaultHalf)
  const period = `${month}-${half}`
  const validPeriod = /^20[0-9]{2}-(0[1-9]|1[0-2])-[12]$/.test(period)
  const [snapshot, setSnapshot] = useState<{ key: string; data: InternalList } | null>(null)
  const [reload, setReload] = useState(0)
  const [driverId, setDriverId] = useState('')
  const [days, setDays] = useState('7')
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const list = snapshot?.key === period ? snapshot.data : undefined

  useEffect(() => {
    if (!validPeriod) { setLoading(false); return }
    let current = true
    setLoading(true)
    void request<InternalList>({ period }).then(data => { if (current) setSnapshot({ key: period, data }) })
      .catch(caught => { if (current) { setSnapshot(null); setError(errorText(caught)) } })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [period, reload, validPeriod])

  const run = async (operation: () => Promise<void>) => {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await operation() }
    catch (caught) { setError(errorText(caught)) }
    finally { setBusy(false) }
  }
  const create = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      const result = await request<{ token: string }>({ body: { mode: 'create', driverId, period, days: Number(days) } })
      setLink(`${window.location.origin}/enviar-nota-motorista#${result.token}`)
      setMessage('Link criado. Copie-o antes de sair desta tela.')
      setReload(value => value + 1)
    })
  }
  const revoke = (row: InvoiceRequest) => {
    if (!window.confirm(`Revogar o link de ${row.driver_name}? As notas recebidas serão mantidas.`)) return
    void run(async () => {
      await request({ body: { mode: 'revoke', requestId: row.id, expiresAt: row.expires_at } })
      setLink(''); setMessage('Link revogado.')
      setReload(value => value + 1)
    })
  }
  const download = (file: FileReceipt) => run(async () => {
    const result = await request<{ url: string }>({ body: { mode: 'download', fileId: file.id } })
    const anchor = document.createElement('a')
    anchor.href = result.url
    anchor.referrerPolicy = 'no-referrer'
    anchor.rel = 'noopener noreferrer'
    anchor.click()
  })

  return <section className="card invoice-management">
    <header><div><h1>Notas fiscais de motoristas</h1><p>Crie um link individual por motorista e quinzena e acompanhe os recebimentos.</p></div>
      <button type="button" disabled={busy || loading || !validPeriod} onClick={() => { setError(''); setReload(value => value + 1) }}>Atualizar</button>
    </header>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    <div className="invoice-filters">
      <label>Mês<input type="month" min="2000-01" max="2099-12" value={month} disabled={busy} onChange={event => { setMonth(event.target.value); setLink(''); setMessage(''); setError('') }} /></label>
      <label>Quinzena<select value={half} disabled={busy} onChange={event => { setHalf(event.target.value); setLink(''); setMessage(''); setError('') }}>
        <option value="1">1ª (dias 1 a 15)</option><option value="2">2ª (dia 16 ao fim do mês)</option>
      </select></label>
    </div>
    {list && <form className="invoice-link" onSubmit={create}>
      <label>Motorista<select required value={driverId} onChange={event => setDriverId(event.target.value)} disabled={busy || loading}>
        <option value="">Selecione</option>{list.drivers.map(driver => <option key={driver.id} value={driver.id}>{driver.name}</option>)}
      </select></label>
      <label>Validade em dias<input type="number" min={1} max={30} required value={days} onChange={event => setDays(event.target.value)} disabled={busy || loading} /></label>
      <button type="submit" disabled={busy || loading || !driverId}>Gerar link individual</button>
    </form>}
    {link && <div className="invoice-link">
      <label>Link individual<input readOnly value={link} onFocus={event => event.target.select()} /></label>
      <button type="button" disabled={busy} onClick={() => void run(async () => { await navigator.clipboard.writeText(link); setMessage('Link copiado.') })}>Copiar link</button>
    </div>}
    <h2>Recebimentos da quinzena</h2>
    {!validPeriod && <p>Selecione um mês válido.</p>}
    {loading && <p role="status">Carregando recebimentos…</p>}
    {list && (list.requests.length ? <div className="invoice-table">
      <table><thead><tr><th>Motorista</th><th>Link</th><th>Notas recebidas</th><th>Ações</th></tr></thead>
        <tbody>{list.requests.map(row => {
          const active = !row.revoked_at && Date.parse(row.expires_at) > Date.now()
          return <tr key={row.id}><td>{row.driver_name}</td><td>{row.revoked_at ? 'Revogado' : active ? 'Ativo' : 'Expirado'}<small>Validade: {dateTime(row.expires_at)}</small></td>
            <td>{row.last_mile_invoice_receipts.length ? row.last_mile_invoice_receipts.map(file =>
              <div key={file.id}><button type="button" disabled={busy} onClick={() => void download(file)}>Baixar {file.file_name}</button><small>{dateTime(file.received_at)}</small></div>) : 'Nenhuma'}</td>
            <td>{active && <button type="button" disabled={busy || loading} onClick={() => revoke(row)}>Revogar link</button>}</td>
          </tr>
        })}</tbody>
      </table>
    </div> : <p>Nenhum link emitido para esta quinzena.</p>)}
  </section>
}
