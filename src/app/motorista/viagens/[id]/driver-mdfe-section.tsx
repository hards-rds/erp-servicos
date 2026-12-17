import { Download } from "lucide-react";
import { DriverActionButton } from "@/components/transport/driver-action-button";
import { readMdfeCteSource } from "@/domains/transport/mdfe-cte-source";
import { mdfeAxles, mdfeBodies, mdfeCargoTypes, type MdfeFields } from "@/domains/transport/mdfe-mg";
import type { readDriverMdfe } from "@/lib/transport/driver-mdfe";
import styles from "../../motorista.module.css";

const statusLabels = { rascunho: "Não emitido", enviando: "Autorização pendente", rejeitado: "Rejeitado", autorizado: "Autorizado", encerrando: "Encerramento pendente", encerrado: "Encerrado", cancelado: "Cancelado" };
const messages: Record<string, string> = {
  wait: "Aguarde alguns segundos antes de tentar novamente.", locked: "A ação não está disponível para este MDF-e.",
  certificate: "O escritório precisa cadastrar um certificado A1 ativo da transportadora.",
  error: "Não foi possível concluir a operação. Confira a situação antes de tentar novamente.",
  cte: "A viagem precisa ter exatamente um CT-e rodoviário autorizado em homologação.",
  number: "O mês da chave mudou. Peça ao escritório para conferir esse MDF-e na SVRS."
};

type Props = {
  tripId: string; tripStatus: string; hasTrailer: boolean; destination: string;
  cte: { status: string; authorized_xml?: string; access_key?: string; protocol?: string } | null;
  doc: Awaited<ReturnType<typeof readDriverMdfe>>;
  outcome?: string; unavailable: boolean;
};

