import { NextRequest, NextResponse } from "next/server";
import { readMobileTripForm } from "@/domains/transport/driver-cte";
import { writeCompanyAudit } from "@/lib/auth/api-access";
import { getTransportDriverContext } from "@/lib/transport/driver-access";

export async function POST(request: NextRequest) {
  const access = await getTransportDriverContext();
  if (!access.ok) return NextResponse.json({ error: "Entre com o acesso de motorista." }, { status: access.reason === "unauthorized" ? 401 : 403 });
  const input = readMobileTripForm(await request.formData());
  if (!input.trip) return NextResponse.json({ error: input.error }, { status: 400 });
  const { error } = await access.db.rpc("save_cte_driver_trip", { p_company: access.companyId, p_driver: access.driverId, p_user: access.userId, p_trip: input.id, p_data: input.trip });
  if (error) {
    const message = error.code === "23505" ? "Esta NF-e ja foi vinculada a uma viagem desta empresa." : error.message === "driver_trip_locked" ? "A viagem nao pode mais ser editada." : error.message === "driver_trip_invalid_relation" ? "Selecione veiculo e clientes ativos." : "Nao foi possivel salvar a viagem.";
    return NextResponse.json({ error: message }, { status: error.code === "23505" ? 409 : 400 });
  }
  await writeCompanyAudit({ companyId: access.companyId, entity: "transport_trip", entityId: input.id, action: "mobile_save", metadata: { driverId: access.driverId, userId: access.userId } });
  return NextResponse.json({ location: `/motorista/viagens/${input.id}` });
}
