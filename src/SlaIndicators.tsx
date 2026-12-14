import { useEffect, useState, type ChangeEvent } from 'react'
import { formatSla, renderSlaImage } from './slaIndicatorImage'
import { slaRate, slaWeekDates, summarizeSlaWorkbook, type SlaSummary } from './jtSlaData'
import './sla-indicators.css'

type History = Record<string, number>
type Image = { blob: Blob; url: string }
const dateInput = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const yesterday = () => { const day = new Date(); day.setDate(day.getDate() - 1); return dateInput(day) }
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
  const [day, setDay] = useState(yesterday), [month, setMonth] = useState(() => yesterday().slice(0, 7))
  const [history, setHistory] = useState<History>({})
  const [summary, setSummary] = useState<SlaSummary | null>(null), [fileName, setFileName] = useState('')
  const [image, setImage] = useState<Image | null>(null), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [message, setMessage] = useState('')
  useEffect(() => {
    try { setHistory(readHistory(storageKey)) }
    catch { setError('Não foi possível ler o histórico de SLA salvo neste navegador.') }
  }, [storageKey])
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
      slaWeekDates(day)
      const data = await summarizeSlaWorkbook(await file.arrayBuffer())
      setSummary(data); setFileName(file.name)
      const next = { ...readHistory(storageKey), [day]: slaRate(data) }
      localStorage.setItem(storageKey, JSON.stringify(next))
      setHistory(next); setMonth(day.slice(0, 7))
      setMessage('SLA calculado e registrado no calendário deste navegador. Confira a data e os números antes de compartilhar.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível ler o relatório.') }
    finally { setBusy(false) }
  }
  const generate = async () => {
    setError(''); setMessage('')
    try {
      if (!summary) throw new Error('Importe o relatório do JMS primeiro.')
      const weekStart = weekOf(day)
      const rates = slaWeekDates(weekStart).map(date => date === day ? slaRate(summary) : history[date] ?? null)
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
    <header><h1>Indicadores J&amp;T · SLA diário</h1><p>Selecione a data do relatório, importe o Excel do JMS e gere uma única imagem. Os percentuais ficam no calendário deste navegador e não são enviados para o servidor.</p></header>
    <div className="sla-inputs">
      <label>Relatório exportado do JMS (.xlsx, .xls, .xlsm)<input type="file" accept=".xlsx,.xls,.xlsm" disabled={busy} onChange={event => void importFile(event)} /></label>
      {fileName && <p role="status">Importado: {fileName} · {summary?.total.toLocaleString('pt-BR')} remessas</p>}
      <p>Use a exportação da tela de entregas do JMS com as colunas Número da Remessa, Tipo Problemático e Horário da entrega. A planilha F VZPA-SP é o modelo, não o arquivo exportado.</p>
      <p><strong>Caminho para pegar o arquivo para fazer upload:</strong> <span>JMS &gt; Indicadores do negócio &gt; Prazo &gt; Entrega realizada</span></p>
      <div className="sla-input-row"><label>Data do relatório<input type="date" value={day} disabled={busy} onChange={event => { const value = event.target.value; setDay(value); if (value) setMonth(value.slice(0, 7)); setSummary(null); setFileName(''); invalidate() }} /></label>
        {summary && <p>SLA calculado: <strong>{formatSla(slaRate(summary))}</strong></p>}</div>
      <fieldset><legend>Calendário mensal de SLA</legend><label>Mês do calendário<input type="month" value={month} onChange={event => { if (event.target.value) setMonth(event.target.value) }} /></label>
        <div className="sla-week sla-calendar">{['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map(label => <strong key={label}>{label}</strong>)}
          {Array.from({ length: offset }, (_, index) => <span key={`offset-${index}`} />)}
          {Array.from({ length: days }, (_, index) => {
            const date = `${month}-${String(index + 1).padStart(2, '0')}`
            return <div key={date} aria-label={date}>{index + 1}<strong>{history[date] == null ? '—' : formatSla(history[date])}</strong></div>
          })}</div></fieldset>
      <p>Cálculo solicitado: pacotes com horário de entrega ÷ total × 100. Só o horário não comprova que a entrega ocorreu no prazo. A data selecionada identifica a exportação.</p>
      <button type="button" disabled={busy || !summary} onClick={() => void generate()}>Gerar imagem</button>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </div>
    {image && <div className="sla-previews"><article><h2>SLA diário e tipos de problema</h2><img src={image.url} alt="Imagem do relatório SLA diário" /><div><button type="button" onClick={() => void copy(image.blob)}>Copiar imagem</button><button type="button" onClick={() => download(image.url)}>Baixar PNG</button></div></article></div>}
  </section>
}
