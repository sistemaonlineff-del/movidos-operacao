import * as XLSX from "xlsx";
import { PIX_KEY_TYPES, VEHICLE_TYPES } from "./dropOptions";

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

export type DriverCorrections = Record<number, Record<string, string>>

export function parseDriverImport(data: ArrayBuffer | Uint8Array, corrections: DriverCorrections = {}, excludedLines = new Set<number>()) {
  const workbook = XLSX.read(data, { type: "array" });
  const candidates = workbook.SheetNames.filter(sheet => [key(sheetName), "cadastro de motoristas"].includes(key(sheet)));
  if (candidates.length !== 1) throw new Error('Selecione um arquivo com a aba "Motoristas" ou "cadastro de motoristas" do Feishu, sem abas de cadastro duplicadas.');
  const name = candidates[0];
  const feishu = key(name) === "cadastro de motoristas";
  const sheet = workbook.Sheets[name];
  const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
  if (range.e.r > driverImportLimit || range.e.c > 49) throw new Error(`O modelo aceita até ${driverImportLimit} motoristas por arquivo.`);
  const matrix = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: false, defval: "", blankrows: true, range: { ...range, s: { r: 0, c: 0 } } });
  const headers = (matrix[0] ?? []).map(key);
  const column = (header: string, required = false) => {
    const position = headers.indexOf(key(header));
    if (required && position === -1 || position !== headers.lastIndexOf(key(header))) throw new Error(`Confira a coluna "${header}" no modelo.`);
    return position;
  };
  const requiredHeaders = feishu ? ["NOME COMPLETO", "CPF", "EMAIL", "CELULAR"] : driverImportColumns
  const columns = requiredHeaders.map(header => column(header, true));
  const extraHeaders = ["CNPJ", "CHAVE PIX", "CHAVE PIX 2", "Tipo de veículo", "DATA DE EMISSÃO DA CNH",
    "Nº DE REGISTRO DA CNH:", "PLACA DO VEÍCULO", "NOME DO BANCO", "AGÊNCIA",
    "Cópia de CONTA CORRENTE COM DÍGITO", "Nº DE CONTA CORRENTE"];
  const extras = extraHeaders.map(header => feishu ? column(header) : -1);
  const seen = new Set<string>();
  const records = matrix.slice(1).flatMap((row, index) => {
    const line = index + 2;
    if (!columns.some(column => row[column]?.trim()) && !extras.some(column => row[column]?.trim())) return [];
    const read = (header: string, position: number) => (corrections[line]?.[header] ?? row[position] ?? "").trim();
    const cells = columns.map((position, field) => read(requiredHeaders[field], position));
    const [name, document, email, phone, alternate_phone = ""] = cells;
    const cpf = document.replace(/[.\s-]/g, "");
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!name || name.length > 200) errors.push("Nome obrigatório (até 200 caracteres)");
    if (!validCpf(cpf)) errors.push("CPF inválido; preserve os zeros à esquerda");
    else if (seen.has(cpf)) errors.push("CPF repetido nesta planilha");
    if (validCpf(cpf)) seen.add(cpf);
    if (email && (email.length > 254 || !emailFormat.test(email))) errors.push("E-mail inválido");
    if ([phone, alternate_phone].some(number => number && (!/^[0-9()+. -]{8,32}$/.test(number) || number.replace(/\D/g, "").length < 8))) errors.push("Telefone inválido");
    const [cnpjValue, pixLabel, pixKey, vehicle, issuedAt, cnh_registration, vehicle_plate, bank_name, bank_branch, accountCopy, account] =
      extras.map((position, field) => feishu ? read(extraHeaders[field], position) : "");
    const cnpj = cnpjValue.replace(/[.\s/-]/g, "");
    if (cnpj && !/^\d{14}$/.test(cnpj)) errors.push("CNPJ deve ter 14 dígitos");
    const pixNames: Record<string, string> = { cpf: "CPF", cnpj: "CNPJ", email: "E-mail", "e-mail": "E-mail", celular: "Telefone", telefone: "Telefone", aleatoria: "Chave aleatória", "chave aleatoria": "Chave aleatória" };
    const pix_key_type = pixKey ? pixNames[key(pixLabel)] ?? "" : "";
    if (pixKey && !PIX_KEY_TYPES.includes(pix_key_type)) errors.push("Tipo de chave Pix não reconhecido no Feishu");
    const vehicles: Record<string, string> = { "carro de passeio": "Carro", motocicleta: "Moto", fiorino: "Utilitário" };
    const vehicle_type = vehicles[key(vehicle)] ?? VEHICLE_TYPES.find(type => key(type) === key(vehicle)) ?? (vehicle ? "Outro" : "");
    const notes = vehicle_type === "Outro" ? `Veículos informados no Feishu: ${vehicle}` : "";
    if (notes) warnings.push("Veículos mantidos nas anotações; categoria Outro");
    if (pixKey) warnings.push("Confira a titularidade e a chave Pix no cadastro antes de pagar");
    let cnh_issued_at = "";
    if (issuedAt) {
      const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(issuedAt);
      cnh_issued_at = match ? `${match[3]}-${match[2]}-${match[1]}` : issuedAt;
      const parsed = new Date(`${cnh_issued_at}T12:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cnh_issued_at) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== cnh_issued_at)
        errors.push("Data de emissão da CNH inválida");
    }
    if (account && accountCopy && account !== accountCopy) errors.push("As duas colunas de conta bancária divergem");
    const additional = { cnpj, pix_key: pixKey, pix_key_type, pix_holder_name: pixKey ? name : "", vehicle_type,
      cnh_issued_at, cnh_registration, vehicle_plate, bank_name, bank_branch, bank_account: account || accountCopy, notes };
    if (Object.values(additional).some(value => value.length > 300)) errors.push("Dado cadastral acima de 300 caracteres");
    if (excludedLines.has(line)) return [];
    const fields = Object.fromEntries([...requiredHeaders, ...(feishu ? extraHeaders : [])].map((header, index) => [header, read(header, [...columns, ...extras][index])]));
    return [{ line, fields, driver: { name, cpf, email, phone, alternate_phone, ...additional }, errors, warnings }];
  });
  if (!records.length) throw new Error("A planilha não tem motoristas preenchidos.");
  return records;
}
