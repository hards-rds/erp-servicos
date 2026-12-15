import "server-only";

import { mobileCteDefaults } from "@/domains/transport/driver-cte";
import { validateCteMg } from "@/domains/transport/cte-mg";
import { loadCteCompany, loadCteInput } from "@/lib/transport/cte-record";
import type { DriverAccess } from "@/lib/transport/driver-access";

export async function readDriverTripCte(access: DriverAccess, tripId: string) {
  const { data, error } = await access.db.from("cte_documents").select("*").match({ company_id: access.companyId, trip_id: tripId, environment: "homologacao", issue_state: "MG", service_type: "normal", modal: "rodoviario" }).neq("status", "cancelado").order("document_number", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data;
}

export async function prepareDriverCte(access: DriverAccess, trip: { id: string; client_id: string; status: string; destination_state: string; freight_value: number | string }) {
  if (!["planejada", "carregamento"].includes(trip.status)) return { status: "locked" };
  if (process.env.CTE_MG_HOMOLOGATION !== "true") return { status: "disabled" };
  const { db, companyId } = access;
  const company = await loadCteCompany(db, companyId);
  if (!company) return { status: "error" };
  const defaults = mobileCteDefaults(company.fiscal, company.crt, trip.destination_state, Number(trip.freight_value));
  if (!defaults) return { status: "defaults" };
  const fiscal = { ...defaults, operation_nature: "Prestacao de servico de transporte", freight_value: Number(trip.freight_value), amount_receivable: Number(trip.freight_value), client_id: trip.client_id };
  let doc = await readDriverTripCte(access, trip.id);
  if (!doc) {
    // The stable ID makes simultaneous mobile requests reuse the same CT-e draft.
    const { error } = await db.from("cte_documents").upsert({ id: trip.id, company_id: companyId, trip_id: trip.id, environment: "homologacao", issue_state: "MG", ...fiscal }, { onConflict: "id", ignoreDuplicates: true });
    if (error) return { status: "error" };
    doc = await readDriverTripCte(access, trip.id);
  }
  if (!doc || !["rascunho", "validado", "rejeitado"].includes(doc.status) || (doc.document_number && doc.series !== fiscal.series)) return { status: "locked" };
  const { input, errors: loadErrors } = await loadCteInput(db, companyId, { ...doc, ...fiscal }, company);
  const errors = input ? validateCteMg(input) : loadErrors || ["Nao foi possivel conferir os dados fiscais."];
  const valid = input && !errors.length;
  const { data: validated, error } = await db.from("cte_documents").update({ ...fiscal, status: valid ? "validado" : "rascunho", request_payload: valid ? { validatedInput: input } : null, rejection_message: errors.join("\n") || null, updated_at: new Date().toISOString(), updated_by: null }).match({ company_id: companyId, trip_id: trip.id, id: doc.id, status: doc.status, updated_at: doc.updated_at }).select("*").maybeSingle();
  if (error || !validated) return { status: "locked" };
  return valid ? { status: "validated", doc: validated } : { status: "validation" };
}
