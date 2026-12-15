import * as XLSX from "xlsx";

export const driverImportColumns = ["Nome", "CPF", "E-mail", "Telefone 1", "Telefone 2"];
export const driverImportLimit = 500;
const sheetName = "Motoristas";
const key = (value: string) => value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const emailFormat = /^[^\s<>@,;:"]+@[^\s<>@,;:"]+\.[^\s<>@,;:"]+$/;

function validCpf(cpf: string) {
  if (!/^[0-9]{11}$/.test(cpf) || /^([0-9])\1+$/.test(cpf)) return false;
  return [9, 10].every(length => {
    const sum = [...cpf.slice(0, length)].reduce((acc, digit, index) => acc + Number(digit) * (length + 1 - index), 0);
    return (sum * 10) % 11 % 10 === Number(cpf[length]);
  });
}

export function driverImportTemplate() {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([driverImportColumns]);
  sheet["!cols"] = [34, 19, 36, 23, 23].map(wch => ({ wch }));
  for (const column of ["B", "D", "E"]) {
    for (let row = 2; row <= driverImportLimit + 1; row++) sheet[`${column}${row}`] = { t: "s", v: "", z: "@" };
  }
  sheet["!ref"] = `A1:E${driverImportLimit + 1}`;
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  XLSX.writeFile(book, "modelo-cadastro-motoristas.xlsx");
}

export function parseDriverImport(data: ArrayBuffer | Uint8Array) {
  const workbook = XLSX.read(data, { type: "array" });
  const name = workbook.SheetNames.find(sheet => key(sheet) === key(sheetName));
  if (!name) throw new Error('Não encontrei a aba "Motoristas". Use o modelo da tela.');
  const sheet = workbook.Sheets[name];
  const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
  if (range.e.r > driverImportLimit || range.e.c > 49) throw new Error(`O modelo aceita até ${driverImportLimit} motoristas por arquivo.`);
  const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: "", blankrows: true, range: { ...range, s: { r: 0, c: 0 } } });
  const headers = (matrix[0] ?? []).map(key);
  const columns = driverImportColumns.map(header => {
    const position = headers.indexOf(key(header));
    if (position === -1 || position !== headers.lastIndexOf(key(header))) throw new Error(`Confira a coluna "${header}" no modelo.`);
    return position;
  });
  const seen = new Set<string>();
  const records = matrix.slice(1).flatMap((row, index) => {
    const cells = columns.map(column => (row[column] ?? "").trim());
    if (!cells.some(Boolean)) return [];
    const [name, document, email, phone, alternate_phone] = cells;
    const cpf = document.replace(/[.\s-]/g, "");
    const errors: string[] = [];
    if (!name || name.length > 200) errors.push("Nome obrigatório (até 200 caracteres)");
    if (!validCpf(cpf)) errors.push("CPF inválido; preserve os zeros à esquerda");
    else if (seen.has(cpf)) errors.push("CPF repetido nesta planilha");
    if (validCpf(cpf)) seen.add(cpf);
    if (email && (email.length > 254 || !emailFormat.test(email))) errors.push("E-mail inválido");
    if ([phone, alternate_phone].some(number => number && (!/^[0-9()+. -]{8,32}$/.test(number) || number.replace(/\D/g, "").length < 8))) errors.push("Telefone inválido");
    return [{ line: index + 2, driver: { name, cpf, email, phone, alternate_phone }, errors }];
  });
  if (!records.length) throw new Error("A planilha não tem motoristas preenchidos.");
  return records;
}
