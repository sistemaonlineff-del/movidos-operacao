export const CONTESTATION_BUCKET = 'financial-contestations'
export const MAX_EVIDENCE_BYTES = 25 * 1024 * 1024
export const MAX_VIDEO_EVIDENCE_BYTES = 50 * 1024 * 1024
export const evidenceSizeLimit = (type: string) => type.startsWith('video/') ? MAX_VIDEO_EVIDENCE_BYTES : MAX_EVIDENCE_BYTES
export const MAX_EVIDENCE_FILES = 10
export const CONTESTATION_PARTNERS = { jt: 'J&T', imile: 'iMile' } as const
export type ContestationPartner = keyof typeof CONTESTATION_PARTNERS
export const isContestationPartner = (value: unknown): value is ContestationPartner => value === 'jt' || value === 'imile'

const formats: Record<string, { extension: string; mime: string }> = {
  jpg: { extension: 'jpg', mime: 'image/jpeg' },
  jpeg: { extension: 'jpg', mime: 'image/jpeg' },
  png: { extension: 'png', mime: 'image/png' },
  webp: { extension: 'webp', mime: 'image/webp' },
  pdf: { extension: 'pdf', mime: 'application/pdf' },
  mp4: { extension: 'mp4', mime: 'video/mp4' },
  mov: { extension: 'mov', mime: 'video/quicktime' },
  webm: { extension: 'webm', mime: 'video/webm' },
}

export function evidenceFormat(name: string, type: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()
  const format = extension && formats[extension]
  return format && format.mime === type ? format : null
}
export function evidenceType(name: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()
  return extension && formats[extension]?.mime || ''
}

export function evidenceMatches(content: Uint8Array, type: string) {
  const bytes = Buffer.from(content)
  if (type === 'image/jpeg') return bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) && bytes.subarray(-2).equals(Buffer.from([0xff, 0xd9]))
  if (type === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (type === 'image/webp') return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  if (type === 'application/pdf') return bytes.toString('ascii', 0, 5) === '%PDF-' && bytes.subarray(-1024).includes(Buffer.from('%%EOF'))
  if (type === 'video/mp4' || type === 'video/quicktime') return bytes.toString('ascii', 4, 8) === 'ftyp' && (type === 'video/mp4' ? !bytes.toString('ascii', 8, 12).startsWith('qt') : bytes.toString('ascii', 8, 12) === 'qt  ')
  if (type === 'video/webm') return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && bytes.includes(Buffer.from('webm'))
  return false
}

export type EvidenceManifest = { name: string; type: string; size: number; digest: string; identifier: string }
export type IdentifierObservation = { identifier: string; observation: string }
const safeName = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[_\.]+|[_\.]+$/g, '').slice(0, 70) || 'sem_nome'
export const safeContestationName = safeName
export function evidenceDownloadName(drop: string, identifier: string | undefined, name: string, protocol: string, index: number) {
  const extension = evidenceFormat(name, evidenceType(name))?.extension
  if (!extension) throw new Error('Formato de evidência inválido.')
  return `${safeName(drop)}_${safeName(identifier || 'sem_codigo')}_${protocol.slice(0, 8)}_${index + 1}_${safeName(name.replace(/\.[^.]+$/, ''))}.${extension}`
}

export function validateContestation(input: Record<string, unknown>) {
  const dropName = typeof input.dropName === 'string' ? input.dropName.trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR') : ''
  const responsible = typeof input.responsible === 'string' ? input.responsible.trim() : ''
  if (input.observation !== undefined && typeof input.observation !== 'string') throw new Error('Observações inválidas.')
  const observation = typeof input.observation === 'string' ? input.observation.trim() : ''
  const periodId = input.periodId
  const rawIds = input.identifiers
  if (!dropName || dropName.length > 160 || !responsible || responsible.length > 160 ||
    typeof periodId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(periodId) ||
    !Array.isArray(rawIds) || !rawIds.length || rawIds.length > 100 ||
    observation.length > 2000) throw new Error('Preencha DROP, responsável, fechamento e até 100 identificadores; observações devem ter até 2000 caracteres.')
  const identifiers = rawIds.map(value => typeof value === 'string' ? value.trim() : '')
  if (identifiers.some(value => !value || value.length > 120 || /[\x00-\x1f]/.test(value)) ||
    new Set(identifiers.map(value => value.toLocaleUpperCase('pt-BR'))).size !== identifiers.length) throw new Error('Informe Waybills/sacas distintos e válidos.')
  if (!Array.isArray(input.files) || input.files.length > MAX_EVIDENCE_FILES) throw new Error(`Selecione até ${MAX_EVIDENCE_FILES} arquivos.`)
  const files: EvidenceManifest[] = input.files.map((file: EvidenceManifest) => {
    if (!file || typeof file.name !== 'string' || file.name.length > 150 || /[\x00-\x1f/\\]/.test(file.name) ||
      typeof file.type !== 'string' || !evidenceFormat(file.name, file.type) ||
      !Number.isInteger(file.size) || file.size < 1 || file.size > evidenceSizeLimit(file.type) ||
      typeof file.digest !== 'string' || !/^[a-f0-9]{64}$/.test(file.digest) ||
      typeof file.identifier !== 'string' || !identifiers.includes(file.identifier))
      throw new Error('Cada arquivo precisa indicar um Waybill ou saca informado; confira formato e tamanho (até 50 MB para vídeos e 25 MB para fotos ou PDF).')
    return { name: file.name, type: file.type, size: file.size, digest: file.digest, identifier: file.identifier }
  })
  const identifierObservations: IdentifierObservation[] = []
  if (input.identifierObservations !== undefined) {
    if (!Array.isArray(input.identifierObservations) || input.identifierObservations.length > identifiers.length)
      throw new Error('Informe no máximo uma observação por Waybill ou saca.')
    const seen = new Set<string>()
    for (const entry of input.identifierObservations) {
      if (!entry || typeof entry !== 'object' || typeof entry.identifier !== 'string' || !identifiers.includes(entry.identifier) ||
        typeof entry.observation !== 'string' || entry.observation.trim().length > 2000 || seen.has(entry.identifier))
        throw new Error('Cada observação deve pertencer a um Waybill ou saca informado, sem repetição e com até 2000 caracteres.')
      seen.add(entry.identifier)
      const observation = entry.observation.trim()
      if (observation) identifierObservations.push({ identifier: entry.identifier, observation })
    }
  }
  return { dropName, responsible, periodId, identifiers, observation, files, ...(identifierObservations.length ? { identifierObservations } : {}) }
}
