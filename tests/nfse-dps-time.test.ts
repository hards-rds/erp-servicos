import assert from "node:assert/strict";
import test from "node:test";
import { buildDpsXml, type NfseNationalInput } from "../src/lib/integrations/nfse-national.ts";

const input: NfseNationalInput = {
  documentId: "documento-dps",
  company: { name: "Emitente", document: "04.252.011/0001-10", fiscal_settings: { cityCode: "3170206" } },
  client: { legal_name: "Tomador", document: "529.982.247-25", fiscal_email: null, phone: null, address: null },
  entry: { id: "entrada-dps", description: "Servico", competence: "2026-12", net_amount: 100 },
  fiscalData: { serviceCode: "010701" }
};

test("a margem no horario da DPS cobre a diferenca registrada na rejeicao E0008", () => {
  const now = new Date("2026-12-04T11:14:43.947-03:00");
  const dps = buildDpsXml(input, now);
  const issuedAt = dps.xml.match(/<dhEmi>([^<]+)<\/dhEmi>/)?.[1];
  assert.equal(issuedAt, "2026-12-04T11:14:38-03:00");
  assert.ok(Date.parse(issuedAt!) <= Date.parse("2026-12-04T11:14:42.3147464-03:00"));
  assert.match(dps.xml, /<dCompet>2026-12-01<\/dCompet>/);
  assert.equal(dps.id, buildDpsXml(input, new Date(now.getTime() + 10_000)).id);
});

test("a margem nunca volta ao dia ou mes anterior na virada em Sao Paulo", () => {
  const dps = buildDpsXml(input, new Date("2026-12-01T03:00:02.000Z"));
  assert.match(dps.xml, /<dhEmi>2026-12-01T00:00:00-03:00<\/dhEmi>/);
  assert.match(dps.xml, /<dCompet>2026-12-01<\/dCompet>/);
});
