import { useRef, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { supabase } from "./lib/supabase";
import { driverImportTemplate, parseDriverImport } from "./lastMileImportData";

export default function LastMileImport() {
  const [rows, setRows] = useState<ReturnType<typeof parseDriverImport>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [onlyValid, setOnlyValid] = useState(false);
  const lock = useRef(false);
  const invalid = rows.filter(row => row.errors.length).length;

  async function preview(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || lock.current) return;
    lock.current = true;
    setBusy(true);
    setRows([]);
    setOnlyValid(false);
    setNotice("");
    setError("");
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 2_000_000) throw new Error("Selecione um Excel .xlsx de até 2 MB.");
      setRows(parseDriverImport(await file.arrayBuffer()));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível ler a planilha.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function save() {
    const selected = onlyValid ? rows.filter(row => !row.errors.length) : rows;
    if (!selected.length || selected.some(row => row.errors.length) || lock.current) return;
    if (!supabase) { setError("Conexão com os cadastros indisponível."); return; }
    if (!window.confirm(`Confirmar a importação de ${selected.length} linha(s) válida(s)? ${invalid} linha(s) com erro ficarão pendentes. CPFs já cadastrados serão ignorados.`)) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const { data, error: failure } = await supabase.rpc("import_last_mile_drivers", { drivers: selected.map(row => row.driver) });
      if (failure) throw new Error(failure.code === "PGRST202" ? "Importador indisponível no banco. Verifique se a migração foi aplicada." : failure.message);
      if (typeof data?.inserted !== "number" || typeof data?.skipped !== "number" || data.inserted + data.skipped !== selected.length)
        throw new Error("O banco não confirmou o resultado. Confira a lista antes de tentar novamente.");
      setNotice(`${data.inserted} cadastro(s) criado(s). ${data.skipped} CPF(s) já cadastrado(s) ignorado(s). ${invalid} linha(s) com erro não foram importadas e continuam abaixo.`);
      setRows(current => current.filter(row => row.errors.length));
      setOnlyValid(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Não foi possível confirmar a importação.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <section className="card">
    <h2>Importar cadastros de motoristas</h2>
    <p>Importe o Excel do Feishu (aba cadastro de motoristas) ou o modelo desta tela (aba Motoristas). Nome e CPF são obrigatórios. Anexos e colunas sem dados são ignorados; nenhum arquivo é enviado. Não use a planilha do fechamento quinzenal.</p>
    <button type="button" onClick={() => {
      setError("");
      try { driverImportTemplate(); } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Não foi possível baixar o modelo.");
      }
    }} disabled={busy}>Baixar modelo Excel</button>
    <p><label>Planilha de motoristas <input type="file" accept=".xlsx" disabled={busy} onChange={event => void preview(event)} /></label></p>
    <p>Novos cadastros entram como <strong>INTERESSADO</strong>. O importador não altera nem reativa cadastros existentes.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {rows.length > 0 && <>
      <p role="status">{rows.length} linha(s) na prévia · {invalid} com erro. {invalid ? "Corrija o Excel ou confirme a importação apenas das linhas válidas." : "Nada foi gravado ainda."}</p>
      {invalid > 0 && <label><input type="checkbox" checked={onlyValid} disabled={busy || invalid === rows.length} onChange={event => setOnlyValid(event.target.checked)} />Importar somente as {rows.length - invalid} linhas válidas; manter {invalid} pendentes</label>}
      <div className="table-wrap"><table aria-label="Prévia dos cadastros">
        <thead><tr><th>Linha</th><th>Nome</th><th>Final do CPF</th><th>E-mail</th><th>Telefone 1</th><th>Telefone 2</th><th>Veículo</th><th>Validação</th></tr></thead>
        <tbody>{rows.map(({ line, driver, errors, warnings }) => <tr key={line}>
          <td>{line}</td><td>{driver.name}</td><td>{driver.cpf.slice(-4)}</td><td>{driver.email}</td>
          <td>{driver.phone}</td><td>{driver.alternate_phone}</td><td>{driver.vehicle_type || "—"}</td><td>{errors.join("; ") || "Pronto para importar"}{warnings.length > 0 && <small> · {warnings.join("; ")}</small>}</td>
        </tr>)}</tbody>
      </table></div>
      <p><button type="button" className="primary compact" disabled={busy || invalid === rows.length || invalid > 0 && !onlyValid} onClick={() => void save()}>
        {busy ? "Importando..." : "Confirmar importação"}
      </button></p>
    </>}
    {!busy && <Link to="/cadastros/last-mile">Voltar para Motoristas</Link>}
  </section>;
}
