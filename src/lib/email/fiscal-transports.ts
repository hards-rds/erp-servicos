export type Attachment = {
  filename: string;
  content: Buffer;
  contentType: string;
};

export type EmailResult = {
  ok: boolean;
  provider: string;
  subject?: string;
  messageId?: string;
  error?: string;
  uncertain?: boolean;
  cc?: string[];
};

function clean(value: unknown) {
  return String(value ?? "").trim();
}

export async function sendWithResend(options: {
  cc?: string[];
  idempotencyKey?: string;
  apiKey: string;
  from: string;
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
  attachments: Attachment[];
}, request: typeof fetch = fetch): Promise<EmailResult> {
  const response = await request("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    headers: {
      authorization: `Bearer ${options.apiKey}`,
      "content-type": "application/json",
      ...(options.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {})
    },
    body: JSON.stringify({
      from: options.from,
      to: [options.to],
      cc: options.cc?.length ? options.cc : undefined,
      reply_to: options.replyTo || undefined,
      subject: options.subject,
      html: options.html,
      attachments: options.attachments.map((attachment) => ({
        filename: attachment.filename,
        content: attachment.content.toString("base64")
      }))
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, provider: "resend", error: clean(payload.message) || `HTTP ${response.status}`, uncertain: response.status >= 500 };
  }
  return { ok: true, provider: "resend", messageId: clean(payload.id) };
}

export async function sendWithSendGrid(options: {
  cc?: string[];
  apiKey: string;
  from: string;
  replyTo?: string;
  to: string;
  subject: string;
  html: string;
  attachments: Attachment[];
}, request: typeof fetch = fetch): Promise<EmailResult> {
  const response = await request("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    headers: {
      authorization: `Bearer ${options.apiKey}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: options.to }], ...(options.cc?.length ? { cc: options.cc.map((email) => ({ email })) } : {}) }],
      from: { email: options.from },
      reply_to: options.replyTo ? { email: options.replyTo } : undefined,
      subject: options.subject,
      content: [{ type: "text/html", value: options.html }],
      attachments: options.attachments.map((attachment) => ({
        filename: attachment.filename,
        content: attachment.content.toString("base64"),
        type: attachment.contentType,
        disposition: "attachment"
      }))
    })
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    return { ok: false, provider: "sendgrid", error: clean(payload.errors?.[0]?.message) || `HTTP ${response.status}`, uncertain: response.status >= 500 };
  }
  return { ok: true, provider: "sendgrid", messageId: response.headers.get("x-message-id") || undefined };
}
