"use client";

import { useState, type FormEvent } from "react";
import { Save } from "lucide-react";

export function InterBillingSettings({ enabled, automaticSend, canConfigure, canSend }: {
  enabled: boolean; automaticSend: boolean; canConfigure: boolean; canSend: boolean;
}) {
  const [importFromInter, setImportFromInter] = useState(enabled);
  const [automatic, setAutomatic] = useState(automaticSend);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !canConfigure || (importFromInter && automatic && !canSend)) return;
    if (!window.confirm(importFromInter
      ? `Usar somente boletos gerados pelo Inter? O ERP nao emitira novos boletos.${automatic ? "\nNovas notas autorizadas serao enviadas com o boleto vinculado. Notas antigas nao serao reenviadas." : ""}`
      : "Permitir que o ERP emita novos boletos? Confira se a recorrencia no Inter foi ajustada para evitar duplicidade.")) return;

    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/billing/inter/recorrentes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "configure", enabled: importFromInter, automaticSend: importFromInter && automatic })
      });
      const { message } = await response.json();
      setFeedback({ ok: response.ok, message });
    } catch {
      setFeedback({ ok: false, message: "Nao foi possivel confirmar a alteracao. Atualize a pagina antes de tentar novamente." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="form-panel">
      <h2>Parametros de cobranca do Inter</h2>
      <form className="form-stack" onSubmit={save}>
        <label>Origem das cobrancas
          <select value={importFromInter ? "inter" : "system"} disabled={saving || !canConfigure} onChange={event => {
            setImportFromInter(event.target.value === "inter");
            if (event.target.value === "system") setAutomatic(false);
          }}>
            <option value="system">Emitir boletos pelo ERP</option>
            <option value="inter">Gerados no Inter: somente importar</option>
          </select>
        </label>
        <label className="checkbox-row">
          <input type="checkbox" checked={automatic} disabled={saving || !importFromInter || !canConfigure || !canSend} onChange={event => setAutomatic(event.target.checked)} />
          <span>Enviar automaticamente a nota autorizada e o boleto vinculado</span>
        </label>
        {feedback ? <div role="status" className={feedback.ok ? "form-success" : "form-error"}>{feedback.message}</div> : null}
        <div className="table-actions">
          <button className="primary-button" type="submit" disabled={saving || !canConfigure || (importFromInter && automatic && !canSend)}>
            <Save size={16} aria-hidden="true" />{saving ? "Salvando" : "Salvar modo de cobranca"}
          </button>
        </div>
      </form>
    </section>
  );
}
