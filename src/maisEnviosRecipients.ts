import type { MaisEnviosClosingContact } from './maisEnviosClosing.js'

export const mailReviewRecipient = 'fabioaf9@gmail.com'
export const maisEnviosTemplateKey = 'mais_envios_closing'

export function validateMaisEnviosMailText(subject: unknown, body: unknown) {
  if (typeof subject !== 'string' || !subject.trim() || subject.length > 200 || /[\r\n]/.test(subject) ||
      typeof body !== 'string' || !body.trim() || body.length > 30000) throw new Error('Confira o assunto (ate 200 caracteres, sem quebra de linha) e o texto do e-mail (ate 30.000 caracteres).')
  return { subject: subject.trim(), body: body.trim() }
}

export const isMaisEnviosEmail = (email: string) => email.length <= 254 && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email)

const smartName = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ')
  .toLocaleUpperCase('pt-BR').replace(/^LICEN[CÇ]A SMART (.+) 186$/, '$1')

export function suggestMaisEnviosEmail(contact: MaisEnviosClosingContact, registrations: { id: string; smart: string; email: string | null }[]) {
  const matches = registrations.filter(row => contact.registrationId ? row.id === contact.registrationId : smartName(row.smart) === smartName(contact.smart))
  const email = matches.length === 1 ? matches[0].email?.trim() ?? '' : ''
  return isMaisEnviosEmail(email) ? email : ''
}
