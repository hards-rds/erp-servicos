export type FiscalDeliveryAction = "retry" | "resend";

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
