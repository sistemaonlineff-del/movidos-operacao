import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { test } from "node:test";
import { buildSync } from "esbuild";
import * as XLSX from "xlsx";

const bundle = buildSync({ entryPoints: ["src/lastMileClosingData.ts"], bundle: true, packages: "external", platform: "node", format: "cjs", write: false });
const compiled = { exports: {} };
new Function("require", "module", "exports", bundle.outputFiles[0].text)(createRequire(import.meta.url), compiled, compiled.exports);
const domain = compiled.exports;
const headers = ["Número de pedido JMS", "Responsável pela entrega", "Código entregador", "Horário da entrega"];
const sample = ["001", "F Ana Teste", "0001", new Date("2026-11-20T12:00:00Z")];
function workbook(rows, sheet = "BASE DE DADOS", pnr) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, ...rows]), sheet);
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Bônus"], [9999]]), "BÔNUS APLICADO");
  if (pnr) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Solicitante", "Número do Pedido JMS", "ID Funcionário", "Entregador", "Valor da Multa PNR", "Valor Total do Desconto"], ...pnr]), "DESCONTOS PNR");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

test("deducts the PNR total only from matching drivers and ignores the total footer", () => {
  const rows = [
    ["Base", "PNR01", "0001", "Ana Teste", 900, 0.21],
    ["Base", "PNR02", "0001", "F Ana Teste", 900, "R$ 1,34"],
    ["Base", "PNR03", "0002", "Outro Teste", 900, 15],
    ["Base", "PNR04", "0001", "Nome diferente", 900, 20],
    ["TOTAL GERAL", "", "", "", "", 36.55],
  ];
  const closing = domain.parseLastMileClosing(workbook([sample], "BASE DE DADOS", rows));
  assert.deepEqual(closing.drivers.map(({ grossCents, pnrCents, cents }) => [grossCents, pnrCents, cents]), [[240, 155, 85]]);
  assert.deepEqual(closing.pendingPnr.map(({ code, cents }) => [code, cents]), [["0002", 1500], ["0001", 2000]]);
  assert.throws(() => domain.parseLastMileClosing(workbook([sample], "BASE DE DADOS", [rows[0], rows[0]])), /pedido JMS repetido/);
  assert.throws(() => domain.parseLastMileClosing(workbook([sample], "BASE DE DADOS", [[...rows[0].slice(0, 5), ""]])), /Valor Total do Desconto/);
});

test("the December private workbook applies only the 13 matched discounts", { skip: !process.env.LAST_MILE_PNR_WORKBOOK }, async () => {
  const closing = domain.parseLastMileClosing(await readFile(process.env.LAST_MILE_PNR_WORKBOOK));
  assert.equal(closing.packageCount, 26418);
  assert.equal(closing.drivers.length, 32);
  for (const [field, expected] of [["grossCents", 6438170], ["pnrCents", 136097], ["cents", 6302073]]) {
    assert.equal(closing.drivers.reduce((total, driver) => total + driver[field], 0), expected);
  }
  assert.deepEqual(closing.pendingPnr.map(row => row.cents), [11058]);
});

test("groups by JMS driver code and charges Saturday and holiday as regular, Sunday as premium", () => {
  const closing = domain.parseLastMileClosing(workbook([sample, ["002", "F Ana Teste", "0001", "21/11/2026 12:30"], ["003", "F Ana Teste", "0001", "2026-11-22T23:00:00-03:00"], ["004", "F Ana Teste", "0002", "22/11/2026"]]));
  assert.equal(closing.packageCount, 4);
  assert.deepEqual(closing.drivers.map(driver => [driver.code, driver.regular, driver.sunday, driver.cents]), [["0001", 2, 1, 770], ["0002", 0, 1, 290]]);
  assert.deepEqual(closing.drivers[0].days, { "2026-11-20": 1, "2026-11-21": 1, "2026-11-22": 1 });
});

test("rejects duplicate orders, non-existent dates, inconsistent drivers and mixed periods", () => {
  assert.throws(() => domain.parseLastMileClosing(workbook([sample, sample])), /pedido JMS repetido/);
  assert.throws(() => domain.parseLastMileClosing(workbook([["001", "Ana", "0001", "31/11/2026"]])), /data da entrega/);
  assert.throws(() => domain.parseLastMileClosing(workbook([sample, ["002", "Bia", "0001", "20/11/2026"]])), /nomes diferentes/);
  assert.throws(() => domain.parseLastMileClosing(workbook([sample, ["002", "Ana", "0002", "15/11/2026"]])), /mais de uma quinzena/);
  assert.throws(() => domain.parseLastMileClosing(workbook([sample], "OUTRA ABA")), /BASE DE DADOS/);
});

test("suggests a recipient only for a unique full-name match, ignoring the JMS prefix", () => {
  const contact = { id: "a", name: "Ana Têste", email: "ana@example.invalid" };
  assert.equal(domain.suggestedDriver("F ANA TESTE", [contact]), "a");
  assert.equal(domain.suggestedDriver("F ANA", [contact]), "");
  assert.equal(domain.suggestedDriver("F ANA TESTE", [contact, { ...contact, id: "b", name: "F Ana Teste" }]), "");
});

test("optional private workbook reconciles with the daily closing totals", { skip: !process.env.LAST_MILE_CLOSING_WORKBOOK }, async () => {
  const closing = domain.parseLastMileClosing(await readFile(process.env.LAST_MILE_CLOSING_WORKBOOK));
  assert.equal(closing.packageCount, 8814);
  assert.equal(closing.drivers.length, 22);
  assert.deepEqual(closing.days.map(day => closing.drivers.reduce((n, driver) => n + (driver.days[day] ?? 0), 0)),
    [475, 519, 545, 310, 998, 471, 367, 736, 602, 425, 710, 632, 787, 663, 574]);
  assert.equal(closing.drivers.reduce((n, driver) => n + driver.sunday, 0), 1030);
  assert.equal(closing.drivers.reduce((n, driver) => n + driver.cents, 0), 2166860);
});
