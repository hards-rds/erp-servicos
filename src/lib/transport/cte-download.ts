import "server-only";

import { NextResponse } from "next/server";
import { buildDacte } from "@/lib/pdf/dacte";

export async function cteDownloadResponse(data: { access_key: string | null; authorized_xml: string | null } | null, format: "xml" | "pdf") {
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
