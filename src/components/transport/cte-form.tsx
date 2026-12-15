import { Check, Save } from "lucide-react";
import type { CteIbsCbsData } from "@/domains/fiscal/ibs-cbs";

export type CteFormValue = {
  id: string; series: number; document_number: number | null; operation_nature: string;
  cfop: string; freight_value: number | string; amount_receivable: number | string;
  tax_data?: { cst?: string; baseAmount?: number; rate?: number; amount?: number; ibsCbs?: Partial<CteIbsCbsData> } | null;
};

export function CteForm({ document, crt }: { document: CteFormValue; crt: string }) {
  const tax = document.tax_data || {};
  const ibs = tax.ibsCbs || {};
  return <form className="form-stack" action="/api/fiscal/cte" method="post">
    <input type="hidden" name="cteId" value={document.id} />
    <div className="form-grid">
      <label>Serie<input name="series" type="number" min="1" max="889" defaultValue={document.series} readOnly={Boolean(document.document_number)} required /></label>
      <label>CFOP<input name="cfop" defaultValue={document.cfop} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required /></label>
      <label>Natureza da operacao<input name="operationNature" defaultValue={document.operation_nature} maxLength={60} required /></label>
      <label>Valor do frete<input name="freightValue" inputMode="decimal" defaultValue={document.freight_value} required /></label>
      <label>Valor a receber<input name="amountReceivable" inputMode="decimal" defaultValue={document.amount_receivable} required /></label>
    </div>
    {crt !== "1" || ibs.ibsCbsCst ? <details open={crt !== "1"}>
      <summary>Tributacao</summary>
      {crt !== "1" ? <fieldset><legend>ICMS</legend><div className="form-grid">
        <label>CST<input name="taxCst" defaultValue={tax.cst || ""} maxLength={2} placeholder="00" /></label>
        <label>Base de calculo<input name="taxBaseAmount" inputMode="decimal" defaultValue={tax.baseAmount ?? ""} /></label>
        <label>Aliquota (%)<input name="taxRate" inputMode="decimal" defaultValue={tax.rate ?? ""} /></label>
        <label>Valor do ICMS<input name="taxAmount" inputMode="decimal" defaultValue={tax.amount ?? ""} /></label>
      </div></fieldset> : null}
      <fieldset><legend>IBS e CBS</legend><div className="form-grid">
        <label>CST IBS/CBS<input name="ibsCbsCst" inputMode="numeric" pattern="[0-9]{3}" maxLength={3} defaultValue={ibs.ibsCbsCst || ""} /></label>
        <label>Classificacao tributaria<input name="ibsCbsTaxClass" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} defaultValue={ibs.ibsCbsTaxClass || ""} /></label>
        <label>Base de calculo<input name="ibsCbsBaseAmount" inputMode="decimal" defaultValue={ibs.baseAmount ?? document.freight_value} /></label>
        <label>IBS estadual (%)<input name="ibsStateRate" inputMode="decimal" defaultValue={ibs.ibsStateRate ?? 0.1} /></label>
        <label>IBS municipal (%)<input name="ibsMunicipalRate" inputMode="decimal" defaultValue={ibs.ibsMunicipalRate ?? 0} /></label>
        <label>CBS (%)<input name="cbsRate" inputMode="decimal" defaultValue={ibs.cbsRate ?? 0.9} /></label>
      </div></fieldset>
    </details> : null}
    <div className="row-actions">
      <button className="primary-button" type="submit" name="action" value="validate"><Check size={16} /> Validar CT-e</button>
      <button className="ghost-button" type="submit" name="action" value="update"><Save size={16} /> Salvar rascunho</button>
    </div>
  </form>;
}
