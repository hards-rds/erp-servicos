"use client";

import { useEffect, useRef, useState } from "react";
import { Mail, RefreshCw, Save, Download } from "lucide-react";
import type { InterBillingMatch } from "@/domains/billing/inter-recurring";
import { fiscalDeliveryAction, type FiscalDeliveryAction, type FiscalDeliveryRow } from "@/domains/billing/fiscal-delivery";
import { formatBrazilianDocument } from "@/lib/client-identity";

function deliveryClient(delivery: FiscalDeliveryRow) {
  return [delivery.clientName || "Cliente nao identificado", delivery.clientLocation].filter(Boolean).join(" - ");
}

export function InterRecurringPanel({ competence, enabled, automaticSend, canConfigure, canImport, canSend, deliveries, historyUnavailable }: {
  competence: string; enabled: boolean; automaticSend: boolean; canConfigure: boolean; canImport: boolean; canSend: boolean;
  deliveries: FiscalDeliveryRow[]; historyUnavailable: boolean;
}) {
  const [mode, setMode] = useState(enabled);
  const [automatic, setAutomatic] = useState(automaticSend);
  const [busy, setBusy] = useState(false);
  const [matches, setMatches] = useState<InterBillingMatch[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [results, setResults] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState(0);
  const [history, setHistory] = useState(deliveries);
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
  async function perform(task: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage("");
    try { await task(); } catch (error) { setMessage(error instanceof Error ? error.message : "Falha de comunicacao. Confira o acompanhamento antes de repetir."); }
    finally { lock.current = false; setBusy(false); }
  }
  async function save() {
    if (mode && !window.confirm(`Usar somente boletos gerados pelo Inter nesta empresa? A emissao de novos boletos pelo sistema ficara bloqueada.${automatic ? "\nAs proximas notas autorizadas serao enviadas com o boleto correspondente e as copias de acompanhamento. Notas antigas nao serao reenviadas automaticamente." : ""}`)) return;
    await perform(async () => {
      await api({ action: "configure", enabled: mode, automaticSend: mode && automatic });
      window.location.assign(`/financeiro/boletos-cobrancas?competence=${competence}`);
    });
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
      const updated = await api({ action: "history", competence });
      setHistory(updated.deliveries);
      setMessage("Lote concluido. Confira o resultado de cada boleto e o acompanhamento dos envios.");
    });
  }
  async function repeatDelivery(delivery: FiscalDeliveryRow, action: FiscalDeliveryAction) {
    const target = "a nota e o mesmo boleto ao e-mail fiscal atual e as copias cadastradas";
    const confirmation = action === "resend"
      ? `Reenviar ${target}?\nConfira antes se o cliente ja recebeu a mensagem anterior. O reenvio gera um novo e-mail, nao um novo boleto.`
      : `Tentar enviar novamente ${target}?`;
    if (!window.confirm(`Cliente: ${deliveryClient(delivery)}\n\n${confirmation}`)) return;
    await perform(async () => {
      const result = await api({ action, documentId: delivery.nfse_document_id, deliveryId: delivery.id, updatedAt: delivery.updated_at, confirmed: true });
      setMessage(result.message);
      const updated = await api({ action: "history", competence }); setHistory(updated.deliveries);
    });
  }
  return <>
    <section className="form-panel form-stack">
      <h2>Boletos recorrentes do Inter</h2>
      <div className="form-grid">
        <label>Origem das cobrancas da empresa
          <select value={mode ? "inter" : "system"} disabled={busy || !canConfigure} onChange={(event) => { setMode(event.target.value === "inter"); if (event.target.value !== "inter") setAutomatic(false); }}>
            <option value="system">Emitir boletos pelo sistema</option><option value="inter">Gerados no Inter: somente importar</option>
          </select>
        </label>
        <label className="checkbox-row"><input type="checkbox" checked={automatic} disabled={busy || !mode || !canConfigure || !canSend} onChange={(event) => setAutomatic(event.target.checked)} /><span>Enviar automaticamente a nota autorizada e o boleto vinculado</span></label>
      </div>
      <div className="table-actions">
        <button className="primary-button compact-button" type="button" onClick={save} disabled={busy || !canConfigure}><Save size={16} aria-hidden="true" />Salvar modo de cobranca</button>
        <button className="ghost-button compact-button" type="button" onClick={scan} disabled={busy}><RefreshCw size={16} aria-hidden="true" />Consultar boletos do mes</button>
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
    <section className="table-panel"><h2>Acompanhamento de envios</h2><div className="table-wrap"><table className="fiscal-delivery-table"><thead><tr>
      <th className="delivery-client-cell">Cliente</th><th>Ultima tentativa</th><th>Destinatario</th><th>Copias</th><th>Status</th><th>Detalhe</th><th className="delivery-action-cell">Acoes</th>
    </tr></thead><tbody>{history.length ? history.map((delivery) => {
      const action = canSend && canImport ? fiscalDeliveryAction(delivery) : null;
      const actionLabel = action === "resend" ? "Reenviar nota e boleto" : "Tentar novamente";
      return <tr key={delivery.id}>
        <td className="delivery-client-cell">
          <strong>{delivery.clientName || "Cliente nao identificado"}</strong>
          <div className="muted">{delivery.clientLocation || "Cidade nao informada"}</div>
        </td>
        <td>{new Date(delivery.updated_at).toLocaleString("pt-BR")}
          {delivery.sent_at && delivery.status !== "enviado" ? <div className="muted">Ultimo envio aceito: {new Date(delivery.sent_at).toLocaleString("pt-BR")}</div> : null}
        </td>
        <td>{delivery.recipient || "-"}</td><td>{delivery.copy_emails.join("; ") || "-"}</td>
        <td>{delivery.status}</td><td>{delivery.error_message || "-"}</td>
        <td className="delivery-action-cell">{action ? <button className="ghost-button compact-button delivery-action-button" type="button" title={actionLabel} aria-label={`${actionLabel}: ${deliveryClient(delivery)}`} disabled={busy} onClick={() => repeatDelivery(delivery, action)}>
          {action === "resend" ? <Mail size={16} aria-hidden="true" /> : <RefreshCw size={16} aria-hidden="true" />}
          <span>{action === "resend" ? "Reenviar" : "Tentar novamente"}</span>
        </button> : "-"}</td>
      </tr>;
    }) : <tr><td colSpan={7}>{historyUnavailable ? "Nao foi possivel carregar o acompanhamento." : "Nenhum envio registrado."}</td></tr>}</tbody></table></div></section>
  </>;
}
