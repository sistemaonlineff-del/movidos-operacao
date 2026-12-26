import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import Papa from 'papaparse'

await build({ entryPoints: { 'api': 'api/financial/invoices.ts', 'contestations': 'server/financial-contestations.ts' }, outdir: 'tmp/contestations-tests', outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', packages: 'external' })
const module = await import(pathToFileURL(`${process.cwd()}/tmp/contestations-tests/contestations.cjs`).href)
const api = await import(pathToFileURL(`${process.cwd()}/tmp/contestations-tests/api.cjs`).href)
const exportBundle = await build({ entryPoints: ['src/contestationExport.ts'], bundle: true, platform: 'node', format: 'esm', write: false })
const { contestationCsv } = await import(`data:text/javascript;base64,${Buffer.from(exportBundle.outputFiles[0].text).toString('base64')}`)
const handler = api.default.default ?? api.default
const id = '11111111-1111-4111-8111-111111111111', period = '22222222-2222-4222-8222-222222222222'
const jtPeriod = '55555555-5555-4555-8555-555555555555'
const nextPeriod = '66666666-6666-4666-8666-666666666666'
const migrationPath = 'supabase/migrations/20261218130000_contestation_partner_periods.sql'
const content = Buffer.from('%PDF-1.7\nEvidence\n%%EOF')
const hash = value => createHash('sha256').update(value).digest('hex')

test('public reservation, direct signed uploads, private review and idempotent finalization', async () => {
  const originalFetch = globalThis.fetch, originalEnv = { ...process.env }
  let record = null, admitted = true, stored = false, corrupt = false, manage = false, signedCount = 0, missingColumn = false
  const config = new Map([['imile', period], ['jt', jtPeriod]])
  const fields = { dropName: 'DROP', responsible: 'Maria', periodId: period, identifiers: ['WB1', 'SACA2'], observation: 'Conferir vídeo', files: [{ name: 'prova.pdf', type: 'application/pdf', size: content.length, digest: hash(content), identifier: 'WB1' }],
    identifierObservations: [{ identifier: 'WB1', observation: 'Entrega do pacote WB1' }, { identifier: 'SACA2', observation: 'Saca sem comprovante' }] }
  const invoke = async (body, auth = false, query = {}) => {
    let response
    await handler({ method: body ? 'POST' : 'GET', body: body?.mode === 'reserve' ? { partner: 'imile', ...body } : body, query: { ...query, __financialContestations: '1' }, headers: auth ? { authorization: 'Bearer test' } : {} }, {
      setHeader() {}, status(status) { this.statusCode = status; return this },
      json(value) { response = { status: this.statusCode, body: value }; return this },
    })

    return response
  }
  try {
    Object.assign(process.env, { SUPABASE_URL: 'https://contestations-test.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test-key' })
    globalThis.fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
      assert.equal(url.hostname, 'contestations-test.supabase.co')
      if (url.pathname.endsWith('/rpc/reserve_financial_contestation')) return Response.json(admitted)
      if (url.pathname === '/auth/v1/user') return Response.json({ id: '33333333-3333-4333-8333-333333333333' })
      if (url.pathname.endsWith('/user_profiles')) return Response.json([{ role: 'operator', is_active: true }])
      if (url.pathname.endsWith('/user_module_permissions')) return Response.json([{ screen_access_version:2,screen_access:{'/financeiro/contestacoes':manage} }])
      if (url.pathname.endsWith('/financial_contestation_open_periods')) {
        if (init?.method === 'POST') {
          const entry = JSON.parse(init.body)
          config.set(entry.partner, entry.period_id)
          return new Response(null, { status: 201 })
        }
        if (init?.method === 'DELETE') {
          config.delete(url.searchParams.get('partner').slice(3))
          return new Response(null, { status: 204 })
        }
        return Response.json([...config].map(([partner, period_id]) => ({ partner, period_id })))
      }
      if (url.pathname.endsWith('/financial_contestation_period_catalog')) {
        const all = [{ id: period, label: '35. 1Q', partner: 'imile' }, { id: nextPeriod, label: '35. 2Q', partner: 'imile' }, { id: jtPeriod, label: '35. 1Q', partner: 'jt' }]
        const byId = url.searchParams.get('id'), byPartner = url.searchParams.get('partner')
        return Response.json(all.filter(p => (!byId || byId.includes(p.id)) && (!byPartner || byPartner === `eq.${p.partner}`)))
      }
      if (url.pathname.endsWith('/financial_contestations')) {
        if (missingColumn && url.searchParams.get('select')?.includes('identifier_observations')) return Response.json({ code: '42703' }, { status: 400 })
        if (init?.method === 'POST') {
          if (missingColumn) return Response.json({ code: 'PGRST204', message: 'observation column missing' }, { status: 400 })
          record = { status: 'uploading', ...JSON.parse(init.body) }; return Response.json(record)
        }
        if (init?.method === 'PATCH') { Object.assign(record, JSON.parse(init.body)); return Response.json([record]) }
        return Response.json(record ? [record] : [])
      }
      if (url.pathname.includes('/storage/v1/object/upload/sign/')) { signedCount++; return Response.json({ url: '/signed?token=signed-token' }) }
      if (url.pathname.includes('/storage/v1/object/sign/')) return Response.json({ signedURL: '/private-download' })
      if (url.pathname.includes('/storage/v1/object/financial-contestations/')) return stored ? new Response(corrupt ? Buffer.from('not a PDF') : content) : Response.json({ message: 'not found' }, { status: 404 })
      throw new Error(`Unexpected ${url.pathname}`)
    }
    const publicPeriods = await invoke(undefined, false, { public: 'periods' })
    assert.deepEqual(publicPeriods.body, { periods: [{ id: period, label: '35. 1Q', partner: 'imile' }, { id: jtPeriod, label: '35. 1Q', partner: 'jt' }] })
    assert.deepEqual((await invoke(undefined, false, { public: 'periods', partner: 'jt' })).body.periods.map(p => p.id), [jtPeriod])
    assert.equal((await invoke({ mode: 'reserve', clientId: id, ...fields, periodId: nextPeriod })).status, 410)
    assert.equal((await invoke({ mode: 'reserve', clientId: id, ...fields, partner: 'jt' })).status, 410)
    assert.equal((await invoke({ mode: 'reserve', clientId: id, ...fields, files: [{ ...fields.files[0], size: 26214401 }] })).status, 400)
    admitted = false
    assert.equal((await invoke({ mode: 'reserve', clientId: id, ...fields })).status, 429)
    admitted = true
    const reserved = await invoke({ mode: 'reserve', clientId: id, ...fields })
    assert.equal(reserved.status, 200, JSON.stringify(reserved))
    assert.equal(reserved.body.uploads.length, 1)
    assert.equal(signedCount, 1)
    assert.equal((await invoke({ mode: 'reserve', clientId: id, ...fields })).body.protocol, id)
    assert.equal((await invoke({ mode: 'reserve', clientId: id, ...fields, responsible: 'Another' })).status, 409)
    assert.equal((await invoke({ mode: 'reserve', clientId: id, ...fields, identifierObservations: [{ identifier: 'WB1', observation: 'Alterada' }] })).status, 409)
    const finish = { mode: 'finalize', clientId: id, contentHash: hash(JSON.stringify(fields)) }
    assert.equal((await invoke(finish)).status, 409)
    stored = true
    config.set('imile', nextPeriod)
    assert.equal((await invoke(finish)).status, 410, 'a period rotated during upload cannot finalize')
    config.set('imile', period)
    corrupt = true
    assert.equal((await invoke(finish)).status, 409)
    corrupt = false
    assert.deepEqual((await invoke(finish)).body, { status: 'pending', protocol: id })
    assert.deepEqual((await invoke(finish)).body, { status: 'pending', protocol: id })
    assert.equal((await invoke(undefined)).status, 401)
    assert.equal((await invoke({ mode: 'download', id, fileIndex: 0 })).status, 401)
    assert.equal((await invoke({ mode: 'preview', id, fileIndex: 0 })).status, 401)
    assert.equal((await invoke({ mode: 'set-period', partner: 'imile', periodId: nextPeriod }, true)).status, 403)
    assert.equal((await invoke({ mode: 'review', id, status: 'reviewed', note: 'Conferido' }, true)).status, 403)
    manage = true
    assert.equal((await invoke({ mode: 'review', id, status: 'reviewed', note: 'Conferido' }, true)).status, 200)
    assert.equal(record.status, 'reviewed')
    assert.equal(record.financial_period_id, period)
    assert.equal(record.observation, 'Conferir vídeo')
    assert.deepEqual(record.identifier_observations, fields.identifierObservations)
    assert.equal(record.files[0].identifier, 'WB1')
    assert.equal(record.amount, undefined)
    assert.equal((await invoke({ mode: 'review', id, status: 'rejected', note: 'Novo' }, true)).status, 409)
    assert.equal((await invoke(undefined, true)).body.submissions.length, 1)
    assert.equal((await invoke(undefined, true, { export: '1', drop: 'DROP', periodId: period })).body.submissions.length, 1)
    assert.equal((await invoke({ mode: 'download', id, fileIndex: 0 }, true)).status, 200)
    assert.equal((await invoke({ mode: 'preview', id, fileIndex: 0 }, true)).status, 400, 'non-video is download-only')
    assert.equal((await invoke({ mode: 'set-period', partner: 'imile', periodId: jtPeriod }, true)).status, 400)
    assert.equal((await invoke({ mode: 'set-period', partner: 'imile', periodId: nextPeriod }, true)).status, 200)
    assert.equal((await invoke(finish)).status, 200, 'already accepted retries remain idempotent after rotation')
    assert.deepEqual((await invoke(undefined, false, { public: 'periods', partner: 'imile' })).body.periods.map(p => p.id), [nextPeriod])
    assert.equal((await invoke({ mode: 'set-period', partner: 'imile', periodId: null }, true)).status, 200)
    assert.deepEqual((await invoke(undefined, false, { public: 'periods', partner: 'imile' })).body.periods, [])
    config.set('imile', period)
    assert.equal((await invoke(undefined, true, { export: '1', drop: 'DROP', periodId: 'invalid' })).status, 400)
    record = null; missingColumn = true
    assert.match((await invoke({ mode: 'reserve', clientId: '44444444-4444-4444-8444-444444444444', ...fields })).body.error, /20261210130500_contestation_identifier_observations/)
    assert.match((await invoke(undefined, true)).body.error, /20261210130500_contestation_identifier_observations/)
  } finally {
    globalThis.fetch = originalFetch
    for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key]
    Object.assign(process.env, originalEnv)
  }
})

