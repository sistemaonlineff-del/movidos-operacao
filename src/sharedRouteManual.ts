import { MAX_ROUTE_STOPS, type RouteDraft, type RouteStop } from './sharedRoute'

export function parseManualRoute(title: string, lines: string, city: string, state: string): RouteDraft {
  const entries = lines.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (!entries.length || entries.length > MAX_ROUTE_STOPS) throw new Error(`Informe de 1 a ${MAX_ROUTE_STOPS} endereços, um por linha.`)
  const stops: RouteStop[] = entries.map((line, index) => {
    const parts = line.split(';').map(part => part.trim())
    if (parts.length !== 2 || !parts[1] || !/^.+\s+\d+[a-zA-Z]?$/.test(parts[0])) {
      throw new Error(`Confira a linha ${index + 1}. Use Rua e número; bairro, por exemplo Rua das Flores 84; Centro.`)
    }
    return {
      order: index + 1,
      address: `${parts[0]}, ${parts[1]}`,
      city: city.trim(),
      state,
    }
  })
  return { title, stops }
}

export function groupManualRoute(draft: RouteDraft): RouteDraft {
  const entries = draft.stops.map((stop, index) => {
    const [streetAndNumber, neighborhood] = stop.address.split(/,\s*(?=[^,]+$)/)
    const match = /^(.*?)\s+(\d+)[a-zA-Z]?$/.exec(streetAndNumber)
    if (!match || !neighborhood) throw new Error(`Confira rua, número e bairro da parada ${index + 1} antes de agrupar.`)
    return { stop, neighborhood, street: match[1], number: Number(match[2]), index }
  })
  entries.sort((a, b) => a.neighborhood.localeCompare(b.neighborhood, 'pt-BR', { sensitivity: 'base' })
    || a.street.localeCompare(b.street, 'pt-BR', { sensitivity: 'base' })
    || a.number - b.number || a.index - b.index)
  return { ...draft, stops: entries.map(({ stop }, index) => ({ ...stop, order: index + 1 })) }
}
