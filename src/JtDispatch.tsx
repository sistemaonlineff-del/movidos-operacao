import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { dispatchFields, validateDispatch, validateDispatchPhoto, type DispatchField, type DispatchInput, type DispatchReport } from './jtDispatchData'
import './jtDispatch.css'

const emptyNumbers = () => Object.fromEntries(dispatchFields.map(({ key }) => [key, ''])) as Record<DispatchField, string>
const initialInput = (): DispatchInput => ({ id: '', day: '', arrival: '', status: '', numbers: emptyNumbers() })
type Preview = { url: string; blob: Blob; day: string }

const loadPhoto = async (file: File): Promise<HTMLImageElement> => {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('Imagem vazia.')
    return image
  } catch {
    throw new Error('Não foi possível abrir uma das fotos. Selecione outra imagem.')
  } finally {
    // The decoded image retains its pixels for the synchronous canvas draw below.
    URL.revokeObjectURL(url)
  }
}

export function renderDispatchReport(data: DispatchReport, arrivalPhoto: HTMLImageElement, floorPhoto: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 1800
  canvas.height = 900
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('O navegador não permite gerar a imagem.')
  ctx.fillStyle = '#f3f6f7'; ctx.fillRect(0, 0, 1800, 900)
  ctx.fillStyle = '#0b3942'; ctx.fillRect(0, 0, 1800, 118)
  ctx.fillStyle = '#fff'; ctx.font = 'bold 43px Arial, sans-serif'; ctx.fillText('FIM DE EXPEDIÇÃO', 56, 76)
  ctx.font = '25px Arial, sans-serif'; ctx.textAlign = 'right'
  ctx.fillText(new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' }).format(new Date(`${data.day}T12:00:00Z`)), 1740, 73)
  ctx.textAlign = 'left'; ctx.fillStyle = '#123b43'; ctx.font = 'bold 26px Arial, sans-serif'
  ctx.fillText('ID / BASE', 55, 169)
  ctx.font = '24px Arial, sans-serif'; ctx.fillText(data.id, 55, 206, 650)
  ctx.fillText(`Chegada do caminhão: ${data.arrival}`, 55, 256)
  ctx.fillText(`Status: ${data.status}`, 55, 294)
  ctx.strokeStyle = '#cfdbdd'; ctx.beginPath(); ctx.moveTo(55, 316); ctx.lineTo(710, 316); ctx.stroke()
  dispatchFields.forEach(({ key, label }, index) => {
    const y = 357 + index * 51
    ctx.fillStyle = index % 2 ? '#fff' : '#e5ecee'; ctx.fillRect(55, y - 32, 655, 46)
    ctx.fillStyle = '#173c43'; ctx.font = '22px Arial, sans-serif'; ctx.fillText(label, 68, y)
    ctx.textAlign = 'right'; ctx.font = 'bold 24px Arial, sans-serif'
    ctx.fillText(data.numbers[key].toLocaleString('pt-BR'), 692, y)
    ctx.textAlign = 'left'
  })
  const photo = (image: HTMLImageElement, x: number, title: string) => {
    ctx.fillStyle = '#123b43'; ctx.font = 'bold 22px Arial, sans-serif'; ctx.fillText(title, x, 169)
    const y = 190, width = 487, height = 620
    ctx.fillStyle = '#dce4e6'; ctx.fillRect(x, y, width, height)
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale
    ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h)
  }
  photo(arrivalPhoto, 755, 'CHEGADA DO CAMINHÃO')
  photo(floorPhoto, 1260, 'PISO LIMPO')
  ctx.fillStyle = '#547078'; ctx.font = '18px Arial, sans-serif'
  ctx.fillText('Dados informados manualmente · confira antes de compartilhar', 55, 865)
  return canvas
}

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) =>
  canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Não foi possível gerar o PNG.')), 'image/png'))

