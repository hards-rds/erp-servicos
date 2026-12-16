import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { cteMailMayRetry, cteTestEmailDestination } from "../src/domains/transport/cte-email.ts";
import { mobileCteDefaults, readMobileTripForm } from "../src/domains/transport/driver-cte.ts";
import { findMgMunicipality, searchMgMunicipalities } from "../src/domains/transport/municipalities-mg.ts";
import { mgMunicipalityRows } from "../src/domains/transport/municipalities-mg-data.ts";
import { readNfeBarcode } from "../src/domains/transport/nfe-barcode.ts";
import { accessKeyDigit, nfeKeyFromPrintedText, normalizeNfeKey } from "../src/domains/transport/nfe-key.ts";
import { cteBarcodeWidths } from "../src/lib/pdf/dacte.ts";

const key = "31261204252011000110550010000000011000000007";
const id = (n: number) => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const company = id(1), user = id(2), driver = id(3), trip = id(4), sender = id(5), recipient = id(6), vehicle = id(7);

function form() {
  const data = new FormData();
  for (const [name, value] of Object.entries({ tripId: trip, senderClientId: sender, recipientClientId: recipient, vehicleId: vehicle, payerRole: "remetente", accessKey: key, originCity: "Uberlandia", originCityCode: "3170206", destinationCity: "Uberaba", destinationCityCode: "3170107", destinationState: "MG", cargoDescription: "Carga de teste", grossWeightKg: "125.25", freightValue: "1.234,56", cargoValue: "2000", scheduledDepartureAt: "2026-12-15T15:00" })) data.set(name, value);
  return data;
}

function barcodeImage(value: string) {
  const widths = cteBarcodeWidths(value);
  const scale = 3;
  const width = 30 * scale + widths.join("").split("").reduce((sum, digit) => sum + Number(digit) * scale, 0);
  const height = 100;
  const pixels = new Uint8ClampedArray(width * height).fill(255);
  let left = 15 * scale;
  for (const symbol of widths) [...symbol].forEach((unit, i) => {
    const size = Number(unit) * scale;
    if (i % 2 === 0) for (let y = 5; y < height - 5; y++) pixels.fill(0, y * width + left, y * width + left + size);
    left += size;
  });
  return { pixels, width, height };
}

test("reads a real Code 128C bitmap and accepts only correct model 55 keys", () => {
  const { pixels, width, height } = barcodeImage(key);
  assert.deepEqual(readNfeBarcode(pixels, width, height), { status: "ok", key });
  const invalid = barcodeImage(`${key.slice(0, -1)}0`);
  assert.deepEqual(readNfeBarcode(invalid.pixels, invalid.width, invalid.height), { status: "invalid_key" });
  pixels.fill(255);
  assert.deepEqual(readNfeBarcode(pixels, width, height), { status: "not_found" });
  assert.equal(normalizeNfeKey(`${key.slice(0, -1)}0`), null);
  assert.equal(normalizeNfeKey("31261211222333000181570010000000011123456786"), null);
});

test("accepts only a unique valid NF-e key in OCR text without guessing digits", () => {
  const groupedKey = key.match(/.{4}/g)!.join(" ");
  assert.equal(nfeKeyFromPrintedText(`CHAVE DE ACESSO\n${groupedKey}\n`), key);
  assert.equal(nfeKeyFromPrintedText(`${key}\n${groupedKey}`), key);
  assert.equal(nfeKeyFromPrintedText(`1 ${groupedKey}`), null);
  assert.equal(nfeKeyFromPrintedText(groupedKey.replace("3126", "3I26")), null);
  assert.equal(nfeKeyFromPrintedText(`${key.slice(0, -1)}0`), null);
  assert.equal(nfeKeyFromPrintedText(`${key.slice(0, 22)}\n${key.slice(22)}`), null);
  const otherBase = `${key.slice(0, -2)}1`;
  assert.equal(nfeKeyFromPrintedText(`${key}\n${otherBase}${accessKeyDigit(otherBase)}`), null);
});

test("validates the mobile trip and handles comma and period decimals without changing values", () => {
  const data = form();
  assert.equal(readMobileTripForm(data).trip?.gross_weight_kg, 125.25);
  assert.equal(readMobileTripForm(data).trip?.freight_value, 1234.56);
  assert.equal(readMobileTripForm(data).trip?.scheduled_departure_at, "2026-12-15T15:00:00-03:00");
  data.set("accessKey", "123456");
  assert.match(readMobileTripForm(data).error || "", /44 digitos/);
});

test("finds MG municipalities by name without requiring accents or punctuation", () => {
  assert.equal(mgMunicipalityRows.length, 853);
  assert.equal(new Set(mgMunicipalityRows.map(([code]) => code)).size, mgMunicipalityRows.length);
  for (const [code, name] of mgMunicipalityRows) {
    assert.match(code, /^31\d{5}$/);
    assert.equal(findMgMunicipality(name)?.code, code);
  }
  assert.deepEqual(findMgMunicipality("  UBERLANDIA "), { name: "Uberlândia", code: "3170206" });
  assert.deepEqual(searchMgMunicipalities("sao joao del rei")[0], { name: "São João del Rei", code: "3162500" });
  assert.ok(searchMgMunicipalities("sao").length <= 6);
  assert.deepEqual(searchMgMunicipalities("S"), []);
  assert.equal(findMgMunicipality("Campinas"), undefined);
});

