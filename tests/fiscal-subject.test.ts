import assert from "node:assert/strict";
import test from "node:test";
import { FISCAL_SUBJECT_MAX_LENGTH, fiscalSubject, parseFiscalSubject, withFiscalSubject } from "../src/lib/email/fiscal-subject.ts";

test("usa o assunto da empresa sem sobrescrever os outros templates", () => {
  const existing = { other: { subject: "Outro" } };
  const saved = withFiscalSubject(existing, "  Documentos fiscais | Mundo Livre  ");
  assert.equal(fiscalSubject(saved, "NFS-e e boleto"), "Documentos fiscais | Mundo Livre");
  assert.deepEqual(saved.other, existing.other);
  assert.equal("fiscalSubject" in existing, false);
  assert.deepEqual(withFiscalSubject(saved, " "), existing);
});

test("usa o assunto padrao sem personalizacao ou com um valor antigo invalido", () => {
  for (const templates of [null, [], {}, { fiscalSubject: 42 }, { fiscalSubject: "" }, { fiscalSubject: "invalido\nHeader" }]) {
    assert.equal(fiscalSubject(templates, "NFS-e 123 e boleto"), "NFS-e 123 e boleto");
  }
});

test("rejeita linhas extras, caracteres de controle e assuntos longos", () => {
  for (const subject of ["Nota\r\nBcc: usuario@example.com", "Nota\tFiscal", "x".repeat(FISCAL_SUBJECT_MAX_LENGTH + 1)]) {
    assert.throws(() => parseFiscalSubject(subject), /Assunto/);
  }
  assert.equal(parseFiscalSubject("x".repeat(FISCAL_SUBJECT_MAX_LENGTH)).length, FISCAL_SUBJECT_MAX_LENGTH);
});
