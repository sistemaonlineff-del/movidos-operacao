import type { MaisEnviosClosingContact } from './maisEnviosClosing.js'

export const mailReviewRecipient = 'fabioaf9@gmail.com'

export const isMaisEnviosEmail = (email: string) => email.length <= 254 && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email)

const smartName = (value: string) => value.normalize('NFC').trim().replace(/\s+/g, ' ')
  .toLocaleUpperCase('pt-BR').replace(/^LICEN[CÇ]A SMART (.+) 186$/, '$1')

export function suggestMaisEnviosEmail(contact: MaisEnviosClosingContact, registrations: { id: string; smart: string; email: string | null }[]) {
  const matches = registrations.filter(row => contact.registrationId ? row.id === contact.registrationId : smartName(row.smart) === smartName(contact.smart))
  const email = matches.length === 1 ? matches[0].email?.trim() ?? '' : ''
  return isMaisEnviosEmail(email) ? email : ''
}
