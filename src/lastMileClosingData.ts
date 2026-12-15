import * as XLSX from "xlsx";

export const REGULAR_CENTS = 240;
export const SUNDAY_CENTS = 290;
export type ClosingDriver = {
  code: string;
  name: string;
  days: Record<string, number>;
  regular: number;
  sunday: number;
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
    const driver = drivers.get(code) ?? { code, name, days: {}, regular: 0, sunday: 0, cents: 0 };
    if (key(name) !== key(driver.name)) throw new Error(`Linha ${line}: o mesmo código de entregador tem nomes diferentes.`);
    driver.days[day] = (driver.days[day] ?? 0) + 1;
    if (isSunday(day)) { driver.sunday++; driver.cents += SUNDAY_CENTS; }
    else { driver.regular++; driver.cents += REGULAR_CENTS; }
    drivers.set(code, driver);
  }
  if (!orders.size) throw new Error("A aba BASE DE DADOS está sem entregas.");
  return {
    days: [...days].sort(),
    drivers: [...drivers.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR") || a.code.localeCompare(b.code)),
    packageCount: orders.size,
  };
}
