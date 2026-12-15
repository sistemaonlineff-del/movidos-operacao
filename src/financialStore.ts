import { supabase } from './lib/supabase'
import type { DataRow } from './financialData'
import { financialTable, type FinancialScope } from './financialScope'

const pending = new Map<string, Promise<DataRow[]>>()
const columns: Record<string, string> = {
  drops: 'id,legacy_id,name,partner,responsible,status,cpf,cnpj,pix_key,pix_holder_name,email,monthly_value,is_active,created_at',
  operation_drops: 'id,name,partner,responsible,status,cpf,cnpj,pix_key,pix_holder_name,email,monthly_value,is_active,operation_started_at,operation_ended_at',
  financial_periods: 'id,label,partner,logistics_partner,responsible,reference_cnpj,financial_view_id,payment_date,net_amount,status',
  financial_payment_history: 'id,drop_id,financial_period_id,period_label,partner,drop_name_snapshot,responsible,package_quantity,amount,subtotal,loss_amount,reimbursement,total_receivable,paid_at,pix_key,pix_holder_name,cnpj,email,observation',
  financial_drop_items: '*',
}

export function readFinancialRows(table: string, scope: FinancialScope = 'imile') {
  const cacheKey = `${scope}:${table}`
  const existing = pending.get(cacheKey)
  if (existing) return existing
  const request = readRows(table, scope)
  pending.set(cacheKey, request)
  void request.finally(() => { if (pending.get(cacheKey) === request) pending.delete(cacheKey) }).catch(() => {})
  return request
}

async function readRows(table: string, scope: FinancialScope) {
  if (!supabase) return []
  const rows: DataRow[] = []
  for (let from = 0; ; from += 1000) {
    const registrations = ['drops', 'operation_drops'].includes(table)
    const selectedColumns = scope === 'jt' && registrations ? `${columns[table]},weekly_package_value` : table === 'invoice_drops' ? columns.drops : columns[table] ?? '*'
    let query = supabase.from(['invoice_drops', 'operation_drops'].includes(table) ? 'drops' : financialTable(table, scope)).select(selectedColumns)
    if (scope === 'jt' && registrations) query = query.eq('registration_type', 'last_mile')
    if (['drops', 'financial_views', 'financial_periods', 'financial_drop_items', 'financial_payment_history', 'loss_events'].includes(table)) query = query.eq('is_active', true)
    const { data, error } = await query.order('id').range(from, from + 999).returns<DataRow[]>()
    if (error) {
      if (scope === 'jt' && ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(error.code)) throw new Error('O fechamento J&T precisa da atualização do banco. Aplique o SQL 20261215010000_jt_financial_closing.sql.')
      throw error
    }
    rows.push(...(data ?? []).map(row => scope === 'jt' && registrations
      ? { ...row, responsible: row.responsible || row.name, monthly_value: row.weekly_package_value }
      : row))
    if ((data ?? []).length < 1000) return rows
  }
}
