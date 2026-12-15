import "server-only";

import { after } from "next/server";
import { cteTestEmailDestination } from "@/domains/transport/cte-email";
import { logFiscalEmail, sendFiscalDocumentEmail } from "@/lib/email/fiscal-email";
import type { EmailResult } from "@/lib/email/fiscal-transports";
import { buildDacte } from "@/lib/pdf/dacte";
import type { createServiceClient } from "@/lib/supabase/server";

type Db = ReturnType<typeof createServiceClient>;
const internalDestination = () => cteTestEmailDestination("homologacao", process.env.CTE_HOMOLOGATION_EMAIL_ENABLED === "true");

export async function enqueueCteEmail(db: Db, companyId: string, cteId: string) {
  if (!internalDestination()) return;
  const { error } = await db.from("cte_homologation_emails").upsert({ company_id: companyId, cte_id: cteId }, { onConflict: "company_id,cte_id", ignoreDuplicates: true });
  if (error) { console.error("cte_email_queue_failed", { cteId }); return; }
  after(async () => { await deliverCteEmail(db, companyId, cteId); });
}

export async function deliverCteEmail(db: Db, companyId: string, cteId: string) {
  const to = internalDestination();
  if (!to) return;
  const { data: doc } = await db.from("cte_documents").select("authorized_xml,access_key,document_number,protocol").match({ company_id: companyId, id: cteId, status: "autorizado", environment: "homologacao", issue_state: "MG" }).maybeSingle();
  if (!doc?.authorized_xml || !doc.protocol || !/^\d{44}$/.test(doc.access_key || "")) return;
  const stamp = new Date().toISOString();
  const { data: claimed } = await db.from("cte_homologation_emails").update({ status: "enviando", error_message: null, updated_at: stamp }).match({ company_id: companyId, cte_id: cteId }).in("status", ["pendente", "erro"]).select("cte_id").maybeSingle();
  if (!claimed) return;

  const subject = `[HOMOLOGACAO] CT-e ${doc.document_number}`;
  let result: EmailResult = { ok: false, provider: "none", error: "Nao foi possivel gerar os anexos." };
  try {
    const pdf = await buildDacte(doc.authorized_xml);
    try {
      result = await sendFiscalDocumentEmail({ companyId, to, mode: "cte_homologation", idempotencyKey: `cte-hml/${doc.access_key}`, subject, html: "<p>Teste interno de CT-e em homologacao, sem valor fiscal.</p><p>O XML autorizado e o DACTE seguem em anexo.</p>", attachments: [
        { filename: `CTe-${doc.access_key}.xml`, content: Buffer.from(doc.authorized_xml, "utf8"), contentType: "application/xml" },
        { filename: `DACTE-${doc.access_key}.pdf`, content: pdf, contentType: "application/pdf" }
      ] });
    } catch {
      result = { ok: false, provider: "unknown", uncertain: true, error: "O provedor nao confirmou a entrega." };
    }
  } finally {
    await db.from("cte_homologation_emails").update({ status: result.ok ? "enviado" : result.uncertain ? "incerto" : "erro", error_message: result.ok ? null : result.uncertain ? "Envio nao confirmado; confira a caixa interna." : "Confira o provedor de e-mail da empresa e tente novamente.", updated_at: new Date().toISOString() }).match({ company_id: companyId, cte_id: cteId, status: "enviando", updated_at: stamp });
    await logFiscalEmail({ companyId, recipient: to, subject, result, metadata: { flow: "cte_homologacao", cteId } });
  }
}
