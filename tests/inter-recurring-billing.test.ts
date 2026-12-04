import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { matchInterBilling, matchInterBillingForNote, type ImportCharge, type ImportEntry, type ImportNote } from "../src/domains/billing/inter-recurring.ts";
import { parseCopyEmails, copyRecipients, escapeEmailHtml } from "../src/lib/email/recipients.ts";

const charge: ImportCharge = { externalId: "bank-1", payerName: "Cliente", payerDocument: "04329643000215", dueDate: "2026-12-10", amount: 1500, situation: "A_RECEBER" };
const entry: ImportEntry = { id: "entry-1", clientId: "client-1", document: "04.329.643/0002-15", clientName: "Cliente", fiscalEmail: "fiscal@cliente.com", dueDate: "2026-12-10", amount: 1500, competence: "2026-12", status: "emitido" };
const note: ImportNote = { id: "note-1", entryId: "entry-1", clientId: "client-1", competence: "2026-12", amount: 1500, status: "autorizada" };
const match = (charges = [charge], entries = [entry], notes = [note]) => matchInterBilling(charges, entries, notes, [], "2026-12");

test("vincula somente CPF/CNPJ completo, valor e vencimento da mesma competencia", () => {
  const [result] = match();
  assert.equal(result.entryId, entry.id); assert.equal(result.documentId, note.id); assert.equal(result.canImport, true);
  for (const change of [{ document: "04329643000134" }, { amount: 1501 }, { dueDate: "2026-12-11" }, { competence: "2026-11" }, { status: "cancelado" }]) {
    assert.equal(match([charge], [{ ...entry, ...change }])[0].canImport, false);
  }
});

test("nao confunde filiais nem escolhe arbitrariamente contratos ou boletos duplicados", () => {
  const branch = { ...entry, id: "branch-entry", clientId: "branch-client", document: "04329643000134" };
  assert.equal(match([charge], [branch, entry])[0].entryId, entry.id);
  assert.equal(match([charge], [entry, { ...entry, id: "duplicate-entry" }])[0].canImport, false);
  assert.equal(match([charge, { ...charge, externalId: "duplicate-bank" }])[0].canImport, false);
  assert.equal(match([charge, charge])[0].canImport, true);
});

test("aguarda nota autorizada do mesmo cliente, valor e competencia sem inventar documento", () => {
  for (const change of [{ status: "cancelada" }, { clientId: "other-client" }, { amount: 1 }, { competence: "2026-11" }]) {
    const [result] = match([charge], [entry], [{ ...note, ...change }]);
    assert.equal(result.canImport, true); assert.equal(result.documentId, null);
  }
  assert.equal(match([charge], [entry], [note, { ...note, id: "other-note" }])[0].documentId, null);
});

test("respeita vinculo previamente conferido sem escolher outro contrato com os mesmos dados", () => {
  const [result] = matchInterBilling([charge], [entry, { ...entry, id: "another-contract-entry" }], [note],
    [{ id: "confirmed-link", entryId: entry.id, externalId: charge.externalId, status: "emitida" }], "2026-12");
  assert.equal(result.canImport, true); assert.equal(result.entryId, entry.id); assert.equal(result.documentId, note.id);
});

test("na autorizacao seleciona somente o boleto inequivoco da nota emitida", () => {
  const branch = { ...entry, id: "branch-entry", clientId: "branch-client", document: "04329643000134" };
  const branchNote = { ...note, id: "branch-note", entryId: branch.id, clientId: branch.clientId };
  const branchCharge = { ...charge, externalId: "branch-bank", payerDocument: "04329643000134" };
  const candidates = match([branchCharge, charge], [branch, entry], [branchNote, note]);
  assert.equal(matchInterBillingForNote(candidates, entry.id, note.id)?.externalId, charge.externalId);
  assert.equal(matchInterBillingForNote(candidates, entry.id, branchNote.id), null);
  const duplicate = { ...charge, externalId: "duplicate-bank" };
  assert.equal(matchInterBillingForNote(match([charge, duplicate]), entry.id, note.id), null);
  assert.equal(matchInterBillingForNote(match([charge], [entry], [note, { ...note, id: "other-note" }]), entry.id, note.id), null);
});

