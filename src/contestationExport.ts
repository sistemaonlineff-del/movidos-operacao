import { evidenceDownloadName, type IdentifierObservation } from './contestationShared'

export type ExportContestation = {
  id: string; financial_period_id: string; drop_name: string; responsible: string; period_label: string
  identifiers: string[]; observation: string; status: string; created_at: string
  identifier_observations?: IdentifierObservation[]
  files: { name: string; size: number; digest: string; identifier?: string }[]
}

const cell = (value: string) => {
  const safe = /^\s*[=+\-@]/.test(value) ? `'${value}` : value
  return `"${safe.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`
}

export function contestationCsv(records: ExportContestation[]) {
  const header = ['DROP', 'Responsável', 'Período', 'Waybill ou saca', 'Observações gerais', 'Observações do Waybill/saca', 'Arquivo no ZIP', 'Protocolo', 'Enviado em', 'Situação']
  const rows = records.flatMap(record => {
    const mapped = record.identifiers.flatMap(identifier => {
      const files = record.files.map((file, index) => ({ file, index })).filter(entry => entry.file.identifier === identifier)
      const observation = record.identifier_observations?.find(entry => entry.identifier === identifier)?.observation ?? ''
      return (files.length ? files : [null]).map(entry => [
        record.drop_name, record.responsible, record.period_label, identifier, record.observation, observation,
        entry ? evidenceDownloadName(record.drop_name, identifier, entry.file.name, record.id, entry.index) : '',
        record.id, record.created_at, record.status,
      ])
    })
    const unmapped = record.files.map((file, index) => ({ file, index })).filter(entry => !record.identifiers.includes(entry.file.identifier ?? '')).map(({ file, index }) => [
      record.drop_name, record.responsible, record.period_label, file.identifier || 'Código não informado', record.observation, '',
      evidenceDownloadName(record.drop_name, file.identifier, file.name, record.id, index), record.id, record.created_at, record.status,
    ])
    return [...mapped, ...unmapped]
  })
  return '\uFEFF' + [header, ...rows].map(row => row.map(cell).join(';')).join('\r\n') + '\r\n'
}
