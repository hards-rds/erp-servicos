import { randomUUID } from "node:crypto";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { DriverAccess } from "@/lib/transport/driver-access";
import { readDriverTrip } from "@/lib/transport/driver-access";
import { readDriverTripCte } from "@/lib/transport/driver-cte";
import { driverNfeLookupEnvironment } from "@/lib/transport/nfe-lookup-config";
import { DriverTripForm, type TripInitial } from "./driver-trip-form";
import styles from "../motorista.module.css";

const localTime = (date: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date).replace(" ", "T");

export async function DriverTripEditor({ access, id }: { access: DriverAccess; id?: string }) {
  const { db, companyId } = access;
  const trip = id ? await readDriverTrip(access, id) : null;
  if (id && !trip) notFound();
  if (trip) {
    const doc = await readDriverTripCte(access, trip.id);
    if (!["planejada", "carregamento"].includes(trip.status) || (doc && ["autorizado", "enfileirado"].includes(doc.status))) notFound();
  }
  const [{ data: clients, error: clientError }, { data: vehicles, error: vehicleError }, { data: reference, error: referenceError }] = await Promise.all([
    db.from("clients").select("id,legal_name,city:address->>city,city_code:address->>cityCode,state:address->>state").match({ company_id: companyId, status: "ativo" }).order("legal_name"),
    db.from("transport_vehicles").select("id,plate,model").match({ company_id: companyId, status: "ativo" }).neq("vehicle_kind", "reboque").order("plate"),
    id ? db.from("transport_trip_documents").select("access_key").match({ company_id: companyId, trip_id: id, document_type: "nfe" }).limit(1).maybeSingle() : Promise.resolve({ data: null, error: null })
  ]);
  const initial: TripInitial = {
    id: trip?.id || randomUUID(), senderId: trip?.sender_client_id || "", recipientId: trip?.recipient_client_id || "", vehicleId: trip?.vehicle_id || "", payerRole: trip?.payer_role || "remetente", key: reference?.access_key || "",
    originCity: trip?.origin_city || "", destinationCity: trip?.destination_city || "", destinationCode: trip?.destination_city_code || "", destinationState: trip?.destination_state || "MG",
    cargo: trip?.cargo_description || "", cargoValue: String(trip?.cargo_value ?? ""), weight: String(trip?.gross_weight_kg ?? ""), freight: String(trip?.freight_value ?? ""), departure: localTime(trip ? new Date(trip.scheduled_departure_at) : new Date())
  };
  const ready = !clientError && !vehicleError && !referenceError && clients?.length && vehicles?.length;
  return <>
    <header className={styles.header}><Link href={id ? `/motorista/viagens/${id}` : "/motorista"} className="ghost-button button-link"><ArrowLeft size={18} /> Voltar</Link><span className="badge neutral">Homologacao</span></header>
    <div className={styles.titleRow}><h1>{trip ? "Editar viagem" : "Nova viagem"}</h1></div>
    {ready ? <DriverTripForm initial={initial} clients={clients} vehicles={vehicles} nfeLookupEnabled={driverNfeLookupEnvironment(companyId) !== null} /> : <p className="form-error">{clientError || vehicleError || referenceError ? "Nao foi possivel carregar os cadastros da empresa." : "O escritorio precisa cadastrar os clientes e um veiculo ativo antes da viagem."}</p>}
  </>;
}
