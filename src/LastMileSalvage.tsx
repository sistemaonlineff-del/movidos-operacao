import { useEffect, useState, type FormEvent } from 'react'
import './sla-indicators.css'

export const saoPauloDay = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date())
type Row = { shipment: string; day: string }

export default function LastMileSalvage() {
  const [shipment, setShipment] = useState('')
  const [rows, setRows] = useState<Row[]>([])
  const [image, setImage] = useState<{ url: string; blob: Blob } | null>(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])
  const add = (event: FormEvent) => {
    event.preventDefault()
    if (busy || rows.length >= 300) return
    const code = shipment.trim().toUpperCase()
    if (!/^[A-Z0-9-]{1,40}$/.test(code)) { setError('Informe um código de remessa válido.'); return }
    if (rows.some(row => row.shipment === code)) { setError('Esta remessa já está no relatório.'); return }
    setError(''); setMessage(''); setImage(null); setShipment('')
    setRows(previous => [...previous, { shipment: code, day: saoPauloDay() }])
  }
  const generate = async () => {
    setBusy(true); setError(''); setMessage('')
    try {
      const canvas = document.createElement('canvas')
      canvas.width = 880; canvas.height = 106 + rows.length * 38
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Não foi possível montar o relatório.')
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 880, 106)
      ctx.strokeRect(0.5, 0.5, 879, 105)
      ctx.strokeRect(0.5, 61.5, 549, 44)
      ctx.strokeRect(549.5, 61.5, 330, 44)
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'
      ctx.font = 'bold 30px Arial'; ctx.fillText('RELATÓRIO DE SALVADOS E AVARIA', 440, 31)
      ctx.font = 'bold 23px Arial'; ctx.fillText('REMESSA', 275, 83); ctx.fillText('DATA', 715, 83)
      ctx.font = '22px Arial'
      rows.forEach(({ shipment: code, day }, index) => {
        const top = 106 + index * 38
        ctx.strokeRect(0.5, top + 0.5, 879, 37)
        ctx.strokeRect(0.5, top + 0.5, 549, 37)
        ctx.fillStyle = '#101010'; ctx.fillText(code, 275, top + 19, 520)
        ctx.fillText(day.split('-').reverse().join('/'), 715, top + 19)
      })
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Não foi possível gerar o PNG.'))))
      setImage({ blob, url: URL.createObjectURL(blob) })
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Falha ao gerar imagem.') }
    finally { setBusy(false) }
  }
  return <section className="sla-page">
    <h1>Salvados e Avaria</h1>
    <form className="sla-inputs" onSubmit={add}>
      <label>Número da remessa<input value={shipment} maxLength={40} autoComplete="off" onChange={event => setShipment(event.target.value)} /></label>
      <button type="submit" disabled={busy || rows.length >= 300}>Adicionar remessa</button>
      {rows.length >= 300 && <p>Limite de 300 remessas por imagem. Baixe esta parte antes de iniciar outra.</p>}
      <table><thead><tr><th>Remessa</th><th>Data</th><th>Ação</th></tr></thead><tbody>{rows.map(row => <tr key={row.shipment}>
        <td>{row.shipment}</td><td>{row.day.split('-').reverse().join('/')}</td><td><button type="button" disabled={busy} aria-label={`Remover ${row.shipment}`} onClick={() => { setRows(previous => previous.filter(item => item !== row)); setImage(null); setMessage('') }}>Remover</button></td>
      </tr>)}</tbody></table>
      <button type="button" disabled={!rows.length || busy} onClick={() => void generate()}>Gerar imagem</button>
    </form>
    {image && <div className="sla-previews"><article><img src={image.url} alt="Relatório de Salvados e Avaria" /><div>
      <button type="button" onClick={() => void (async () => {
        setError(''); setMessage('')
        try {
          if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error()
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': image.blob })]); setMessage('Imagem copiada.')
        } catch { setError('Não foi possível copiar a imagem. Use Baixar PNG.') }
      })()}>Copiar imagem</button>
      <a href={image.url} download={`salvados-e-avaria-${saoPauloDay()}.png`}>Baixar PNG</a>
    </div></article></div>}
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
  </section>
}