test("stores the official MG origin name and rejects a mismatched or missing code", () => {
  const data = form();
  const parsed = readMobileTripForm(data);
  assert.equal(parsed.trip?.origin_city, "Uberlândia");
  assert.equal(parsed.trip?.origin_city_code, "3170206");

  data.set("originCity", "Uberaba");
  assert.match(readMobileTripForm(data).error || "", /municipio de Minas Gerais/);
  data.set("originCityCode", "3170107");
  assert.equal(readMobileTripForm(data).trip?.origin_city, "Uberaba");
  data.delete("originCityCode");
  assert.match(readMobileTripForm(data).error || "", /municipio de Minas Gerais/);
});

test("driver cannot select tax rules and mail is confined to one internal recipient", () => {
  const settings = { ibsStateRate: "0.1", ibsMunicipalRate: "0", cbsRate: "0.9", cteDriverDefaults: { series: "2", cfopMg: "5353", icmsMg: "12", integralBase: true } };
  const defaults = mobileCteDefaults(settings, "3", "MG", 250);
  assert.equal(defaults?.cfop, "5353");
  assert.equal(defaults?.tax_data.amount, 30);
  assert.equal(mobileCteDefaults(settings, "3", "SP", 250), null);
  assert.equal(mobileCteDefaults(settings, "2", "MG", 250), null);
  assert.equal(cteTestEmailDestination("homologacao", true), "lucas@mundolivre.com.br");
  assert.equal(cteTestEmailDestination("producao", true), null);
  assert.equal(cteTestEmailDestination("homologacao", false), null);
  assert.equal(cteMailMayRetry("incerto"), false);
});

test("SQL keeps drivers isolated, saves trips and references atomically, and locks issued trips", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users (id uuid primary key);
      create table public.profiles (id uuid primary key);
      create table public.companies (id uuid primary key, active boolean, service_segment text);
      create table public.transport_drivers (company_id uuid, id uuid, status text, primary key (company_id,id));
      create table public.transport_vehicles (company_id uuid, id uuid, status text, vehicle_kind text);
      create table public.clients (company_id uuid, id uuid, status text);
      create table public.transport_trips (
        id uuid primary key, company_id uuid, driver_id uuid, vehicle_id uuid, client_id uuid, sender_client_id uuid, recipient_client_id uuid,
        payer_role text, origin_city text, origin_city_code text, origin_state text, destination_city text, destination_city_code text, destination_state text,
        cargo_description text, gross_weight_kg numeric, cargo_value numeric, freight_value numeric, scheduled_departure_at timestamptz, updated_at timestamptz default now(), status text default 'planejada');
      create table public.transport_trip_documents (company_id uuid, trip_id uuid, document_type text, access_key text, unique(company_id,access_key));
      create table public.cte_documents (company_id uuid, id uuid, trip_id uuid, status text, environment text, rejection_message text, request_payload jsonb, updated_at timestamptz, primary key(company_id,id));
      insert into auth.users values ('${user}');
      insert into public.companies values ('${company}',true,'transportadora');
      insert into public.transport_drivers values ('${company}','${driver}','ativo');
      insert into public.transport_vehicles values ('${company}','${vehicle}','ativo','tracao');
      insert into public.clients values ('${company}','${sender}','ativo'), ('${company}','${recipient}','ativo');
      grant select, insert, update, delete on all tables in schema public to service_role;
    `);
    await db.exec(readFileSync(new URL("../supabase/migrations/20261215214811_cte_driver_mobile.sql", import.meta.url), "utf8"));
    await db.query("insert into transport_driver_accounts(company_id,driver_id,user_id) values ($1,$2,$3)", [company, driver, user]);
    const input = readMobileTripForm(form()).trip;
    const save = (tripId = trip, userId = user) => db.query("select public.save_cte_driver_trip($1,$2,$3,$4,$5)", [company, driver, userId, tripId, JSON.stringify(input)]);
    await db.exec("set role authenticated");
    await assert.rejects(save(), /permission denied/);
    await assert.rejects(db.exec("select * from transport_driver_accounts"), /permission denied/);
    await assert.rejects(db.exec("select * from cte_homologation_emails"), /permission denied/);
    await db.exec("reset role; set role service_role");
    await assert.rejects(save(trip, id(99)), /driver_unavailable/);
    await save();
    await save();
    await assert.rejects(save(id(42)), /duplicate key/);
    assert.deepEqual((await db.query("select id, driver_id, client_id from transport_trips")).rows, [{ id: trip, driver_id: driver, client_id: sender }]);
    assert.equal((await db.query("select access_key from transport_trip_documents")).rows.length, 1);
    await db.query("insert into cte_documents values ($1,$2,$3,'autorizado','homologacao',null,null,now())", [company, id(88), trip]);
    const queue = () => db.query("insert into cte_homologation_emails(company_id,cte_id) values ($1,$2)", [company, id(88)]);
    await queue();
    await assert.rejects(queue(), /duplicate key/);
    await assert.rejects(save(), /driver_trip_locked/);
    await db.query("update transport_driver_accounts set active=false");
    await assert.rejects(save(), /driver_unavailable/);
  } finally { await db.close(); }
});
