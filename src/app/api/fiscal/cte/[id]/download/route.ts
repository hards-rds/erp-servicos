import { NextRequest, NextResponse } from "next/server";
import { cteDownloadResponse } from "@/lib/transport/cte-download";
import { getTransportContext } from "@/lib/transport/server";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const format = request.nextUrl.searchParams.get("format");
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || (format !== "xml" && format !== "pdf")) return new NextResponse(null, { status: 400 });
  const access = await getTransportContext("cte", "visualizar");
  if (!access.ok) return new NextResponse(null, { status: access.reason === "unauthorized" ? 401 : 403 });
  const { data, error } = await access.supabase.from("cte_documents").select("access_key,authorized_xml").eq("company_id", access.profile.company_id).eq("id", id).eq("status", "autorizado").eq("environment", "homologacao").eq("issue_state", "MG").maybeSingle();
  if (error) return new NextResponse(null, { status: 500 });
  return cteDownloadResponse(data, format);
}
