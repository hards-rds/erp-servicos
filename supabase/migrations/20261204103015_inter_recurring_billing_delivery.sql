begin;

alter table public.clients add column if not exists billing_copy_emails text[] not null default '{}';
alter table public.email_settings add column if not exists copy_emails text[] not null default '{}';

create table public.billing_dispatch_settings (
  company_id uuid primary key references public.companies(id),
  import_inter_recurring boolean not null default false,
  automatic_send boolean not null default false,
  updated_at timestamptz not null default now(),
  check (not automatic_send or import_inter_recurring)
);
alter table public.billing_dispatch_settings enable row level security;
create policy billing_dispatch_settings_read on public.billing_dispatch_settings for select to authenticated
  using (public.company_match(company_id));
grant select on public.billing_dispatch_settings to authenticated;
grant all on public.billing_dispatch_settings to service_role;

create unique index boleto_one_external_per_entry on public.boleto_charges(company_id, financial_entry_id)
  where external_id is not null and status <> 'cancelada';
create unique index nfse_documents_company_id_pair on public.nfse_documents(company_id, id);
create unique index boleto_charges_company_id_pair on public.boleto_charges(company_id, id);

create table public.fiscal_deliveries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  nfse_document_id uuid not null references public.nfse_documents(id),
  boleto_charge_id uuid not null references public.boleto_charges(id),
  status text not null default 'preparando'
    check (status in ('preparando', 'enviando', 'enviado', 'erro', 'incerto')),
  recipient text,
  copy_emails text[] not null default '{}',
  provider_message_id text,
  error_message text,
  claim_token uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  foreign key (company_id, nfse_document_id) references public.nfse_documents(company_id, id),
  foreign key (company_id, boleto_charge_id) references public.boleto_charges(company_id, id),
  unique(company_id, nfse_document_id, boleto_charge_id)
);
create index fiscal_deliveries_company_created on public.fiscal_deliveries(company_id, created_at desc);
alter table public.fiscal_deliveries enable row level security;
create policy fiscal_deliveries_read on public.fiscal_deliveries for select to authenticated
  using (public.company_match(company_id) and (
    public.app_has_permission('financeiro.cobrancas', 'visualizar')
    or public.app_has_permission('fiscal.notas', 'visualizar')
  ));
revoke all on public.fiscal_deliveries, public.billing_dispatch_settings from anon, authenticated;
grant select on public.billing_dispatch_settings to authenticated;
grant select on public.fiscal_deliveries to authenticated;
grant all on public.fiscal_deliveries to service_role;

-- Preserve known successful combined deliveries from the previous email flow.
insert into public.fiscal_deliveries(company_id, nfse_document_id, boleto_charge_id, status,
  recipient, provider_message_id, created_at, updated_at, sent_at)
select distinct on (log.company_id, document.id, charge.id)
  log.company_id, document.id, charge.id, 'enviado', log.recipient, log.provider_message_id,
  log.created_at, log.created_at, log.created_at
from public.email_logs log
join public.nfse_documents document on document.id::text = log.metadata->>'nfseDocumentId'
  and document.company_id = log.company_id
join public.boleto_charges charge on charge.id::text = log.metadata->>'boletoChargeId'
  and charge.company_id = log.company_id and charge.financial_entry_id = document.financial_entry_id
where log.status = 'enviado' and log.metadata->>'combined' = 'true'
order by log.company_id, document.id, charge.id, log.created_at desc
on conflict (company_id, nfse_document_id, boleto_charge_id) do nothing;

commit;
