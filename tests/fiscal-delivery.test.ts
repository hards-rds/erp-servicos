import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { fiscalDeliveryAction, fiscalDeliveryHistoryRow, fiscalDeliveryPresentation, matchesFiscalDelivery, mergeFiscalDeliveryHistory } from "../src/domains/billing/fiscal-delivery.ts";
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
    assert.equal(url.searchParams.get("nfse_documents.competence"), "eq.2026-12");
    assert.equal(url.searchParams.get("limit"), "100");
    if (url.pathname === "/rest/v1/nfse_events") {
      assert.equal(url.searchParams.get("nfse_documents.company_id"), "eq.empresa-a");
      assert.equal(url.searchParams.get("nfse_documents.status"), "eq.autorizada");
      assert.equal(url.searchParams.get("nfse_documents.fiscal_deliveries"), "is.null");
      assert.equal(url.searchParams.get("payload->>automaticInterDelivery"), "eq.true");
      assert.equal(url.searchParams.get("status"), "eq.pos_emissao_pendente");
      return Response.json([]);
    }
    assert.equal(url.pathname, "/rest/v1/fiscal_deliveries");
    assert.equal(url.searchParams.get("company_id"), "eq.empresa-a");
    assert.match(url.searchParams.get("select") || "", /nfse_documents!inner\(competence,external_id,clients\(legal_name,document,address\)\)/);
    return Response.json([
      { ...sampleDelivery, nfse_documents: { external_id: "315", clients: { legal_name: "CLIENTE COM NOME COMPLETO LTDA", document: "12345678000190", address: { city: "Uberlandia", state: "mg", street: "Nao exibir" } } } },
      { ...sampleDelivery, id: "filial", nfse_document_id: "nfse-filial", nfse_documents: { external_id: "316", clients: { legal_name: "CLIENTE COM NOME COMPLETO LTDA", document: "12345678000271", address: { cidade: "Catalao", uf: "go" } } } }
    ]);
  } } });
  const { deliveries, error } = await listFiscalDeliveryHistory(supabase, "empresa-a", "2026-12");
  assert.equal(error, null);
  assert.deepEqual(deliveries, [
    { ...sampleDelivery, clientName: "CLIENTE COM NOME COMPLETO LTDA", clientLocation: "Uberlandia/MG", clientDocument: "12345678000190", nfseNumber: "315" },
    { ...sampleDelivery, id: "filial", nfse_document_id: "nfse-filial", clientName: "CLIENTE COM NOME COMPLETO LTDA", clientLocation: "Catalao/GO", clientDocument: "12345678000271", nfseNumber: "316" }
  ]);
  assert.deepEqual(deliveries.filter(item => matchesFiscalDelivery(item, "12.345.678/0002-71")), [deliveries[1]]);
  assert.deepEqual(deliveries.filter(item => matchesFiscalDelivery(item, "Catal\u00e3o")), [deliveries[1]]);
  assert.deepEqual(deliveries.filter(item => matchesFiscalDelivery(item, "315")), [deliveries[0]]);
});

test("historico preserva registros sem cidade ou sem cliente visivel", () => {
  assert.deepEqual(fiscalDeliveryHistoryRow({ ...sampleDelivery, nfse_documents: { clients: null } }), {
    ...sampleDelivery, clientName: null, clientLocation: "", clientDocument: null, nfseNumber: null
  });
  assert.deepEqual(fiscalDeliveryHistoryRow({ ...sampleDelivery, nfse_documents: [{ clients: [{ legal_name: "Cliente", address: null }] }] }), {
    ...sampleDelivery, clientName: "Cliente", clientLocation: "", clientDocument: null, nfseNumber: null
  });
});

test("pendencia anterior ao e-mail aparece sem permitir reenvio e some quando a entrega existe", () => {
  const event = { nfse_document_id: "nfse", message: "Aguardando um boleto do Inter com o mesmo CNPJ.",
    created_at: recent.updated_at, nfse_documents: { external_id: "322", clients: { legal_name: "CLIENTE LTDA" } } };
  const old = { ...event, message: "Motivo antigo", created_at: stale.updated_at };
  const [row] = mergeFiscalDeliveryHistory([], [old, event]);
  assert.equal(row.id, null);
  assert.equal(row.nfseNumber, "322");
  assert.equal(row.error_message, event.message);
  assert.equal(fiscalDeliveryAction(row, now), null);
  assert.deepEqual(fiscalDeliveryPresentation(row), { label: "Aguardando boleto", tone: "warning", pending: true });
  assert.equal(fiscalDeliveryPresentation({ status: "pendente", error_message: "Cliente sem e-mail fiscal valido." }).label, "E-mail fiscal pendente");
  assert.equal(fiscalDeliveryPresentation({ status: "erro", error_message: "Gmail recusou o envio." }).label, "Falha no envio");
  const sent = fiscalDeliveryHistoryRow({ ...sampleDelivery, nfse_documents: event.nfse_documents });
  assert.deepEqual(mergeFiscalDeliveryHistory([sent], [event]), [sent]);
  assert.equal(fiscalDeliveryPresentation(sent).pending, false);
});

test("acoes do historico mostram texto com espaco proprio na tabela compacta", () => {
  const panel = readFileSync("src/components/finance/fiscal-delivery-history.tsx", "utf8");
  const css = readFileSync("src/app/globals.css", "utf8");
  assert.match(panel, /<th className="delivery-action-cell">Acoes<\/th>/);
  assert.match(panel, /<span>\{resend \? "Reenviar" : "Tentar novamente"\}<\/span>/);
  assert.match(css, /\.fiscal-delivery-table \{\s*--table-actions-width: 188px;/);
  assert.match(css, /\.table-adaptive-fit\.table-sticky-actions td:last-child \{\s*width: var\(--table-actions-width, 68px\);/);
  assert.match(css, /\.delivery-action-button \{[^}]*white-space: normal;/);
});

test("parametros de cobranca ficam em APIs e preservam a acao de configuracao existente", () => {
  const finance = readFileSync("src/components/finance/inter-recurring-panel.tsx", "utf8");
  const settings = readFileSync("src/components/finance/inter-billing-settings.tsx", "utf8");
  const apis = readFileSync("src/app/(dashboard)/configuracoes/apis/page.tsx", "utf8");
  assert.doesNotMatch(finance, /action: "configure"/);
  assert.match(settings, /action: "configure", enabled: importFromInter, automaticSend: importFromInter && automatic/);
  assert.match(apis, /<InterBillingSettings/);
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
