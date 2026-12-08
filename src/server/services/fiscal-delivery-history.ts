import type { SupabaseClient } from "@supabase/supabase-js";
import { fiscalDeliveryHistoryRow, mergeFiscalDeliveryHistory } from "../../domains/billing/fiscal-delivery.ts";

export async function listFiscalDeliveryHistory(supabase: SupabaseClient, companyId: string, competence: string) {
  const [history, pending] = await Promise.all([
    supabase.from("fiscal_deliveries")
      .select("id,nfse_document_id,status,recipient,copy_emails,error_message,updated_at,sent_at,nfse_documents!inner(competence,external_id,clients(legal_name,document,address))")
      .eq("company_id", companyId).eq("nfse_documents.competence", competence)
      .order("updated_at", { ascending: false }).limit(100),
    supabase.from("nfse_events")
      .select("nfse_document_id,message,created_at,nfse_documents!inner(external_id,clients(legal_name,document,address),fiscal_deliveries())")
      .eq("status", "pos_emissao_pendente").eq("payload->>automaticInterDelivery", "true")
      .eq("nfse_documents.company_id", companyId).eq("nfse_documents.competence", competence)
      .eq("nfse_documents.status", "autorizada").is("nfse_documents.fiscal_deliveries", null)
      .order("created_at", { ascending: false }).limit(100)
  ]);

  return {
    deliveries: mergeFiscalDeliveryHistory((history.data || []).map(fiscalDeliveryHistoryRow), pending.data || []),
    error: history.error || pending.error
  };
}
