import { useEffect, useState, type ChangeEvent } from 'react'
import { formatSla, renderSlaImage } from './slaIndicatorImage'
import { slaRate, slaWeekDates, summarizeSlaWorkbook, type SlaSummary } from './jtSlaData'
import { supabase } from './lib/supabase'
import './sla-indicators.css'

type History = Record<string, number>
type Image = { blob: Blob; url: string }
const dateInput = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const weekOf = (day: string) => {
  const date = new Date(`${day}T12:00:00`)
  date.setDate(date.getDate() - (date.getDay() + 6) % 7)
  return dateInput(date)
}
const toBlob = (canvas: HTMLCanvasElement): Promise<Blob> => new Promise((resolve, reject) =>
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível gerar o PNG.')), 'image/png'))
function readHistory(key: string): History {
  const raw = localStorage.getItem(key)
  if (!raw) return {}
  const entries: unknown = JSON.parse(raw)
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('Histórico de SLA inválido.')
  return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, number] =>
    /^\d{4}-\d{2}-\d{2}$/.test(entry[0]) && typeof entry[1] === 'number' && entry[1] >= 0 && entry[1] <= 100))
}

export default function SlaIndicators({ userId = 'local' }: { userId?: string }) {
  const storageKey = `movidos-jt-sla:${userId}`
  const [month, setMonth] = useState(() => dateInput(new Date()).slice(0, 7))
  const [history, setHistory] = useState<History>({})
  const [reports, setReports] = useState<Record<string, SlaSummary>>({})
  const [summary, setSummary] = useState<SlaSummary | null>(null), [fileName, setFileName] = useState('')
  const day = summary?.day ?? ''
  const [image, setImage] = useState<Image | null>(null), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [message, setMessage] = useState('')
  useEffect(() => {
    try { setHistory(readHistory(storageKey)) }
    catch { setError('Não foi possível ler o histórico de SLA salvo neste navegador.') }
  }, [storageKey])
  useEffect(() => {
    if (!supabase || userId === 'local' || busy) return
    let active = true
    const first = weekOf(`${month}-01`)
    const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()
    const last = slaWeekDates(weekOf(`${month}-${lastDay}`))[6]
    void supabase.from('jt_sla_daily').select('day,total,delivered,problems').gte('day', first).lte('day', last).then(({ data, error }) => {
      if (!active) return
      if (error) { setError(`Não foi possível carregar o histórico compartilhado: ${error.message}`); return }
      const next: Record<string, SlaSummary> = {}
      for (const row of data) next[row.day] = { ...row, outsideDeadline: row.total - row.delivered }
      setReports(previous => ({ ...previous, ...next }))
    })
    return () => { active = false }
  }, [month, userId, busy])
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])
  const invalidate = () => { setImage(null); setMessage(''); setError('') }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    invalidate(); setSummary(null); setFileName(''); setBusy(true)
    try {
      if (!/\.(?:xlsx|xls|xlsm)$/i.test(file.name) || !file.size || file.size > 8 * 1024 * 1024)
        throw new Error('Selecione o Excel exportado do JMS (.xlsx, .xls ou .xlsm), de até 8 MB.')
      const data = await summarizeSlaWorkbook(await file.arrayBuffer())
      if (userId !== 'local') {
        if (!supabase) throw new Error('Conexão indisponível para salvar o relatório.')
        const saved = await supabase.from('jt_sla_daily').upsert({ day: data.day, total: data.total, delivered: data.delivered, problems: data.problems })
        if (saved.error) throw saved.error
      }
      setReports(previous => ({ ...previous, [data.day]: data }))
      setSummary(data); setFileName(file.name)
      setMonth(data.day.slice(0, 7))
      if (userId === 'local') {
        const next = { ...readHistory(storageKey), [data.day]: slaRate(data) }
        localStorage.setItem(storageKey, JSON.stringify(next))
        setHistory(next)
      }
    } catch (caught) { setError(caught && typeof caught === 'object' && 'message' in caught ? String(caught.message) : 'Não foi possível importar ou salvar o relatório.') }
    finally { setBusy(false) }
  }
  const generate = async () => {
    setError(''); setMessage('')
    try {
      if (!summary) throw new Error('Importe o relatório do JMS primeiro.')
      const weekStart = weekOf(day)
      const rates = slaWeekDates(weekStart).map(date => date === day ? slaRate(summary) : reports[date] ? slaRate(reports[date]) : history[date] ?? null)
      setBusy(true)
      const blob = await toBlob(renderSlaImage({ day, weekStart, rates, summary }))
      setImage({ blob, url: URL.createObjectURL(blob) })
      setMessage('Imagem gerada. Confira os números antes de compartilhar.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível gerar as imagens.') }
    finally { setBusy(false) }
  }
  const copy = async (blob: Blob) => {
    setError(''); setMessage('')
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Este navegador não permite copiar imagens. Use Baixar PNG.')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      setMessage('Imagem copiada. Cole no WhatsApp e confira antes de enviar.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Falha ao copiar. Use Baixar PNG.') }
  }
  const download = (url: string) => {
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `jt-sla-${day}.png`; anchor.click()
  }
  const [year, monthNumber] = month.split('-').map(Number)
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const offset = (new Date(Date.UTC(year, monthNumber - 1, 1)).getUTCDay() + 6) % 7
  return <section className="sla-page">
    <header><h1>Indicadores J&amp;T · SLA diário</h1></header>
    <div className="sla-inputs">
      <p>JMS &gt; Indicadores do negócio &gt; Prazo &gt; Entrega realizada &gt; Clicar no número da coluna Deve ser assinado &gt; Exportar &gt; Central de downloads</p>
      <label>Relatório exportado do JMS (.xlsx, .xls, .xlsm)<input type="file" accept=".xlsx,.xls,.xlsm" disabled={busy} onChange={event => void importFile(event)} /></label>
      {fileName && <p role="status">Importado: {fileName} · {summary?.total.toLocaleString('pt-BR')} remessas</p>}
      <div className="sla-input-row"><label>Data do relatório<input type="date" value={day} readOnly /></label>
        {summary && <p>SLA calculado: <strong>{formatSla(slaRate(summary))}</strong></p>}</div>
      <fieldset><legend>Calendário mensal de SLA</legend><label>Mês do calendário<input type="month" value={month} onChange={event => { if (event.target.value) setMonth(event.target.value) }} /></label>
        <div className="sla-week sla-calendar">{['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(label => <strong key={label}>{label}</strong>)}
          {Array.from({ length: offset }, (_, index) => <span key={`offset-${index}`} />)}
          {Array.from({ length: days }, (_, index) => {
            const date = `${month}-${String(index + 1).padStart(2, '0')}`
            const report = reports[date]
            const rate = report ? slaRate(report) : history[date]
            return <div key={date} aria-label={date}>{report
              ? <button type="button" disabled={busy} aria-label={`Selecionar relatório de ${date}`} aria-pressed={day === date} onClick={() => { invalidate(); setSummary(report); setFileName('') }}>{index + 1}<strong>{formatSla(rate)}</strong></button>
              : <>{index + 1}<strong>{rate == null ? '—' : formatSla(rate)}</strong></>}</div>
          })}</div></fieldset>
      <button type="button" disabled={busy || !summary} onClick={() => void generate()}>Gerar imagem</button>
      <p>Selecione um dia salvo para gerar a imagem. Se só aparecer o percentual antigo, reimporte a planilha daquele dia para recuperar os detalhes.</p>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </div>
    {image && <div className="sla-previews"><article><h2>SLA diário e tipos de problema</h2><img src={image.url} alt="Imagem do relatório SLA diário" /><div><button type="button" onClick={() => void copy(image.blob)}>Copiar imagem</button><button type="button" onClick={() => download(image.url)}>Baixar PNG</button></div></article></div>}
  </section>
}
