import { NextRequest, NextResponse } from "next/server";
import { requireCompanyPermission, writeCompanyAudit } from "@/lib/auth/api-access";
import { createServiceClient } from "@/lib/supabase/server";
import { parseCopyEmails } from "@/lib/email/recipients";
import { gmailForCompany } from "@/lib/email/gmail-transport";
import { parseFiscalSubject, withFiscalSubject } from "@/lib/email/fiscal-subject";

export const runtime = "nodejs";

function read(formData: FormData, key: string) {
  return String(formData.get(key) || "").trim();
}

export async function POST(request: NextRequest) {
  const access = await requireCompanyPermission({ module: "configuracoes.emails", action: "configurar", roles: ["master", "system_admin"] });
  if (!access.ok) {
    if (access.reason === "unauthorized") return NextResponse.redirect(new URL("/login", request.url), 303);
    return NextResponse.redirect(new URL(`/configuracoes/emails?status=${access.reason === "forbidden" ? "forbidden" : "profile_error"}`, request.url), 303);
  }
  const { profile } = access;

  const formData = await request.formData();
  const provider = read(formData, "provider").toLowerCase();
  const emailFrom = read(formData, "emailFrom");
  const replyTo = read(formData, "replyTo");
  let copyEmails: string[];
  try { copyEmails = parseCopyEmails(read(formData, "copyEmails")); } catch {
    return NextResponse.redirect(new URL("/configuracoes/emails?status=invalid_copy_emails", request.url), 303);
  }
  if (!["resend", "sendgrid", "gmail", ""].includes(provider) || !emailFrom) {
    return NextResponse.redirect(new URL("/configuracoes/emails?status=invalid", request.url), 303);
  }
  if (provider === "gmail" && gmailForCompany(profile.company_id)?.sender !== emailFrom.toLowerCase()) {
    return NextResponse.redirect(new URL("/configuracoes/emails?status=gmail_invalid", request.url), 303);
  }
  const subjectField = formData.get("fiscalSubject");
  let subject: string | undefined;
  try {
    if (subjectField !== null) {
      if (typeof subjectField !== "string") throw new Error("Assunto invalido.");
      subject = parseFiscalSubject(subjectField);
    }
  } catch {
    return NextResponse.redirect(new URL("/configuracoes/emails?status=invalid_subject", request.url), 303);
  }

  const service = createServiceClient();
  const { data: existing, error: lookupError } = await service
    .from("email_settings")
    .select("id,templates")
    .eq("company_id", profile.company_id)
    .maybeSingle();
  if (lookupError) return NextResponse.redirect(new URL("/configuracoes/emails?status=error", request.url), 303);
  const payload = {
    company_id: profile.company_id,
    provider,
    email_from: emailFrom,
    reply_to: replyTo || null,
    copy_emails: copyEmails,
    ...(subject !== undefined ? { templates: withFiscalSubject(existing?.templates, subject) } : {}),
    updated_at: new Date().toISOString()
  };
  const { error } = existing?.id
    ? await service.from("email_settings").update(payload).eq("id", existing.id).eq("company_id", profile.company_id)
    : await service.from("email_settings").insert(payload);

  if (!error) await writeCompanyAudit({ companyId: profile.company_id, actorId: profile.id, entity: "email_settings", entityId: existing?.id || null, action: "configure", metadata: { provider, emailFrom } });

  return NextResponse.redirect(new URL(`/configuracoes/emails?status=${error ? "error" : "saved"}`, request.url), 303);
}
