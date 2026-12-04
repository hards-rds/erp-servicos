import nodemailer from "nodemailer";
import { z } from "zod";
import type { Attachment, EmailResult } from "./fiscal-transports";

const email = z.string().email();
// The stream transport preserves Bcc so Gmail can route the raw message.
const composer = nodemailer.createTransport({
  streamTransport: true,
  buffer: true,
  newline: "windows",
  disableFileAccess: true,
  disableUrlAccess: true
});

export function gmailCredentials(env: Record<string, string | undefined> = process.env) {
  const sender = env.GMAIL_SENDER?.trim().toLowerCase();
  const clientId = env.GMAIL_CLIENT_ID?.trim();
  const clientSecret = env.GMAIL_CLIENT_SECRET?.trim();
  const refreshToken = env.GMAIL_REFRESH_TOKEN?.trim();
  if (!sender || !email.safeParse(sender).success || !clientId || !clientSecret || !refreshToken) return null;
  return { sender, clientId, clientSecret, refreshToken };
}

export function gmailForCompany(companyId: string, env: Record<string, string | undefined> = process.env) {
  if (!companyId || companyId !== env.GMAIL_COMPANY_ID?.trim()) return null;
  return gmailCredentials(env);
}

function failure(error: string, uncertain = false): EmailResult {
  return { provider: "gmail", ok: false, error, uncertain };
}

export async function sendWithGmail(options: {
  credentials: NonNullable<ReturnType<typeof gmailCredentials>>;
  to: string;
  bcc?: string[];
  replyTo?: string;
  subject: string;
  html: string;
  attachments: Attachment[];
}, request: typeof fetch = fetch): Promise<EmailResult> {
  const { credentials, to, bcc, replyTo, subject, html, attachments } = options;
  if (![credentials.sender, to, ...(bcc ?? []), ...(replyTo ? [replyTo] : [])].every((address) => email.safeParse(address).success)) {
    return failure("Remetente ou destinatario invalido para envio pelo Gmail.");
  }

  let raw: string;
  try {
    const message = await composer.sendMail({ from: credentials.sender, to, bcc, replyTo, subject, html, attachments });
    if (!Buffer.isBuffer(message.message)) return failure("Nao foi possivel preparar a mensagem para o Gmail.");
    raw = message.message.toString("base64url");
  } catch {
    return failure("Nao foi possivel preparar o e-mail e os anexos para o Gmail.");
  }

  let token: string;
  try {
    const response = await request("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken
      })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || typeof payload.access_token !== "string" || !payload.access_token) {
      return failure(payload.error === "invalid_grant"
        ? "A autorizacao do Gmail expirou ou foi revogada. Autorize novamente a conta remetente."
        : `O Google nao forneceu um token de envio (HTTP ${response.status}).`);
    }
    token = payload.access_token;
  } catch {
    return failure("Nao foi possivel acessar a autenticacao do Google. Nenhum e-mail foi enviado.");
  }

  try {
    const response = await request("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw })
    });
    if (!response.ok) {
      const uncertain = response.status >= 500 || response.status === 408;
      return failure(`O Gmail retornou HTTP ${response.status}.${uncertain ? " Confira o envio antes de tentar novamente." : ""}`, uncertain);
    }
    const payload = await response.json().catch(() => ({}));
    if (typeof payload.id !== "string" || !payload.id) {
      return failure("O Gmail nao confirmou o identificador da mensagem. Confira o envio antes de tentar novamente.", true);
    }
    return { provider: "gmail", ok: true, messageId: payload.id };
  } catch {
    return failure("Nao foi possivel confirmar a resposta do Gmail. Confira o envio antes de tentar novamente.", true);
  }
}
