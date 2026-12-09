import { useEffect, useState, type ChangeEvent } from 'react'
import { renderSlaImages } from './slaIndicatorImage'
import { parseSlaPercent, slaWeekDates, summarizeSlaWorkbook, type SlaSummary } from './jtSlaData'
import './sla-indicators.css'

type Images = { sla: { blob: Blob; url: string }; problems: { blob: Blob; url: string } }
const dateInput = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const yesterday = () => { const day = new Date(); day.setDate(day.getDate() - 1); return dateInput(day) }
const weekOf = (day: string) => {
  const date = new Date(`${day}T12:00:00`)
  date.setDate(date.getDate() - (date.getDay() + 6) % 7)
  return dateInput(date)
}
const toBlob = (canvas: HTMLCanvasElement): Promise<Blob> => new Promise((resolve, reject) =>
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível gerar o PNG.')), 'image/png'))
const labels = (day: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${day}T12:00:00Z`))

export default function SlaIndicators() {
  const [day, setDay] = useState(yesterday), [weekStart, setWeekStart] = useState(() => weekOf(yesterday()))
  const [rate, setRate] = useState(''), [rates, setRates] = useState<string[]>(Array(7).fill(''))
  const [summary, setSummary] = useState<SlaSummary | null>(null), [fileName, setFileName] = useState('')
  const [images, setImages] = useState<Images | null>(null), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [message, setMessage] = useState('')
  useEffect(() => () => { if (images) { URL.revokeObjectURL(images.sla.url); URL.revokeObjectURL(images.problems.url) } }, [images])
  const invalidate = () => { setImages(null); setMessage(''); setError('') }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    invalidate(); setSummary(null); setFileName(''); setBusy(true)
    try {
      if (!/\.(?:xlsx|xls|xlsm)$/i.test(file.name) || !file.size || file.size > 8 * 1024 * 1024)
        throw new Error('Selecione o Excel exportado do JMS (.xlsx, .xls ou .xlsm), de até 8 MB.')
      setSummary(await summarizeSlaWorkbook(await file.arrayBuffer())); setFileName(file.name)
      setMessage('Relatório lido neste navegador. Confira a data e as porcentagens antes de gerar as imagens.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível ler o relatório.') }
    finally { setBusy(false) }
  }
  const generate = async () => {
    setError(''); setMessage('')
    try {
      if (!summary) throw new Error('Importe o relatório do JMS primeiro.')
      const dates = slaWeekDates(weekStart)
      const index = dates.indexOf(day)
      if (index < 0) throw new Error('A data do relatório precisa estar dentro da semana selecionada.')
      const overall = parseSlaPercent(rate), weekly = rates.map(parseSlaPercent)
      if (overall === null || weekly[index] === null) throw new Error('Informe o SLA geral e o percentual do dia do relatório. O Excel exportado não contém esses percentuais.')
      setBusy(true)
      const canvases = renderSlaImages({ day, weekStart, rate: overall, rates: weekly, summary })
      const [slaBlob, problemBlob] = await Promise.all([toBlob(canvases.sla), toBlob(canvases.problems)])
      setImages({ sla: { blob: slaBlob, url: URL.createObjectURL(slaBlob) }, problems: { blob: problemBlob, url: URL.createObjectURL(problemBlob) } })
      setMessage('Imagens geradas. Confira os números antes de compartilhar.')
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
  const download = (url: string, suffix: string) => {
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `jt-${suffix}-${day}.png`; anchor.click()
  }
  let dates: string[] = []
  try { dates = slaWeekDates(weekStart) } catch { /* a data incompleta é validada ao gerar */ }
  return <section className="sla-page">
    <header><h1>Indicadores J&amp;T · SLA diário</h1><p>Importe o Excel de entregas do JMS, confira os percentuais e gere duas imagens para compartilhar. Os dados ficam só nesta tela; não são enviados nem salvos no Movidos.</p></header>
    <div className="sla-inputs">
      <label>Relatório exportado do JMS (.xlsx, .xls, .xlsm)<input type="file" accept=".xlsx,.xls,.xlsm" disabled={busy} onChange={event => void importFile(event)} /></label>
      {fileName && <p role="status">Importado: {fileName} · {summary?.total.toLocaleString('pt-BR')} remessas</p>}
      <p>Use a exportação da tela de entregas do JMS com as colunas Número da Remessa, Tipo Problemático e Horário da entrega. A planilha F VZPA-SP é o modelo, não o arquivo exportado.</p>
      <div className="sla-input-row"><label>Data do relatório<input type="date" value={day} onChange={event => { setDay(event.target.value); invalidate() }} /></label>
        <label>Primeiro dia da semana<input type="date" value={weekStart} onChange={event => { setWeekStart(event.target.value); invalidate() }} /></label>
        <label>SLA geral informado (%)<input type="text" inputMode="decimal" placeholder="Ex.: 91,71" value={rate} onChange={event => { setRate(event.target.value); invalidate() }} /></label></div>
      <fieldset><legend>SLA por dia · preencher com os percentuais conferidos no JMS</legend><div className="sla-week">{rates.map((value, index) => <label key={index}>{dates[index] ? labels(dates[index]) : `Dia ${index + 1}`}<input type="text" inputMode="decimal" placeholder="%" value={value} onChange={event => { setRates(previous => previous.map((entry, position) => position === index ? event.target.value : entry)); invalidate() }} /></label>)}</div></fieldset>
      <p>Sem horário de entrega é contado como pendência de horário, não como atraso confirmado. A data e as porcentagens precisam ser conferidas com o relatório original.</p>
      <button type="button" disabled={busy || !summary} onClick={() => void generate()}>Gerar imagens</button>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </div>
    {images && <div className="sla-previews">{([['sla', 'SLA diário'], ['problems', 'Tipos de problema']] as const).map(([key, title]) =>
      <article key={key}><h2>{title}</h2><img src={images[key].url} alt={`Imagem do relatório ${title}`} /><div><button type="button" onClick={() => void copy(images[key].blob)}>Copiar imagem</button><button type="button" onClick={() => download(images[key].url, key)}>Baixar PNG</button></div></article>)}</div>}
  </section>
}
