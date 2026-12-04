import assert from "node:assert/strict";
import test from "node:test";
import { processContractNfse } from "../src/lib/fiscal/contract-batch.ts";

const input = { contractId: "branch-1-contract", competence: "2026-10", realProduction: true, issueCharge: true };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("emite o documento do contrato e competencia corretos com confirmacao real e boleto", async () => {
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  const result = await processContractNfse(input, async (url, init) => {
    requests.push({ url: String(url), init });
    return requests.length === 1 ? json({ documentId: "nfse-branch-1", nfseStatus: "enfileirada" })
      : json({ status: "processed", message: "Autorizada" });
  });
  assert.equal(result.status, "success");
  assert.deepEqual(JSON.parse(String(requests[0].init?.body)), { contractId: input.contractId, competence: "2026-10" });
  const form = requests[1].init?.body as FormData;
  assert.equal(form.get("nfseDocumentId"), "nfse-branch-1");
  assert.equal(form.get("productionConfirmed"), "true");
  assert.equal(form.get("issueCharge"), "true");
  assert.equal(new Headers(requests[1].init?.headers).get("accept"), "application/json");
});

test("nao reemite documento autorizado nem documento em processamento", async () => {
  for (const nfseStatus of ["autorizada", "enviada"]) {
    let count = 0;
    const result = await processContractNfse(input, async () => {
      count += 1;
      return json({ documentId: "existing", nfseStatus });
    });
    assert.equal(count, 1);
    assert.equal(result.status, nfseStatus === "autorizada" ? "success" : "pending");
  }
});

test("permissao negada ou contrato invalido nao inicia emissao", async () => {
  for (const code of [401, 403, 404, 422]) {
    let count = 0;
    const result = await processContractNfse(input, async () => {
      count += 1;
      return json({ message: "Operacao bloqueada" }, code);
    });
    assert.equal(count, 1);
    assert.equal(result.status, "error");
    assert.equal(result.message, "Operacao bloqueada");
  }
});

test("rejeicao fiscal nao e contada como sucesso e conserva link para conferencia", async () => {
  let count = 0;
  const result = await processContractNfse(input, async () => ++count === 1
    ? json({ documentId: "rejected", nfseStatus: "rejeitada" })
    : json({ status: "rejected", message: "Dados fiscais invalidos" }, 422));
  assert.equal(result.status, "error");
  assert.equal(result.documentId, "rejected");
  assert.equal(result.message, "Dados fiscais invalidos");
});

test("alteracao cadastral exige nova conferencia; validacao de teste nao vira nota autorizada", async () => {
  for (const status of ["registration_updated", "queued"]) {
    let count = 0;
    const result = await processContractNfse({ ...input, realProduction: false }, async (_url, options) => {
      if (++count === 1) return json({ documentId: "draft", nfseStatus: "enfileirada" });
      const form = options?.body as FormData;
      assert.equal(form.get("productionConfirmed"), null);
      assert.equal(form.get("issueCharge"), null);
      return json({ status, message: "Confira os dados" }, status === "queued" ? 200 : 422);
    });
    assert.equal(result.status, "pending");
  }
});

test("perda de resposta apos envio nao dispara repeticao automatica", async () => {
  let count = 0;
  const result = await processContractNfse(input, async () => {
    if (++count === 1) return json({ documentId: "uncertain", nfseStatus: "enfileirada" });
    throw new Error("Connection lost after authorization");
  });
  assert.equal(count, 2);
  assert.equal(result.status, "pending");
  assert.equal(result.documentId, "uncertain");
});

test("nota autorizada sem boleto confirmado aparece como envio pendente", async () => {
  let count = 0;
  const result = await processContractNfse({ ...input, issueCharge: false }, async (_url, options) => {
    if (++count === 1) return json({ documentId: "authorized", nfseStatus: "enfileirada" });
    assert.equal((options?.body as FormData).get("issueCharge"), null);
    return json({ status: "processed_pending_delivery", message: "NFS-e autorizada. Aguardando boleto do Inter." });
  });
  assert.equal(result.status, "pending");
  assert.equal(result.documentId, "authorized");
});
