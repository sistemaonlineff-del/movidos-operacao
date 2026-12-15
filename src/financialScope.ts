import { PARTNERS } from './dropOptions.js'

export type FinancialScope = 'imile' | 'jt'
const isolatedTables = new Set([
  'financial_views', 'financial_periods', 'financial_drop_items',
  'financial_payment_history', 'loss_events', 'email_logs',
])

export function financialTable(table: string, scope: FinancialScope = 'imile') {
  return scope === 'jt' && isolatedTables.has(table) ? `jt_${table}` : table
}

export const closingCarrier = (scope: FinancialScope) => scope === 'jt' ? 'J&T' : 'iMile'
export const closingPartner = (scope: FinancialScope) => PARTNERS[scope === 'jt' ? 1 : 0]
