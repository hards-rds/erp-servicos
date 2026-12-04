import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCompanyPermission, writeCompanyAudit } from "@/lib/auth/api-access";
import { createServiceClient } from "@/lib/supabase/server";
import { tenantHasFeature } from "@/server/services/saas-plan-service";
import { importInterRecurringItem, previewInterRecurring } from "@/server/services/inter-recurring-import";
import { sendImportedNfseDocuments } from "@/server/services/inter-billing-delivery";

export const runtime = "nodejs";
export const maxDuration = 300;
const manualDelivery = {
  documentId: z.string().uuid(),
  deliveryId: z.string().uuid(),
  updatedAt: z.string().datetime({ offset: true }),
  confirmed: z.literal(true)
};
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
  z.object({ action: z.literal("history"), competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
  z.object({ action: z.literal("process"), competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), externalId: z.string().uuid(), entryId: z.string().uuid(), send: z.boolean() }),
  z.object({ action: z.literal("retry"), ...manualDelivery }),
  z.object({ action: z.literal("resend"), ...manualDelivery }),
  z.object({ action: z.literal("configure"), enabled: z.boolean(), automaticSend: z.boolean() })
]);

export async function POST(request: NextRequest) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "Parametros invalidos." }, { status: 400 });
  const input = parsed.data;
  const action = ["preview", "history"].includes(input.action) ? "visualizar" : input.action === "configure" ? "editar" : "criar";
  const access = await requireCompanyPermission({ module: "financeiro.cobrancas", action });
  if (!access.ok) return NextResponse.json({ message: "Acesso negado." }, { status: access.reason === "unauthorized" ? 401 : 403 });
  if (!(await tenantHasFeature(access.profile.tenant_id, "api_integrations"))) return NextResponse.json({ message: "Plano sem integracao bancaria." }, { status: 403 });
  const manual = input.action === "retry" || input.action === "resend";
  const wantsSend = manual || (input.action === "process" && input.send) || (input.action === "configure" && input.automaticSend);
  if (wantsSend) {
    const { data: canSend } = await access.supabase.rpc("app_has_permission", { permission_module: "fiscal.notas", permission_action: "emitir" });
    if (canSend !== true) return NextResponse.json({ message: "Sem permissao para enviar documentos fiscais." }, { status: 403 });
  }
  const { company_id: companyId, id: actorId } = access.profile;
  try {
    if (input.action === "history") {
      const { data, error } = await access.supabase.from("fiscal_deliveries")
        .select("id,nfse_document_id,status,recipient,copy_emails,error_message,created_at,updated_at,sent_at,nfse_documents!inner(competence)")
        .eq("company_id", companyId).eq("nfse_documents.competence", input.competence).order("created_at", { ascending: false }).limit(100);
      if (error) throw new Error("Nao foi possivel atualizar o acompanhamento.");
      return NextResponse.json({ deliveries: data });
    }
    if (input.action === "preview") return NextResponse.json({ matches: await previewInterRecurring(companyId, input.competence) });
    if (input.action === "configure") {
      if (input.automaticSend && !input.enabled) return NextResponse.json({ message: "Envio automatico exige modo de importacao." }, { status: 400 });
      const { error } = await createServiceClient().from("billing_dispatch_settings").upsert({ company_id: companyId,
        import_inter_recurring: input.enabled, automatic_send: input.automaticSend, updated_at: new Date().toISOString() });
      if (error) throw new Error("Nao foi possivel salvar o modo de cobranca.");
      await writeCompanyAudit({ companyId, actorId, entity: "billing_dispatch_settings", action: "configure", metadata: { enabled: input.enabled, automaticSend: input.automaticSend } });
      return NextResponse.json({ message: "Modo de cobranca atualizado." });
    }
    const result = manual
      ? await sendImportedNfseDocuments(companyId, input.documentId, actorId, {
        manual: { action: input.action, deliveryId: input.deliveryId, updatedAt: input.updatedAt }
      })
      : await importInterRecurringItem({ ...input, companyId, actorId });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json({ status: "erro", message: error instanceof Error ? error.message : "Falha na sincronizacao." }, { status: 500 });
  }
}
