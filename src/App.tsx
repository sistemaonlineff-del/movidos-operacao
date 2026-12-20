// @ts-nocheck
import { FormEvent, Suspense, lazy, useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { hasSupabaseConfig, hasPasswordRecoverySession, supabase } from "./lib/supabase";
import MainNavigation from "./MainNavigation";
import DashboardNotes from "./DashboardNotes";
import DropPhotos from "./DropPhotos";
import DropDocuments from "./DropDocuments";
import MunicipalityInput from "./MunicipalityInput";
import PostalCodeLookup from "./PostalCodeLookup";
import { downloadContractPdf } from "./contractPdf";
const Financeiro = lazy(() => import("./Financeiro"));
const Financas = lazy(() => import("./financas/App"));
const FinancialInvoices = lazy(() => import("./FinancialInvoices"));
const InvoiceUpload = lazy(() => import("./FinancialInvoices").then(module => ({ default: module.InvoiceUpload })));
const FinancialContestations = lazy(() => import("./FinancialContestations"));
const ContestationUpload = lazy(() => import("./FinancialContestations").then(module => ({ default: module.ContestationUpload })));
const PublicDropRegistration = lazy(() => import("./PublicDropRegistration"));
const DropRegistrationReview = lazy(() => import("./DropRegistrationReview"));
const LabelReaderPortal = lazy(() => import("./LabelReaderPortal"));
const CnabUpload = lazy(() => import("./CnabUpload"));
const ContractTemplateManager = lazy(() => import("./ContractTemplateManager"));
const FinanceiroVisuais = lazy(() => import("./FinanceiroVisuais"));
const Funcionarios = lazy(() => import("./Funcionarios"));
const Configuracoes = lazy(() => import("./Configuracoes"));
const RouteManagement = lazy(() => import("./RouteManagement"));
const SharedRouteManager = lazy(() => import("./SharedRouteManager"));
const SharedRouteDriver = lazy(() => import("./SharedRouteDriver"));
const ReadyMessages = lazy(() => import("./ReadyMessages"));
const Documents = lazy(() => import("./Documents"));
const PublicDropMap = lazy(() => import("./PublicDropMap"));
import { AccessProvider, Guard, useAccess } from "./access";
import LabelReaderGate, { useReaderViewport } from "./LabelReaderGate";
import { DROP_STATUSES, PARTNERS, PIX_KEY_TYPES, VEHICLE_TYPES, ZONES, normalizePartner, normalizeZone } from "./dropOptions";

const Lista = lazy(() => import("./CadastrosLista"));
const DropMap = lazy(() => import("./DropMap"));
const LastMileCadastro = lazy(() => import("./LastMileCadastro"));
const LastMileImport = lazy(() => import("./LastMileImport"));
const MaisEnvios = lazy(() => import("./MaisEnvios"));
const MaisEnviosFinanceiro = lazy(() => import("./MaisEnviosFinanceiro"));
const LastMileClosing = lazy(() => import("./LastMileClosing"));
const LastMileDriverInvoices = lazy(() => import("./LastMileDriverInvoices").then(module => ({ default: module.LastMileDriverInvoices })));
const PublicLastMileDriverInvoice = lazy(() => import("./LastMileDriverInvoices").then(module => ({ default: module.PublicLastMileDriverInvoice })));
const LastMileChecklist = lazy(() => import("./LastMileChecklist"));
const LastMileSalvage = lazy(() => import("./LastMileSalvage"));
const SlaIndicators = lazy(() => import("./SlaIndicators"));
const JtDispatch = lazy(() => import("./JtDispatch"));
const JtMonitoring = lazy(() => import("./JtMonitoring"));
const LastMileRetained = lazy(() => import("./LastMileRetained"));
const JtTickets = lazy(() => import("./JtTickets"));

type Drop = {
  id: string;
  legacy_id: number | null;
  name: string;
  status: string;
  partner: string | null;
  responsible: string | null;
  phone: string | null;
  address: string | null;
  municipality: string | null;
  state: string | null;
  zone: string | null;
  latitude: number | null;
  longitude: number | null;
  [key: string]: unknown;
};
type Values = Record<string, string>;
const statuses = DROP_STATUSES;
const ufs = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
];
const times = Array.from(
  { length: 48 },
  (_, i) =>
    `${String(Math.floor((i * 30) / 60)).padStart(2, "0")}:${String((i * 30) % 60).padStart(2, "0")}`,
);
const partners = PARTNERS;
const lastMileFields = ["vehicle_type", "vehicle_plate", "pix_key_type", "cnh_issued_at", "cnh_registration", "bank_name", "bank_branch", "bank_account", "work_days"];
const fields = [
  "status",
  "name",
  "partner",
  "responsible",
  "address",
  "address_number",
  "complement",
  "neighborhood",
  "postal_code",
  "municipality",
  "state",
  "phone",
  "alternate_phone",
  "email",
  "latitude",
  "longitude",
  "cpf",
  "monthly_value",
  "pix_key",
  "pix_holder_name",
  "zone",
  "cnpj",
  "state_registration",
  "legal_name",
  "trade_name",
  "company_address",
  "company_address_number",
  "company_complement",
  "company_neighborhood",
  "company_postal_code",
  "company_municipality",
  "company_state",
  "size_sqm",
  "weekday_opening_time",
  "weekday_closing_time",
  "saturday_opening_time",
  "saturday_closing_time",
  "weekday_scan_time",
  "saturday_scan_time",
  "signed_at",
  "terminated_at",
  "operation_started_at",
  "operation_ended_at",
  "termination_reason",
  "notes",
];
const blank = (): Values =>
  Object.fromEntries(
    [...fields, ...lastMileFields].map((k) => [k, k === "status" ? "INTERESSADO" : ""]),
  );
// O cadastro legado (VBA/Access) gravava horários como "08h00".  Normalizamos
// na leitura para que sejam selecionados corretamente e, ao salvar, permaneçam
// no formato único "08:00".
const normalizeTime = (value: unknown) => {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "--") return "";
  const match = raw.match(/^(\d{1,2})\s*(?:h|:)\s*(\d{2})$/i);
  if (!match) return raw;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return raw;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
};
const digits = (v: string) => v.replace(/\D/g, "");
const formatCep = (v: string) =>
  digits(v)
    .slice(0, 8)
    .replace(/(\d{5})(\d)/, "$1-$2");
