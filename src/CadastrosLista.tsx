import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "./lib/supabase";
import { DROP_STATUSES, normalizePartner, normalizeZone, statusTone } from "./dropOptions";
import { CADASTRO_TEXT_FILTERS, applyCadastroFilters, applyRegistrationKind, createCadastroFilters, type CadastroFilters, type RegistrationKind } from "./cadastrosFilters";
import { useAccess } from "./access";
import { DropRegistrationLinkActions } from "./DropRegistrationReview";
import BulkOperationDates from "./BulkOperationDates";
import type { OperationDatesRow } from "./cadastrosOperationDates";
import "./cadastros-lista.css";

type DropRow = OperationDatesRow & {
  id: string;
  legacy_id: number | null;
  status: string;
  name: string;
  partner: string | null;
  responsible: string | null;
  phone: string | null;
  address: string | null;
  zone: string | null;
  is_active: boolean;
  deactivated_reason: string | null;
  cpf: string | null;
  vehicle_plate: string | null;
  municipality: string | null;
};
const PAGE_SIZE = 50;
const columns = "id,legacy_id,status,name,partner,responsible,phone,address,zone,is_active,deactivated_reason,operation_started_at,operation_ended_at,updated_at,cpf,vehicle_plate,municipality";
const requests = new Map<string, Promise<{ rows: DropRow[]; count: number }>>();

function readPage(filters: CadastroFilters, kind: RegistrationKind) {
  const identity = JSON.stringify([kind, filters]);
  const pending = requests.get(identity);
  if (pending) return pending;
  const request = (async () => {
    if (!supabase) throw new Error("Não foi possível conectar ao sistema.");
    const query = supabase.from("drops").select(columns, { count: "exact" });
    applyCadastroFilters(query, filters, kind);
    const { data, count, error } = await query
      .order("legacy_id", { ascending: false, nullsFirst: false })
      .order("id")
      .range(filters.page * PAGE_SIZE, (filters.page + 1) * PAGE_SIZE - 1);
    if (error) throw error;
    return { rows: (data ?? []) as DropRow[], count: count ?? 0 };
  })();
  requests.set(identity, request);
  void request
    .finally(() => {
      if (requests.get(identity) === request) requests.delete(identity);
    })
    .catch(() => {});
  return request;
}
async function readAllForExport(filters: CadastroFilters, kind: RegistrationKind, allStatuses = false) {
  if (!supabase) throw new Error("Não foi possível conectar ao sistema.");
  const result: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const base = supabase.from("drops").select("*");
    applyCadastroFilters(base, filters, kind, allStatuses);
    const query = base
      .order("legacy_id", { ascending: false, nullsFirst: false })
      .order("id")
      .range(from, from + 999);
    const { data, error } = await query;
    if (error) throw error;
    result.push(...(data ?? []));
    if ((data ?? []).length < 1000) return result;
  }
}
const optionsRequests = new Map<RegistrationKind, Promise<{ partners: string[]; zones: string[] }>>();
function readOptions(kind: RegistrationKind) {
  const pending = optionsRequests.get(kind);
  if (pending) return pending;
  const request = (async () => {
    if (!supabase) throw new Error("Não foi possível conectar ao sistema.");
    const partners = new Set<string>(),
      zones = new Set<string>();
    for (let from = 0; ; from += 1000) {
      const query = supabase.from("drops").select("partner,zone");
      applyRegistrationKind(query, kind);
      const { data, error } = await query
        .order("id")
        .range(from, from + 999);
      if (error) throw error;
      for (const row of data ?? []) {
        if (row.partner) partners.add(normalizePartner(row.partner));
        if (row.zone) zones.add(normalizeZone(row.zone));
      }
      if ((data ?? []).length < 1000) break;
    }
    return { partners: [...partners].sort(), zones: [...zones].sort() };
  })();
  optionsRequests.set(kind, request);
  void request
    .finally(() => {
      if (optionsRequests.get(kind) === request) optionsRequests.delete(kind);
    })
    .catch(() => {});
  return request;
}

