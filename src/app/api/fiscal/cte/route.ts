import { NextRequest, NextResponse } from "next/server";
import { calculateCteIbsCbs } from "@/domains/fiscal/ibs-cbs";
import { validateCteMg } from "@/domains/transport/cte-mg";
import { parseTransportNumber } from "@/domains/transport/validation";
import { writeCompanyAudit } from "@/lib/auth/api-access";
import { createServiceClient } from "@/lib/supabase/server";
import { cteWritableStatuses, isCteWritable, loadCteCompany, loadCteInput } from "@/lib/transport/cte-record";
import { transmitStoredCte } from "@/lib/transport/cte-transmission";
import { getTransportContext, transportRedirectStatus } from "@/lib/transport/server";

export const maxDuration = 60;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const actions = { prepare: "criar", delete: "excluir", update: "editar", validate: "editar", send: "emitir", consult: "emitir", retry: "emitir" } as const;

function value(data: FormData, key: string) { return String(data.get(key) || "").trim(); }
function number(data: FormData, key: string, fallback = 0) {
  const raw = value(data, key);
  return raw ? parseTransportNumber(raw) : fallback;
}

export async function POST(request: NextRequest) {
  const data = await request.formData();
  const action = (value(data, "action") || "update") as keyof typeof actions;
  function redirect(status: string, id?: string) {
    const path = id ? `/fiscal/emissao-cte/${id}/editar` : "/fiscal/emissao-cte";
    const url = new URL(path, request.url);
    if (status) url.searchParams.set("status", status);
    return NextResponse.redirect(url, 303);
  }

  if (!Object.hasOwn(actions, action)) return redirect("invalid");
  const access = await getTransportContext("cte", actions[action]);
  if (!access.ok) return access.reason === "unauthorized" ? NextResponse.redirect(new URL("/login", request.url), 303) : redirect(transportRedirectStatus(access.reason));
  const { profile } = access;
  const db = createServiceClient();
  const docs = () => db.from("cte_documents");
  const audit = (id: string, metadata?: Record<string, unknown>) => writeCompanyAudit({ companyId: profile.company_id, actorId: profile.id, entity: "cte_document", entityId: id, action, metadata });
  const updated = () => ({ updated_at: new Date().toISOString(), updated_by: profile.id });

  if (action === "prepare") {
    const tripId = value(data, "tripId");
    if (!uuid.test(tripId)) return redirect("invalid");
    const { data: existing, error: existingError } = await docs().select("id").eq("company_id", profile.company_id).eq("trip_id", tripId).eq("environment", "homologacao").neq("status", "cancelado").order("document_number", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (existingError) return redirect("error");
    if (existing) return redirect("", existing.id);
    const [{ data: trip }, company] = await Promise.all([
      db.from("transport_trips").select("id,client_id,sender_client_id,recipient_client_id,freight_value,status").eq("company_id", profile.company_id).eq("id", tripId).maybeSingle(),
      loadCteCompany(db, profile.company_id)
    ]);
    if (!trip?.client_id || !trip.sender_client_id || !trip.recipient_client_id || trip.status === "cancelada") return redirect("trip_incomplete");
    if (!company) return redirect("error");
    const ibsCbs = calculateCteIbsCbs({ baseAmount: Number(trip.freight_value), ibsStateRate: Number(company.fiscal.ibsStateRate ?? 0.1), ibsMunicipalRate: Number(company.fiscal.ibsMunicipalRate ?? 0), cbsRate: Number(company.fiscal.cbsRate ?? 0.9) });
    const { data: created, error } = await docs().insert({ company_id: profile.company_id, trip_id: trip.id, client_id: trip.client_id, environment: "homologacao", operation_nature: "Prestacao de servico de transporte", cfop: "", issue_state: "MG", freight_value: trip.freight_value, amount_receivable: trip.freight_value, tax_data: { taxRegimeCode: company.crt, ibsCbs }, created_by: profile.id, updated_by: profile.id }).select("id").single();
    if (error || !created) return redirect("error");
    await audit(created.id, { tripId });
    return redirect("prepared", created.id);
  }

  const id = value(data, "cteId");
  if (!uuid.test(id)) return redirect("invalid");
  const { data: doc, error: readError } = await docs().select("*").eq("company_id", profile.company_id).eq("id", id).maybeSingle();
  if (readError || !doc) return redirect("error");
  const byVersion = () => ({ id, company_id: profile.company_id, status: doc.status, updated_at: doc.updated_at });
  if (action === "delete") {
    const { data: deleted } = await docs().delete().match(byVersion()).is("document_number", null).in("status", cteWritableStatuses).select("id").maybeSingle();
    if (!deleted) return redirect("locked");
    await audit(id);
    return redirect("deleted");
  }

  if (action === "update" || action === "validate") {
    if (!isCteWritable(doc.status) || doc.environment !== "homologacao" || doc.issue_state !== "MG" || doc.service_type !== "normal") return redirect("locked", id);
    const series = Number(value(data, "series"));
    const freight = number(data, "freightValue", -1);
    const receivable = number(data, "amountReceivable", -1);
    const cfop = value(data, "cfop");
    const nature = value(data, "operationNature");
    const ibsCbsCst = value(data, "ibsCbsCst");
    const ibsCbsTaxClass = value(data, "ibsCbsTaxClass");
    const taxCst = value(data, "taxCst");
    const baseAmount = number(data, "taxBaseAmount");
    const rate = number(data, "taxRate");
    const amount = number(data, "taxAmount");
    const ibsBase = number(data, "ibsCbsBaseAmount");
    const ibsStateRate = number(data, "ibsStateRate");
    const ibsMunicipalRate = number(data, "ibsMunicipalRate");
    const cbsRate = number(data, "cbsRate");
    if (!Number.isInteger(series) || series < 1 || series > 889 || (doc.document_number && doc.series !== series) || !/^\d{4}$/.test(cfop) || !nature || nature.length > 60 || freight === null || receivable === null || [freight, receivable, baseAmount, amount, ibsBase].some((n) => n === null || n < 0 || n >= 1e12) || [rate, ibsStateRate, ibsMunicipalRate, cbsRate].some((n) => n === null || n < 0 || n > 100) || !/^(?:\d{3})?$/.test(ibsCbsCst) || !/^(?:\d{6})?$/.test(ibsCbsTaxClass) || !/^(?:\d{2})?$/.test(taxCst)) return redirect("invalid", id);

    const company = await loadCteCompany(db, profile.company_id);
    if (!company) return redirect("error", id);
    const ibsCbs = calculateCteIbsCbs({ ibsCbsCst, ibsCbsTaxClass, baseAmount: ibsBase ?? 0, ibsStateRate: ibsStateRate ?? 0, ibsMunicipalRate: ibsMunicipalRate ?? 0, cbsRate: cbsRate ?? 0 });
    const payload = { series, cfop, operation_nature: nature, freight_value: freight, amount_receivable: receivable, tax_data: { cst: taxCst, baseAmount, rate, amount, taxRegimeCode: company.crt, ibsCbs } };
    const loaded = action === "validate" ? await loadCteInput(db, profile.company_id, { ...doc, ...payload }, company) : null;
    const errors = loaded?.input ? validateCteMg(loaded.input) : loaded?.errors || [];
    const validated = Boolean(loaded?.input && !errors.length);
    const { data: saved, error } = await docs().update({ ...payload, ...updated(), status: validated ? "validado" : "rascunho", rejection_message: errors.join("\n") || null, ...(loaded?.input ? { client_id: loaded.clientId } : {}), request_payload: validated ? { validatedInput: loaded!.input } : null }).match(byVersion()).select("id").maybeSingle();
    if (error) return redirect("error", id);
    if (!saved) return redirect("locked", id);
    await audit(id, { valid: validated });
    return redirect(action === "update" ? "updated" : validated ? "validated" : "validation", id);
  }

  return redirect(await transmitStoredCte({ db, profile, doc, action, audit: (metadata) => audit(id, metadata) }), id);
}
