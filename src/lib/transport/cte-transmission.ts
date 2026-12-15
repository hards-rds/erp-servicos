import "server-only";

import { isDeepStrictEqual } from "node:util";
import { buildCteMg } from "@/domains/transport/cte-mg";
import { loadRuntimeCertificate } from "@/lib/certificates/runtime-certificate";
import { callCteMg, readCteResponse, signCte } from "@/lib/integrations/cte-sefaz-mg";
import type { createServiceClient } from "@/lib/supabase/server";
import { enqueueCteEmail } from "@/lib/transport/cte-email";
import { loadCteCompany, loadCteInput } from "@/lib/transport/cte-record";

export type CteTransmissionAction = "send" | "consult" | "retry";
type Db = ReturnType<typeof createServiceClient>;

export async function transmitStoredCte(input: {
  db: Db;
  profile: { company_id: string; id: string | null };
  doc: { id: string; trip_id: string; environment: string; modal: string; issue_state: string; service_type: string; status: string; updated_at: string; series: number; document_number: number | null; access_key: string | null; request_payload?: { validatedInput?: unknown; signedXml?: string; sentAt?: string } | null; response_payload?: { consultedNotFound?: boolean } | null };
  action: CteTransmissionAction;
  audit: (metadata: Record<string, unknown>) => Promise<void>;
}) {
  const { db, profile, doc, action, audit } = input;
  const id = doc.id;
  const docs = () => db.from("cte_documents");
  const byVersion = () => ({ id, company_id: profile.company_id, status: doc.status, updated_at: doc.updated_at });
  const updated = () => ({ updated_at: new Date().toISOString(), updated_by: profile.id });

  if (process.env.CTE_MG_HOMOLOGATION !== "true") return "disabled";
  if (doc.environment !== "homologacao" || doc.issue_state !== "MG" || doc.modal !== "rodoviario" || doc.service_type !== "normal") return "locked";
  const certificate = (await loadRuntimeCertificate(profile.company_id, "cte")).certificate;
  if (!certificate) return "certificate";

  let key: string;
  let signedXml: string;
  let attemptedAt = doc.updated_at;
  if (action === "send") {
    if (doc.status !== "validado" || !doc.request_payload?.validatedInput) return "revalidate";
    const company = await loadCteCompany(db, profile.company_id);
    if (!company) return "error";
    const { input } = await loadCteInput(db, profile.company_id, doc, company);
    if (!input || !isDeepStrictEqual(doc.request_payload.validatedInput, input)) return "revalidate";

    let reserved: { key: string; xml: string; time: string } | undefined;
    for (let attempt = 0; attempt < 5 && !reserved; attempt++) {
      const { data: previous, error: previousError } = await docs().select("document_number").eq("company_id", profile.company_id).eq("series", doc.series).not("document_number", "is", null).order("document_number", { ascending: false }).limit(1).maybeSingle();
      if (previousError) return "error";
      const documentNumber = Number(doc.document_number ?? Number(previous?.document_number ?? 0) + 1);
      let built: ReturnType<typeof buildCteMg>;
      let xml: string;
      try {
        built = buildCteMg(input, documentNumber);
        xml = signCte(built.xml, certificate);
      } catch {
        return "sign_error";
      }
      const stamp = updated();
      const { data: claimed, error } = await docs().update({ ...stamp, status: "enfileirado", document_number: documentNumber, access_key: built.key, issued_at: built.issued, rejection_message: null, request_payload: { signedXml: xml, sentAt: stamp.updated_at }, response_payload: null, sender_data: input.sender, recipient_data: input.recipient, payer_data: input.payer, cargo_data: input.cargo }).match(byVersion()).select("id").maybeSingle();
      if (error?.code === "23505" && error.message.includes("series_document_number")) continue;
      if (error?.code === "23505") return "trip_already_sent";
      if (error) return "error";
      if (!claimed) return "locked";
      reserved = { key: built.key, xml, time: stamp.updated_at };
    }
    if (!reserved) return "locked";
    ({ key, xml: signedXml, time: attemptedAt } = reserved);
  } else {
    if (doc.status !== "enfileirado" || !doc.access_key || !doc.request_payload?.signedXml) return "locked";
    if (Date.now() - Date.parse(doc.request_payload.sentAt || "") < 25_000) return "wait";
    key = doc.access_key;
    signedXml = doc.request_payload.signedXml;
    if (action === "retry") {
      if (doc.response_payload?.consultedNotFound !== true) return "wait";
      const stamp = updated();
      const { data: claimed, error } = await docs().update({ ...stamp, request_payload: { ...doc.request_payload, sentAt: stamp.updated_at }, response_payload: null, rejection_message: null }).match(byVersion()).select("id").maybeSingle();
      if (error || !claimed) return "locked";
      attemptedAt = stamp.updated_at;
    }
  }

  const operation = action === "consult" ? "consult" : "send";
  const pending = () => docs().update({ ...updated(), rejection_message: "Sem retorno conclusivo. Consulte a situacao na SEFAZ antes de tentar novamente.", response_payload: null }).match({ id, company_id: profile.company_id, status: "enfileirado", access_key: key, updated_at: attemptedAt });
  let result: ReturnType<typeof readCteResponse>;
  try {
    result = readCteResponse(operation, await callCteMg(operation, operation === "send" ? signedXml : key, certificate), key, signedXml);
  } catch {
    await pending();
    await audit({ outcome: "pending" });
    return "pending";
  }

  const outcome = result.status === "authorized"
    ? { status: "autorizado", protocol: result.protocol, authorized_xml: result.authorizedXml, rejection_message: null }
    : { status: result.status === "rejected" ? "rejeitado" : "enfileirado", rejection_message: `${result.code} - ${result.reason}` };
  const { data: saved, error } = await docs().update({ ...updated(), ...outcome, response_payload: { code: result.code, reason: result.reason, consultedNotFound: operation === "consult" && result.code === "217" } }).match({ id, company_id: profile.company_id, status: "enfileirado", access_key: key, updated_at: attemptedAt }).select("id").maybeSingle();
  if (error || !saved) return "pending";
  await audit({ outcome: result.status, code: result.code });
  if (result.status === "authorized") {
    try { await enqueueCteEmail(db, profile.company_id, id); }
    catch { console.error("cte_email_queue_failed", { cteId: id }); }
  }
  return result.status;
}
