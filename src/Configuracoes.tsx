import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './lib/supabase'
import { useAccess } from './access'
import { accessVersion, isAccessOwner, reservedScreens, screenLabels, screenAllowed, setScreenGrant } from './screenPermissions'
import './configuracoes.css'

type Permissions = { user_id: string; screen_access: Record<string, boolean>; screen_access_version: number; updated_at: string }
type Profile = { id: string; email: string; full_name: string | null; role: string; is_active: boolean; login_deleted_at: string | null }
type User = Profile & { permissions?: Permissions }
const detail = (error: unknown) => error instanceof Error ? error.message : error && typeof error === 'object' && 'message' in error ? String(error.message) : 'Confira a conexão e tente novamente.'

export default function Configuracoes() {
  const { isAdmin } = useAccess()
  const [users, setUsers] = useState<User[]>([])
  const [selected, setSelected] = useState<User | null>(null)
  const [grants, setGrants] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const load = async () => {
    if (!isAdmin) return
    try {
      if (!supabase) throw new Error('Conexão com usuários indisponível.')
      const [profiles, permissions] = await Promise.all([
        supabase.from('user_profiles').select('id,email,full_name,role,is_active,login_deleted_at').order('created_at', { ascending: false }).returns<Profile[]>(),
        supabase.from('user_module_permissions').select('user_id,screen_access,screen_access_version,updated_at').returns<Permissions[]>(),
      ])
      if (profiles.error) throw profiles.error
      if (permissions.error) throw permissions.error
      setUsers(profiles.data.map(profile => ({ ...profile, permissions: permissions.data.find(row => row.user_id === profile.id) })))
    } catch (failure) { setError(`Não foi possível carregar os usuários. ${detail(failure)}`) }
  }
  useEffect(() => { void load() }, [isAdmin])
  const shown = useMemo(() => users.filter(user => `${user.full_name ?? ''} ${user.email}`.toLowerCase().includes(query.toLowerCase())), [users, query])
  const choose = (user: User) => { setSelected(user); setGrants(user.permissions?.screen_access_version === accessVersion ? user.permissions.screen_access : {}); setError(''); setMessage('') }
  const copyLink = async (path: string) => {
    setError(''); setMessage('')
    try { await navigator.clipboard.writeText(new URL(path, window.location.origin).href); setMessage('Link copiado.') }
    catch (failure) { setError(`Não foi possível copiar o link. ${detail(failure)}`) }
  }
  const save = async () => {
    if (!selected || lock.current) return
    lock.current = true; setBusy(true); setError(''); setMessage('')
    try {
      if (!supabase || !selected.permissions || selected.permissions.screen_access_version !== accessVersion) throw new Error('Aplique a migração de permissões por tela antes de conceder acesso.')
      const result = await supabase.from('user_module_permissions').update({ screen_access: grants })
        .eq('user_id', selected.id).eq('updated_at', selected.permissions.updated_at)
        .select('user_id,screen_access,screen_access_version,updated_at').maybeSingle<Permissions>()
      if (result.error) throw result.error
      if (!result.data) throw new Error('As permissões mudaram. Recarregue os usuários antes de salvar novamente.')
      setSelected({ ...selected, permissions: result.data }); setGrants(result.data.screen_access)
      setMessage(`Permissões salvas. A conta revalida o menu em até 15 segundos ou ao voltar à janela.${selected.is_active ? '' : ' Esta conta está inativa.'}`)
      await load()
    } catch (failure) { setError(detail(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  const remove = async (user: User) => {
    if (lock.current) return
    const confirmation = window.prompt(`Excluir definitivamente o login de ${user.email}? O histórico será preservado. Digite o e-mail da conta para confirmar.`)
    if (confirmation === null) return
    if (confirmation.trim().toLowerCase() !== user.email.toLowerCase()) { setError('O e-mail informado não confere. Nenhum login foi excluído.'); return }
    lock.current = true; setBusy(true); setError(''); setMessage('')
    try {
      if (!supabase) throw new Error('Conexão indisponível.')
      const session = await supabase.auth.getSession()
      if (session.error || !session.data.session) throw new Error('Entre novamente para excluir o login.')
      const response = await fetch('/api/bootstrap-admin', { method: 'POST',
        headers: { Authorization: `Bearer ${session.data.session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete-user', userId: user.id, confirmationEmail: confirmation.trim() }) })
      const result = await response.json()
      if (!response.ok || result.deleted !== true) throw new Error(result.error || 'A exclusão não foi confirmada. Confira o status antes de tentar novamente.')
      setSelected(null); setMessage('Login excluído. O histórico das operações foi preservado.'); await load()
    } catch (failure) { setError(detail(failure)) }
    finally { lock.current = false; setBusy(false) }
  }
  if (!isAdmin) return <section className="card employee-locked"><h2>Configurações</h2><p>Somente Fábio e Talita controlam os usuários.</p></section>
  return <section className="settings-page">
    <div className="settings-head"><div><h2>Usuários e permissões</h2><p>Controle de usuários por tela. Contas novas começam sem acesso.</p></div><button type="button" disabled={busy} onClick={() => { setError(''); void load() }}>Atualizar usuários</button></div>
    <section className="card settings-intro"><p>Marque as telas que a pessoa pode usar. Cadastro/edição e importação são concedidos separadamente da lista. Não há uma segunda concessão por módulo. Financeiro privado e Configurações continuam exclusivos de Fábio e Talita.</p>
      <details className="ui-help"><summary>Links de acesso</summary><p><a href="/bipar" target="_blank" rel="noreferrer">Leitor de etiquetas (requer acesso)</a> · <a href="/mapa-drops" target="_blank" rel="noreferrer">Mapa público dos Drops ativos</a></p><button type="button" onClick={() => void copyLink('/bipar')}>Copiar link do leitor</button><button type="button" onClick={() => void copyLink('/mapa-drops')}>Copiar link do mapa</button></details>
    </section>
    {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    <section className="card user-table"><label>Pesquisar usuários<input value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="table-wrap"><table><thead><tr><th>Nome</th><th>E-mail</th><th>Status</th><th>Acesso</th><th>Ações</th></tr></thead>
        <tbody>{shown.map(user => <tr key={user.id}><td>{user.full_name || '—'}</td><td>{user.email}</td><td>{user.login_deleted_at ? 'Login excluído' : user.is_active ? 'Ativo' : 'Inativo'}</td>
          <td>{isAccessOwner(user.email) ? 'Administrador' : `${user.permissions?.screen_access_version === accessVersion ? Object.keys(screenLabels).filter(path => screenAllowed(user.permissions?.screen_access, path) && !reservedScreens.includes(path)).length : 0} telas`}</td>
          <td><button type="button" disabled={busy || Boolean(user.login_deleted_at)} onClick={() => choose(user)}>Configurar</button>
            {!isAccessOwner(user.email) && !user.login_deleted_at && <button type="button" disabled={busy} onClick={() => void remove(user)}>Excluir usuário</button>}</td>
        </tr>)}</tbody></table></div>
    </section>
    {selected && <div className="permission-modal"><section className="permission-panel" role="dialog" aria-modal="true" aria-label={`Permissões de ${selected.email}`}>
      <div className="permission-top"><h3>{selected.email}</h3><button type="button" disabled={busy} onClick={() => setSelected(null)}>Fechar</button></div>
      {isAccessOwner(selected.email) ? <p>Conta administrativa protegida. Acesso total, sem exclusão por esta tela.</p> : <>
        <button type="button" disabled={busy} onClick={() => setGrants({})}>Desmarcar todas</button>
        <h3>Permissões por tela</h3>
        <div className="permission-grid">{Object.entries(screenLabels).map(([path, label]) => <label key={path} className="permission-item">
          <input type="checkbox" checked={!reservedScreens.includes(path) && screenAllowed(grants, path)} disabled={busy || reservedScreens.includes(path)}
            onChange={event => setGrants(current => setScreenGrant(current, path, event.target.checked))} /><span>{label}{reservedScreens.includes(path) ? ' — exclusivo dos administradores' : ''}</span>
        </label>)}</div>
        <button type="button" className="primary compact" disabled={busy} onClick={() => void save()}>Salvar permissões</button>
      </>}
      {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </section></div>}
  </section>
}
