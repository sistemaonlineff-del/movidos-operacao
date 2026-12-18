import type { VercelRequest, VercelResponse } from '@vercel/node'
import { hasScreenGrant, isAccessOwner } from '../src/screenPermissions.js'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import { CONTESTATION_BUCKET, evidenceDownloadName, evidenceFormat, evidenceMatches, isContestationPartner, validateContestation } from '../src/contestationShared.js'
export { evidenceMatches, validateContestation } from '../src/contestationShared.js'

class IntakeError extends Error { constructor(public status: number, message: string) { super(message) } }
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const fail = (status: number, message: string): never => { throw new IntakeError(status, message) }

async function authorize(admin: SupabaseClient, req: VercelRequest) {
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

const migrationError = 'Aplique a migração 20261218130000_contestation_partner_periods.sql.'
const closed = () => fail(410, 'Este período não está mais aberto para contestações. Atualize o link.')

async function openPeriods(admin: SupabaseClient) {
  const configured = await admin.from('financial_contestation_open_periods').select('partner,period_id')
  if (configured.error) return fail(503, migrationError)
  if (!configured.data.length) return []
  const periods = await admin.from('financial_contestation_period_catalog').select('id,label,partner').eq('eligible', true).in('id', configured.data.map(entry => entry.period_id))
  if (periods.error) return fail(503, migrationError)
  return periods.data.filter(period => configured.data.some(entry => entry.partner === period.partner && entry.period_id === period.id))
}

async function readCatalog(admin: SupabaseClient, catalog: 'eligible' | 'history') {
  const rows = []
  for (let offset = 0; ; offset += 1000) {
    const query = catalog === 'eligible'
      ? admin.from('financial_contestation_period_catalog').select('id,label,partner').eq('eligible', true).order('label').order('id')
      : admin.from('financial_contestation_history_periods').select('label').order('label')
    const page = await query.range(offset, offset + 999)
    if (page.error) return fail(503, migrationError)
    rows.push(...page.data)
    if (page.data.length < 1000) return rows
  }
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
  if (!isContestationPartner(input.partner)) return fail(400, 'Selecione um parceiro válido.')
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
  if (record && record.partner !== input.partner) return fail(409, 'Protocolo já usado com outro parceiro.')
  if (record && record.status !== 'uploading') return { status: record.status, protocol: record.id, uploads: [] }
  const period = (await openPeriods(admin)).find(period => period.id === fields.periodId && period.partner === input.partner)
  if (!period) return closed()
  if (!record) {
    const files = fields.files.map(file => ({ ...file, path: `intake/${input.clientId}/${randomUUID()}.${evidenceFormat(file.name, file.type)!.extension}` }))
    const inserted = await admin.from('financial_contestations').insert({
      id: input.clientId, content_hash: contentHash,
      ...(period.partner === 'jt' ? { jt_financial_period_id: period.id } : { financial_period_id: period.id }),
      period_label: period.label, partner: period.partner,
      drop_name: fields.dropName, responsible: fields.responsible, identifiers: fields.identifiers, observation: fields.observation, files,
      ...(fields.identifierObservations ? { identifier_observations: fields.identifierObservations } : {}),
    }).select('*').single()
    if (inserted.error) {
      if (inserted.error.message === 'CONTESTATION_PERIOD_CLOSED') return closed()
      if (['PGRST204', '42703'].includes(inserted.error.code)) return fail(503, 'Confira as migrações de observações da contestação, incluindo 20261210130500_contestation_identifier_observations.sql.')
      return fail(inserted.error.code === '23505' ? 409 : 503, inserted.error.code === '23505'
        ? 'Envio iniciado em paralelo. Repita com o mesmo protocolo.'
        : 'Não foi possível iniciar a contestação. Tente novamente.')
    }
    record = inserted.data
  }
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
      if (req.query.partner !== undefined && !isContestationPartner(req.query.partner)) return fail(400, 'Parceiro inválido.')
      const periods = (await openPeriods(admin)).filter(period => req.query.partner === undefined || period.partner === req.query.partner)
      return res.status(200).json({ periods })
    }
    if (req.method === 'POST' && req.body?.mode === 'reserve') return res.status(200).json(await reserve(admin, req, key))
    if (req.method === 'POST' && req.body?.mode === 'finalize') {
      if (!uuid.test(req.body.clientId ?? '') || !/^[a-f0-9]{64}$/.test(req.body.contentHash ?? '')) return fail(400, 'Protocolo inválido.')
      const result = await admin.from('financial_contestations').select('*').eq('id', req.body.clientId).maybeSingle()
      if (result.error || !result.data || result.data.content_hash !== req.body.contentHash) return fail(409, 'Envio não encontrado ou dados divergentes.')
      const record = result.data
      if (record.status !== 'uploading') return res.status(200).json({ status: record.status, protocol: record.id })
      if (!(await openPeriods(admin)).some(period => period.id === (record.jt_financial_period_id ?? record.financial_period_id) && period.partner === record.partner)) return closed()
      await verify(admin, record)
      const finished = await admin.from('financial_contestations').update({ status: 'pending', received_at: new Date().toISOString() }).eq('id', record.id).eq('status', 'uploading').select('id').maybeSingle()
      if (finished.error?.message === 'CONTESTATION_PERIOD_CLOSED') return closed()
      if (finished.error || !finished.data) return fail(409, 'Confirmação concorrente; atualize e tente novamente.')
      return res.status(200).json({ status: 'pending', protocol: record.id })
    }
    const reviewer = await authorize(admin, req)
    if (req.method === 'GET' && req.query.admin === 'periods') {
      const [eligible, history, open] = await Promise.all([
        readCatalog(admin, 'eligible'),
        readCatalog(admin, 'history'),
        openPeriods(admin),
      ])
      return res.status(200).json({ eligible, history: history.map(row => row.label), open })
    }
    if (req.method === 'GET') {
      const offset = String(req.query.offset ?? '0')
      if (!/^\d{1,7}$/.test(offset)) return fail(400, 'Página inválida.')
      const exportGroup = req.query.export === '1'
      const drop = req.query.drop
      const { periodId, periodLabel, partner } = req.query
      if ((periodId !== undefined && (typeof periodId !== 'string' || !uuid.test(periodId))) ||
          (periodLabel !== undefined && (typeof periodLabel !== 'string' || !periodLabel.trim() || periodLabel.length > 300)) ||
          (drop !== undefined && (typeof drop !== 'string' || !drop.trim() || drop.length > 160)) ||
          (partner !== undefined && !isContestationPartner(partner)) ||
          (exportGroup && !periodId && !periodLabel)) return fail(400, 'Selecione filtros e período válidos.')
      let query = admin.from('financial_contestations').select('id,financial_period_id,jt_financial_period_id,partner,drop_name,responsible,period_label,identifiers,observation,identifier_observations,files,status,received_at,created_at,review_note,reviewed_at').neq('status', 'uploading')
      if (periodId) query = query.or(`financial_period_id.eq.${periodId},jt_financial_period_id.eq.${periodId}`)
      if (periodLabel) query = query.eq('period_label', periodLabel)
      if (partner) query = query.eq('partner', partner)
      if (drop) query = query.eq('drop_name', drop)
      const list = await query.order('created_at', { ascending: exportGroup }).order('id', { ascending: exportGroup }).range(Number(offset), Number(offset) + 49)
      if (list.error) return fail(503, ['PGRST204', '42703'].includes(list.error.code)
        ? 'Aplique a migração 20261210130500_contestation_identifier_observations.sql para consultar as observações por Waybill/saca.'
        : 'Lista indisponível.')
      const submissions = list.data.map(({ jt_financial_period_id, files, ...row }) => ({
        ...row,
        financial_period_id: jt_financial_period_id ?? row.financial_period_id,
        files: files.map(({ path, ...file }: { path?: string }) => file),
      }))
      return res.status(200).json({ submissions, nextOffset: list.data.length === 50 ? Number(offset) + 50 : null })
    }
    const input = req.body ?? {}
    if (input.mode === 'set-period') {
      if (!isContestationPartner(input.partner) || (input.periodId !== null && (typeof input.periodId !== 'string' || !uuid.test(input.periodId)))) return fail(400, 'Selecione parceiro e período válidos.')
      if (input.periodId !== null) {
        const period = await admin.from('financial_contestation_period_catalog').select('id').eq('id', input.periodId).eq('partner', input.partner).eq('eligible', true).maybeSingle()
        if (period.error) return fail(503, migrationError)
        if (!period.data) return fail(400, 'Período indisponível para este parceiro.')
      }
      const result = input.periodId === null
        ? await admin.from('financial_contestation_open_periods').delete().eq('partner', input.partner)
        : await admin.from('financial_contestation_open_periods').upsert({ partner: input.partner, period_id: input.periodId })
      if (result.error) return fail(503, 'Não foi possível atualizar o período de recebimento.')
      return res.status(200).json({ ok: true })
    }
    if (!uuid.test(input.id ?? '')) return fail(400, 'Contestação inválida.')
    const found = await admin.from('financial_contestations').select('*').eq('id', input.id).maybeSingle()
    if (found.error || !found.data || found.data.status === 'uploading') return fail(404, 'Contestação não encontrada.')
    const record = found.data
    if (input.mode === 'download' || input.mode === 'preview') {
      if (!Number.isInteger(input.fileIndex) || !record.files[input.fileIndex]) return fail(400, 'Arquivo inválido.')
      const file = record.files[input.fileIndex]
      if (input.mode === 'preview' && !evidenceFormat(file.name, file.type)?.mime.startsWith('video/')) return fail(400, 'Prévia disponível somente para vídeos.')
      const signed = await admin.storage.from(CONTESTATION_BUCKET).createSignedUrl(file.path, 60, { download: evidenceDownloadName(record.drop_name, file.identifier, file.name, record.id, input.fileIndex) })
      if (signed.error || !signed.data?.signedUrl) return fail(503, 'Arquivo indisponível.')
      return res.status(200).json({ url: signed.data.signedUrl })
    }
    if (input.mode !== 'review' || !['reviewed', 'rejected'].includes(input.status) || typeof input.note !== 'string' || input.note.trim().length < 3 || input.note.length > 2000) return fail(400, 'Informe decisão e justificativa.')
    if (record.status !== 'pending') return fail(409, 'Contestação já revisada. Atualize a lista.')
    await verify(admin, record)
    const updated = await admin.from('financial_contestations').update({ status: input.status, review_note: input.note.trim(), reviewed_by: reviewer, reviewed_at: new Date().toISOString() }).eq('id', record.id).eq('status', 'pending').select('id').maybeSingle()
    if (updated.error || !updated.data) return fail(409, 'Contestação alterada. Atualize a lista.')
    return res.status(200).json({ status: input.status })
  } catch (error) {
    return res.status(error instanceof IntakeError ? error.status : 500).json({ error: error instanceof IntakeError ? error.message : 'Não foi possível concluir. Guarde o protocolo e tente novamente.' })
  }
}
