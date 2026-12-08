import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { fiscalDeliveryAction, fiscalDeliveryHistoryRow } from "../src/domains/billing/fiscal-delivery.ts";
import { listFiscalDeliveryHistory } from "../src/server/services/fiscal-delivery-history.ts";

const now = Date.parse("2026-12-04T14:22:00Z");
const recent = { updated_at: "2026-12-04T14:21:58Z", sent_at: null };
const stale = { ...recent, updated_at: "2026-12-04T14:11:59Z" };

test("separa nova tentativa de falha conhecida do reenvio que exige confirmacao", () => {
  assert.equal(fiscalDeliveryAction({ ...recent, status: "erro" }, now), "retry");
  assert.equal(fiscalDeliveryAction({ ...recent, status: "incerto" }, now), "resend");
  assert.equal(fiscalDeliveryAction({ ...recent, status: "enviado", sent_at: recent.updated_at }, now), "resend");
  assert.equal(fiscalDeliveryAction({ ...recent, status: "erro", sent_at: stale.updated_at }, now), "resend");
});

test("nao interrompe envio atual nem repete automaticamente um envio interrompido", () => {
  assert.equal(fiscalDeliveryAction({ ...recent, status: "preparando" }, now), null);
  assert.equal(fiscalDeliveryAction({ ...recent, status: "enviando" }, now), null);
  assert.equal(fiscalDeliveryAction({ ...stale, status: "preparando" }, now), "retry");
  assert.equal(fiscalDeliveryAction({ ...stale, status: "enviando" }, now), "resend");
  assert.equal(fiscalDeliveryAction({ ...stale, status: "preparando", sent_at: stale.updated_at }, now), "resend");
});

const sampleDelivery = { ...recent, id: "delivery", nfse_document_id: "nfse", status: "enviado",
  recipient: "financeiro@example.com", copy_emails: [], error_message: null };

test("historico identifica a filial pela nota, nao pelo destinatario compartilhado", async () => {
  const supabase = createClient("https://erp.example.com", "test-key", { global: { fetch: async (input) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/rest/v1/fiscal_deliveries");
    assert.equal(url.searchParams.get("company_id"), "eq.empresa-a");
    assert.equal(url.searchParams.get("nfse_documents.competence"), "eq.2026-12");
    assert.equal(url.searchParams.get("limit"), "100");
    assert.match(url.searchParams.get("select") || "", /nfse_documents!inner\(competence,clients\(legal_name,address\)\)/);
    return Response.json([
      { ...sampleDelivery, nfse_documents: { clients: { legal_name: "CLIENTE COM NOME COMPLETO LTDA", address: { city: "Uberlandia", state: "mg", street: "Nao exibir" } } } },
      { ...sampleDelivery, id: "filial", nfse_documents: { clients: { legal_name: "CLIENTE COM NOME COMPLETO LTDA", address: { cidade: "Catalao", uf: "go" } } } }
    ]);
  } } });
  const { deliveries, error } = await listFiscalDeliveryHistory(supabase, "empresa-a", "2026-12");
  assert.equal(error, null);
  assert.deepEqual(deliveries, [
    { ...sampleDelivery, clientName: "CLIENTE COM NOME COMPLETO LTDA", clientLocation: "Uberlandia/MG" },
    { ...sampleDelivery, id: "filial", clientName: "CLIENTE COM NOME COMPLETO LTDA", clientLocation: "Catalao/GO" }
  ]);
});

test("historico preserva registros sem cidade ou sem cliente visivel", () => {
  assert.deepEqual(fiscalDeliveryHistoryRow({ ...sampleDelivery, nfse_documents: { clients: null } }), {
    ...sampleDelivery, clientName: null, clientLocation: ""
  });
  assert.deepEqual(fiscalDeliveryHistoryRow({ ...sampleDelivery, nfse_documents: [{ clients: [{ legal_name: "Cliente", address: null }] }] }), {
    ...sampleDelivery, clientName: "Cliente", clientLocation: ""
  });
});

test("acoes do historico mostram texto com espaco proprio na tabela compacta", () => {
  const panel = readFileSync("src/components/finance/inter-recurring-panel.tsx", "utf8");
  const css = readFileSync("src/app/globals.css", "utf8");
  assert.match(panel, /<th className="delivery-action-cell">Acoes<\/th>/);
  assert.match(panel, /<span>\{action === "resend" \? "Reenviar" : "Tentar novamente"\}<\/span>/);
  assert.match(css, /\.fiscal-delivery-table \{\s*--table-actions-width: 168px;/);
  assert.match(css, /\.table-adaptive-fit\.table-sticky-actions td:last-child \{\s*width: var\(--table-actions-width, 68px\);/);
  assert.match(css, /\.delivery-action-button \{[^}]*white-space: normal;/);
});

test("reenvio explicito e versionado, preserva historico e usa uma nova chave por reserva", () => {
  const route = readFileSync("src/app/api/billing/inter/recorrentes/route.ts", "utf8");
  const service = readFileSync("src/server/services/inter-billing-delivery.ts", "utf8");
  const panel = readFileSync("src/components/finance/inter-recurring-panel.tsx", "utf8");
  assert.match(route, /confirmed: z.literal\(true\)/);
  assert.match(route, /"retry" \|\| input.action === "resend"[\s\S]*permission_module: "fiscal.notas"/);
  assert.match(service, /previous.id !== manual.deliveryId \|\| previous.updated_at !== manual.updatedAt/);
  assert.match(service, /if \(!resend\) \{\s*const \{ data: successfulEmail/);
  assert.match(service, /idempotencyKey: `fiscal-delivery-\$\{deliveryId\}-\$\{claimToken\}`/);
  assert.match(service, /result.ok \? \{ sent_at:/);
  assert.match(service, /action: resend \? "resend_imported_billing_email"/);
  assert.match(panel, /window\.confirm\(`Cliente: \$\{deliveryClient\(delivery\)\}/);
});