export function DriverMdfeSection({ tripId, tripStatus, hasTrailer, destination, cte, doc, outcome, unavailable }: Props) {
  const status = doc?.status ?? "rascunho";
  const pending = status === "enviando" || status === "encerrando";
  const canClose = status === "autorizado" && tripStatus !== "cancelada";
  const editable = (status === "rascunho" || status === "rejeitado") && ["planejada", "carregamento"].includes(tripStatus);
  let source: ReturnType<typeof readMdfeCteSource> | undefined;
  if (cte?.status === "autorizado" && cte.authorized_xml && cte.access_key && cte.protocol) {
    try { source = readMdfeCteSource(cte.authorized_xml, cte.access_key, cte.protocol); } catch { /* Unsupported CT-e */ }
  }
  const fields: Partial<MdfeFields> = { originZip: source?.originZip, destinationZip: source?.destinationZip, ciotIssuer: source?.issuer.document, ...doc?.form_data };
  const download = `/api/motorista/mdfe/${tripId}/download`;
  const record = <input type="hidden" name="tripId" value={tripId} />;
  const field = (key: keyof MdfeFields, label: string, maxLength: number, inputMode: "numeric" | "decimal" | "text" = "text", required = true) => <label>{label}<input name={key} defaultValue={fields[key]} maxLength={maxLength} inputMode={inputMode} required={required} /></label>;
  const select = (key: keyof MdfeFields, label: string, options: Record<string, string>, required = true) => <label>{label}<select name={key} defaultValue={fields[key] || ""} required={required}><option value="">Selecionar</option>{Object.entries(options).map(([value, title]) => <option value={value} key={value}>{title}</option>)}</select></label>;
  return <fieldset className={styles.step} id="mdfe"><legend>MDF-e</legend>
    {unavailable ? <p className="form-error">O MDF-e não está disponível agora.</p> : <>
      <span className={`badge ${status === "autorizado" || status === "encerrado" ? "success" : pending || status === "rejeitado" ? "warning" : "neutral"}`}>{statusLabels[status]}</span>
      {outcome && messages[outcome] ? <p role="status" className="form-error">{messages[outcome]}</p> : null}
      {doc?.last_message ? <p role="status" className={status === "rejeitado" || outcome === "validation" ? "form-error" : "muted"} style={{ whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{doc.last_message}</p> : null}
      {doc?.protocol ? <p>MDF-e {doc.document_number} · Protocolo {doc.protocol}</p> : null}
      {doc?.closure_protocol ? <p>Protocolo de encerramento {doc.closure_protocol}</p> : null}
      {doc?.authorized_xml ? <div className={styles.actions}>
        <a role="button" className="ghost-button button-link" href={download}><Download size={18} /> XML do MDF-e</a>
        {doc.closure_xml ? <a role="button" className="ghost-button button-link" href={`${download}?format=closure`}><Download size={18} /> XML do encerramento</a> : null}
      </div> : null}
      {pending ? <form action="/api/motorista/mdfe" method="post" className={styles.actions}>{record}
        <DriverActionButton action="consult" label="Consultar MDF-e" />
        {doc?.retry_allowed ? <DriverActionButton action="retry" label={status === "encerrando" ? "Reenviar encerramento" : "Reenviar mesmo MDF-e"} secondary /> : null}
      </form> : null}
      {canClose ? <form action="/api/motorista/mdfe" method="post" className={styles.mdfeForm}>{record}
        <label className={styles.mdfeCheck}><input type="checkbox" name="unloaded" value="yes" required /> Confirmo o último descarregamento em {source ? `${source.destination.city}/${source.destination.state}` : destination}.</label>
        <div className={styles.actions}><DriverActionButton action="close" label="Encerrar MDF-e" /></div>
      </form> : null}
      {editable && !source ? <p className="muted">Disponível após a autorização de um CT-e em homologação.</p> : null}
      {editable && source ? <details className={styles.mdfeDetails} open={Boolean(doc)}>
        <summary>Dados do manifesto</summary>
        <form action="/api/motorista/mdfe" method="post" className={styles.mdfeForm}>{record}
          <div className={styles.grid}>
            {select("axles", "Tipo de rodado", mdfeAxles)}{select("body", "Carroceria", mdfeBodies)}
            {hasTrailer ? select("trailerBody", "Carroceria do reboque", mdfeBodies) : null}
            {select("cargoType", "Tipo de carga", mdfeCargoTypes)}{field("ncm", "NCM do produto predominante", 8, "numeric")}
            {field("originZip", "CEP do carregamento", 9, "numeric")}{field("destinationZip", "CEP do descarregamento", 9, "numeric")}
            {source.destination.state !== "MG" ? field("route", "UFs intermediárias (se houver)", 100, "text", false) : null}
            {field("ciot", "CIOT", 12, "numeric")}{field("ciotIssuer", "CPF/CNPJ de quem gerou o CIOT", 18, "numeric")}
            {field("insurer", "Seguradora da transportadora", 30)}{field("insurerDocument", "CNPJ da seguradora", 18, "numeric")}
            {field("policy", "Apólice", 20)}{field("endorsement", "Averbação", 40)}
            {field("pix", "Chave Pix do frete", 60)}<label>Vencimento (se a prazo)<input type="date" name="due" defaultValue={fields.due} /></label>
          </div>
          <details className={styles.mdfeDetails} open={Boolean(fields.tollProvider || fields.tollProof || fields.tollValue || fields.tollMode || fields.tollCategory)}><summary>Vale-pedágio (se houver)</summary><div className={styles.grid}>
            {field("tollProvider", "CNPJ do fornecedor", 18, "numeric", false)}{field("tollProof", "Comprovante", 20, "text", false)}{field("tollValue", "Valor do vale-pedágio", 16, "decimal", false)}
            {select("tollMode", "Tipo de vale-pedágio", { "01": "TAG", "04": "Leitura de placa" }, false)}
            {select("tollCategory", "Categoria por eixos", { "02": "2 eixos", "04": "3 eixos", "06": "4 eixos", "07": "5 eixos", "08": "6 eixos", "10": "7 eixos", "11": "8 eixos", "12": "9 eixos", "13": "10 eixos", "14": "Mais de 10 eixos" }, false)}
          </div></details>
          <div className={styles.actions}><DriverActionButton action="issue" label="Emitir MDF-e em homologação" /></div>
        </form>
      </details> : null}
    </>}
  </fieldset>;
}
