import "server-only";

import { inferTaxRegimeCode, type CteIbsCbsData } from "@/domains/fiscal/ibs-cbs";
import type { CteAddress, CteInput, CteParty } from "@/domains/transport/cte-mg";
import { onlyDigits } from "@/lib/validations/br-documents";
import type { createServiceClient } from "@/lib/supabase/server";

type Row = Record<string, unknown>;
type Db = ReturnType<typeof createServiceClient>;
const row = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const str = (value: unknown) => typeof value === "string" ? value.trim() : "";

function address(raw: unknown): CteAddress {
  const a = row(raw);
  return { street: str(a.street), number: str(a.number), complement: str(a.complement), district: str(a.district), city: str(a.city), cityCode: onlyDigits(str(a.cityCode)), state: str(a.state).toUpperCase(), zipCode: onlyDigits(str(a.zipCode)) };
}

function party(raw: unknown): CteParty {
  const p = row(raw);
  const ie = str(p.state_registration).toUpperCase().replace(/[.\s\-/]/g, "");
  return { name: str(p.legal_name), document: onlyDigits(str(p.document)), ie, address: address(p.address) };
}

export const cteWritableStatuses = ["rascunho", "validado", "rejeitado"];
export const isCteWritable = (status: string) => cteWritableStatuses.includes(status);

export async function loadCteCompany(db: Db, companyId: string) {
  const { data, error } = await db.from("companies").select("name,document,fiscal_settings").eq("id", companyId).maybeSingle();
  if (error || !data) return null;
  const fiscal = row(data.fiscal_settings);
  const configured = row(fiscal.cteIssuer);
  return {
    fiscal, crt: inferTaxRegimeCode(fiscal), rntrc: str(configured.rntrc),
    issuer: party({ legal_name: data.name, document: data.document, state_registration: configured.stateRegistration, address: { ...configured, cityCode: fiscal.cityCode } })
  };
}

export async function loadCteInput(db: Db, companyId: string, document: Row, company: NonNullable<Awaited<ReturnType<typeof loadCteCompany>>>) {
  const tripId = str(document.trip_id);
  const [{ data: trip, error: tripError }, { data: references, error: referenceError }] = await Promise.all([
    db.from("transport_trips").select("id,client_id,payer_role,sender_client_id,recipient_client_id,status,origin_city,origin_city_code,origin_state,destination_city,destination_city_code,destination_state,cargo_description,gross_weight_kg,cargo_value").eq("company_id", companyId).eq("id", tripId).maybeSingle(),
    db.from("transport_trip_documents").select("access_key").eq("company_id", companyId).eq("trip_id", tripId).eq("document_type", "nfe").order("access_key")
  ]);
  if (tripError || referenceError || !trip) return { errors: ["Nao foi possivel consultar a viagem e as NF-e vinculadas."] };
  if (trip.status === "cancelada") return { errors: ["A viagem foi cancelada."] };
  if (!trip.client_id || !trip.sender_client_id || !trip.recipient_client_id) return { errors: ["Informe tomador, remetente e destinatario na viagem."] };
  if (trip.payer_role === "remetente" && trip.client_id !== trip.sender_client_id || trip.payer_role === "destinatario" && trip.client_id !== trip.recipient_client_id) return { errors: ["O cadastro do tomador na viagem deve ser o do remetente ou destinatario selecionado."] };
  const { data: clients, error } = await db.from("clients").select("id,document,legal_name,state_registration,address").eq("company_id", companyId).in("id", [...new Set([trip.client_id, trip.sender_client_id, trip.recipient_client_id])]);
  if (error || !clients) return { errors: ["Nao foi possivel consultar os clientes da viagem."] };
  const byId = new Map(clients.map((item) => [item.id, item]));
  const tax = row(document.tax_data);
  const input: CteInput = {
    environment: str(document.environment), modal: str(document.modal), serviceType: str(document.service_type), series: Number(document.series), issueState: str(document.issue_state),
    cfop: str(document.cfop), nature: str(document.operation_nature), issuer: company.issuer, rntrc: company.rntrc,
    sender: party(byId.get(trip.sender_client_id)), recipient: party(byId.get(trip.recipient_client_id)), payer: party(byId.get(trip.client_id)), payerRole: trip.payer_role,
    origin: { city: str(trip.origin_city), cityCode: str(trip.origin_city_code), state: str(trip.origin_state) },
    destination: { city: str(trip.destination_city), cityCode: str(trip.destination_city_code), state: str(trip.destination_state) },
    freight: Number(document.freight_value), receivable: Number(document.amount_receivable),
    cargo: { description: str(trip.cargo_description), weightKg: Number(trip.gross_weight_kg), value: Number(trip.cargo_value) },
    nfeKeys: (references || []).map((reference) => str(reference.access_key)),
    tax: { crt: company.crt, cst: str(tax.cst), base: Number(tax.baseAmount), rate: Number(tax.rate), amount: Number(tax.amount), ibsCbs: row(tax.ibsCbs) as Partial<CteIbsCbsData> }
  };
  return { input, clientId: trip.client_id };
}
