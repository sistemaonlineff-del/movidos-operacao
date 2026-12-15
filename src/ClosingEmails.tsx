import { useEffect, useMemo, useRef, useState } from "react";
import type { DataRow } from "./financialData";
import { key, text } from "./financialData";
import { supabase } from "./lib/supabase";
import { financialTable, type FinancialScope } from "./financialScope";

const legacySubject = "FECHAMENTO 2Q DE JUNHO - IMILE";
const legacyBody = `BOA TARDE!

SEGUE EM ANEXO O FECHAMENTO REFERENTE AO PERÍODO DE 15 A 30/06, 2Q DE JUNHO, DA IMILE DELIVERY.

PEÇO QUE SE ALGUÉM QUISER CONTESTAR É SÓ ENVIAR AS CÂMERAS DO MOMENTO EM QUE A SACA COM AQUELE PACOTE EXTRAVIA FOI FEITA, DO INÍCIO AO FIM DA SACA. NÃO PRECISA SER FILMAGEM QUE MOSTRE O QUE ESTÁ ESCRITO NO PACOTE, MAS PRECISO QUE MOSTRE COLOCANDO NA SACA A MESMA QUANTIDADE DE PACOTES QUE CONSTAM NO SISTEMA E DEPOIS FECHANDO A SACA, SÓ ISSO JÁ É SUFICIENTE. QUEM NÃO TEM CÂMERA, RECOMENDO QUE INVISTA EM UMA BARATINHA COM CARTÃO DE MEMÓRIA E COLOQUE FILMANDO O LOCAL ONDE AS SACAS SÃO FEITAS, COM 2 CARTÕES DE MEMÓRIA É POSSÍVEL GRAVAR 30 DIAS OU MAIS, DEPENDENDO DA CÂMERA.

EM CASO DE DÚVIDAS, ESTAMOS À DISPOSIÇÃO.

ATENCIOSAMENTE,
TALITA PREVIATTI.
(11) 92622-6508`;

type Result = { drop: string; status: string; error: string };