test("modo Inter nao cai no envio avulso e automatizacao nao reenvia o historico", () => {
  const emission = readFileSync("src/app/api/fiscal/nfse/emitir/route.ts", "utf8");
  const delivery = readFileSync("src/server/services/inter-billing-delivery.ts", "utf8");
  const importer = readFileSync("src/server/services/inter-recurring-import.ts", "utf8");
  assert.match(emission, /issueCharge = !dispatchSettings\.importFromInter/);
  assert.match(emission, /automaticInterDelivery: result\.status === "autorizada" && automaticInterDelivery/);
  assert.match(emission, /if \(dispatchSettings\.importFromInter\) \{[\s\S]*deliverInterRecurringOnAuthorization[\s\S]*\} else \{\s*const generated/);
  assert.match(delivery, /if \(options\.automatic\) \{[\s\S]*automaticInterDelivery !== true[\s\S]*prior\?\.status === "incerto"[\s\S]*prior\?\.status === "enviado"/);
  assert.match(importer, /sendImportedNfseDocuments\(setting\.company_id, item\.documentId, null, \{ automatic: true, retry: true \}\)/);
});

test("bloqueia boletos pagos, cancelados, desconhecidos e vinculos conflitantes", () => {
  for (const situation of ["RECEBIDO", "PAGO", "CANCELADO", "DESCONHECIDO"]) assert.equal(match([{ ...charge, situation }])[0].canImport, false);
  for (const status of ["recebido", "conciliado"]) assert.equal(match([charge], [{ ...entry, status }])[0].canImport, false);
  const results = matchInterBilling([charge], [entry], [note], [{ id: "link", entryId: entry.id, externalId: "another-bank-id", status: "emitida" }], "2026-12");
  assert.equal(results[0].canImport, false);
});

test("normaliza copias, remove duplicados e o destinatario principal e rejeita cabecalhos maliciosos", () => {
  assert.deepEqual(parseCopyEmails(" GESTOR@EMPRESA.COM; gestor@empresa.com\ncontador@empresa.com "), ["gestor@empresa.com", "contador@empresa.com"]);
  assert.deepEqual(copyRecipients("Fiscal@Cliente.com", ["fiscal@cliente.com", "gestor@empresa.com"], ["gestor@empresa.com"]), ["gestor@empresa.com"]);
  assert.throws(() => parseCopyEmails("a@b.com\r\nBcc: outsider@x.com"));
  assert.throws(() => parseCopyEmails(Array.from({ length: 21 }, (_, index) => `email${index}@company.com`)));
  assert.equal(escapeEmailHtml('<img src="x">'), "&lt;img src=&quot;x&quot;&gt;");
});

test("banco impede vinculos entre tenants, dois boletos ativos e duas reservas do mesmo envio", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role bypassrls;
      create function public.company_match(uuid) returns boolean language sql as $$ select $1::text = current_setting('app.company', true) $$;
      create function public.app_has_permission(text,text) returns boolean language sql as $$ select true $$;
      create table companies (id uuid primary key);
      create table clients (id uuid primary key);
      create table email_settings (id uuid primary key);
      create table nfse_documents (id uuid primary key, company_id uuid, financial_entry_id uuid);
      create table boleto_charges (id uuid primary key, company_id uuid, financial_entry_id uuid, external_id text, status text);
      create table email_logs (company_id uuid, recipient text, provider_message_id text, created_at timestamptz, status text, metadata jsonb);
    `);
    await db.exec(readFileSync("supabase/migrations/20261204103015_inter_recurring_billing_delivery.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/20261204105535_fiscal_delivery_relations.sql", "utf8"));
    const relations = await db.query<{ count: number }>("select count(*)::integer as count from pg_constraint where conrelid='fiscal_deliveries'::regclass and confrelid='nfse_documents'::regclass");
    assert.equal(relations.rows[0].count, 1);
    const c1 = "10000000-0000-0000-0000-000000000001", c2 = "10000000-0000-0000-0000-000000000002";
    const n1 = "20000000-0000-0000-0000-000000000001", n2 = "20000000-0000-0000-0000-000000000002";
    const b1 = "30000000-0000-0000-0000-000000000001", e1 = "40000000-0000-0000-0000-000000000001";
    await db.exec(`insert into companies values ('${c1}'),('${c2}'); insert into nfse_documents(id,company_id) values ('${n1}','${c1}'),('${n2}','${c2}');
      insert into boleto_charges values ('${b1}','${c1}','${e1}','bank-1','emitida');`);
    await assert.rejects(db.exec(`insert into boleto_charges values (gen_random_uuid(),'${c1}','${e1}','bank-2','emitida')`), /unique/);
    await assert.rejects(db.exec(`insert into fiscal_deliveries(company_id,nfse_document_id,boleto_charge_id) values ('${c1}','${n2}','${b1}')`), /foreign key/);
    const insert = () => db.query<{ id: string; claim_token: string }>(`insert into fiscal_deliveries(company_id,nfse_document_id,boleto_charge_id) values ($1,$2,$3) on conflict do nothing returning id,claim_token`, [c1, n1, b1]);
    const first = (await insert()).rows[0]; assert.ok(first); assert.equal((await insert()).rows.length, 0);
    assert.equal((await db.query("update fiscal_deliveries set status='enviando' where id=$1 and claim_token=gen_random_uuid() and status='preparando' returning id", [first.id])).rows.length, 0);
    assert.equal((await db.query("update fiscal_deliveries set status='enviando' where id=$1 and claim_token=$2 and status='preparando' returning id", [first.id, first.claim_token])).rows.length, 1);
    assert.equal((await db.query("update fiscal_deliveries set status='enviando' where id=$1 and claim_token=$2 and status='preparando' returning id", [first.id, first.claim_token])).rows.length, 0);
    const version = "2026-12-04T14:22:00Z";
    await db.query("update fiscal_deliveries set status='enviado', sent_at=$2, updated_at=$2 where id=$1", [first.id, version]);
    const resend = () => db.query<{ preserved: boolean; claim_token: string }>(
      "update fiscal_deliveries set status='preparando', claim_token=gen_random_uuid(), updated_at=now() where id=$1 and status='enviado' and updated_at=$2 returning sent_at=$2 as preserved, claim_token",
      [first.id, version]
    );
    const reissued = (await resend()).rows[0];
    assert.equal(reissued.preserved, true);
    assert.notEqual(reissued.claim_token, first.claim_token);
    assert.equal((await resend()).rows.length, 0);
    await db.exec(`set app.company='${c2}'; set role authenticated;`);
    assert.equal((await db.query("select * from fiscal_deliveries")).rows.length, 0);
    await assert.rejects(db.exec("insert into billing_dispatch_settings(company_id) values (gen_random_uuid())"), /permission denied/);
    await db.exec(`reset role; set app.company='${c1}'; set role authenticated;`);
    assert.equal((await db.query("select * from fiscal_deliveries")).rows.length, 1);
  } finally { await db.close(); }
});

test("migracao preserva os pares ja enviados pelo fluxo anterior", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role bypassrls;
      create function public.company_match(uuid) returns boolean language sql as $$ select true $$;
      create function public.app_has_permission(text,text) returns boolean language sql as $$ select true $$;
      create table companies (id uuid primary key); create table clients (id uuid primary key); create table email_settings (id uuid primary key);
      create table nfse_documents (id uuid primary key, company_id uuid, financial_entry_id uuid);
      create table boleto_charges (id uuid primary key, company_id uuid, financial_entry_id uuid, external_id text, status text);
      create table email_logs (company_id uuid, recipient text, provider_message_id text, created_at timestamptz, status text, metadata jsonb);
      insert into companies values ('10000000-0000-0000-0000-000000000001');
      insert into nfse_documents values ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001');
      insert into boleto_charges values ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','40000000-0000-0000-0000-000000000001','bank-1','emitida');
      insert into email_logs values ('10000000-0000-0000-0000-000000000001','fiscal@cliente.com','legacy-message',now(),'enviado',
        '{"nfseDocumentId":"20000000-0000-0000-0000-000000000001","boletoChargeId":"30000000-0000-0000-0000-000000000001","combined":true}');
    `);
    await db.exec(readFileSync("supabase/migrations/20261204103015_inter_recurring_billing_delivery.sql", "utf8"));
    await db.exec(readFileSync("supabase/migrations/20261204105535_fiscal_delivery_relations.sql", "utf8"));
    const result = await db.query<{ status: string; provider_message_id: string }>("select status, provider_message_id from fiscal_deliveries");
    assert.deepEqual(result.rows, [{ status: "enviado", provider_message_id: "legacy-message" }]);
  } finally { await db.close(); }
});
