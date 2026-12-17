import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const successorsMigration = await readFile(new URL('../supabase/migrations/20261014130000_registration_operation_successors.sql', import.meta.url), 'utf8')
const optionalNameMigration = await readFile(new URL('../supabase/migrations/20261023140000_optional_drop_name.sql', import.meta.url), 'utf8')
const reductionMigration = await readFile(new URL('../supabase/migrations/20261103120000_allow_operation_interval_reduction.sql', import.meta.url), 'utf8')
const softDeleteMigration = await readFile(new URL('../supabase/migrations/20260911170000_email_and_soft_delete.sql', import.meta.url), 'utf8')
const migration = await readFile(new URL('../supabase/migrations/20261105120000_allow_legacy_operation_deactivation.sql', import.meta.url), 'utf8')
const deleteProtection = softDeleteMigration.slice(
  softDeleteMigration.indexOf('create or replace function public.prevent_business_record_delete()'),
  softDeleteMigration.indexOf('drop trigger if exists prevent_drop_documents_delete'),
)
const actor = '11111111-1111-4111-8111-111111111111'

async function withDatabase(run, { applyMigration = true, legacyExcluded = false } = {}) {
  const database = new PGlite()
  try {
    await database.exec(`
      create role authenticated;
      create role anon;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('test.actor',true),'')::uuid;
      $$;
      grant usage on schema auth to authenticated;
      create table public.drops (
        id uuid primary key default gen_random_uuid(),
        name text not null,
        status text not null default 'ATIVO',
        partner text not null,
        municipality text not null,
        registration_type text,
        is_active boolean not null default true,
        responsible text,
        operation_started_at date,
        operation_ended_at date,
        deactivated_reason text,
        deactivated_at timestamptz,
        deactivated_by uuid
      );
      alter table public.drops enable row level security;
      create policy drops_read on public.drops for select to authenticated using (true);
      create policy drops_insert on public.drops for insert to authenticated
        with check (current_setting('test.can_manage',true)='yes');
      create policy drops_update on public.drops for update to authenticated
        using (current_setting('test.can_manage',true)='yes')
        with check (current_setting('test.can_manage',true)='yes');
      create policy drops_restriction on public.drops as restrictive for all to authenticated
        using (current_setting('test.blocked',true) is distinct from 'yes')
        with check (current_setting('test.blocked',true) is distinct from 'yes');
      grant select,insert,update on public.drops to authenticated;
      create table public.financial_drop_items (id integer primary key, drop_id uuid references public.drops(id), amount numeric, registration_snapshot jsonb);
      create table public.financial_payment_history (id integer primary key, drop_id uuid references public.drops(id), amount numeric, notes text);
      alter table public.financial_drop_items enable row level security;
      alter table public.financial_payment_history enable row level security;
      create policy finance_read on public.financial_drop_items for select to authenticated using (true);
      create policy history_read on public.financial_payment_history for select to authenticated using (true);
      grant select on public.financial_drop_items,public.financial_payment_history to authenticated;
      create table public.fixture_audit_logs (id bigint generated always as identity primary key, actor uuid, before_row jsonb, after_row jsonb);
      alter table public.fixture_audit_logs enable row level security;
      insert into drops(name,partner,municipality,responsible,operation_started_at,operation_ended_at,is_active) values
        ('Ponto aberto','IMILE','Suzano','Aberto',null,null,true),
        (' ponto  aberto ',' imile ','SUZANO','Duplicado aberto',null,null,true),
        ('Ponto datado','IMILE','Suzano','Datado','2026-10-01','2026-10-31',true),
        ('Ponto datado','IMILE','Suzano','Duplicado datado','2026-10-01','2026-10-31',true),
        ('Ponto inativo','IMILE','Suzano','Inativo','2026-10-01','2026-10-31',false),
        ('Ponto inativo','IMILE','Suzano','Duplicado inativo','2026-10-01','2026-10-31',false),
        ('Outro nome','IMILE','Suzano','Nome diferente',null,null,true),
        ('Ponto aberto','OUTRO','Suzano','Parceiro diferente',null,null,true),
        ('Ponto aberto','IMILE','Outra','Cidade diferente',null,null,true),
        ('Ponto aberto','IMILE','Suzano','Tipo diferente',null,null,true),
        ('A|B','C','Suzano','Colisao origem',null,null,true),
        ('A','B|C','Suzano','Colisao destino',null,null,true),
        ('Invalido','IMILE','Suzano','Invalido legado','2026-10-31','2026-10-01',true);
      update drops set registration_type='last_mile' where responsible='Tipo diferente';
      insert into public.financial_drop_items
        select 1,id,123.45,'{"name":"Ponto datado","responsible":"Historico","operationEndedAt":null}' from drops where responsible='Datado';
      insert into public.financial_payment_history
        select 1,id,123.45,'Fechamento original preservado' from drops where responsible='Datado';
      create function public.fixture_require_deactivation_reason() returns trigger language plpgsql as $$
      begin
        if old.is_active and not new.is_active then
          if trim(coalesce(new.deactivated_reason,''))='' then
            raise exception 'Informe o motivo da desativacao.' using errcode='23514';
          end if;
          new.deactivated_at:=now();
          new.deactivated_by:=auth.uid();
        end if;
        return new;
      end;
      $$;
      create trigger fixture_require_deactivation_reason before update on public.drops
        for each row execute function public.fixture_require_deactivation_reason();
      create function public.fixture_audit_drop_change() returns trigger
        language plpgsql security definer set search_path=public,pg_temp as $$
      begin
        insert into public.fixture_audit_logs(actor,before_row,after_row) values (auth.uid(),to_jsonb(old),to_jsonb(new));
        return new;
      end;
      $$;
      create trigger fixture_audit_drop_change after update on public.drops
        for each row execute function public.fixture_audit_drop_change();
      select set_config('test.actor','${actor}',false);
    `)
    if(legacyExcluded) await database.exec(`
      insert into drops(name,status,partner,municipality,responsible,is_active,operation_started_at,operation_ended_at) values
      ('Ponto substituido','EXCLUÍDO','IMILE','Suzano','Legado inconsistente',true,null,null),
      ('Ponto substituido','EXCLUÍDO','IMILE','Suzano','Anterior encerrado',false,'2026-02-24','2026-12-15');
      insert into financial_drop_items select 2,id,99.50,'{"name":"Ponto substituido","responsible":"Anterior"}' from drops where responsible='Anterior encerrado';
      insert into financial_payment_history select 2,id,99.50,'Historico anterior preservado' from drops where responsible='Anterior encerrado';
    `)
    assert.ok(deleteProtection.includes('create trigger prevent_drops_delete'))
    await database.exec(deleteProtection)
    await database.exec(successorsMigration)
    await database.exec(optionalNameMigration)
    await database.exec(reductionMigration)
    if (applyMigration) await database.exec(migration)
    await run(database)
  } finally {
    await database.close()
  }
}

