import "server-only";

import { buildMdfe, buildMdfeClosure, mdfeFields, mdfeNamespace, mdfePilotEnabled, validateMdfe, type MdfeFields, type MdfeInput } from "@/domains/transport/mdfe-mg";
import { readMdfeCteSource } from "@/domains/transport/mdfe-cte-source";
import { loadRuntimeCertificate } from "@/lib/certificates/runtime-certificate";
import { writeCompanyAudit } from "@/lib/auth/api-access";
import { cteChild, cteValue, parseCteXml } from "@/lib/integrations/cte-sefaz-mg";
import { callMdfeSvrs, mdfeResultState, parseMdfeReply, signMdfe, type MdfeOperation } from "@/lib/integrations/mdfe-svrs";
import { onlyDigits } from "@/lib/validations/br-documents";
import type { DriverAccess, readDriverTrip } from "@/lib/transport/driver-access";

type Trip = NonNullable<Awaited<ReturnType<typeof readDriverTrip>>>;
type Status = "rascunho" | "enviando" | "rejeitado" | "autorizado" | "encerrando" | "encerrado" | "cancelado";
type MdfeRow = {
  trip_id: string; cte_id: string; document_number: number; status: Status; access_key: string | null;
  signed_xml: string | null; authorized_xml: string | null; protocol: string | null;
  closure_request_xml: string | null; closure_xml: string | null; closure_protocol: string | null;
  lock_until: string; revision: number; last_message: string | null; retry_allowed: boolean; form_data: Partial<MdfeFields>;
};
export const mdfeActions = ["issue", "close", "consult", "retry"] as const;
export type DriverMdfeAction = typeof mdfeActions[number];

const scope = (access: DriverAccess, tripId: string) => ({ company_id: access.companyId, trip_id: tripId, environment: "homologacao" });
export async function readDriverMdfe(access: DriverAccess, tripId: string) {
  if (!mdfePilotEnabled(access.companyId)) return null;
  const { data, error } = await access.db.from("mdfe_pilot_documents").select("*").match(scope(access, tripId)).maybeSingle();
  if (error) throw error;
  return data as MdfeRow | null;
}

async function update(access: DriverAccess, doc: MdfeRow, patch: Partial<MdfeRow>) {
  const { data, error } = await access.db.from("mdfe_pilot_documents").update({ ...patch, revision: doc.revision + 1 })
    .match({ ...scope(access, doc.trip_id), revision: doc.revision }).select("*").maybeSingle();
  if (error) throw error;
  return data as MdfeRow | null;
}

async function mdfeInput(access: DriverAccess, trip: Trip, cte: { authorized_xml: string; access_key: string; protocol: string }, fields: MdfeFields) {
  const source = readMdfeCteSource(cte.authorized_xml, cte.access_key, cte.protocol);
  const [{ data: fleet, error: fleetError }, { data: driver, error: driverError }] = await Promise.all([
    access.db.from("transport_vehicles").select("id,plate,renavam,registry_state,tare_kg,capacity_kg,ownership,vehicle_kind").match({ company_id: access.companyId, status: "ativo" }).in("id", trip.trailer_id ? [trip.vehicle_id, trip.trailer_id] : [trip.vehicle_id]),
    access.db.from("transport_drivers").select("full_name,document").match({ company_id: access.companyId, id: access.driverId, status: "ativo" }).maybeSingle()
  ]);
  if (fleetError || driverError || !driver || !fleet) return { message: "Não foi possível conferir a frota e o motorista." };
  const tracao = fleet.find((v) => v.id === trip.vehicle_id);
  const reboque = fleet.find((v) => v.id === trip.trailer_id);
  if (!tracao || tracao.ownership !== "proprio" || tracao.vehicle_kind === "reboque" || (trip.trailer_id && (!reboque || reboque.ownership !== "proprio" || reboque.vehicle_kind !== "reboque"))) return { message: "O piloto exige veículo ativo da frota própria e, quando usado, reboque próprio e ativo." };
  const vehicle = (v: typeof tracao) => ({ plate: v.plate.toUpperCase().replace(/[-\s]/g, ""), renavam: onlyDigits(v.renavam || ""), uf: v.registry_state, tare: Number(v.tare_kg), capacity: v.capacity_kg === null ? null : Number(v.capacity_kg) });
  const input: MdfeInput = { ...source, fields, vehicle: vehicle(tracao), trailer: reboque ? vehicle(reboque) : undefined, driver: { name: driver.full_name, cpf: onlyDigits(driver.document) } };
  return { input };
}

