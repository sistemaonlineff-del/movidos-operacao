import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { supabase } from "./lib/supabase";
import { parseDriverImport, type DriverCorrections } from "./lastMileImportData";

export default function LastMileImport() {
  const [rows, setRows] = useState<ReturnType<typeof parseDriverImport>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [onlyValid, setOnlyValid] = useState(false);
  const lock = useRef(false);
  const source = useRef<ArrayBuffer | null>(null);
  const corrections = useRef<DriverCorrections>({});
  const processed = useRef(new Set<number>());
  const [editing, setEditing] = useState<{ line: number; fields: Record<string, string> } | null>(null);
  const editor = useRef<HTMLFieldSetElement>(null);
  useEffect(() => { if (editing?.line) editor.current?.querySelector("input")?.focus(); }, [editing?.line]);
  const invalid = rows.filter(row => row.errors.length).length;

  async function preview(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file || lock.current) return;
    lock.current = true;
    setBusy(true);
    setRows([]);
    source.current = null; corrections.current = {}; processed.current.clear(); setEditing(null);
    setOnlyValid(false);
    setNotice("");
    setError("");
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 2_000_000) throw new Error("Selecione um Excel .xlsx de até 2 MB.");
      const bytes = await file.arrayBuffer();
      setRows(parseDriverImport(bytes)); source.current = bytes;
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
      selected.forEach(row => processed.current.add(row.line));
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
    <p><a href="https://jtexpress.feishu.cn/wiki/QLzFwqaHDi8iG8kja7Ycy7PenPd?table=tbln26ziprZ6As1k&amp;view=vew58jh718" target="_blank" rel="noreferrer">Cadastro de motoristas no Feishu</a></p>
    <p><label>Importar <input type="file" accept=".xlsx" disabled={busy} onChange={event => void preview(event)} /></label></p>
    <p>Novos cadastros entram como <strong>INTERESSADO</strong>.</p>
    {error && <p role="alert">{error}</p>}
    {rows.length > 0 && <>
      <p role="status">{rows.length} linha(s) na prévia · {invalid} com erro. {invalid ? "Use Corrigir na linha ou importe só as válidas." : "Prontas para importar."}</p>
      {invalid > 0 && <label><input type="checkbox" checked={onlyValid} disabled={busy || invalid === rows.length} onChange={event => setOnlyValid(event.target.checked)} />Importar somente as {rows.length - invalid} linhas válidas; manter {invalid} pendentes</label>}
      <div className="table-wrap"><table aria-label="Prévia dos cadastros">
        <thead><tr><th>Linha</th><th>Nome</th><th>Final do CPF</th><th>E-mail</th><th>Telefone 1</th><th>Telefone 2</th><th>Veículo</th><th>Validação</th></tr></thead>
        <tbody>{rows.map(({ line, fields, driver, errors, warnings }) => <tr key={line}>
          <td>{line}</td><td>{driver.name}</td><td>{driver.cpf.slice(-4)}</td><td>{driver.email}</td>
          <td>{driver.phone}</td><td>{driver.alternate_phone}</td><td>{driver.vehicle_type || "—"}</td><td>{errors.join("; ") || "Pronto para importar"}{warnings.length > 0 && <small> · {warnings.join("; ")}</small>}{errors.length > 0 && <button type="button" disabled={busy} onClick={() => setEditing({ line, fields })}>Corrigir linha {line}</button>}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
    {editing && <fieldset ref={editor} className="form-section"><legend>Corrigir linha {editing.line}</legend>
      <p role="status">{rows.find(row => row.line === editing.line)?.errors.join("; ")}</p>
      <div className="form-grid">{Object.entries(editing.fields).map(([field, value]) => <label key={field}>{field}<input value={value} onChange={event => setEditing({ ...editing, fields: { ...editing.fields, [field]: event.target.value } })} /></label>)}</div>
      <button type="button" onClick={() => setEditing(null)}>Cancelar</button>
      <button type="button" onClick={() => {
        if (!source.current) return;
        const next = { ...corrections.current, [editing.line]: editing.fields };
        try {
          setRows(parseDriverImport(source.current, next, processed.current));
          corrections.current = next; setOnlyValid(false); setError(""); setEditing(null);
        } catch (failure) { setError(failure instanceof Error ? failure.message : "Não foi possível validar a linha."); }
      }}>Aplicar correção</button>
    </fieldset>}
    {(rows.length > 0 || notice) && <div>
      {rows.length > 0 && <button type="button" className="primary compact" disabled={busy || Boolean(editing) || invalid === rows.length || invalid > 0 && !onlyValid} onClick={() => void save()}>
        {busy ? "Importando..." : "Confirmar importação"}
      </button>}
      {notice && <p role="status">{notice}</p>}
    </div>}
    {!busy && <Link to="/cadastros/last-mile">Voltar para Motoristas</Link>}
  </section>;
}
