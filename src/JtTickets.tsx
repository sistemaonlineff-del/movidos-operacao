import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { classifyTicket, doubleCheckRemessas, emptyTicket, extractTicket, mergeDuplicateDrafts, mergeTicket, orderTickets, recipientPhone, ticketFields, ticketMessages, type TicketDraft, type TicketKey } from './jtTicketData'
import { recognizeTicketImages } from './jtTicketOcr'
import './jt-tickets.css'

const maxFiles = 20
const maxSize = 10 * 1024 * 1024

export default function JtTickets() {
  const [drafts, setDrafts] = useState<TicketDraft[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [images, setImages] = useState<{ source: string; url: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [driverPhone, setDriverPhone] = useState('')
  const [channel, setChannel] = useState<'driver' | 'customer'>('customer')
  const [confirmed, setConfirmed] = useState(false)
  const [reviewed, setReviewed] = useState(false)
  const [showResolved, setShowResolved] = useState(false)
  const [checkInput, setCheckInput] = useState('')
  const alive = useRef(true)
  const imageUrls = useRef<string[]>([])
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; imageUrls.current.forEach(url => URL.revokeObjectURL(url)) }
  }, [])
  const active = drafts.find(item => item.id === selected)
  const duplicate = active?.values.remessa
    ? drafts.some(item => item.id !== active.id && item.values.remessa === active.values.remessa)
    : false
  const phone = channel === 'customer' ? active?.values.telCliente ?? '' : driverPhone
  const normalizedPhone = recipientPhone(phone)
  const message = active ? ticketMessages(active.values)[channel] : ''
  const visibleDrafts = orderTickets(drafts).filter(item => showResolved || !item.values.situacao.toLocaleLowerCase().includes('resolvido'))
  const checkedRemessas = doubleCheckRemessas(checkInput, drafts)
  const resetConfirmation = () => { setConfirmed(false); setReviewed(false) }

  const selectFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? [])
    event.target.value = ''
    setError(''); setProgress('')
    if (!picked.length) return
    if (picked.length > maxFiles || picked.some(file => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || !file.size || file.size > maxSize)) {
      setFiles([])
      setError('Selecione até 20 imagens PNG, JPEG ou WebP, de até 10 MB cada. Imagens não são enviadas ao servidor.')
      return
    }
    setFiles(picked)
    resetConfirmation()
  }
  const process = async () => {
    setBusy(true); setError(''); setProgress('Iniciando OCR local…')
    try {
      const texts = await recognizeTicketImages(files, (done, total) => {
        if (alive.current) setProgress(`OCR local: ${done}/${total} imagens`)
      })
      if (!alive.current) return
      const batch = crypto.randomUUID().slice(0, 8)
      const previews = files.map((file, index) => ({ source: `${file.name} · ${batch}-${index + 1}`, url: URL.createObjectURL(file) }))
      imageUrls.current.push(...previews.map(preview => preview.url))
      const extracted = texts.map(extractTicket)
      const next = extracted.reduce((items, values, index) => mergeTicket(items, values, previews[index].source), drafts)
      setImages(previous => [...previous, ...previews])
      setDrafts(next)
      setSelected(previous => previous ?? next[0]?.id ?? null)
      setFiles([])
      setProgress(`${texts.length} imagens lidas. Confira cada campo com os prints originais antes de usar.`)
      resetConfirmation()
    } catch {
      if (alive.current) setError('Falha no OCR local. Verifique se os arquivos de idioma/engine foram distribuídos com a aplicação; tente outras imagens ou preencha manualmente.')
    } finally { if (alive.current) setBusy(false) }
  }
  const addManual = () => {
    const id = crypto.randomUUID()
    setDrafts(previous => [...previous, { id, values: emptyTicket(), sources: [], warnings: ['Preenchimento manual: confira todos os dados.'] }])
    setSelected(id); resetConfirmation()
  }
  const update = (key: TicketKey, value: string) => {
    setDrafts(previous => previous.map(item => item.id === selected ? { ...item, values: { ...item.values, [key]: value } } : item))
    resetConfirmation()
  }
  const remove = () => {
    if (!active) return
    const removed = images.filter(item => active.sources.includes(item.source))
    removed.forEach(item => {
      URL.revokeObjectURL(item.url)
      imageUrls.current = imageUrls.current.filter(url => url !== item.url)
    })
    setImages(previous => previous.filter(item => !active.sources.includes(item.source)))
    setDrafts(previous => previous.filter(item => item.id !== selected))
    setSelected(drafts.find(item => item.id !== selected)?.id ?? null)
    resetConfirmation()
  }
  const mergeDuplicate = () => {
    if (!active || !duplicate) return
    const original = drafts.find(item => item.id !== active.id && item.values.remessa === active.values.remessa)
    if (!original) return
    setDrafts(previous => mergeDuplicateDrafts(previous, active.id))
    setSelected(original.id)
    resetConfirmation()
  }
  const openWhatsApp = () => {
    if (!active || !confirmed || !reviewed || !normalizedPhone || !/^\d{15}$/.test(active.values.remessa) || duplicate) return
    window.open(`https://wa.me/${normalizedPhone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer')
    setConfirmed(false)
  }
  const flags = active ? classifyTicket(active.values) : []
  return <section className="jt-tickets">
    <header>
      <h1>Tickets Last Mile Várzea · revisão de prints</h1>
      <p>Selecione os prints (normalmente dois por remessa). OCR Tesseract em português roda neste navegador com arquivos locais da aplicação: imagens e dados não são enviados a serviços externos nem salvos no Movidos. Recarregar a página apaga os rascunhos. Não há integração com JMS, histórico ou envio automático.</p>
    </header>
    <div className="jt-ticket-panel">
      <label>Imagens dos tickets (até {maxFiles})<input type="file" accept="image/png,image/jpeg,image/webp" multiple disabled={busy} onChange={selectFiles} /></label>
      <p>{files.length ? `${files.length} imagens selecionadas` : 'Use prints legíveis e confira os dados manualmente; OCR pode confundir dígitos, nomes e telefones.'}</p>
      <button type="button" disabled={busy || !files.length} onClick={() => void process()}>Extrair rascunhos com OCR local</button>{' '}
      <button type="button" disabled={busy} onClick={addManual}>Novo rascunho manual</button>
      {progress && <p role="status">{progress}</p>}{error && <p role="alert">{error}</p>}
    </div>
    <div className="jt-ticket-panel">
      <h2>Conferir lista de remessas</h2>
      <p>Cole os números do JMS separados por espaço, vírgula ou linha. A comparação vale apenas para os rascunhos desta página.</p>
      <label>Remessas para conferir<textarea value={checkInput} onChange={event => setCheckInput(event.target.value)} /></label>
      {checkInput.trim() && <p role="status">Já cadastradas: {checkedRemessas.registered.join(', ') || 'nenhuma'} · Novas: {checkedRemessas.newRemessas.join(', ') || 'nenhuma'} · Inválidas: {checkedRemessas.invalid.join(', ') || 'nenhuma'}</p>}
    </div>
    {drafts.length > 0 && <div className="jt-ticket-layout">
      <aside className="jt-ticket-panel"><h2>Rascunhos ({drafts.length})</h2>
        <label><input type="checkbox" checked={showResolved} onChange={event => setShowResolved(event.target.checked)} /> Mostrar resolvidos</label>
        {visibleDrafts.map(item => <button type="button" className={selected === item.id ? 'active' : ''} key={item.id} onClick={() => { setSelected(item.id); resetConfirmation() }}>
          {item.values.remessa || 'Remessa não identificada'} · {item.sources.length} print(s)
        </button>)}
      </aside>
      {active && <div className="jt-ticket-panel">
        <h2>Conferência · {active.sources.length} print(s)</h2>
        <p>Origem: {active.sources.join(', ') || 'manual'}. O OCR apenas sugere valores; compare com os prints e o JMS antes de contatar alguém. Conflitos preservam o primeiro valor.</p>
        <div className="jt-ticket-originals">{active.sources.map(source => {
          const image = images.find(item => item.source === source)
          return image && <figure key={source}><img src={image.url} alt={`Print original ${source}`} /><figcaption>{source}</figcaption></figure>
        })}</div>
        {active.warnings.map(warning => <p className="jt-ticket-warning" key={warning}>{warning}</p>)}
        {duplicate && <p role="alert">Remessa duplicada nos rascunhos. Unifique ou exclua a duplicata antes de abrir o WhatsApp.</p>}
        {duplicate && <button type="button" disabled={busy} onClick={mergeDuplicate}>Unificar com o outro rascunho</button>}
        <div className="jt-ticket-fields">{ticketFields.map(([key, label]) => <label key={key}>{label}<input disabled={busy} value={active.values[key]} onChange={event => update(key, event.target.value)} /></label>)}</div>
        {flags.length > 0 && <p>Possíveis categorias (verificar, não automáticas): {flags.join(' · ')}</p>}
        <button type="button" disabled={busy} onClick={remove}>Excluir este rascunho</button>
        <h2>Prévia das mensagens</h2>
        <p>Motorista e cliente recebem textos diferentes. Nenhum número do motorista é inferido da planilha; informe-o após conferência.</p>
        <label>Número do motorista (DDD + número, se conhecido)<input type="tel" disabled={busy} value={driverPhone} onChange={event => { setDriverPhone(event.target.value); resetConfirmation() }} /></label>
        <div className="jt-ticket-previews">
          <article><h3>Motorista</h3><p>{ticketMessages(active.values).driver}</p></article>
          <article><h3>Cliente</h3><p>{ticketMessages(active.values).customer}</p></article>
        </div>
        <fieldset><legend>Destinatário para abrir conversa</legend>
          <label><input type="radio" name="ticket-recipient" checked={channel === 'customer'} onChange={() => { setChannel('customer'); resetConfirmation() }} /> Cliente</label>
          <label><input type="radio" name="ticket-recipient" checked={channel === 'driver'} onChange={() => { setChannel('driver'); resetConfirmation() }} /> Motorista</label>
        </fieldset>
        <p>Telefone selecionado: {phone || 'não informado'} {phone && !normalizedPhone && '· inválido; confira DDD e número'}</p>
        <label><input type="checkbox" disabled={busy} checked={reviewed} onChange={event => { setReviewed(event.target.checked); setConfirmed(false) }} /> Conferi remessa, campos e texto com a fonte original.</label>
        <label><input type="checkbox" disabled={busy} checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> Confirmei que este telefone pertence ao {channel === 'customer' ? 'cliente' : 'motorista'} e autorizo abrir a conversa.</label>
        <button type="button" disabled={busy || !reviewed || !confirmed || !normalizedPhone || !/^\d{15}$/.test(active.values.remessa) || duplicate} onClick={openWhatsApp}>Abrir WhatsApp (não envia)</button>
        <p>O link abre uma conversa com texto pré-preenchido. Revise o destinatário e a mensagem no WhatsApp; só você pode clicar em enviar.</p>
      </div>}
    </div>}
  </section>
}