test('excluded-but-active legacy flag is repaired without touching historical dates or finances; a dated successor is allowed',async()=>{
  await withDatabase(async db=>{
    const correction=await readFile('supabase/migrations/20261216191000_excluded_drop_consistency.sql','utf8')
    const before=await snapshot(db)
    const insert=(start='2026-12-16')=>db.query("insert into drops(name,partner,municipality,responsible,operation_started_at) values('Ponto substituido','IMILE','Suzano','Novo responsavel',$1)",[start])
    await assert.rejects(insert(),error=>error.code==='23505')
    await db.exec("select set_config('test.actor','',false)")
    await db.exec(correction)
    const repaired=await snapshot(db)
    assert.deepEqual(repaired.financial,before.financial);assert.deepEqual(repaired.history,before.history)
    assert.deepEqual(repaired.policies,before.policies);assert.deepEqual(repaired.grants,before.grants)
    const legacy=repaired.drops.find(row=>row.responsible==='Legado inconsistente')
    assert.equal(legacy.is_active,false);assert.equal(legacy.operation_started_at,null);assert.equal(legacy.operation_ended_at,null)
    assert.match(legacy.deactivated_reason,/Correcao de consistencia/)
    assert.deepEqual(repaired.drops.find(row=>row.responsible==='Anterior encerrado'),before.drops.find(row=>row.responsible==='Anterior encerrado'))
    await db.exec(correction)
    assert.deepEqual((await snapshot(db)).drops,repaired.drops)
    assert.deepEqual((await snapshot(db)).audit,repaired.audit)
    await db.exec(`select set_config('test.actor','${actor}',false);select set_config('test.can_manage','yes',false);set role authenticated`)
    await assert.rejects(insert(null),error=>error.code==='23505')
    await assert.rejects(insert('2026-12-15'),error=>error.code==='23505')
    await insert()
    await assert.rejects(insert('2026-12-17'),error=>error.code==='23505')
    await assert.rejects(db.query("update drops set status='ATIVO',is_active=true where id=$1",[legacy.id]),error=>error.code==='23505')
    await db.exec("update drops set status='EXCLUÍDO',deactivated_reason='Encerramento confirmado' where responsible='Novo responsavel'")
    assert.equal((await db.query("select is_active from drops where responsible='Novo responsavel'")).rows[0].is_active,false)
    await db.exec("insert into drops(name,status,partner,municipality) values('Outro excluido','EXCLUÍDO','IMILE','Suzano')")
    assert.equal((await db.query("select is_active from drops where name='Outro excluido'")).rows[0].is_active,false)
    assert.deepEqual((await db.query('select * from financial_drop_items order by id')).rows,before.financial)
    assert.deepEqual((await db.query('select * from financial_payment_history order by id')).rows,before.history)
  },{legacyExcluded:true})
})

