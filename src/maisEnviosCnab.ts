import type { SupabaseClient } from '@supabase/supabase-js'
import type { CnabPayment, CnabPixType } from './cnabInter.js'
import { maisEnviosSmartKey, maisEnviosSummaries, type MaisEnviosClosing } from './maisEnviosClosing.js'

export const pixTypes = { CPF: '03', CNPJ: '03', 'E-mail': '02', Telefone: '01', 'Chave aleatória': '04' } as const satisfies Record<string, CnabPixType>
type PixType = keyof typeof pixTypes
export type Beneficiary = { key: string; type: PixType | ''; holder: string; document: string }
export type SmartPix = { pix_key: string; pix_key_type: string; pix_holder_name: string; pix_holder_document: string }
export type SmartRegistration = { id: string; smart: string; cnpj: string | null; responsavel?: string } & Partial<SmartPix>
export type SmartCnabLink = { smart_key: string; registration_id: string }
export type DropPix = { cnpj: string | null; cpf: string | null; pix_key: string | null; pix_holder_name: string | null; pix_key_type: string | null; is_active: boolean | null }
export type CnabRow = { smart: string; cents: number; beneficiary: Beneficiary; source: string; companyDocument: string; registrationId?: string; registrationName?: string; linkRegistrationId?: string }

const blank = (): Beneficiary => ({ key: '', type: '', holder: '', document: '' })
const docNumber = (value: string | null) => /^[\d.\/\s-]+$/.test(value ?? '') ? value!.replace(/\D/g, '') : ''
const smartName = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR').replace(/^LICEN[CÇ]A SMART (.+) 186$/, '$1')
const email = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const phone = /^\+55[1-9]\d{9,10}$/
const phoneDigits = (value: string) => value.replace(/[\s().-]/g, '')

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

export function cnabTargets(closing: MaisEnviosClosing, registrations: SmartRegistration[], links: SmartCnabLink[] = []) {
  return maisEnviosSummaries(closing.rows, closing.period, closing.quantity_adjustments)
    .filter(row => row.direction === '+Envios paga para Smart' && row.resultCents > 0)
    .map(row => {
      const link = links.find(item => item.smart_key === maisEnviosSmartKey(row.smart))
      const storedId = link?.registration_id ?? closing.contacts.find(contact => maisEnviosSmartKey(contact.smart) === maisEnviosSmartKey(row.smart))?.registrationId
      const matches = registrations.filter(reg => storedId ? reg.id === storedId : smartName(reg.smart) === smartName(row.smart))
      const registration = matches.length === 1 ? matches[0] : undefined
      const cnpj = docNumber(registration?.cnpj ?? null)
      return { smart: row.smart, cents: row.resultCents, cnpj: cnpj.length === 14 ? cnpj : '', ambiguous: matches.length > 1, registration, linkRegistrationId: link?.registration_id }
    })
}

function canonicalKey(key: string, type: Beneficiary['type']) {
  const value = key.trim()
  if (type === 'CPF' || type === 'CNPJ') return docNumber(value)
  if (type === 'Telefone') {
    const number = phoneDigits(value)
    return /^[1-9]\d{9,10}$/.test(number) ? `+55${number}` : /^55[1-9]\d{9,10}$/.test(number) ? `+${number}` : number
  }
  return value.toLowerCase()
}

function readSmartPix(row?: Partial<SmartPix>): Beneficiary | undefined {
  const { pix_key: key = '', pix_key_type: rawType = '', pix_holder_name: holder = '', pix_holder_document: document = '' } = row ?? {}
  if (!key.trim() && !rawType.trim() && !holder.trim() && !document.trim()) return undefined
  const type = Object.keys(pixTypes).find((option): option is PixType => option === rawType.trim()) ?? ''
  return { key: key.trim(), type, holder: holder.trim(), document: document.trim() }
}

export function smartPixPayload(row: SmartPix): SmartPix {
  const pix = readSmartPix(row)
  if (!pix) return { pix_key: '', pix_key_type: '', pix_holder_name: '', pix_holder_document: '' }
  const issue = beneficiaryIssue(pix)
  if (issue) throw new Error(`Pix da Smart: ${issue}.`)
  return { pix_key: canonicalKey(pix.key, pix.type), pix_key_type: pix.type, pix_holder_name: pix.holder, pix_holder_document: docNumber(pix.document) }
}

