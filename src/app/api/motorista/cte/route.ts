import { NextRequest, NextResponse } from "next/server";
import { writeCompanyAudit } from "@/lib/auth/api-access";
import { enqueueCteEmail } from "@/lib/transport/cte-email";
import { transmitStoredCte } from "@/lib/transport/cte-transmission";
import { getTransportDriverContext, readDriverTrip } from "@/lib/transport/driver-access";
import { prepareDriverCte, readDriverTripCte } from "@/lib/transport/driver-cte";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const access = await getTransportDriverContext();
  if (!access.ok) return new NextResponse(null, { status: access.reason === "unauthorized" ? 401 : 403 });
  const form = await request.formData();
  const trip = await readDriverTrip(access, String(form.get("tripId") || ""));
  if (!trip) return new NextResponse(null, { status: 404 });
  const redirect = (status: string) => NextResponse.redirect(new URL(`/motorista/viagens/${trip.id}?status=${encodeURIComponent(status)}`, request.url), 303);
  const action = form.get("action");
  if (action !== "send" && action !== "consult" && action !== "retry" && action !== "email") return redirect("invalid");
  try {
    const prepared = action === "send" ? await prepareDriverCte(access, trip) : null;
    if (prepared && !prepared.doc) return redirect(prepared.status);
    const doc = prepared?.doc || await readDriverTripCte(access, trip.id);
    if (!doc) return redirect("error");
    if (action === "email") {
      if (doc.status !== "autorizado" || process.env.CTE_HOMOLOGATION_EMAIL_ENABLED !== "true") return redirect("locked");
      await enqueueCteEmail(access.db, access.companyId, doc.id);
      return redirect("email_queued");
    }
    const audit = (metadata: Record<string, unknown>) => writeCompanyAudit({ companyId: access.companyId, entity: "cte_document", entityId: doc.id, action: `mobile_${action}`, metadata: { ...metadata, driverId: access.driverId, userId: access.userId } });
    return redirect(await transmitStoredCte({ db: access.db, profile: { id: null, company_id: access.companyId }, doc, action, audit }));
  } catch {
    return redirect("error");
  }
}
