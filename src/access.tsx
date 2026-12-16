import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { supabase } from './lib/supabase'
import { canAccessPrivateFinances } from './financasAccess'
import { accessVersion, isAccessOwner, reservedScreens, screenAllowed, screenKey, screenPermission } from './screenPermissions'

type Profile = { id: string; email: string; full_name: string | null; role: string; is_active: boolean }
type Permissions = { screen_access?: Record<string, boolean>; screen_access_version?: number }
type AccessState = { loading: boolean; profile: Profile | null; permissions: Permissions; error: string }
type Access = AccessState & {
  isAdmin: boolean; can: (name: string) => boolean; canScreen: (path: string) => boolean;
  refresh: () => Promise<void>; canReadLabels: boolean; canManageDeliveryRoutes: boolean; canAccessFinancas: boolean
}
const initial: AccessState = { loading: true, profile: null, permissions: {}, error: '' }
const AccessContext = createContext<Access>({
  ...initial, isAdmin: false, can: () => false, canScreen: () => false, refresh: async () => {},
  canReadLabels: false, canManageDeliveryRoutes: false, canAccessFinancas: false,
})
export function AccessProvider({ children, revalidateMs = 0 }: { children: ReactNode; revalidateMs?: number }) {
  const [state, setState] = useState(initial)
  const sequence = useRef(0)
  const location = useLocation()
  const refresh = useCallback(async () => {
    const request = ++sequence.current
    try {
      if (!supabase) throw new Error('Conexão com as permissões indisponível.')
      const { data: auth, error: authError } = await supabase.auth.getUser()
      if (authError) throw authError
      if (!auth.user) throw new Error('Entre novamente para verificar seu acesso.')
      const [profile, permissions] = await Promise.all([
        supabase.from('user_profiles').select('id,email,full_name,role,is_active').eq('id', auth.user.id).single(),
        supabase.from('user_module_permissions').select('*').eq('user_id', auth.user.id).maybeSingle(),
      ])
      if (profile.error) throw profile.error
      if (permissions.error) throw permissions.error
      if (!profile.data || !auth.user.email || profile.data.email?.trim().toLowerCase() !== auth.user.email.trim().toLowerCase())
        throw new Error('O e-mail do perfil não confere com a identidade autenticada. Peça a um administrador para verificar a conta.')
      if (request === sequence.current) setState({ loading: false, profile: { ...profile.data, email: auth.user.email ?? '' }, permissions: permissions.data ?? {}, error: '' })
    } catch (failure) {
      if (request === sequence.current) setState({ ...initial, loading: false, error: failure instanceof Error ? failure.message : 'Não foi possível verificar as permissões. Recarregue a página.' })
    }
  }, [])
  useEffect(() => { void refresh(); return () => { sequence.current++ } }, [refresh])
  useEffect(() => {
    if (!revalidateMs) return
    const check = () => { void refresh() }
    const visible = () => { if (document.visibilityState === 'visible') check() }
    const timer = window.setInterval(check, revalidateMs)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', visible)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', visible) }
  }, [revalidateMs, refresh])
  const active = state.profile?.is_active === true
  const isAdmin = active && state.profile?.role === 'admin' && isAccessOwner(state.profile.email)
  const grants = state.permissions.screen_access_version === accessVersion ? state.permissions.screen_access : undefined
  const canAccessFinancas = canAccessPrivateFinances(state.profile?.email, active)
  const canScreen = (path: string) => active && (isAdmin || screenKey(path) === '/financas' && canAccessFinancas ||
    !reservedScreens.includes(screenKey(path)) && screenAllowed(grants, path))
  const can = (name: string) => active && (isAdmin || screenPermission(grants, name, location.pathname + location.hash))
  return <AccessContext.Provider value={{ ...state, isAdmin, can, canScreen, refresh, canAccessFinancas,
    canReadLabels: canScreen('/leitor-etiquetas'),
    canManageDeliveryRoutes: canScreen('/rotas-entrega') || canScreen('/rotas-compartilhadas'),
  }}>{state.error && <p role="alert">Acesso bloqueado: {state.error}</p>}{children}</AccessContext.Provider>
}
export const useAccess = () => useContext(AccessContext)
export function ScreenArea({ path, children }: { path: string; children: ReactNode }) {
  const { canScreen } = useAccess()
  return canScreen(path) ? children : null
}
export function Guard({ permission, children }: { permission: string; children: ReactNode }) {
  const { loading, can } = useAccess()
  if (loading) return <section className="card">Carregando permissões...</section>
  if (!can(permission)) return <section className="card employee-locked"><h2>Sem permissão</h2><p>Peça a um administrador para liberar esta tela para sua conta.</p></section>
  return children
}
