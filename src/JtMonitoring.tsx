import { useEffect, useState, type ChangeEvent } from 'react'
import { summarizeMonitoringWorkbook, validateMonitoringHeader, type MonitoringSummary } from './jtMonitoringData'
import './jtDispatch.css'

const dateInput = () => {
  const day = new Date()
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
}
const timeInput = () => new Date().toTimeString().slice(0, 5)
const percent = (rate: number) => `${rate.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
type Image = { url: string; blob: Blob; day: string }

export function renderMonitoringImages(summary: MonitoringSummary, header: ReturnType<typeof validateMonitoringHeader>): HTMLCanvasElement[] {
  const pageSize = 35, pages = Math.ceil(summary.drivers.length / pageSize)
  return Array.from({ length: pages }, (_, page) => {
    const rows = summary.drivers.slice(page * pageSize, (page + 1) * pageSize)
    const canvas = document.createElement('canvas')
    canvas.width = 1800; canvas.height = 390 + rows.length * 42
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('O navegador não permite gerar as imagens do monitoramento.')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#ad1723'; ctx.fillRect(0, 0, canvas.width, 120)
    ctx.fillStyle = '#fff'; ctx.font = 'bold 35px Arial'; ctx.fillText('MONITORAMENTO DE ENTREGAS', 40, 50)
    ctx.font = '25px Arial'; ctx.fillText(`${header.base} · ${header.day.split('-').reverse().join('/')} · ${header.time}`, 40, 93)
    ctx.textAlign = 'right'; ctx.fillText(`${page + 1}/${pages}`, 1755, 50)
    const headings = ['Motorista', 'Baixa pendente', 'Entregue', 'Insucesso', 'Expedido', 'Taxa de baixa']
    const positions = [55, 900, 1100, 1300, 1500, 1745]
    const counts = (name: string, row: MonitoringSummary | MonitoringSummary['drivers'][number], y: number) => {
      ctx.textAlign = 'left'; ctx.fillText(name, positions[0], y, 650)
      const values = [row.pending, row.delivered, row.unsuccessful, row.total].map(value => value.toLocaleString('pt-BR'))
      values.push(percent(row.rate))
      values.forEach((value, index) => { ctx.textAlign = 'right'; ctx.fillText(value, positions[index + 1], y) })
    }
    ctx.fillStyle = '#173c43'; ctx.font = 'bold 24px Arial'
    headings.forEach((label, index) => { ctx.textAlign = index ? 'right' : 'left'; ctx.fillText(label, positions[index], 175) })
    ctx.fillStyle = '#f9e38c'; ctx.fillRect(35, 198, 1730, 52)
    ctx.fillStyle = '#173c43'; ctx.font = 'bold 25px Arial'; counts('Total geral', summary, 233)
    rows.forEach((row, index) => {
      const y = 304 + index * 42
      ctx.fillStyle = index % 2 ? '#fff' : '#f5f0f0'; ctx.fillRect(35, y - 30, 1730, 41)
      ctx.fillStyle = '#173c43'; ctx.font = '23px Arial'; counts(row.name, row, y)
    })
    ctx.textAlign = 'left'; ctx.fillStyle = '#555'; ctx.font = '20px Arial'
    ctx.fillText('Taxa = entregue / expedido · dados do arquivo importado · confira a data e o filtro no JMS', 40, canvas.height - 28)
    return canvas
  })
}

export default function JtMonitoring() {
  const base = 'F VZPA-SP'
  const [day, setDay] = useState(dateInput), [time, setTime] = useState(timeInput)
  const [summary, setSummary] = useState<MonitoringSummary | null>(null), [fileName, setFileName] = useState('')
  const [images, setImages] = useState<Image[]>([]), [busy, setBusy] = useState(false)
  const [error, setError] = useState(''), [message, setMessage] = useState('')
  useEffect(() => () => images.forEach(image => URL.revokeObjectURL(image.url)), [images])
  const invalidate = () => { setImages([]); setError(''); setMessage('') }
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''; invalidate(); setSummary(null); setFileName(''); setBusy(true)
    try {
      if (!/\.(xlsx|xls|xlsm)$/i.test(file.name) || !file.size || file.size > 8 * 1024 * 1024) throw new Error('Selecione o Excel exportado do JMS, de até 8 MB.')
      setSummary(await summarizeMonitoringWorkbook(await file.arrayBuffer())); setFileName(file.name)
      setMessage('Monitoramento lido. Confira a data, o horário e os filtros usados na exportação do JMS.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível ler o monitoramento.') }
    finally { setBusy(false) }
  }
  const generate = async () => {
    invalidate()
    if (!summary) { setError('Importe o monitoramento do JMS primeiro.'); return }
    setBusy(true)
    const generated: Image[] = []
    try {
      const header = validateMonitoringHeader(base, day, time)
      for (const canvas of renderMonitoringImages(summary, header)) {
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível gerar o PNG.')), 'image/png'))
        generated.push({ blob, url: URL.createObjectURL(blob), day: header.day })
      }
      setImages(generated); setMessage('Imagens prontas. Confira os dados antes de compartilhar.')
    } catch (caught) {
      generated.forEach(image => URL.revokeObjectURL(image.url))
      setError(caught instanceof Error ? caught.message : 'Não foi possível gerar as imagens.')
    } finally { setBusy(false) }
  }
  const copy = async (image: Image) => {
    setError(''); setMessage('')
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Este navegador não permite copiar imagens. Use Baixar PNG.')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': image.blob })])
      setMessage('Imagem copiada. Cole no WhatsApp e confira antes de enviar.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Falha ao copiar. Use Baixar PNG.') }
  }
  return <section className="jt-dispatch">
    <header><h1>J&amp;T · Monitoramento de entregas</h1><p>Importe o Excel exportado do JMS para montar o resumo por motorista e as imagens para compartilhar. Os dados ficam somente nesta tela, sem gravação ou envio automático.</p></header>
    <div className="jt-dispatch-form">
      <label>Relatório de monitoramento do JMS<input type="file" accept=".xlsx,.xls,.xlsm" disabled={busy} onChange={event => void importFile(event)} /></label>
      <p>Use a exportação com Número de pedido JMS, Entregador, Tempo de digitação e Horário Registro Pacote Problemático na aba sheet0. Não use a planilha de trabalho.</p>
      <div className="jt-dispatch-grid">
        <label>Base do monitoramento<input value={base} readOnly /></label>
        <label>Data do monitoramento<input type="date" value={day} disabled={busy} onChange={event => { setDay(event.target.value); invalidate() }} /></label>
        <label>Horário do monitoramento<input type="time" value={time} disabled={busy} onChange={event => { setTime(event.target.value); invalidate() }} /></label>
      </div>
      <p>O monitoramento usa Tempo de digitação para contar entregas. Quando toda essa coluna vem vazia, usa Horário da entrega, se disponível. Sem horário de entrega na coluna usada, um registro problemático indica insucesso; sem os dois, fica como baixa pendente. A taxa é entregue dividido por expedido, não um SLA de prazo.</p>
      {summary?.usedDeliveryTime && <p role="status">Este arquivo veio sem horários de digitação. A contagem usou a coluna Horário da entrega.</p>}
      <p>A data e o horário identificam o relatório e não filtram as linhas. Confira o período na exportação do JMS.</p>
      {summary && <div role="status"><p>{fileName} · {summary.total.toLocaleString('pt-BR')} remessas · {summary.drivers.length} motoristas</p><p>Baixa pendente: {summary.pending} · Entregue: {summary.delivered} · Insucesso: {summary.unsuccessful} · Taxa de baixa: {percent(summary.rate)}</p></div>}
      {summary && summary.duplicateRows > 0 && <p role="alert">{summary.duplicateRows} remessa(s) repetida(s) no arquivo. Cada linha foi contada como na planilha; confira a exportação antes de compartilhar.</p>}
      <button type="button" disabled={busy || !summary} onClick={() => void generate()}>Gerar imagens do monitoramento</button>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </div>
    {images.map((image, index) => <article className="jt-dispatch-preview" key={image.url}><h2>Monitoramento · página {index + 1} de {images.length}</h2><img src={image.url} alt={`Imagem do monitoramento página ${index + 1}`} /><div>
      <button type="button" onClick={() => void copy(image)}>Copiar imagem {index + 1}</button>
      <button type="button" onClick={() => { const link = document.createElement('a'); link.href = image.url; link.download = `jt-monitoramento-${image.day}-${index + 1}.png`; link.click() }}>Baixar PNG {index + 1}</button>
    </div></article>)}
  </section>
}