export function companySmartPix(row: { smart: string; cnpj: string | null } & Partial<SmartPix>) {
  const key = row.pix_key?.trim() ?? ''
  const empty: SmartPix = { pix_key: '', pix_key_type: '', pix_holder_name: '', pix_holder_document: '' }
  let issue: { field: 'pix_key'; message: string } | undefined
  if (!key) return { values: empty, issue, bankIssue: '' }
  const digits = docNumber(key)
  const formattedCpf = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(key)
  const explicitPhone = row.pix_key_type === 'Telefone' || /^[+(]/.test(key)
  const type: Beneficiary['type'] = email.test(key) ? 'E-mail' : uuid.test(key) ? 'Chave aleatória' :
    digits.length === 14 ? 'CNPJ' : formattedCpf || (!explicitPhone && validDocument(digits) && digits.length === 11) ? 'CPF' :
    phone.test(canonicalKey(key, 'Telefone')) ? 'Telefone' : ''
  const canonical = canonicalKey(key, type)
  if (!type || (type === 'CPF' || type === 'CNPJ') && !validDocument(canonical) || type === 'E-mail' && canonical.length > 77) {
    issue = { field: 'pix_key', message: 'Confira a chave Pix. Use CPF/CNPJ válido, e-mail, chave aleatória ou telefone com DDD e +55' }
  }
  const values: SmartPix = { pix_key: canonical, pix_key_type: type, pix_holder_name: row.smart.trim(), pix_holder_document: docNumber(row.cnpj) }
  const beneficiary: Beneficiary = { key: canonical, type, holder: values.pix_holder_name, document: values.pix_holder_document }
  const bankIssue = !validDocument(values.pix_holder_document) || values.pix_holder_document.length !== 14
    ? 'Corrija o CNPJ nos dados da empresa antes de gerar o CNAB. A chave Pix pode ser salva.'
    : (type === 'CPF' || type === 'CNPJ') && canonical !== values.pix_holder_document
      ? 'A chave CPF/CNPJ difere do CNPJ da empresa contratada. Confira a chave antes de gerar o CNAB.'
      : beneficiaryIssue(beneficiary)
  return { values, issue, bankIssue }
}

export function fallbackDropCnabDocuments(targets: ReturnType<typeof cnabTargets>) {
  return [...new Set(targets.filter(target => target.cnpj && !target.registration?.pix_key?.trim()).map(target => target.cnpj))]
}

export function prepareSmartCnab(targets: ReturnType<typeof cnabTargets>, drops: DropPix[]): CnabRow[] {
  return targets.map(({ smart, cents, cnpj, ambiguous, registration, linkRegistrationId }) => {
    const company = { holder: registration?.smart.trim() ?? '', document: cnpj }
    const row = { smart, cents, companyDocument: cnpj, beneficiary: { ...blank(), ...company }, registrationId: registration?.id, registrationName: registration?.smart, linkRegistrationId }
    const pix = registration?.pix_key?.trim()
      ? readSmartPix(companySmartPix(registration).values)
      : undefined
    if (pix) return { ...row, beneficiary: pix, source: 'Pix do cadastro Mais Envios' }
    if (!cnpj) return { ...row, source: ambiguous ? 'Mais de um cadastro Smart encontrado' : 'Smart sem cadastro vinculado com CNPJ' }
    const matches = drops.filter(drop => docNumber(drop.cnpj) === cnpj)
    const active = matches.filter(drop => drop.is_active === true)
    if (!active.length) return { ...row, source: matches.length ? 'Cadastro Drop off desativado' : 'Nenhum Drop off vinculado pelo CNPJ' }
    const records = active.map(drop => {
      const values = companySmartPix({ smart: company.holder, cnpj, pix_key: drop.pix_key ?? '', pix_key_type: drop.pix_key_type ?? '' }).values
      return { ...(readSmartPix(values) ?? blank()), ...company }
    })
    const first = records[0]
    const agrees = records.every(value => value.key === first.key && value.type === first.type && value.document === first.document &&
      value.holder.normalize('NFC').toLocaleUpperCase('pt-BR') === first.holder.normalize('NFC').toLocaleUpperCase('pt-BR'))
    if (!agrees) return { ...row, source: 'Dados Pix divergentes nos cadastros Drop off' }
    return { ...row, beneficiary: first, source: 'Cadastro Drop off (CNPJ da Smart)' }
  })
}

export async function loadSmartCnab(db: SupabaseClient, closing: MaisEnviosClosing) {
  const registrations: SmartRegistration[] = []
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db.from('mais_envios_registrations').select('id,smart,cnpj,responsavel,pix_key,pix_key_type,pix_holder_name,pix_holder_document').order('id').range(offset, offset + 99)
    if (error) throw error
    registrations.push(...data)
    if (data.length < 100) break
  }
  const links: SmartCnabLink[] = []
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await db.from('mais_envios_cnab_links').select('smart_key,registration_id').eq('closing_id', closing.id).order('smart_key').range(offset, offset + 99)
    if (error) throw error
    links.push(...data)
    if (data.length < 100) break
  }
  const targets = cnabTargets(closing, registrations, links)
  const docs = fallbackDropCnabDocuments(targets)
  const drops: DropPix[] = []
  for (let start = 0; start < docs.length; start += 5) {
    const filters = docs.slice(start, start + 5).map(doc => `cnpj.match.^[ ./-]*${[...doc].join('[ ./-]*')}[ ./-]*$`).join(',')
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await db.from('drops').select('cnpj,cpf,pix_key,pix_holder_name,pix_key_type,is_active')
        .eq('registration_type', 'drop_off').or(filters).order('id').range(offset, offset + 99)
      if (error) throw error
      drops.push(...data)
      if (data.length < 100) break
    }
  }
  return { rows: prepareSmartCnab(targets, drops), registrations }
}

