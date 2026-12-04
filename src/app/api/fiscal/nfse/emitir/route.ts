import { requestNfseEmission, requestNfseNationalEmission } from "@/lib/integrations/nfse-client";
import { requireCompanyPermission, writeCompanyAudit } from "@/lib/auth/api-access";
import { mergeNfseFiscalData } from "@/lib/integrations/nfse-national";
import { loadRuntimeCertificate } from "@/lib/certificates/runtime-certificate";
import { generateAndAttachDanfsePdf } from "@/lib/fiscal/danfse";
import { buildFiscalEmailPdfNames } from "@/lib/files/download-name";
import { logFiscalEmail, sendFiscalDocumentEmail } from "@/lib/email/fiscal-email";
import { dueDateForCompetence } from "@/lib/dates/competence";
import { lookupCnpjRegistration, registrationChangesClientName } from "@/lib/integrations/brasil-api";
import { loadActiveInterCredentials } from "@/lib/integrations/inter-credentials";
import { onlyDigits } from "@/lib/validations/br-documents";
import { ensureContractCharge } from "@/server/services/contract-recurring-flow";
import { getStoredInterChargePdf, processInterCharge } from "@/server/services/inter-charge-service";
import { tenantHasFeature } from "@/server/services/saas-plan-service";
import { loadBillingDispatchSettings } from "@/server/services/inter-billing-settings";
import { deliverInterRecurringOnAuthorization } from "@/server/services/inter-recurring-import";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const maxDuration = 120;

function redirectWith(request: NextRequest, status: string) {
  if (request.headers.get("accept")?.includes("application/json")) {
    return NextResponse.json({ status, message: status }, { status: 422 });
  }
  return NextResponse.redirect(new URL(`/fiscal/emissao-nfse?status=${status}`, request.url), 303);
}

function redirectWithMessage(request: NextRequest, status: string, message: string) {
  if (request.headers.get("accept")?.includes("application/json")) {
    return NextResponse.json({ status, message }, {
      status: ["processed", "processed_pending_delivery", "queued", "already_authorized"].includes(status) ? 200 : status === "in_progress" ? 409 : 422
    });
  }
  const target = new URL("/fiscal/emissao-nfse", request.url);
  target.searchParams.set("status", status);
  target.searchParams.set("message", message);
  return NextResponse.redirect(target, 303);
}

type Row = Record<string, unknown>;

function row(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

async function getInterChargePdfWithRetry(companyId: string, chargeId: string, actorId: string) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await getStoredInterChargePdf(companyId, chargeId, actorId);
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("O boleto foi emitido, mas o PDF ainda nao esta disponivel no Banco Inter.");
}

