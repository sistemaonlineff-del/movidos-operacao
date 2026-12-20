import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from './lib/supabase'
import { saoPauloDay } from './LastMileSalvage'
import './sla-indicators.css'

const tasks = {
  'sla-whatsapp': 'SLA: mandar o print no grupo F VZPA-SP do WhatsApp',
  'sla-operacional': 'SLA: preencher Relatório Operacional > F VZPA-SP SLA',
  tiktok: 'Preencher a planilha grande TikTok 1BD',
  dds: 'Enviar foto DDS/DSQ no grupo Lider SPS-JND do Feishu',
  'nao-chegou': 'Expedido não chegou (até 6h após o deslacre)',
  avaria: 'Avaria e erro de triagem (até 6h após o deslacre)',
  retidos: 'Retidos e sem movimentação',
  'tiktok-bases': 'Preencher Relatório Operacional > Tiktok 1BD Bases',
  backlog: 'Preencher Relatório Operacional > Expedição Backlog',
  'fim-expedicao': 'Fim de expedição (até às 13h)',
  forms: 'Forms de devolução (se houver)',
}
const links = [
  ['Relatório Operacional', 'https://jtexpress.feishu.cn/wiki/XCYNwNvNmiCnFFkwBoGcItjGngg?sheet=RePb40'],
  ['Planilha TikTok 1BD', 'https://jtexpress.sg.feishu.cn/sheets/OAS0sD4rMhVfcQtcajsl9t2qgQg?sheet=4c89c4'],
  ['JMS', 'https://jmsbr.jtjms-br.com/login'],
  ['Gerador de código de barras', 'https://www.barcode-generator.de/pt-BR/gerador-simples-para-todos-os-codigos-de-barras'],
  ['Formulário de devolução', 'https://jtexpress.feishu.cn/share/base/form/shrlggCCchGtim42fAC7RdPVsCb'],
  ['Cadastro de motoristas na J&T', 'https://www.jtexpress.com.br/'],
  ['Envio de documentos do motorista', 'https://jtexpress.feishu.cn/share/base/form/shrlgmbXZd7U66G61MABQ8mzbuc'],
  ['Respostas do cadastro de motoristas', 'https://jtexpress.feishu.cn/wiki/QLzFwqaHDi8iG8kja7Ycy7PenPd?table=tbln26ziprZ6As1k&view=vew58jh718'],
  ['E-mail R-Jota', 'mailto:rjota.varzea@gmail.com'],
  ['Ativar Circuit/Spoke', 'https://jtexpress.sg.feishu.cn/share/base/form/shrlgdYTqAcgNgIcVTkKfHBLfQd'],
  ['App motorista iOS', 'https://htcs.jtexpress.com.cn/disptash?disptashCode=IKCX2E&open_in_browser=true'],
  ['App motorista Android', 'https://htcs.jtexpress.com.cn/disptash?disptashCode=IKCX2E'],
  ['Reciclagem: avaliação', 'https://docs.google.com/forms/d/e/1FAIpQLSfAfa05_KDhMVSLI65R_yAGoBkBzZj1ZWzldutj0s3xmPLzrQ/viewform?pli=1'],
  ['Reciclagem: formulário Feishu', 'https://jtexpress.sg.feishu.cn/share/base/form/shrlgr0e7aqAVaOJhWSJeNLEmhc'],
]
const scripts = [
  'Solicito devolução, impossibilidade de chegar no endereço, pedido barrado.',
  'Solicito devolução, recusado pelo cliente.',
  'Solicito devolução, cliente ausente nas três tentativas, tempo de custódia cumprido.',
  'Solicito devolução tempo de custódia cumprido.',
  'Solicito devolução, pacote interceptado.',
  'Solicito devolução, endereço incorreto.',
  'Pedido barrado e cancelado.',
]
const formats: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}
const bucket = 'last-mile-training'
type Training = { path: string; subject: string; filename: string }
const detail = (failure: unknown) => failure && typeof failure === 'object' && 'message' in failure ? String(failure.message) : 'Falha inesperada.'

