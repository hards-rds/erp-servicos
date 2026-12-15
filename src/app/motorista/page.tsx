import { ChevronRight, LogOut, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTransportDriverContext } from "@/lib/transport/driver-access";
import styles from "./motorista.module.css";

export default async function DriverHome() {
  const access = await getTransportDriverContext();
  if (!access.ok && access.reason === "unauthorized") redirect("/motorista/entrar");
  if (!access.ok) return <><h1>Acesso do motorista</h1><p className="form-error">Acesso indisponivel. Procure o administrador da transportadora.</p><form action="/api/auth/logout?portal=motorista" method="post"><button className="ghost-button" type="submit"><LogOut size={18} /> Sair</button></form></>;
  const { data: trips, error } = await access.db.from("transport_trips").select("id,trip_number,origin_city,destination_city,scheduled_departure_at").match({ company_id: access.companyId, driver_id: access.driverId }).order("created_at", { ascending: false }).limit(35);
  return <>
    <header className={styles.header}><strong>Motorista</strong><form action="/api/auth/logout?portal=motorista" method="post"><button className="ghost-button" type="submit" title="Sair"><LogOut size={18} /> Sair</button></form></header>
    <div className={styles.titleRow}><div><h1>Minhas viagens</h1><span className="muted">{access.name}</span></div><Link role="button" className="primary-button button-link" href="/motorista/viagens/nova"><Plus size={18} /> Nova viagem</Link></div>
    {error ? <p className="form-error">Nao foi possivel carregar as viagens.</p> : null}
    {trips?.length ? <ul className={styles.list}>{trips.map((trip) => <li key={trip.id}><Link href={`/motorista/viagens/${trip.id}`}><span><strong>#{trip.trip_number} · {trip.origin_city} → {trip.destination_city}</strong><br /><small className="muted">{new Date(trip.scheduled_departure_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}</small></span><ChevronRight size={18} aria-hidden="true" /></Link></li>)}</ul> : !error ? <p className="muted">Nenhuma viagem cadastrada.</p> : null}
  </>;
}
