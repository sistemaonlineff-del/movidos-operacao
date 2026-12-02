import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { jsPDF } from 'jspdf'

export const owner = '11111111-1111-4111-8111-111111111111'
export const other = '22222222-2222-4222-8222-222222222222'
export const migration = await readFile('supabase/migrations/20261130120000_shared_delivery_routes.sql', 'utf8')
export async function routeDatabase() {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    create table user_profiles(id uuid primary key references auth.users(id),role text,is_active boolean,email text);
    create table user_module_permissions(user_id uuid primary key references auth.users(id),delivery_routes_manage boolean not null default false);
    insert into auth.users values('${owner}'),('${other}');
    insert into user_profiles values('${owner}','operator',true,'manager@example.invalid'),('${other}','operator',true,'viewer@example.invalid');
    insert into user_module_permissions values('${owner}',true),('${other}',false);`)
  await db.exec(await readFile('supabase/migrations/20261111230000_delegated_route_management.sql', 'utf8'))
  await db.exec(migration)
  return db
}
export async function asUser(db, user, query, params = []) {
  return db.transaction(async tx => {
    await tx.exec(`set local role ${user ? 'authenticated' : 'anon'}`)
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user || ''])
    return tx.query(query, params)
  })
}
export const stops = [
  { order: 1, address: 'Rua Sintetica 30, 00000-001', city: 'Cidade Teste', state: 'SP' },
  { order: 2, address: 'Rua Sintetica 10, 00000-002', city: 'Cidade Teste', state: 'SP' },
  { order: 3, address: 'Rua Outra 20, 00000-003', city: 'Cidade Teste', state: 'SP' },
]
export const saveSql = 'select save_shared_delivery_route($1,$2,$3::jsonb,$4) as value'
export const manageSql = 'select manage_shared_delivery_route($1,$2,$3,$4) as value'
export const readSql = 'select read_shared_delivery_route($1) as value'
export function syntheticPdf(count = 3, total = count) {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true })
  pdf.setFontSize(10)
  for (let start = 0; start < count; start += 10) {
    if (start) pdf.addPage()
    pdf.text('Informacao da rota', 40, 50)
    pdf.text('Total de paragens:', 40, 85); pdf.text(String(total), 140, 85)
    pdf.text('#', 50, 120); pdf.text('ID externo', 75, 120); pdf.text('Localizacao', 140, 120); pdf.text('Hora do relatorio', 395, 120); pdf.text('Estado', 500, 120)
    for (let index = start; index < Math.min(start + 10, count); index++) {
      const y = 160 + (index - start) * 45
      pdf.text(String(index + 1), 50, y)
      pdf.text(String(9000 + index), 75, y)
      pdf.text(`Rua Sintetica ${count - index}`, 140, y - 4)
      pdf.text('00000-001, Sao Paulo, Brazil', 140, y + 7)
      pdf.text('12:00', 395, y); pdf.text('Pendente', 500, y)
    }
    pdf.text('Routal', 40, 760); pdf.text('https://routal.com', 270, 760)
  }
  return Buffer.from(pdf.output('arraybuffer'))
}
