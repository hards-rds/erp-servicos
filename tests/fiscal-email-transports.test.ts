import assert from "node:assert/strict";
import test from "node:test";
import { sendWithResend, sendWithSendGrid } from "../src/lib/email/fiscal-transports.ts";

const input = { apiKey: "fake-key", from: "billing@company.com", to: "fiscal@client.com", cc: ["manager@company.com"],
  subject: "Nota e boleto", html: "<p>Documentos</p>", idempotencyKey: "delivery-one",
  attachments: [{ filename: "nota.pdf", content: Buffer.from("%PDF-nota"), contentType: "application/pdf" },
    { filename: "boleto.pdf", content: Buffer.from("%PDF-boleto"), contentType: "application/pdf" }] };

test("Resend recebe destinatario, copias, dois PDFs e a chave unica do envio", async () => {
  const result = await sendWithResend(input, async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(new Headers(options?.headers).get("Idempotency-Key"), "delivery-one");
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(body.to, [input.to]); assert.deepEqual(body.cc, input.cc);
    assert.equal(body.attachments.length, 2);
    assert.equal(Buffer.from(body.attachments[1].content, "base64").toString(), "%PDF-boleto");
    return new Response(JSON.stringify({ id: "provider-id" }), { status: 200 });
  });
  assert.equal(result.ok, true); assert.equal(result.messageId, "provider-id");
});

test("SendGrid recebe copias na mesma personalizacao e os dois anexos", async () => {
  const result = await sendWithSendGrid(input, async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(body.personalizations[0], { to: [{ email: input.to }], cc: [{ email: input.cc[0] }] });
    assert.equal(body.attachments.length, 2); assert.equal(body.attachments[1].disposition, "attachment");
    return new Response(null, { status: 202, headers: { "x-message-id": "accepted-id" } });
  });
  assert.equal(result.ok, true); assert.equal(result.messageId, "accepted-id");
});

test("falha conhecida pode ser corrigida; falha do provedor e marcada como incerta", async () => {
  for (const send of [sendWithResend, sendWithSendGrid]) {
    const rejected = await send(input, async () => new Response("{}", { status: 400 }));
    const uncertain = await send(input, async () => new Response("{}", { status: 502 }));
    assert.equal(rejected.ok, false); assert.equal(rejected.uncertain, false);
    assert.equal(uncertain.ok, false); assert.equal(uncertain.uncertain, true);
  }
});
