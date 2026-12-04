import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fiscalDeliveryAction } from "../src/domains/billing/fiscal-delivery.ts";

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

test("reenvio explicito e versionado, preserva historico e usa uma nova chave por reserva", () => {
  const route = readFileSync("src/app/api/billing/inter/recorrentes/route.ts", "utf8");
  const service = readFileSync("src/server/services/inter-billing-delivery.ts", "utf8");
  assert.match(route, /confirmed: z.literal\(true\)/);
  assert.match(route, /"retry" \|\| input.action === "resend"[\s\S]*permission_module: "fiscal.notas"/);
  assert.match(service, /previous.id !== manual.deliveryId \|\| previous.updated_at !== manual.updatedAt/);
  assert.match(service, /if \(!resend\) \{\s*const \{ data: successfulEmail/);
  assert.match(service, /idempotencyKey: `fiscal-delivery-\$\{deliveryId\}-\$\{claimToken\}`/);
  assert.match(service, /result.ok \? \{ sent_at:/);
  assert.match(service, /action: resend \? "resend_imported_billing_email"/);
});
