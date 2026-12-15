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

test("database rejects unauthorised and invalid batches and preserves existing Last Mile registrations", async () => {
  const db = new PGlite();
  const id = "11111111-1111-4111-8111-111111111111";
  try {
    await db.exec(`
      create role anon; create role authenticated; create schema auth;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.user', true), '')::uuid $$;
      create function public.is_active_user() returns boolean language sql as $$ select current_setting('test.active', true) = 'yes' $$;
      create function public.has_module_permission(p text) returns boolean language sql as $$ select current_setting('test.' || p, true) = 'yes' $$;
      create table public.drops(name text, cpf text, email text, phone text, alternate_phone text,
        registration_type text, status text, created_by uuid, is_active boolean default true);
      insert into public.drops(name,cpf,registration_type,status,is_active) values
        ('Original','012.345.678-90','last_mile','ATIVO',false),
        ('Drop não é motorista','12345678909','drop_off','ATIVO',true);
    `);
    const migration = await readFile("supabase/migrations/20261215194500_last_mile_driver_import.sql", "utf8");
    await db.exec(migration); await db.exec(migration);
    const invoke = rows => db.query("select public.import_last_mile_drivers($1::jsonb) as result", [JSON.stringify(rows)]);
    const payload = [{name:"Outro nome", cpf:first}, {name:"Novo", cpf:second}];
    await db.exec("set role anon");
    await assert.rejects(invoke(payload), /permission denied/i);
    await db.exec(`reset role; set role authenticated; set test."user" = '${id}'; set test.active = 'yes'; set test.cadastros_view = 'yes'`);
    await assert.rejects(invoke(payload), /Sem permissao/);
    await db.exec("set test.cadastros_create = 'yes'");
    await assert.rejects(invoke([...payload, {name:"Inválido", cpf:"11111111111"}]), /Confira nome/);
    await assert.rejects(invoke([payload[1], payload[1]]), /repetidos/);
    assert.deepEqual((await invoke(payload)).rows[0].result, { inserted: 1, skipped: 1 });
    assert.deepEqual((await invoke(payload)).rows[0].result, { inserted: 0, skipped: 2 });
    await db.exec("reset role");
    assert.deepEqual((await db.query("select name,status,is_active,created_by from drops where registration_type='last_mile' order by name")).rows, [
      { name: "Novo", status: "INTERESSADO", is_active: true, created_by: id },
      { name: "Original", status: "ATIVO", is_active: false, created_by: null },
    ]);
  } finally { await db.close(); }
});
