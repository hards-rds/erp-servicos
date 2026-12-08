import assert from "node:assert/strict";
import test from "node:test";
import { gmailForCompany, sendWithGmail } from "../src/lib/email/gmail-transport.ts";
import { buildFiscalEmailAttachments } from "../src/lib/email/fiscal-attachments.ts";

const credentials = { sender: "financeiro@example.com", clientId: "test-client", clientSecret: "test-secret", refreshToken: "test-refresh" };
const input = {
  credentials,
  to: "cliente@example.com",
  bcc: ["interno@example.com"],
  replyTo: "respostas@example.com",
  subject: "Nota e boleto",
  html: "<p>Documentos</p>",
  attachments: buildFiscalEmailAttachments({ clientName: "Cliente", competence: "2026-12", danfse: {
    number: "123", content: Buffer.from("%PDF-nota"), authorizedXml: "<NFSe><infNFSe><nNFSe>123</nNFSe></infNFSe></NFSe>"
  }, boletoPdf: Buffer.from("%PDF-boleto") })
};

const tokenResponse = () => Response.json({ access_token: "test-access" });

test("Gmail fica restrito a empresa autorizada e exige credenciais completas", () => {
  const env = { GMAIL_COMPANY_ID: "mundo-livre", GMAIL_SENDER: "Financeiro@example.com",
    GMAIL_CLIENT_ID: credentials.clientId, GMAIL_CLIENT_SECRET: credentials.clientSecret, GMAIL_REFRESH_TOKEN: credentials.refreshToken };
  assert.deepEqual(gmailForCompany("mundo-livre", env), credentials);
  assert.equal(gmailForCompany("outra-empresa", env), null);
  assert.equal(gmailForCompany("mundo-livre", { ...env, GMAIL_REFRESH_TOKEN: "" }), null);
});

test("Gmail usa OAuth e envia a mensagem MIME com dois PDFs, XML e copia oculta", async () => {
  const calls: string[] = [];
  const result = await sendWithGmail(input, async (url, request) => {
    calls.push(String(url));
    if (calls.length === 1) {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      assert.deepEqual(Object.fromEntries(request!.body as URLSearchParams), {
        grant_type: "refresh_token", client_id: credentials.clientId,
        client_secret: credentials.clientSecret, refresh_token: credentials.refreshToken
      });
      return tokenResponse();
    }
    assert.equal(url, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    assert.equal(new Headers(request?.headers).get("authorization"), "Bearer test-access");
    const { raw } = JSON.parse(String(request?.body));
    assert.match(raw, /^[A-Za-z0-9_-]+$/);
    const mime = Buffer.from(raw, "base64url").toString();
    assert.match(mime, /^From: financeiro@example\.com\r$/m);
    assert.match(mime, /^To: cliente@example\.com\r$/m);
    assert.match(mime, /^Bcc: interno@example\.com\r$/m);
    assert.doesNotMatch(mime, /^Cc:/m);
    assert.match(mime, /^Reply-To: respostas@example\.com\r$/m);
    assert.match(mime, /^Content-Type: application\/xml;/m);
    for (const attachment of input.attachments) {
      assert.ok(mime.includes(`filename=${attachment.filename}`));
      assert.ok(mime.includes(attachment.content.toString("base64")));
    }
    return Response.json({ id: "gmail-id" });
  });
  assert.equal(calls.length, 2);
  assert.deepEqual(result, { provider: "gmail", ok: true, messageId: "gmail-id" });
});

test("Gmail nao chama o envio se OAuth foi revogado ou se ha destinatario invalido", async () => {
  let calls = 0;
  const request: typeof fetch = async () => {
    calls++;
    return Response.json({ error: "invalid_grant", error_description: credentials.refreshToken }, { status: 400 });
  };
  assert.equal((await sendWithGmail({ ...input, to: "cliente@example.com, outro@example.com" }, request)).ok, false);
  assert.equal(calls, 0);
  const revoked = await sendWithGmail(input, request);
  assert.equal(calls, 1);
  assert.equal(revoked.uncertain, false);
  assert.match(revoked.error!, /Autorize novamente/);
  assert.ok(!revoked.error?.includes(credentials.refreshToken));
});

test("Gmail distingue recusa de envio incerto sem reenviar", async () => {
  for (const [status, uncertain] of [[429, false], [408, true], [502, true], [200, true]] as const) {
    let calls = 0;
    const result = await sendWithGmail(input, async () => ++calls === 1
      ? tokenResponse()
      : Response.json({}, { status }));
    assert.equal(result.ok, false);
    assert.equal(result.uncertain, uncertain);
    assert.equal(calls, 2);
  }

  let calls = 0;
  const timedOut = await sendWithGmail(input, async () => {
    if (++calls === 1) return tokenResponse();
    throw new Error("connection lost");
  });
  assert.equal(timedOut.uncertain, true);
  assert.equal(calls, 2);
});
