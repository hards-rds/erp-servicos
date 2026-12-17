begin;

create table public.mdfe_pilot_documents (
  company_id uuid not null check (company_id = '464d6c9f-7d2d-4fb0-95a2-3261600396b1'),
  trip_id uuid not null,
  cte_id uuid not null unique,
  environment text not null default 'homologacao' check (environment = 'homologacao'),
  document_number integer generated always as identity (maxvalue 999999999) unique,
  status text not null default 'rascunho' check (status in ('rascunho', 'enviando', 'rejeitado', 'autorizado', 'encerrando', 'encerrado', 'cancelado')),
  access_key text unique check (access_key ~ '^31[0-9]{18}58[0-9]{22}$'),
  signed_xml text,
  authorized_xml text,
  protocol text check (protocol ~ '^[0-9]{15}$'),
  closure_request_xml text,
  closure_xml text,
  closure_protocol text check (closure_protocol ~ '^[0-9]{15}$'),
  last_message text,
  retry_allowed boolean not null default false,
  form_data jsonb not null default '{}'::jsonb,
  lock_until timestamptz not null default '-infinity',
  revision integer not null default 0,
  primary key (company_id, trip_id),
  foreign key (company_id, trip_id) references public.transport_trips(company_id, id),
  foreign key (company_id, cte_id) references public.cte_documents(company_id, id),
  check (status not in ('enviando', 'autorizado', 'encerrando', 'encerrado', 'cancelado') or (access_key is not null and signed_xml is not null)),
  check (status not in ('autorizado', 'encerrando', 'encerrado', 'cancelado') or (protocol is not null and authorized_xml is not null)),
  check (status <> 'encerrando' or closure_request_xml is not null),
  check (status <> 'encerrado' or closure_protocol is not null)
);

alter table public.mdfe_pilot_documents enable row level security;
revoke all on public.mdfe_pilot_documents from public, anon, authenticated;
grant select, insert, update on public.mdfe_pilot_documents to service_role;

commit;