export async function operateDriverMdfe(access: DriverAccess, trip: Trip, action: DriverMdfeAction, form: FormData) {
  if (!mdfePilotEnabled(access.companyId)) return "disabled";
  let doc = await readDriverMdfe(access, trip.id);
  if (doc && Date.parse(doc.lock_until) > Date.now()) return "wait";
  const allowIssue = ["planejada", "carregamento"].includes(trip.status) && (!doc || ["rascunho", "rejeitado"].includes(doc.status));
  if (action === "issue" ? !allowIssue : !doc || (action === "close" ? doc.status !== "autorizado" || form.get("unloaded") !== "yes" : !["enviando", "encerrando"].includes(doc.status) || (action === "retry" && !doc.retry_allowed))) return "locked";
  const certificate = (await loadRuntimeCertificate(access.companyId, "mdfe")).certificate;
  if (!certificate) return "certificate";

  let patch: Partial<MdfeRow> = {};
  let operation: MdfeOperation;
  if (action === "issue") {
    // One normal CT-e and one unloading point are supported in this pilot.
    const { data: ctes, error } = await access.db.from("cte_documents").select("id,authorized_xml,access_key,protocol").match({ company_id: access.companyId, trip_id: trip.id, status: "autorizado", environment: "homologacao", issue_state: "MG", modal: "rodoviario", service_type: "normal" }).limit(2);
    if (error || ctes?.length !== 1 || !ctes[0].authorized_xml || !ctes[0].access_key || !ctes[0].protocol) return "cte";
    const cte = ctes[0];
    if (!doc) {
      const insert = await access.db.from("mdfe_pilot_documents").upsert({ ...scope(access, trip.id), cte_id: cte.id }, { onConflict: "company_id,trip_id", ignoreDuplicates: true });
      if (insert.error) throw insert.error;
      doc = await readDriverMdfe(access, trip.id);
    }
    if (!doc || !["rascunho", "rejeitado"].includes(doc.status) || doc.cte_id !== cte.id) return "locked";
    const fields = Object.fromEntries(mdfeFields.map((field) => [field, String(form.get(field) || "").trim().slice(0, 200)])) as MdfeFields;
    const loaded = await mdfeInput(access, trip, cte, fields);
    const issues = loaded.input ? validateMdfe(loaded.input) : [loaded.message];
    if (issues.length || !loaded.input) {
      await update(access, doc, { form_data: fields, last_message: issues.join("\n") });
      return "validation";
    }
    const built = buildMdfe(loaded.input, doc.document_number, new Date(), doc.access_key?.slice(35, 43));
    if (doc.access_key && doc.access_key !== built.key) return "number";
    patch = { status: "enviando", form_data: fields, access_key: built.key, signed_xml: signMdfe("send", built.xml, certificate) };
    operation = "send";
  } else if (!doc) {
    return "locked";
  } else if (action === "close") {
    if (!doc.access_key || !doc.protocol || !doc.signed_xml || trip.status === "cancelada") return "locked";
    const manifest = cteChild(parseCteXml(doc.signed_xml), "infMDFe", mdfeNamespace);
    const destination = cteValue(cteChild(cteChild(manifest, "infDoc", mdfeNamespace), "infMunDescarga", mdfeNamespace), "cMunDescarga", mdfeNamespace);
    patch = { status: "encerrando", closure_request_xml: signMdfe("close", buildMdfeClosure(doc.access_key, doc.protocol, destination), certificate) };
    operation = "close";
  } else {
    operation = action === "consult" ? "consult" : doc.status === "encerrando" ? "close" : "send";
  }

  // Persist the exact signed payload and claim the operation before calling SVRS.
  const claimed = await update(access, doc, { ...patch, retry_allowed: false, lock_until: new Date(Date.now() + 65_000).toISOString() });
  if (!claimed) return "wait";
  if (!claimed.access_key || !claimed.signed_xml || (operation === "close" && !claimed.closure_request_xml) || (claimed.status !== "enviando" && claimed.status !== "encerrando")) return "error";
  let result: Partial<MdfeRow>;
  let resultCode: string | undefined;
  try {
    const content = operation === "consult" ? claimed.access_key : operation === "send" ? claimed.signed_xml : claimed.closure_request_xml!;
    const reply = parseMdfeReply(operation, await callMdfeSvrs(operation, content, certificate), claimed.access_key, claimed.signed_xml, claimed.closure_request_xml);
    resultCode = reply.code;
    result = { ...mdfeResultState(operation, claimed.status, reply), last_message: `${reply.code} - ${reply.reason}` };
    if (reply.authorization) {
      result.protocol = reply.authorization.protocol;
      result.authorized_xml = reply.authorization.authorizedXml;
    }
    if (reply.closure) Object.assign(result, { closure_xml: reply.closure.xml, closure_protocol: reply.closure.protocol });
    else if (reply.code === "132" && reply.authorization) result.last_message = "Encerramento informado pela SVRS, mas o protocolo ainda não foi localizado. Consulte novamente.";
  } catch {
    result = { last_message: "A SVRS não confirmou o resultado. Consulte a situação antes de tentar novamente." };
  }
  const saved = await update(access, claimed, { ...result, lock_until: new Date(Date.now() + 3_000).toISOString() });
  if (!saved) return "wait";
  await writeCompanyAudit({ companyId: access.companyId, entity: "mdfe_pilot", entityId: trip.id, action: `mobile_${action}`,
    metadata: { driverId: access.driverId, userId: access.userId, status: saved.status, number: saved.document_number, code: resultCode } });
  return "updated";
}
