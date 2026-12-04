import { NextRequest, NextResponse } from "next/server";
import { requireCompanyPermission, writeCompanyAudit } from "@/lib/auth/api-access";
import { gmailForCompany, sendWithGmail } from "@/lib/email/gmail-transport";
import { GMAIL_TEST_RECIPIENT, gmailTestMessage } from "@/lib/email/gmail-test-message";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const back = (status: string) =>
    NextResponse.redirect(new URL(`/configuracoes/emails?status=${status}`, request.url), 303);
  const sameOrigin = request.headers.get("sec-fetch-site") === "same-origin"
    || request.headers.get("origin") === request.nextUrl.origin;
  if (!sameOrigin) {
    return NextResponse.json({ error: "Origem nao autorizada." }, { status: 403 });
  }
  const access = await requireCompanyPermission({ module: "configuracoes.emails", action: "configurar", roles: ["master", "system_admin"] });
  if (!access.ok) {
    if (access.reason === "unauthorized") return NextResponse.redirect(new URL("/login", request.url), 303);
    return back("forbidden");
  }
  const { profile, supabase } = access;
  const credentials = gmailForCompany(profile.company_id);
  if (credentials?.sender !== GMAIL_TEST_RECIPIENT) return back("gmail_invalid");
  const { data: settings, error } = await supabase.from("email_settings")
    .select("provider,email_from").eq("company_id", profile.company_id).maybeSingle();
  if (error || settings?.provider !== "gmail" || settings.email_from?.trim().toLowerCase() !== credentials.sender) {
    return back("gmail_invalid");
  }

  let message;
  try {
    message = await gmailTestMessage();
  } catch {
    return back("gmail_test_pdf_error");
  }
  const result = await sendWithGmail({ credentials, ...message });
  const status = result.ok ? "gmail_test_sent" : result.uncertain ? "gmail_test_uncertain" : "gmail_test_error";
  await writeCompanyAudit({
    companyId: profile.company_id,
    actorId: profile.id,
    entity: "email_settings",
    action: "gmail_test_send",
    metadata: { status, providerMessageId: result.messageId, error: result.error }
  });
  return back(status);
}
