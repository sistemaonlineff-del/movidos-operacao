import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { buildSync } from "esbuild";
import * as XLSX from "xlsx";

const { outputFiles } = buildSync({ entryPoints: ["src/lastMileImportData.ts"], bundle: true, packages: "external", platform: "node", format: "cjs", write: false });
const compiled = { exports: {} };
new Function("require", "module", "exports", outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const { parseDriverImport, driverImportColumns } = compiled.exports;
const first = "01234567890";
const second = "12345678909";
function workbook(rows, sheet = "Motoristas") {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([driverImportColumns, ...rows]), sheet);
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

test("provided private Feishu workbook has 35 importable rows and five visible pending lines", {skip:!process.env.FEISHU_WORKBOOK}, async()=>{
  const records=parseDriverImport(await readFile(process.env.FEISHU_WORKBOOK));
  assert.equal(records.length,40);
  assert.equal(records.filter(row=>!row.errors.length).length,35);
  assert.deepEqual(records.filter(row=>row.errors.length).map(row=>row.line),[2,3,5,32,39]);
});

test("preview keeps leading zeros, rejects bad and repeated data and refuses closing workbook sheets", () => {
  const records = parseDriverImport(workbook([
    ["Motorista A", "012.345.678-90", "driver@example.invalid", "(11) 99999-9999"],
    [],
    ["Motorista B", first],
    ["Motorista C", "11111111111", "nao-e-email", "123"],
  ]));
  assert.equal(records[0].driver.cpf, first);
  assert.deepEqual(records.map(r => [r.line, r.errors.length]), [[2, 0], [4, 1], [5, 3]]);
  assert.match(records[1].errors[0], /repetido/);
  assert.throws(() => parseDriverImport(workbook([], "BASE DE DADOS")), /aba "Motoristas"/);
});

test("pending rows can be corrected without resubmitting prior rows or bypassing duplicate checks", () => {
  const buffer = workbook([["Pronto", first], ["Corrigir", "invalido", "invalido", "123"]])
  const [pending] = parseDriverImport(buffer, {}, new Set([2]))
  assert.equal(pending.line, 3)
  assert.equal(pending.fields.CPF, "invalido")
  const correction = { Nome: "Corrigido", CPF: second, "E-mail": "driver@example.invalid", "Telefone 1": "11999999999" }
  const [corrected] = parseDriverImport(buffer, { 3: correction }, new Set([2]))
  assert.deepEqual(corrected.errors, [])
  assert.equal(corrected.driver.cpf, second)
  const [duplicate] = parseDriverImport(buffer, { 3: { ...correction, CPF: first } }, new Set([2]))
  assert.match(duplicate.errors[0], /repetido/)
})

test("Feishu maps real fields, ignores attachments and keeps invalid rows pending without fabricating values", () => {
  const book=XLSX.utils.book_new();
  const headers=['NOME COMPLETO','CPF','EMAIL','CELULAR','CNPJ','CHAVE PIX','CHAVE PIX 2','Tipo de veículo','CNH','DATA DE EMISSÃO DA CNH','Nº DE CONTA CORRENTE'];
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([headers,
    ['F Motorista teste','012.345.678-90',' driver@example.invalid ','(11) 99999-0000','11.222.333/0001-81','CELULAR ','11999990000','Carro de Passeio','https://example.invalid/photo','01/12/2020','00123-4'],
    ['Pendente','11111111111','invalido','123','123','','','Moto'],
    ['Outro',second,'','','','EMAIL','other@example.invalid','Moto, Carro'],
  ]),'cadastro de motoristas');
  const records=parseDriverImport(XLSX.write(book,{type:'buffer',bookType:'xlsx'}));
  assert.equal(records.filter(row=>!row.errors.length).length,2);
  assert.equal(records[1].line,3);assert.equal(records[1].errors.length,4);
  const firstDriver=records[0].driver;
  assert.equal(firstDriver.cpf,first);assert.equal(firstDriver.cnpj,'11222333000181');
  assert.equal(firstDriver.name,'F Motorista teste');assert.equal(firstDriver.email,'driver@example.invalid');
  assert.equal(firstDriver.pix_key,'11999990000');assert.equal(firstDriver.pix_key_type,'Telefone');
  assert.equal(firstDriver.vehicle_type,'Carro');assert.equal(firstDriver.cnh_issued_at,'2020-12-01');assert.equal(firstDriver.bank_account,'00123-4');
  assert.equal(JSON.stringify(firstDriver).includes('https://'),false);
  assert.equal(records[2].driver.vehicle_type,'Outro');assert.match(records[2].driver.notes,/Moto, Carro/);
  assert.ok(records[0].warnings.length);
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([driverImportColumns]),'Motoristas');
  assert.throws(()=>parseDriverImport(XLSX.write(book,{type:'buffer',bookType:'xlsx'})),/duplicadas/);
});

