import { NextRequest, NextResponse } from "next/server";
import { cteDownloadResponse } from "@/lib/transport/cte-download";
import { getTransportDriverContext, readDriverTrip } from "@/lib/transport/driver-access";
import { readDriverTripCte } from "@/lib/transport/driver-cte";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const format = request.nextUrl.searchParams.get("format");
  if (format !== "pdf" && format !== "xml") return new NextResponse(null, { status: 400 });
  const access = await getTransportDriverContext();
  if (!access.ok) return new NextResponse(null, { status: access.reason === "unauthorized" ? 401 : 403 });
  const trip = await readDriverTrip(access, (await params).id);
  if (!trip) return new NextResponse(null, { status: 404 });
  try {
    const cte = await readDriverTripCte(access, trip.id);
    return cteDownloadResponse(cte?.status === "autorizado" ? cte : null, format);
  } catch {
    return new NextResponse(null, { status: 500 });
  }
}
