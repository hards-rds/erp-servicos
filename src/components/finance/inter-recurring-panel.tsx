"use client";

import { useEffect, useRef, useState } from "react";
import { Mail, RefreshCw, Download } from "lucide-react";
import type { InterBillingMatch } from "@/domains/billing/inter-recurring";
import type { FiscalDeliveryAction, FiscalDeliveryRow } from "@/domains/billing/fiscal-delivery";
import { formatBrazilianDocument } from "@/lib/client-identity";
import { FiscalDeliveryHistory } from "@/components/finance/fiscal-delivery-history";

function deliveryClient(delivery: FiscalDeliveryRow) {
  return [delivery.clientName || "Cliente nao identificado", delivery.clientLocation].filter(Boolean).join(" - ");
}

export function InterRecurringPanel({ competence, enabled, canConsult, canViewHistory, canImport, canSend, deliveries, historyUnavailable }: {
  competence: string; enabled: boolean; canConsult: boolean; canViewHistory: boolean; canImport: boolean; canSend: boolean;
  deliveries: FiscalDeliveryRow[]; historyUnavailable: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<InterBillingMatch[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [deliveryFeedback, setDeliveryFeedback] = useState<{ documentId: string; message: string } | null>(null);
  const [results, setResults] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState(0);
  const [history, setHistory] = useState(deliveries);
  const [historyError, setHistoryError] = useState(historyUnavailable);
  const lock = useRef(false);
  const checkbox = useRef<HTMLInputElement>(null);
  const selectable = (matches || []).filter((item) => item.canImport);
  const allSelected = selectable.length > 0 && selectable.every((item) => selected.includes(item.externalId));
  useEffect(() => { if (checkbox.current) checkbox.current.indeterminate = selected.length > 0 && !allSelected; }, [selected.length, allSelected]);

  async function api(body: Record<string, unknown>) {
    const response = await fetch("/api/billing/inter/recorrentes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Nao foi possivel concluir a operacao.");
    return data;
  }
  async function perform(task: () => Promise<void>, setFeedback: (message: string) => void = setMessage) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setFeedback("");
    try { await task(); } catch (error) { setFeedback(error instanceof Error ? error.message : "Falha de comunicacao. Confira o acompanhamento antes de repetir."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function refreshHistory() {
    const updated = await api({ action: "history", competence });
    setHistory(updated.deliveries);
    setHistoryError(Boolean(updated.partial));
  }
  async function scan() {
    await perform(async () => {
      const data = await api({ action: "preview", competence });
      setMatches(data.matches); setSelected([]); setResults({});
    });
  }
  async function process(send: boolean) {
    if (!selected.length || !enabled) return;
    if (!window.confirm(`${send ? "Importar e enviar nota + boleto ao e-mail fiscal do cliente e as copias cadastradas" : "Importar e vincular os boletos, sem enviar e-mails"}?\n${selected.length} boleto(s), competencia ${competence}. Nenhum boleto novo sera emitido.`)) return;
    const items = selectable.filter((item) => selected.includes(item.externalId));
    await perform(async () => {
      setProgress(0); setResults({});
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        try {
          const data = await api({ action: "process", competence, externalId: item.externalId, entryId: item.entryId, send });
          setResults((current) => ({ ...current, [item.externalId]: data.message }));
        } catch (error) {
          setResults((current) => ({ ...current, [item.externalId]: error instanceof Error ? error.message : "Confira o status antes de tentar novamente." }));
        }
        setProgress(index + 1);
      }
      setSelected([]);
      await refreshHistory();
      setMessage("Lote concluido. Confira o resultado de cada boleto e o acompanhamento dos envios.");
    });
  }
  async function repeatDelivery(delivery: FiscalDeliveryRow, action: FiscalDeliveryAction) {
    if (!delivery.id || !canImport || !canSend || lock.current) return;
    const target = "a nota e o mesmo boleto ao e-mail fiscal atual e as copias cadastradas";
    const confirmation = action === "resend"
      ? `Reenviar ${target}?\nConfira antes se o cliente ja recebeu a mensagem anterior. O reenvio gera um novo e-mail, nao um novo boleto.`
      : `Tentar enviar novamente ${target}?`;
    if (!window.confirm(`Cliente: ${deliveryClient(delivery)}\n\n${confirmation}`)) return;
    const setDeliveryMessage = (message: string) => setDeliveryFeedback({ documentId: delivery.nfse_document_id, message });
    await perform(async () => {
      const result = await api({ action, documentId: delivery.nfse_document_id, deliveryId: delivery.id, updatedAt: delivery.updated_at, confirmed: true });
      setDeliveryMessage(result.message);
      await refreshHistory();
    }, setDeliveryMessage);
  }
  return <>
    <section className="table-panel">
      <div className="table-panel-heading">
        <h2>Boletos recorrentes do Inter</h2>
        <button className={matches ? "ghost-button" : "primary-button"} type="button" onClick={scan} disabled={busy || !canConsult}><RefreshCw size={16} aria-hidden="true" />Consultar boletos do mes</button>
      </div>
      {message ? <div className="form-warning" role="status">{message}</div> : null}
    </section>
    {matches ? <section className="table-panel">
      <div className="table-panel-heading"><h2>Conferencia de vinculos</h2><div className="batch-toolbar">
        <span aria-live="polite">{busy ? `${progress} processado(s)` : `${selected.length} selecionado(s)`}</span>
        <button className="ghost-button compact-button" type="button" disabled={busy || !enabled || !canImport || !selected.length} onClick={() => process(false)}><Download size={16} aria-hidden="true" />Importar</button>
        <button className="primary-button compact-button" type="button" disabled={busy || !enabled || !canImport || !canSend || !selected.length} onClick={() => process(true)}><Mail size={16} aria-hidden="true" />Importar e enviar</button>
      </div></div>
      <div className="table-wrap"><table><thead><tr>
        <th className="selection-cell"><input ref={checkbox} className="table-checkbox" type="checkbox" aria-label="Selecionar todos os boletos com vinculo unico" checked={allSelected} disabled={busy || !canImport || !enabled || !selectable.length} onChange={(event) => setSelected(event.target.checked ? selectable.map((item) => item.externalId) : [])} /></th>
        <th>Cliente</th><th>Vencimento</th><th>Valor</th><th>NFS-e</th><th>E-mail fiscal</th><th>Resultado</th>
      </tr></thead><tbody>{matches.length ? matches.map((item) => <tr key={item.externalId}>
        <td className="selection-cell"><input className="table-checkbox" type="checkbox" aria-label={`Selecionar boleto de ${item.payerName}, ${formatBrazilianDocument(item.payerDocument)}`} checked={selected.includes(item.externalId)} disabled={busy || !enabled || !canImport || !item.canImport} onChange={(event) => setSelected((current) => event.target.checked ? [...new Set([...current, item.externalId])] : current.filter((id) => id !== item.externalId))} /></td>
        <td><strong>{item.payerName}</strong><div className="muted">{formatBrazilianDocument(item.payerDocument)}</div></td>
        <td>{item.dueDate.split("-").reverse().join("/")}</td><td>{item.amount.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
        <td>{item.documentId ? <a href={`/fiscal/emissao-nfse?competence=${competence}&documentId=${item.documentId}`}>Autorizada</a> : "Pendente"}</td>
        <td>{item.fiscalEmail || "-"}</td><td>{results[item.externalId] || item.reason}</td>
      </tr>) : <tr><td colSpan={7}>Nenhum boleto encontrado no periodo.</td></tr>}</tbody></table></div>
    </section> : null}
    {canViewHistory ? <FiscalDeliveryHistory deliveries={history} unavailable={historyError} busy={busy} feedback={deliveryFeedback}
      canSend={canSend && canImport} onRepeat={repeatDelivery} /> : null}
  </>;
}
