import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { useReaderViewport } from './LabelReaderGate'
import { routeNavigation, validRouteToken, validateRoute, type SharedRoute } from './sharedRoute'
import './shared-route.css'

export default function SharedRouteDriver() {
  useReaderViewport()
  const { hash } = useLocation()
  const token = hash.slice(1)
  const [route, setRoute] = useState<SharedRoute | null>(null), [index, setIndex] = useState(0)
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [progressError, setProgressError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const request = useRef(0)
  const positionInMemory = useRef({ key: '', index: 0 })
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'referrer'; meta.content = 'no-referrer'; document.head.appendChild(meta)
    return () => { meta.remove() }
  }, [])
  useEffect(() => {
    let current = true
    const load = async () => {
      const serial = ++request.current
      setLoading(true); setError(''); setRoute(null)
      try {
        if (!validRouteToken(token)) throw new Error('Link inválido. Peça o link completo a quem enviou o roteiro.')
        if (!supabase) throw new Error('Não foi possível conectar ao sistema.')
        const result = await supabase.rpc('read_shared_delivery_route', { access_token: token })
        if (result.error) throw new Error('Não foi possível consultar o roteiro. Tente novamente ou avise quem enviou o link.')
        if (!result.data) throw new Error('Link expirado, revogado ou indisponível. Peça um novo link.')
        const draft = validateRoute(result.data)
        if (typeof result.data.id !== 'string' || !Number.isInteger(result.data.version) || !Number.isFinite(Date.parse(result.data.expires_at)) || Date.parse(result.data.expires_at) <= Date.now()) throw new Error('Roteiro indisponível. Peça um novo link.')
        if (!current || serial !== request.current) return
        const next: SharedRoute = { ...draft, id: result.data.id, version: result.data.version, expires_at: result.data.expires_at }
        const key = `route-position:${next.id}:${next.version}`
        let position = positionInMemory.current.key === key ? positionInMemory.current.index : 0
        try {
          const saved = localStorage.getItem(key)
          if (saved !== null && /^\d+$/.test(saved) && Number(saved) < next.stops.length) position = Number(saved)
          setProgressError('')
        } catch { setProgressError('O navegador não permite guardar a parada atual. Ao reabrir, selecione sua parada na lista.') }
        positionInMemory.current = { key, index: position }
        setIndex(position); setRoute(next)
      } catch (failure) { if (current && serial === request.current) setError(failure instanceof Error ? failure.message : 'Roteiro indisponível.') }
      finally { if (current && serial === request.current) setLoading(false) }
    }
    const visible = () => { if (document.visibilityState === 'visible') void load() }
    void load()
    const timer = window.setInterval(visible, 60000)
    document.addEventListener('visibilitychange', visible)
    return () => { current = false; clearInterval(timer); document.removeEventListener('visibilitychange', visible) }
  }, [token, refresh])
  const choose = (position: number) => {
    if (!route || position < 0 || position >= route.stops.length) return
    const key = `route-position:${route.id}:${route.version}`
    positionInMemory.current = { key, index: position }
    setIndex(position)
    try { localStorage.setItem(key, String(position)); setProgressError('') }
    catch { setProgressError('Não foi possível guardar a parada neste navegador. A seleção funciona enquanto a página estiver aberta.') }
  }
  const current = route?.stops[index]
  const links = current ? routeNavigation(current) : null
  return <main className="shared-route-driver">
    <header><p>MOVIDOS · ROTEIRO COMPARTILHADO</p><h1>{route?.title || 'Roteiro do motorista'}</h1></header>
    {loading && <p role="status">Conferindo acesso ao roteiro…</p>}
    {error && <p role="alert" className="sr-error">{error}</p>}
    <button disabled={loading} onClick={() => setRefresh(value => value + 1)}>Atualizar roteiro</button>
    {route && current && links && !loading && <>
      <p>Ordem do arquivo importado · {route.stops.length} paradas</p>
      <section className="sr-current">
        <h2>Parada {index + 1} de {route.stops.length}</h2>
        <p>{current.address}</p><p>{current.city} · {current.state}</p>
        <div className="sr-actions">
          <a href={links.google} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Abrir Google Maps</a>
          <a href={links.waze} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Abrir Waze</a>
        </div>
        <p>Confira o destino no mapa antes de iniciar. O Waze pode pedir para escolher o endereço encontrado.</p>
        <div className="sr-actions"><button disabled={!index} onClick={() => choose(index - 1)}>Parada anterior</button><button disabled={index === route.stops.length - 1} onClick={() => choose(index + 1)}>Próxima parada</button></div>
        {index === route.stops.length - 1 && <p>Esta é a última parada da lista.</p>}
      </section>
      {progressError && <p role="alert" className="sr-error">{progressError}</p>}
      <p>Após cada parada, volte a esta página para abrir a próxima. A lista não muda de ordem e não registra entregas concluídas nem localização em tempo real.</p>
      <ol className="sr-driver-stops">{route.stops.map((stop, position) => <li key={stop.order}><button aria-current={position === index ? 'step' : undefined} onClick={() => choose(position)}>{stop.order} · {stop.address}<span>{stop.city} · {stop.state}</span></button></li>)}</ol>
      <p className="sr-expiry">Link válido até {new Date(route.expires_at).toLocaleString('pt-BR')}. Não encaminhe os endereços a outras pessoas.</p>
    </>}
  </main>
}
