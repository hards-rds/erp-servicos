import { createServiceClient } from "@/lib/supabase/server";
import { fetchAllReportRows } from "@/lib/reports/fetch-all";
import { competenceDateRange } from "@/lib/dates/competence";
import { matchInterBilling, matchInterBillingForNote, type ImportEntry, type ImportNote, type ImportLink } from "@/domains/billing/inter-recurring";
import { importStoredInterCharge, listStoredInterCharges } from "@/server/services/inter-charge-service";
import { loadBillingDispatchSettings } from "@/server/services/inter-billing-settings";
import { sendImportedNfseDocuments, type DeliveryResult } from "@/server/services/inter-billing-delivery";
import { tenantHasFeature } from "@/server/services/saas-plan-service";

export async function previewInterRecurring(companyId: string, competence: string) {
  const db = createServiceClient();
  const range = competenceDateRange(competence);
  const end = new Date(`${range.next}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() - 1);
  const charges = await listStoredInterCharges(companyId, range.start, end.toISOString().slice(0, 10));
  const rawEntries = await fetchAllReportRows((from, to) => db.from("financial_entries")
    .select("id,client_id,competence,due_date,net_amount,status,clients(company_id,legal_name,document,fiscal_email)")
    .eq("company_id", companyId).eq("competence", competence).order("id").range(from, to));
  const entries: ImportEntry[] = rawEntries.map((entry) => {
    const relatedClient = Array.isArray(entry.clients) ? entry.clients[0] : entry.clients;
    const client = relatedClient?.company_id === companyId ? relatedClient : null;
    return { id: entry.id, clientId: entry.client_id, competence: entry.competence, dueDate: entry.due_date,
      amount: Number(entry.net_amount), status: entry.status, document: client?.document || "",
      clientName: client?.legal_name || "", fiscalEmail: client?.fiscal_email || "" };
  });
  const rawNotes = await fetchAllReportRows((from, to) => db.from("nfse_documents")
    .select("id,client_id,financial_entry_id,competence,service_amount,status")
    .eq("company_id", companyId).eq("competence", competence).eq("status", "autorizada").order("id").range(from, to));
  const notes: ImportNote[] = rawNotes.map((note) => ({ id: note.id, clientId: note.client_id,
    entryId: note.financial_entry_id, competence: note.competence, amount: Number(note.service_amount), status: note.status }));
  const rawLinks = await fetchAllReportRows((from, to) => db.from("boleto_charges")
    .select("id,external_id,financial_entry_id,status").eq("company_id", companyId).neq("status", "cancelada").order("id").range(from, to));
  const links: ImportLink[] = rawLinks.map((link) => ({ id: link.id, externalId: link.external_id, entryId: link.financial_entry_id, status: link.status }));
  return matchInterBilling(charges, entries, notes, links, competence);
}

export async function deliverInterRecurringOnAuthorization(input: {
  companyId: string; competence: string; documentId: string; entryId: string; actorId: string;
}): Promise<DeliveryResult> {
  const { data: linked, error } = await createServiceClient().from("boleto_charges")
    .select("id").eq("company_id", input.companyId).eq("financial_entry_id", input.entryId)
    .not("external_id", "is", null).neq("status", "cancelada").limit(1);
  if (error) throw new Error("Nao foi possivel conferir se a entrada ja possui boleto.");

  if (!linked?.length) {
    const pair = matchInterBillingForNote(await previewInterRecurring(input.companyId, input.competence), input.entryId, input.documentId);
    if (!pair) {
      return { status: "pendente", message: "Aguardando um boleto do Inter com o mesmo CPF/CNPJ, valor e vencimento, sem conflito. Nenhum e-mail foi enviado." };
    }
    await importStoredInterCharge({ companyId: input.companyId, entryId: input.entryId, externalId: pair.externalId, actorId: input.actorId });
  }

  return sendImportedNfseDocuments(input.companyId, input.documentId, input.actorId, { automatic: true });
}

export async function importInterRecurringItem(input: {
  companyId: string; competence: string; externalId: string; entryId: string; send: boolean; actorId?: string | null;
}): Promise<DeliveryResult> {
  const settings = await loadBillingDispatchSettings(input.companyId);
  if (!settings.importFromInter) return { status: "erro", message: "Ative o modo de importacao dos boletos do banco antes de continuar." };
  // Recompute the pairing on the server; browser-selected IDs are not trusted.
  const match = (await previewInterRecurring(input.companyId, input.competence))
    .find((item) => item.externalId === input.externalId && item.entryId === input.entryId);
  if (!match?.canImport) return { status: "pendente", message: match?.reason || "O vinculo mudou ou nao e inequivoco. Atualize a consulta." };
  await importStoredInterCharge({ companyId: input.companyId, entryId: input.entryId, externalId: input.externalId, actorId: input.actorId });
  if (!match.documentId || !match.fiscalEmail) return { status: "pendente", message: `Boleto importado. ${match.reason}` };
  if (!input.send) return { status: "pendente", message: "Boleto importado e vinculado a nota. Envio aguardando confirmacao." };
  return sendImportedNfseDocuments(input.companyId, match.documentId, input.actorId);
}

export async function syncEnabledInterBilling(competence: string) {
  const db = createServiceClient();
  const { data: settings, error } = await db.from("billing_dispatch_settings")
    .select("company_id,automatic_send").eq("import_inter_recurring", true);
  if (error) throw new Error("Nao foi possivel carregar as sincronizacoes bancarias.");
  const summary = { imported: 0, sent: 0, skipped: 0, pending: 0, errors: 0 };
  for (const setting of settings || []) {
    const { data: company } = await db.from("companies").select("tenant_id,active").eq("id", setting.company_id).single();
    if (!company?.active || !(await tenantHasFeature(company.tenant_id, "api_integrations"))) continue;
    try {
      const matches = await previewInterRecurring(setting.company_id, competence);
      for (const item of matches) {
        if (!item.canImport || !item.entryId) { summary.pending += 1; continue; }
        try {
          await importStoredInterCharge({ companyId: setting.company_id, entryId: item.entryId, externalId: item.externalId });
          summary.imported += 1;
          if (item.documentId && setting.automatic_send) {
            const result = await sendImportedNfseDocuments(setting.company_id, item.documentId, null, { automatic: true, retry: true });
            if (result.alreadySent) summary.skipped += 1;
            else if (result.status === "enviado") summary.sent += 1;
            else if (result.status === "erro" || result.status === "incerto") summary.errors += 1;
            else summary.pending += 1;
          } else summary.pending += 1;
        } catch { summary.errors += 1; }
      }
    } catch { summary.errors += 1; }
  }
  return summary;
}
