-- Reserve each request before calling the national read-only service.
create table public.nfe_dfe_lookup_limits (
  cnpj text not null check (cnpj ~ '^[0-9]{14}$'),
  environment smallint not null check (environment in (1, 2)),
  attempts timestamptz[] not null default '{}',
  lease_id uuid,
  lease_until timestamptz,
  blocked_until timestamptz,
  primary key (cnpj, environment)
);

alter table public.nfe_dfe_lookup_limits enable row level security;
revoke all on public.nfe_dfe_lookup_limits from public, anon, authenticated, service_role;

create function public.reserve_nfe_dfe_lookup(p_cnpj text, p_environment smallint, p_lease_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.nfe_dfe_lookup_limits%rowtype;
  stamp timestamptz := pg_catalog.clock_timestamp();
  recent timestamptz[];
begin
  if p_lease_id is null then raise exception 'missing lease'; end if;
  insert into public.nfe_dfe_lookup_limits(cnpj, environment)
    values (p_cnpj, p_environment) on conflict do nothing;
  select * into strict entry from public.nfe_dfe_lookup_limits
    where cnpj = p_cnpj and environment = p_environment for update;
  stamp := pg_catalog.clock_timestamp();

  if entry.blocked_until > stamp then return 'blocked'; end if;
  if entry.lease_until > stamp then return 'busy'; end if;
  -- A crashed request may have received a 656 without recording it.
  if entry.lease_id is not null and entry.lease_until > stamp - interval '1 hour' then return 'blocked'; end if;

  recent := array(
    select tried_at from pg_catalog.unnest(entry.attempts) as t(tried_at)
      where tried_at > stamp - interval '1 hour'
  );
  if pg_catalog.cardinality(recent) >= 15 then return 'limited'; end if;

  update public.nfe_dfe_lookup_limits
    set attempts = pg_catalog.array_append(recent, stamp),
        lease_id = p_lease_id, lease_until = stamp + interval '45 seconds'
    where cnpj = p_cnpj and environment = p_environment;
  return 'ready';
end;
$$;

create function public.finish_nfe_dfe_lookup(p_cnpj text, p_environment smallint, p_lease_id uuid, p_blocked boolean)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.nfe_dfe_lookup_limits
    set lease_id = null, lease_until = null,
        blocked_until = case when p_blocked then pg_catalog.clock_timestamp() + interval '1 hour' else blocked_until end
    where cnpj = p_cnpj and environment = p_environment and lease_id = p_lease_id;
$$;

revoke all on function public.reserve_nfe_dfe_lookup(text, smallint, uuid) from public, anon, authenticated;
revoke all on function public.finish_nfe_dfe_lookup(text, smallint, uuid, boolean) from public, anon, authenticated;
grant execute on function public.reserve_nfe_dfe_lookup(text, smallint, uuid) to service_role;
grant execute on function public.finish_nfe_dfe_lookup(text, smallint, uuid, boolean) to service_role;
