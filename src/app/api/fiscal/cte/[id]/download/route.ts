import { NextRequest, NextResponse } from "next/server";
import { buildDacte } from "@/lib/pdf/dacte";
import { getTransportContext } from "@/lib/transport/server";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const format = request.nextUrl.searchParams.get("format");
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || (format !== "xml" && format !== "pdf")) return new NextResponse(null, { status: 400 });
  const access = await getTransportContext("cte", "visualizar");
  if (!access.ok) return new NextResponse(null, { status: access.reason === "unauthorized" ? 401 : 403 });
  const { data, error } = await access.supabase.from("cte_documents").select("access_key,authorized_xml").eq("company_id", access.profile.company_id).eq("id", id).eq("status", "autorizado").eq("environment", "homologacao").eq("issue_state", "MG").maybeSingle();
  if (error) return new NextResponse(null, { status: 500 });
  if (!data?.authorized_xml || !/^\d{44}$/.test(data.access_key || "")) return new NextResponse(null, { status: 404 });
  const prefix = format === "xml" ? "CTe" : "DACTE";
  const headers = {
    "content-type": format === "xml" ? "application/xml; charset=utf-8" : "application/pdf",
    "content-disposition": `attachment; filename="${prefix}-${data.access_key}.${format}"`,
    "cache-control": "private, no-store"
  };
  try {
    const body = format === "xml" ? data.authorized_xml : new Uint8Array(await buildDacte(data.authorized_xml));
    return new NextResponse(body, { headers });
  } catch {
    return new NextResponse("Nao foi possivel preparar o DACTE.", { status: 500 });
  }
}