const formatCpf = (v: string) =>
  digits(v)
    .slice(0, 11)
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
const formatCnpj = (v: string) =>
  digits(v)
    .slice(0, 14)
    .replace(/(\d{2})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1/$2")
    .replace(/(\d{4})(\d{1,2})$/, "$1-$2");
const formatPhone = (v: string) => {
  const n = digits(v).slice(0, 11);
  return n.length <= 10
    ? n.replace(/(\d{2})(\d)/, "($1) $2").replace(/(\d{4})(\d{1,4})$/, "$1-$2")
    : n.replace(/(\d{2})(\d)/, "($1) $2").replace(/(\d{5})(\d{1,4})$/, "$1-$2");
};
const formatMoney = (v: string) => {
  const n = digits(v);
  return n
    ? (Number(n) / 100).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL",
      })
    : "";
};
function Input({
  label,
  value,
  onChange,
  kind = "text",
  items,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  kind?: string;
  items?: string[];
}) {
  const change = (raw: string) => {
    if (kind === "number") onChange(digits(raw));
    else if (kind === "cep") onChange(formatCep(raw));
    else if (kind === "phone") onChange(formatPhone(raw));
    else if (kind === "cpf") onChange(formatCpf(raw));
    else if (kind === "cnpj") onChange(formatCnpj(raw));
    else if (kind === "money") onChange(formatMoney(raw));
    else if (kind === "coordinate")
      onChange(raw.replace(",", ".").replace(/[^0-9.-]/g, ""));
    else if (kind === "area")
      onChange(raw.replace(",", ".").replace(/[^0-9.]/g, ""));
    else onChange(kind === "email" ? raw : raw.toUpperCase());
  };
  return (
    <label>
      {label}
      {items ? (
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Selecionar</option>
          {items.map((item) => <option key={item}>{item}</option>)}
        </select>
      ) : (
        <input
          type={kind === "email" ? "email" : "text"}
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      )}
    </label>
  );
}
function Select({
  label,
  value,
  set,
  items,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  items: string[];
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => set(e.target.value)}>
        <option value="">Selecionar</option>
        {items.map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
    </label>
  );
}

