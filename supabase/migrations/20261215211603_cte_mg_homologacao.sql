-- The signed XML and SEFAZ protocol can only be written through the server's CT-e actions.
drop policy cte_documents_company_access on public.cte_documents;
revoke all on public.cte_documents from public, anon, authenticated;
grant select on public.cte_documents to authenticated;
grant select, insert, update, delete on public.cte_documents to service_role;

create policy cte_documents_company_read on public.cte_documents
for select to authenticated
using (public.company_match(company_id) and (select public.app_has_permission('fiscal.cte', 'visualizar')));

-- Competing drafts can exist, but the same trip cannot be transmitted twice.
create unique index cte_documents_one_submission_per_trip
on public.cte_documents (company_id, trip_id)
where environment = 'homologacao' and access_key is not null and status <> 'cancelado';
