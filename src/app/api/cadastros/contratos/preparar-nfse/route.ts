import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireCompanyPermission, writeCompanyAudit } from "@/lib/auth/api-access";
import { ensureContractEntry, ensureContractNfse } from "@/server/services/contract-recurring-flow";

const inputSchema = z.object({
  contractId: z.string().uuid(),
  competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
});

export async function POST(request: NextRequest) {
  const access = await requireCompanyPermission({ module: "fiscal.nfse", action: "emitir" });
  if (!access.ok) return NextResponse.json({ message: "Acesso negado." }, { status: access.reason === "unauthorized" ? 401 : 403 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "Contrato ou competencia invalida." }, { status: 400 });
  const { supabase, profile } = access;
  const { contractId, competence } = parsed.data;

  try {
    const { data: contract, error } = await supabase.from("contracts")
      .select("id,client_id,service_description,recurring_amount,due_day,status,starts_at,fiscal_service_data")
      .eq("id", contractId).eq("company_id", profile.company_id).maybeSingle();
    if (error) throw new Error("Nao foi possivel consultar o contrato.");
    if (!contract) return NextResponse.json({ message: "Contrato nao encontrado." }, { status: 404 });
    if (contract.status !== "ativo" || String(contract.starts_at).slice(0, 7) > competence) {
      return NextResponse.json({ message: "Contrato inativo ou ainda nao iniciado nesta competencia." }, { status: 422 });
    }
    const { data: existing, error: existingError } = await supabase.from("nfse_documents")
      .select("id,status")
      .eq("company_id", profile.company_id).eq("competence", competence)
      .eq("request_payload->>contractId", contractId)
      .in("status", ["autorizada", "enviada"])
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (existingError) throw new Error("Nao foi possivel conferir as notas existentes nesta competencia.");
    if (existing) return NextResponse.json({ documentId: existing.id, nfseStatus: existing.status });
    const fiscalData = (contract.fiscal_service_data || {}) as Record<string, unknown>;
    if (!/^\d{6}$/.test(String(fiscalData.serviceCode || ""))
      || (fiscalData.nbsCode && !/^\d{9}$/.test(String(fiscalData.nbsCode)))) {
      return NextResponse.json({ message: "Revise o codigo nacional do servico e o NBS no contrato." }, { status: 422 });
    }
    const input = {
      supabase, companyId: profile.company_id, actorId: profile.id,
      contractId, clientId: contract.client_id, description: contract.service_description,
      amount: Number(contract.recurring_amount), dueDay: Number(contract.due_day)
    };
    const entry = await ensureContractEntry(input, competence);
    if (!entry) throw new Error("Nao foi possivel preparar a entrada financeira. Confira os vinculos existentes.");
    const documentId = await ensureContractNfse(input, entry, fiscalData);
    if (!documentId) throw new Error("Nao foi possivel preparar a NFS-e.");
    const { data: document, error: documentError } = await supabase.from("nfse_documents")
      .select("status").eq("id", documentId).eq("company_id", profile.company_id).single();
    if (documentError) throw new Error("Nao foi possivel conferir o status da NFS-e.");
    await writeCompanyAudit({ companyId: profile.company_id, actorId: profile.id, entity: "contract", entityId: contractId,
      action: "queue_nfse", metadata: { documentId, competence, batch: true } });
    return NextResponse.json({ documentId, nfseStatus: document.status });
  } catch (error) {
    return NextResponse.json({ message: error instanceof Error ? error.message : "Falha ao preparar a NFS-e." }, { status: 500 });
  }
}