async function ensureAuthorizedFinancialEntry(input: {
  supabase: Awaited<ReturnType<typeof import("@/lib/supabase/server").createServerSupabaseClient>>;
  companyId: string;
  profileId: string;
  documentId: string;
  clientId: string;
  existingEntry: { id: string; status: string; due_date: string } | null;
  contract: { id: string; due_day: number; service_description: string } | null;
  competence: string;
  amount: number | string;
  requestPayload: Row;
}) {
  if (input.existingEntry) return input.existingEntry;
  if (!input.contract) throw new Error("Contrato da NFS-e nao encontrado para gerar o financeiro.");

  const dueDate = String(input.requestPayload.dueDate || "")
    || dueDateForCompetence(input.competence, Number(input.contract.due_day));
  const idempotencyKey = `contract:${input.contract.id}:competence:${input.competence}:due:${dueDate}`;
  const payload = {
    company_id: input.companyId,
    client_id: input.clientId,
    contract_id: input.contract.id,
    nfse_document_id: input.documentId,
    type: "recorrente",
    description: String(input.requestPayload.serviceDescription || input.contract.service_description),
    competence: input.competence,
    due_date: dueDate,
    gross_amount: Number(input.amount),
    discounts: 0,
    interest: 0,
    penalty: 0,
    net_amount: Number(input.amount),
    status: "emitido",
    issued_at: new Date().toISOString().slice(0, 10),
    idempotency_key: idempotencyKey,
    notes: "Gerado automaticamente apos autorizacao da NFS-e.",
    created_by: input.profileId,
    updated_by: input.profileId
  };
  const { data: created, error } = await input.supabase
    .from("financial_entries")
    .insert(payload)
    .select("id,status,due_date")
    .single();
  if (!error && created) return created;

  const { data: existing } = await input.supabase
    .from("financial_entries")
    .select("id,status,due_date")
    .eq("company_id", input.companyId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  if (existing) return existing;
  throw new Error(error?.message || "Nao foi possivel gerar a entrada financeira da NFS-e.");
}

export async function POST(request: NextRequest) {
  const access = await requireCompanyPermission({ module: "fiscal.nfse", action: "emitir" });
  if (!access.ok) {
    const isForm = (request.headers.get("content-type") || "").includes("form")
      && !request.headers.get("accept")?.includes("application/json");
    if (access.reason === "unauthorized") {
      return isForm
        ? NextResponse.redirect(new URL("/login", request.url), 303)
        : NextResponse.json({ error: "Nao autenticado." }, { status: 401 });
    }
    return isForm
      ? redirectWith(request, access.reason === "forbidden" ? "forbidden" : "profile_error")
      : NextResponse.json({ error: "Acesso negado." }, { status: 403 });
  }
  const { supabase, profile } = access;

  try {
    const contentType = request.headers.get("content-type") || "";
    if (!contentType.includes("form")) {
      const draft = await request.json();
      const result = await requestNfseEmission(draft);
      return NextResponse.json(result, { status: result.ok ? 200 : 422 });
    }

    const formData = await request.formData();
    const nfseDocumentId = String(formData.get("nfseDocumentId") || "").trim();
    const dispatchSettings = await loadBillingDispatchSettings(profile.company_id);
    const issueCharge = !dispatchSettings.importFromInter && formData.get("issueCharge") === "true";
    const automaticInterDelivery = dispatchSettings.importFromInter && dispatchSettings.automaticSend;
    if (!nfseDocumentId) return redirectWith(request, "invalid");
    if (
      process.env.NFSE_ENV === "production"
      && process.env.NFSE_REAL_EMISSION === "true"
      && formData.get("productionConfirmed") !== "true"
    ) {
      return redirectWithMessage(request, "rejected", "Confirme explicitamente a emissao real em producao.");
    }
    if (issueCharge) {
      const { data: canIssueCharge } = await supabase.rpc("app_has_permission", {
        permission_module: "financeiro.cobrancas",
        permission_action: "emitir"
      });
      if (!canIssueCharge) {
        return redirectWithMessage(request, "forbidden", "Seu usuario nao possui permissao para emitir boletos.");
      }
      if (!(await tenantHasFeature(profile.tenant_id, "api_integrations"))) {
        return redirectWithMessage(request, "rejected", "O plano atual nao possui integracao com o Banco Inter.");
      }
      try {
        await loadActiveInterCredentials(profile.company_id);
      } catch (error) {
        return redirectWithMessage(
          request,
          "rejected",
          error instanceof Error ? error.message : "Banco Inter nao configurado para esta empresa."
        );
      }
    }

    const { data: document } = await supabase
      .from("nfse_documents")
      .select(`
        id,
        company_id,
        client_id,
        status,
        updated_at,
        financial_entry_id,
        competence,
        service_amount,
        request_payload,
        companies(name,document,fiscal_settings),
        clients(legal_name,trade_name,document,fiscal_email,phone,address),
        financial_entries(id,contract_id,description,competence,due_date,net_amount,status,contracts(fiscal_service_data))
      `)
      .eq("id", nfseDocumentId)
      .eq("company_id", profile.company_id)
      .maybeSingle();

    if (!document) return redirectWith(request, "not_found");
    if (document.status === "autorizada") {
      return redirectWithMessage(request, "already_authorized", "NFS-e ja autorizada nesta competencia; nao foi emitida novamente.");
    }
    if (!["rascunho", "validada", "enfileirada", "rejeitada", "erro_integracao"].includes(document.status)) {
      return redirectWithMessage(request, "in_progress", "NFS-e cancelada ou em processamento. Confira o documento antes de tentar novamente.");
    }

    const company = Array.isArray(document.companies) ? document.companies[0] : document.companies;
    let client = Array.isArray(document.clients) ? document.clients[0] : document.clients;
    const entry = Array.isArray(document.financial_entries) ? document.financial_entries[0] : document.financial_entries;
    const requestPayload = row(document.request_payload);
    const contractId = entry?.contract_id || String(requestPayload.contractId || "");
    const { data: loadedContract } = contractId
      ? await supabase
        .from("contracts")
        .select("id,due_day,service_description,fiscal_service_data")
        .eq("id", contractId)
        .eq("company_id", profile.company_id)
        .maybeSingle()
      : { data: null };
    const relatedContract = Array.isArray(entry?.contracts) ? entry?.contracts[0] : entry?.contracts;
    const contract = loadedContract || (relatedContract ? {
      id: contractId,
      due_day: Number(requestPayload.dueDay || 10),
      service_description: entry?.description || String(requestPayload.serviceDescription || "Prestacao de servicos"),
      fiscal_service_data: relatedContract.fiscal_service_data
    } : null);
    const fiscalData = mergeNfseFiscalData(document.request_payload, contract?.fiscal_service_data);
    const emissionEntry = entry || {
      id: document.id,
      description: String(requestPayload.serviceDescription || contract?.service_description || ""),
      competence: document.competence,
      net_amount: document.service_amount
    };

    if (!company || !client || !emissionEntry.description) return redirectWith(request, "invalid");

    if (onlyDigits(client.document).length === 14) {
      let registration: Awaited<ReturnType<typeof lookupCnpjRegistration>> | null = null;
      try {
        registration = await lookupCnpjRegistration(client.document);
      } catch (registrationError) {
        await supabase.from("nfse_events").insert({
          nfse_document_id: document.id,
          status: document.status,
          message: "Nao foi possivel conferir a razao social do tomador pelo CNPJ.",
          payload: { error: registrationError instanceof Error ? registrationError.message : "Erro desconhecido" },
          created_by: profile.id
        });
      }

      if (registration) {
        const currentAddress = row(client.address);
        const mergedAddress = Object.fromEntries(
          Object.entries(registration.address).map(([key, value]) => [key, String(currentAddress[key] || value || "").trim()])
        );
        const nameChanged = registrationChangesClientName(client.legal_name, registration.legalName);
        const addressChanged = Object.entries(mergedAddress).some(([key, value]) => value && value !== String(currentAddress[key] || "").trim());
        if (!nameChanged && !addressChanged) registration = null;
      }

      if (registration) {
        const previousLegalName = client.legal_name;
        const currentAddress = row(client.address);
        const mergedAddress = Object.fromEntries(
          Object.entries(registration.address).map(([key, value]) => [key, String(currentAddress[key] || value || "").trim()])
        );
        const nameChanged = registrationChangesClientName(previousLegalName, registration.legalName);
        const { error: clientUpdateError } = await supabase
          .from("clients")
          .update({
            legal_name: registration.legalName,
            trade_name: client.trade_name || previousLegalName,
            address: mergedAddress,
            updated_by: profile.id,
            updated_at: new Date().toISOString()
          })
          .eq("id", document.client_id)
          .eq("company_id", profile.company_id);

        if (clientUpdateError) throw new Error(`Nao foi possivel atualizar a razao social: ${clientUpdateError.message}`);

        await supabase.from("nfse_events").insert({
          nfse_document_id: document.id,
          status: document.status,
          message: "Dados oficiais do tomador atualizados pela consulta do CNPJ antes da emissao.",
          payload: {
            previousLegalName,
            legalName: registration.legalName,
            addressUpdated: true,
            source: "brasilapi"
          },
          created_by: profile.id
        });
        client = { ...client, legal_name: registration.legalName, address: mergedAddress };
        await writeCompanyAudit({
          companyId: profile.company_id,
          actorId: profile.id,
          entity: "client",
          entityId: document.client_id,
          action: "fiscal_name_sync",
          metadata: { previousLegalName, legalName: registration.legalName, addressUpdated: true, nfseDocumentId: document.id }
        });

        if (nameChanged) {
          return redirectWithMessage(
            request,
            "registration_updated",
            `A razao social foi atualizada de "${previousLegalName}" para "${registration.legalName}". Confira o tomador e confirme novamente a emissao.`
          );
        }
      }
    }

    const runtimeCertificate = await loadRuntimeCertificate(profile.company_id);
    // Claim the document atomically so simultaneous batches cannot emit it twice.
    const { data: claimed, error: claimError } = await supabase.from("nfse_documents")
      .update({ status: "enviada", updated_at: new Date().toISOString() })
      .eq("id", document.id).eq("company_id", profile.company_id)
      .eq("status", document.status).eq("updated_at", document.updated_at)
      .select("id").maybeSingle();
    if (claimError) throw new Error("Nao foi possivel reservar a NFS-e para emissao.");
    if (!claimed) {
      return redirectWithMessage(request, "in_progress", "Esta NFS-e ja esta sendo processada em outra solicitacao. Confira o status fiscal.");
    }
    const result = await requestNfseNationalEmission({
      documentId: document.id,
      company,
      client,
      entry: emissionEntry,
      fiscalData
    }, runtimeCertificate.certificate, runtimeCertificate.error);

    await supabase
      .from("nfse_documents")
      .update({
        status: result.status,
        protocol: result.protocol || null,
        external_id: result.externalId || null,
        rejection_message: result.ok ? null : result.message,
        request_payload: {
          ...requestPayload, ...(result.requestPayload || {}), issueChargeRequested: issueCharge,
          automaticInterDelivery: result.status === "autorizada" && automaticInterDelivery
        },
        response_payload: result.responsePayload || { message: result.message, provider: result.provider },
        updated_at: new Date().toISOString()
      })
      .eq("id", document.id)
      .eq("company_id", profile.company_id);

    await supabase.from("nfse_events").insert({
      nfse_document_id: document.id,
      status: result.status,
      message: result.message,
      payload: result.responsePayload || result.requestPayload || {},
      created_by: profile.id
    });

    let responseMessage = result.message;
    let deliveryPending = false;
    if (result.ok && result.status === "autorizada") {
      const authorizedEntry = await ensureAuthorizedFinancialEntry({
        supabase,
        companyId: profile.company_id,
        profileId: profile.id,
        documentId: document.id,
        clientId: document.client_id,
        existingEntry: entry ? { id: entry.id, status: entry.status, due_date: entry.due_date } : null,
        contract,
        competence: document.competence,
        amount: document.service_amount,
        requestPayload
      });

      await supabase
        .from("financial_entries")
        .update({
          nfse_document_id: document.id,
          issued_at: new Date().toISOString().slice(0, 10),
          ...(authorizedEntry.status === "previsto" ? { status: "emitido" } : {}),
          updated_by: profile.id,
          updated_at: new Date().toISOString()
        })
        .eq("id", authorizedEntry.id)
        .eq("company_id", profile.company_id);

      await supabase
        .from("nfse_documents")
        .update({ financial_entry_id: authorizedEntry.id, updated_at: new Date().toISOString() })
        .eq("id", document.id)
        .eq("company_id", profile.company_id);

      try {
        if (dispatchSettings.importFromInter) {
          const delivery = automaticInterDelivery && await tenantHasFeature(profile.tenant_id, "api_integrations")
            ? await deliverInterRecurringOnAuthorization({
              companyId: profile.company_id, competence: document.competence, documentId: document.id,
              entryId: authorizedEntry.id, actorId: profile.id
            })
            : { status: "pendente", message: "Envio aguardando confirmacao no painel de boletos importados." };
          deliveryPending = delivery.status !== "enviado";
          responseMessage = `NFS-e autorizada. ${delivery.message}`;
          if (deliveryPending && automaticInterDelivery) {
            await supabase.from("nfse_events").insert({
              nfse_document_id: document.id,
              status: "pos_emissao_pendente",
              message: delivery.message,
              payload: { automaticInterDelivery, deliveryStatus: delivery.status },
              created_by: profile.id
            });
          }
        } else {
          const generated = await generateAndAttachDanfsePdf(document.id, profile.id);
          const recipient = client.fiscal_email || "";
          const pdfNames = buildFiscalEmailPdfNames({ clientName: client.legal_name, nfseNumber: generated.number, competence: document.competence });
          const attachments = [{
            filename: pdfNames.danfse,
            content: generated.content,
            contentType: "application/pdf"
          }];
          let chargeId: string | null = null;

          if (issueCharge) {
            chargeId = await ensureContractCharge({
              supabase,
              companyId: profile.company_id,
              actorId: profile.id,
              contractId: contract?.id || document.id,
              clientId: document.client_id,
              description: emissionEntry.description,
              amount: Number(document.service_amount),
              dueDay: Number(contract?.due_day || 10)
            }, {
              entryId: authorizedEntry.id,
              competence: document.competence,
              dueDate: authorizedEntry.due_date
            });
            if (!chargeId) throw new Error("Nao foi possivel preparar o boleto do Banco Inter.");

            const chargeResult = await processInterCharge(profile.company_id, chargeId, profile.id);
            if (!chargeResult.ok) throw new Error(chargeResult.message || "Banco Inter recusou a emissao do boleto.");

            const boletoPdf = await getInterChargePdfWithRetry(profile.company_id, chargeId, profile.id);
            attachments.push({
              filename: pdfNames.boleto,
              content: boletoPdf,
              contentType: "application/pdf"
            });
          }

          const subject = `${result.externalId ? `NFS-e ${result.externalId}` : "Documento NFS-e"}${issueCharge ? " e boleto" : ""} - Mundo Livre tecnologia`;
          const emailResult = await sendFiscalDocumentEmail({
            companyId: profile.company_id,
            clientId: document.client_id,
            to: recipient,
            subject,
            html: `
              <p>Ola, ${client.legal_name}.</p>
              <p>Segue em anexo o DANFSe${issueCharge ? " e o boleto do Banco Inter" : ""} referente${issueCharge ? "s" : ""} a competencia ${document.competence}.</p>
              <p>Atenciosamente,<br/>Mundo Livre tecnologia</p>
            `,
            attachments
          });
          await logFiscalEmail({
            companyId: profile.company_id,
            recipient: recipient || "-",
            subject,
            result: emailResult,
            metadata: { nfseDocumentId: document.id, boletoChargeId: chargeId, automatic: true, combined: issueCharge }
          });
          if (!emailResult.ok) throw new Error(emailResult.error || "Nao foi possivel enviar o e-mail fiscal.");
          responseMessage = issueCharge
            ? "NFS-e e boleto emitidos e enviados ao e-mail fiscal do cliente."
            : "NFS-e autorizada e enviada ao e-mail fiscal do cliente.";
        }
      } catch (postProcessError) {
        deliveryPending = dispatchSettings.importFromInter;
        const postProcessMessage = postProcessError instanceof Error
          ? postProcessError.message
          : "Nao foi possivel concluir o envio automatico.";
        responseMessage = issueCharge || dispatchSettings.importFromInter
          ? `NFS-e autorizada, mas o boleto ou o e-mail ficou pendente: ${postProcessMessage}`
          : `NFS-e autorizada, mas o e-mail ficou pendente: ${postProcessMessage}`;
        await supabase.from("nfse_events").insert({
          nfse_document_id: document.id,
          status: "pos_emissao_pendente",
          message: postProcessMessage,
          payload: { automatic: true, issueChargeRequested: issueCharge },
          created_by: profile.id
        });
      }
    }

    await writeCompanyAudit({
      companyId: profile.company_id,
      actorId: profile.id,
      entity: "nfse_document",
      entityId: document.id,
      action: "emit",
      metadata: { status: result.status, provider: result.provider, issueCharge }
    });

    return redirectWithMessage(
      request,
      result.status === "autorizada" ? (deliveryPending ? "processed_pending_delivery" : "processed") : result.ok ? "queued" : "rejected",
      responseMessage
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Falha na emissao fiscal.";
    if (request.headers.get("accept")?.includes("application/json")) {
      return NextResponse.json({ status: "error", message }, { status: 500 });
    }
    if ((request.headers.get("content-type") || "").includes("form")) {
      return NextResponse.redirect(new URL(`/fiscal/emissao-nfse?status=error&message=${encodeURIComponent(message)}`, request.url), 303);
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