test('Hobby cap and rewrite route contestations through the financial invoice function', async () => {
  const entries = (await readdir('api', { recursive: true })).filter(name => /\.(?:[cm]?js|ts|py|go|rb|php)$/.test(name) && !name.endsWith('.d.ts'))
  assert.ok(entries.length <= 12, `${entries.length} serverless function entrypoints`)
  assert.ok(!entries.includes('financial/contestations.ts'))
  const config = JSON.parse(await readFile('vercel.json', 'utf8'))
  assert.deepEqual(config.rewrites[1], { source: '/api/financial/contestations', destination: '/api/financial/invoices?__financialContestations=1' })
  assert.deepEqual(config.rewrites.at(-1), { source: '/(.*)', destination: '/index.html' })
})

test('contestation migration restricts anonymous tables/storage, enforces quota and never writes payments', async () => {
  const db = new PGlite()
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table public.user_profiles(id uuid primary key);
      create table public.financial_views(id uuid primary key, is_active boolean not null default true);
      create table public.financial_periods(id uuid primary key, label text default '35. 1Q', partner text default 'Legacy responsible', logistics_partner text default 'IMILE DELIVERY BRAZIL LTDA', is_active boolean not null default true, financial_view_id uuid);
      create table public.jt_financial_views(like public.financial_views including all);
      create table public.jt_financial_periods(like public.financial_periods including all);
      create schema storage;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
      alter table storage.objects enable row level security;
      grant usage on schema storage to anon,authenticated,service_role;
      grant all on storage.objects to anon,authenticated,service_role;
      create policy broad_storage on storage.objects for all to anon,authenticated using(true) with check(true);`)
    await db.exec(await readFile('supabase/migrations/20261203120000_financial_contestations.sql', 'utf8'))
    await db.exec(await readFile('supabase/migrations/20261203230000_contestation_observations.sql', 'utf8'))
    await db.exec(await readFile('supabase/migrations/20261226174000_contestation_video_50mb.sql', 'utf8'))
    const bucket = (await db.query("select public,file_size_limit,allowed_mime_types from storage.buckets where id='financial-contestations'")).rows[0]
    assert.equal(bucket.public, false)
    assert.equal(Number(bucket.file_size_limit), 52428800)
    assert.equal(bucket.allowed_mime_types.length, 7)
    await db.exec(`insert into public.financial_periods(id) values('${period}')`)
    await db.exec('set role anon')
    await assert.rejects(db.exec('select * from public.financial_contestations'), /permission denied/)
    await assert.rejects(db.exec(`select public.reserve_financial_contestation('${'a'.repeat(64)}')`), /permission denied/)
    await assert.rejects(db.exec("insert into storage.objects(bucket_id,name) values('financial-contestations','forged')"), /row-level security/)
    await db.exec("insert into storage.objects(bucket_id,name) values('other','permitted')")
    await db.exec('reset role; set role service_role')
    const bucketKey = 'a'.repeat(64)
    assert.equal((await db.query(`select public.reserve_financial_contestation('${bucketKey}') as admitted`)).rows[0].admitted, true)
    assert.equal((await db.query("select attempts from public.financial_contestation_limits where bucket='global'")).rows[0].attempts, 1)
    const insert = `insert into public.financial_contestations(id,content_hash,financial_period_id,period_label,drop_name,responsible,identifiers,files)
      values('${id}','${'a'.repeat(64)}','${period}','35. 1Q','DROP','Maria','["WB1","SACA2"]','[]')`
    await db.exec(insert)
    await db.exec(`update public.financial_contestations set observation='Observacao antiga',files='[{"name":"antigo.pdf"}]' where id='${id}'; reset role`)
    const migration = await readFile('supabase/migrations/20261210130500_contestation_identifier_observations.sql', 'utf8')
    await db.exec(migration)
    await db.exec(migration)
    await db.exec('set role service_role')
    const legacy = (await db.query('select identifiers,observation,files,identifier_observations from public.financial_contestations')).rows[0]
    assert.deepEqual(legacy, { identifiers: ['WB1', 'SACA2'], observation: 'Observacao antiga', files: [{ name: 'antigo.pdf' }], identifier_observations: [] })
    const observations = [{ identifier: 'WB1', observation: 'Entrega confirmada' }, { identifier: 'SACA2', observation: 'Saca devolvida' }]
    await db.query('update public.financial_contestations set identifier_observations=$1::jsonb where id=$2', [JSON.stringify(observations), id])
    assert.deepEqual((await db.query('select identifier_observations from public.financial_contestations')).rows[0].identifier_observations, observations)
    for (const invalid of [{}, null, [{ identifier: 'OUTRO', observation: 'Sem pacote' }], [observations[0], observations[0]], [{ identifier: 'WB1', observation: 'a'.repeat(2001) }], [{ identifier: 'WB1', observation: 123 }]]) {
      await assert.rejects(db.query('update public.financial_contestations set identifier_observations=$1::jsonb where id=$2', [JSON.stringify(invalid), id]), /check constraint|not-null constraint/)
    }
    await assert.rejects(db.exec(`update public.financial_contestations set observation=repeat('a',2001) where id='${id}'`), /check constraint/)
    await assert.rejects(db.exec(`update public.financial_contestations set status='reviewed' where id='${id}'`), /check constraint/)
    await db.exec(`update public.financial_contestations set status='pending',received_at=now() where id='${id}'`)
    assert.equal((await db.query('select status from public.financial_contestations')).rows[0].status, 'pending')
    await db.exec('reset role')
    await db.exec(await readFile(migrationPath, 'utf8'))
    assert.deepEqual((await db.query('select partner,period_label,status,observation from public.financial_contestations')).rows,
      [{ partner: 'imile', period_label: '35. 1Q', status: 'pending', observation: 'Observacao antiga' }])
    await db.exec('set role anon')
    await assert.rejects(db.exec('select * from public.financial_contestation_open_periods'), /permission denied/)
    await db.exec(`reset role;
      insert into public.financial_periods(id) values ('${nextPeriod}');
      insert into public.jt_financial_periods(id) values ('${jtPeriod}');
      set role service_role`)
    const newId = '77777777-7777-4777-8777-777777777777'
    const newInsert = (col, value, partner, files) => `insert into public.financial_contestations(id,content_hash,${col},period_label,drop_name,responsible,identifiers,files,partner)
      values('${newId}','${'a'.repeat(64)}','${value}','35. 1Q','TEST','Synthetic','["WB1"]','${JSON.stringify(Array(files).fill({ name: 'synthetic.pdf' }))}','${partner}')`
    await assert.rejects(db.exec(newInsert('financial_period_id', period, 'imile', 10)), /CONTESTATION_PERIOD_CLOSED/)
    await db.exec(`insert into public.financial_contestation_open_periods values ('imile','${period}'),('jt','${jtPeriod}')`)
    await assert.rejects(db.exec(`insert into public.financial_contestation_open_periods values ('imile','${nextPeriod}')`), /duplicate key/)
    await assert.rejects(db.exec(newInsert('financial_period_id', nextPeriod, 'imile', 10)), /CONTESTATION_PERIOD_CLOSED/)
    await assert.rejects(db.exec(newInsert('jt_financial_period_id', jtPeriod, 'jt', 11)), /check constraint/)
    await db.exec(newInsert('jt_financial_period_id', jtPeriod, 'jt', 10))
    await db.exec(`delete from public.financial_contestation_open_periods where partner='jt'`)
    await assert.rejects(db.exec(`update public.financial_contestations set status='pending',received_at=now() where id='${newId}'`), /CONTESTATION_PERIOD_CLOSED/)
    assert.deepEqual((await db.query("select label from public.financial_contestation_history_periods")).rows, [{ label: '35. 1Q' }])
    assert.equal((await db.query("select count(*) from pg_tables where schemaname='public' and tablename like 'financial_payment%'")).rows[0].count, 0)
  } finally { await db.close() }
})

test('multiple identifiers and evidence reject duplicates, disguised files and excessive count', () => {
  const base = { dropName: 'DROP', responsible: 'Maria', periodId: period, identifiers: ['WB1', 'SACA2'], observation: '', files: [] }
  const { validateContestation: validate, evidenceMatches: matches } = module
  assert.deepEqual(validate(base).identifiers, ['WB1', 'SACA2'])
  assert.equal(validate({ ...base, dropName: ' drop ' }).dropName, 'DROP')
  assert.deepEqual(validate({ ...base, identifierObservations: [] }), validate(base), 'legacy content hashes remain unchanged without item observations')
  assert.deepEqual(validate({ ...base, identifierObservations: [{ identifier: 'WB1', observation: '  Texto do WB1  ' }] }).identifierObservations, [{ identifier: 'WB1', observation: 'Texto do WB1' }])
  for (const identifierObservations of [null, {}, [{ identifier: 'OUTRO', observation: 'Texto' }], [{ identifier: 'WB1', observation: 123 }], [{ identifier: 'WB1', observation: 'a'.repeat(2001) }], [{ identifier: 'WB1', observation: 'A' }, { identifier: 'WB1', observation: 'B' }]]) {
    assert.throws(() => validate({ ...base, identifierObservations }), /observação/)
  }
  assert.throws(() => validate({ ...base, identifiers: ['WB1', 'wb1'] }))
  assert.throws(() => validate({ ...base, files: [{ name: 'a.pdf', type: 'application/pdf', size: 1, digest: hash(content), identifier: 'OTHER' }] }), /Waybill ou saca/)
  const boundary = { name: 'a.pdf', type: 'application/pdf', size: 26214400, digest: hash(content), identifier: 'WB1' }
  assert.equal(validate({ ...base, files: Array(10).fill(boundary) }).files.length, 10)
  assert.throws(() => validate({ ...base, files: [{ ...boundary, size: boundary.size + 1 }] }), /25 MB/)
  for (const [name, type] of [['prova.mp4', 'video/mp4'], ['prova.mov', 'video/quicktime'], ['prova.webm', 'video/webm']]) {
    const video = { ...boundary, name, type, size: 52428800 }
    assert.equal(validate({ ...base, files: [video] }).files[0].size, 52428800)
    assert.throws(() => validate({ ...base, files: [{ ...video, size: video.size + 1 }] }), /50 MB/)
  }
  assert.throws(() => validate({ ...base, files: Array(11).fill(boundary) }), /10 arquivos/)
  assert.throws(() => validate({ ...base, observation: 'a'.repeat(2001) }))
  assert.equal(matches(content, 'application/pdf'), true)
  assert.equal(matches(Buffer.from('not a PDF'), 'application/pdf'), false)
})

test('CSV associates each evidence with one code and neutralizes spreadsheet formulas', () => {
  const csv = contestationCsv([{ id, financial_period_id: period, drop_name: 'DROP', responsible: 'Maria', period_label: '35. 1Q',
    identifiers: ['WB1', '=HYPERLINK("bad")'], observation: '=SUM(1+1)', status: 'pending', created_at: '2026-12-03T00:00:00Z',
    files: [{ name: 'prova.pdf', size: content.length, digest: hash(content), identifier: 'WB1' }] }])
  assert.match(csv, /DROP_WB1_11111111_1_prova\.pdf/)
  assert.match(csv, /"'=SUM\(1\+1\)"/)
  assert.match(csv, /"'=HYPERLINK\(""bad""\)"/)
  assert.match(csv, /"'=HYPERLINK\(""bad""\)";"'=SUM\(1\+1\)";"";""/)
})

test('CSV preserves separate notes for each code, repeated evidence and legacy unmapped files', () => {
  const record = { id, financial_period_id: period, drop_name: 'DROP', responsible: 'Maria', period_label: '35. 1Q',
    identifiers: ['WB1', 'SACA2', 'SEM-ARQUIVO'], observation: 'Observacao geral', status: 'pending', created_at: '2026-12-10T00:00:00Z',
    identifier_observations: [{ identifier: 'WB1', observation: 'Primeiro; "pacote"\nrecebido' }, { identifier: 'SACA2', observation: '=SUM(1+1)' }, { identifier: 'SEM-ARQUIVO', observation: 'Sem video' }],
    files: [{ name: 'a.mp4', identifier: 'WB1' }, { name: 'b.mp4', identifier: 'WB1' }, { name: 'c.pdf', identifier: 'SACA2' }, { name: 'antigo.pdf' }] }
  const rows = Papa.parse(contestationCsv([record]), { header: true, delimiter: ';', skipEmptyLines: true }).data
  assert.deepEqual(rows.map(row => [row['Waybill ou saca'], row['Observações do Waybill/saca']]), [
    ['WB1', 'Primeiro; "pacote" recebido'], ['WB1', 'Primeiro; "pacote" recebido'], ['SACA2', "'=SUM(1+1)"], ['SEM-ARQUIVO', 'Sem video'], ['Código não informado', ''],
  ])
  assert.ok(rows.every(row => row['Observações gerais'] === 'Observacao geral'))
  assert.equal(rows[3]['Arquivo no ZIP'], '')
  assert.match(rows[4]['Arquivo no ZIP'], /sem_codigo/)
  delete record.identifier_observations
  assert.ok(Papa.parse(contestationCsv([record]), { header: true, delimiter: ';', skipEmptyLines: true }).data.every(row => row['Observações do Waybill/saca'] === ''))
})