async function snapshot(database) {
  return {
    drops: (await database.query('select * from public.drops order by id')).rows,
    financial: (await database.query('select * from public.financial_drop_items order by id')).rows,
    history: (await database.query('select * from public.financial_payment_history order by id')).rows,
    audit: (await database.query('select * from public.fixture_audit_logs order by id')).rows,
    policies: (await database.query('select * from pg_policies order by schemaname,tablename,policyname')).rows,
    grants: (await database.query("select * from information_schema.table_privileges where table_schema='public' order by table_name,grantee,privilege_type")).rows,
    columns: (await database.query("select table_name,column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema='public' order by table_name,ordinal_position")).rows,
    constraints: (await database.query("select conname,convalidated,pg_get_constraintdef(oid) as definition from pg_constraint where connamespace='public'::regnamespace order by conname")).rows,
    security: (await database.query("select relname,relrowsecurity,relforcerowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r' order by relname")).rows,
    triggers: (await database.query("select oid,pg_get_triggerdef(oid) as definition from pg_trigger where tgrelid='public.drops'::regclass and not tgisinternal order by tgname")).rows,
    functions: (await database.query("select oid,proname,proowner,proacl,prosecdef,proconfig from pg_proc where pronamespace='public'::regnamespace order by proname")).rows,
    otherFunctionBodies: (await database.query("select pg_get_functiondef(oid) as definition from pg_proc where pronamespace='public'::regnamespace and proname<>'guard_drop_duplicate' order by proname")).rows,
  }
}

const repeatedCodes = await readFile(new URL('../supabase/migrations/20261217180000_allow_repeated_drop_codes.sql', import.meta.url), 'utf8')
const excludedConsistency = await readFile(new URL('../supabase/migrations/20261216191000_excluded_drop_consistency.sql', import.meta.url), 'utf8')

test('repeated Drop codes allow new points, renaming and status changes without rewriting identities, history or permissions', async () => {
  await withDatabase(async db => {
    await db.exec(excludedConsistency)
    const before = await snapshot(db)
    const rename = () => db.exec("update drops set name='Ponto datado',status='ATIVO - AG. INSUMOS' where responsible='Nome diferente'")
    const insert = () => db.exec("insert into drops(name,partner,municipality,responsible,status) values('Ponto datado','IMILE','Suzano','Substituto','ATIVO')")
    await assert.rejects(rename(), { code: '23505' })
    await assert.rejects(insert(), { code: '23505' })
    await db.exec(repeatedCodes)
    const installed = await snapshot(db)
    assert.deepEqual({ ...installed, triggers: [] }, { ...before, triggers: [] }, 'Installation must not change data, grants, functions, dates or audits')
    assert.deepEqual(installed.triggers.filter(row => !row.definition.includes('CREATE TRIGGER guard_drop_duplicate ')), before.triggers.filter(row => !row.definition.includes('CREATE TRIGGER guard_drop_duplicate ')))
    await db.exec(`select set_config('test.can_manage','yes',false);set role authenticated`)
    await rename()
    await insert()
    await db.exec("update drops set name='Ponto datado',registration_type='drop_off',status='ATIVO - AG. INSUMOS',is_active=true where responsible='Inativo'")
    await db.exec("update drops set name='Ponto datado',status='EXCLUÍDO',deactivated_reason='Troca do ponto' where responsible='Nome diferente'")
    assert.equal((await db.query("select is_active from drops where responsible='Nome diferente'")).rows[0].is_active, false)
    await db.exec("update drops set status='ATIVO',is_active=true where responsible='Nome diferente'")
    await db.exec("update drops set name='Outra sigla' where responsible='Nome diferente'")
    await rename()
    await db.exec("update drops set operation_started_at='2026-10-01',operation_ended_at='2026-10-31' where responsible='Substituto'")
    await db.exec("insert into drops(name,partner,municipality,responsible,registration_type,status) values('Ponto datado','IMILE','Suzano','Outro excluido','drop_off','EXCLUÍDO')")
    const after = await snapshotAsOwner(db)
    assert.deepEqual(after.financial, before.financial)
    assert.deepEqual(after.history, before.history)
    for (const previous of before.drops) {
      const current = after.drops.find(row => row.id === previous.id)
      assert.ok(current, 'Existing IDs must not be merged or replaced')
      assert.deepEqual(current.operation_started_at, previous.operation_started_at)
      assert.deepEqual(current.operation_ended_at, previous.operation_ended_at)
      if (!['Nome diferente', 'Inativo'].includes(previous.responsible)) assert.deepEqual(current, previous)
    }
    assert.equal(after.drops.length, before.drops.length + 2)
    assert.ok(after.audit.length > before.audit.length)
    assert.ok(after.audit.slice(before.audit.length).every(row => row.actor === actor))
    await db.exec(repeatedCodes)
    const reapplied = await snapshot(db)
    assert.deepEqual({ ...reapplied, triggers: [] }, { ...after, triggers: [] })
    assert.deepEqual(reapplied.triggers.map(row => row.definition), after.triggers.map(row => row.definition))
  })
})