function beneficiaryProblem({ key, type, holder, document }: Beneficiary): { field: keyof SmartPix; message: string } | undefined {
  if (!key.trim()) return { field: 'pix_key', message: 'Cadastrar chave Pix' }
  if (!type) return { field: 'pix_key_type', message: 'Confirmar tipo da chave Pix' }
  if (!holder.trim()) return { field: 'pix_holder_name', message: 'Informar titular do Pix' }
  if (holder.trim().length > 150) return { field: 'pix_holder_name', message: 'Titular do Pix deve ter até 150 caracteres' }
  const id = docNumber(document)
  if (!document.trim()) return { field: 'pix_holder_document', message: 'Informe o CPF ou CNPJ do titular da chave Pix' }
  if (!validDocument(id)) return { field: 'pix_holder_document', message: 'CPF/CNPJ inválido. Confira no banco o documento do titular da chave Pix' }
  const pix = canonicalKey(key, type)
  if (type === 'Telefone' && !phone.test(pix)) return { field: 'pix_key', message: 'Informe um telefone brasileiro com DDD, por exemplo (11) 99999-0000' }
  const valid = type === 'CPF' ? id.length === 11 && pix === id : type === 'CNPJ' ? id.length === 14 && pix === id :
    type === 'E-mail' ? pix.length <= 77 && email.test(pix) : type === 'Telefone' ? phone.test(pix) : uuid.test(pix)
  if (!valid) return { field: 'pix_key', message: 'Conferir a chave Pix, o tipo e o documento do titular' }
}

export function beneficiaryIssue(pix: Beneficiary) {
  return beneficiaryProblem(pix)?.message ?? ''
}

export function smartCnabRowIssue(row: CnabRow) {
  if (!row.registrationId) return 'Vincule o cadastro da empresa contratada'
  if (row.companyDocument.length !== 14 || !validDocument(row.companyDocument)) return 'Corrija o CNPJ da empresa contratada no cadastro'
  if (docNumber(row.beneficiary.document) !== row.companyDocument || row.beneficiary.holder.trim() !== row.registrationName?.trim())
    return 'O beneficiário deve ser a empresa contratada, conforme o cadastro'
  return beneficiaryIssue(row.beneficiary)
}

export function smartPixIssue(row: SmartPix) {
  const pix = readSmartPix(row)
  return pix && beneficiaryProblem(pix)
}

export function progressiveSmartPix(row: SmartPix) {
  const key = row.pix_key.trim()
  const digits = docNumber(key)
  const phoneNumber = phoneDigits(key)
  const inferred: Beneficiary['type'] = email.test(key) ? 'E-mail' : uuid.test(key) ? 'Chave aleatória' :
    /^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(key) ? 'CPF' :
    /^\d{14}$|^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(key) ? 'CNPJ' :
    phone.test(phoneNumber) || (/^\(\d{2}\)/.test(key) && phone.test(canonicalKey(key, 'Telefone'))) ? 'Telefone' : ''
  const type = row.pix_key_type || inferred
  const documentFromKey = type === 'CPF' || type === 'CNPJ'
  const values = { ...row, pix_key_type: type, pix_holder_document: documentFromKey ? digits : row.pix_holder_document }
  const issue = smartPixIssue(values)
  return {
    values, documentFromKey, inferred,
    issue: documentFromKey && issue?.field === 'pix_holder_document'
      ? { field: 'pix_key' as const, message: `A chave não é um ${type} válido. Confira o número no banco` }
      : issue,
  }
}

export function smartCnabPayments(rows: CnabRow[], date: string): CnabPayment[] {
  const parsed = new Date(`${date}T12:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
    throw new Error('Informe uma data de pagamento válida.')
  if (!rows.length || rows.some(row => !Number.isSafeInteger(row.cents) || row.cents <= 0 || smartCnabRowIssue(row)))
    throw new Error('Resolva todas as pendências antes de gerar o lote completo.')
  return rows.map(({ smart, cents, beneficiary }) => ({
    drop: smart, responsible: '', value: cents / 100, paymentDate: date,
    document: docNumber(beneficiary.document), pixHolderName: beneficiary.holder.trim(),
    pix: canonicalKey(beneficiary.key, beneficiary.type), pixType: beneficiary.type ? pixTypes[beneficiary.type] : undefined,
  }))
}
