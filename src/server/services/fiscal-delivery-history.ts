import type { SupabaseClient } from "@supabase/supabase-js";
import { fiscalDeliveryHistoryRow } from "../../domains/billing/fiscal-delivery.ts";

export async function listFiscalDeliveryHistory(supabase: SupabaseClient, companyId: string, competence: string) {
  const { data, error } = await supabase.from("fiscal_deliveries")
    .select("id,nfse_document_id,status,recipient,copy_emails,error_message,updated_at,sent_at,nfse_documents!inner(competence,clients(legal_name,address))")
    .eq("company_id", companyId)
    .eq("nfse_documents.competence", competence)
    .order("created_at", { ascending: false })
    .limit(100);

  return { deliveries: (data || []).map(fiscalDeliveryHistoryRow), error };
}
