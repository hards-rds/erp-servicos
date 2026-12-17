import { NextRequest, NextResponse } from "next/server";
import { mdfePilotEnabled } from "@/domains/transport/mdfe-mg";
import { getTransportDriverContext, readDriverTrip } from "@/lib/transport/driver-access";
import { readDriverMdfe } from "@/lib/transport/driver-mdfe";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await getTransportDriverContext();
  if (!access.ok) return new NextResponse(null, { status: access.reason === "unauthorized" ? 401 : 403 });
  const { id } = await params;
  if (!mdfePilotEnabled(access.companyId) || !await readDriverTrip(access, id)) return new NextResponse(null, { status: 404 });
  const doc = await readDriverMdfe(access, id);
  const closure = request.nextUrl.searchParams.get("format") === "closure";
  const xml = closure ? doc?.closure_xml : doc?.authorized_xml;
  if (!doc || !xml) return new NextResponse(null, { status: 404 });
  return new NextResponse(xml, { headers: {
    "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Disposition": `attachment; filename="mdfe-${doc.document_number}${closure ? "-encerramento" : ""}.xml"`
  } });
}
