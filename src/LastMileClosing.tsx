import { useRef, useState, type ChangeEvent } from "react";
import { jsPDF } from "jspdf";
import { supabase } from "./lib/supabase";
import { downloadOutlookDraft, safeFileName } from "./emailDraft";
import { closingDate, closingMoney, isSunday, parseLastMileClosing, REGULAR_CENTS, suggestedDriver, SUNDAY_CENTS, type ClosingDriver, type DriverContact } from "./lastMileClosingData";
import "./mais-envios-financeiro.css";

const validEmail = (email: string | null | undefined): email is string =>
  Boolean(email && /^[^\s<>@,;:"\\]+@[^\s<>@,;:"\\]+\.[^\s<>@,;:"\\]+$/.test(email));

async function loadContacts() {
  if (!supabase) throw new Error("Conexão com os cadastros indisponível.");
  const contacts: DriverContact[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from("drops").select("id,name,email")
      .eq("registration_type", "last_mile").order("id").range(offset, offset + 499);
    if (error) throw new Error("Não foi possível consultar o cadastro de motoristas.");
    contacts.push(...data);
    if (data.length < 500) return contacts.sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }
}

function driverPdf(driver: ClosingDriver, days: string[], period: string) {
  const pdf = new jsPDF();
  pdf.setFontSize(17);
  pdf.text("Fechamento quinzenal - Last Mile Várzea", 15, 20);
  pdf.setFontSize(11);
  const label = pdf.splitTextToSize(`${driver.name} | Código JMS: ${driver.code}`, 180);
  pdf.text(label, 15, 30);
  const start = 32 + label.length * 5;
  pdf.text(period, 15, start);
  pdf.setFont("helvetica", "bold");
  pdf.text("Data", 15, start + 10);
  pdf.text("Pacotes", 105, start + 10, { align: "right" });
  pdf.text("Valor por pacote", 150, start + 10, { align: "right" });
  pdf.text("Subtotal", 195, start + 10, { align: "right" });
  pdf.setFont("helvetica", "normal");
  days.forEach((day, index) => {
    const y = start + 18 + index * 7;
    const count = driver.days[day] ?? 0;
    const cents = isSunday(day) ? SUNDAY_CENTS : REGULAR_CENTS;
    pdf.text(closingDate(day), 15, y);
    pdf.text(String(count), 105, y, { align: "right" });
    pdf.text(closingMoney(cents), 150, y, { align: "right" });
    pdf.text(closingMoney(count * cents), 195, y, { align: "right" });
  });
  const end = start + 21 + days.length * 7;
  pdf.setFont("helvetica", "bold");
  pdf.text(`Total: ${driver.regular + driver.sunday} pacotes | ${closingMoney(driver.cents)}`, 15, end);
  pdf.setFont("helvetica", "normal");
  pdf.text("Calculado pela BASE DE DADOS, sem bônus, ônus, avarias ou PNR.", 15, end + 8);
  return pdf;
}

export default function LastMileClosing() {
  const [result, setResult] = useState<ReturnType<typeof parseLastMileClosing> | null>(null);
  const [contacts, setContacts] = useState<DriverContact[]>([]);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fileName, setFileName] = useState("");
  const locked = useRef(false);
  const period = result ? `${closingDate(result.days[0])} a ${closingDate(result.days[result.days.length - 1])}` : "";
  const total = result?.drivers.reduce((sum, driver) => sum + driver.cents, 0) ?? 0;

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || locked.current) return;
    locked.current = true;
    setBusy(true);
    setError("");
    setResult(null);
    setFileName("");
    setContacts([]);
    setLinks({});
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 8_000_000) throw new Error("Selecione um Excel .xlsx de até 8 MB.");
      const parsed = parseLastMileClosing(await file.arrayBuffer());
      setResult(parsed);
      setFileName(file.name);
      const loaded = await loadContacts();
      setContacts(loaded);
      const suggestions = parsed.drivers.map(driver => [driver.code, suggestedDriver(driver.name, loaded)] as const);
      const counts = new Map<string, number>();
      for (const [, contactId] of suggestions) if (contactId) counts.set(contactId, (counts.get(contactId) ?? 0) + 1);
      setLinks(Object.fromEntries(suggestions.filter(([, contactId]) => counts.get(contactId) === 1)));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível abrir o fechamento.");
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function download(driver: ClosingDriver, draft: boolean) {
    if (!result || busy) return;
    setError("");
    try {
      const contact = contacts.find(entry => entry.id === links[driver.code]);
      const to = contact?.email?.trim();
      if (draft && !validEmail(to)) throw new Error("Selecione o cadastro correto com um e-mail válido.");
      const pdf = driverPdf(driver, result.days, period);
      const filename = `${safeFileName(`fechamento-${result.days[0]}-${driver.name}-${driver.code}`).slice(0, 160)}.pdf`;
      if (draft && validEmail(to)) {
        downloadOutlookDraft({ to, subject: `Fechamento Last Mile Várzea - ${period}`,
          body: `Olá, segue em anexo o fechamento Last Mile Várzea de ${period}.`, attachmentName: filename, pdf });
      } else pdf.save(filename);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível baixar o documento.");
    }
  }

  return <section className="mais-envios-finance">
    <header className="mef-heading"><div><p className="eyebrow">LAST MILE VÁRZEA</p><h1>Fechamento quinzenal</h1></div></header>
    <p>Importe o Excel do fechamento. O cálculo usa a aba BASE DE DADOS: R$ 2,40 de segunda a sábado, inclusive feriados, e R$ 2,90 aos domingos. As outras abas não entram no cálculo.</p>
    <div className="mef-import">
      <label>Planilha de fechamento<input type="file" accept=".xlsx" onChange={event => void importFile(event)} disabled={busy} /></label>
    </div>
    {busy && <p role="status">Processando a planilha e consultando os cadastros...</p>}
    {error && <p role="alert" className="mef-error">{error}</p>}
    {result && <>
      <p><strong>{period}</strong> · {result.packageCount.toLocaleString("pt-BR")} pacotes · {result.drivers.length} motoristas · <strong>{closingMoney(total)}</strong></p>
      <p>{fileName}</p>
      <div className="mef-table-scroll"><table aria-label="Pacotes por motorista e dia">
        <thead><tr><th scope="col">Motorista</th>{result.days.map(day => <th scope="col" key={day}>{closingDate(day).slice(0, 5)}</th>)}<th scope="col">Pacotes</th><th scope="col">Total</th></tr></thead>
        <tbody>{result.drivers.map(driver => <tr key={driver.code}><th scope="row">{driver.name} ({driver.code})</th>
          {result.days.map(day => <td className="mef-number" key={day}>{driver.days[day] ?? "–"}</td>)}
          <td className="mef-number">{driver.regular + driver.sunday}</td><td className="mef-number">{closingMoney(driver.cents)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Total geral</th>{result.days.map(day => <td className="mef-number" key={day}>{result.drivers.reduce((sum, driver) => sum + (driver.days[day] ?? 0), 0)}</td>)}<td className="mef-number">{result.packageCount}</td><td className="mef-number">{closingMoney(total)}</td></tr></tfoot>
      </table></div>
      <h2>PDF e rascunho por motorista</h2>
      <p>Confira o cadastro selecionado antes de baixar o rascunho. Abra o arquivo no Outlook para revisar e enviar. Nada é enviado ou salvo no sistema.</p>
      <div className="mef-table-scroll"><table aria-label="Relatórios por motorista">
        <thead><tr><th scope="col">Motorista</th><th scope="col">Cadastro de motoristas</th><th scope="col">Documentos</th></tr></thead>
        <tbody>{result.drivers.map(driver => {
          const contact = contacts.find(entry => entry.id === links[driver.code]);
          const email = contact?.email?.trim();
          return <tr key={driver.code}><th scope="row">{driver.name} ({driver.code})</th><td>
            <select aria-label={`Cadastro do motorista ${driver.code}`} disabled={busy} value={links[driver.code] ?? ""}
              onChange={event => setLinks(previous => ({ ...previous, [driver.code]: event.target.value }))}>
              <option value="">Selecionar cadastro</option>
              {contacts.map(entry => <option key={entry.id} value={entry.id}>{entry.name} — {entry.email || "sem e-mail"}</option>)}
            </select>
            <small>{contact ? email || "Cadastro sem e-mail" : "Sem vínculo com o cadastro"}</small>
          </td><td><div className="mef-actions">
            <button type="button" onClick={() => download(driver, false)} disabled={busy} aria-label={`Baixar PDF do motorista ${driver.code}`}>Baixar PDF</button>
            <button type="button" onClick={() => download(driver, true)} disabled={busy || !validEmail(email)}
              aria-label={`Baixar rascunho do motorista ${driver.code}`}>Rascunho Outlook</button>
          </div></td></tr>;
        })}</tbody>
      </table></div>
    </>}
  </section>;
}
