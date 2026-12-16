import type { VercelRequest, VercelResponse } from '@vercel/node'
import { hasScreenGrant, isAccessOwner } from '../src/screenPermissions.js'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { CONTESTATION_BUCKET, evidenceDownloadName, evidenceFormat, evidenceMatches, validateContestation } from '../src/contestationShared.js'
export { evidenceMatches, validateContestation } from '../src/contestationShared.js'

class IntakeError extends Error { constructor(public status: number, message: string) { super(message) } }
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const fail = (status: number, message: string): never => { throw new IntakeError(status, message) }

async function authorize(admin: SupabaseClient, req: VercelRequest, manage = false) {
  const token = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1]
  if (!token) return fail(401, 'Entre novamente no sistema.')
  const auth = await admin.auth.getUser(token)
  if (auth.error || !auth.data.user) return fail(401, 'Sessão inválida.')
  const profile = await admin.from('user_profiles').select('role,is_active').eq('id', auth.data.user.id).maybeSingle()
  if (profile.error || profile.data?.is_active !== true) return fail(403, 'Usuário sem acesso.')
  if (profile.data.role !== 'admin' || !isAccessOwner(auth.data.user.email)) {
    const permissions = await admin.from('user_module_permissions').select('screen_access,screen_access_version').eq('user_id', auth.data.user.id).maybeSingle()
    if (permissions.error || !hasScreenGrant(permissions.data, '/financeiro/contestacoes')) return fail(403, 'Sem permissão para Contestações.')
  }
  return auth.data.user.id
}

async function periodAvailable(admin: SupabaseClient, id: string) {
  const result = await admin.from('financial_periods').select('id,label,financial_view_id').eq('id', id).eq('is_active', true).maybeSingle()
  if (result.error) return fail(503, 'Fechamentos indisponíveis.')
  if (!result.data) return fail(410, 'Fechamento não está mais ativo.')
  if (result.data.financial_view_id) {
    const view = await admin.from('financial_views').select('id').eq('id', result.data.financial_view_id).eq('is_active', true).maybeSingle()
    if (view.error) return fail(503, 'Fechamentos indisponíveis.')
    if (!view.data) return fail(410, 'Fechamento não está mais ativo.')
  }
  return result.data
}

async function verify(admin: SupabaseClient, record: any) {
  for (const file of record.files as { path: string; size: number; digest: string; type: string }[]) {
    const stored = await admin.storage.from(CONTESTATION_BUCKET).download(file.path)
    if (stored.error || !stored.data) return fail(409, 'Evidência não encontrada; reenvie os arquivos com o mesmo protocolo.')
    const content = Buffer.from(await stored.data.arrayBuffer())
    if (content.length !== file.size || digest(content) !== file.digest || !evidenceMatches(content, file.type))
      return fail(409, 'Evidência divergente ou formato inválido; o envio não foi confirmado.')
  }
}

