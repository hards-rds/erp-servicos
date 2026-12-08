"use client";

import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { formatBrazilianDocument, getClientLocation } from "@/lib/client-identity";
import { formatCompetence } from "@/lib/dates/competence";
import { processContractNfse, type ContractNfseResult } from "@/lib/fiscal/contract-batch";

export type ContractRow = {
  id: string; service_description: string; recurring_amount: number | string; due_day: number;
  starts_at: string; status: string; auto_generate_financial: boolean; auto_issue_nfse: boolean; auto_generate_charge: boolean;
  clients: { legal_name: string; document: string; address: Record<string, unknown> | null }
    | { legal_name: string; document: string; address: Record<string, unknown> | null }[] | null;
};

export function ContractsBatchTable({ contracts, competence, canEmit, realProduction, interActive, importFromInter, automaticInterDelivery }: {
  contracts: ContractRow[]; competence: string; canEmit: boolean; realProduction: boolean; interActive: boolean;
  importFromInter: boolean; automaticInterDelivery: boolean;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [issueCharge, setIssueCharge] = useState(false);
  const [results, setResults] = useState<Record<string, ContractNfseResult>>({});
  const running = useRef(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const eligible = contracts.filter((contract) => contract.status === "ativo" && contract.starts_at.slice(0, 7) <= competence);
  const allSelected = eligible.length > 0 && eligible.every((contract) => selectedIds.includes(contract.id));

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selectedIds.length > 0 && !allSelected;
  }, [allSelected, selectedIds.length]);

  useEffect(() => {
    if (!processing) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [processing]);

  async function emitSelected() {
    if (running.current || !selectedIds.length || !canEmit) return;
    const selected = [...selectedIds];
    const total = contracts.filter((contract) => selected.includes(contract.id))
      .reduce((sum, contract) => sum + Number(contract.recurring_amount), 0);
    const generateCharge = issueCharge && !importFromInter;
    const dispatch = realProduction && automaticInterDelivery
      ? "\nDANFSe, XML e boleto existente no Inter serao enviados juntos se o vinculo for confirmado."
      : generateCharge ? "\nEmitir tambem boletos e enviar com o DANFSe e o XML ao e-mail fiscal." : "";
    if (!window.confirm(`${realProduction ? "Confirmar emissao REAL" : "Confirmar validacao"} de ${selected.length} NFS-e(s) para ${formatCompetence(competence)}?\nValor dos contratos: ${total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}${dispatch}`)) return;
    running.current = true;
    setProcessing(true);
    setProgress(0);
    setResults({});
    try {
      for (let index = 0; index < selected.length; index += 1) {
        const result = await processContractNfse({ contractId: selected[index], competence, realProduction, issueCharge: generateCharge });
        setResults((current) => ({ ...current, [selected[index]]: result }));
        setProgress(index + 1);
      }
      setSelectedIds([]);
    } finally {
      running.current = false;
      setProcessing(false);
    }
  }

  return <section className="table-panel">
    <div className="table-panel-heading">
      <h2>Contratos <span className="muted">({contracts.length})</span></h2>
      <div className="batch-toolbar">
        {realProduction && automaticInterDelivery ? <span className="muted">Nota + boleto existente do Inter</span> : null}
        {realProduction && interActive && !importFromInter ? <label className="checkbox-row">
          <input type="checkbox" checked={issueCharge} disabled={processing} onChange={(event) => setIssueCharge(event.target.checked)} />
          <span>Emitir boletos e enviar por e-mail</span>
        </label> : null}
        <span aria-live="polite">{selectedIds.length} selecionado(s)</span>
        <button type="button" className="primary-button compact-button" disabled={!selectedIds.length || processing || !canEmit} onClick={emitSelected}>
          <Send size={16} aria-hidden="true" />
          {processing ? `Processando ${progress}/${selectedIds.length}` : realProduction ? "Emitir NFS-e selecionadas" : "Validar NFS-e selecionadas"}
        </button>
      </div>
    </div>
    {Object.keys(results).length ? <div className={Object.values(results).some((result) => result.status !== "success") ? "form-warning" : "form-success"} role="status">
      {processing ? "Lote em andamento." : "Lote concluido."} {Object.values(results).filter((result) => result.status === "success").length} concluida(s), {Object.values(results).filter((result) => result.status === "pending").length} pendente(s), {Object.values(results).filter((result) => result.status === "error").length} com erro.
    </div> : null}
    <div className="table-wrap"><table data-sort-key="contracts-batch">
      <thead><tr>
        <th className="selection-cell"><input ref={selectAllRef} className="table-checkbox" type="checkbox" aria-label="Selecionar todos os contratos ativos nesta competencia" checked={allSelected} disabled={!eligible.length || processing || !canEmit} onChange={(event) => setSelectedIds(event.target.checked ? eligible.map((contract) => contract.id) : [])} /></th>
        <th data-sort-default="ascending">Cliente</th><th>Servico</th><th>Valor</th><th>Vencimento</th><th>Status</th><th>Automacao</th><th>Acoes</th>
      </tr></thead>
      <tbody>{contracts.length ? contracts.map((contract) => {
        const client = Array.isArray(contract.clients) ? contract.clients[0] : contract.clients;
        const name = client?.legal_name || "-";
        const result = results[contract.id];
        const selectable = eligible.some((item) => item.id === contract.id);
        return <tr key={contract.id}>
          <td className="selection-cell"><input className="table-checkbox" type="checkbox" aria-label={`Selecionar contrato de ${name}, ${formatBrazilianDocument(client?.document)}, ${Number(contract.recurring_amount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`} checked={selectedIds.includes(contract.id)} disabled={!selectable || processing || !canEmit} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...new Set([...current, contract.id])] : current.filter((id) => id !== contract.id))} /></td>
          <td><strong>{name}</strong><div className="muted">{[formatBrazilianDocument(client?.document), getClientLocation(client?.address)].filter(Boolean).join(" - ")}</div>
            {result ? <div className={result.status === "error" ? "table-error-detail" : "muted"}>
              {result.message} {result.documentId ? <a href={`/fiscal/emissao-nfse?competence=${competence}&documentId=${result.documentId}`}>Conferir NFS-e</a> : null}
            </div> : null}
          </td>
          <td>{contract.service_description}</td>
          <td>{Number(contract.recurring_amount).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</td>
          <td>Dia {contract.due_day}</td>
          <td><StatusBadge tone={contract.status === "ativo" ? "success" : "neutral"}>{contract.status}</StatusBadge></td>
          <td>{[contract.auto_generate_financial ? "Financeiro" : "", contract.auto_issue_nfse ? "NFS-e" : "", contract.auto_generate_charge ? "Boleto" : ""].filter(Boolean).join(" · ") || "Manual"}</td>
          <td><RowActionsMenu label={`Acoes do contrato de ${name}`}>
            <a className="ghost-button button-link compact-button" href={`/cadastros/contratos/${contract.id}/editar`}>Editar</a>
            {[{ action: "generate_financial", label: "Gerar financeiro" }, { action: "issue_nfse", label: "Emitir NFS-e" }, { action: "issue_charge", label: "Emitir boleto" }]
              .filter((item) => !importFromInter || item.action !== "issue_charge").map((item) => <form action="/api/cadastros/contratos" method="post" key={item.action}>
              <input type="hidden" name="action" value={item.action} /><input type="hidden" name="contractId" value={contract.id} />
              <input type="hidden" name="competence" value={competence} />
              <button className="ghost-button compact-button" type="submit" disabled={processing || !selectable || (item.action === "issue_charge" && !interActive)}>{item.label}</button>
            </form>)}
          </RowActionsMenu></td>
        </tr>;
      }) : <tr><td colSpan={8}>Nenhum contrato cadastrado.</td></tr>}</tbody>
    </table></div>
  </section>;
}
