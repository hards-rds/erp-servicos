begin;

-- The company-scoped foreign keys already enforce document ownership.
alter table public.fiscal_deliveries
  drop constraint fiscal_deliveries_nfse_document_id_fkey,
  drop constraint fiscal_deliveries_boleto_charge_id_fkey;

create index fiscal_deliveries_company_charge on public.fiscal_deliveries(company_id, boleto_charge_id);

notify pgrst, 'reload schema';
commit;
