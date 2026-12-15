import { calculateCteIbsCbs } from "../fiscal/ibs-cbs.ts";
import { isValidState } from "./validation.ts";
import { normalizeNfeKey } from "./nfe-key.ts";
import { findMgMunicipality } from "./municipalities-mg.ts";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const field = (form: FormData, name: string) => String(form.get(name) || "").trim();

function mobileDecimal(value: string) {
  const normalized = value.includes(",") ? value.replace(/\./g, "").replace(",", ".") : value;
  return /^\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : null;
}

export function readMobileTripForm(form: FormData) {
  const id = field(form, "tripId");
  const sender = field(form, "senderClientId");
  const recipient = field(form, "recipientClientId");
  const vehicle = field(form, "vehicleId");
  const payerRole = field(form, "payerRole");
  const key = normalizeNfeKey(field(form, "accessKey"));
  const origin = findMgMunicipality(field(form, "originCity"));
  const destinationCity = field(form, "destinationCity");
  const destinationCode = field(form, "destinationCityCode");
  const destinationState = field(form, "destinationState").toUpperCase();
  const cargo = field(form, "cargoDescription");
  const [freight, weight, cargoValue] = ["freightValue", "grossWeightKg", "cargoValue"].map((name) => mobileDecimal(field(form, name)));
  const departure = field(form, "scheduledDepartureAt");
  if (![id, sender, recipient, vehicle].every((value) => uuid.test(value)) || !["remetente", "destinatario"].includes(payerRole)) return { error: "Selecione veiculo, remetente, destinatario e quem paga o frete." };
  if (!key) return { error: "Informe uma chave valida de NF-e, com 44 digitos." };
  if (!origin || origin.code !== field(form, "originCityCode")) return { error: "Selecione um municipio de Minas Gerais no campo de origem." };
  if (destinationCity.length < 2 || destinationCity.length > 60 || !/^\d{7}$/.test(destinationCode) || !isValidState(destinationState)) return { error: "Confira a cidade, a UF e o codigo IBGE do destino." };
  if (!cargo || cargo.length > 60 || [freight, weight, cargoValue].some((value) => value === null || value <= 0 || value >= 1e11)) return { error: "Informe carga, peso, valor da carga e frete maiores que zero." };
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(departure) || !Number.isFinite(Date.parse(`${departure}:00-03:00`))) return { error: "Confira a data e a hora de saida." };
  return { id, trip: { sender_client_id: sender, recipient_client_id: recipient, vehicle_id: vehicle, payer_role: payerRole,
    access_key: key, origin_city: origin.name, origin_city_code: origin.code, destination_city: destinationCity, destination_city_code: destinationCode, destination_state: destinationState,
    cargo_description: cargo, gross_weight_kg: weight, cargo_value: cargoValue, freight_value: freight, scheduled_departure_at: `${departure}:00-03:00` } };
}

export function mobileCteDefaults(settings: Record<string, unknown>, crt: string, state: string, freight: number) {
  const defaults = settings.cteDriverDefaults as Record<string, unknown> | undefined;
  const series = Number(defaults?.series);
  const cfop = String(defaults?.[state === "MG" ? "cfopMg" : "cfopInterstate"] || "");
  const prefix = state === "MG" ? "5" : "6";
  if (!Number.isInteger(series) || series < 1 || series > 889 || !new RegExp(`^${prefix}35[1-7]$`).test(cfop)) return null;
  if (crt === "1") return { series, cfop, tax_data: { taxRegimeCode: crt, cst: "", baseAmount: 0, rate: 0, amount: 0 } };
  const rate = Number(defaults?.[state === "MG" ? "icmsMg" : "icmsInterstate"]);
  if (crt !== "3" || defaults?.integralBase !== true || !Number.isFinite(rate) || rate <= 0 || rate > 100) return null;
  const ibsCbs = calculateCteIbsCbs({ ibsCbsCst: "000", ibsCbsTaxClass: "000001", baseAmount: freight, ibsStateRate: Number(settings.ibsStateRate), ibsMunicipalRate: Number(settings.ibsMunicipalRate), cbsRate: Number(settings.cbsRate) });
  if (["ibsStateRate", "ibsMunicipalRate", "cbsRate"].some((name) => settings[name] === undefined || !Number.isFinite(Number(settings[name])))) return null;
  return { series, cfop, tax_data: { taxRegimeCode: crt, cst: "00", baseAmount: freight, rate, amount: Math.round(freight * rate) / 100, ibsCbs } };
}
