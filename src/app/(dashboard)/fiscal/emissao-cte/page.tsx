import { BadgeCheck, Building2, Mail, Settings, UserRoundCog, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { getTransportContext } from "@/lib/transport/server";

const labels: Record<string, string> = { rascunho: "Rascunho", validado: "Validado", enfileirado: "Aguardando SEFAZ", autorizado: "Autorizado", rejeitado: "Rejeitado", cancelado: "Cancelado" };
const messages: Record<string, string> = {
  deleted: "Rascunho excluido.", locked: "CT-e com numeracao fiscal nao pode ser excluido.", trip_incomplete: "Confira tomador, remetente e destinatario na viagem.",
  wrong_segment: "Este modulo esta disponivel apenas para transportadoras.", forbidden: "Seu usuario nao possui permissao para esta acao.", error: "Nao foi possivel concluir a operacao."
};
const first = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] : value;

export default async function CtePage({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const [query, context] = await Promise.all([searchParams, getTransportContext("cte")]);
  const [{ data }, { data: canDelete }] = context.ok ? await Promise.all([
    context.supabase.from("cte_documents").select("id,document_number,series,environment,status,freight_value,clients!cte_documents_client_fk(legal_name),transport_trips!cte_documents_trip_fk(trip_number,origin_city,origin_state,destination_city,destination_state)").eq("company_id", context.profile.company_id).order("created_at", { ascending: false }),
    context.supabase.rpc("app_has_permission", { permission_module: "fiscal.cte", permission_action: "excluir" })
  ]) : [{ data: [] }, { data: false }];
  const message = query?.status ? messages[query.status] : null;
  const canManageSettings = context.ok && ["master", "system_admin"].includes(context.profile.role);

  return <>
    <PageHeader
      area="Fiscal"
      title="Emissão de CT-e"
      description="CT-e rodoviário · Homologação SEFAZ-MG"
      action={<div className="cte-header-actions">
        <a className="primary-button button-link" href="/transporte/viagens">Selecionar viagem</a>
        {canManageSettings ? <RowActionsMenu label="Administração da transportadora" icon={<Settings aria-hidden="true" size={18} />}>
          <a href="/configuracoes/gerais#emitente-cte"><Building2 aria-hidden="true" /> Dados do emitente</a>
          <a href="/configuracoes/certificado-digital"><BadgeCheck aria-hidden="true" /> Certificado digital</a>
          <a href="/configuracoes/emails"><Mail aria-hidden="true" /> E-mails</a>
          <a href="/configuracoes/usuarios"><Users aria-hidden="true" /> Usuários</a>
          <a href="/configuracoes/grupos-de-acesso"><UserRoundCog aria-hidden="true" /> Grupos de acesso</a>
        </RowActionsMenu> : null}
      </div>}
    />
    {message ? <div className={query?.status === "deleted" ? "form-success" : "form-error"}>{message}</div> : null}
    <section className="table-panel">
      <h2>Fila fiscal</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>CT-e / Viagem</th><th>Tomador</th><th>Rota</th><th>Frete</th><th>Situacao</th><th>Acoes</th></tr></thead>
        <tbody>{data?.length ? data.map((item) => {
          const trip = first(item.transport_trips);
          const client = first(item.clients);
          const detail = `/fiscal/emissao-cte/${item.id}/editar`;
          const showDelete = canDelete === true && !item.document_number && ["rascunho", "validado", "rejeitado"].includes(item.status);
          return <tr key={item.id}>
            <td><strong>{item.document_number ? `${item.document_number} / ${item.series}` : "-"}</strong><div className="muted">Viagem #{trip?.trip_number || "-"}</div></td>
            <td>{client?.legal_name || "-"}</td>
            <td>{trip ? `${trip.origin_city}/${trip.origin_state} → ${trip.destination_city}/${trip.destination_state}` : "-"}</td>
            <td>{Number(item.freight_value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
            <td><span className={`badge ${item.status === "autorizado" ? "success" : ["rejeitado", "enfileirado"].includes(item.status) ? "warning" : "neutral"}`}>{labels[item.status] || item.status}</span>{item.environment !== "homologacao" ? <div className="muted">{item.environment}</div> : null}</td>
            <td><RowActionsMenu label="Acoes do CT-e">
              <a className="ghost-button button-link compact-button" href={detail}>{item.status === "autorizado" ? "Ver documentos" : "Conferir"}</a>
              {showDelete ? <form action="/api/fiscal/cte" method="post"><input type="hidden" name="action" value="delete" /><input type="hidden" name="cteId" value={item.id} /><button className="danger-button compact-button" type="submit">Excluir rascunho</button></form> : null}
            </RowActionsMenu></td>
          </tr>;
        }) : <tr><td colSpan={6}>Nenhum CT-e preparado.</td></tr>}</tbody>
      </table></div>
    </section>
  </>;
}