function Login({ onSuccess, recovery = false, hasRecoverySession = false, onRecovered }: { onSuccess: (userId: string) => void; recovery?: boolean; hasRecoverySession?: boolean; onRecovered?: () => void }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(recovery ? "reset" : "login");
  useEffect(() => { if (recovery) setMode("reset"); }, [recovery]);
  const register = mode === "register";
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [message, setMessage] = useState("");
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase) { setMessage("Conexão com o acesso indisponível."); return; }
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
    if (mode === "forgot") {
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: new URL("/recuperar-senha", window.location.origin).href });
      if (error) throw error;
      setMessage("Se o e-mail estiver cadastrado, você receberá um link para criar uma nova senha. Confira também o spam.");
      return;
    }
    if (mode === "reset") {
      if (!hasRecoverySession) throw new Error("Link inválido ou expirado. Solicite um novo link em Esqueci minha senha.");
      if (password !== confirmation) throw new Error("As senhas não conferem.");
      const changed = await supabase.auth.updateUser({ password });
      if (changed.error) throw changed.error;
      const signedOut = await supabase.auth.signOut();
      if (signedOut.error) throw new Error("Senha alterada, mas não foi possível encerrar a sessão. Saia do sistema antes de entrar novamente.");
      onRecovered?.();
      setMode("login"); setPassword(""); setConfirmation("");
      setMessage("Senha alterada. Entre com sua nova senha.");
      navigate("/", { replace: true });
      return;
    }
    const result = register
      ? await supabase.auth.signUp({ email: email.trim(), password, options: window.location.pathname.replace(/\/+$/, '') === '/bipar' ? { emailRedirectTo: new URL('/bipar', window.location.origin).href } : undefined })
      : await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (result.error) {
      setMessage(
        register && /database error saving new user/i.test(result.error.message)
          ? "Não foi possível concluir o cadastro. Peça a Fábio ou Talita para conferir a conta antes de tentar novamente."
          : result.error.message,
      );
      return;
    }
    if (register) {
      setMessage("Conta criada. Confirme seu e-mail e entre.");
      return;
    }
    if (result.data.session) onSuccess(result.data.session.user.id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Não foi possível concluir. Confira a conexão e tente novamente.");
    } finally { lock.current = false; setBusy(false); }
  };
  return (
    <main className="auth-page">
      <section className="auth-hero">
        <h1>Sistema Movidos</h1>
        <p>Gerenciamento de Dados</p>
      </section>
      <section className="auth-panel">
        <div className="brand-mark">
          <img src="/brand/movidos-fish.png" alt="Movidos" />
        </div>
        <h2>{mode === "forgot" ? "Recuperar senha" : mode === "reset" ? "Criar nova senha" : register ? "Criar acesso" : "Sistema Movidos"}</h2>
        <p>{mode === "forgot" ? "Informe o e-mail usado no cadastro." : mode === "reset" ? "Escolha sua nova senha." : "Acesse sua conta."}</p>
        {mode === "reset" && !hasRecoverySession && <p role="alert">Link inválido ou expirado. Solicite um novo link abaixo.</p>}
        <form onSubmit={submit}>
          {mode !== "reset" && <label>
            E-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>}
          {mode !== "forgot" && <label>
            {mode === "reset" ? "Nova senha" : "Senha"}
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              required
              autoComplete={mode === "reset" || register ? "new-password" : "current-password"}
            />
          </label>}
          {mode === "reset" && <label>Confirmar nova senha<input type="password" minLength={6} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} required /></label>}
          {message && <p className="form-message" role="status">{message}</p>}
          <button className="primary" disabled={!hasSupabaseConfig || busy || mode === "reset" && !hasRecoverySession}>
            {busy ? "Aguarde..." : mode === "forgot" ? "Enviar link de recuperação" : mode === "reset" ? "Salvar nova senha" : register ? "Criar conta" : "Entrar no sistema"}
          </button>
        </form>
        <button
          className="link-button"
          disabled={busy}
          onClick={() => {
            if (recovery) { onRecovered?.(); navigate("/", { replace: true }); }
            setMode(mode === "login" ? "register" : "login");
            setMessage("");
          }}
        >
          {mode === "login" ? "Primeiro acesso? Criar conta" : "Voltar para entrar"}
        </button>
        {mode !== "forgot" && <button type="button" className="link-button" disabled={busy} onClick={() => { setMode("forgot"); setMessage(""); }}>Esqueci minha senha</button>}
      </section>
    </main>
  );
}
function Layout({
  children,
  onExit,
}: {
  children: React.ReactNode;
  onExit: () => void;
}) {
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(loc.pathname.startsWith("/cadastros"));
  const title =
    loc.pathname === "/"
      ? "VisÃ£o geral"
      : loc.pathname === "/cadastros"
        ? "Cadastros"
        : loc.pathname === "/cadastros/novo"
          ? "Cadastro"
          : loc.pathname.slice(1);
  return (
    <div className="app">
      <aside>
        <div className="side-brand">
          <img
            className="side-logo"
            src="/brand/movidos-fish.png"
            alt="Movidos"
          />
          <span>
            SISTEMA
            <br />
            <small>MOVIDOS</small>
          </span>
        </div>
        <nav>
          <button
            className={loc.pathname === "/" ? "active" : ""}
            onClick={() => nav("/")}
          >
            VisÃ£o geral
          </button>
          <button
            className={
              loc.pathname.startsWith("/cadastros")
                ? "active nav-parent"
                : "nav-parent"
            }
            onClick={() => setOpen(!open)}
          >
            Cadastros <span>{open ? "âˆ’" : "+"}</span>
          </button>
          {open && (
            <div className="nav-submenu">
              <button
                className={loc.pathname === "/cadastros" ? "sub-active" : ""}
                onClick={() => nav("/cadastros")}
              >
                Ver cadastros
              </button>
              <button
                className={
                  loc.pathname === "/cadastros/novo" ? "sub-active" : ""
                }
                onClick={() => nav("/cadastros/novo")}
              >
                + Novo cadastro
              </button>
            </div>
          )}
          <button onClick={() => nav("/financeiro")}>Fechamento</button>
          <button onClick={() => nav("/funcionarios")}>Funcionários</button>
          <button onClick={() => nav("/documentos")}>Documentos</button>
        </nav>
        <div className="side-bottom">
          <button className="link-button" onClick={onExit}>
            Sair
          </button>
        </div>
      </aside>
      <main className="content">
        <header>
          <div>
            <p className="eyebrow">SISTEMA MOVIDOS</p>
            <h1>{title}</h1>
          </div>
        </header>
        <Suspense
          fallback={
            <section className="card" role="status">
              Carregando...
            </section>
          }
        >
          {children}
        </Suspense>
      </main>
    </div>
  );
}
function useDrops() {
  const [drops, setDrops] = useState<Drop[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = async () => {
    if (!supabase) return;
    setLoading(true);
    setError("");
    const all: Drop[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase
        .from("drops")
        .select("id,name,status,responsible,address,address_number,complement,neighborhood,postal_code,municipality,state,partner,latitude,longitude,is_active,registration_type")
        .order("legacy_id", { ascending: false, nullsFirst: false })
        .range(from, from + 999);
      if (error) {
        setError(error.message);
        break;
      }
      const page = (data ?? []) as Drop[];
      all.push(...page);
      if (page.length < 1000) break;
    }
    setDrops(all);
    setLoading(false);
  };
  useEffect(() => {
    void refresh();
  }, []);
  return { drops, loading, error, refresh };
}
function Home() {
  const { drops, loading, error } = useDrops();
  const active = drops.filter((d) => d.is_active !== false && d.status.startsWith("ATIVO")).length;
  return (
    <>
      <section className="metric-grid">
        <article className="metric">
          <span>Drops cadastrados</span>
          <strong>{loading ? "â€¦" : drops.length}</strong>
        </article>
        <article className="metric green">
          <span>Ativos</span>
          <strong>{loading ? "â€¦" : active}</strong>
        </article>
        <article className="metric yellow">
          <span>Em andamento</span>
          <strong>
            {loading
              ? "â€¦"
              : drops.filter(
                  (d) =>
                    d.status.includes("INTERESSADO") ||
                    d.status === "AG. ASSINATURA",
                ).length}
          </strong>
        </article>
        <article className="metric red">
          <span>Problemas / congelados</span>
          <strong>
            {loading
              ? "â€¦"
              : drops.filter((d) =>
                  ["PROBLEMA", "CONGELADO"].includes(d.status),
                ).length}
          </strong>
        </article>
      </section>
      {error ? (
        <section className="card error-card">{error}</section>
      ) : (
        <DropMap drops={drops} />
      )}
      <DashboardNotes />
    </>
  );
}
function ContractButtons({ drop }: { drop: Drop | null }) {
  const [state, setState] = useState("");
  if (!drop) return null;
  const generate = async (kind: "service" | "termination") => {
    try {
      if (!(kind === "service" ? drop.signed_at : drop.terminated_at)) {
        setState(kind === "service" ? "Informe a data do contrato." : "Informe a data do distrato.");
        return;
      }
      setState("Gerando PDF...");
      const template =
        kind === "service"
          ? "/templates/modelo-contrato-prestacao-servico.docx"
          : "/templates/modelo-distrato-sociedade.docx";
      const address = String(drop.address ?? "");
      const business = String(drop.legal_name || drop.trade_name || drop.name);
      const documentDate = (value: unknown) => {
        const raw = String(value ?? "").slice(0, 10);
        return raw ? new Intl.DateTimeFormat("pt-BR").format(new Date(`${raw}T12:00:00`)) : "";
      };
      const data = {
        nomeEmpresarial: business,
        cnpj: String(drop.cnpj ?? ""),
        logradouro: address,
        numero: String(drop.address_number ?? ""),
        bairro: String(drop.neighborhood ?? ""),
        municipio: String(drop.municipality ?? ""),
        uf: String(drop.state ?? ""),
        cep: String(drop.postal_code ?? ""),
        logradouroCNPJ: String(drop.company_address ?? ""),
        numeroCNPJ: String(drop.company_address_number ?? ""),
        bairroCNPJ: String(drop.company_neighborhood ?? ""),
        municipioCNPJ: String(drop.company_municipality ?? ""),
        ufCNPJ: String(drop.company_state ?? ""),
        cepCNPJ: String(drop.company_postal_code ?? ""),
        parceiro: String(drop.partner ?? ""),
        valorPacote:
          drop.monthly_value === null
            ? ""
            : Number(drop.monthly_value).toLocaleString("pt-BR", {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              }),
        dataHoje: documentDate(kind === "service" ? drop.signed_at : drop.terminated_at),
        dataContrato: documentDate(drop.signed_at),
        dataDistrato: documentDate(drop.terminated_at),
        motivoDistrato: String(drop.termination_reason ?? ""),
        nomeMotorista: String(drop.name ?? ""),
        cpfMotorista: String(drop.cpf ?? ""),
        dataEmissaoCNH: documentDate(drop.cnh_issued_at),
        registroCNH: String(drop.cnh_registration ?? ""),
        banco: String(drop.bank_name ?? ""),
        agencia: String(drop.bank_branch ?? ""),
        conta: String(drop.bank_account ?? ""),
      };
      const safe = drop.name
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/(^-|-$)/g, "")
        .toLowerCase();
      await downloadContractPdf(
        template,
        data,
        (kind === "service"
          ? "contrato-prestacao-servico-"
          : "distrato-sociedade-") +
          safe +
          ".pdf",
        drop.registration_type === "last_mile" ? "last_mile" : "drop_off",
      );
      setState("PDF gerado e baixado.");
    } catch (error) {
      setState(
        error instanceof Error
          ? error.message
          : "Nao foi possivel gerar o PDF.",
      );
    }
  };
  return (
    <>
      <section className="form-section document-actions">
        <h3>Documentos do cadastro</h3>
        <p>
          Os documentos sao preenchidos com os dados deste cadastro e baixados
          em PDF.
        </p>
        <div>
          <button
            type="button"
            className="secondary"
            onClick={() => void generate("service")}
          >
            Baixar contrato em PDF
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => void generate("termination")}
          >
            Baixar distrato em PDF
          </button>
        </div>
        {state && <p className="form-message">{state}</p>}
      </section>
      <Suspense fallback={null}>
        <ContractTemplateManager scope={drop?.registration_type === "last_mile" ? "last_mile" : "drop_off"} />
      </Suspense>
    </>
  );
}
function Cadastro() {
  const { canScreen } = useAccess();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const editId = params.get("edit");
  const [values, setValues] = useState<Values>(blank);
  const [record, setRecord] = useState<Drop | null>(null);
  const [loading, setLoading] = useState(Boolean(editId));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState(false);
  const [reason, setReason] = useState("");
  const savingRef = useRef(false);
  const draftIdRef = useRef(crypto.randomUUID());
  const savedIdRef = useRef<string | null>(null);
  const uncertainInsertRef = useRef(false);
  const put = (key: string, value: string) =>
    setValues((v) => ({ ...v, [key]: value }));
  useEffect(() => {
    if (!supabase) return;
    if (!editId) { savedIdRef.current = null; uncertainInsertRef.current = false; draftIdRef.current = crypto.randomUUID(); setRecord(null); setValues(blank()); setReason(""); setLoading(false); return; }
    if (record?.id === editId) return;
    supabase
      .from("drops")
      .select("*")
      .eq("id", editId)
      .single()
      .then(({ data, error }) => {
        if (error) { setMessage(error.message); setSaveError(true); }
        else {
          setRecord(data as Drop);
          setReason("");
          const next = blank();
          [...fields, ...lastMileFields].forEach(
            (k) =>
              (next[k] =
                data?.[k] === null || data?.[k] === undefined
                  ? ""
                  : k === "monthly_value"
                    ? Number(data[k]).toLocaleString("pt-BR", {
                        style: "currency",
                        currency: "BRL",
                      })
                    : k.endsWith("_time")
                      ? normalizeTime(data[k])
                      : String(data[k])),
          );
          next.partner = normalizePartner(next.partner);
          next.zone = normalizeZone(next.zone);
          setValues(next);
        }
        setLoading(false);
      });
  }, [editId]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!supabase || savingRef.current) return;
    let targetId = editId || savedIdRef.current || record?.id;
    const stay = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "stay";
    setMessage(""); setSaveError(true);
    if (values.operation_started_at && values.operation_ended_at && values.operation_ended_at < values.operation_started_at) { setMessage("O fim da operação não pode ser anterior ao início."); return; }
    if (!statuses.includes(values.status)) {
      setMessage("Selecione um status válido para o cadastro.");
      return;
    }
    const latitude = values.latitude ? Number(values.latitude) : null;
    const longitude = values.longitude ? Number(values.longitude) : null;
    if (
      (latitude !== null &&
        (!Number.isFinite(latitude) || Math.abs(latitude) > 90)) ||
      (longitude !== null &&
        (!Number.isFinite(longitude) || Math.abs(longitude) > 180))
    ) {
      setMessage("Latitude ou longitude invÃ¡lida.");
      return;
    }
    const excluding = values.status.includes("EXCLU");
    let deactivationReason = "";
    if (excluding && (!editId || record?.is_active !== false)) {
      deactivationReason = reason.trim();
      if (!deactivationReason) { setMessage("A observação é obrigatória. O cadastro não foi desativado."); return; }
      setReason(deactivationReason);
    }
    savingRef.current = true;
    setSaving(true);
    try {
      if (!targetId && uncertainInsertRef.current) {
        const confirmation = await supabase.from("drops").select("id").eq("id", draftIdRef.current).maybeSingle();
        if (confirmation.error) throw confirmation.error;
        if (confirmation.data?.id) {
          targetId = confirmation.data.id;
          savedIdRef.current = targetId;
        }
      }
      const payload: Record<string, unknown> = {};
      fields.forEach((field) => {
        if (field === "latitude") payload[field] = latitude;
        else if (field === "longitude") payload[field] = longitude;
        else if (field === "monthly_value")
          payload[field] = values[field] ? Number(digits(values[field])) / 100 : null;
        else if (field === "size_sqm")
          payload[field] = values[field] ? Number(values[field]) : null;
        else payload[field] = values[field].trim() || null;
      });
      payload.name = values.name.trim();
      if (record?.registration_type === "last_mile") {
        lastMileFields.forEach(field => { payload[field] = values[field].trim() || null; });
      }
      if (excluding) {
        const { data: auth, error: authError } = await supabase.auth.getUser();
        if (authError || !auth.user) throw new Error("Entre novamente no sistema antes de desativar o cadastro.");
        payload.is_active = false;
        if (deactivationReason) {
          payload.deactivated_reason = deactivationReason;
          payload.deactivated_at = new Date().toISOString();
          payload.deactivated_by = auth.user.id;
        }
      } else {
        payload.is_active = true;
        if (record?.is_active === false) {
          payload.deactivated_reason = null;
          payload.deactivated_at = null;
          payload.deactivated_by = null;
        }
      }
      if (!targetId) uncertainInsertRef.current = true;
      const result = targetId
        ? await supabase
            .from("drops")
            .update(payload)
            .eq("id", targetId)
            .select()
            .single()
        : await supabase.from("drops").insert({ ...payload, id: draftIdRef.current }).select().single();
      if (result.error) throw result.error;
      if (!result.data?.id || result.data.status !== payload.status || result.data.is_active !== payload.is_active || (deactivationReason && result.data.deactivated_reason !== deactivationReason)) throw new Error("O banco não confirmou as alterações do cadastro. Confira sua permissão antes de tentar novamente.");
      savedIdRef.current = result.data.id;
      uncertainInsertRef.current = false;
      setRecord(result.data as Drop);
      setReason(""); setSaveError(false);
      setMessage(excluding ? "Cadastro desativado e motivo salvo." : "Cadastro salvo com sucesso.");
      if (stay) {
        if (!editId) {
          const nextParams = new URLSearchParams(params);
          nextParams.set("edit", result.data.id);
          setParams(nextParams, { replace: true });
        }
      } else {
        nav(result.data.registration_type === "last_mile" ? "/cadastros/last-mile" : "/cadastros");
      }
    } catch (error) {
      setMessage(`Não foi possível salvar. ${error instanceof Error ? error.message : String(error?.message || "Confira sua conexão e permissão.")}`);
      setSaveError(true);
    } finally { savingRef.current = false; setSaving(false); }
  };
  if (loading)
    return <section className="card">Carregando cadastroâ€¦</section>;
  if (!canScreen(record?.registration_type === "last_mile" ? "/cadastros/last-mile/novo" : "/cadastros/novo")) return <section className="card"><h2>Sem permissão</h2><p>A edição deste tipo de cadastro foi desabilitada para sua conta.</p></section>;
  return (
    <>
      <form className="cadastro-form" onSubmit={save}>
        <section className="form-section">
          <h3>{editId ? "Editar cadastro" : "Novo cadastro"}</h3>
          <div className="form-grid">
            <Select
              label="Status"
              value={values.status}
              set={(v) => put("status", v)}
              items={statuses}
            />
            <Input
              label={record?.registration_type === "last_mile" ? "Nome do motorista" : "Nome do Drop"}
              value={values.name}
              onChange={(v) => put("name", v)}
            />
            {record?.registration_type === "last_mile" && <>
              <Select label="Tipo de veículo" value={values.vehicle_type} set={value => put("vehicle_type", value)} items={VEHICLE_TYPES} />
              <Input label="Placa do veículo" value={values.vehicle_plate} onChange={value => put("vehicle_plate", value)} />
              <Select label="Tipo de chave PIX" value={values.pix_key_type} set={value => put("pix_key_type", value)} items={PIX_KEY_TYPES} />
              <label>Data de emissão da CNH<input type="date" value={values.cnh_issued_at} onChange={event => put("cnh_issued_at", event.target.value)} /></label>
              <Input label="Número de registro da CNH" value={values.cnh_registration} onChange={value => put("cnh_registration", value)} />
              <Input label="Banco" value={values.bank_name} onChange={value => put("bank_name", value)} />
              <Input label="Agência" value={values.bank_branch} onChange={value => put("bank_branch", value)} />
              <Input label="Número da conta" value={values.bank_account} onChange={value => put("bank_account", value)} />
              <fieldset className="full"><legend>Dias que vai trabalhar</legend>{["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"].map(day => <label key={day} className="check"><input type="checkbox" checked={values.work_days.split(", ").includes(day)} onChange={event => put("work_days", (event.target.checked ? [...values.work_days.split(", ").filter(Boolean), day] : values.work_days.split(", ").filter(value => value !== day)).join(", "))} />{day}</label>)}</fieldset>
            </>}
            {record?.registration_type !== "last_mile" && <Select
              label="Parceiro logÃ­stico"
              value={values.partner}
              set={(v) => put("partner", v)}
              items={partners}
            />}
            <Input
              label="ResponsÃ¡vel"
              value={values.responsible}
              onChange={(v) => put("responsible", v)}
            />
            <Input
              label="Telefone"
              value={values.phone}
              onChange={(v) => put("phone", v)}
              kind="phone"
            />
            <Input
              label="Telefone alternativo"
              value={values.alternate_phone}
              onChange={(v) => put("alternate_phone", v)}
              kind="phone"
            />
            <Input
              label="E-mail"
              value={values.email}
              onChange={(v) => put("email", v)}
              kind="email"
            />
            <Input
              label="CPF"
              value={values.cpf}
              onChange={(v) => put("cpf", v)}
              kind="cpf"
            />
            {record?.registration_type !== "last_mile" && <><Input
              label="Valor acordado (R$)"
              value={values.monthly_value}
              onChange={(v) => put("monthly_value", v)}
              kind="money"
            />
            <Input
              label="Tamanho do ponto (m²)"
              value={values.size_sqm}
              onChange={(v) => put("size_sqm", v)}
              kind="area"
            /></>}
            <Input
              label="Chave PIX"
              value={values.pix_key}
              onChange={(v) => put("pix_key", v)}
            />
            <Input
              label="Nome PIX"
              value={values.pix_holder_name}
              onChange={(v) => put("pix_holder_name", v)}
            />
          </div>
        </section>
        <section className="form-section">
          <h3>Localização</h3>
          <div className="form-grid">
            <Input
              label="Logradouro"
              value={values.address}
              onChange={(v) => put("address", v)}
            />
            <Input
              label="NÃºmero"
              value={values.address_number}
              onChange={(v) => put("address_number", v)}
              kind="number"
            />
            <Input
              label="Complemento"
              value={values.complement}
              onChange={(v) => put("complement", v)}
            />
            <Input
              label="Bairro"
              value={values.neighborhood}
              onChange={(v) => put("neighborhood", v)}
            />
            <PostalCodeLookup
              value={values.postal_code}
              onChange={(v) => put("postal_code", v)}
              address={{ street: values.address, neighborhood: values.neighborhood, city: values.municipality, state: values.state }}
              onAddress={address => setValues(current => ({ ...current, address: address.street, neighborhood: address.neighborhood, municipality: address.city, state: address.state }))}
            />
            <MunicipalityInput
              label="Município"
              value={values.municipality}
              state={values.state}
              onChange={(v) => put("municipality", v)}
            />
            <Select
              label="UF"
              value={values.state}
              set={(v) => put("state", v)}
              items={ufs}
            />
            <Input
              label="Latitude"
              value={values.latitude}
              onChange={(v) => put("latitude", v)}
              kind="coordinate"
            />
            <Input
              label="Longitude"
              value={values.longitude}
              onChange={(v) => put("longitude", v)}
              kind="coordinate"
            />
            <Input
              label="Zona / RegiÃ£o"
              value={values.zone}
              onChange={(v) => put("zone", v)}
              items={ZONES}
            />
          </div>
        </section>
        <section className="form-section">
          <h3>Dados empresariais</h3>
          <div className="form-grid">
            <Input
              label="CNPJ"
              value={values.cnpj}
              onChange={(v) => put("cnpj", v)}
              kind="cnpj"
            />
            <Input
              label="IE"
              value={values.state_registration}
              onChange={(v) => put("state_registration", v)}
            />
            <Input
              label="Nome empresarial"
              value={values.legal_name}
              onChange={(v) => put("legal_name", v)}
            />
            <Input
              label="Nome fantasia"
              value={values.trade_name}
              onChange={(v) => put("trade_name", v)}
            />
          </div>
        </section>
        <section className="form-section">
          <h3>Endereço do CNPJ</h3>
          <div className="form-grid">
            <Input label="Rua" value={values.company_address} onChange={(v) => put("company_address", v)} />
            <Input label="Número" value={values.company_address_number} onChange={(v) => put("company_address_number", v)} kind="number" />
            <Input label="Complemento" value={values.company_complement} onChange={(v) => put("company_complement", v)} />
            <Input label="Bairro" value={values.company_neighborhood} onChange={(v) => put("company_neighborhood", v)} />
            <PostalCodeLookup value={values.company_postal_code} onChange={value => put("company_postal_code", value)} address={{ street: values.company_address, neighborhood: values.company_neighborhood, city: values.company_municipality, state: values.company_state }} onAddress={address => setValues(current => ({ ...current, company_address: address.street, company_neighborhood: address.neighborhood, company_municipality: address.city, company_state: address.state }))} />
            <MunicipalityInput label="Cidade" value={values.company_municipality} state={values.company_state} onChange={(v) => put("company_municipality", v)} />
            <Select label="UF" value={values.company_state} set={(v) => put("company_state", v)} items={ufs} />
          </div>
        </section>
        <section className="form-section">
          <h3>HorÃ¡rio de operaÃ§Ã£o</h3>
          <div className="form-grid">
            <Select
              label="Abertura semanal"
              value={values.weekday_opening_time}
              set={(v) => put("weekday_opening_time", v)}
              items={times}
            />
            <Select
              label="Fechamento semanal"
              value={values.weekday_closing_time}
              set={(v) => put("weekday_closing_time", v)}
              items={times}
            />
            <Select
              label="Abertura sÃ¡bado"
              value={values.saturday_opening_time}
              set={(v) => put("saturday_opening_time", v)}
              items={times}
            />
            <Select
              label="Fechamento sÃ¡bado"
              value={values.saturday_closing_time}
              set={(v) => put("saturday_closing_time", v)}
              items={times}
            />
            <Select
              label="HorÃ¡rio bipagem semanal"
              value={values.weekday_scan_time}
              set={(v) => put("weekday_scan_time", v)}
              items={times}
            />
            <Select
              label="HorÃ¡rio bipagem sÃ¡bado"
              value={values.saturday_scan_time}
              set={(v) => put("saturday_scan_time", v)}
              items={times}
            />
            <label className="full">
              AnotaÃ§Ãµes
              <textarea
                value={values.notes}
                onChange={(e) => put("notes", e.target.value.toUpperCase())}
              />
            </label>
          </div>
        </section>
        <section className="form-section">
          <h3>Contrato e distrato</h3>
          <div className="form-grid">
            <label>Data do contrato<input type="date" value={values.signed_at} onChange={(e) => put("signed_at", e.target.value)} /></label>
            <label>Data do distrato<input type="date" value={values.terminated_at} onChange={(e) => put("terminated_at", e.target.value)} /></label>
            {record?.registration_type !== "last_mile" && <><label>Início da operação<input type="date" value={values.operation_started_at} onChange={(e) => put("operation_started_at", e.target.value)} /></label>
            <label>Fim da operação<input type="date" min={values.operation_started_at || undefined} value={values.operation_ended_at} onChange={(e) => put("operation_ended_at", e.target.value)} /></label></>}
            <label className="full">Motivo do distrato<textarea value={values.termination_reason} onChange={(e) => put("termination_reason", e.target.value)} placeholder="Informe o motivo, se houver distrato." /></label>
          </div>
        </section>
        {record?.registration_type !== "last_mile" && <DropPhotos dropId={editId || record?.id || null} />}
        <DropDocuments dropId={editId || record?.id || null} />
        {values.status.includes("EXCLU") && <label className="deactivation-reason">Motivo da desativação<textarea aria-label="Motivo da desativação" value={reason || (record?.is_active === false ? record.deactivated_reason || "" : "")} disabled={saving || record?.is_active === false} onChange={event => setReason(event.target.value)} /></label>}
        {message && <p className={saveError ? "error" : "form-message"} role={saveError ? "alert" : "status"}>{message}</p>}
        <div className="modal-actions">
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setValues(blank());
              nav(record?.registration_type === "last_mile" ? "/cadastros/last-mile" : "/cadastros");
            }}
          >
            Cancelar
          </button>
          <button type="submit" className="secondary" name="saveAction" value="stay" disabled={saving}>
            Salvar e permanecer
          </button>
          <button type="submit" className="primary compact" name="saveAction" value="exit" disabled={saving}>
            {saving
              ? "Salvando…"
              : editId
                ? "Salvar e sair"
                : "Salvar cadastro"}
          </button>
        </div>
      </form>
      <ContractButtons drop={record ? { ...record, signed_at: values.signed_at || null, terminated_at: values.terminated_at || null, termination_reason: values.termination_reason || null } : null} />
    </>
  );
}
function Empty({ title }: { title: string }) {
  return (
    <section className="empty-state">
      <span>PRÃ“XIMA ETAPA</span>
      <h2>{title}</h2>
      <p>Este mÃ³dulo serÃ¡ ligado Ã  nova base na prÃ³xima etapa.</p>
    </section>
  );
}
function App() {
  const location = useLocation();
  const [userId, setUserId] = useState("");
  const logged = Boolean(userId);
  const [checking, setChecking] = useState(true);
  const [recovering, setRecovering] = useState(false);
  useReaderViewport(location.pathname.replace(/\/+$/, '') === '/bipar' && !logged);
  useEffect(() => {
    if (!supabase) {
      setChecking(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setUserId(data.session?.user.id ?? "");
      setRecovering(hasPasswordRecoverySession());
      setChecking(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, s) => {
      setUserId(s?.user.id ?? "");
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
    });
    return () => listener.subscription.unsubscribe();
  }, []);
  if (location.pathname === '/enviar-nf') return <Suspense fallback={<main>Carregando...</main>}><InvoiceUpload /></Suspense>;
  if (location.pathname.replace(/\/+$/, '') === '/enviar-nota-motorista') return <Suspense fallback={<main>Carregando...</main>}><PublicLastMileDriverInvoice /></Suspense>;
  if (location.pathname.replace(/\/+$/, '') === '/contestar-fechamento') return <Suspense fallback={<main>Carregando...</main>}><ContestationUpload /></Suspense>;
  if (location.pathname.replace(/\/+$/, '') === '/cadastrar-drop') return <Suspense fallback={<main>Carregando...</main>}><PublicDropRegistration /></Suspense>;
  if (location.pathname.replace(/\/+$/, '') === '/mapa-drops') return <Suspense fallback={<main>Carregando mapa...</main>}><PublicDropMap /></Suspense>;
  if (location.pathname.replace(/\/+$/, '') === '/roteiro') return <Suspense fallback={<main>Carregando roteiro...</main>}><SharedRouteDriver /></Suspense>;
  if (checking) return <main className="auth-page" />;
  if (recovering || location.pathname.replace(/\/+$/, '') === '/recuperar-senha') return <Login onSuccess={setUserId} recovery hasRecoverySession={logged && recovering} onRecovered={() => setRecovering(false)} />;
  if (!logged) return <Login onSuccess={setUserId} />;
  const exit = async () => {
    await supabase?.auth.signOut();
    setUserId("");
  };
  if (location.pathname.replace(/\/+$/, '') === '/bipar') return <AccessProvider revalidateMs={15000}><Suspense fallback={<main>Carregando leitor...</main>}><LabelReaderPortal onExit={() => void exit()} /></Suspense></AccessProvider>;
  return (
    <SecureLayout onExit={() => void exit()}>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route
          path="/cadastros"
          element={
            <Guard permission="cadastros_view">
              <Lista />
            </Guard>
          }
        />
        <Route
          path="/cadastros/novo"
          element={
            <Guard permission="cadastros_create">
              <Cadastro />
            </Guard>
          }
        />
        <Route path="/cadastros/last-mile" element={<Guard permission="cadastros_view"><Lista kind="last_mile" /></Guard>} />
        <Route path="/cadastros/pre-cadastros" element={<DropRegistrationReview onOpenDrop={id => { window.location.assign(`/cadastros/novo?edit=${encodeURIComponent(id)}`); }} />} />
        <Route path="/cadastros/last-mile/novo" element={<Guard permission="cadastros_create">{new URLSearchParams(location.search).has("edit") ? <Cadastro /> : <LastMileCadastro />}</Guard>} />
        <Route path="/last-mile-varzea/importar-motoristas" element={<Guard permission="cadastros_view"><Guard permission="cadastros_create"><LastMileImport /></Guard></Guard>} />
        <Route path="/cadastros/mais-envios" element={<Guard permission="cadastros_view"><MaisEnvios /></Guard>} />
        <Route path="/cadastros/mais-envios/novo" element={<MaisEnvios view="form" />} />
        <Route path="/financas/*" element={<FinancasGate />} />
        <Route path="/financeiro/mais-envios/*" element={<Guard permission="financeiro_view"><MaisEnviosFinanceiro /></Guard>} />
        <Route path="/last-mile-varzea/fechamento-quinzenal" element={<Guard permission="financeiro_view"><Guard permission="cadastros_view"><LastMileClosing /></Guard></Guard>} />
        <Route path="/last-mile-varzea/notas-fiscais" element={<Guard permission="financeiro_view"><LastMileDriverInvoices /></Guard>} />
        <Route path="/financeiro/notas-fiscais" element={<Guard permission="financeiro_view"><FinancialInvoices /></Guard>} />
        <Route path="/financeiro/contestacoes" element={<Guard permission="financeiro_view"><FinancialContestations /></Guard>} />
        <Route path="/financeiro/jt/indicadores" element={<Guard permission="financeiro_view"><SlaIndicators key={userId} userId={userId} /></Guard>} />
        <Route path="/financeiro/jt/expedicao" element={<Guard permission="financeiro_view"><JtDispatch key={userId} userId={userId} /></Guard>} />
        <Route path="/financeiro/jt/monitoramento" element={<Guard permission="financeiro_view"><JtMonitoring /></Guard>} />
        <Route path="/financeiro/jt/fechamento" element={<Guard permission="financeiro_view"><Financeiro key="jt" scope="jt" /></Guard>} />
        <Route path="/financeiro/jt/pagamento-total" element={<Guard permission="financeiro_view"><FinanceiroVisuais kind="total" scope="jt" /></Guard>} />
        <Route path="/financeiro/jt/pagamento-detalhes" element={<Guard permission="financeiro_view"><FinanceiroVisuais kind="details" scope="jt" /></Guard>} />
        <Route path="/financeiro/jt/extravios" element={<Guard permission="financeiro_view"><FinanceiroVisuais kind="losses" scope="jt" /></Guard>} />
        <Route path="/financeiro/jt/tickets" element={<Navigate to="/last-mile-varzea/tickets" replace />} />
        <Route path="/last-mile-varzea/tickets" element={<Guard permission="last_mile_tickets_access"><JtTickets /></Guard>} />
        <Route path="/last-mile-varzea/retidos-sem-movimentacao" element={<LastMileRetained />} />
        <Route path="/last-mile-varzea/checklist-diario" element={<LastMileChecklist />} />
        <Route path="/last-mile-varzea/salvados-e-avaria" element={<LastMileSalvage />} />
        <Route
          path="/financeiro"
          element={
            <Guard permission="financeiro_view">
              <Financeiro key="imile" />
            </Guard>
          }
        />
        <Route
          path="/financeiro/pagamento-total"
          element={
            <Guard permission="financeiro_view">
              <FinanceiroVisuais kind="total" />
            </Guard>
          }
        />
        <Route
          path="/financeiro/pagamento-detalhes"
          element={
            <Guard permission="financeiro_view">
              <FinanceiroVisuais kind="details" />
            </Guard>
          }
        />
        <Route
          path="/financeiro/cnab"
          element={
            <Guard permission="financeiro_view">
              <CnabUpload />
            </Guard>
          }
        />
        <Route
          path="/financeiro/extravios"
          element={
            <Guard permission="financeiro_view">
              <FinanceiroVisuais kind="losses" />
            </Guard>
          }
        />
        <Route
          path="/funcionarios"
          element={
            <Guard permission="funcionarios_view">
              <Funcionarios />
            </Guard>
          }
        />
        <Route
          path="/extravios"
          element={
            <Guard permission="financeiro_view">
              <FinanceiroVisuais kind="losses" />
            </Guard>
          }
        />
        <Route
          path="/configuracoes"
          element={
            <Guard permission="configuracoes_manage">
              <Configuracoes />
            </Guard>
          }
        />
        <Route path="/leitor-etiquetas" element={<LabelReaderGate />} />
        <Route path="/rotas-entrega" element={<RouteManagementGate />} />
        <Route path="/rotas-compartilhadas" element={<RouteManagementGate shared />} />
        <Route path="/mensagens" element={<ReadyMessages />} />
        <Route path="/documentos" element={<Documents />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </SecureLayout>
  );
}
function SecureLayout({
  children,
  onExit,
}: {
  children: React.ReactNode;
  onExit: () => void;
}) {
  return (
    <AccessProvider revalidateMs={15000}>
      <SecureLayoutInner onExit={onExit}>{children}</SecureLayoutInner>
    </AccessProvider>
  );
}
function SecureLayoutInner({
  children,
  onExit,
}: {
  children: React.ReactNode;
  onExit: () => void;
}) {
  const nav = useNavigate();
  const loc = useLocation();
  const { canScreen, loading } = useAccess();
  const labels: Record<string, string> = {
    "/": "Visão Geral - Detalhada",
    "/cadastros": "Cadastros",
    "/cadastros/novo": "Novo cadastro",
    "/cadastros/pre-cadastros": "Pre-cadastros recebidos",
    "/cadastros/last-mile": "Last Mile Várzea - Motoristas",
    "/cadastros/last-mile/novo": "Novo cadastro Last Mile",
    "/cadastros/mais-envios": "Cadastros Mais Envios",
    "/cadastros/mais-envios/novo": "Cadastro Mais Envios",
    "/financeiro": "Fechamento",
    "/financeiro/notas-fiscais": "Notas fiscais",
    "/financeiro/contestacoes": "Contestações",
    "/financeiro/jt/indicadores": "Indicadores J&T",
    "/financeiro/jt/expedicao": "Fim de expedição J&T",
    "/financeiro/jt/monitoramento": "Monitoramento J&T",
    "/financeiro/jt/fechamento": "J&T - Importar fechamento",
    "/financeiro/jt/pagamento-total": "J&T - Pagamento Total",
    "/financeiro/jt/pagamento-detalhes": "J&T - Pagamento Detalhes",
    "/financeiro/jt/extravios": "J&T - Extravios",
    "/last-mile-varzea/tickets": "Last Mile Várzea - Tickets",
    "/last-mile-varzea/retidos-sem-movimentacao": "Retidos e sem movimentação",
    "/last-mile-varzea/fechamento-quinzenal": "Last Mile Várzea - Fechamento quinzenal",
    "/last-mile-varzea/notas-fiscais": "Last Mile Várzea - Notas fiscais dos motoristas",
    "/last-mile-varzea/importar-motoristas": "Last Mile Várzea - Importar motoristas",
    "/financeiro/mais-envios/pagamento-total": "Mais Envios - Pagamento total",
    "/financeiro/mais-envios/pagamento-detalhes": "Mais Envios - Pagamento detalhes",
    "/financeiro/pagamento-total": "Pagamento Total",
    "/financeiro/pagamento-detalhes": "Pagamento Detalhes",
    "/financeiro/cnab": "Gerar CNAB",
    "/financeiro/extravios": "Extravios",
    "/funcionarios": "Funcionários",
    "/configuracoes": "Configurações",
    "/documentos": "Documentos",
    "/leitor-etiquetas": "Leitor de etiquetas",
    "/rotas-entrega": "Rotas de entrega",
    "/rotas-compartilhadas": "Roteiros compartilhados",
    "/mensagens": "Mensagens prontas",
  };
  if (loading) return <main className="auth-page">Carregando permissoes...</main>;
  return (
    <div className="app">
      <aside>
        <div className="side-brand">
          <img
            className="side-logo"
            src="/brand/movidos-fish.png"
            alt="Movidos"
          />
          <span>
            SISTEMA
            <br />
            <small>MOVIDOS</small>
          </span>
        </div>
        <MainNavigation />
        <div className="side-bottom">
          <button className="link-button" onClick={onExit}>
            Sair
          </button>
        </div>
      </aside>
      <main className="content">
        <header>
          <div>
            <p className="eyebrow">SISTEMA MOVIDOS</p>
            <h1>{loc.pathname.startsWith("/financas") ? "Financeiro" : labels[loc.pathname] ?? loc.pathname.slice(1)}</h1>
          </div>
        </header>
        <Suspense
          fallback={
            <section className="card" role="status">
              Carregando...
            </section>
          }
        >
          {canScreen(loc.pathname + loc.hash) ? children : <section className="card employee-locked"><h2>Sem permissão</h2><p>Esta tela não foi liberada para sua conta. Peça a Fábio ou Talita para conferir suas permissões.</p></section>}
        </Suspense>
      </main>
    </div>
  );
}
function FinancasGate() {
  const { loading, canAccessFinancas } = useAccess();
  if (loading) return <section className="card" role="status">Carregando permissões...</section>;
  if (!canAccessFinancas) return <section className="card employee-locked"><h2>Acesso restrito</h2><p>Esta área está disponível somente para Fábio e Talita.</p></section>;
  return <Financas />;
}
function RouteManagementGate({ shared = false }: { shared?: boolean }) {
  const { loading, canManageDeliveryRoutes } = useAccess();
  if (loading)
    return <section className="card">Carregando permissões...</section>;
  if (!canManageDeliveryRoutes)
    return (
      <section className="card employee-locked">
        <p className="eyebrow">ACESSO RESTRITO</p>
        <h2>Sem permissão</h2>
        <p>Esta área está disponível somente para a conta autorizada.</p>
      </section>
    );
  return shared ? <SharedRouteManager /> : <RouteManagement />;
}
export default App;
