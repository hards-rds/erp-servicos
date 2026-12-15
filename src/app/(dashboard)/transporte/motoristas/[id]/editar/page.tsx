import { notFound } from "next/navigation";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { DriverForm, type DriverFormValue } from "@/components/transport/driver-form";
import { createServiceClient } from "@/lib/supabase/server";
import { getTransportContext } from "@/lib/transport/server";

const feedback: Record<string, string> = { saved: "Acesso atualizado.", invalid: "Confira o e-mail e use uma senha de 12 a 72 caracteres.", account_error: "Nao foi possivel criar o acesso. Use um e-mail que ainda nao tenha conta no ERP.", error: "Nao foi possivel atualizar o acesso." };

export default async function EditDriverPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ mobile?: string }> }) {
  const [{ id }, query, context] = await Promise.all([params, searchParams, getTransportContext("motoristas", "editar")]);
  if (!context.ok) notFound();
  const { data } = await context.supabase.from("transport_drivers").select("*").eq("company_id", context.profile.company_id).eq("id", id).maybeSingle();
  if (!data) notFound();
  const admin = ["master", "system_admin"].includes(context.profile.role);
  const { data: account, error: accountError } = admin ? await createServiceClient().from("transport_driver_accounts").select("active").match({ company_id: context.profile.company_id, driver_id: id }).maybeSingle() : { data: null, error: null };
  const message = query.mobile ? feedback[query.mobile] : null;
  return <>
    <PageHeader area="Transporte / Motoristas" title={data.full_name} description="Cadastro do motorista" action={<a className="ghost-button button-link" href="/transporte/motoristas">Voltar</a>} />
    <section className="form-panel page-form-panel"><DriverForm driver={data as DriverFormValue} /></section>
    {admin && !accountError ? <section className="form-panel page-form-panel">
      <h2>Acesso pelo celular</h2>
      {message ? <p className={query.mobile === "saved" ? "form-success" : "form-error"}>{message}</p> : null}
      {account ? <div className="row-actions"><span className={`badge ${account.active ? "success" : "neutral"}`}>{account.active ? "Ativo" : "Pausado"}</span><Link href="/motorista/entrar">Login do motorista</Link></div> : null}
      <form className="form-stack" action="/api/transporte/motoristas/acesso" method="post">
        <input type="hidden" name="driverId" value={id} />
        {!account ? <label>E-mail de login<input type="email" name="email" autoComplete="off" required /></label> : null}
        <label>{account ? "Nova senha" : "Senha inicial"}<input type="password" name="password" autoComplete="new-password" minLength={12} maxLength={72} required /></label>
        <button className="primary-button" type="submit" name="action" value={account ? "reset" : "create"}>{account ? "Alterar senha" : "Criar acesso"}</button>
      </form>
      {account ? <form action="/api/transporte/motoristas/acesso" method="post">
        <input type="hidden" name="driverId" value={id} /><button className="ghost-button" type="submit" name="action" value={account.active ? "pause" : "resume"}>{account.active ? "Pausar acesso" : "Reativar acesso"}</button>
      </form> : null}
    </section> : null}
  </>;
}
