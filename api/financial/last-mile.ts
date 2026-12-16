import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { createHash } from 'node:crypto';
import { closingDate, parseLastMileClosing } from '../../src/lastMileClosingData.js';
import { driverPdf } from '../../src/lastMileClosingPdf.js';
import { configuredMailer, MailError, mailFailureMessage } from '../../server/closing-mail.js';
import { screenAllowed } from '../../src/screenPermissions.js';

const emailPattern = /^[^\s<>@,;:"\\]+@[^\s<>@,;:"\\]+\.[^\s<>@,;:"\\]+$/;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const config = { maxDuration: 60 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' });
  try {
    const token = typeof req.headers.authorization === 'string' ? /^Bearer\s+(\S+)$/i.exec(req.headers.authorization)?.[1] : null;
    if (!token) throw new MailError(401, 'Entre novamente no sistema.');
    const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new MailError(503, 'Envio indisponível: confira a configuração do servidor.');
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await admin.auth.getUser(token);
    if (authError || !auth.user) throw new MailError(401, 'Sessão inválida.');
    const { data: profile, error: profileError } = await admin.from('user_profiles').select('role,is_active').eq('id', auth.user.id).maybeSingle();
    if (profileError) throw new MailError(503, 'Não foi possível conferir o acesso.');
    if (profile?.is_active !== true) throw new MailError(403, 'Usuário sem acesso.');
    if (profile.role !== 'admin') {
      const { data: permission, error } = await admin.from('user_module_permissions').select('financeiro_view,financeiro_manage,cadastros_view,screen_access').eq('user_id', auth.user.id).maybeSingle();
      if (error) throw new MailError(503, 'Não foi possível conferir as permissões.');
      if (!permission?.financeiro_view || !permission.financeiro_manage || !permission.cadastros_view || !screenAllowed(permission.screen_access, '/last-mile-varzea/fechamento-quinzenal')) throw new MailError(403, 'Sem permissão para enviar o fechamento Last Mile.');
    }
    const input = req.body ?? {};
    if (typeof input.workbook !== 'string' || !input.workbook.length || input.workbook.length > 4_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.workbook)) throw new MailError(400, 'Selecione uma planilha válida de até 3 MB.');
    if (typeof input.contactId !== 'string' || !uuidPattern.test(input.contactId) || typeof input.driverCode !== 'string' || !input.driverCode || input.driverCode.length > 100) throw new MailError(400, 'Selecione o motorista e seu cadastro.');
    if (typeof input.subject !== 'string' || !input.subject.trim() || input.subject.length > 200 || /[\r\n]/.test(input.subject) || typeof input.body !== 'string' || !input.body.trim() || input.body.length > 6000) throw new MailError(400, 'Confira o assunto e a mensagem.');
    const bytes = Buffer.from(input.workbook, 'base64');
    let closing: ReturnType<typeof parseLastMileClosing>;
    try { closing = parseLastMileClosing(bytes); }
    catch (error) { throw new MailError(400, error instanceof Error ? error.message : 'Planilha inválida.'); }
    const driver = closing.drivers.find(entry => entry.code === input.driverCode);
    if (!driver || driver.cents !== input.expectedCents) throw new MailError(409, 'O valor ou motorista difere da prévia. Importe e confira novamente.');
    const { data: contact, error: contactError } = await admin.from('drops').select('id,email,is_active,registration_type').eq('id', input.contactId).maybeSingle();
    if (contactError) throw new MailError(503, 'Não foi possível conferir o cadastro.');
    const recipient = contact?.email?.trim();
    if (!contact || contact.registration_type !== 'last_mile' || contact.is_active === false || !recipient || !emailPattern.test(recipient)) throw new MailError(400, 'O cadastro Last Mile precisa estar ativo e ter um e-mail válido.');
    if (recipient !== input.expectedEmail) throw new MailError(409, 'O e-mail do cadastro mudou. Recarregue e confira o destinatário.');
    const restrictedRecipient = process.env.MAIL_TEST_RECIPIENT?.trim().toLowerCase();
    if (restrictedRecipient && recipient.toLowerCase() !== restrictedRecipient) throw new MailError(403, 'O servidor está restrito ao destinatário de teste.');
    const send = configuredMailer();
    const first = closing.days[0];
    const periodKey = `${first.slice(0, 7)}-${Number(first.slice(8)) <= 15 ? '1' : '2'}`;
    const period = `${closingDate(first)} a ${closingDate(closing.days[closing.days.length - 1])}`;
    const pdf = Buffer.from(driverPdf(driver, closing.days, period).output('arraybuffer'));
    const attachmentName = `fechamento-last-mile-${periodKey}-${driver.code.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
    const { data: log, error: reserveError } = await admin.from('last_mile_closing_mail').insert({
      period_key: periodKey, driver_code: driver.code, drop_id: contact.id, recipient,
      workbook_hash: createHash('sha256').update(bytes).digest('hex'),
      driver_snapshot: { ...driver, closingDays: closing.days }, subject: input.subject.trim(), body: input.body.trim(),
      total_cents: driver.cents, requested_by: auth.user.id,
    }).select('id').single();
    if (reserveError) {
      if (reserveError.code === '40001') throw new MailError(409, 'O cadastro mudou antes do envio. Recarregue e confira o destinatário.');
      if (reserveError.code !== '23505') throw new MailError(503, 'Não foi possível registrar o envio. Confira se o SQL do Last Mile foi aplicado. Nenhum e-mail foi disparado.');
      const { data: previous, error } = await admin.from('last_mile_closing_mail').select('status,drop_id,recipient,workbook_hash').eq('period_key', periodKey).eq('driver_code', driver.code).maybeSingle();
      if (error) throw new MailError(503, 'Não foi possível conferir a tentativa anterior. Não repita o envio.');
      if (previous?.status === 'aceito' && previous.drop_id === contact.id && previous.recipient === recipient && previous.workbook_hash === createHash('sha256').update(bytes).digest('hex')) return res.status(200).json({ status: 'aceito', duplicate: true });
      throw new MailError(409, 'Já existe uma tentativa nesta quinzena para este motorista ou cadastro. Confira a caixa remetente antes de qualquer reenvio.');
    }
    try { await send({ to: recipient, subject: input.subject.trim(), body: input.body.trim(), attachmentName, pdf }); }
    catch (error) {
      const message = `${mailFailureMessage(error)} Confira a caixa remetente. Não houve reenvio automático.`;
      await admin.from('last_mile_closing_mail').update({ status: 'incerto', error_message: message }).eq('id', log.id);
      return res.status(502).json({ status: 'incerto', error: message });
    }
    const { error: finishError } = await admin.from('last_mile_closing_mail').update({ status: 'aceito', sent_at: new Date().toISOString() }).eq('id', log.id);
    if (finishError) return res.status(202).json({ status: 'incerto', error: 'O provedor aceitou o e-mail, mas o registro final falhou. Não reenvie; confira a caixa remetente.' });
    return res.status(200).json({ status: 'aceito', duplicate: false });
  } catch (error) {
    return res.status(error instanceof MailError ? error.status : 500).json({ error: error instanceof MailError ? error.message : 'Falha no envio. Confira a caixa remetente antes de tentar novamente.' });
  }
}
