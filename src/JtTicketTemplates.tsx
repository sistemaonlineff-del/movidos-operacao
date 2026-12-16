import { useEffect, useState, type ChangeEvent } from 'react'
import { useAccess } from './access'
import { defaultTicketTemplate, ticketMessageOptions, ticketMessages, type TicketMessageOption, type TicketTemplateKey, type TicketTemplates, type TicketValues } from './jtTicketData'
import { loadTicketTemplates, saveTicketTemplate } from './jtTicketStore'

type Props = {
  values: TicketValues
  option: TicketMessageOption
  attendant: string
  onOption: (option: TicketMessageOption) => void
  onApply: (messages: ReturnType<typeof ticketMessages>) => void
  onLoaded: (templates: TicketTemplates) => void
  disabled: boolean
}

export default function JtTicketTemplates({ values, option, attendant, onOption, onApply, onLoaded, disabled }: Props) {
  const { isAdmin } = useAccess()
  const [templates, setTemplates] = useState<TicketTemplates | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [editor, setEditor] = useState<{ key: TicketTemplateKey; body: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let alive = true
    void loadTicketTemplates().then(rows => {
      if (alive) { setTemplates(rows); onLoaded(rows) }
    }).catch(() => {
      if (alive) setLoadError('Não foi possível carregar os modelos compartilhados. Os modelos padrão continuam disponíveis.')
    })
    return () => { alive = false }
  }, [attempt])

  const edit = (key: TicketTemplateKey) => {
    setError(''); setNotice('')
    setEditor({ key, body: templates?.[key] ?? defaultTicketTemplate(key) })
  }
  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!editor || !file) return
    setError(''); setNotice('')
    if (!/\.txt$/i.test(file.name) || !file.size || file.size > 24_000) {
      setError('Selecione um arquivo .txt de até 24 KB com conteúdo.'); return
    }
    setImporting(true)
    try {
      const body = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()).trim()
      if (!body || body.length > 6000 || /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(body)) throw new Error('Invalid text')
      setEditor({ ...editor, body })
      setNotice('Texto carregado no editor. Revise e salve para compartilhar.')
    } catch {
      setError('O arquivo deve conter texto UTF-8 válido, com até 6.000 caracteres.')
    } finally { setImporting(false) }
  }
  const save = async () => {
    if (!editor || !isAdmin) return
    setSaving(true); setError(''); setNotice('')
    try {
      const body = editor.body.trim()
      await saveTicketTemplate(editor.key, body)
      setTemplates(current => ({ ...current, [editor.key]: body }))
      setEditor(null)
      onApply(ticketMessages(values, option, { ...templates, [editor.key]: body }, attendant))
      setNotice('Modelo compartilhado salvo e aplicado neste ticket.')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível salvar o modelo.')
    } finally { setSaving(false) }
  }
  const locked = disabled || saving || importing
  return <>
    <div className="jt-ticket-template-toolbar">
      <label>Modelo de mensagem<select disabled={locked || Boolean(editor) || (!templates && !loadError)} value={option} onChange={event => {
        const choice = ticketMessageOptions.find(([key]) => key === event.target.value)
        if (choice) {
          onOption(choice[0])
          onApply(ticketMessages(values, choice[0], templates ?? {}, attendant))
        }
      }}>{ticketMessageOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <div className="jt-ticket-actions">
        {isAdmin && <>
          <button type="button" disabled={locked || !templates || Boolean(editor)} onClick={() => edit(option)}>Editar modelo do cliente</button>
          <button type="button" disabled={locked || !templates || Boolean(editor)} onClick={() => edit('driver')}>Editar modelo do motorista</button>
        </>}
      </div>
    </div>
    {loadError && <p role="alert">{loadError} <button type="button" onClick={() => { setLoadError(''); setAttempt(value => value + 1) }}>Tentar carregar novamente</button></p>}
    {editor && isAdmin && <div className="jt-ticket-template-editor">
      <h3>{editor.key === 'driver' ? 'Modelo compartilhado do motorista' : `Modelo compartilhado · ${ticketMessageOptions.find(([key]) => key === editor.key)?.[1]}`}</h3>
      <p className="jt-ticket-help">Variáveis: <code>{'{{remessa}}, {{cliente}}, {{motorista}}, {{atendente}}, {{saudacao_cliente}}, {{saudacao_motorista}}, {{detalhes_ticket}}'}</code>. Confira o resultado no ticket antes de enviar.</p>
      <label>Carregar texto do modelo (.txt UTF-8)<input type="file" accept=".txt,text/plain" disabled={locked} onChange={event => void upload(event)} /></label>
      <label>Texto do modelo<textarea value={editor.body} maxLength={6000} disabled={locked} onChange={event => setEditor({ ...editor, body: event.target.value })} /></label>
      <div className="jt-ticket-actions">
        <button type="button" disabled={locked} onClick={() => { setEditor(null); setError(''); setNotice('') }}>Cancelar edição do modelo</button>
        <button type="button" disabled={locked || !editor.body.trim()} onClick={() => void save()}>{saving ? 'Salvando modelo…' : 'Salvar modelo compartilhado'}</button>
      </div>
    </div>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </>
}
