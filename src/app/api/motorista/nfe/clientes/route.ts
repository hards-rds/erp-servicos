import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getTransportDriverContext } from "@/lib/transport/driver-access";
import { matchDriverNfeClients } from "@/lib/transport/driver-nfe";

const document = z.string().regex(/^(?:\d{11}|\d{14})$/).nullable();
const inputSchema = z.object({ senderDocument: document, recipientDocument: document });

export async function POST(request: NextRequest) {
  const access = await getTransportDriverContext();
  if (!access.ok) return NextResponse.json({ error: "Entre com o acesso de motorista." }, { status: access.reason === "unauthorized" ? 401 : 403 });
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Documentos invalidos." }, { status: 400 });

  const matches = await matchDriverNfeClients(access, input.data);
  if (!matches) return NextResponse.json({ error: "Nao foi possivel conferir os cadastros." }, { status: 500 });
  return NextResponse.json(matches);
}
