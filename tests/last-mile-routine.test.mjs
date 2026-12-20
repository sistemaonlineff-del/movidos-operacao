import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PGlite } from '@electric-sql/pglite'

test('Last Mile routine shares current checks and SLA summaries only with authorized users', async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth; create schema storage;
      create function auth.uid() returns uuid language sql as $$ select current_setting('test.user')::uuid $$;
      create function public.has_screen_access(path text) returns boolean language sql as $$
        select current_setting('test.allowed',true) = 'yes' and path in ('/last-mile-varzea/checklist-diario','/financeiro/jt/indicadores')
      $$;
      grant usage on schema auth,storage to authenticated,anon;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text);
      alter table storage.objects enable row level security;
      grant select,insert,delete on storage.objects to authenticated,anon;
    `)
    const migration = await readFile('supabase/migrations/20261220110000_last_mile_routine.sql', 'utf8')
    await db.exec(migration); await db.exec(migration)
    await db.exec(`set role authenticated; set test.allowed='yes'; set test."user"='11111111-1111-4111-8111-111111111111';
      insert into last_mile_daily_checks(task,done) values('dds',true);
      insert into jt_sla_daily values('2026-12-01',3,2,'[{"name":"Atraso","count":1}]');
    `)
    await db.exec(`set test."user"='22222222-2222-4222-8222-222222222222'`)
    assert.deepEqual((await db.query('select task,done from last_mile_daily_checks')).rows,[{task:'dds',done:true}])
    assert.equal((await db.query('select delivered from jt_sla_daily')).rows[0].delivered,2)
    await assert.rejects(db.exec(`insert into last_mile_daily_checks(day,task,done) values('2000-01-01','dds',true)`), /row-level security/)
    const path = '22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333.pdf'
    await db.query(`insert into storage.objects values('last-mile-training',$1)`,[path])
    await db.query(`insert into last_mile_training_files(path,subject,filename) values($1,'Treinamento','teste.pdf')`,[path])
    assert.equal((await db.query(`delete from storage.objects where name=$1 returning name`,[path])).rows.length,0)
    await db.exec(`set test.allowed='no'`)
    for (const table of ['last_mile_daily_checks','jt_sla_daily','last_mile_training_files','storage.objects']) {
      assert.equal((await db.query(`select * from ${table}`)).rows.length,0)
    }
  } finally { await db.close() }
})
