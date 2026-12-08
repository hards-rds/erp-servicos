import { getClientLocation, type ClientIdentity } from "../../lib/client-identity.ts";

export type FiscalDeliveryAction = "retry" | "resend";

export type FiscalDeliveryRow = {
  id: string;
  nfse_document_id: string;
  status: string;
  recipient: string | null;
  copy_emails: string[];
  error_message: string | null;
  updated_at: string;
  sent_at: string | null;
  clientName: string | null;
  clientLocation: string;
};

type Relation<T> = T | T[] | null;
type HistoryRecord = Omit<FiscalDeliveryRow, "clientName" | "clientLocation"> & {
  nfse_documents: Relation<{ clients: Relation<ClientIdentity> }>;
};

function first<T>(relation: Relation<T>) {
  return Array.isArray(relation) ? relation[0] : relation;
}

export function fiscalDeliveryHistoryRow({ nfse_documents, ...delivery }: HistoryRecord): FiscalDeliveryRow {
  const document = first(nfse_documents);
  const client = document ? first(document.clients) : null;
  return {
    ...delivery,
    clientName: client?.legal_name.trim() || null,
    clientLocation: getClientLocation(client?.address)
  };
}

const STALE_DELIVERY_MS = 600_000;

export function fiscalDeliveryAction(delivery: {
  status: string;
  updated_at: string;
  sent_at: string | null;
}, now = Date.now()): FiscalDeliveryAction | null {
  const stale = Date.parse(delivery.updated_at) < now - STALE_DELIVERY_MS;
  if (delivery.status === "enviado" || delivery.status === "incerto" || (delivery.status === "enviando" && stale)) {
    return "resend";
  }
  if (delivery.status === "erro" || (delivery.status === "preparando" && stale)) {
    return delivery.sent_at ? "resend" : "retry";
  }
  return null;
}
