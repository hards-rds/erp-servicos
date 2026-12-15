import { PageHeader } from "@/components/layout/page-header";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { getTransportContext } from "@/lib/transport/server";

type PageProps = { searchParams?: Promise<{ status?: string }> };
const messages: Record<string, { kind: "success" | "error"; text: string }> = {
  created: { kind: "success", text: "Veiculo cadastrado." }, updated: { kind: "success", text: "Veiculo atualizado." }, deleted: { kind: "success", text: "Veiculo excluido." },
  duplicate: { kind: "error", text: "Esta placa ja esta cadastrada." }, linked: { kind: "error", text: "O veiculo possui viagens e nao pode ser excluido." }, invalid: { kind: "error", text: "Revise os dados do veiculo." },
  wrong_segment: { kind: "error", text: "Este modulo esta disponivel apenas para transportadoras." }, forbidden: { kind: "error", text: "Seu usuario nao possui permissao para esta acao." }, error: { kind: "error", text: "Nao foi possivel concluir a operacao." }
};
const kinds: Record<string, string> = { tracao: "Tracao", reboque: "Reboque", utilitario: "Utilitario", outro: "Outro" };
const statuses: Record<string, string> = { ativo: "Ativo", manutencao: "Manutencao", inativo: "Inativo" };

export default async function FleetPage({ searchParams }: PageProps) {
  const query = await searchParams; const context = await getTransportContext("frota");
  const { data } = context.ok ? await context.supabase.from("transport_vehicles").select("id,plate,make,model,vehicle_kind,registry_state,status").eq("company_id", context.profile.company_id).order("plate") : { data: [] };
  const vehicles = data || []; const message = query?.status ? messages[query.status] : null;
  return <><PageHeader area="Transporte" title="Frota" description="Veiculos cadastrados para as viagens." action={<a className="primary-button button-link" href="/transporte/frota/novo">Novo veiculo</a>} />
    {message ? <div className={message.kind === "success" ? "form-success" : "form-error"}>{message.text}</div> : null}
    <section className="table-panel"><h2>Veiculos cadastrados</h2><div className="table-wrap"><table><thead><tr><th>Placa / UF</th><th>Veiculo</th><th>Tipo</th><th>Status</th><th>Acoes</th></tr></thead><tbody>
      {vehicles.length ? vehicles.map((item) => <tr key={item.id}><td><strong>{item.plate}</strong><div className="muted">{item.registry_state}</div></td><td>{[item.make, item.model].filter(Boolean).join(" ") || "-"}</td><td>{kinds[item.vehicle_kind] || item.vehicle_kind}</td><td><span className={`badge ${item.status === "ativo" ? "success" : item.status === "manutencao" ? "warning" : "neutral"}`}>{statuses[item.status] || item.status}</span></td><td><RowActionsMenu label={`Acoes do veiculo ${item.plate}`}><a className="ghost-button button-link compact-button" href={`/transporte/frota/${item.id}/editar`}>Editar</a><form action="/api/transporte/frota" method="post"><input type="hidden" name="action" value="delete" /><input type="hidden" name="vehicleId" value={item.id} /><button className="danger-button compact-button" type="submit">Excluir</button></form></RowActionsMenu></td></tr>) : <tr><td colSpan={5}>Nenhum veiculo cadastrado.</td></tr>}
    </tbody></table></div></section></>;
}
