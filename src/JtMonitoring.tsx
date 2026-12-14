import { useEffect, useState, type ChangeEvent } from 'react'
import { summarizeMonitoringWorkbook, validateMonitoringHeader, type MonitoringSummary } from './jtMonitoringData'
import './jtDispatch.css'

const dateInput = (day: Date) => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
const percent = (rate: number) => `${rate.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`
export const monitoringRateColor = (rate: number) => rate >= 98 ? '#63a889' : rate >= 96 ? '#ffbf40' : '#f1683c'
type Image = { url: string; blob: Blob; day: string }

export function renderMonitoringImages(summary: MonitoringSummary, header: ReturnType<typeof validateMonitoringHeader>): HTMLCanvasElement[] {
  const pageSize = 35, pages = Math.ceil(summary.drivers.length / pageSize)
  return Array.from({ length: pages }, (_, page) => {
    const rows = summary.drivers.slice(page * pageSize, (page + 1) * pageSize)
    const canvas = document.createElement('canvas')
    canvas.width = 1800; canvas.height = 358 + rows.length * 42
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('O navegador não permite gerar as imagens do monitoramento.')
    const red = '#ff0000', ink = '#161616', grid = '#bababa'
    const cell = (x: number, y: number, w: number, h: number, color: string) => {
      ctx.fillStyle = color; ctx.fillRect(x, y, w, h)
      ctx.strokeStyle = grid; ctx.strokeRect(x, y, w, h)
    }
    const text = (value: string, x: number, y: number, width: number, color = ink, font = 'bold 24px Arial', align: CanvasTextAlign = 'center') => {
      ctx.fillStyle = color; ctx.font = font; ctx.textAlign = align; ctx.textBaseline = 'middle'
      ctx.fillText(value, x, y, width)
    }
    const rate = (value: number, x: number, y: number) => {
      ctx.fillStyle = monitoringRateColor(value); ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill()
      text(percent(value), x + 23, y, 118, ink, 'bold 24px Arial', 'left')
    }
    const counts = (row: MonitoringSummary | MonitoringSummary['drivers'][number]) =>
      [row.pending, row.delivered, row.unsuccessful, row.total].map(value => value.toLocaleString('pt-BR'))
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    cell(24, 22, 545, 182, red)
    text('MONITORAMENTO DE', 296, 64, 505, '#fff', 'bold 40px Arial')
    text(`ENTREGAS ${header.base}`, 296, 113, 505, '#fff', 'bold 36px Arial')
    text('J&T Express', 296, 166, 505, '#fff', 'italic bold 40px Arial')
    const summaryLabels = ['DATA:', header.day.split('-').reverse().join('/'), 'HORÁRIO', header.time]
    summaryLabels.forEach((label, index) => {
      const x = 569 + index * 302
      cell(x, 22, 302, 70, index % 2 === 0 ? red : '#eee')
      text(label, x + 151, 57, 284, index % 2 === 0 ? '#fff' : ink, 'bold 30px Arial')
    })
    const headings = ['BAIXA PENDENTE', 'ENTREGUE', 'INSUCESSO', 'EXPEDIDO']
    headings.forEach((label, index) => {
      const x = 569 + index * 242
      cell(x, 92, 242, 48, red); text(label, x + 121, 116, 228, '#fff')
      cell(x, 140, 242, 64, '#f5f5f5'); text(counts(summary)[index], x + 121, 172, 228)
    })
    cell(1537, 92, 240, 48, red); text('TAXA BAIXA DE ENTREGA', 1657, 116, 224, '#fff')
    cell(1537, 140, 240, 64, '#f5f5f5'); rate(summary.rate, 1586, 172)
    cell(24, 236, 1489, 40, red); text('MOTORISTA', 42, 256, 738, '#fff', 'bold 24px Arial', 'left')
    headings.forEach((label, index) => text(index === 3 ? 'TOTAL GERAL' : label, 881 + index * 180, 256, 171, '#fff'))
    cell(1537, 236, 240, 40, red); text('TAXA DE BAIXA', 1657, 256, 224, '#fff')
    const row = (name: string, data: MonitoringSummary | MonitoringSummary['drivers'][number], y: number, total: boolean, striped = false) => {
      const background = total ? red : striped ? '#f0f0f0' : '#fff'
      const color = total ? '#fff' : ink
      const font = total ? 'bold 24px Arial' : '24px Arial'
      cell(24, y, 767, 42, background); text(name, 42, y + 21, 734, color, font, 'left')
      counts(data).forEach((value, index) => {
        const x = 791 + index * 180
        cell(x, y, 180, 42, background); text(value, x + 90, y + 21, 164, color, font)
      })
      cell(1537, y, 240, 42, striped ? '#f0f0f0' : '#fff'); rate(data.rate, 1586, y + 21)
    }
    rows.forEach((driver, index) => row(driver.name, driver, 276 + index * 42, false, index % 2 === 0))
    row('Total geral', summary, 276 + rows.length * 42, true)
    text(`Página ${page + 1}/${pages} · Taxa = entregue ÷ expedido`, 24, canvas.height - 19, 1748, '#555', '20px Arial', 'left')
    return canvas
  })
}

export default function JtMonitoring() {
  const base = 'F VZPA-SP'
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
      setMessage('Monitoramento lido. Confira o período e os filtros usados na exportação do JMS.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Não foi possível ler o monitoramento.') }
    finally { setBusy(false) }
  }
  const generate = async () => {
    invalidate()
    if (!summary) { setError('Importe o monitoramento do JMS primeiro.'); return }
    setBusy(true)
    const generated: Image[] = []
    try {
      const now = new Date()
      const header = validateMonitoringHeader(base, dateInput(now), now.toTimeString().slice(0, 5))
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
      </div>
      <p>O monitoramento usa Tempo de digitação para contar entregas. Quando toda essa coluna vem vazia, usa Horário da entrega, se disponível. Sem horário de entrega na coluna usada, um registro problemático indica insucesso; sem os dois, fica como baixa pendente. A taxa é entregue dividido por expedido, não um SLA de prazo.</p>
      {summary?.usedDeliveryTime && <p role="status">Este arquivo veio sem horários de digitação. A contagem usou a coluna Horário da entrega.</p>}
      <p>A imagem usa a data e o horário locais do momento em que é gerada. O período dos dados é o da exportação do JMS.</p>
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
