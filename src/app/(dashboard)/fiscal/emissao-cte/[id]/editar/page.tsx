import { Download, RefreshCw, Send } from "lucide-react";
import { notFound } from "next/navigation";
import { CteForm, type CteFormValue } from "@/components/transport/cte-form";
import { PageHeader } from "@/components/layout/page-header";
import { inferTaxRegimeCode } from "@/domains/fiscal/ibs-cbs";
import { isCteWritable } from "@/lib/transport/cte-record";
import { getTransportContext } from "@/lib/transport/server";

type Relation<T> = T | T[] | null;
const first = <T,>(value: Relation<T>) => Array.isArray(value) ? value[0] : value;
const states: Record<string, string> = { rascunho: "Rascunho", validado: "Validado localmente", enfileirado: "Aguardando confirmacao", autorizado: "Autorizado", rejeitado: "Rejeitado", cancelado: "Cancelado" };
const feedback: Record<string, ["success" | "error", string]> = {
  prepared: ["success", "Rascunho preparado."], updated: ["success", "Conferencia salva."], validated: ["success", "Validacao local concluida."],
  authorized: ["success", "CT-e autorizado na homologacao da SEFAZ-MG."], validation: ["error", "Revise os campos indicados abaixo."],
  rejected: ["error", "A SEFAZ-MG rejeitou o CT-e."], pending: ["error", "A autorizacao ainda nao foi confirmada. Consulte a situacao pela chave."],
  certificate: ["error", "Cadastre ou atualize o certificado A1 ativo desta empresa."], sign_error: ["error", "Nao foi possivel montar ou assinar o CT-e com o certificado cadastrado."],
  revalidate: ["error", "Valide novamente o CT-e. Os dados da empresa, viagem ou clientes podem ter mudado."], wait: ["error", "Aguarde alguns segundos antes de consultar de novo."],
  locked: ["error", "O CT-e mudou de situacao e esta acao nao esta disponivel."], invalid: ["error", "Revise os valores e os campos fiscais."],
  disabled: ["error", "A transmissao em homologacao ainda nao foi habilitada neste ambiente do ERP."],
  trip_already_sent: ["error", "Ja existe um CT-e transmitido para esta viagem. Confira o documento na fila fiscal."], error: ["error", "Nao foi possivel concluir a operacao."]
};

export default async function EditCtePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ status?: string }> }) {
  const [{ id }, query, context] = await Promise.all([params, searchParams, getTransportContext("cte")]);
  if (!context.ok) notFound();
  const { supabase, profile } = context;
  const [{ data }, { data: company }, { data: edit }, { data: send }] = await Promise.all([
    supabase.from("cte_documents").select("id,series,document_number,operation_nature,cfop,freight_value,amount_receivable,tax_data,status,environment,service_type,issue_state,rejection_message,access_key,protocol,response_payload,clients!cte_documents_client_fk(legal_name),transport_trips!cte_documents_trip_fk(id,trip_number,cargo_description,origin_city,origin_state,destination_city,destination_state)").eq("company_id", profile.company_id).eq("id", id).maybeSingle(),
    supabase.from("companies").select("fiscal_settings").eq("id", profile.company_id).maybeSingle(),
    supabase.rpc("app_has_permission", { permission_module: "fiscal.cte", permission_action: "editar" }),
    supabase.rpc("app_has_permission", { permission_module: "fiscal.cte", permission_action: "emitir" })
  ]);
  if (!data) notFound();
  const trip = first(data.transport_trips);
  const client = first(data.clients);
  const crt = inferTaxRegimeCode(company?.fiscal_settings);
  const message = query?.status ? feedback[query.status] : null;
  const pilot = data.environment === "homologacao" && data.issue_state === "MG" && data.service_type === "normal";
  const enabled = process.env.CTE_MG_HOMOLOGATION === "true";
  const pending = data.status === "enfileirado";
  const ready = data.status === "validado" && pilot;
  const authorized = data.status === "autorizado" && pilot && data.protocol;
  const mayEdit = edit === true && pilot && isCteWritable(data.status);
  const download = `/api/fiscal/cte/${id}/download`;

  return <>
    <PageHeader area="Fiscal / CT-e" title={data.document_number ? `CT-e ${data.document_number}` : `CT-e da viagem #${trip?.trip_number || "-"}`} description={pilot ? "Rodoviario normal · Homologacao SEFAZ-MG" : data.environment} action={<a className="ghost-button button-link" href="/fiscal/emissao-cte">Voltar para a fila</a>} />
    {message ? <div className={message[0] === "success" ? "form-success" : "form-error"}>{message[1]}</div> : null}
    <section className="form-panel">
      <div className="support-detail-grid">
        <div><span className="muted">Tomador</span><strong>{client?.legal_name || "-"}</strong></div>
        <div><span className="muted">Rota</span><strong>{trip ? `${trip.origin_city}/${trip.origin_state} → ${trip.destination_city}/${trip.destination_state}` : "-"}</strong></div>
        <div><span className="muted">Carga</span><strong>{trip?.cargo_description || "-"}</strong></div>
        <div><span className="muted">Situacao</span><strong>{states[data.status] || data.status}</strong></div>
      </div>
      {data.access_key ? <p style={{ overflowWrap: "anywhere" }}>Chave: {data.access_key}</p> : null}
      {data.protocol ? <p>Protocolo: {data.protocol}</p> : null}
      {data.rejection_message ? <ul className="form-error">{String(data.rejection_message).split("\n").map((reason) => <li key={reason}>{reason}</li>)}</ul> : null}
      {authorized ? <div className="row-actions">
        <a className="primary-button button-link" href={`${download}?format=pdf`}><Download size={16} /> DACTE</a>
        <a className="ghost-button button-link" href={`${download}?format=xml`}><Download size={16} /> XML autorizado</a>
      </div> : null}
      {send === true && pilot && (ready || pending) ? enabled ? <form className="row-actions" action="/api/fiscal/cte" method="post">
        <input type="hidden" name="cteId" value={id} />
        <button className="primary-button" name="action" value={ready ? "send" : "consult"} type="submit">{ready ? <Send size={16} /> : <RefreshCw size={16} />} {ready ? "Transmitir em homologacao" : "Consultar SEFAZ"}</button>
        {pending && data.response_payload?.consultedNotFound === true ? <button className="ghost-button" name="action" value="retry" type="submit">Reenviar mesmo XML</button> : null}
      </form> : <p className="muted">Transmissao em homologacao desabilitada neste ambiente.</p> : null}
    </section>
    {mayEdit ? <section className="form-panel page-form-panel">
      <h2>Conferencia fiscal</h2>
      <CteForm document={data as CteFormValue} crt={crt} />
    </section> : null}
  </>;
}
