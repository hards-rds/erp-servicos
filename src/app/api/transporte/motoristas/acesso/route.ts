import { NextRequest, NextResponse } from "next/server";
import { writeCompanyAudit } from "@/lib/auth/api-access";
import { createServiceClient } from "@/lib/supabase/server";
import { transportUuid } from "@/lib/transport/driver-access";
import { getTransportContext } from "@/lib/transport/server";

export async function POST(request: NextRequest) {
  const access = await getTransportContext("motoristas", "editar");
  if (!access.ok || !["master", "system_admin"].includes(access.profile.role)) return new NextResponse(null, { status: 403 });
  const form = await request.formData();
  const id = String(form.get("driverId") || "");
  const action = String(form.get("action") || "");
  if (!transportUuid.test(id)) return new NextResponse(null, { status: 400 });
  const redirect = (status: string) => NextResponse.redirect(new URL(`/transporte/motoristas/${id}/editar?mobile=${status}`, request.url), 303);
  const db = createServiceClient();
  const scope = { company_id: access.profile.company_id, driver_id: id };
  const [{ data: driver }, { data: account, error: accountError }] = await Promise.all([
    db.from("transport_drivers").select("id,full_name").match({ company_id: scope.company_id, id }).maybeSingle(),
    db.from("transport_driver_accounts").select("user_id").match(scope).maybeSingle()
  ]);
  if (!driver || accountError) return redirect("error");
  const password = String(form.get("password") || "");
  if (["create", "reset"].includes(action) && (password.length < 12 || password.length > 72)) return redirect("invalid");

  if (action === "create" && !account) {
    const email = String(form.get("email") || "").trim().toLowerCase();
    if (email.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)) return redirect("invalid");
    const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true });
    if (error || !data.user) return redirect("account_error");
    const { error: linkError } = await db.from("transport_driver_accounts").insert({ ...scope, user_id: data.user.id });
    if (linkError) { await db.auth.admin.deleteUser(data.user.id); return redirect("error"); }
  } else if (action === "reset" && account) {
    const { error } = await db.auth.admin.updateUserById(account.user_id, { password });
    if (error) return redirect("error");
  } else if (account && ["pause", "resume"].includes(action)) {
    const { error } = await db.from("transport_driver_accounts").update({ active: action === "resume" }).match(scope);
    if (error) return redirect("error");
  } else return redirect("invalid");
  await writeCompanyAudit({ companyId: scope.company_id, actorId: access.profile.id, entity: "transport_driver", entityId: id, action: `mobile_${action}` });
  return redirect("saved");
}
