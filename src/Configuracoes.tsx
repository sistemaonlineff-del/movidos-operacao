// @ts-nocheck
import { useEffect, useMemo, useState } from 'react'
import { supabase } from './lib/supabase'
import { permissionLabels, useAccess } from './access'
import { screenLabels, screenAllowed } from './screenPermissions'
import { Copy } from 'lucide-react'
import './configuracoes.css'

const keys = Object.keys(permissionLabels)
const blank = Object.fromEntries(keys.map(key => [key, false]))
const presets: Record<string, any> = {
  'Somente cadastros': { cadastros_view: true },
  'Cadastros + novo cadastro': { cadastros_view: true, cadastros_create: true },
  'Cadastros completos': { cadastros_view: true, cadastros_create: true, cadastros_edit: true, cadastros_delete: true },
  'Somente Financeiro': { financeiro_view: true },
  'Financeiro completo': { financeiro_view: true, financeiro_manage: true },
  'Cadastros e Financeiro': { cadastros_view: true, cadastros_create: true, financeiro_view: true },
  'Somente Funcionários': { funcionarios_view: true },
  'Funcionários completos': { funcionarios_view: true, funcionarios_manage: true },
  'Somente leitor de etiquetas': { label_reader_access: true },
  'Somente rotas': { delivery_routes_manage: true },
  'Somente tickets Last Mile Várzea': { last_mile_tickets_access: true },
  'Sem acesso': {}
}
export default function Configuracoes() {
  const { isAdmin } = useAccess()
  const [users, setUsers] = useState<any[]>([])
  const [selected, setSelected] = useState<any>(null)
  const [permissions, setPermissions] = useState<any>(blank)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [linkMessage, setLinkMessage] = useState('')
  const readerUrl = new URL('/bipar', window.location.origin).href
  const mapUrl = new URL('/mapa-drops', window.location.origin).href
  const copyMapLink = async () => { try { await navigator.clipboard.writeText(mapUrl); setLinkMessage('Link do mapa copiado.') } catch { setLinkMessage(mapUrl) } }
  const copyReaderLink = async () => { try { await navigator.clipboard.writeText(readerUrl); setLinkMessage('Link copiado.') } catch { setLinkMessage(readerUrl) } }
  const load = async () => {
    if (!supabase || !isAdmin) return
    const { data: sessionData } = await supabase.auth.getSession()
    await fetch('/api/bootstrap-admin', { method: 'POST', headers: { Authorization: `Bearer ${sessionData.session?.access_token ?? ''}` } })
    const [{ data: profiles, error }, { data: permissionRows, error: permissionError }] = await Promise.all([
      supabase.from('user_profiles').select('id,email,full_name,role,is_active,created_at').order('created_at', { ascending: false }),
      supabase.from('user_module_permissions').select('*')
    ])
    if (error || permissionError) setMessage((error || permissionError).message)
    else setUsers((profiles ?? []).map(profile => ({ ...profile, permissions: (permissionRows ?? []).find(row => row.user_id === profile.id) ?? blank })))
  }
  useEffect(() => { void load() }, [isAdmin])
  const shown = useMemo(() => { const term = query.toLowerCase(); return users.filter(user => [user.full_name, user.email, user.role].join(' ').toLowerCase().includes(term)) }, [users, query])
  const choose = (user: any) => { setSelected(user); setPermissions({ ...blank, ...user.permissions }); setOpen(true); setMessage('') }
  const applyPreset = (name: string) => setPermissions({ ...blank, ...presets[name] })
  const save = async () => {
    if (!selected || !supabase) return
    const { error } = await supabase.from('user_module_permissions').upsert({ user_id: selected.id, ...Object.fromEntries(keys.map(key => [key, Boolean(permissions[key])])), screen_access: permissions.screen_access ?? {} }, { onConflict: 'user_id' })
    if (error) { setMessage(error.message); return }
    setMessage('Permissões salvas. O leitor revalida o acesso periodicamente e ao voltar à tela; novas operações são conferidas pelo servidor.'); await load()
  }
  if (!isAdmin) return <section className="card employee-locked"><p className="eyebrow">ACESSO RESTRITO</p><h2>Configurações</h2><p>Somente administradores controlam usuários.</p></section>
  return <section className="settings-page"><div className="settings-head"><div><p className="eyebrow">ADMINISTRAÇÃO</p><h2>Configurações</h2><p>Defina com precisão o que cada conta pode visualizar ou alterar.</p></div><button className="primary compact" onClick={() => { setOpen(true); setSelected(null); setPermissions(blank); setMessage('Selecione um usuário abaixo.') }}>Controle de usuários</button></div>
    <section className="card settings-intro"><h3>Controle de usuários</h3><p>Contas novas aparecem aqui sem acesso. Escolha um perfil pronto ou marque cada permissão individualmente.</p></section>
    <section className="card settings-intro"><h3>Leitor dos motoristas</h3><button type="button" className="secondary" onClick={() => void copyReaderLink()}><Copy size={17} aria-hidden="true"/> Copiar link do leitor</button><p><a href={readerUrl} target="_blank" rel="noreferrer">{readerUrl}</a></p>{linkMessage && <p role="status">{linkMessage}</p>}</section>
    <section className="card settings-intro"><h3>Mapa publico dos Drops ativos</h3><button type="button" className="secondary" onClick={() => void copyMapLink()}><Copy size={17} aria-hidden="true"/> Copiar link do mapa</button><p><a href={mapUrl} target="_blank" rel="noreferrer">{mapUrl}</a></p></section>
    <section className="card user-table"><div className="employee-list-head"><h3>Contas criadas</h3><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Pesquisar e-mail ou nome" /></div><div className="table-wrap"><table><thead><tr><th>Nome</th><th>E-mail</th><th>Cargo</th><th>Status</th><th>Acesso</th><th></th></tr></thead><tbody>{shown.map(user => <tr key={user.id}><td>{user.full_name || '—'}</td><td>{user.email}</td><td>{user.role}</td><td>{user.is_active ? 'Ativo' : 'Inativo'}</td><td>{user.role === 'admin' ? 'Administrador completo' : keys.filter(key => user.permissions?.[key]).length + ' permissões'}</td><td><button className="table-action" onClick={() => choose(user)}>Configurar</button></td></tr>)}</tbody></table></div></section>
    {open && <div className="permission-modal"><div className="permission-panel"><div className="permission-top"><div><p className="eyebrow">CONTROLE DE USUÁRIOS</p><h3>{selected ? selected.email : 'Selecione uma conta'}</h3>{selected?.role === 'admin' && <p>Administradores têm acesso completo e não precisam de permissões adicionais.</p>}</div><button className="secondary" onClick={() => setOpen(false)}>Fechar</button></div>{selected && <>
      <label className="employee-field">Perfil rápido<select onChange={event => applyPreset(event.target.value)} defaultValue=""><option value="" disabled>Escolher perfil</option>{Object.keys(presets).map(name => <option key={name}>{name}</option>)}</select></label>
      <h3>Permissões dos módulos</h3>
      <div className="permission-grid">{keys.map(key => <label key={key} className="permission-item"><input type="checkbox" checked={Boolean(permissions[key])} disabled={selected.role === 'admin'} onChange={event => setPermissions((current: any) => ({ ...current, [key]: event.target.checked }))} /><span>{permissionLabels[key]}</span></label>)}</div>
      <h3>Telas dos menus</h3>
      <p>Desmarque as telas que a conta não deve abrir. Marcar uma tela não concede permissões de módulo nem acesso ao financeiro privado. Sem alterações, o acesso atual é mantido.</p>
      <div className="permission-grid">{Object.entries(screenLabels).map(([path, label]) => <label key={path} className="permission-item"><input type="checkbox" checked={screenAllowed(permissions.screen_access, path)} disabled={selected.role === 'admin'} onChange={event => setPermissions(current => ({ ...current, screen_access: { ...current.screen_access, [path]: event.target.checked } }))} /><span>{label}</span></label>)}</div>
      {message && <p className="form-message">{message}</p>}<div className="modal-actions"><button className="primary compact" disabled={selected.role === 'admin'} onClick={() => void save()}>Salvar permissões</button></div></>}</div></div>}
  </section>
}
