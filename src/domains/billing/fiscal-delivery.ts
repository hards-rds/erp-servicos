import { getClientLocation, type ClientIdentity } from "../../lib/client-identity.ts";

export type FiscalDeliveryAction = "retry" | "resend";

export type FiscalDeliveryRow = {
  id: string | null;
  nfse_document_id: string;
  status: string;
  recipient: string | null;
  copy_emails: string[];
  error_message: string | null;
  updated_at: string;
  sent_at: string | null;
  clientName: string | null;
  clientLocation: string;
  clientDocument: string | null;
  nfseNumber: string | null;
};

type Relation<T> = T | T[] | null;
type FiscalDocument = { external_id?: string | null; clients: Relation<ClientIdentity> };
type HistoryRecord = Omit<FiscalDeliveryRow, "clientName" | "clientLocation" | "clientDocument" | "nfseNumber"> & {
  nfse_documents: Relation<FiscalDocument>;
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
    clientLocation: getClientLocation(client?.address),
    clientDocument: client?.document || null,
    nfseNumber: /^\d+$/.test(document?.external_id || "") ? document?.external_id || null : null
  };
}

export function mergeFiscalDeliveryHistory(deliveries: FiscalDeliveryRow[], events: {
  nfse_document_id: string; message: string | null; created_at: string; nfse_documents: Relation<FiscalDocument>;
}[]) {
  const byDocument = new Map(deliveries.map(delivery => [delivery.nfse_document_id, delivery]));
  for (const event of events) {
    const previous = byDocument.get(event.nfse_document_id);
    if (!previous || (!previous.id && previous.updated_at < event.created_at)) {
      byDocument.set(event.nfse_document_id, fiscalDeliveryHistoryRow({
        id: null, nfse_document_id: event.nfse_document_id, status: "pendente", recipient: null, copy_emails: [],
        error_message: event.message, updated_at: event.created_at, sent_at: null, nfse_documents: event.nfse_documents
      }));
    }
  }
  return [...byDocument.values()].sort((left, right) => Date.parse(right.updated_at) - Date.parse(left.updated_at));
}

function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function matchesFiscalDelivery(delivery: FiscalDeliveryRow, query: string) {
  const term = normalize(query);
  if (!term) return true;
  if (/^[\d./\s-]+$/.test(term)) {
    const digits = term.replace(/\D/g, "");
    if (digits) return (delivery.clientDocument || "").replace(/\D/g, "").includes(digits) || Boolean(delivery.nfseNumber?.includes(digits));
  }
  return normalize(`${delivery.clientName || ""} ${delivery.clientLocation}`).includes(term);
}

export function fiscalDeliveryPresentation(delivery: Pick<FiscalDeliveryRow, "status" | "error_message">, needsReview = false) {
  if (delivery.status === "enviado") return { label: "Enviado", tone: "success", pending: false } as const;
  if (delivery.status === "incerto" || (needsReview && delivery.status === "enviando")) {
    return { label: "Envio sem confirmacao", tone: "warning", pending: true } as const;
  }
  const reason = normalize(delivery.error_message || "");
  if (/e-mail fiscal|email fiscal/.test(reason) && /invalido|nao (informado|cadastrado)|sem e-?mail|informe|valido/.test(reason)) {
    return { label: "E-mail fiscal pendente", tone: "warning", pending: true } as const;
  }
  if (reason.includes("aguardando um boleto do inter")) return { label: "Aguardando boleto", tone: "warning", pending: true } as const;
  if (delivery.status === "erro") return { label: "Falha no envio", tone: "warning", pending: true } as const;
  if (delivery.status === "preparando" || delivery.status === "enviando") {
    return needsReview ? { label: "Tentativa interrompida", tone: "warning", pending: true } as const
      : { label: "Em processamento", tone: "neutral", pending: false } as const;
  }
  return { label: "Pendente", tone: "warning", pending: true } as const;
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
