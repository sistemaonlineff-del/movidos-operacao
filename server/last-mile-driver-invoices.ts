import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createHash, randomBytes } from 'node:crypto'
import { accessVersion, isAccessOwner } from '../src/screenPermissions.js'

const screen = '/last-mile-varzea/notas-fiscais'
const bucket = 'financial-invoices'
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const period = /^20[0-9]{2}-(0[1-9]|1[0-2])-[12]$/
const isUuid = (value: unknown): value is string => typeof value === 'string' && uuid.test(value)
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const filePath = (request: string, id: string, type: string) =>
  `last-mile/${request}/${id}.${type === 'application/pdf' ? 'pdf' : 'xml'}`
class IntakeError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}
type ValidateFile = (body: Record<string, unknown>) => { content: Buffer; filename: string; type: string; digest: string }

async function authorize(admin: SupabaseClient, req: VercelRequest) {
  const token = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization ?? ''))?.[1]
  if (!token) throw new IntakeError(401, 'Entre novamente no sistema.')
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) throw new IntakeError(401, 'Sessão inválida.')
  const profile = await admin.from('user_profiles').select('role,is_active').eq('id', data.user.id).maybeSingle()
  if (profile.error || profile.data?.is_active !== true) throw new IntakeError(403, 'Usuário sem acesso.')
  if (!(profile.data.role === 'admin' && isAccessOwner(data.user.email))) {
    const grants = await admin.from('user_module_permissions').select('screen_access,screen_access_version').eq('user_id', data.user.id).maybeSingle()
    const { screen_access, screen_access_version } = grants.data ?? {}
    if (grants.error || screen_access_version !== accessVersion || screen_access?.[screen] !== true) {
      throw new IntakeError(403, 'Sem permissão para Notas Fiscais de Motoristas.')
    }
  }
  return data.user.id
}

async function publicScope(admin: SupabaseClient, tokenHash: string) {
  const scope = await admin.from('last_mile_invoice_requests')
    .select('id,driver_name,period_key,expires_at,last_mile_invoice_receipts(file_name,received_at),drops!inner(registration_type)')
    .eq('token_hash', tokenHash).is('revoked_at', null).gt('expires_at', new Date().toISOString())
    .eq('drops.registration_type', 'last_mile').not('last_mile_invoice_receipts.received_at', 'is', null).maybeSingle()
  if (scope.error) throw new IntakeError(503, 'Não foi possível conferir o link.')
  if (!scope.data) throw new IntakeError(410, 'Link indisponível, expirado ou revogado. Solicite um novo ao financeiro.')
  return scope.data
}