export default function CadastrosLista({ kind = "drop_off" }: { kind?: RegistrationKind }) {
  const navigate = useNavigate();
  const { canScreen } = useAccess();
  const formPath = kind === "last_mile" ? "/cadastros/last-mile/novo" : "/cadastros/novo";
  const canEdit = canScreen(formPath);
  const [filters, setFilters] = useState(() => createCadastroFilters(kind === "last_mile" ? "" : undefined));
  const [draft, setDraft] = useState(() => createCadastroFilters(kind === "last_mile" ? "" : undefined));
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkRows, setBulkRows] = useState<DropRow[] | null>(null);
  const [rows, setRows] = useState<DropRow[]>([]),
    [count, setCount] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [exporting, setExporting] = useState(false);
  const [options, setOptions] = useState({
      partners: [] as string[],
      zones: [] as string[],
    }),
    [optionsError, setOptionsError] = useState("");
  useEffect(() => {
    const timeout = setTimeout(
      () =>
        setFilters((current) =>
          Object.keys(draft).every((field) => field === "page" || current[field as keyof CadastroFilters] === draft[field as keyof CadastroFilters])
            ? current
            : { ...draft, page: 0 },
        ),
      250,
    );
    return () => clearTimeout(timeout);
  }, [draft]);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    setRows([]);
    setSelected([]);
    readPage(filters, kind)
      .then((result) => {
        if (!current) return;
        const lastPage = Math.max(0, Math.ceil(result.count / PAGE_SIZE) - 1);
        if (filters.page > lastPage) {
          setFilters((value) => ({ ...value, page: lastPage }));
          return;
        }
        setRows(result.rows);
        setCount(result.count);
        setLoading(false);
      })
      .catch((caught) => {
        if (current) {
          setError(caught.message || "Não foi possível carregar os cadastros.");
          setLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, [filters, refresh, kind]);
  useEffect(() => {
    let current = true;
    setOptionsError("");
    setOptions({ partners: [], zones: [] });
    readOptions(kind)
      .then((value) => {
        if (current) setOptions(value);
      })
      .catch((caught) => {
        if (current)
          setOptionsError(
            caught.message || "Não foi possível carregar os filtros.",
          );
      });
    return () => {
      current = false;
    };
  }, [refresh, kind]);
  const change = (field: Exclude<keyof CadastroFilters, "page">, value: string) =>
    setDraft((current) => ({ ...current, [field]: value, page: 0 }));
  const deactivate = async (drop: DropRow) => {
    if (!supabase) return;
    const reason = window.prompt(`Informe obrigatoriamente o motivo para desativar ${drop.name}:`)?.trim();
    if (!reason) { setError("A observação é obrigatória. O cadastro não foi desativado."); return; }
    setError("");
    const { data: auth } = await supabase.auth.getUser();
    const excludedStatus = DROP_STATUSES.find((status) => status.includes("EXCLU")) ?? "EXCLUÍDO";
    const payload = { is_active: false, status: excludedStatus, deactivated_reason: reason, deactivated_at: new Date().toISOString(), deactivated_by: auth.user?.id ?? null };
    const { error: updateError } = await supabase.from("drops").update(payload).eq("id", drop.id);
    if (updateError) { setError(updateError.message); return; }
    await supabase.from("audit_logs").insert({ user_id: auth.user?.id ?? null, action: "desativado", entity_type: "drop", entity_id: drop.id, details: { reason } });
    setRefresh((value) => value + 1);
  };
  const exportRows = async (allStatuses = false) => {
    setExporting(true);
    setError("");
    try {
      const all = await readAllForExport(kind === "last_mile" && allStatuses ? createCadastroFilters("") : filters, kind, allStatuses);
      const rows = all.map((drop) => ({
        ID: drop.legacy_id ?? "",
        Status: drop.status ?? "",
        DROP: drop.name ?? "",
        Parceiro: drop.partner ?? "",
        Responsável: drop.responsible ?? "",
        Telefone: drop.phone ?? "",
        "Telefone alternativo": drop.alternate_phone ?? "",
        Email: drop.email ?? "",
        Zona: drop.zone ?? "",
        Logradouro: drop.address ?? "",
        Número: drop.address_number ?? "",
        Complemento: drop.complement ?? "",
        Bairro: drop.neighborhood ?? "",
        CEP: drop.postal_code ?? "",
        Município: drop.municipality ?? "",
        UF: drop.state ?? "",
        CPF: drop.cpf ?? "",
        CNPJ: drop.cnpj ?? "",
        "Nome empresarial": drop.legal_name ?? "",
        "Nome fantasia": drop.trade_name ?? "",
        "Chave PIX": drop.pix_key ?? "",
        "Nome PIX": drop.pix_holder_name ?? "",
        "Tamanho (m²)": drop.size_sqm ?? "",
        "Endereço CNPJ": drop.company_address ?? "",
        "Número CNPJ": drop.company_address_number ?? "",
        "Complemento CNPJ": drop.company_complement ?? "",
        "Bairro CNPJ": drop.company_neighborhood ?? "",
        "CEP CNPJ": drop.company_postal_code ?? "",
        "Cidade CNPJ": drop.company_municipality ?? "",
        "UF CNPJ": drop.company_state ?? "",
        "Inscrição estadual": drop.state_registration ?? "",
        Latitude: drop.latitude ?? "",
        Longitude: drop.longitude ?? "",
        "Abertura semanal": drop.weekday_opening_time ?? "",
        "Fechamento semanal": drop.weekday_closing_time ?? "",
        "Abertura sábado": drop.saturday_opening_time ?? "",
        "Fechamento sábado": drop.saturday_closing_time ?? "",
        "Bipagem semanal": drop.weekday_scan_time ?? "",
        "Bipagem sábado": drop.saturday_scan_time ?? "",
        Anotações: drop.notes ?? "",
        "Motivo do distrato": drop.termination_reason ?? "",
        "Data da assinatura": drop.signed_at ?? "",
        "Data do distrato": drop.terminated_at ?? "",
        "Início da operação": drop.operation_started_at ?? "",
        "Fim da operação": drop.operation_ended_at ?? "",
        "Data do cadastro": drop.created_at ?? "",
        "Última atualização": drop.updated_at ?? "",
        Ativo: drop.is_active === false ? "NÃO" : "SIM",
        "Motivo da desativação": drop.deactivated_reason ?? "",
        "Data da desativação": drop.deactivated_at ?? "",
      }));
      await (
        await import("./excelDownload")
      ).downloadExcel(
        `cadastros-${kind === "last_mile" ? "last-mile" : "drop"}-filtrados${allStatuses ? "-todos-status" : ""}.xlsx`,
        "Cadastros",
        rows,
      );
    } catch (caught) {
      setError(
        (caught as Error).message || "Não foi possível gerar o arquivo Excel.",
      );
    } finally {
      setExporting(false);
    }
  };
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const filtersPending = Object.keys(draft).some((field) => field !== "page" && draft[field as keyof CadastroFilters] !== filters[field as keyof CadastroFilters]);
  const busy = loading || filtersPending;
  const kindLabel = kind === "last_mile" ? "Last Mile" : "DROP";
  return (
    <div className="cadastros-list-page">
      <section className="card filter-card">
        <div className="filter-title">
          <div>
            <p className="eyebrow">FILTROS</p>
            <h2>Localize um cadastro</h2>
          </div>
          <button
            className="secondary"
            onClick={() => {
              const cleared = createCadastroFilters("");
              setDraft(cleared);
              setFilters(cleared);
            }}
          >
            Limpar filtros
          </button>
        </div>
        <div className={`filter-grid cadastro-filter-grid${kind === "last_mile" ? " driver-filter-grid" : ""}`}>
          <label className="cadastro-general-search">
            Busca
            <input
              autoFocus
              aria-label="Busca"
              value={draft.query}
              onChange={(event) => change("query", event.target.value)}
              placeholder={kind === "last_mile" ? "Nome, telefone ou município…" : "ID, DROP, responsável ou zona…"}
            />
          </label>
          {kind === "drop_off" && <label>
            ID
            <input aria-label="ID" inputMode="numeric" value={draft.legacy_id} onChange={(event) => change("legacy_id", event.target.value)} />
          </label>}
          <label>
            Status
            <select
              aria-label="Status"
              value={draft.status}
              onChange={(event) => change("status", event.target.value)}
            >
              <option value="">Todos</option>
              {DROP_STATUSES.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          {kind === "drop_off" && <label>
            Parceiro
            <select
              aria-label="Parceiro"
              value={draft.partner}
              onChange={(event) => change("partner", event.target.value)}
            >
              <option value="">Todos</option>
              {options.partners.map((partner) => (
                <option key={partner}>{partner}</option>
              ))}
            </select>
          </label>}
          {CADASTRO_TEXT_FILTERS.filter(entry => kind === "drop_off" || ["name", "phone", "municipality"].includes(entry.field)).map((entry) => (
            <label key={entry.field}>
              {kind === "last_mile" && entry.field === "name" ? "Nome do motorista" : entry.label}
              <input
                aria-label={kind === "last_mile" && entry.field === "name" ? "Nome do motorista" : entry.label}
                inputMode={"numeric" in entry ? "numeric" : "text"}
                maxLength={entry.field === "state" ? 2 : undefined}
                value={draft[entry.field]}
                onChange={(event) => change(entry.field, entry.field === "state" ? event.target.value.toUpperCase() : event.target.value)}
              />
            </label>
          ))}
          {kind === "drop_off" && <label>
            Zona
            <select
              aria-label="Zona"
              value={draft.zone}
              onChange={(event) => change("zone", event.target.value)}
            >
              <option value="">Todas</option>
              {options.zones.map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </select>
          </label>}
        </div>
      </section>
      {(error || optionsError) && (
        <p role="alert" className="error">
          {error || optionsError}
        </p>
      )}
      <section className="toolbar">
        <p className="result-count" role="status">
          {busy
            ? "Carregando…"
            : error
              ? "Não foi possível atualizar a lista."
              : `${count.toLocaleString("pt-BR")} cadastro(s) encontrado(s)`}
        </p>
        <div>
          <button
            className="secondary"
            disabled={busy || exporting}
            onClick={() => void exportRows()}
          >
            {exporting ? "Gerando Excel…" : kind === "last_mile" ? "Baixar cadastros filtrados" : `Baixar ${kindLabel} filtrados`}
          </button>
          <button
            className="secondary"
            disabled={busy || exporting}
            onClick={() => void exportRows(true)}
          >
            {kind === "last_mile" ? "Baixar todos os cadastros" : `Baixar ${kindLabel} filtrados (todos os status)`}
          </button>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setRefresh((value) => value + 1)}
          >
            Atualizar
          </button>
          {canEdit && <button
            className="primary compact"
            onClick={() => navigate(formPath)}
          >
            + Novo cadastro
          </button>}
          {kind === "last_mile" && canScreen("/last-mile-varzea/importar-motoristas") && <button type="button" className="secondary" onClick={() => navigate("/last-mile-varzea/importar-motoristas")}>Importar motoristas</button>}
          {kind === "drop_off" && <DropRegistrationLinkActions />}
          {kind === "drop_off" && canEdit && <button className="secondary" disabled={busy || !selected.length} onClick={() => setBulkRows(rows.filter(row => selected.includes(row.id)))}>
            Alterar datas em massa ({selected.length})
          </button>}
        </div>
      </section>
      {kind === "drop_off" && canEdit && <p>Selecione os cadastros desta página para alterar as datas. Ao mudar de página ou filtros, a seleção é limpa.</p>}
      <section className="card">
        <div className="table-wrap">
          <table aria-busy={busy}>
            <thead>
              <tr>
                {(kind === "last_mile" ? ["Status", "Motorista", "CPF", "Telefone", "Placa", "Cidade"] : [
                  "ID",
                  "Status",
                  "Drop",
                  "Parceiro",
                  "Responsável",
                  "Telefone",
                  "Zona",
                  "Início da operação",
                  "Fim da operação",
                ]).map((title) => (
                  <th key={title}>{title}</th>
                ))}
                {kind === "drop_off" && canEdit && <th><input type="checkbox" aria-label="Selecionar todos desta página" disabled={busy || !rows.length} checked={rows.length > 0 && selected.length === rows.length} onChange={event => setSelected(event.target.checked ? rows.map(row => row.id) : [])} /></th>}
                <th>Ações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((drop) => (
                <tr key={drop.id} className={`${drop.is_active === false ? "inactive-record " : ""}${canEdit ? "cadastro-row" : ""}`} title={drop.is_active === false ? drop.deactivated_reason || "Cadastro desativado" : canEdit ? "Clique para abrir o cadastro" : undefined} onClick={canEdit ? () => navigate(`${formPath}?edit=${drop.id}`) : undefined}>
                  {kind === "drop_off" && <td>{drop.legacy_id ?? "—"}</td>}
                  <td>
                    <span className={`pill status-${statusTone(drop.status)}`}>
                      {drop.status}
                    </span>
                  </td>
                  <td>
                    <strong>{drop.name}</strong>
                    {drop.is_active === false && <small className="table-subtitle">Motivo: {drop.deactivated_reason || "Não informado"}</small>}
                  </td>
                  {kind === "last_mile" ? <td>{drop.cpf || "—"}</td> : <><td>{drop.partner || "—"}</td>
                  <td>{drop.responsible || "—"}</td></>}
                  <td>
                    <Phone value={drop.phone} />
                  </td>
                  {kind === "last_mile" ? <><td>{drop.vehicle_plate || "—"}</td><td>{drop.municipality || "—"}</td></> : <><td>{drop.zone || "—"}</td>
                  <td>{drop.operation_started_at?.split("-").reverse().join("/") || "—"}</td>
                  <td>{drop.operation_ended_at?.split("-").reverse().join("/") || "—"}</td></>}
                  {kind === "drop_off" && canEdit && <td onClick={event => event.stopPropagation()}><input type="checkbox" aria-label={`Selecionar cadastro ${drop.legacy_id ?? drop.id}`} disabled={busy} checked={selected.includes(drop.id)} onChange={event => setSelected(current => event.target.checked ? [...current, drop.id] : current.filter(id => id !== drop.id))} /></td>}
                  <td>
                    {canEdit && <button
                      className="table-action"
                      onClick={(event) => {
                        event.stopPropagation();
                        navigate(`${formPath}?edit=${drop.id}`)
                      }}
                    >
                      Editar
                    </button>}
                    {canEdit && drop.is_active !== false && <button className="danger-action" onClick={(event) => { event.stopPropagation(); void deactivate(drop) }}>Desativar</button>}
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={kind === "last_mile" ? 7 : canEdit ? 11 : 10} className="empty">
                    {busy
                      ? "Carregando cadastros…"
                      : error
                        ? "Tente atualizar a lista novamente."
                        : "Nenhum cadastro encontrado para os filtros selecionados."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <nav className="cadastros-pagination" aria-label="Páginas de cadastros">
          <span>
            {busy
              ? "Carregando…"
              : count
                ? `${filters.page * PAGE_SIZE + 1}–${Math.min((filters.page + 1) * PAGE_SIZE, count)} de ${count.toLocaleString("pt-BR")}`
                : "0 cadastros"}
          </span>
          <div>
            <button
              disabled={busy || filters.page === 0}
              onClick={() =>
                setFilters((current) => ({
                  ...current,
                  page: current.page - 1,
                }))
              }
            >
              Anterior
            </button>
            <span>
              Página {filters.page + 1} de {pages}
            </span>
            <button
              disabled={busy || filters.page + 1 >= pages}
              onClick={() =>
                setFilters((current) => ({
                  ...current,
                  page: current.page + 1,
                }))
              }
            >
              Próxima
            </button>
          </div>
        </nav>
      </section>
      {bulkRows && <BulkOperationDates rows={bulkRows} onClose={attempted => { setBulkRows(null); if (attempted) setRefresh(value => value + 1); }} />}
    </div>
  );
}
function Phone({ value }: { value: string | null }) {
  const digits = value?.replace(/\D/g, "") ?? "";
  return digits.length < 10 ? (
    <>{value || "—"}</>
  ) : (
    <a
      className="cadastro-phone"
      href={`https://wa.me/${digits.length <= 11 ? "55" : ""}${digits}`}
      target="_blank"
      rel="noopener noreferrer"
      title="Abrir conversa no WhatsApp"
    >
      {value}
      <img
        src="/brand/whatsapp.svg"
        alt="WhatsApp"
        width={18}
        height={18}
        loading="lazy"
      />
    </a>
  );
}
