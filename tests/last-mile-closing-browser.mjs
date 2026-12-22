import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import * as XLSX from "xlsx";

const origin = process.env.LAST_MILE_BASE_URL || "http://127.0.0.1:5186";
const id = "11111111-1111-4111-8111-111111111111";
const user = { id, email: "operador@example.invalid", aud: "authenticated" };
const jwt = ["local", Buffer.from(JSON.stringify({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url"), "test"].join(".");
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
  ["Numero de pedido JMS", "Responsavel pela entrega", "Codigo entregador", "Horario da entrega"],
  ["1", "F Ana Teste", "0001", "21/11/2026"],
  ["2", "F Ana Teste", "0001", "22/11/2026"],
  ["3", "Nome sem cadastro", "0002", "22/11/2026"],
]), "BASE DE DADOS");
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
  ["Número do Pedido JMS", "ID Funcionário", "Entregador", "Valor Total do Desconto"],
  ["PNR1", "0001", "F Ana Teste", 1.15],
  ["PNR2", "9999", "Sem vínculo", 3],
]), "DESCONTOS PNR");
const browser = await chromium.launch({ channel: "msedge" });
try {
  for (const allowed of [true, false]) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const errors = [];
    const sends = [];
    await context.addInitScript(({ origin, user, jwt }) => {
      if (location.origin === origin) localStorage.setItem("sb-hcpvmahmiqipghceylle-auth-token", JSON.stringify({
        access_token: jwt, refresh_token: "local-only", token_type: "bearer", expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, user,
      }));
    }, { origin, user, jwt });
    await context.route("**/*", async route => {
      const request = route.request(), url = new URL(request.url());
      try {
        if (url.origin === origin) {
          if (url.pathname === "/api/financial/last-mile") {
            assert.ok(allowed);
            assert.equal(request.method(), "POST");
            const data = request.postDataJSON();
            assert.equal(data.driverCode, "0001");
            assert.equal(data.contactId, "ana");
            assert.equal(data.expectedEmail, "ana@example.invalid");
            assert.equal(data.expectedCents, 415);
            assert.equal(data.subject, "Assunto editado");
            assert.equal(data.body, "Mensagem editada");
            assert.equal(XLSX.read(data.workbook, {type:"base64"}).SheetNames[0], "BASE DE DADOS");
            sends.push(data);
            return route.fulfill({ json: {status:"aceito",duplicate:false} });
          }
          assert.ok(!url.pathname.startsWith("/api/"));
          return route.continue();
        }
        assert.equal(request.method(), "GET");
        assert.equal(url.hostname, "hcpvmahmiqipghceylle.supabase.co");
        const table = url.pathname.split("/").at(-1);
        if (table === "user") return route.fulfill({ json: user });
        if (table === "user_profiles") return route.fulfill({ json: { ...user, role: "operador", is_active: true } });
        if (table === "user_module_permissions") return route.fulfill({ json: { user_id: id, screen_access_version:2,screen_access:{'/last-mile-varzea/fechamento-quinzenal':allowed} } });
        assert.equal(table, "drops");
        assert.ok(allowed);
        assert.equal(url.searchParams.get("registration_type"), "eq.last_mile");
        assert.equal(url.searchParams.get("select"), "id,name,email");
        return route.fulfill({ json: [{ id: "ana", name: "Ana Teste", email: "ana@example.invalid" }] });
      } catch (error) { errors.push(error.message); return route.abort(); }
    });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${origin}/last-mile-varzea/fechamento-quinzenal`);
    try { if (allowed) {
      await page.getByRole("heading", {name:"Fechamento quinzenal",exact:true}).waitFor();
      assert.equal(await page.getByRole("heading", {level:1}).count(),1);
      const help=page.locator("details.ui-help").filter({hasText:"Ajuda com a planilha"});
      assert.equal(await help.evaluate(element=>element.open),false);
      await help.locator("summary").click();
      await help.getByText(/BASE DE DADOS/).waitFor();
      await help.locator("summary").click();
      await page.getByLabel("Planilha de fechamento").setInputFiles({
        name: "simulado.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
      }, { timeout: 8000 });
      const reports = page.getByRole("table", { name: "Relatórios por motorista" });
      const draftButton = reports.getByRole("button", { name: "Baixar rascunho do motorista 0001" });
      await page.waitForFunction(() => document.querySelector('[aria-label="Cadastro do motorista 0001"]')?.value === "ana");
      assert.ok(await reports.getByRole("button", { name: "Baixar rascunho do motorista 0002" }).isDisabled());
      await page.getByRole("table", { name: "Pacotes por motorista e dia" }).getByRole("row").filter({ hasText: "F Ana Teste" }).getByText(/5,30/).waitFor();
      await page.getByRole("table", { name: "Pacotes por motorista e dia" }).getByRole("row").filter({ hasText: "F Ana Teste" }).getByText(/4,15/).waitFor();
      await page.getByText("Descontos PNR pendentes:", { exact: false }).waitFor();
      await page.getByLabel("Assunto do e-mail").fill("Assunto editado");
      await page.getByLabel("Mensagem do e-mail").fill("Mensagem editada");
      const [draft] = await Promise.all([page.waitForEvent("download"), draftButton.click()]);
      const content = await readFile(await draft.path(), "utf8");
      assert.match(content, /To: ana@example\.invalid/);
      assert.match(content, /X-Unsent: 1/);
      assert.match(content, /application\/pdf/);
      assert.match(content, /JVBER/);
      const [pdf] = await Promise.all([page.waitForEvent("download"), reports.getByRole("button", { name: "Baixar PDF do motorista 0002" }).click()]);
      assert.equal((await readFile(await pdf.path())).subarray(0, 5).toString(), "%PDF-");
      const sendButton = reports.getByRole("button", { name: "Enviar e-mail do motorista 0001" });
      page.once("dialog", dialog => dialog.dismiss());
      await sendButton.click();
      assert.equal(sends.length,0);
      page.once("dialog", dialog => dialog.accept());
      await sendButton.click();
      await page.getByText("Aceito pelo provedor. Isso não confirma a entrega na caixa de entrada.", {exact:true}).waitFor();
      assert.equal(sends.length,1);
      assert.equal(await sendButton.isDisabled(),true);
    } else {
      await page.getByRole("heading", { name: "Sem permissão" }).waitFor({ timeout: 8000 });
      assert.equal(await page.getByLabel("Planilha de fechamento").count(), 0);
    }
    assert.deepEqual(errors, []);
    } catch (error) {
      throw new Error(`${error.message}\nPage: ${(await page.locator("body").innerText()).slice(0, 1000)}\nBrowser errors: ${errors.join("; ")}`, { cause: error });
    }
    await context.close();
  }
  console.log("PASS: access gate, workbook preview, PDF, EML recipient and attachment; no real requests or emails.");
} finally { await browser.close(); }
