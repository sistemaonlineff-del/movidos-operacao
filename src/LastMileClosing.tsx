import { useRef, useState, type ChangeEvent } from "react";
import { supabase } from "./lib/supabase";
import { downloadOutlookDraft, safeFileName } from "./emailDraft";
import { closingDate, closingMoney, parseLastMileClosing, suggestedDriver, type ClosingDriver, type DriverContact } from "./lastMileClosingData";
import { driverPdf } from "./lastMileClosingPdf";
import { useAccess } from "./access";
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

export default function LastMileClosing() {
  const { can } = useAccess();
  const [result, setResult] = useState<ReturnType<typeof parseLastMileClosing> | null>(null);
  const [contacts, setContacts] = useState<DriverContact[]>([]);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fileName, setFileName] = useState("");
  const [workbook, setWorkbook] = useState<File | null>(null);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [mailStatus, setMailStatus] = useState<Record<string, string>>({});
  const locked = useRef(false);
  const period = result ? `${closingDate(result.days[0])} a ${closingDate(result.days[result.days.length - 1])}` : "";
  const total = result?.drivers.reduce((sum, driver) => sum + driver.cents, 0) ?? 0;
  const pnr = result?.drivers.reduce((sum, driver) => sum + driver.pnrCents, 0) ?? 0;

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
    setWorkbook(null); setMailStatus({}); setSubject(""); setBody("");
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 8_000_000) throw new Error("Selecione um Excel .xlsx de até 8 MB.");
      const parsed = parseLastMileClosing(await file.arrayBuffer());
      setResult(parsed);
      setFileName(file.name);
      setWorkbook(file);
      const label = `${closingDate(parsed.days[0])} a ${closingDate(parsed.days[parsed.days.length - 1])}`;
      setSubject(`Fechamento Last Mile Várzea - ${label}`);
      setBody(`Olá, segue em anexo o fechamento Last Mile Várzea de ${label}.`);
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
        if (!subject.trim() || !body.trim()) throw new Error("Preencha o assunto e a mensagem.");
        downloadOutlookDraft({ to, subject, body, attachmentName: filename, pdf });
      } else pdf.save(filename);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível baixar o documento.");
    }
  }

  async function send(driver: ClosingDriver) {
    if (locked.current || !workbook || !supabase || !can("financeiro_manage")) return;
    const contact = contacts.find(entry => entry.id === links[driver.code]);
    if (!contact || !validEmail(contact.email)) { setError("Selecione um cadastro com e-mail válido."); return; }
    if (!subject.trim() || !body.trim()) { setError("Preencha o assunto e a mensagem."); return; }
    if (workbook.size > 3_000_000) { setError("O envio direto aceita planilhas de até 3 MB. Para este arquivo, use o rascunho Outlook."); return; }
    if (!window.confirm(`Enviar o fechamento de ${driver.name}, ${closingMoney(driver.cents)}, para ${contact.email}? Confira o vínculo e os valores antes de confirmar.`)) return;
    locked.current = true; setBusy(true); setError("");
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Não foi possível ler a planilha para o envio."));
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.readAsDataURL(workbook);
      });
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/financial/last-mile", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
        body: JSON.stringify({ workbook: encoded, driverCode: driver.code, contactId: contact.id, expectedEmail: contact.email.trim(), expectedCents: driver.cents, subject, body }),
      });
      if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Servidor indisponível. Não repita o envio antes de conferir a caixa remetente.");
      const result = await response.json();
      if (!response.ok || result.status !== "aceito") throw new Error(result.error || "Envio sem confirmação. Confira a caixa remetente antes de tentar novamente.");
      setMailStatus(current => ({ ...current, [driver.code]: result.duplicate ? "Este envio já foi aceito pelo provedor." : "Aceito pelo provedor. Isso não confirma a entrega na caixa de entrada." }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Envio sem confirmação. Confira a caixa remetente antes de tentar novamente.");
    } finally { locked.current = false; setBusy(false); }
  }

  return <section className="mais-envios-finance">
    <header className="mef-heading"><div><p className="eyebrow">LAST MILE VÁRZEA</p><h1>Fechamento quinzenal</h1></div></header>
    <p>Tarifas: R$ 2,40 de segunda a sábado, inclusive feriados · R$ 2,90 aos domingos.</p>
    <details className="ui-help"><summary>Ajuda com a planilha</summary><p>O bruto vem da aba BASE DE DADOS. Se houver DESCONTOS PNR, o sistema desconta o Valor Total do Desconto dos motoristas identificados por código e nome. As demais abas não entram no cálculo.</p></details>
    <div className="mef-import">
      <label>Planilha de fechamento<input type="file" accept=".xlsx" onChange={event => void importFile(event)} disabled={busy} /></label>
    </div>
    {busy && <p role="status">Processando a planilha e consultando os cadastros...</p>}
    {error && <p role="alert" className="mef-error">{error}</p>}
    {result && <>
      <p><strong>{period}</strong> · {result.packageCount.toLocaleString("pt-BR")} pacotes · {result.drivers.length} motoristas · <strong>{closingMoney(total)}</strong></p>
      <p>{fileName}</p>
      {result.pendingPnr.length > 0 && <div role="status" className="mef-error">
        <strong>Descontos PNR pendentes: {result.pendingPnr.length} · {closingMoney(result.pendingPnr.reduce((sum, row) => sum + row.cents, 0))} não aplicados</strong>
        <p>Confira o código e o nome na planilha. Os demais fechamentos continuam disponíveis.</p>
        <ul>{result.pendingPnr.map(row => <li key={row.line}>Linha {row.line}: {row.name || "Sem nome"} ({row.code || "sem código"}) · {closingMoney(row.cents)}</li>)}</ul>
      </div>}
      <div className="mef-table-scroll"><table aria-label="Pacotes por motorista e dia">
        <thead><tr><th scope="col">Motorista</th>{result.days.map(day => <th scope="col" key={day}>{closingDate(day).slice(0, 5)}</th>)}<th scope="col">Pacotes</th><th scope="col">Bruto</th><th scope="col">Desconto PNR</th><th scope="col">Líquido</th></tr></thead>
        <tbody>{result.drivers.map(driver => <tr key={driver.code}><th scope="row">{driver.name} ({driver.code})</th>
          {result.days.map(day => <td className="mef-number" key={day}>{driver.days[day] ?? "–"}</td>)}
          <td className="mef-number">{driver.regular + driver.sunday}</td><td className="mef-number">{closingMoney(driver.grossCents)}</td><td className="mef-number">{closingMoney(driver.pnrCents)}</td><td className="mef-number">{closingMoney(driver.cents)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Total geral</th>{result.days.map(day => <td className="mef-number" key={day}>{result.drivers.reduce((sum, driver) => sum + (driver.days[day] ?? 0), 0)}</td>)}<td className="mef-number">{result.packageCount}</td><td className="mef-number">{closingMoney(total + pnr)}</td><td className="mef-number">{closingMoney(pnr)}</td><td className="mef-number">{closingMoney(total)}</td></tr></tfoot>
      </table></div>
      <h2>PDF e e-mail por motorista</h2>
      <p>Confira o cadastro e a mensagem antes de enviar.</p>
      <details className="ui-help"><summary>Ajuda com PDF e e-mail</summary><p>O rascunho abre no Outlook; Enviar e-mail dispara pelo sistema após sua confirmação. O sistema registra cada tentativa para evitar reenvios duplicados.</p></details>
      <label>Assunto do e-mail<input maxLength={200} value={subject} disabled={busy} onChange={event => setSubject(event.target.value)} /></label>
      <label>Mensagem do e-mail<textarea maxLength={6000} value={body} disabled={busy} onChange={event => setBody(event.target.value)} /></label>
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
            {can("financeiro_manage") && <button type="button" disabled={busy || !validEmail(email) || Boolean(mailStatus[driver.code])} onClick={() => void send(driver)} aria-label={`Enviar e-mail do motorista ${driver.code}`}>Enviar e-mail</button>}
            {mailStatus[driver.code] && <small role="status">{mailStatus[driver.code]}</small>}
          </div></td></tr>;
        })}</tbody>
      </table></div>
    </>}
  </section>;
}
