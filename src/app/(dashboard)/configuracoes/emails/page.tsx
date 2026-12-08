import { PageHeader } from "@/components/layout/page-header";
import { Send } from "lucide-react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { gmailForCompany } from "@/lib/email/gmail-transport";
import { GMAIL_TEST_RECIPIENT } from "@/lib/email/gmail-test-message";
import { FISCAL_SUBJECT_MAX_LENGTH, fiscalSubject } from "@/lib/email/fiscal-subject";

type EmailsPageProps = {
  searchParams?: Promise<{ status?: string }>;
};

const statusMessages: Record<string, { kind: "success" | "error"; text: string }> = {
  saved: { kind: "success", text: "Configuracao de email salva." },
  invalid: { kind: "error", text: "Informe um remetente e um provedor valido." },
  gmail_invalid: { kind: "error", text: "Use a conta autorizada no Gmail OAuth para esta empresa." },
  gmail_test_sent: { kind: "success", text: `Teste aceito pelo Gmail para ${GMAIL_TEST_RECIPIENT}, com dois PDFs ficticios.` },
  gmail_test_uncertain: { kind: "error", text: "O Gmail nao confirmou o envio do teste. Confira a caixa do financeiro antes de tentar novamente." },
  gmail_test_error: { kind: "error", text: "O Gmail recusou o teste. Confira as credenciais OAuth de producao." },
  gmail_test_pdf_error: { kind: "error", text: "Nao foi possivel preparar os PDFs ficticios. Nenhum e-mail foi enviado." },
  invalid_copy_emails: { kind: "error", text: "Informe ate 20 e-mails de acompanhamento validos, separados por virgula ou ponto e virgula." },
  invalid_subject: { kind: "error", text: `Informe um assunto de ate ${FISCAL_SUBJECT_MAX_LENGTH} caracteres, em uma unica linha.` },
  error: { kind: "error", text: "Nao foi possivel salvar a configuracao." },
  forbidden: { kind: "error", text: "Apenas usuarios master podem configurar emails." },
  profile_error: { kind: "error", text: "Seu usuario nao esta ativo ou vinculado a uma empresa." }
};

export default async function EmailsPage({ searchParams }: EmailsPageProps) {
  const params = await searchParams;
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = user
    ? await supabase.from("profiles").select("company_id,role,active").eq("id", user.id).maybeSingle()
    : { data: null };
  const { data: settings } = profile?.company_id
    ? await supabase
      .from("email_settings")
      .select("provider,email_from,reply_to,copy_emails,templates")
      .eq("company_id", profile.company_id)
      .maybeSingle()
    : { data: null };
  const message = params?.status ? statusMessages[params.status] : null;
  const gmail = profile?.company_id ? gmailForCompany(profile.company_id) : null;
  const showGmail = settings?.provider === "gmail" || Boolean(gmail);
  const canTestGmail = gmail?.sender === GMAIL_TEST_RECIPIENT && settings?.provider === "gmail"
    && settings.email_from?.trim().toLowerCase() === gmail.sender
    && profile?.active !== false && ["master", "system_admin"].includes(profile?.role || "");

  return (
    <>
      <PageHeader
        area="Configuracoes / E-mails"
        title="E-mails"
        description="Remetente, assunto fiscal e copias de acompanhamento."
      />
      {message ? (
        <div className={message.kind === "success" ? "form-success" : "form-error"}>
          {message.text}
        </div>
      ) : null}
      <section className="form-panel">
        <h2>Parametros de envio</h2>
        <form className="form-stack" action="/api/configuracoes/emails" method="post">
          <label>
            Provedor
            <select name="provider" defaultValue={settings?.provider || (process.env.EMAIL_PROVIDER === "sendgrid" ? "sendgrid" : "resend")}>
              <option value="resend">Resend</option>
              <option value="sendgrid">SendGrid</option>
              {showGmail ? <option value="gmail">Gmail (OAuth)</option> : null}
            </select>
          </label>
          <label>
            Remetente
            <input name="emailFrom" defaultValue={settings?.email_from || process.env.EMAIL_FROM || ""} placeholder="financeiro@empresa.com" />
          </label>
          <label>
            Responder para
            <input name="replyTo" defaultValue={settings?.reply_to || process.env.EMAIL_REPLY_TO || ""} placeholder="atendimento@empresa.com" />
          </label>
          <div className="form-stack" role="group" aria-labelledby="fiscal-email-settings-heading">
            <h3 id="fiscal-email-settings-heading">Envio fiscal</h3>
            <label>
              Assunto dos e-mails fiscais
              <input name="fiscalSubject" defaultValue={fiscalSubject(settings?.templates)} maxLength={FISCAL_SUBJECT_MAX_LENGTH} placeholder="Assunto padrao" />
            </label>
            <label>
              E-mails de acompanhamento (copia oculta)
              <textarea name="copyEmails" defaultValue={(settings?.copy_emails || []).join("; ")} placeholder="gestor@empresa.com; financeiro@empresa.com" />
            </label>
          </div>
          <button className="primary-button" type="submit">Salvar</button>
        </form>
      </section>
      {canTestGmail ? (
        <section className="form-panel">
          <h2>Teste do Gmail</h2>
          <p>{GMAIL_TEST_RECIPIENT}</p>
          <form action="/api/configuracoes/emails/teste" method="post">
            <button className="ghost-button" type="submit"><Send size={16} aria-hidden="true" /> Enviar teste com dois PDFs</button>
          </form>
        </section>
      ) : null}
    </>
  );
}
