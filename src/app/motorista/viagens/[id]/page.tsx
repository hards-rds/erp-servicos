import { ArrowLeft, Download, Pencil } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DriverActionButton } from "@/components/transport/driver-action-button";
import { cteMailMayRetry } from "@/domains/transport/cte-email";
import { mdfePilotEnabled } from "@/domains/transport/mdfe-mg";
import { getTransportDriverContext, readDriverTrip } from "@/lib/transport/driver-access";
import { readDriverTripCte } from "@/lib/transport/driver-cte";
import { readDriverMdfe } from "@/lib/transport/driver-mdfe";
import { DriverMdfeSection } from "./driver-mdfe-section";
import styles from "../../motorista.module.css";

const statusLabel: Record<string, string> = { autorizado: "Autorizado", rejeitado: "Rejeitado", enfileirado: "Aguardando SEFAZ", validado: "Pronto para emitir", rascunho: "Nao emitido" };
const messages: Record<string, string> = {
  defaults: "O escritorio precisa configurar a serie, o CFOP e a tributacao para esta rota.", disabled: "A emissao em homologacao esta desabilitada.",
  certificate: "A empresa precisa cadastrar um certificado A1 ativo.", validation: "Confira as pendencias para emitir.", pending: "A SEFAZ ainda nao confirmou a autorizacao.",
  rejected: "A SEFAZ rejeitou este CT-e.", error: "Nao foi possivel concluir a operacao.", locked: "A acao nao esta disponivel para este CT-e.", wait: "Aguarde alguns segundos antes de consultar novamente.",
  sign_error: "Nao foi possivel assinar o CT-e. Avise o escritorio.", revalidate: "Os dados fiscais mudaram. Tente emitir novamente.", trip_already_sent: "Ja existe um CT-e transmitido para esta viagem.",
  email_queued: "Envio interno solicitado.", authorized: "CT-e autorizado em homologacao."
};
const emailStatus: Record<string, string> = { enviado: "Enviado ao endereco interno", enviando: "Envio em andamento", pendente: "Aguardando envio", erro: "Falha no envio", incerto: "Envio nao confirmado" };

export default async function DriverTripPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ status?: string; mdfe?: string }> }) {
  const [access, { id }, query] = await Promise.all([getTransportDriverContext(), params, searchParams]);
  if (!access.ok) redirect("/motorista");
  const trip = await readDriverTrip(access, id);
  if (!trip) notFound();
  const cte = await readDriverTripCte(access, id);
  const authorized = cte?.status === "autorizado";
  const pending = cte?.status === "enfileirado";
  const editable = ["planejada", "carregamento"].includes(trip.status) && !authorized && !pending;
  const mdfeEnabled = mdfePilotEnabled(access.companyId);
  const [{ data: vehicle }, { data: payer }, { data: ref }, { data: mail }, mdfe] = await Promise.all([
    access.db.from("transport_vehicles").select("plate").match({ company_id: access.companyId, id: trip.vehicle_id }).maybeSingle(),
    access.db.from("clients").select("legal_name").match({ company_id: access.companyId, id: trip.client_id }).maybeSingle(),
    access.db.from("transport_trip_documents").select("access_key").match({ company_id: access.companyId, trip_id: id, document_type: "nfe" }).limit(1).maybeSingle(),
    authorized ? access.db.from("cte_homologation_emails").select("status,error_message,updated_at").match({ company_id: access.companyId, cte_id: cte.id }).maybeSingle() : Promise.resolve({ data: null }),
    mdfeEnabled ? readDriverMdfe(access, id).then((doc) => ({ doc, unavailable: false })).catch(() => ({ doc: null, unavailable: true })) : null
  ]);
  const emailEnabled = process.env.CTE_HOMOLOGATION_EMAIL_ENABLED === "true";
  const mailStale = mail?.status === "enviando" && Date.now() - Date.parse(mail.updated_at) > 300_000;
  const message = query.status ? messages[query.status] : null;
  const download = `/api/motorista/cte/${id}/download`;
  return <>
    <header className={styles.header}><Link href="/motorista" className="ghost-button button-link"><ArrowLeft size={18} /> Minhas viagens</Link><span className="badge neutral">Homologacao</span></header>
    <div className={styles.titleRow}><div><h1>Viagem #{trip.trip_number}</h1><span>{trip.origin_city}/{trip.origin_state} → {trip.destination_city}/{trip.destination_state}</span></div>
      {editable ? <Link className="ghost-button button-link" href={`/motorista/viagens/${id}/editar`}><Pencil size={16} /> Editar</Link> : null}
    </div>
    <div className={styles.flags}>
      {message ? <p role="status" className={["email_queued", "authorized"].includes(query.status || "") ? "form-success" : "form-error"}>{message}</p> : null}
      {cte?.rejection_message ? <p className="form-error" style={{ whiteSpace: "pre-line" }}>{cte.rejection_message}</p> : null}
    </div>
    <fieldset className={styles.step}><legend>CT-e</legend>
      <span className={`badge ${authorized ? "success" : pending ? "warning" : "neutral"}`}>{statusLabel[cte?.status || "rascunho"]}</span>
      {authorized ? <><p>CT-e {cte.document_number} · Protocolo {cte.protocol}</p><div className={styles.actions}>
        <a role="button" className="primary-button button-link" href={`${download}?format=pdf`}><Download size={18} /> Baixar DACTE</a>
        <a role="button" className="ghost-button button-link" href={`${download}?format=xml`}><Download size={18} /> Baixar XML</a>
      </div></> : editable || pending ? <form className={styles.actions} action="/api/motorista/cte" method="post">
        <input type="hidden" name="tripId" value={id} />
        <DriverActionButton action={pending ? "consult" : "send"} label={pending ? "Consultar SEFAZ" : "Emitir em homologacao"} />
        {pending && cte.response_payload?.consultedNotFound === true ? <DriverActionButton action="retry" label="Reenviar mesmo XML" secondary /> : null}
      </form> : null}
    </fieldset>
    {mdfe ? <DriverMdfeSection tripId={id} tripStatus={trip.status} hasTrailer={Boolean(trip.trailer_id)} destination={`${trip.destination_city}/${trip.destination_state}`} cte={cte} outcome={query.mdfe} {...mdfe} /> : null}
    {authorized ? <fieldset className={styles.step}><legend>E-mail interno</legend>
      <p>{mailStale ? "Envio nao confirmado; confira a caixa interna." : mail ? emailStatus[mail.status] : emailEnabled ? "Aguardando envio" : "Envio nao habilitado"}</p>
      {mail?.error_message ? <p className="muted">{mail.error_message}</p> : null}
      {emailEnabled && (!mail || cteMailMayRetry(mail.status)) ? <form className={styles.actions} action="/api/motorista/cte" method="post"><input type="hidden" name="tripId" value={id} /><DriverActionButton action="email" label="Tentar envio interno" secondary /></form> : null}
    </fieldset> : null}
    <fieldset className={styles.step}><legend>Conferencia</legend>
      <div className={styles.grid}><div><span className="muted">Tomador</span><br /><strong>{payer?.legal_name || "-"}</strong></div><div><span className="muted">Veiculo</span><br /><strong>{vehicle?.plate || "-"}</strong></div>
        <div><span className="muted">Carga</span><br /><strong>{trip.cargo_description}</strong></div><div><span className="muted">Frete</span><br /><strong>{Number(trip.freight_value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</strong></div>
        <div className={styles.wide}><span className="muted">Chave da NF-e</span><br /><strong className={styles.key}>{ref?.access_key || "-"}</strong></div>
      </div>
    </fieldset>
  </>;
}