async function snapshotAsOwner(db) {
  await db.exec('reset role')
  return snapshot(db)
}

test('repeated-code migration retains Last Mile conflicts, date validation, exclusion reasons, delete protection and denied-user RLS', async () => {
  await withDatabase(async db => {
    await db.exec(excludedConsistency)
    await db.exec(repeatedCodes)
    await db.exec(`select set_config('test.can_manage','yes',false);set role authenticated`)
    await assert.rejects(db.exec("insert into drops(name,partner,municipality,registration_type) values('Ponto aberto','IMILE','Suzano','last_mile')"), { code: '23505' })
    await assert.rejects(db.exec("update drops set registration_type='last_mile' where responsible='Aberto'"), { code: '23505' })
    await assert.rejects(db.exec("update drops set operation_started_at='2026-12-31',operation_ended_at='2026-12-01' where responsible='Aberto'"), { code: '23514' })
    await assert.rejects(db.exec("insert into drops(name,partner,municipality,operation_started_at,operation_ended_at) values('Ponto aberto','IMILE','Suzano','2026-12-31','2026-12-01')"), { code: '23514' })
    await assert.rejects(db.exec("update drops set status='EXCLUÍDO' where responsible='Aberto'"), /motivo/)
    await assert.rejects(db.exec('delete from drops'), /permission denied/)
    const before = await snapshotAsOwner(db)
    await db.exec("select set_config('test.can_manage','no',false);set role authenticated")
    assert.equal((await db.query("update drops set name='Ponto datado' where responsible='Aberto' returning id")).rows.length, 0)
    await assert.rejects(db.exec("insert into drops(name,partner,municipality) values('Ponto datado','IMILE','Suzano')"), /row-level security/)
    await db.exec("select set_config('test.can_manage','yes',false);select set_config('test.blocked','yes',false)")
    assert.equal((await db.query("update drops set name='Ponto datado' where responsible='Aberto' returning id")).rows.length, 0)
    await assert.rejects(db.exec("insert into drops(name,partner,municipality) values('Ponto datado','IMILE','Suzano')"), /row-level security/)
    await db.exec('reset role;set role anon')
    await assert.rejects(db.exec("update drops set name='Ponto datado'"), /permission denied/)
    assert.deepEqual(await snapshotAsOwner(db), before)
    await assert.rejects(db.exec('delete from drops'), /desativ/i)
  })
})

test('repeated-code migration refuses installation without the existing date check and rolls back', async () => {
  await withDatabase(async db => {
    await db.exec('alter table drops drop constraint drops_operation_dates_check')
    const before = await snapshot(db)
    await assert.rejects(db.exec(repeatedCodes), /validacao existente das datas/)
    await db.exec('rollback')
    assert.deepEqual(await snapshot(db), before)
  })
})