export default function ClosingEmails({
  rows,
  period,
  partner,
  loading,
  loadFailed,
  canSend,
  scope = "imile",
}: {
  rows: DataRow[];
  period: string;
  partner: string;
  loading: boolean;
  loadFailed: boolean;
  canSend: boolean;
  scope?: FinancialScope;
}) {
  const templateKey = scope === "jt" ? "jt_financial_closing" : "financial_closing";
  const defaultSubject = scope === "jt" ? "FECHAMENTO - J&T" : legacySubject;
  const defaultBody = scope === "jt" ? "Olá!\n\nSegue em anexo o fechamento J&T do período selecionado.\n\nEm caso de dúvidas, entre em contato com a equipe Movidos." : legacyBody;
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState(defaultBody);
  const [results, setResults] = useState<Result[]>([]);
  const [saving, setSaving] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [message, setMessage] = useState("");
  const sending = useRef(false);
  const [verifying, setVerifying] = useState(false);
  const [testRetryId, setTestRetryId] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    supabase
      .from("email_templates")
      .select("subject,body")
      .eq("key", templateKey)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          setSubject(data.subject || defaultSubject);
          setBody(data.body || defaultBody);
        }
      });
  }, []);
  useEffect(() => {
    if (!supabase || !period || !partner) {
      setResults([]);
      return;
    }
    let current = true;
    supabase
      .from(financialTable("email_logs", scope))
      .select("drop_name_snapshot,status,error_message")
      .eq("period_label", period)
      .eq("partner", partner)
      .order("sent_at", { ascending: false })
      .limit(100)
      .then(({ data }) => {
        if (!current || sending.current) return;
        setResults(
          (data ?? []).map((row) => ({
            drop: row.drop_name_snapshot || "",
            status: String(row.status || "").toUpperCase(),
            error: row.error_message || "",
          })),
        );
      });
    return () => { current = false; };
  }, [period, partner]);

  const groups = useMemo(() => {
    const grouped = new Map<string, DataRow[]>();
    rows.forEach((row) => {
      const identity = JSON.stringify([row.periodId, row.dropId, key(row.drop), row.referenceCnpj, text(row.email).toLowerCase(), row.responsible]);
      grouped.set(identity, [...(grouped.get(identity) ?? []), row]);
    });
    return [...grouped.values()];
  }, [rows]);

  const blocked = !canSend ? "Você precisa de permissão para gerenciar o financeiro."
    : loading ? "Aguarde a atualização dos pagamentos salvos."
    : loadFailed ? "Não foi possível atualizar os pagamentos. Use Atualizar antes de enviar."
    : !period || !partner ? "Selecione um período e um parceiro nos filtros acima."
    : !groups.length ? "Nenhum pagamento para estes filtros. Ajuste os filtros e tente novamente."
    : !subject.trim() || !body.trim() ? "Preencha o assunto e o texto do e-mail."
    : "";
  const selection = useMemo(() => ({ groups, period, partner, subject, body, blocked }),
    [groups, period, partner, subject, body, blocked]);
  const [plan, setConfirmation] = useState<{ from: string; selection: typeof selection } | null>(null);
  const confirmation = plan?.selection === selection ? plan : null;
  const latestSelection = useRef(selection);
  useEffect(() => {
    latestSelection.current = selection;
    setConfirmation(null);
  }, [selection]);

  const save = async () => {
    if (!supabase) return;
    setSaving(true);
    setMessage("");
    const { data: auth } = await supabase.auth.getUser();
    const { error } = await supabase
      .from("email_templates")
      .upsert({
        key: templateKey,
        subject,
        body,
        updated_by: auth.user?.id ?? null,
      });
    setSaving(false);
    setMessage(error ? error.message : "Modelo de e-mail salvo com sucesso!");
  };

  const requestMail = async (payload?: DataRow) => {
    const session = await supabase?.auth.getSession();
    const token = session?.data.session?.access_token;
    if (!token) throw new Error("Entre novamente no sistema.");
    const response = await fetch(`/api/financial/send-closing${scope === "jt" ? "?scope=jt" : ""}`, {
      method: payload ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: payload ? JSON.stringify(scope === "jt" ? { ...payload, scope } : payload) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error(`A API de e-mail não respondeu corretamente (HTTP ${response.status}). Confira o deploy e os logs da função na Vercel. Nenhum envio foi confirmado.`);
    }
    const result = await response.json();
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("A API retornou uma resposta inválida. Confira os logs do servidor.");
    return { ...result, ok: response.ok, httpStatus: response.status };
  };

  const verifyConnection = async () => {
    if (sending.current) return;
    sending.current = true;
    setVerifying(true);
    setPreparing(true);
    setMessage("");
    try {
      const result = await requestMail({ mode: "verify" });
      setMessage(result.ok && result.status === "verified"
        ? result.message
        : result.error || "Não foi possível verificar a conexão. Nenhum e-mail foi enviado.");
    } catch (caught) {
      setMessage(`${(caught as Error).message || "Falha de conexão."} A verificação não envia e-mails.`);
    } finally {
      sending.current = false;
      setVerifying(false);
      setPreparing(false);
    }
  };

  const sendTest = async () => {
    const confirmation = testRetryId
      ? "Você conferiu os Enviados da conta remetente e a entrada/spam de fabioaf9@gmail.com e não encontrou o teste? Autorizar UMA repetição para fabioaf9@gmail.com, com PDF fictício, preservando o histórico?"
      : "Enviar um e-mail real de teste para fabioaf9@gmail.com, com PDF fictício e sem dados dos DROPs?";
    if (sending.current || !window.confirm(confirmation)) return;
    sending.current = true;
    setPreparing(true);
    setMessage("");
    try {
      const payload = testRetryId ? { mode: "test", retryOf: testRetryId, reconciled: true } : { mode: "test" };
      setTestRetryId(null);
      const result = await requestMail(payload);
      if (result.status === "incerto" && typeof result.retryOf === "string") setTestRetryId(result.retryOf);
      if (result.status === "aceito") {
        setMessage(result.duplicate
          ? "Este teste já foi aceito pelo provedor; não foi reenviado. Confira fabioaf9@gmail.com, inclusive o spam."
          : "Teste aceito pelo provedor para fabioaf9@gmail.com. Confira a caixa de entrada e o spam; a entrega ainda não foi confirmada.");
      } else setMessage(result.error || "O envio do teste não foi confirmado.");
    } catch (caught) {
      setMessage(`${(caught as Error).message || "Falha de conexão."} Confira a caixa remetente antes de repetir o teste.`);
    } finally {
      sending.current = false;
      setPreparing(false);
    }
  };

  const prepare = async () => {
    if (sending.current || blocked) return;
    sending.current = true;
    setPreparing(true);
    setMessage("Verificando a configuração do envio…");
    try {
      const configuration = await requestMail();
      if (latestSelection.current !== selection) {
        setMessage("A seleção mudou. Confira os filtros e clique em Enviar e-mails novamente.");
        return;
      }
      if (!configuration.ok || configuration.configured !== true || !text(configuration.from)) {
        throw new Error(configuration.error || "Envio não configurado. Peça ao administrador para verificar a API e a conta remetente.");
      }
      if (configuration.testRecipient && groups.some(group => text(group[0].email).toLowerCase() !== text(configuration.testRecipient).toLowerCase())) {
        throw new Error("Modo de teste ativo: os fechamentos dos clientes estão bloqueados por MAIL_TEST_RECIPIENT. Fale com o administrador; nenhum e-mail foi enviado.");
      }
      setConfirmation({ from: configuration.from, selection });
      setMessage("Confira o período, o parceiro e o remetente antes de confirmar.");
    } catch (caught) {
      setMessage(`${(caught as Error).message || "Não foi possível verificar o serviço de e-mail."} Nenhum envio foi iniciado.`);
    } finally {
      sending.current = false;
      setPreparing(false);
    }
  };

  const sendClosing = async () => {
    if (sending.current || blocked || !confirmation) return;
    sending.current = true;
    setPreparing(true);
    setConfirmation(null);
    const next: Result[] = [];
    try {
      setResults([]);
      for (const group of groups) {
        const row = group[0];
        if (!row.dropId || !row.periodId) {
          next.push({ drop: text(row.drop), status: "ERRO", error: "Confira o vínculo do DROP com o cadastro e o período." });
          setResults([...next]);
          continue;
        }
        setMessage(`Enviando ${next.length + 1} de ${groups.length}: ${text(row.drop)}`);
        try {
          const result = await requestMail({ dropId: row.dropId, periodId: row.periodId, detailIds: group.map(detail => detail.id), period, partner, subject, body });
          const status = result.ok && result.status === "aceito" ? "ACEITO"
            : result.status === "incerto" || result.ok || (result.httpStatus >= 500 && result.httpStatus !== 503) ? "INCERTO" : "ERRO";
          next.push({ drop: text(row.drop), status, error: result.error || (status === "INCERTO"
            ? "O envio não foi confirmado. Confira a caixa remetente antes de tentar novamente."
            : status === "ERRO" ? `A API recusou o envio (HTTP ${result.httpStatus}). Confira a configuração ou tente entrar novamente.`
            : result.duplicate ? "Já aceito anteriormente; não reenviado." : "") });
          setResults([...next]);
          if (status === "INCERTO" || [401, 403, 503].includes(result.httpStatus)) break;
        } catch {
          next.push({ drop: text(row.drop), status: "INCERTO", error: "Conexão interrompida. Confira a caixa remetente antes de tentar novamente." });
          setResults([...next]);
          break;
        }
      }
      setMessage(`Aceitos pelo servidor de e-mail: ${next.filter(item => item.status === "ACEITO").length}. Sem confirmação: ${next.filter(item => item.status === "INCERTO").length}. Erros: ${next.filter(item => item.status === "ERRO").length}. Não processados: ${groups.length - next.length}.${next.some(item => item.status !== "ACEITO") ? " Confira os detalhes por DROP abaixo." : " A aceitação não confirma a entrega."}`);
    } catch (caught) {
      setMessage((caught as Error).message || "Não foi possível iniciar o envio.");
    } finally {
      sending.current = false;
      setPreparing(false);
    }
  };

  return (
    <section className="card closing-emails">
      <div className="closing-email-heading">
        <div>
          <p className="eyebrow">E-MAIL</p>
          <h3>Enviar fechamento por e-mail</h3>
        </div>
        <div>
          <button
            className="secondary"
            disabled={!canSend || saving || preparing || !!confirmation}
            onClick={() => void verifyConnection()}
            title="Testar autenticação SMTP sem enviar e-mail"
          >
            {verifying ? "Verificando…" : "Verificar conexão"}
          </button>
          <button
            className="secondary"
            disabled={!canSend || saving || preparing || !!confirmation}
            onClick={() => void sendTest()}
            title={testRetryId ? "Repetir uma vez após conferir as caixas de e-mail" : "Enviar teste para fabioaf9@gmail.com"}
          >
            {testRetryId ? "Repetir teste" : "Enviar teste"}
          </button>
          <button
            className="secondary"
            disabled={!canSend || saving || preparing || !!confirmation}
            onClick={() => void save()}
          >
            {saving ? "Salvando…" : "Salvar modelo"}
          </button>
          <button
            className="primary compact"
            disabled={saving || preparing || !!blocked || !!confirmation}
            onClick={() => void prepare()}
          >
            Enviar e-mails
          </button>
        </div>
        {blocked && <p className="financial-hint">{blocked}</p>}
        <p className="form-message" role="status" hidden={!message}>{message}</p>
        {confirmation && !blocked && (
          <div role="group" aria-label="Confirmar envio de fechamentos">
            <p>Enviar o fechamento {period} de {partner} para {groups.length} destinatário(s), usando {confirmation.from}?</p>
            <button type="button" className="secondary" onClick={() => {
              setConfirmation(null);
              setMessage("Envio cancelado. Nenhum e-mail foi enviado.");
            }}>Cancelar envio</button>
            <button type="button" className="primary" onClick={() => void sendClosing()}>Confirmar envio</button>
          </div>
        )}
      </div>
      <div className="email-template-grid">
        <label>
          Assunto do e-mail
          <input
            disabled={preparing}
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </label>
        <label className="full">
          Texto do e-mail
          <textarea
            disabled={preparing}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        </label>
      </div>
      {results.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>DROP</th>
                <th>Status</th>
                <th>Erro do e-mail</th>
              </tr>
            </thead>
            <tbody>
              {results.map((result, index) => (
                <tr key={`${result.drop}-${index}`}>
                  <td>{result.drop}</td>
                  <td>
                    <span
                      className={`pill ${["ERRO", "INCERTO", "ENVIANDO"].includes(result.status) ? "status-problem" : "status-active"}`}
                    >
                      {result.status}
                    </span>
                  </td>
                  <td>{result.error || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
