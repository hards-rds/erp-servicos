import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { accessKeyDigit } from "../src/domains/transport/nfe-key.ts";
import { buildNfeDfeRequest, readNfeDfeResponse, type NfeDfeLookup } from "../src/lib/integrations/nfe-dfe.ts";
import { driverNfeLookupEnvironment } from "../src/lib/transport/nfe-lookup-config.ts";

const query: NfeDfeLookup = { key: "31261204252011000110550010000000011000000007", cnpj: "04252011000110", environment: 2 };
const fixture = readFileSync(new URL("./fixtures/nfe-driver-test.xml", import.meta.url), "utf8");

function response(code: number, docs = "", environment = 2) {
  return `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
    <nfeDistDFeInteresseResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe">
      <nfeDistDFeInteresseResult><retDistDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">
        <tpAmb>${environment}</tpAmb><cStat>${code}</cStat><loteDistDFeInt>${docs}</loteDistDFeInt>
      </retDistDFeInt></nfeDistDFeInteresseResult>
    </nfeDistDFeInteresseResponse>
  </soap:Body></soap:Envelope>`;
}
const documentZip = (xml: string, schema = "procNFe_v4.00.xsd") =>
  `<docZip schema="${schema}">${gzipSync(xml).toString("base64")}</docZip>`;

test("NF-e lookup is off by default, scoped to one company and independent of CT-e flags", () => {
  const company = "empresa-piloto";
  assert.equal(driverNfeLookupEnvironment(company, { CTE_MG_HOMOLOGATION: "true" }), null);
  assert.equal(driverNfeLookupEnvironment("outra-empresa", { NFE_DFE_LOOKUP_COMPANY_ID: company, NFE_DFE_LOOKUP_ENV: "homologation" }), null);
  assert.equal(driverNfeLookupEnvironment(company, { NFE_DFE_LOOKUP_COMPANY_ID: company, NFE_DFE_LOOKUP_ENV: "production" }), null);
  assert.equal(driverNfeLookupEnvironment(company, { NFE_DFE_LOOKUP_COMPANY_ID: company, NFE_DFE_LOOKUP_ENV: "homologation" }), 2);
  assert.equal(driverNfeLookupEnvironment(company, { NFE_DFE_LOOKUP_COMPANY_ID: company, NFE_DFE_LOOKUP_ENV: "production-readonly" }), 1);
});

test("uses the official one-key distribution operation in the configured NF-e environment", () => {
  const homologation = buildNfeDfeRequest(query);
  assert.equal(new URL(homologation.url).hostname, "hom1.nfe.fazenda.gov.br");
  assert.match(homologation.action, /\/NFeDistribuicaoDFe\/nfeDistDFeInteresse$/);
  assert.ok(homologation.body.includes(`<consChNFe><chNFe>${query.key}</chNFe></consChNFe>`));
  assert.match(homologation.body, /<tpAmb>2<\/tpAmb>/);
  const production = buildNfeDfeRequest({ ...query, environment: 1 });
  assert.equal(new URL(production.url).hostname, "www1.nfe.fazenda.gov.br");
  assert.match(production.body, /<tpAmb>1<\/tpAmb>/);
  assert.doesNotMatch(production.body, /distNSU|consNSU|CTeRecepcao/);
  assert.throws(() => buildNfeDfeRequest({ ...query, cnpj: "1</CNPJ>" }));
});

test("accepts only the authorized XML for the requested key and environment", () => {
  const zip = documentZip(fixture);
  const found = readNfeDfeResponse(response(138, zip), query);
  assert.equal(found.status, "found");
  if (found.status === "found") {
    assert.equal(found.data.key, query.key);
    assert.equal(found.data.senderDocument, query.cnpj);
    assert.equal(found.data.weight, "15.725");
  }
  const base = query.key.slice(0, -2) + "1";
  const other = fixture.replaceAll(query.key, base + accessKeyDigit(base));
  assert.equal(readNfeDfeResponse(response(138, documentZip(other)), query).status, "error");
  assert.equal(readNfeDfeResponse(response(138, zip, 1), query).status, "error");
  assert.equal(readNfeDfeResponse(response(138, documentZip(fixture.replaceAll("<tpAmb>2</tpAmb>", "<tpAmb>1</tpAmb>"))), query).status, "error");
  assert.equal(readNfeDfeResponse(response(138, zip + zip), query).status, "error");
  assert.equal(readNfeDfeResponse(response(138, documentZip(" ".repeat(5 * 1024 * 1024 + 1))), query).status, "error");
});

test("handles summaries, permission, old documents and throttling without prefilling", () => {
  for (const [code, expected] of [[137, "not_found"], [640, "forbidden"], [632, "expired"], [656, "blocked"], [593, "certificate"]] as const) {
    assert.deepEqual(readNfeDfeResponse(response(code), query), { status: expected, code: String(code) });
  }
  const summary = documentZip("<resNFe />", "resNFe_v1.01.xsd");
  assert.deepEqual(readNfeDfeResponse(response(138, summary), query), { status: "summary", code: "138" });
});

test("limits are atomic per CNPJ and environment, with persistent SEFAZ blocking and no client grants", async () => {
  const db = new PGlite();
  try {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls;");
    await db.exec(readFileSync(new URL("../supabase/migrations/20261216103418_nfe_dfe_lookup_limits.sql", import.meta.url), "utf8"));
    const reserve = (id: string, environment = 2) => db.query<{ result: string }>("select public.reserve_nfe_dfe_lookup($1, $2::smallint, $3) as result", [query.cnpj, environment, id]);
    const finish = (id: string, blocked = false, environment = 2) => db.query("select public.finish_nfe_dfe_lookup($1, $2::smallint, $3, $4)", [query.cnpj, environment, id, blocked]);
    await db.exec("set role authenticated;");
    await assert.rejects(reserve(randomUUID()), /permission denied/);
    await db.exec("reset role; set role service_role;");
    await assert.rejects(db.exec("select * from public.nfe_dfe_lookup_limits"), /permission denied/);
    const leases = [randomUUID(), randomUUID()];
    const concurrent = await Promise.all(leases.map(async (id) => (await reserve(id)).rows[0].result));
    assert.deepEqual([...concurrent].sort(), ["busy", "ready"]);
    const ready = leases[concurrent.indexOf("ready")];
    await finish(randomUUID());
    assert.equal((await reserve(randomUUID())).rows[0].result, "busy");
    await finish(ready, true);
    assert.equal((await reserve(randomUUID())).rows[0].result, "blocked");
    for (let i = 0; i < 15; i++) {
      const id = randomUUID();
      assert.equal((await reserve(id, 1)).rows[0].result, "ready");
      await finish(id, false, 1);
    }
    assert.equal((await reserve(randomUUID(), 1)).rows[0].result, "limited");
    await db.exec("reset role;");
    await db.query("update public.nfe_dfe_lookup_limits set blocked_until = null, lease_id = $1, lease_until = now() - interval '1 minute' where cnpj = $2 and environment = 2", [randomUUID(), query.cnpj]);
    await db.exec("set role service_role;");
    assert.equal((await reserve(randomUUID())).rows[0].result, "blocked");
  } finally {
    await db.close();
  }
});
