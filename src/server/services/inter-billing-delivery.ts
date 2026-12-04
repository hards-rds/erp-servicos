import crypto from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { generateAndAttachDanfsePdf } from "@/lib/fiscal/danfse";
import { buildFiscalEmailPdfNames } from "@/lib/files/download-name";
import { getInterCharge, parseInterListedCharge } from "@/lib/integrations/inter-client";
import { loadActiveInterCredentials } from "@/lib/integrations/inter-credentials";
import { getStoredInterChargePdf } from "@/server/services/inter-charge-service";
import { logFiscalEmail, sendFiscalDocumentEmail } from "@/lib/email/fiscal-email";
import { escapeEmailHtml } from "@/lib/email/recipients";
import { matchesInterEntry, type ImportEntry } from "@/domains/billing/inter-recurring";
import { fiscalDeliveryAction, type FiscalDeliveryAction } from "@/domains/billing/fiscal-delivery";
import { writeCompanyAudit } from "@/lib/auth/api-access";

export type DeliveryResult = { status: "enviado" | "pendente" | "erro" | "incerto"; message: string; alreadySent?: boolean };
const relation = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] : value;

export async function sendImportedNfseDocuments(companyId: string, documentId: string, actorId?: string | null, options: {
  retry?: boolean;
  automatic?: boolean;
  manual?: { action: FiscalDeliveryAction; deliveryId: string; updatedAt: string };
} = {}): Promise<DeliveryResult> {
  const db = createServiceClient();
  let deliveryId: string | null = null;
  const claimToken = crypto.randomUUID();
  const manual = options.manual;
  const resend = manual?.action === "resend";
  let sending = false;
  let previousWasUncertain = false;
  try {
    const { data: document, error: documentError } = await db.from("nfse_documents")
      .select("id,status,client_id,competence,service_amount,financial_entry_id,request_payload,clients(company_id,legal_name,document,fiscal_email)")
      .eq("company_id", companyId).eq("id", documentId).single();
    if (documentError || !document || document.status !== "autorizada" || !document.financial_entry_id) {
      return { status: "pendente", message: "Aguardando nota autorizada e vinculada ao financeiro." };
    }
    if (options.automatic) {
      // Do not send a backlog when an administrator first enables automatic delivery.
      if (document.request_payload?.automaticInterDelivery !== true) {
        return { status: "pendente", message: "Esta nota nao foi emitida com envio automatico. O envio exige confirmacao manual." };
      }
      const { data: prior, error: priorError } = await db.from("email_logs")
        .select("status,metadata").eq("company_id", companyId).eq("metadata->>nfseDocumentId", documentId)
        .in("status", ["enviado", "incerto"]).order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (priorError) throw new Error("Nao foi possivel conferir o historico de e-mails. Envio bloqueado para evitar repeticao.");
      if (prior?.status === "incerto") return { status: "incerto", message: "Ja houve uma tentativa sem confirmacao. Confira o historico antes de reenviar." };
      if (prior?.status === "enviado") {
        return prior.metadata?.combined === true
          ? { status: "enviado", alreadySent: true, message: "Nota e boleto ja enviados; nenhum novo e-mail foi disparado." }
          : { status: "pendente", message: "A nota ja foi enviada separadamente. Nenhum novo e-mail automatico foi disparado." };
      }
      const { data: notes, error: noteError } = await db.from("nfse_documents").select("id")
        .eq("company_id", companyId).eq("financial_entry_id", document.financial_entry_id)
        .eq("status", "autorizada").limit(2);
      if (noteError || notes?.length !== 1 || notes[0].id !== document.id) {
        return { status: "pendente", message: "O envio automatico exige uma unica nota autorizada para a entrada." };
      }
    }
    const client = relation(document.clients);
    if (!client?.fiscal_email || client.company_id !== companyId) return { status: "pendente", message: "Cliente sem e-mail fiscal valido para esta empresa." };
    const { data: entry, error: entryError } = await db.from("financial_entries")
      .select("id,client_id,competence,net_amount,due_date,status").eq("company_id", companyId).eq("id", document.financial_entry_id).single();
    if (entryError || !entry || entry.client_id !== document.client_id || entry.competence !== document.competence
      || Math.round(Number(entry.net_amount) * 100) !== Math.round(Number(document.service_amount) * 100)
      || ["cancelado", "recebido", "conciliado"].includes(entry.status)) {
      return { status: "pendente", message: "Nota e entrada financeira divergentes, canceladas ou ja recebidas." };
    }
    const { data: charges, error: chargeError } = await db.from("boleto_charges")
      .select("id,external_id,status").eq("company_id", companyId).eq("financial_entry_id", entry.id)
      .not("external_id", "is", null).neq("status", "cancelada");
    if (chargeError) throw new Error("Nao foi possivel conferir o boleto vinculado.");
    if (charges?.length !== 1) return { status: "pendente", message: "Aguardando um unico boleto do banco vinculado a entrada." };
    const charge = charges[0];
    const credentials = await loadActiveInterCredentials(companyId);
    const fresh = parseInterListedCharge(await getInterCharge(charge.external_id!, credentials));
    const comparable: ImportEntry = { id: entry.id, clientId: entry.client_id, document: client.document, clientName: client.legal_name,
      fiscalEmail: client.fiscal_email, dueDate: entry.due_date, amount: Number(entry.net_amount), competence: entry.competence, status: entry.status };
    if (!fresh || fresh.externalId !== charge.external_id || !matchesInterEntry(fresh, comparable, document.competence)
      || !["A_RECEBER", "EMABERTO", "EM_ABERTO", "ATIVO", "ATIVA", "VENCIDO", "VENCIDA", "ATRASADO", "EMITIDO", "EMITIDA", "REGISTRADO", "REGISTRADA"].includes(fresh.situation.toUpperCase())) {
      return { status: "pendente", message: "Boleto divergente, pago ou cancelado no Inter. Envio bloqueado." };
    }

    if (!manual) {
      const { data: inserted, error: reserveError } = await db.from("fiscal_deliveries").upsert({
        company_id: companyId, nfse_document_id: document.id, boleto_charge_id: charge.id, claim_token: claimToken
      }, { onConflict: "company_id,nfse_document_id,boleto_charge_id", ignoreDuplicates: true }).select("id").maybeSingle();
      if (reserveError) throw new Error("Nao foi possivel reservar o envio.");
      deliveryId = inserted?.id || null;
    }
    if (!deliveryId) {
      const { data: previous, error: previousError } = await db.from("fiscal_deliveries")
        .select("id,status,updated_at,sent_at").eq("company_id", companyId).eq("nfse_document_id", document.id).eq("boleto_charge_id", charge.id).maybeSingle();
      if (previousError) throw new Error("Nao foi possivel conferir o envio anterior.");
      if (!previous || (manual && (previous.id !== manual.deliveryId || previous.updated_at !== manual.updatedAt))) {
        return { status: "pendente", message: "O boleto ou o envio mudou. Atualize o acompanhamento antes de tentar novamente." };
      }
      if (!manual && previous.status === "enviado") return { status: "enviado", alreadySent: true, message: "Nota e boleto ja enviados; nenhum novo e-mail foi disparado." };
      const allowedAction = fiscalDeliveryAction(previous);
      if (manual ? allowedAction !== manual.action : !options.retry || allowedAction !== "retry") {
        return { status: "pendente", message: "Envio ja reservado, com falha ou sem confirmacao. Confira o acompanhamento antes de reenviar." };
      }
      const { data: reclaimed, error: reclaimError } = await db.from("fiscal_deliveries")
        .update({ status: "preparando", claim_token: claimToken, error_message: null, updated_at: new Date().toISOString() })
        .eq("id", previous.id).eq("company_id", companyId).eq("status", previous.status).eq("updated_at", previous.updated_at).select("id").maybeSingle();
      if (reclaimError || !reclaimed) return { status: "pendente", message: "Outra solicitacao ja esta processando o envio." };
      deliveryId = reclaimed.id;
      previousWasUncertain = ["incerto", "enviando"].includes(previous.status);
    }

    if (!resend) {
      const { data: successfulEmail, error: historyError } = await db.from("email_logs")
        .select("recipient,provider_message_id,created_at").eq("company_id", companyId).eq("status", "enviado")
        .eq("metadata->>nfseDocumentId", document.id).eq("metadata->>boletoChargeId", charge.id)
        .eq("metadata->>combined", "true").order("created_at", { ascending: false }).limit(1).maybeSingle();
      if (historyError) throw new Error("Nao foi possivel conferir o historico de e-mails. Envio bloqueado para evitar repeticao.");
      if (successfulEmail) {
        const { error } = await db.from("fiscal_deliveries").update({ status: "enviado", recipient: successfulEmail.recipient,
          provider_message_id: successfulEmail.provider_message_id, sent_at: successfulEmail.created_at, updated_at: new Date().toISOString() })
          .eq("id", deliveryId).eq("company_id", companyId).eq("claim_token", claimToken).eq("status", "preparando");
        if (error) throw new Error("Documentos ja enviados, mas nao foi possivel atualizar o acompanhamento.");
        return { status: "enviado", alreadySent: true, message: "Nota e boleto ja constam como enviados no historico. Nenhum novo e-mail foi disparado." };
      }
    }
    const generated = await generateAndAttachDanfsePdf(document.id, actorId || undefined);
    const boleto = await getStoredInterChargePdf(companyId, charge.id, actorId);
    if (generated.content.subarray(0, 5).toString() !== "%PDF-" || boleto.subarray(0, 5).toString() !== "%PDF-") {
      throw new Error("Um dos arquivos retornados nao e um PDF valido. Envio bloqueado.");
    }
    const { data: currentDocument } = await db.from("nfse_documents").select("status,financial_entry_id")
      .eq("company_id", companyId).eq("id", document.id).single();
    const { data: currentCharge } = await db.from("boleto_charges").select("status,financial_entry_id,external_id")
      .eq("company_id", companyId).eq("id", charge.id).single();
    if (currentDocument?.status !== "autorizada" || currentDocument.financial_entry_id !== entry.id
      || !currentCharge || ["cancelada", "paga", "conciliada"].includes(currentCharge.status)
      || currentCharge.financial_entry_id !== entry.id || currentCharge.external_id !== charge.external_id) {
      throw new Error("O vinculo ou o status dos documentos mudou durante a preparacao. Confira antes de reenviar.");
    }
    const { data: claimed, error: claimError } = await db.from("fiscal_deliveries")
      .update({ status: "enviando", recipient: client.fiscal_email, updated_at: new Date().toISOString() })
      .eq("id", deliveryId).eq("company_id", companyId).eq("claim_token", claimToken).eq("status", "preparando").select("id").maybeSingle();
    if (claimError || !claimed) throw new Error("Reserva de envio indisponivel.");
    sending = true;
    const subject = `NFS-e e boleto - ${document.competence} - Mundo Livre tecnologia`;
    const pdfNames = buildFiscalEmailPdfNames({ clientName: client.legal_name, nfseNumber: generated.number, competence: document.competence });
    const result = await sendFiscalDocumentEmail({ companyId, clientId: document.client_id, to: client.fiscal_email,
      idempotencyKey: `fiscal-delivery-${deliveryId}-${claimToken}`, subject,
      html: `<p>Ola, ${escapeEmailHtml(client.legal_name)}.</p><p>Seguem a nota fiscal e o boleto da competencia ${escapeEmailHtml(document.competence)}.</p><p>Atenciosamente,<br/>Mundo Livre tecnologia</p>`,
      attachments: [{ filename: pdfNames.danfse, content: generated.content, contentType: "application/pdf" },
        { filename: pdfNames.boleto, content: boleto, contentType: "application/pdf" }] });
    const status = result.ok ? "enviado" : result.uncertain || previousWasUncertain ? "incerto" : "erro";
    const { error: savedError } = await db.from("fiscal_deliveries").update({ status, copy_emails: result.cc || [],
      ...(result.ok ? { sent_at: new Date().toISOString(), provider_message_id: result.messageId || null } : {}),
      error_message: result.error || null, updated_at: new Date().toISOString() })
      .eq("id", deliveryId).eq("company_id", companyId).eq("claim_token", claimToken);
    if (savedError) return { status: "incerto", message: "O provedor respondeu, mas o registro do envio falhou. Nao reenviar sem conferir." };
    await logFiscalEmail({ companyId, recipient: client.fiscal_email, subject, result,
      metadata: { nfseDocumentId: document.id, boletoChargeId: charge.id, combined: true, deliveryId, resend, claimToken } });
    if (actorId) await writeCompanyAudit({ companyId, actorId, entity: "nfse_document", entityId: document.id,
      action: resend ? "resend_imported_billing_email" : "send_imported_billing_email", metadata: { chargeId: charge.id, deliveryId, status } });
    return { status, message: result.ok ? (resend ? "Nota e boleto reenviados ao e-mail fiscal e as copias cadastradas." : "Nota e boleto enviados ao e-mail fiscal e aos e-mails de acompanhamento.") : result.error || "Falha no envio." };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha ao preparar os documentos.";
    const status = sending || previousWasUncertain ? "incerto" : "erro";
    if (deliveryId) await db.from("fiscal_deliveries").update({ status, error_message: message,
      updated_at: new Date().toISOString() }).eq("id", deliveryId).eq("company_id", companyId).eq("claim_token", claimToken)
      .in("status", ["preparando", "enviando"]);
    return { status, message };
  }
}
