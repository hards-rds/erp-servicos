import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getTransportDriverContext } from "@/lib/transport/driver-access";

const document = z.string().regex(/^(?:\d{11}|\d{14})$/).nullable();
const inputSchema = z.object({ senderDocument: document, recipientDocument: document });

export async function POST(request: NextRequest) {
  const access = await getTransportDriverContext();
  if (!access.ok) return NextResponse.json({ error: "Entre com o acesso de motorista." }, { status: access.reason === "unauthorized" ? 401 : 403 });
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Documentos invalidos." }, { status: 400 });

  const { senderDocument, recipientDocument } = input.data;
  const documents = [senderDocument, recipientDocument].filter((item): item is string => item !== null);
  if (!documents.length) return NextResponse.json({ senderId: null, recipientId: null });
  const { data, error } = await access.db.from("clients").select("id,document")
    .match({ company_id: access.companyId, status: "ativo" }).in("document", documents);
  if (error) return NextResponse.json({ error: "Nao foi possivel conferir os cadastros." }, { status: 500 });
  return NextResponse.json({
    senderId: data?.find((item) => item.document === senderDocument)?.id ?? null,
    recipientId: data?.find((item) => item.document === recipientDocument)?.id ?? null
  });
}