test('built App saves the same Drop code and status after the SQL fix, preserving the excluded predecessor', { skip: !process.env.DROP_CODES_BASE_URL }, async () => {
  const { chromium } = await import('playwright')
  const origin = new URL(process.env.DROP_CODES_BASE_URL).origin
  await withDatabase(async db => {
    await db.exec(excludedConsistency)
    const partner = 'IMILE DELIVERY BRAZIL LTDA'
    const original = (await db.query("insert into drops(name,partner,municipality,responsible,status,is_active,operation_started_at,operation_ended_at) values('IPI 7',$1,'Suzano','Anterior','EXCLUÍDO',false,'2026-01-01','2026-12-16') returning to_jsonb(drops) record", [partner])).rows[0].record
    const current = (await db.query("insert into drops(name,partner,municipality,responsible,status) values('Novo ponto',$1,'Suzano','Substituto','INTERESSADO') returning to_jsonb(drops) record", [partner])).rows[0].record
    const columns = new Set((await db.query("select attname from pg_attribute where attrelid='public.drops'::regclass and attnum>0 and not attisdropped")).rows.map(row => row.attname))
    await db.exec("select set_config('test.can_manage','yes',false);set role authenticated")
    const browser = await chromium.launch({ channel: 'msedge', headless: true })
    const errors = [], writes = []
    const user = { id: actor, email: 'operador@example.invalid', aud: 'authenticated' }
    const jwt = ['header', Buffer.from(JSON.stringify({ sub: actor, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url'), 'test'].join('.')
    const context = await browser.newContext({ serviceWorkers: 'block' })
    await context.addInitScript(({ origin, user, jwt }) => {
      if (location.origin === origin) localStorage.setItem('sb-hcpvmahmiqipghceylle-auth-token', JSON.stringify({ access_token: jwt, refresh_token: 'local', token_type: 'bearer', expires_at: Math.floor(Date.now() / 1000) + 3600, user }))
    }, { origin, user, jwt })
    await context.routeWebSocket('**/*', socket => socket.close())
    await context.route('**/*', async route => {
      const request = route.request(), url = new URL(request.url())
      const reply = (value, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(value) })
      try {
        if (url.origin === origin) {
          if (url.pathname === '/api/drop-registration' && request.postDataJSON()?.mode === 'approved-photos') return reply({ photos: [] })
          assert.ok(!url.pathname.startsWith('/api/')); return route.continue()
        }
        assert.equal(url.origin, 'https://hcpvmahmiqipghceylle.supabase.co')
        if (url.pathname === '/auth/v1/user') return reply(user)
        const table = url.pathname.split('/').at(-1)
        if (table === 'user_profiles') return reply({ ...user, full_name: 'Operador sintetico', role: 'operador', is_active: true })
        if (table === 'user_module_permissions') return reply({ user_id: actor, screen_access_version: 2, screen_access: { '/cadastros/novo': true } })
        if (['drop_documents', 'contract_templates'].includes(table)) { assert.equal(request.method(), 'GET'); return reply([]) }
        assert.equal(table, 'drops')
        const id = url.searchParams.get('id')?.slice(3)
        assert.equal(id, current.id, 'The form must address one ID, never all matching codes')
        if (request.method() === 'GET') return reply((await db.query('select to_jsonb(drops) record from drops where id=$1', [id])).rows[0].record)
        assert.equal(request.method(), 'PATCH')
        const payload = request.postDataJSON(), entries = Object.entries(payload).filter(([name, value]) => {
          if (columns.has(name)) return true
          assert.equal(value, null, `Unsupported non-empty field in the focused fixture: ${name}`)
          return false
        })
        writes.push(payload)
        try {
          const assignments = entries.map(([name], index) => `"${name}"=$${index + 1}`).join(',')
          return reply((await db.query(`update drops set ${assignments} where id=$${entries.length + 1} returning to_jsonb(drops) record`, [...entries.map(([, value]) => value), id])).rows[0].record)
        } catch (error) { return reply({ code: error.code, message: error.message }, 409) }
      } catch (error) { errors.push(error.message); return route.abort() }
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.goto(`${origin}/cadastros/novo?edit=${current.id}`)
      const name = page.getByRole('textbox', { name: 'Nome do Drop', exact: true })
      await name.fill('IPI 7')
      const status = page.getByRole('combobox', { name: /^Status/ })
      await status.selectOption('ATIVO - AG. INSUMOS')
      const save = page.getByRole('button', { name: 'Salvar e permanecer', exact: true })
      await save.click()
      await page.getByRole('alert').filter({ hasText: 'Cadastro duplicado ou operacoes sobrepostas' }).waitFor()
      assert.deepEqual((await db.query('select to_jsonb(drops) record from drops where id=$1', [current.id])).rows[0].record, current)
      await db.exec('reset role')
      await db.exec(repeatedCodes)
      await db.exec('set role authenticated')
      await save.click()
      await page.getByRole('status').filter({ hasText: 'Cadastro salvo com sucesso' }).waitFor()
      await page.reload()
      await name.waitFor()
      assert.equal(await name.inputValue(), 'IPI 7')
      assert.equal(await status.inputValue(), 'ATIVO - AG. INSUMOS')
      await status.selectOption('EXCLUÍDO')
      await page.getByLabel('Motivo da desativação', { exact: true }).fill('Troca solicitada')
      await save.click()
      await page.getByRole('status').filter({ hasText: 'Cadastro desativado e motivo salvo' }).waitFor()
      await status.selectOption('ATIVO')
      await save.click()
      await page.getByRole('status').filter({ hasText: 'Cadastro salvo com sucesso' }).waitFor()
      const persisted = (await db.query('select to_jsonb(drops) record from drops where id=$1', [current.id])).rows[0].record
      assert.equal(persisted.name, 'IPI 7'); assert.equal(persisted.status, 'ATIVO'); assert.equal(persisted.is_active, true)
      assert.equal(persisted.operation_started_at, null); assert.equal(persisted.operation_ended_at, null)
      assert.deepEqual((await db.query('select to_jsonb(drops) record from drops where id=$1', [original.id])).rows[0].record, original)
      assert.equal(writes.length, 4); assert.deepEqual(errors, [])
    } catch (error) {
      console.error('Focused Drop browser failure:', errors, await page.locator('body').innerText())
      throw error
    } finally { await browser.close() }
  })
})

async function guardDefinition(database) {
  return (await database.query("select pg_get_functiondef('public.guard_drop_duplicate()'::regprocedure) as definition")).rows[0].definition.replaceAll('\r\n', '\n')
}

async function deactivate(database, responsible, change = '') {
  return database.query(`update public.drops set is_active=false,deactivated_reason='Encerramento solicitado'${change ? ',' + change : ''}
    where responsible=$1 returning *`, [responsible])
}

test('regression: legacy overlaps block equal and reduced deactivation before migration, then allow both', async () => {
  await withDatabase(async database => {
    const before = await snapshot(database)
    await assert.rejects(deactivate(database, 'Datado'), { code: '23505' })
    await assert.rejects(deactivate(database, 'Aberto', "operation_ended_at='2026-10-10'"), { code: '23505' })
    assert.deepEqual(await snapshot(database), before)
    await database.exec(migration)
    assert.equal((await deactivate(database, 'Datado')).rows[0].is_active, false)
    assert.equal((await deactivate(database, 'Aberto', "operation_ended_at='2026-10-10'")).rows[0].is_active, false)
    const after = await snapshot(database)
    assert.equal(after.drops.length, before.drops.length)
    assert.deepEqual(after.financial, before.financial)
    assert.deepEqual(after.history, before.history)
    assert.deepEqual(after.drops.filter(row => !['Datado', 'Aberto'].includes(row.responsible)), before.drops.filter(row => !['Datado', 'Aberto'].includes(row.responsible)))
    assert.equal(after.audit.length, 2)
  }, { applyMigration: false })
})

test('migration is repeatable and preserves rows, RLS, triggers, history, guard metadata and prior reduction code', async () => {
  await withDatabase(async database => {
    const before = await snapshot(database)
    const previousGuard = await guardDefinition(database)
    await database.exec(migration)
    const changedGuard = await guardDefinition(database)
    for (let repeat = 0; repeat < 3; repeat++) {
      assert.deepEqual(await snapshot(database), before)
      await database.exec(migration)
      assert.equal(await guardDefinition(database), changedGuard)
    }
    const lock = '  perform pg_advisory_xact_lock(hashtextextended(identity,1));\n'
    const exceptionStart = changedGuard.indexOf("  if tg_op='UPDATE'", changedGuard.indexOf(lock))
    const previousReductionStart = changedGuard.indexOf("  if tg_op='UPDATE'", exceptionStart + 1)
    assert.ok(exceptionStart > changedGuard.indexOf(lock))
    assert.ok(previousReductionStart > exceptionStart)
    const withoutDeactivation = (changedGuard.slice(0, exceptionStart) + changedGuard.slice(previousReductionStart))
      .replace("  if not new.is_active and new.operation_started_at is null and new.operation_ended_at is null\n    and (tg_op<>'UPDATE' or old.is_active is not true) then return new; end if;",
        '  if not new.is_active and new.operation_started_at is null and new.operation_ended_at is null then return new; end if;')
    assert.equal(withoutDeactivation, previousGuard)
    assert.ok(changedGuard.indexOf('if new.operation_started_at > new.operation_ended_at') < changedGuard.indexOf('if not new.is_active'))
    await deactivate(database, 'Datado')
    const after = await snapshot(database)
    await database.exec(migration)
    assert.deepEqual(await snapshot(database), after)
  }, { applyMigration: false })
})

test('deactivation accepts normalized identity per field, equal/open intervals and every contained reduction shape', async () => {
  const accentedName = 'P' + String.fromCharCode(0x00f3) + 'nto  datado'
  for (const [responsible, change] of [
    ['Aberto', ''],
    ['Aberto', "operation_started_at='2026-10-05'"],
    ['Aberto', "operation_ended_at='2026-10-10'"],
    ['Aberto', "operation_started_at='2026-10-05',operation_ended_at='2026-10-10'"],
    ['Datado', ''],
    ['Datado', "operation_started_at='2026-10-05'"],
    ['Datado', "operation_ended_at='2026-10-10'"],
    ['Datado', "operation_started_at='2026-10-10',operation_ended_at='2026-10-10'"],
  ]) {
    await withDatabase(async database => {
      if (responsible === 'Datado') {
        await database.query("update drops set name=$1,partner=' imile ',municipality='SUZANO',registration_type='drop_off' where responsible=$2", [accentedName, responsible])
      }
      const before = await snapshot(database)
      const result = (await deactivate(database, responsible, change)).rows
      assert.equal(result.length, 1)
      assert.equal(result[0].is_active, false)
      assert.equal(result[0].deactivated_reason, 'Encerramento solicitado')
      assert.equal(result[0].deactivated_by, actor)
      assert.ok(result[0].deactivated_at)
      const after = await snapshot(database)
      assert.deepEqual(after.financial, before.financial)
      assert.deepEqual(after.history, before.history)
      assert.deepEqual(after.drops.filter(row => row.responsible !== responsible), before.drops.filter(row => row.responsible !== responsible))
      assert.equal(after.audit.length, before.audit.length + 1)
      assert.equal(after.audit.at(-1).before_row.is_active, true)
      assert.equal(after.audit.at(-1).after_row.is_active, false)
    })
  }
})

test('deactivation cannot expand, clear finite endpoints or trade earlier days for later days', async () => {
  await withDatabase(async database => {
    await database.exec("update drops set operation_started_at='2026-10-10',operation_ended_at='2026-10-20' where responsible='Datado'")
    const before = await snapshot(database)
    for (const change of [
      "operation_started_at='2026-10-09'", "operation_ended_at='2026-10-21'",
      'operation_started_at=null', 'operation_ended_at=null',
      'operation_started_at=null,operation_ended_at=null',
      "operation_started_at='2026-10-09',operation_ended_at='2026-10-10'",
      "operation_started_at='2026-10-20',operation_ended_at='2026-10-21'",
    ]) await assert.rejects(deactivate(database, 'Datado', change), { code: '23505' })
    assert.deepEqual(await snapshot(database), before)
  })
})

test('changed name, partner, city and kind cannot use deactivation to bypass legacy overlaps', async () => {
  await withDatabase(async database => {
    const before = await snapshot(database)
    for (const [responsible, change] of [
      ['Nome diferente', "name='Ponto aberto'"],
      ['Parceiro diferente', "partner='IMILE'"],
      ['Cidade diferente', "municipality='Suzano'"],
      ['Tipo diferente', "registration_type='drop_off'"],
      ['Colisao origem', "name='A',partner='B|C'"],
    ]) {
      await assert.rejects(deactivate(database, responsible, change), { code: '23505' })
      await assert.rejects(deactivate(database, responsible, `${change},operation_ended_at='2026-10-10'`), { code: '23505' })
    }
    assert.deepEqual(await snapshot(database), before)
  })
})

test('activation never receives the exception, including equal intervals and strict reductions', async () => {
  await withDatabase(async database => {
    const before = await snapshot(database)
    for (const change of ['', ",operation_started_at='2026-10-05',operation_ended_at='2026-10-10'", ',operation_started_at=null,operation_ended_at=null']) {
      await assert.rejects(database.exec(`update drops set is_active=true${change} where responsible='Inativo'`), { code: '23505' })
    }
    assert.deepEqual(await snapshot(database), before)
    await deactivate(database, 'Datado')
    await assert.rejects(database.exec("update drops set is_active=true,operation_ended_at='2026-10-10' where responsible='Datado'"), { code: '23505' })
  })
})

test('prior active and inactive reductions still work without allowing expansions', async () => {
  await withDatabase(async database => {
    for (const responsible of ['Datado', 'Inativo']) {
      await database.query("update drops set operation_started_at='2026-10-10',operation_ended_at='2026-10-20' where responsible=$1", [responsible])
      for (const change of ["operation_started_at='2026-10-09'", "operation_ended_at='2026-10-21'"]) {
        await assert.rejects(database.query(`update drops set ${change} where responsible=$1`, [responsible]), { code: '23505' })
      }
    }
    assert.equal((await database.query("select is_active from drops where responsible='Inativo'")).rows[0].is_active, false)
    await database.exec("update drops set responsible=responsible,name=upper(name) where responsible='Datado'")
  })
})

test('new duplicates remain blocked against active and deactivated histories, with inclusive boundaries', async () => {
  await withDatabase(async database => {
    await deactivate(database, 'Inativo')
    await deactivate(database, 'Datado')
    await deactivate(database, 'Duplicado datado')
    for (const [name, start, end, active] of [
      ['Ponto aberto', null, null, true],
      ['Ponto aberto', '2026-10-01', '2026-10-10', false],
      ['Ponto datado', null, '2026-10-01', true],
      ['Ponto datado', '2026-10-31', null, false],
      ['Ponto datado', '2026-10-10', '2026-10-10', true],
      ['Ponto inativo', '2026-10-10', '2026-10-10', true],
    ]) await assert.rejects(database.query(`insert into drops(name,partner,municipality,operation_started_at,operation_ended_at,is_active)
      values ($1,'IMILE','Suzano',$2,$3,$4)`, [name, start, end, active]), { code: '23505' })
    await database.exec(`
      insert into drops(name,partner,municipality,operation_ended_at,is_active) values ('Ponto datado','IMILE','Suzano','2026-09-30',false);
      insert into drops(name,partner,municipality,operation_started_at) values ('Ponto datado','IMILE','Suzano','2026-11-01');
      insert into drops(name,partner,municipality,is_active) values ('Ponto aberto','IMILE','Suzano',false);
    `)
    await assert.rejects(database.exec("update drops set operation_started_at='2026-10-31' where name='Ponto datado' and operation_started_at='2026-11-01'"), { code: '23505' })
  })
})

test('inverted dates are rejected before all shortcuts, even without the table constraint', async () => {
  await withDatabase(async database => {
    await database.exec('alter table drops drop constraint drops_operation_dates_check')
    const before = await snapshot(database)
    for (const responsible of ['Datado', 'Aberto', 'Inativo', 'Invalido legado']) {
      await assert.rejects(deactivate(database, responsible, "operation_started_at='2026-10-20',operation_ended_at='2026-10-10'"), { code: '23514' })
    }
    await assert.rejects(deactivate(database, 'Invalido legado'), { code: '23514' })
    for (const name of ['', '   ', 'Novo ponto']) {
      for (const active of [true, false]) {
        await assert.rejects(database.query(`insert into drops(name,partner,municipality,is_active,operation_started_at,operation_ended_at)
          values ($1,'IMILE','Suzano',$2,'2026-10-31','2026-10-01')`, [name, active]), { code: '23514' })
      }
    }
    assert.deepEqual(await snapshot(database), before)
  })
})

test('fixture reason and audit triggers remain effective, with atomic rollback and no physical deletion', async () => {
  await withDatabase(async database => {
    const before = await snapshot(database)
    for (const reason of [null, '', '   ']) {
      await assert.rejects(database.query("update drops set is_active=false,deactivated_reason=$1 where responsible='Datado'", [reason]), { code: '23514', message: 'Informe o motivo da desativacao.' })
    }
    assert.deepEqual(await snapshot(database), before)
    await database.exec('begin')
    await deactivate(database, 'Datado')
    await database.exec('rollback')
    assert.deepEqual(await snapshot(database), before)
    await deactivate(database, 'Datado')
    const after = await snapshot(database)
    assert.equal(after.audit.length, 1)
    assert.equal(after.audit[0].actor, actor)
    assert.equal(after.audit[0].after_row.deactivated_reason, 'Encerramento solicitado')
    assert.equal(after.audit[0].after_row.deactivated_by, actor)
    assert.ok(after.audit[0].after_row.deactivated_at)
    assert.deepEqual(after.triggers, before.triggers)
    await assert.rejects(database.exec("delete from drops where responsible='Datado'"), /Exclus/)
    assert.deepEqual(await snapshot(database), after)
  })
})

test('RLS still denies anonymous, viewer and restricted managers while allowing an authorized manager', async () => {
  await withDatabase(async database => {
    const before = await snapshot(database)
    await database.exec('set role anon')
    await assert.rejects(deactivate(database, 'Datado'), { code: '42501' })
    await database.exec("reset role; set role authenticated; select set_config('test.can_manage','no',false)")
    assert.equal((await deactivate(database, 'Datado')).rows.length, 0)
    await assert.rejects(database.exec("insert into drops(name,partner,municipality) values ('Novo','IMILE','Suzano')"), { code: '42501' })
    await database.exec("select set_config('test.can_manage','yes',false); select set_config('test.blocked','yes',false)")
    assert.equal((await deactivate(database, 'Datado')).rows.length, 0)
    await assert.rejects(database.exec("insert into drops(name,partner,municipality) values ('Novo','IMILE','Suzano')"), { code: '42501' })
    await database.exec('reset role')
    assert.deepEqual(await snapshot(database), before)
    await database.exec("set role authenticated; select set_config('test.blocked','no',false)")
    assert.equal((await deactivate(database, 'Datado')).rows.length, 1)
    await assert.rejects(database.exec("update drops set is_active=true where responsible='Datado'"), { code: '23505' })
    await assert.rejects(database.exec('delete from drops'), { code: '42501' })
    await assert.rejects(database.exec('update financial_payment_history set amount=0'), { code: '42501' })
    await assert.rejects(database.exec('delete from fixture_audit_logs'), { code: '42501' })
    await database.exec('reset role')
    const after = await snapshot(database)
    assert.deepEqual(after.policies, before.policies)
    assert.deepEqual(after.grants, before.grants)
    assert.deepEqual(after.financial, before.financial)
    assert.deepEqual(after.history, before.history)
    assert.equal(after.audit.length, 1)
  })
})

test('missing guard, helper, date columns or enabled INSERT/UPDATE trigger abort without partial changes', async () => {
  for (const removePrerequisite of [
    'drop function public.guard_drop_duplicate() cascade',
    'drop function public.registration_identity(text)',
    'alter table drops drop column operation_started_at cascade',
    'alter table drops drop column operation_ended_at cascade',
    'drop trigger guard_drop_duplicate on drops',
    'alter table drops disable trigger guard_drop_duplicate',
    'drop trigger guard_drop_duplicate on drops; create trigger guard_drop_duplicate after insert or update on drops for each row execute function guard_drop_duplicate()',
    'drop trigger guard_drop_duplicate on drops; create trigger guard_drop_duplicate before update on drops for each row execute function guard_drop_duplicate()',
  ]) {
    await withDatabase(async database => {
      await database.exec(removePrerequisite)
      const before = await snapshot(database)
      await assert.rejects(database.exec(migration), /Prerequisito ausente/)
      await database.exec('rollback')
      assert.deepEqual(await snapshot(database), before)
    }, { applyMigration: false })
  }
})