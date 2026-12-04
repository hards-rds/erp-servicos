import { PageHeader } from "@/components/layout/page-header";
import { ContractsBatchTable, type ContractRow } from "@/components/contracts/contracts-batch-table";
import { CompetenceFilter } from "@/components/ui/competence-filter";
import { resolveCompetence } from "@/lib/dates/competence";
import { fetchAllReportRows } from "@/lib/reports/fetch-all";
import { createServerSupabaseClient, createServiceClient } from "@/lib/supabase/server";

type ContratosPageProps = {
  searchParams?: Promise<{ status?: string; competence?: string }>;
};

const statusMessages: Record<string, { kind: "success" | "error"; text: string }> = {
  created: { kind: "success", text: "Contrato cadastrado com sucesso." },
  updated: { kind: "success", text: "Contrato atualizado. A nota rejeitada ja pode ser processada novamente." },
  financial_generated: { kind: "success", text: "Entrada financeira da competencia gerada e adicionada ao fluxo de caixa." },
  charge_issued: { kind: "success", text: "Cobranca enviada ao Banco Inter para processamento." },
  charge_error: { kind: "error", text: "O Banco Inter nao processou a cobranca. Consulte Boletos/Cobrancas." },
  inter_inactive: { kind: "error", text: "Banco Inter inativo. A emissao fiscal continua disponivel normalmente." },
  inter_import_mode: { kind: "error", text: "Esta empresa utiliza boletos gerados pelo banco. Importe o boleto existente em Boletos e cobrancas." },
  plan_limit: { kind: "error", text: "O limite de contratos e matriculas do plano foi atingido. Consulte Assinatura e plano." },
  feature_unavailable: { kind: "error", text: "Este recurso exige o plano Pro ou Enterprise. Consulte Assinatura e plano." },
  generate_error: { kind: "error", text: "Nao foi possivel preparar o lancamento desta competencia." },
  inactive: { kind: "error", text: "Somente contratos ativos geram fluxo recorrente." },
  fiscal_invalid: {
    kind: "error",
    text: "Para emitir NFS-e, informe o codigo nacional do servico com 6 digitos."
  },
  invalid: { kind: "error", text: "Revise cliente, servico, valor e dia de vencimento." },
  error: { kind: "error", text: "Nao foi possivel cadastrar o contrato agora." },
  profile_error: { kind: "error", text: "Seu usuario ainda nao esta vinculado a uma empresa." }
};

function getClientName(contract: ContractRow) {
  const client = Array.isArray(contract.clients) ? contract.clients[0] : contract.clients;
  return client?.legal_name || "-";
}

export default async function ContratosPage({ searchParams }: ContratosPageProps) {
  const params = await searchParams;
  const competence = resolveCompetence(params?.competence);
  const supabase = await createServerSupabaseClient();
  const {
    data: { user }
  } = await supabase.auth.getUser();
  const { data: profile } = user
    ? await supabase.from("profiles").select("company_id").eq("id", user.id).maybeSingle()
    : { data: null };
  const { data: company } = profile?.company_id
    ? await supabase.from("companies").select("service_segment").eq("id", profile.company_id).maybeSingle()
    : { data: null };

  if (company?.service_segment === "otica") {
    return (
      <>
        <PageHeader
          area="Cadastros / Contratos"
          title="Contratos indisponiveis"
          description="Para oticas, o fluxo principal fica em vendas, estoque, clientes e servicos pontuais."
          action={<a className="primary-button button-link" href="/operacao/vendas">Ir para vendas</a>}
        />
        <section className="form-panel">
          <h2>Modulo oculto para oticas</h2>
          <p className="muted">
            Este ambiente esta configurado como otica, entao contratos recorrentes foram removidos da operacao diaria.
          </p>
        </section>
      </>
    );
  }

  const service = createServiceClient();
  const [contracts, { data: interCredential }, { data: canEmit }, { data: billingSettings }] = profile?.company_id
    ? await Promise.all([
      fetchAllReportRows<ContractRow>((from, to) => supabase
        .from("contracts")
        .select("id,client_id,service_description,recurring_amount,periodicity,due_day,starts_at,status,auto_generate_financial,auto_issue_nfse,auto_generate_charge,fiscal_service_data,notes,clients(legal_name,document,address)")
        .eq("company_id", profile.company_id)
        .order("id")
        .range(from, to) as unknown as PromiseLike<{ data: ContractRow[] | null; error: unknown }>),
      service.from("api_credentials")
        .select("id")
        .eq("company_id", profile.company_id)
        .eq("provider", "banco_inter")
        .eq("active", true)
        .maybeSingle(),
      supabase.rpc("app_has_permission", { permission_module: "fiscal.nfse", permission_action: "emitir" }),
      supabase.from("billing_dispatch_settings").select("import_inter_recurring,automatic_send").eq("company_id", profile.company_id).maybeSingle()
    ])
    : [[], { data: null }, { data: false }, { data: null }];
  const allContracts = ((contracts || []) as ContractRow[]).sort((left, right) =>
    getClientName(left).localeCompare(getClientName(right), "pt-BR", { sensitivity: "base", numeric: true })
  );
  const message = params?.status ? statusMessages[params.status] : null;
  const realProduction = process.env.NFSE_ENV === "production"
    && process.env.NFSE_PRODUCTION_ENABLED === "true"
    && process.env.NFSE_REAL_EMISSION === "true";

  return (
    <>
      <PageHeader
        area="Cadastros / Contratos"
        title="Contratos recorrentes"
        description="Gere o financeiro, a NFS-e ou o boleto separadamente em cada competencia."
        action={<a className="primary-button button-link" href="/cadastros/contratos/novo">Novo contrato</a>}
      />
      <CompetenceFilter value={competence} pathname="/cadastros/contratos" />
      {message ? (
        <div className={message.kind === "success" ? "form-success" : "form-error"}>{message.text}</div>
      ) : null}
      <ContractsBatchTable key={competence} contracts={allContracts} competence={competence} canEmit={Boolean(canEmit)} realProduction={realProduction}
        interActive={Boolean(interCredential)} importFromInter={billingSettings?.import_inter_recurring === true}
        automaticInterDelivery={billingSettings?.import_inter_recurring === true && billingSettings.automatic_send === true} />
    </>
  );
}
