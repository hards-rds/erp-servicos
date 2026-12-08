"use client";

import { useEffect, useRef, useState } from "react";
import { ClipboardList, Mail, RefreshCw, Search, X } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { fiscalDeliveryAction, fiscalDeliveryPresentation, matchesFiscalDelivery, type FiscalDeliveryAction, type FiscalDeliveryRow } from "@/domains/billing/fiscal-delivery";
import { formatBrazilianDocument } from "@/lib/client-identity";

function formatAttempt(value: string | null) {
  return value ? new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "-";
}

export function FiscalDeliveryHistory({ deliveries, unavailable, busy, canSend, onRepeat, feedback }: {
  deliveries: FiscalDeliveryRow[]; unavailable: boolean; busy: boolean; canSend: boolean;
  onRepeat: (delivery: FiscalDeliveryRow, action: FiscalDeliveryAction) => void; feedback: { documentId: string; message: string } | null;
}) {
  const [query, setQuery] = useState("");
  const [onlyPending, setOnlyPending] = useState(false);
  const [activeDocument, setActiveDocument] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const rows = deliveries.map(delivery => {
    const action = delivery.id ? fiscalDeliveryAction(delivery) : null;
    return { delivery, action: canSend ? action : null, presentation: fiscalDeliveryPresentation(delivery, Boolean(action)) };
  });
  const shown = rows.filter(({ delivery, presentation }) => (!onlyPending || presentation.pending) && matchesFiscalDelivery(delivery, query));
  const pendingCount = rows.filter(({ presentation }) => presentation.pending).length;
  const detail = rows.find(({ delivery }) => delivery.nfse_document_id === activeDocument);
  useEffect(() => {
    if (activeDocument && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [activeDocument]);

  function repeatButton(delivery: FiscalDeliveryRow, action: FiscalDeliveryAction, className: string) {
    const resend = action === "resend";
    return <button className={className} type="button" title={resend ? "Reenviar nota e boleto" : "Tentar novamente"} disabled={busy} onClick={() => onRepeat(delivery, action)}>
      {resend ? <Mail size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
      <span>{resend ? "Reenviar" : "Tentar novamente"}</span>
    </button>;
  }

  return (
    <section className="table-panel">
      <div className="table-panel-heading fiscal-history-heading">
        <h2>Acompanhamento de envios</h2>
        <div className="table-actions fiscal-history-filters">
          <label className="fiscal-history-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Buscar cliente, CPF, CNPJ ou numero da nota" placeholder="Cliente, CPF, CNPJ ou NFS-e" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <div className="fiscal-history-segment" role="group" aria-label="Filtrar envios">
            <button className="ghost-button compact-button" type="button" aria-pressed={!onlyPending} onClick={() => setOnlyPending(false)}>Todos</button>
            <button className="ghost-button compact-button" type="button" aria-pressed={onlyPending} onClick={() => setOnlyPending(true)}>Pendencias ({pendingCount})</button>
          </div>
        </div>
      </div>
      {feedback?.message && !activeDocument ? <p className="form-warning" role="status">{feedback.message}</p> : null}
      {unavailable ? <p className="form-error" role="status">Nao foi possivel carregar todo o acompanhamento.</p> : null}
      {shown.length ? <div className="table-wrap"><table className="fiscal-delivery-table">
        <thead><tr><th className="delivery-client-cell">Cliente</th><th className="delivery-note-cell">NFS-e</th><th className="delivery-attempt-cell">Ultima tentativa</th><th>Status</th><th className="delivery-action-cell">Acoes</th></tr></thead>
        <tbody>{shown.map(({ delivery, action, presentation }) => (
          <tr key={delivery.nfse_document_id}>
            <td className="delivery-client-cell">
              <strong>{delivery.clientName || "Cliente nao identificado"}</strong>
              {delivery.clientLocation ? <div className="muted">{delivery.clientLocation}</div> : null}
              {delivery.nfseNumber ? <div className="muted delivery-mobile-note">NFS-e {delivery.nfseNumber}</div> : null}
            </td>
            <td className="delivery-note-cell">{delivery.nfseNumber || "-"}</td>
            <td className="delivery-attempt-cell">{formatAttempt(delivery.updated_at)}</td>
            <td><StatusBadge tone={presentation.tone}>{presentation.label}</StatusBadge></td>
            <td className="delivery-action-cell">
              <div className="fiscal-history-row-actions">
                {action ? repeatButton(delivery, action, "ghost-button compact-button delivery-action-button") : null}
                <button className="icon-button" type="button" title="Ver detalhes" aria-label={`Ver detalhes de ${delivery.clientName || "envio"}${delivery.nfseNumber ? `, NFS-e ${delivery.nfseNumber}` : ""}`} onClick={() => setActiveDocument(delivery.nfse_document_id)}>
                  <ClipboardList size={16} aria-hidden="true" />
                </button>
              </div>
            </td>
          </tr>
        ))}</tbody>
      </table></div> : <p className="muted" role="status">{rows.length ? "Nenhum envio corresponde aos filtros." : unavailable ? "Acompanhamento indisponivel." : "Nenhum envio registrado nesta competencia."}</p>}

      <dialog className="action-dialog fiscal-history-dialog" ref={dialog} aria-labelledby="fiscal-history-details-title" onClose={() => setActiveDocument(null)}>
        <header className="dialog-header">
          <h2 id="fiscal-history-details-title">Detalhes do envio</h2>
          <button className="icon-button" type="button" aria-label="Fechar detalhes" title="Fechar" onClick={() => dialog.current?.close()}><X size={18} aria-hidden="true" /></button>
        </header>
        {detail ? <div className="form-stack">
          <div><strong>{detail.delivery.clientName || "Cliente nao identificado"}</strong><div className="muted">{detail.delivery.clientLocation}</div></div>
          <dl className="fiscal-history-details">
            <dt>CPF/CNPJ</dt><dd>{formatBrazilianDocument(detail.delivery.clientDocument)}</dd>
            <dt>NFS-e</dt><dd>{detail.delivery.nfseNumber || "-"}</dd>
            <dt>Status</dt><dd><StatusBadge tone={detail.presentation.tone}>{detail.presentation.label}</StatusBadge></dd>
            <dt>Ultima tentativa</dt><dd>{formatAttempt(detail.delivery.updated_at)}</dd>
            {detail.delivery.sent_at && detail.delivery.status !== "enviado" ? <><dt>Ultimo envio aceito</dt><dd>{formatAttempt(detail.delivery.sent_at)}</dd></> : null}
            <dt>Destinatario registrado</dt><dd>{detail.delivery.recipient || "-"}</dd>
            <dt>Copias registradas</dt><dd>{detail.delivery.copy_emails.join("; ") || "-"}</dd>
            {detail.delivery.error_message ? <><dt>Motivo</dt><dd>{detail.delivery.error_message}</dd></> : null}
          </dl>
          {feedback?.message && feedback.documentId === activeDocument ? <p className="form-warning" role="status">{feedback.message}</p> : null}
          {detail.action ? <div className="table-actions">{repeatButton(detail.delivery, detail.action, "ghost-button compact-button")}</div> : null}
        </div> : null}
      </dialog>
    </section>
  );
}
