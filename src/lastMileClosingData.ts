import * as SheetJS from "xlsx";

const XLSX = ({ ...SheetJS } as typeof SheetJS & { default?: typeof SheetJS }).default ?? SheetJS;

export const REGULAR_CENTS = 240;
export const SUNDAY_CENTS = 290;
export type ClosingDriver = {
  code: string;
  name: string;
  days: Record<string, number>;
  regular: number;
  sunday: number;
  grossCents: number;
  pnrCents: number;
  cents: number;
};
export type DriverContact = { id: string; name: string; email: string | null };
const key = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
const text = (value: unknown) => typeof value === "string" ? value.trim() :
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : "";
export const closingDate = (day: string) => day.split("-").reverse().join("/");
export const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;
export const closingMoney = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function suggestedDriver(name: string, contacts: DriverContact[]) {
  const nameKey = key(name).replace(/^f /, "");
  const candidates = contacts.filter(contact => key(contact.name).replace(/^f /, "") === nameKey);
  return candidates.length === 1 ? candidates[0].id : "";
}

function deliveryDay(value: unknown, date1904: boolean) {
  const parsed = typeof value === "number" ? XLSX.SSF.parse_date_code(value, { date1904 }) : null;
  const literal = text(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?=$|[T ])/.exec(literal);
  const br = /^(\d{2})\/(\d{2})\/(\d{4})(?=$|[T ,])/.exec(literal);
  const day = parsed ? [parsed.y, parsed.m, parsed.d].map((part, i) => String(part).padStart(i ? 2 : 4, "0")).join("-")
    : iso ? iso[0] : br ? `${br[3]}-${br[2]}-${br[1]}` : "";
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? day : "";
}

export function parseLastMileClosing(data: ArrayBuffer | Uint8Array) {
  const workbook = XLSX.read(data, { type: "array", bookVBA: false });
  const sheetName = workbook.SheetNames.find(name => key(name) === "base de dados");
  if (!sheetName) throw new Error('Não encontrei a aba "BASE DE DADOS".');
  const sheet = workbook.Sheets[sheetName];
  const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
  if (range.e.r > 50000 || range.e.c > 100) throw new Error("A aba BASE DE DADOS excede o limite de 50 mil linhas ou 101 colunas.");
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", blankrows: true, range: { ...range, s: { r: 0, c: 0 } } });
  const headers = (rows[0] ?? []).map(value => key(text(value)));
  const columns = ["numero de pedido jms", "responsavel pela entrega", "codigo entregador", "horario da entrega"].map(header => {
    const index = headers.indexOf(header);
    if (index === -1 || index !== headers.lastIndexOf(header)) throw new Error(`Confira a coluna "${header}" na aba BASE DE DADOS.`);
    return index;
  });
  const drivers = new Map<string, ClosingDriver>(), orders = new Set<string>(), days = new Set<string>();
  let half = "";
  for (const [index, row] of rows.slice(1).entries()) {
    if (row.every(value => value === "")) continue;
    const [order, name, code] = columns.slice(0, 3).map(column => text(row[column]));
    const day = deliveryDay(row[columns[3]], Boolean(workbook.Workbook?.WBProps?.date1904));
    const line = index + 2;
    if (!order || !name || !code || !day || name.length > 200 || code.length > 60) throw new Error(`Linha ${line}: confira pedido JMS, motorista, código e data da entrega.`);
    if (orders.has(order.toUpperCase())) throw new Error(`Linha ${line}: pedido JMS repetido. Corrija a base antes de calcular.`);
    orders.add(order.toUpperCase());
    const period = `${day.slice(0, 7)}:${Number(day.slice(-2)) <= 15 ? 1 : 2}`;
    if (half && period !== half) throw new Error(`Linha ${line}: a base contém entregas de mais de uma quinzena.`);
    half = period;
    days.add(day);
    const driver = drivers.get(code) ?? { code, name, days: {}, regular: 0, sunday: 0, grossCents: 0, pnrCents: 0, cents: 0 };
    if (key(name) !== key(driver.name)) throw new Error(`Linha ${line}: o mesmo código de entregador tem nomes diferentes.`);
    driver.days[day] = (driver.days[day] ?? 0) + 1;
    if (isSunday(day)) { driver.sunday++; driver.grossCents += SUNDAY_CENTS; }
    else { driver.regular++; driver.grossCents += REGULAR_CENTS; }
    drivers.set(code, driver);
  }
  if (!orders.size) throw new Error("A aba BASE DE DADOS está sem entregas.");
  const pendingPnr: { line: number; code: string; name: string; cents: number }[] = [];
  const pnrSheet = workbook.SheetNames.find(name => key(name) === "descontos pnr");
  if (pnrSheet) {
    const sheet = workbook.Sheets[pnrSheet];
    const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
    if (range.e.r > 50000 || range.e.c > 100) throw new Error("A aba DESCONTOS PNR excede o limite de linhas ou colunas.");
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", blankrows: true });
    const headers = (rows[0] ?? []).map(value => key(text(value)));
    const [orderCol, codeCol, nameCol, totalCol] = ["numero do pedido jms", "id funcionario", "entregador", "valor total do desconto"].map(header => {
      const index = headers.indexOf(header);
      if (index < 0 || index !== headers.lastIndexOf(header)) throw new Error(`Confira a coluna "${header}" na aba DESCONTOS PNR.`);
      return index;
    });
    const seen = new Set<string>();
    for (const [index, row] of rows.slice(1).entries()) {
      if (row.every(value => value === "")) continue;
      const line = range.s.r + index + 2;
      const order = text(row[orderCol]).toUpperCase(), code = text(row[codeCol]), name = text(row[nameCol]);
      if (!order && !code && !name && key(text(row[0])) === "total geral") continue;
      const raw = row[totalCol];
      const amount = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*(?:R\$\s*)?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?\s*$/.test(raw)
        ? Number(raw.replace(/[R$.\s]/g, "").replace(",", ".")) : NaN;
      const cents = Math.round(amount * 100);
      if (!order || !Number.isSafeInteger(cents) || cents < 0 || cents > 1e12 || Math.abs(amount * 100 - cents) > 0.00001)
        throw new Error(`DESCONTOS PNR, linha ${line}: confira o pedido JMS e o Valor Total do Desconto.`);
      if (seen.has(order)) throw new Error(`DESCONTOS PNR, linha ${line}: pedido JMS repetido.`);
      seen.add(order);
      const driver = drivers.get(code);
      if (!driver || key(driver.name).replace(/^f /, "") !== key(name).replace(/^f /, "")) pendingPnr.push({ line, code, name, cents });
      else driver.pnrCents += cents;
    }
  }
  for (const driver of drivers.values()) driver.cents = driver.grossCents - driver.pnrCents;
  return {
    days: [...days].sort(),
    drivers: [...drivers.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.code.localeCompare(b.code)),
    packageCount: orders.size,
    pendingPnr,
  };
}