export default function LastMileChecklist() {
  const [day, setDay] = useState(saoPauloDay)
  const [checks, setChecks] = useState<{ day: string; values: Record<string, boolean> } | null>(null)
  const [files, setFiles] = useState<Training[]>([])
  const [subject, setSubject] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    const timer = window.setInterval(() => setDay(saoPauloDay()), 10000)
    return () => window.clearInterval(timer)
  }, [])
  async function loadChecks(date: string) {
    if (!supabase) throw new Error('Conexão indisponível.')
    const { data, error } = await supabase.from('last_mile_daily_checks').select('task,done').eq('day', date)
    if (error) throw error
    return Object.fromEntries(data.map(row => [row.task, row.done]))
  }
  async function loadFiles() {
    if (!supabase) throw new Error('Conexão indisponível.')
    const { data, error } = await supabase.from('last_mile_training_files').select('path,subject,filename').order('created_at', { ascending: false })
    if (error) throw error
    setFiles(data)
  }
  useEffect(() => {
    let active = true
    void loadChecks(day).then(values => { if (active) setChecks({ day, values }) }).catch(failure => { if (active) setError(detail(failure)) })
    return () => { active = false }
  }, [day])
  useEffect(() => { void loadFiles().catch(failure => setError(detail(failure))) }, [])
  async function act(action: () => Promise<void>) {
    setBusy(true); setError(''); setMessage('')
    try { await action() } catch (failure) { setError(detail(failure)) }
    finally { setBusy(false) }
  }
  const upload = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const file = new FormData(form).get('training')
    void act(async () => {
      if (!supabase) throw new Error('Conexão indisponível.')
      const ext = file instanceof File ? file.name.split('.').pop()?.toLowerCase() ?? '' : ''
      const mime = Object.hasOwn(formats, ext) ? formats[ext] : ''
      if (!(file instanceof File) || !mime || !file.size || file.size > 50 * 1024 * 1024 || file.name.length > 200 || !subject.trim()) {
        throw new Error('Informe o assunto e selecione um PDF, DOCX ou PPTX de até 50 MB.')
      }
      const header = await file.slice(0, 5).text()
      if (ext === 'pdf' ? header !== '%PDF-' : !header.startsWith('PK\u0003\u0004')) throw new Error('O conteúdo não corresponde ao tipo de arquivo informado.')
      const { data, error } = await supabase.auth.getUser()
      if (error || !data.user) throw new Error('Entre novamente para publicar o material.')
      const path = `${data.user.id}/${crypto.randomUUID()}.${ext}`
      const storage = supabase.storage.from(bucket)
      const sent = await storage.upload(path, file, { contentType: mime, upsert: false })
      if (sent.error) throw sent.error
      const saved = await supabase.from('last_mile_training_files').insert({ path, subject: subject.trim(), filename: file.name })
      if (saved.error) {
        const confirmed = await supabase.from('last_mile_training_files').select('path').eq('path', path).maybeSingle()
        if (confirmed.error) throw new Error(`Não foi possível confirmar a publicação. Atualize a lista antes de tentar novamente: ${confirmed.error.message}`)
        if (!confirmed.data) {
          const cleanup = await storage.remove([path])
          throw new Error(`Não foi possível publicar: ${saved.error.message}${cleanup.error ? ' Não foi possível limpar o upload.' : ''}`)
        }
      }
      form.reset(); setSubject(''); await loadFiles(); setMessage('Material publicado para a equipe.')
    })
  }
  return <section className="sla-page">
    <h1>Checklist diário · Last Mile Várzea</h1>
    <p>Compartilhado pela equipe · {day.split('-').reverse().join('/')}</p>
    <button type="button" disabled={busy} onClick={() => void act(async () => {
      const today = saoPauloDay(); setDay(today); setChecks({ day: today, values: await loadChecks(today) }); await loadFiles()
    })}>Atualizar</button>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <div className="sla-inputs">
      <fieldset disabled={busy || checks?.day !== day}><legend>Tarefas do dia</legend>
        {Object.entries(tasks).map(([key, label]) => <p key={key}><label><input type="checkbox" checked={checks?.day === day && checks.values[key] === true} onChange={event => {
          const done = event.target.checked
          void act(async () => {
            if (!supabase) throw new Error('Conexão indisponível.')
            const { error } = await supabase.from('last_mile_daily_checks').upsert({ day, task: key, done }, { onConflict: 'day,task' })
            if (error) throw error
            setChecks({ day, values: await loadChecks(day) })
          })
        }} /> {label}</label></p>)}
      </fieldset>
      <h2>Acompanhar o dia todo</h2>
      <ul><li>Tickets TikTok e comum</li><li>Grupo SAC no Feishu</li><li>Enviar monitoramento de entregas a cada 2h no grupo F VZPA-SP</li></ul>
      <h2>Links úteis</h2><ul>{links.map(([label, url]) => <li key={label}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>
      <h2>Informações úteis</h2>
      <details><summary>Tickets e ressarcimento</summary>
        <p>JMS › Qualidade do serviço › Atendimento ao cliente. TikTok: Ticket da plataforma › Gestão de tickets da plataforma. Comum: Gerenciamento de ordem de serviço › Gerenciamento de ticket comum.</p>
        <p>Peça ressarcimento depois de fechar o ticket como extravio.</p>
      </details>
      <details><summary>Expedido não chegou, avaria e triagem</summary>
        <p>Resolver em até 6h após o deslacre. JMS › Operação › Monitoramento de dados › Monitoramento de tipagem de recebimento (novo) › Número total de encomendas não chegadas (duplo clique) › Exportar. Exclua códigos começando por BR e confirme pacote por pacote antes do bipe.</p>
      </details>
      <details><summary>ID de retorno e criação de lote</summary>
        <p>JMS › Transporte › Transporte de linha secundária › Consulta de viagens. Copie o ID e use Gestão de viagens de linha secundária › Consultar › Selecionar › Imprimir. O status deve ser PROGRAMADO. Se estiver Planejado, fale com o Victor.</p>
        <p>JMS › Operação › Gerenciamento de Lotes › Impressão de etiqueta de primeiro segmento › Pesquisar SP › Consultar › SC Barueri › Imprimir. Devoluções e erros de triagem entram no lote; avarias e salvados não.</p>
      </details>
      <details><summary>Como solicitar devolução</summary>
        <p>JMS › Operação › Pacotes barrados e em devolução › Gestão de pacotes devolvidos › Adicionar solicitação. Anexe o print da mensagem ao cliente; imprima e cole cobrindo só o endereço, sem tapar o QR Code original.</p>
        <ol>{scripts.map((text, index) => <li key={text}>{text} <button type="button" aria-label={`Copiar motivo ${index + 1}`} disabled={busy} onClick={() => void act(async () => {
          await navigator.clipboard.writeText(text); setMessage(`Motivo ${index + 1} copiado.`)
        })}>Copiar</button></li>)}</ol>
      </details>
      <details><summary>Cadastro e reciclagem de motoristas</summary>
        <p>Site J&T › Quero ser parceiro › Torne-se um motorista › Vá para o registro. Use o e-mail R-Jota, tipo Motorista Franqueado, franquia F VZPA-SP e nome com prefixo F. Envie nome e CPF no grupo Motoristas LM + FM; no grupo Roteirizador Circuit, envie também o e-mail.</p>
        <p>Na reciclagem, preencha os dois formulários e a folha de confirmação. CPF é o ID de cadastro; o item 4 pede a foto da folha. O motorista responde à avaliação ao vivo. Depois, informe nome e CPF no grupo de bloqueio e desbloqueio PNR.</p>
      </details>
    </div>
    <div className="sla-inputs">
      <h2>Arquivos e treinamentos J&T</h2>
      <form onSubmit={upload}>
        <label>Assunto <input value={subject} maxLength={150} required disabled={busy} onChange={event => setSubject(event.target.value)} /></label>
        <label>Material (PDF, DOCX ou PPTX, até 50 MB) <input name="training" type="file" accept=".pdf,.docx,.pptx" required disabled={busy} /></label>
        <button type="submit" disabled={busy}>Publicar material</button>
      </form>
      {files.length === 0 ? <p>Nenhum material publicado.</p> : <ul>{files.map(file => <li key={file.path}>{file.subject} · {file.filename} <button type="button" disabled={busy} onClick={() => void act(async () => {
        if (!supabase) throw new Error('Conexão indisponível.')
        const { data, error } = await supabase.storage.from(bucket).createSignedUrl(file.path, 60, { download: file.filename })
        if (error) throw error
        window.location.assign(data.signedUrl)
      })}>Baixar</button></li>)}</ul>}
    </div>
  </section>
}