async function upload(admin: SupabaseClient, tokenHash: string, body: Record<string, unknown>, validateFile: ValidateFile) {
  let file: ReturnType<ValidateFile>
  try {
    if (typeof body.fileName !== 'string' || body.fileName.length > 255) throw new Error()
    const name = body.fileName.replace(/[\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_').trim()
    file = validateFile({ fileName: name, content: body.content })
  } catch (error) {
    const message = error instanceof Error && 'status' in error && error.status === 400 ? error.message : 'Envie um PDF ou XML de nota fiscal válido, de até 3 MB.'
    throw new IntakeError(400, message)
  }
  const { data: reserved, error } = await admin.rpc('reserve_last_mile_invoice', {
    p_hash: tokenHash, p_digest: file.digest, p_name: file.filename, p_type: file.type, p_size: file.content.length,
  }).maybeSingle<{ id: string; request_id: string; content_type: string; received_at: string | null }>()
  if (error) throw new IntakeError(503, 'Não foi possível reservar o recebimento.')
  if (!reserved) throw new IntakeError(409, 'Link indisponível ou limite de 20 arquivos atingido para esta quinzena.')
  if (reserved.received_at) return { status: 'received', duplicate: true }

  const path = filePath(reserved.request_id, reserved.id, reserved.content_type)
  const storage = admin.storage.from(bucket)
  const stored = await storage.upload(path, file.content, { upsert: false, contentType: reserved.content_type })
  if (stored.error) {
    const existing = await storage.download(path)
    if (existing.error || !existing.data || hash(Buffer.from(await existing.data.arrayBuffer())) !== file.digest) {
      throw new IntakeError(503, 'Arquivo não confirmado. Tente novamente com o mesmo arquivo.')
    }
  }
  const finished = await admin.rpc('finish_last_mile_invoice', { p_hash: tokenHash, p_file: reserved.id })
  if (finished.error) throw new IntakeError(503, 'Recebimento não confirmado. Tente novamente com o mesmo arquivo.')
  if (finished.data !== true) throw new IntakeError(410, 'O link deixou de ser válido antes da confirmação.')
  return { status: 'received', duplicate: false }
}

export default async function lastMileDriverInvoices(req: VercelRequest, res: VercelResponse, validateFile: ValidateFile) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' })
  try {
    const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) throw new IntakeError(503, 'Serviço de notas fiscais não configurado.')
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    const input = req.body ?? {}
    const token = req.headers['x-driver-invoice-token']
    if (token !== undefined) {
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw new IntakeError(404, 'Link inválido.')
      const tokenHash = hash(token)
      if (req.method === 'POST' && input.mode !== 'upload') throw new IntakeError(400, 'Solicitação inválida.')
      const scope = await publicScope(admin, tokenHash)
      if (req.method === 'POST') return res.status(200).json(await upload(admin, tokenHash, input, validateFile))
      return res.status(200).json({
        driver: scope.driver_name, period: scope.period_key, expiresAt: scope.expires_at, files: scope.last_mile_invoice_receipts,
      })
    }

    const userId = await authorize(admin, req)
    if (req.method === 'GET') {
      const selected = req.query?.period
      if (typeof selected !== 'string' || !period.test(selected)) throw new IntakeError(400, 'Selecione uma quinzena válida.')
      const drivers: { id: string; name: string }[] = []
      const requests: unknown[] = []
      for (let offset = 0; ; offset += 500) {
        const result = await admin.from('drops').select('id,name').eq('registration_type', 'last_mile')
          .order('name').order('id').range(offset, offset + 499)
        if (result.error) throw new IntakeError(503, 'Não foi possível consultar os motoristas.')
        drivers.push(...result.data)
        if (result.data.length < 500) break
      }
      for (let offset = 0; ; offset += 500) {
        const result = await admin.from('last_mile_invoice_requests')
          .select('id,driver_name,expires_at,revoked_at,last_mile_invoice_receipts(id,file_name,received_at)')
          .eq('period_key', selected).not('last_mile_invoice_receipts.received_at', 'is', null)
          .order('driver_name').order('id').range(offset, offset + 499)
        if (result.error) throw new IntakeError(503, 'Não foi possível consultar os recebimentos da quinzena.')
        requests.push(...result.data)
        if (result.data.length < 500) break
      }
      return res.status(200).json({ drivers, requests })
    }
    if (input.mode === 'create' && isUuid(input.driverId) && typeof input.period === 'string' && period.test(input.period)
      && Number.isInteger(input.days) && input.days >= 1 && input.days <= 30) {
      const token = randomBytes(32).toString('hex')
      const result = await admin.rpc('issue_last_mile_invoice_link', {
        p_driver: input.driverId, p_period: input.period, p_hash: hash(token), p_days: input.days, p_issuer: userId,
      })
      if (result.error) throw new IntakeError(503, 'Não foi possível criar o link.')
      if (!result.data) throw new IntakeError(409, 'Já existe um link válido para este motorista e quinzena, ou o cadastro não está disponível.')
      return res.status(201).json({ token })
    }
    if (input.mode === 'revoke' && isUuid(input.requestId) && typeof input.expiresAt === 'string' && Number.isFinite(Date.parse(input.expiresAt))) {
      const result = await admin.from('last_mile_invoice_requests').update({ revoked_at: new Date().toISOString() })
        .eq('id', input.requestId).eq('expires_at', input.expiresAt).is('revoked_at', null).select('id').maybeSingle()
      if (result.error) throw new IntakeError(503, 'Não foi possível revogar o link.')
      if (!result.data) throw new IntakeError(409, 'O link já foi revogado ou substituído. Atualize a lista.')
      return res.status(200).json({ status: 'revoked' })
    }
    if (input.mode === 'download' && isUuid(input.fileId)) {
      const file = await admin.from('last_mile_invoice_receipts').select('id,request_id,file_name,content_type')
        .eq('id', input.fileId).not('received_at', 'is', null).maybeSingle()
      if (file.error) throw new IntakeError(503, 'Não foi possível localizar o arquivo.')
      if (!file.data) throw new IntakeError(404, 'Recebimento não encontrado.')
      const { id, request_id, file_name, content_type } = file.data
      const signed = await admin.storage.from(bucket).createSignedUrl(filePath(request_id, id, content_type), 60, { download: file_name })
      if (signed.error || !signed.data?.signedUrl) throw new IntakeError(503, 'Não foi possível baixar o arquivo.')
      return res.status(200).json({ url: signed.data.signedUrl })
    }
    throw new IntakeError(400, 'Solicitação inválida.')
  } catch (error) {
    if (error instanceof IntakeError) return res.status(error.status).json({ error: error.message })
    return res.status(503).json({ error: 'Serviço de notas fiscais indisponível.' })
  }
}
