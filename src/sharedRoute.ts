export const MAX_ROUTE_STOPS = 200
export const ROUTE_STATES = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
export type RouteStop = { order: number; address: string; city: string; state: string }
export type RouteDraft = { title: string; stops: RouteStop[] }
export type SharedRoute = RouteDraft & { id: string; version: number; expires_at: string }
export type ManagedRoute = SharedRoute & { created_at: string; revoked_at: string | null }
const text = (value: unknown): value is string => typeof value === 'string' && !/[\x00-\x1f]/.test(value)

export function validateRoute(value: unknown): RouteDraft {
  if (!value || typeof value !== 'object' || !('title' in value) || !text(value.title) || !value.title.trim() || value.title.length > 120) throw new Error('Informe um nome para o roteiro com até 120 caracteres.')
  if (!('stops' in value) || !Array.isArray(value.stops) || !value.stops.length || value.stops.length > MAX_ROUTE_STOPS) throw new Error(`O roteiro deve ter de 1 a ${MAX_ROUTE_STOPS} paradas.`)
  const stops = value.stops.map((stop: unknown, index): RouteStop => {
    if (!stop || typeof stop !== 'object' || !('order' in stop) || stop.order !== index + 1) throw new Error('A sequência deve começar em 1 e não pode ter lacunas ou números repetidos.')
    if (!('address' in stop) || !text(stop.address) || stop.address.trim().length < 5 || stop.address.length > 600) throw new Error(`Confira o endereço da parada ${index + 1}.`)
    if (!('city' in stop) || !text(stop.city) || stop.city.trim().length < 2 || stop.city.length > 100) throw new Error(`Informe o município da parada ${index + 1}. Não confunda município com estado.`)
    if (!('state' in stop) || typeof stop.state !== 'string' || !ROUTE_STATES.includes(stop.state)) throw new Error(`Informe a UF da parada ${index + 1}.`)
    return { order: index + 1, address: stop.address.trim(), city: stop.city.trim(), state: stop.state }
  })
  for (const stop of stops) routeNavigation(stop)
  return { title: value.title.trim(), stops }
}

export function routeNavigation(stop: RouteStop) {
  const address = `${stop.address}, ${stop.city}, ${stop.state}, Brasil`
  const links = {
    google: `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: address, travelmode: 'driving', dir_action: 'navigate' })}`,
    // Without verified coordinates Waze opens an address search, not a guaranteed destination.
    waze: `https://waze.com/ul?${new URLSearchParams({ q: address, navigate: 'yes' })}`,
  }
  if (links.google.length > 2048) throw new Error(`O endereço da parada ${stop.order} é longo demais para o Google Maps. Abrevie o texto sem retirar número, município ou UF.`)
  return links
}

export function routeToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join('')
}
export const validRouteToken = (value: string) => /^[a-f0-9]{64}$/.test(value)
