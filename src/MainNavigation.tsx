import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { useAccess } from './access'
import { operationMenu, screenKey, screenParents, type MenuEntry } from './screenPermissions'

function activeTrail(entries: MenuEntry[], path: string, parents: string[] = []): string[] | undefined {
  for (const entry of entries) {
    if (entry.path === path) return parents
    if (entry.children) {
      const id = parents.length ? `${parents[parents.length - 1]} / ${entry.label}` : entry.label
      const found = activeTrail(entry.children, path, [...parents, id])
      if (found) return found
    }
  }
}

export default function MainNavigation() {
  const { canScreen } = useAccess()
  const location = useLocation()
  const navigate = useNavigate()
  const route = screenKey(location.pathname + location.hash)
  const active = screenParents[route] ?? route
  const [expanded, setExpanded] = useState(() => activeTrail(operationMenu, active) ?? [])
  useEffect(() => { setExpanded(activeTrail(operationMenu, active) ?? []) }, [active])
  const visible = (entry: MenuEntry): boolean => entry.path ? canScreen(entry.path) : Boolean(entry.children?.some(visible))
  const render = (entries: MenuEntry[], depth = 0, parent = '') => entries.filter(visible).map(entry => {
    const id = parent ? `${parent} / ${entry.label}` : entry.label
    const path = entry.path
    if (path) return <button type="button" key={id} className={path === active ? depth ? 'sub-active' : 'active' : ''}
      onClick={() => navigate(path)}>{entry.label}</button>
    const open = expanded[depth] === id
    const activeGroup = (activeTrail(operationMenu, active) ?? []).includes(id)
    return <div className="nav-section" key={id}>
      <button type="button" className={`${depth ? 'nav-company' : 'nav-parent'}${activeGroup ? ' active' : ''}`}
        aria-expanded={open} aria-label={entry.label}
        onClick={() => setExpanded(current => current[depth] === id ? current.slice(0, depth) : [...current.slice(0, depth), id])}>
        {entry.label}<ChevronRight size={17} aria-hidden="true" className={open ? 'nav-chevron-open' : ''} />
      </button>
      {open && <div role="group" aria-label={`Menu ${id}`}
        className={depth > 1 ? 'nav-company-links' : `nav-submenu${entry.label === 'Fechamentos' ? ' nav-closing-companies' : ''}`}>
        {render(entry.children ?? [], depth + 1, id)}
      </div>}
    </div>
  })
  return <nav aria-label="Menu principal">{render(operationMenu)}</nav>
}
