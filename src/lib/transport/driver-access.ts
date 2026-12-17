import "server-only";

import { createServerSupabaseClient, createServiceClient } from "@/lib/supabase/server";

export const transportUuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function getTransportDriverContext() {
  const session = await createServerSupabaseClient();
  const { data: { user } } = await session.auth.getUser();
  if (!user) return { ok: false as const, reason: "unauthorized" as const };
  const db = createServiceClient();
  const [{ data: link, error }, { data: profile, error: profileError }] = await Promise.all([
    db.from("transport_driver_accounts").select("company_id,driver_id").eq("user_id", user.id).eq("active", true).maybeSingle(),
    db.from("profiles").select("id").eq("id", user.id).maybeSingle()
  ]);
  if (error || profileError || profile || !link) return { ok: false as const, reason: "forbidden" as const };
  const [{ data: driver }, { data: company }] = await Promise.all([
    db.from("transport_drivers").select("full_name").match({ company_id: link.company_id, id: link.driver_id, status: "ativo" }).maybeSingle(),
    db.from("companies").select("id").match({ id: link.company_id, active: true, service_segment: "transportadora" }).maybeSingle()
  ]);
  if (!driver || !company) return { ok: false as const, reason: "forbidden" as const };
  return { ok: true as const, db, companyId: link.company_id as string, driverId: link.driver_id as string, userId: user.id, name: driver.full_name as string };
}

export type DriverAccess = Extract<Awaited<ReturnType<typeof getTransportDriverContext>>, { ok: true }>;

export async function readDriverTrip(access: DriverAccess, tripId: string) {
  if (!transportUuid.test(tripId)) return null;
  const { data } = await access.db.from("transport_trips").select("id,trip_number,client_id,sender_client_id,recipient_client_id,vehicle_id,trailer_id,payer_role,status,cargo_description,gross_weight_kg,cargo_value,freight_value,origin_city,origin_state,origin_city_code,destination_city,destination_state,destination_city_code,scheduled_departure_at").match({ company_id: access.companyId, driver_id: access.driverId, id: tripId }).maybeSingle();
  return data;
}
