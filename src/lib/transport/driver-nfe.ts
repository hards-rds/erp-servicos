import "server-only";

import type { DriverAccess } from "./driver-access";

export async function matchDriverNfeClients(
  access: Pick<DriverAccess, "db" | "companyId">,
  { senderDocument, recipientDocument }: { senderDocument: string | null; recipientDocument: string | null }
) {
  const documents = [senderDocument, recipientDocument].filter((item): item is string => item !== null);
  if (!documents.length) return { senderId: null, recipientId: null };
  const { data, error } = await access.db.from("clients").select("id,document")
    .match({ company_id: access.companyId, status: "ativo" }).in("document", documents);
  if (error) return null;
  return {
    senderId: data?.find((item) => item.document === senderDocument)?.id ?? null,
    recipientId: data?.find((item) => item.document === recipientDocument)?.id ?? null
  };
}
