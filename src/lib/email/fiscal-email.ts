import { createServiceClient } from "@/lib/supabase/server";
import { copyRecipients, parseCopyEmails } from "@/lib/email/recipients";

import { sendWithResend, sendWithSendGrid, type Attachment, type EmailResult } from "@/lib/email/fiscal-transports";
import { gmailForCompany, sendWithGmail } from "@/lib/email/gmail-transport";
import { fiscalSubject } from "@/lib/email/fiscal-subject";
import { cteHomologationRecipient } from "@/domains/transport/cte-email";

function clean(value: unknown) { return String(value ?? "").trim(); }

export async function sendFiscalDocumentEmail(options: {
  cc?: string[];
  clientId?: string;
  idempotencyKey?: string;
  companyId: string;
  to: string;
  mode?: "cte_homologation";
  subject: string;
  html: string;
  attachments: Attachment[];
}): Promise<EmailResult> {
  const cteTest = options.mode === "cte_homologation";
  if (cteTest && options.to !== cteHomologationRecipient) return { ok: false, provider: "none", error: "Destinatario fora do piloto CT-e." };
  const supabase = createServiceClient();
  const { data: settings, error: settingsError } = await supabase
    .from("email_settings")
    .select("provider,email_from,reply_to,copy_emails,templates")
    .eq("company_id", options.companyId)
    .maybeSingle();

  const provider = clean(settings?.provider || process.env.EMAIL_PROVIDER).toLowerCase();
  const from = clean(settings?.email_from || process.env.EMAIL_FROM);
  const replyTo = clean(settings?.reply_to || process.env.EMAIL_REPLY_TO);
  const apiKey = clean(process.env.EMAIL_API_KEY);
  if (settingsError) return { ok: false, provider, error: "Nao foi possivel carregar a configuracao de e-mail e as copias." };
  const subject = cteTest ? options.subject : fiscalSubject(settings?.templates, options.subject);
  const message = { to: options.to, replyTo: cteTest ? undefined : replyTo, subject, html: options.html, attachments: options.attachments };
  const { data: client, error: clientError } = !cteTest && options.clientId ? await supabase.from("clients")
    .select("billing_copy_emails").eq("id", options.clientId).eq("company_id", options.companyId).maybeSingle() : { data: null, error: null };
  if (clientError || (!cteTest && options.clientId && !client)) return { ok: false, provider, error: "Nao foi possivel conferir as copias do cliente." };
  let cc: string[];
  try {
    if (parseCopyEmails(options.to).length !== 1 || /[;,\r\n]/.test(options.to)) {
      return { ok: false, provider, error: "Cliente sem um e-mail fiscal valido." };
    }
    cc = cteTest ? [] : copyRecipients(options.to, parseCopyEmails(settings?.copy_emails), parseCopyEmails(client?.billing_copy_emails), options.cc);
  } catch (error) { return { ok: false, provider, error: error instanceof Error ? error.message : "Destinatarios invalidos." }; }

  if (!options.to) return { ok: false, provider: provider || "none", error: "Cliente sem email fiscal cadastrado." };

  if (provider === "gmail") {
    const credentials = gmailForCompany(options.companyId);
    if (!credentials || settings?.provider !== "gmail" || from.toLowerCase() !== credentials.sender) {
      return { ok: false, provider, error: "Configure o Gmail OAuth e o remetente autorizado para esta empresa." };
    }
    return { ...await sendWithGmail({ ...message, credentials, bcc: cc }), subject, cc };
  }

  if (!provider || !from || !apiKey) {
    return { ok: false, provider: provider || "none", error: "Envio de email nao configurado." };
  }

  if (provider === "resend") {
    return { ...await sendWithResend({ ...message, apiKey, from, cc, idempotencyKey: options.idempotencyKey }), subject, cc };
  }
  if (provider === "sendgrid") {
    return { ...await sendWithSendGrid({ ...message, apiKey, from, cc }), subject, cc };
  }

  return { ok: false, provider, error: "Provedor de email nao suportado." };
}

export async function logFiscalEmail(options: {
  companyId: string;
  recipient: string;
  subject: string;
  result: EmailResult;
  metadata?: Record<string, unknown>;
}) {
  const supabase = createServiceClient();
  await supabase.from("email_logs").insert({
    company_id: options.companyId,
    recipient: options.recipient,
    subject: options.result.subject ?? options.subject,
    status: options.result.ok ? "enviado" : options.result.uncertain ? "incerto" : "erro",
    provider_message_id: options.result.messageId || null,
    metadata: {
      provider: options.result.provider,
      error: options.result.error || null,
      copyEmails: options.result.cc || [],
      ...(options.metadata || {})
    }
  });
}
