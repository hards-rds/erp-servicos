import { createServiceClient } from "@/lib/supabase/server";
import { copyRecipients, parseCopyEmails } from "@/lib/email/recipients";

import { sendWithResend, sendWithSendGrid, type Attachment, type EmailResult } from "@/lib/email/fiscal-transports";

function clean(value: unknown) { return String(value ?? "").trim(); }

export async function sendFiscalDocumentEmail(options: {
  cc?: string[];
  clientId?: string;
  idempotencyKey?: string;
  companyId: string;
  to: string;
  subject: string;
  html: string;
  attachments: Attachment[];
}): Promise<EmailResult> {
  const supabase = createServiceClient();
  const { data: settings, error: settingsError } = await supabase
    .from("email_settings")
    .select("provider,email_from,reply_to,copy_emails")
    .eq("company_id", options.companyId)
    .maybeSingle();

  const provider = clean(settings?.provider || process.env.EMAIL_PROVIDER).toLowerCase();
  const from = clean(settings?.email_from || process.env.EMAIL_FROM);
  const replyTo = clean(settings?.reply_to || process.env.EMAIL_REPLY_TO);
  const apiKey = clean(process.env.EMAIL_API_KEY);
  if (settingsError) return { ok: false, provider, error: "Nao foi possivel carregar a configuracao de e-mail e as copias." };
  const { data: client, error: clientError } = options.clientId ? await supabase.from("clients")
    .select("billing_copy_emails").eq("id", options.clientId).eq("company_id", options.companyId).maybeSingle() : { data: null, error: null };
  if (clientError || (options.clientId && !client)) return { ok: false, provider, error: "Nao foi possivel conferir as copias do cliente." };
  let cc: string[];
  try {
    if (parseCopyEmails(options.to).length !== 1 || /[;,\r\n]/.test(options.to)) {
      return { ok: false, provider, error: "Cliente sem um e-mail fiscal valido." };
    }
    cc = copyRecipients(options.to, parseCopyEmails(settings?.copy_emails), parseCopyEmails(client?.billing_copy_emails), options.cc);
  } catch (error) { return { ok: false, provider, error: error instanceof Error ? error.message : "Destinatarios invalidos." }; }

  if (!options.to) return { ok: false, provider: provider || "none", error: "Cliente sem email fiscal cadastrado." };
  if (!provider || !from || !apiKey) {
    return { ok: false, provider: provider || "none", error: "Envio de email nao configurado." };
  }

  if (provider === "resend") {
    return { ...await sendWithResend({ apiKey, from, replyTo, cc, idempotencyKey: options.idempotencyKey, to: options.to, subject: options.subject, html: options.html, attachments: options.attachments }), cc };
  }
  if (provider === "sendgrid") {
    return { ...await sendWithSendGrid({ apiKey, from, replyTo, cc, to: options.to, subject: options.subject, html: options.html, attachments: options.attachments }), cc };
  }

  return { ok: false, provider, error: "Provedor de email nao suportado. Use resend ou sendgrid." };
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
    subject: options.subject,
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
