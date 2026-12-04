import { createServiceClient } from "@/lib/supabase/server";

export async function loadBillingDispatchSettings(companyId: string) {
  const { data, error } = await createServiceClient().from("billing_dispatch_settings")
    .select("import_inter_recurring,automatic_send").eq("company_id", companyId).maybeSingle();
  if (error) throw new Error("Nao foi possivel consultar o modo de cobranca. Confira a migracao de faturamento.");
  return { importFromInter: data?.import_inter_recurring === true, automaticSend: data?.automatic_send === true };
}

export async function assertInterChargeCreationAllowed(companyId: string) {
  if ((await loadBillingDispatchSettings(companyId)).importFromInter) {
    throw new Error("Modo de importacao ativo: novos boletos sao gerados pelo banco. Importe o boleto existente.");
  }
}
