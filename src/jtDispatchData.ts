export type DispatchField = 'received' | 'sacks' | 'damaged' | 'sortingErrors' | 'dispatched' | 'loose' | 'notArrived' | 'backlog' | 'drivers'

export const dispatchFields: { key: DispatchField; label: string }[] = [
  { key: 'received', label: 'Recebimento JMS' },
  { key: 'sacks', label: 'Quantidade de sacas' },
  { key: 'dispatched', label: 'Expedição JMS' },
  { key: 'loose', label: 'Volume avulso' },
  { key: 'notArrived', label: 'Não chegados' },
  { key: 'damaged', label: 'Avarias' },
  { key: 'sortingErrors', label: 'Erros de triagem' },
  { key: 'drivers', label: 'Quantidade de motoristas' },
  { key: 'backlog', label: 'Backlog' },
]

export type DispatchInput = {
  base: string
  id: string
  day: string
  arrival: string
  status: string
  floorNote: string
  numbers: Record<DispatchField, string>
}

export type DispatchReport = Omit<DispatchInput, 'numbers'> & { numbers: Record<DispatchField, number>; totalDispatched: number }
type DispatchDraft = { input: DispatchInput; arrivalPhoto: File | null; floorPhoto: File | null }

function dispatchDraft(key: string, draft?: DispatchDraft): Promise<DispatchDraft | undefined> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('movidos-jt-dispatch', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('drafts')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const database = open.result
      const tx = database.transaction('drafts', draft ? 'readwrite' : 'readonly')
      const store = tx.objectStore('drafts')
      const request = draft ? store.put(draft, key) : store.get(key)
      tx.oncomplete = () => { database.close(); resolve(draft ? undefined : request.result) }
      tx.onabort = () => { database.close(); reject(tx.error) }
    }
  })
}
export const loadDispatchDraft = (key: string) => dispatchDraft(key)
export const saveDispatchDraft = (key: string, draft: DispatchDraft) => dispatchDraft(key, draft)

export function validateDispatch(input: DispatchInput): DispatchReport {
  const id = input.id.trim()
  const base = input.base.trim(), floorNote = input.floorNote.trim()
  if (!id || id.length > 60 || /[\u0000-\u001f\u007f]/.test(id)) throw new Error('Informe um ID de até 60 caracteres, sem quebras de linha.')
  if (!base || base.length > 60 || /[\u0000-\u001f\u007f]/.test(base)) throw new Error('Informe uma base de até 60 caracteres, sem quebras de linha.')
  if (floorNote.length > 160 || /[\u0000-\u001f\u007f]/.test(floorNote)) throw new Error('A observação do piso deve ter até 160 caracteres, sem quebras de linha.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.day) || Number.isNaN(Date.parse(`${input.day}T12:00:00Z`))
    || new Date(`${input.day}T12:00:00Z`).toISOString().slice(0, 10) !== input.day)
    throw new Error('Informe uma data válida.')
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.arrival)) throw new Error('Informe o horário de chegada do caminhão.')
  if (!['Concluído', 'Parcial', 'Pendente'].includes(input.status)) throw new Error('Selecione um status válido.')
  const numbers = {} as Record<DispatchField, number>
  for (const { key, label } of dispatchFields) {
    const raw = input.numbers[key]?.trim()
    if (!/^\d{1,8}$/.test(raw ?? '') || Number(raw) > 99999999) throw new Error(`Informe ${label} como inteiro não negativo (use 0 quando não houver).`)
    numbers[key] = Number(raw)
  }
  return { base, id, day: input.day, arrival: input.arrival, status: input.status, floorNote, numbers, totalDispatched: numbers.dispatched }
}

export async function validateDispatchPhoto(file: File | null, label: string): Promise<File> {
  if (!file || !file.size || file.size > 10 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw new Error(`Selecione ${label} em JPEG, PNG ou WebP, de até 10 MB.`)
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const isPng = file.type === 'image/png' && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)
  const isJpeg = file.type === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
  const isWebp = file.type === 'image/webp' && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
  if (!isPng && !isJpeg && !isWebp) throw new Error(`${label}: o conteúdo não corresponde ao formato informado.`)
  return file
}
