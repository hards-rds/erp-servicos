import { NextRequest, NextResponse } from "next/server";
import { mdfePilotEnabled } from "@/domains/transport/mdfe-mg";
import { getTransportDriverContext, readDriverTrip } from "@/lib/transport/driver-access";
import { mdfeActions, operateDriverMdfe, type DriverMdfeAction } from "@/lib/transport/driver-mdfe";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const sameOrigin = request.headers.get("sec-fetch-site") === "same-origin" || request.headers.get("origin") === request.nextUrl.origin;
  if (!sameOrigin) return new NextResponse(null, { status: 403 });
  const access = await getTransportDriverContext();
  if (!access.ok) return new NextResponse(null, { status: access.reason === "unauthorized" ? 401 : 403 });
  if (!mdfePilotEnabled(access.companyId)) return new NextResponse(null, { status: 404 });
  const form = await request.formData().catch(() => null);
  const action = form?.get("action") as DriverMdfeAction;
  if (!form || !mdfeActions.includes(action)) return new NextResponse(null, { status: 400 });
  const trip = await readDriverTrip(access, String(form.get("tripId") || ""));
  if (!trip) return new NextResponse(null, { status: 404 });
  let status: string;
  try {
    status = await operateDriverMdfe(access, trip, action, form);
  } catch {
    status = "error";
  }
  return NextResponse.redirect(new URL(`/motorista/viagens/${trip.id}?mdfe=${status}#mdfe`, request.url), 303);
}
