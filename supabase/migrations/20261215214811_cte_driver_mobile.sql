-- Drivers use Supabase Auth without an ERP profile or tenant membership.
create table public.transport_driver_accounts (
  company_id uuid not null,
  driver_id uuid not null,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (company_id, driver_id),
  foreign key (company_id, driver_id) references public.transport_drivers(company_id, id) on delete cascade
);

create table public.cte_homologation_emails (
  company_id uuid not null,
  cte_id uuid not null,
  status text not null default 'pendente' check (status in ('pendente', 'enviando', 'enviado', 'erro', 'incerto')),
  error_message text,
  updated_at timestamptz not null default now(),
  primary key (company_id, cte_id),
  foreign key (company_id, cte_id) references public.cte_documents(company_id, id) on delete cascade
);

alter table public.transport_driver_accounts enable row level security;
alter table public.cte_homologation_emails enable row level security;
revoke all on public.transport_driver_accounts, public.cte_homologation_emails from public, anon, authenticated;
grant select, insert, update, delete on public.transport_driver_accounts, public.cte_homologation_emails to service_role;

create function public.save_cte_driver_trip(p_company uuid, p_driver uuid, p_user uuid, p_trip uuid, p_data jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  existing_driver uuid;
  sender uuid := (p_data->>'sender_client_id')::uuid;
  recipient uuid := (p_data->>'recipient_client_id')::uuid;
  vehicle uuid := (p_data->>'vehicle_id')::uuid;
  driver_payer_role text := p_data->>'payer_role';
  payer uuid := case driver_payer_role when 'remetente' then sender when 'destinatario' then recipient end;
begin
  if not exists (
    select 1 from public.transport_driver_accounts a
    join public.transport_drivers d on d.company_id = a.company_id and d.id = a.driver_id
    join public.companies c on c.id = a.company_id
    where a.company_id = p_company and a.driver_id = p_driver and a.user_id = p_user and a.active
      and d.status = 'ativo' and c.active and c.service_segment = 'transportadora'
      and not exists (select 1 from public.profiles where id = p_user)
  ) then raise exception 'driver_unavailable'; end if;

  if payer is null or not exists (select 1 from public.transport_vehicles v where v.company_id = p_company and v.id = vehicle and v.vehicle_kind <> 'reboque' and v.status = 'ativo')
    or not exists (select 1 from public.clients c where c.company_id = p_company and c.id = sender and c.status = 'ativo')
    or not exists (select 1 from public.clients c where c.company_id = p_company and c.id = recipient and c.status = 'ativo')
  then raise exception 'driver_trip_invalid_relation'; end if;

  select t.driver_id into existing_driver from public.transport_trips t where t.company_id = p_company and t.id = p_trip for update;
  if found then
    if existing_driver <> p_driver then raise exception 'driver_trip_locked'; end if;
    perform 1 from public.cte_documents where company_id = p_company and trip_id = p_trip for update;
    if exists (select 1 from public.cte_documents where company_id = p_company and trip_id = p_trip and status in ('enfileirado', 'autorizado')) then raise exception 'driver_trip_locked'; end if;
    update public.transport_trips set
      vehicle_id = vehicle, client_id = payer, sender_client_id = sender, recipient_client_id = recipient,
      payer_role = driver_payer_role, origin_city = p_data->>'origin_city', origin_city_code = p_data->>'origin_city_code', origin_state = 'MG',
      destination_city = p_data->>'destination_city', destination_city_code = p_data->>'destination_city_code', destination_state = p_data->>'destination_state',
      cargo_description = p_data->>'cargo_description', gross_weight_kg = (p_data->>'gross_weight_kg')::numeric, cargo_value = (p_data->>'cargo_value')::numeric,
      freight_value = (p_data->>'freight_value')::numeric, scheduled_departure_at = (p_data->>'scheduled_departure_at')::timestamptz, updated_at = now()
    where company_id = p_company and id = p_trip and status in ('planejada', 'carregamento');
    if not found then raise exception 'driver_trip_locked'; end if;
    update public.cte_documents set status = 'rascunho', rejection_message = null, request_payload = null, updated_at = now()
    where company_id = p_company and trip_id = p_trip and environment = 'homologacao' and status in ('rascunho', 'validado', 'rejeitado');
  else
    insert into public.transport_trips (id, company_id, driver_id, vehicle_id, client_id, sender_client_id, recipient_client_id, payer_role,
      origin_city, origin_city_code, origin_state, destination_city, destination_city_code, destination_state,
      cargo_description, gross_weight_kg, cargo_value, freight_value, scheduled_departure_at)
    values (p_trip, p_company, p_driver, vehicle, payer, sender, recipient, driver_payer_role,
      p_data->>'origin_city', p_data->>'origin_city_code', 'MG', p_data->>'destination_city', p_data->>'destination_city_code', p_data->>'destination_state',
      p_data->>'cargo_description', (p_data->>'gross_weight_kg')::numeric, (p_data->>'cargo_value')::numeric, (p_data->>'freight_value')::numeric, (p_data->>'scheduled_departure_at')::timestamptz);
  end if;

  delete from public.transport_trip_documents where company_id = p_company and trip_id = p_trip and document_type = 'nfe';
  insert into public.transport_trip_documents (company_id, trip_id, document_type, access_key)
    values (p_company, p_trip, 'nfe', p_data->>'access_key');
end;
$$;
revoke execute on function public.save_cte_driver_trip(uuid, uuid, uuid, uuid, jsonb) from public, authenticated, anon;
grant execute on function public.save_cte_driver_trip(uuid, uuid, uuid, uuid, jsonb) to service_role;