async function reserve(admin: SupabaseClient, req: VercelRequest, serviceKey: string) {
  const input = req.body ?? {}
  if (!uuid.test(input.clientId ?? '')) return fail(400, 'Protocolo inválido.')
  let fields: ReturnType<typeof validateContestation>
  try { fields = validateContestation(input) } catch (error) { return fail(400, (error as Error).message) }
  await periodAvailable(admin, fields.periodId)
  const ip = String(req.headers['x-vercel-forwarded-for'] ?? req.headers['x-forwarded-for'] ?? 'unknown').split(',')[0].trim()
  const bucketKey = createHmac('sha256', serviceKey).update(`contestation|${new Date().toISOString().slice(0, 10)}|${ip}`).digest('hex')
  const admitted = await admin.rpc('reserve_financial_contestation', { bucket_key: bucketKey })
  if (admitted.error) return fail(503, 'Recebimento indisponível. Confira a migração.')
  if (!admitted.data) return fail(429, 'Limite de envios atingido. Tente novamente amanhã.')
  const contentHash = digest(JSON.stringify(fields))
  const existing = await admin.from('financial_contestations').select('*').eq('id', input.clientId).maybeSingle()
  if (existing.error) return fail(503, 'Não foi possível consultar o protocolo.')
  if (existing.data && existing.data.content_hash !== contentHash) return fail(409, 'Protocolo já usado com outros dados.')
  let record = existing.data
  if (!record) {
    const files = fields.files.map(file => ({ ...file, path: `intake/${input.clientId}/${randomUUID()}.${evidenceFormat(file.name, file.type)!.extension}` }))
    const inserted = await admin.from('financial_contestations').insert({
      id: input.clientId, content_hash: contentHash, financial_period_id: fields.periodId,
      period_label: (await periodAvailable(admin, fields.periodId)).label,
      drop_name: fields.dropName, responsible: fields.responsible, identifiers: fields.identifiers, observation: fields.observation, files,
      ...(fields.identifierObservations ? { identifier_observations: fields.identifierObservations } : {}),
    }).select('*').single()
    if (inserted.error) {
      if (['PGRST204', '42703'].includes(inserted.error.code)) return fail(503, 'Confira as migrações de observações da contestação, incluindo 20261210130500_contestation_identifier_observations.sql.')
      return fail(inserted.error.code === '23505' ? 409 : 503, inserted.error.code === '23505'
        ? 'Envio iniciado em paralelo. Repita com o mesmo protocolo.'
        : 'Não foi possível iniciar a contestação. Tente novamente.')
    }
    record = inserted.data
  }
  if (record.status !== 'uploading') return { status: record.status, protocol: record.id, uploads: [] }
  const uploads = []
  for (const file of record.files) {
    const signed = await admin.storage.from(CONTESTATION_BUCKET).createSignedUploadUrl(file.path)
    if (signed.error || !signed.data) return fail(503, 'Não foi possível preparar o upload. Tente novamente.')
    uploads.push({ path: file.path, token: signed.data.token })
  }
  return { status: 'uploading', protocol: record.id, uploads }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (!['GET', 'POST'].includes(req.method ?? '')) return res.status(405).json({ error: 'Método não permitido.' })
  try {
    if (req.method === 'POST' && (Number(req.headers['content-length'] ?? 0) > 65536 || Buffer.byteLength(JSON.stringify(req.body ?? {})) > 65536)) return fail(413, 'Metadados excedem o limite.')
    const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) return fail(503, 'Recebimento não configurado.')
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    if (req.method === 'GET' && req.query.public === 'periods') {
      const views = await admin.from('financial_views').select('id').eq('is_active', true)
      if (views.error) return fail(503, 'Fechamentos indisponíveis.')
      const active = new Set(views.data.map(view => view.id))
      const unique = new Map<string, { id: string; label: string }>()
      for (let offset = 0; ; offset += 1000) {
        const periods = await admin.from('financial_periods').select('id,label,financial_view_id').eq('is_active', true).order('label', { ascending: false }).order('id').range(offset, offset + 999)
        if (periods.error) return fail(503, 'Fechamentos indisponíveis.')
        for (const period of periods.data) {
          if (!period.financial_view_id || active.has(period.financial_view_id)) {
            const label = period.label.trim()
            if (label && !unique.has(label.toLocaleUpperCase('pt-BR'))) unique.set(label.toLocaleUpperCase('pt-BR'), { id: period.id, label })
          }
        }
        if (periods.data.length < 1000) break
      }
      return res.status(200).json({ periods: [...unique.values()] })
    }
    if (req.method === 'POST' && req.body?.mode === 'reserve') return res.status(200).json(await reserve(admin, req, key))
    if (req.method === 'POST' && req.body?.mode === 'finalize') {
      if (!uuid.test(req.body.clientId ?? '') || !/^[a-f0-9]{64}$/.test(req.body.contentHash ?? '')) return fail(400, 'Protocolo inválido.')
      const result = await admin.from('financial_contestations').select('*').eq('id', req.body.clientId).maybeSingle()
      if (result.error || !result.data || result.data.content_hash !== req.body.contentHash) return fail(409, 'Envio não encontrado ou dados divergentes.')
      const record = result.data
      if (record.status !== 'uploading') return res.status(200).json({ status: record.status, protocol: record.id })
      await periodAvailable(admin, record.financial_period_id)
      await verify(admin, record)
      const finished = await admin.from('financial_contestations').update({ status: 'pending', received_at: new Date().toISOString() }).eq('id', record.id).eq('status', 'uploading').select('id').maybeSingle()
      if (finished.error || !finished.data) return fail(409, 'Confirmação concorrente; atualize e tente novamente.')
      return res.status(200).json({ status: 'pending', protocol: record.id })
    }
    await authorize(admin, req, req.method === 'POST' && req.body?.mode === 'review')
    if (req.method === 'GET') {
      const offset = String(req.query.offset ?? '0')
      if (!/^\d{1,7}$/.test(offset)) return fail(400, 'Página inválida.')
      const exportGroup = req.query.export === '1'
      const drop = req.query.drop
      const periodId = req.query.periodId
      if (exportGroup && (typeof drop !== 'string' || !drop.trim() || drop.length > 160 || typeof periodId !== 'string' || !uuid.test(periodId))) return fail(400, 'Selecione DROP e período válidos.')
      let query = admin.from('financial_contestations').select('id,financial_period_id,drop_name,responsible,period_label,identifiers,observation,identifier_observations,files,status,received_at,created_at,review_note,reviewed_at').neq('status', 'uploading')
      if (exportGroup) query = query.eq('drop_name', drop).eq('financial_period_id', periodId)
      const list = await query.order('created_at', { ascending: exportGroup }).range(Number(offset), Number(offset) + 49)
      if (list.error) return fail(503, ['PGRST204', '42703'].includes(list.error.code)
        ? 'Aplique a migração 20261210130500_contestation_identifier_observations.sql para consultar as observações por Waybill/saca.'
        : 'Lista indisponível.')
      return res.status(200).json({ submissions: list.data, nextOffset: list.data.length === 50 ? Number(offset) + 50 : null })
    }
    const input = req.body ?? {}
    if (!uuid.test(input.id ?? '')) return fail(400, 'Contestação inválida.')
    const found = await admin.from('financial_contestations').select('*').eq('id', input.id).maybeSingle()
    if (found.error || !found.data || found.data.status === 'uploading') return fail(404, 'Contestação não encontrada.')
    const record = found.data
    if (input.mode === 'download') {
      if (!Number.isInteger(input.fileIndex) || !record.files[input.fileIndex]) return fail(400, 'Arquivo inválido.')
      const file = record.files[input.fileIndex]
      const signed = await admin.storage.from(CONTESTATION_BUCKET).createSignedUrl(file.path, 60, { download: evidenceDownloadName(record.drop_name, file.identifier, file.name, record.id, input.fileIndex) })
      if (signed.error || !signed.data?.signedUrl) return fail(503, 'Arquivo indisponível.')
      return res.status(200).json({ url: signed.data.signedUrl })
    }
    if (input.mode !== 'review' || !['reviewed', 'rejected'].includes(input.status) || typeof input.note !== 'string' || input.note.trim().length < 3 || input.note.length > 2000) return fail(400, 'Informe decisão e justificativa.')
    if (record.status !== 'pending') return fail(409, 'Contestação já revisada. Atualize a lista.')
    await verify(admin, record)
    const reviewer = await authorize(admin, req, true)
    const updated = await admin.from('financial_contestations').update({ status: input.status, review_note: input.note.trim(), reviewed_by: reviewer, reviewed_at: new Date().toISOString() }).eq('id', record.id).eq('status', 'pending').select('id').maybeSingle()
    if (updated.error || !updated.data) return fail(409, 'Contestação alterada. Atualize a lista.')
    return res.status(200).json({ status: input.status })
  } catch (error) {
    return res.status(error instanceof IntakeError ? error.status : 500).json({ error: error instanceof IntakeError ? error.message : 'Não foi possível concluir. Guarde o protocolo e tente novamente.' })
  }
}
