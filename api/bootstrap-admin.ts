import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient } from '@supabase/supabase-js'
import { isAccessOwner } from '../src/screenPermissions.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' })
  const url = process.env.SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!url || !serviceKey || !token) return res.status(401).json({ error: 'Sessão não autorizada.' })
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } })
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) return res.status(403).json({ error: 'Conta não autorizada para administração.' })
  if (!isAccessOwner(data.user.email)) return res.status(403).json({ error: 'Somente Fábio e Talita administram usuários.' })
  const caller = await admin.from('user_profiles').select('role,is_active,login_deleted_at').eq('id', data.user.id).maybeSingle()
  if (caller.error) return res.status(500).json({ error: 'Não foi possível verificar a conta administrativa.' })
  if (!caller.data?.is_active || caller.data.login_deleted_at) return res.status(403).json({ error: 'Conta administrativa inativa.' })
  if (!req.body?.action) {
    const updated = await admin.from('user_profiles').update({ role: 'admin' }).eq('id', data.user.id).eq('is_active', true)
    return updated.error ? res.status(500).json({ error: updated.error.message }) : res.status(200).json({ ok: true })
  }
  if (req.body.action !== 'delete-user' || typeof req.body.userId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(req.body.userId) ||
    typeof req.body.confirmationEmail !== 'string') return res.status(400).json({ error: 'Confirme o usuário e seu e-mail.' })
  if (caller.data.role !== 'admin' || req.body.userId === data.user.id) return res.status(403).json({ error: 'Não é permitido excluir esta conta.' })
  const target = await admin.from('user_profiles').select('id,email,login_deleted_at').eq('id', req.body.userId).maybeSingle()
  if (target.error) return res.status(500).json({ error: 'Não foi possível consultar a conta.' })
  if (!target.data) return res.status(404).json({ error: 'Usuário não encontrado.' })
  if (isAccessOwner(target.data.email)) return res.status(403).json({ error: 'As contas de Fábio e Talita são protegidas.' })
  if (target.data.email.toLowerCase() !== req.body.confirmationEmail.trim().toLowerCase()) return res.status(409).json({ error: 'O e-mail não confere. Atualize a lista de usuários.' })
  if (target.data.login_deleted_at) return res.status(200).json({ deleted: true })
  const authTarget = await admin.auth.admin.getUserById(target.data.id)
  if (authTarget.error || !authTarget.data.user) return res.status(409).json({ error: 'Não foi possível confirmar o login. O histórico não foi alterado.' })
  if (isAccessOwner(authTarget.data.user.email)) return res.status(403).json({ error: 'Conta administrativa protegida.' })
  const blocked = await admin.from('user_profiles').update({ is_active: false }).eq('id', target.data.id)
  if (blocked.error) return res.status(500).json({ error: 'Não foi possível bloquear a conta. Nenhum login foi excluído.' })
  // Supabase's irreversible soft deletion revokes login while retaining auth IDs used by audit FKs.
  const removed = await admin.auth.admin.deleteUser(target.data.id, true)
  if (removed.error) return res.status(502).json({ error: 'O acesso foi bloqueado, mas a exclusão do login não foi concluída. Tente novamente após conferir a conta.' })
  const marked = await admin.from('user_profiles').update({ login_deleted_at: new Date().toISOString(), is_active: false }).eq('id', target.data.id)
  if (marked.error) return res.status(500).json({ error: 'Login excluído e acesso bloqueado, mas o registro de exclusão não foi confirmado. Atualize a lista e confira antes de repetir.' })
  return res.status(200).json({ deleted: true })
}