test("database rejects unauthorised and invalid batches and preserves existing Last Mile registrations", async () => {
  const db = new PGlite();
  const id = "11111111-1111-4111-8111-111111111111";
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.user', true), '')::uuid $$;
      create function public.is_active_user() returns boolean language sql as $$ select current_setting('test.active', true) = 'yes' $$;
      create function public.has_module_permission(p text) returns boolean language sql as $$ select current_setting('test.' || p, true) = 'yes' $$;
      create function public.has_screen_access(p text) returns boolean language sql as $$ select p='/last-mile-varzea/importar-motoristas' and coalesce(current_setting('test.import',true),'no')='yes' $$;
      create table public.drops(name text, cpf text, email text, phone text, alternate_phone text,
        registration_type text, status text, created_by uuid, is_active boolean default true,
        cnpj text,pix_key text,pix_key_type text,pix_holder_name text,vehicle_type text,cnh_issued_at date,
        cnh_registration text,vehicle_plate text,bank_name text,bank_branch text,bank_account text,notes text);
      insert into public.drops(name,cpf,registration_type,status,is_active) values
        ('Original','012.345.678-90','last_mile','ATIVO',false),
        ('Drop não é motorista','12345678909','drop_off','ATIVO',true);
    `);
    const migration = await readFile("supabase/migrations/20261216173000_feishu_driver_import.sql", "utf8");
    await db.exec(migration); await db.exec(migration);
    const invoke = rows => db.query("select public.import_last_mile_drivers($1::jsonb) as result", [JSON.stringify(rows)]);
    const payload = [{name:"Outro nome", cpf:first}, {name:"Novo", cpf:second,cnpj:'11222333000181',pix_key:'pix@example.invalid',pix_key_type:'E-mail',vehicle_type:'Moto',cnh_issued_at:'2020-12-01',bank_account:'01234-5'}];
    await db.exec("set role anon");
    await assert.rejects(invoke(payload), /permission denied/i);
    await db.exec(`reset role; set role authenticated; set test."user" = '${id}'; set test.active = 'yes'; set test.cadastros_view = 'yes'`);
    await assert.rejects(invoke(payload), /Sem permissao/);
    await db.exec("set test.cadastros_create = 'yes'");
    await assert.rejects(invoke(payload), /Sem permissao/);
    await db.exec("set test.import = 'yes'");
    await assert.rejects(invoke([...payload, {name:"Inválido", cpf:"11111111111"}]), /Confira nome/);
    await assert.rejects(invoke([payload[1], payload[1]]), /repetidos/);
    assert.deepEqual((await invoke(payload)).rows[0].result, { inserted: 1, skipped: 1 });
    assert.deepEqual((await invoke(payload)).rows[0].result, { inserted: 0, skipped: 2 });
    await db.exec("reset role");
    assert.deepEqual((await db.query("select cnpj,pix_key,pix_key_type,pix_holder_name,vehicle_type,bank_account,cnh_issued_at::text from drops where name='Novo'")).rows[0],
      {cnpj:'11222333000181',pix_key:'pix@example.invalid',pix_key_type:'E-mail',pix_holder_name:'Novo',vehicle_type:'Moto',bank_account:'01234-5',cnh_issued_at:'2020-12-01'});
    assert.deepEqual((await db.query("select name,status,is_active,created_by from drops where registration_type='last_mile' order by name")).rows, [
      { name: "Novo", status: "INTERESSADO", is_active: true, created_by: id },
      { name: "Original", status: "ATIVO", is_active: false, created_by: null },
    ]);
  } finally { await db.close(); }
});
