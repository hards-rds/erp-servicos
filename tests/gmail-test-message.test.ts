import assert from "node:assert/strict";
import test from "node:test";
import { gmailTestMessage } from "../src/lib/email/gmail-test-message.ts";

test("o teste do Gmail tem somente o destinatario interno e dois PDFs validos", async () => {
  const message = await gmailTestMessage();
  assert.equal(message.to, "financeiro1@mundolivre.com.br");
  assert.deepEqual(Object.keys(message).sort(), ["attachments", "html", "subject", "to"]);
  assert.match(message.subject, /^\[TESTE\]/);
  assert.deepEqual(message.attachments.map((attachment) => attachment.filename), ["nfse-ficticia.pdf", "boleto-ficticio.pdf"]);
  for (const attachment of message.attachments) {
    assert.equal(attachment.contentType, "application/pdf");
    assert.equal(attachment.content.subarray(0, 5).toString(), "%PDF-");
    assert.match(attachment.content.subarray(-80).toString(), /%%EOF/);
  }
});
