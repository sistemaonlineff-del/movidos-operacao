import type { CnabPayment, CnabPixType } from './cnabInter'
import { maisEnviosSmartKey, maisEnviosSummaries, type MaisEnviosClosing } from './maisEnviosClosing'

export const pixTypes = { CPF: '03', CNPJ: '03', 'E-mail': '02', Telefone: '01', 'Chave aleatória': '04' } as const satisfies Record<string, CnabPixType>
type PixType = keyof typeof pixTypes
export type Beneficiary = { key: string; type: PixType | ''; holder: string; document: string }
export type SmartRegistration = { id: string; smart: string; cnpj: string | null }
export type DropPix = { cnpj: string | null; cpf: string | null; pix_key: string | null; pix_holder_name: string | null; pix_key_type: string | null; is_active: boolean | null }
export type CnabRow = { smart: string; cents: number; beneficiary: Beneficiary; source: string }

const blank = (): Beneficiary => ({ key: '', type: '', holder: '', document: '' })
const docNumber = (value: string | null) => /^[\d.\/\s-]+$/.test(value ?? '') ? value!.replace(/\D/g, '') : ''
const smartName = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR').replace(/^LICEN[CÇ]A SMART (.+) 186$/, '$1')
const email = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const phone = /^\+55[1-9]\d{9,10}$/

function validDocument(number: string) {
  if (!/^(?:\d{11}|\d{14})$/.test(number) || /^(\d)\1+$/.test(number)) return false
  if (number.length === 11) {
    const digit = (size: number) => ([...number.slice(0, size)].reduce((sum, char, index) => sum + Number(char) * (size + 1 - index), 0) * 10 % 11) % 10
    return digit(9) === Number(number[9]) && digit(10) === Number(number[10])
  }
  const digit = (size: number) => {
    const remainder = [...number.slice(0, size)].reduce((sum, char, index) => sum + Number(char) * (2 + (size - index - 1) % 8), 0) % 11
    return remainder < 2 ? 0 : 11 - remainder
  }
  return digit(12) === Number(number[12]) && digit(13) === Number(number[13])
}

export function cnabTargets(closing: MaisEnviosClosing, registrations: SmartRegistration[]) {
  return maisEnviosSummaries(closing.rows, closing.period)
    .filter(row => row.direction === '+Envios paga para Smart' && row.resultCents > 0)
    .map(row => {
      const storedId = closing.contacts.find(contact => maisEnviosSmartKey(contact.smart) === maisEnviosSmartKey(row.smart))?.registrationId
      const matches = registrations.filter(reg => storedId ? reg.id === storedId : smartName(reg.smart) === smartName(row.smart))
      const cnpj = matches.length === 1 ? docNumber(matches[0].cnpj) : ''
      return { smart: row.smart, cents: row.resultCents, cnpj: cnpj.length === 14 ? cnpj : '', ambiguous: matches.length > 1 }
    })
}

function canonicalKey(key: string, type: Beneficiary['type']) {
  const value = key.trim()
  if (type === 'CPF' || type === 'CNPJ') return docNumber(value)
  if (type === 'Telefone') return value.replace(/[\s().-]/g, '')
  return value.toLowerCase()
}

function suggestion(drop: DropPix): Beneficiary {
  const key = drop.pix_key?.trim() ?? ''
  const numeric = docNumber(key)
  const type = drop.pix_key_type?.trim()
  const knownCpf = numeric.length === 11 && numeric === docNumber(drop.cpf)
  const knownCnpj = numeric.length === 14 && numeric === docNumber(drop.cnpj)
  const inferred = email.test(key) ? 'E-mail' : uuid.test(key) ? 'Chave aleatória' : phone.test(canonicalKey(key, 'Telefone')) ? 'Telefone' : knownCnpj ? 'CNPJ' : ''
  const resolvedType = type && Object.hasOwn(pixTypes, type) ? type as PixType : type ? '' : inferred
  return { key: canonicalKey(key, resolvedType), type: resolvedType, holder: drop.pix_holder_name?.trim() ?? '',
    document: (resolvedType === 'CPF' && knownCpf || resolvedType === 'CNPJ' && knownCnpj) && validDocument(numeric) ? numeric : '' }
}

export function prepareSmartCnab(targets: ReturnType<typeof cnabTargets>, drops: DropPix[]): CnabRow[] {
  return targets.map(({ smart, cents, cnpj, ambiguous }) => {
    const row = { smart, cents, beneficiary: blank() }
    if (!cnpj) return { ...row, source: ambiguous ? 'Mais de um cadastro Smart encontrado' : 'Smart sem cadastro vinculado com CNPJ' }
    const matches = drops.filter(drop => docNumber(drop.cnpj) === cnpj)
    const active = matches.filter(drop => drop.is_active === true)
    if (!active.length) return { ...row, source: matches.length ? 'Cadastro Drop off desativado' : 'Nenhum Drop off vinculado pelo CNPJ' }
    const records = active.map(suggestion)
    const first = records[0]
    const agrees = records.every(value => value.key === first.key && value.type === first.type && value.document === first.document &&
      value.holder.normalize('NFC').toLocaleUpperCase('pt-BR') === first.holder.normalize('NFC').toLocaleUpperCase('pt-BR'))
    if (!agrees) return { ...row, source: 'Dados Pix divergentes nos cadastros Drop off' }
    return { ...row, beneficiary: first, source: 'Cadastro Drop off (CNPJ da Smart)' }
  })
}

export function beneficiaryIssue({ key, type, holder, document }: Beneficiary) {
  if (!key.trim()) return 'Cadastrar chave Pix'
  if (!type) return 'Confirmar tipo da chave Pix'
  if (!holder.trim()) return 'Informar titular do Pix'
  const id = docNumber(document)
  if (!validDocument(id)) return 'Informar CPF/CNPJ válido do titular do Pix'
  const pix = canonicalKey(key, type)
  const valid = type === 'CPF' ? id.length === 11 && pix === id : type === 'CNPJ' ? id.length === 14 && pix === id :
    type === 'E-mail' ? pix.length <= 77 && email.test(pix) : type === 'Telefone' ? phone.test(pix) : uuid.test(pix)
  return valid ? '' : 'Conferir a chave Pix, o tipo e o documento do titular'
}

export function smartCnabPayments(rows: CnabRow[], date: string): CnabPayment[] {
  const parsed = new Date(`${date}T12:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
    throw new Error('Informe uma data de pagamento válida.')
  if (!rows.length || rows.some(row => !Number.isSafeInteger(row.cents) || row.cents <= 0 || beneficiaryIssue(row.beneficiary)))
    throw new Error('Resolva todas as pendências antes de gerar o lote completo.')
  return rows.map(({ smart, cents, beneficiary }) => ({
    drop: smart, responsible: '', value: cents / 100, paymentDate: date,
    document: docNumber(beneficiary.document), pixHolderName: beneficiary.holder.trim(),
    pix: canonicalKey(beneficiary.key, beneficiary.type), pixType: beneficiary.type ? pixTypes[beneficiary.type] : undefined,
  }))
}