export default function JtDispatch() {
  const [input, setInput] = useState<DispatchInput>(initialInput)
  const [arrivalPhoto, setArrivalPhoto] = useState<File | null>(null)
  const [floorPhoto, setFloorPhoto] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const generation = useRef(0)
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url) }, [preview])
  const invalidate = () => { generation.current++; setPreview(null); setMessage(''); setError('') }
  const setField = (key: 'id' | 'day' | 'arrival' | 'status', value: string) => {
    invalidate(); setInput(previous => ({ ...previous, [key]: value }))
  }
  const setNumber = (key: DispatchField, value: string) => {
    invalidate(); setInput(previous => ({ ...previous, numbers: { ...previous.numbers, [key]: value } }))
  }
  const setPhoto = (event: ChangeEvent<HTMLInputElement>, which: 'arrival' | 'floor') => {
    invalidate()
    const file = event.target.files?.[0] ?? null
    if (which === 'arrival') setArrivalPhoto(file)
    else setFloorPhoto(file)
  }
  const generate = async () => {
    invalidate()
    const current = generation.current
    try {
      const report = validateDispatch(input)
      const [arrival, floor] = await Promise.all([
        validateDispatchPhoto(arrivalPhoto, 'a foto da chegada do caminhão'),
        validateDispatchPhoto(floorPhoto, 'a foto do piso limpo'),
      ])
      setBusy(true)
      const [arrivalImage, floorImage] = await Promise.all([loadPhoto(arrival), loadPhoto(floor)])
      const blob = await toBlob(renderDispatchReport(report, arrivalImage, floorImage))
      if (current !== generation.current) return
      setPreview({ blob, url: URL.createObjectURL(blob), day: report.day })
      setMessage('Imagem pronta. Confira os dados e as fotos antes de compartilhar.')
    } catch (caught) {
      if (current === generation.current) setError(caught instanceof Error ? caught.message : 'Não foi possível gerar a imagem.')
    } finally { setBusy(false) }
  }
  const copy = async () => {
    if (!preview) return
    setError(''); setMessage('')
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Este navegador não permite copiar imagens. Use Baixar PNG.')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': preview.blob })])
      setMessage('Imagem copiada. Cole no WhatsApp e confira antes de enviar.')
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Falha ao copiar. Use Baixar PNG.') }
  }
  const download = () => {
    if (!preview) return
    const link = document.createElement('a')
    link.href = preview.url; link.download = `jt-fim-expedicao-${preview.day}.png`; link.click()
  }
  return <section className="jt-dispatch">
    <header><h1>J&amp;T · Fim de expedição</h1><p>Preencha os números conferidos no JMS e anexe as duas fotos. Tudo é processado somente neste navegador: nenhuma foto ou dado é enviado ou salvo. A imagem não é enviada automaticamente.</p></header>
    <div className="jt-dispatch-form">
      <div className="jt-dispatch-grid">
        <label>ID / base<input value={input.id} maxLength={60} onChange={event => setField('id', event.target.value)} placeholder="Identificação do relatório" /></label>
        <label>Data do relatório<input type="date" value={input.day} onChange={event => setField('day', event.target.value)} /></label>
        <label>Horário de chegada do caminhão<input type="time" value={input.arrival} onChange={event => setField('arrival', event.target.value)} /></label>
        <label>Status<select value={input.status} onChange={event => setField('status', event.target.value)}><option value="">Selecione</option><option>Concluído</option><option>Parcial</option><option>Pendente</option></select></label>
        {dispatchFields.map(({ key, label }) => <label key={key}>{label}<input type="text" inputMode="numeric" value={input.numbers[key]} onChange={event => setNumber(key, event.target.value)} placeholder="0 quando não houver" /></label>)}
      </div>
      <div className="jt-dispatch-photos">
        <label>Foto da chegada do caminhão<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setPhoto(event, 'arrival')} /></label>
        <label>Foto do piso limpo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => setPhoto(event, 'floor')} /></label>
      </div>
      <p>Todos os números são manuais, inclusive volume avulso e backlog. Informe zero explicitamente quando aplicável; a planilha não fornece uma regra confiável para calculá-los.</p>
      <button type="button" disabled={busy} onClick={() => void generate()}>Gerar imagem</button>
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </div>
    {preview && <article className="jt-dispatch-preview"><h2>Prévia horizontal</h2><img src={preview.url} alt="Imagem do relatório de fim de expedição" /><div><button type="button" onClick={() => void copy()}>Copiar imagem</button><button type="button" onClick={download}>Baixar PNG</button></div></article>}
  </section>
}
