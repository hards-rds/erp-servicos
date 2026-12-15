import { PageHeader } from "@/components/layout/page-header";
import { MetricCard } from "@/components/ui/metric-card";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { getTransportContext } from "@/lib/transport/server";
type Relation<T> = T | T[] | null;
const first = <T,>(value: Relation<T>) => Array.isArray(value) ? value[0] : value;

type Trip = {
  id: string;
  trip_number: number;
  sender_client_id: string | null;
  recipient_client_id: string | null;
  status: string;
  cargo_description: string;
  freight_value: number | string;
  origin_city: string;
  origin_state: string;
  destination_city: string;
  destination_state: string;
  scheduled_departure_at: string;
  clients: Relation<{ legal_name: string }>;
  vehicle: Relation<{ plate: string }>;
  driver: Relation<{ full_name: string }>;
  cte_documents: Array<{ id: string; status: string }> | null;
};

const messages: Record<string, { kind: "success" | "error"; text: string }> = {
  created: { kind: "success", text: "Viagem cadastrada." },
  updated: { kind: "success", text: "Viagem atualizada." },
  deleted: { kind: "success", text: "Viagem excluida." },
  financial_created: { kind: "success", text: "Entrada financeira gerada. Cliques repetidos nao duplicam o lancamento." },
  linked: { kind: "error", text: "A viagem possui financeiro ou CT-e vinculado e nao pode ser excluida." },
  invalid: { kind: "error", text: "Revise rota, carga, veiculo, motorista e valores." },
  invalid_relation: { kind: "error", text: "Cliente, veiculo ou motorista nao pertence a esta empresa." },
  duplicate_document: { kind: "error", text: "A chave da NF-e ja esta vinculada a outra viagem." },
  financial_error: { kind: "error", text: "Nao foi possivel gerar o financeiro." },
  wrong_segment: { kind: "error", text: "Este modulo esta disponivel apenas para transportadoras." },
  forbidden: { kind: "error", text: "Seu usuario nao possui permissao." },
  error: { kind: "error", text: "Nao foi possivel concluir a operacao." }
};

const money = (value: number | string) => Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default async function TripsPage({ searchParams }: { searchParams?: Promise<{ status?: string }> }) {
  const [query, context] = await Promise.all([searchParams, getTransportContext("viagens")]);
  const { data } = context.ok ? await context.supabase
    .from("transport_trips")
    .select("id,trip_number,sender_client_id,recipient_client_id,status,cargo_description,freight_value,origin_city,origin_state,destination_city,destination_state,scheduled_departure_at,clients!transport_trips_client_fk(legal_name),vehicle:transport_vehicles!transport_trips_vehicle_fk(plate),driver:transport_drivers!transport_trips_driver_fk(full_name),cte_documents(id,status)")
    .eq("company_id", context.profile.company_id)
    .order("scheduled_departure_at", { ascending: false }) : { data: [] };
  const trips = (data || []) as Trip[];
  const message = query?.status ? messages[query.status] : null;

  return <>
    <PageHeader
      area="Transporte"
      title="Viagens"
      description="Rota, carga, equipe e preparacao do CT-e."
      action={<a className="primary-button button-link" href="/transporte/viagens/nova">Nova viagem</a>}
    />
    {message ? <div className={message.kind === "success" ? "form-success" : "form-error"}>{message.text}</div> : null}
    <section className="metrics">
      <MetricCard label="Viagens" value={String(trips.length)} detail="no historico" />
      <MetricCard label="Em andamento" value={String(trips.filter((item) => ["carregamento", "em_transito"].includes(item.status)).length)} detail="operacao ativa" />
    </section>
    <section className="table-panel">
      <h2>Controle operacional</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Viagem</th><th>Cliente / carga</th><th>Rota</th><th>Saida</th><th>Veiculo / motorista</th><th>Frete</th><th>Status</th><th>Acoes</th></tr></thead>
        <tbody>{trips.length ? trips.map((item) => {
          const client = first(item.clients);
          const vehicle = first(item.vehicle);
          const driver = first(item.driver);
          const cte = item.cte_documents?.find((doc) => doc.status !== "cancelado");
          const fiscalReady = Boolean(client && item.sender_client_id && item.recipient_client_id);

          return <tr key={item.id}>
            <td><strong>#{item.trip_number}</strong></td>
            <td>{client?.legal_name || "Sem cliente"}<div className="muted">{item.cargo_description}</div></td>
            <td>{item.origin_city}/{item.origin_state}<div className="muted">ate {item.destination_city}/{item.destination_state}</div></td>
            <td>{new Date(item.scheduled_departure_at).toLocaleString("pt-BR")}</td>
            <td>{vehicle?.plate || "-"}<div className="muted">{driver?.full_name || "-"}</div></td>
            <td>{money(item.freight_value)}</td>
            <td><span className={`badge ${item.status === "entregue" ? "success" : item.status === "cancelada" ? "neutral" : "warning"}`}>{item.status}</span></td>
            <td><RowActionsMenu label={`Acoes da viagem ${item.trip_number}`}>
              {cte ? <a className="ghost-button button-link compact-button" href={`/fiscal/emissao-cte/${cte.id}/editar`}>Abrir CT-e</a> : <form action="/api/fiscal/cte" method="post">
                <input type="hidden" name="action" value="prepare" />
                <input type="hidden" name="tripId" value={item.id} />
                <button className="primary-button compact-button" type="submit" disabled={!fiscalReady || item.status === "cancelada"}>Preparar CT-e</button>
              </form>}
              <a className="ghost-button button-link compact-button" href={`/transporte/viagens/${item.id}/editar`}>Editar</a>
              <form action="/api/transporte/viagens" method="post">
                <input type="hidden" name="action" value="delete" />
                <input type="hidden" name="tripId" value={item.id} />
                <button className="danger-button compact-button" type="submit">Excluir</button>
              </form>
            </RowActionsMenu></td>
          </tr>;
        }) : <tr><td colSpan={8}>Nenhuma viagem cadastrada.</td></tr>}</tbody>
      </table></div>
    </section>
  </>;
}
