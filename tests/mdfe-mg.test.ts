import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { XMLSerializer } from "@xmldom/xmldom";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { accessKeyDigit, buildCteMg, cteNamespace, type CteInput } from "../src/domains/transport/cte-mg.ts";
import { readMdfeCteSource } from "../src/domains/transport/mdfe-cte-source.ts";
import { buildMdfe, buildMdfeClosure, mdfeNamespace as ns, mdfePilotCompany, mdfePilotEnabled, validMdfeKey, type MdfeInput } from "../src/domains/transport/mdfe-mg.ts";
import { parseCteXml } from "../src/lib/integrations/cte-sefaz-mg.ts";
import { buildMdfeSoap, mdfeResultState, parseMdfeReply, signMdfe } from "../src/lib/integrations/mdfe-svrs.ts";

const ds = "http://www.w3.org/2000/09/xmldsig#";
const address = { state: "MG", city: "Uberlandia", cityCode: "3170206", street: "Rua Teste & Transporte", number: "12", district: "Centro", complement: "", zipCode: "38400100" };
const issuer = { name: "Transportadora Exemplo Ltda", document: "11222333000181", ie: "0623079040081", address };
const sender = { name: "Remetente Exemplo", document: "04252011000110", ie: "0623079040081", address };
const recipient = { name: "Destinatario Exemplo", document: "52998224725", ie: "", address: { ...address, city: "Uberaba", cityCode: "3170107", zipCode: "38010000" } };
const nfeBase = "3126120425201100011055001000000001100000000";
const cte: CteInput = {
  environment: "homologacao", modal: "rodoviario", serviceType: "normal", series: 1, issueState: "MG", cfop: "5353", nature: "Transporte de carga",
  issuer, sender, recipient, payer: sender, payerRole: "remetente", origin: address, destination: recipient.address, rntrc: "01234567",
  cargo: { description: "Carga de teste A & B", weightKg: 1200, value: 8000 }, nfeKeys: [nfeBase + accessKeyDigit(nfeBase)], freight: 250, receivable: 250,
  tax: { crt: "1", cst: "", base: 0, rate: 0, amount: 0 }
};
const time = new Date("2026-12-16T13:00:00Z");
const cteBuilt = buildCteMg(cte, 1, time, "12345678");
const cteProtocol = "131260000000001";
const authorizedCte = `<cteProc xmlns="${cteNamespace}" versao="4.00">${cteBuilt.xml}<protCTe><infProt><tpAmb>2</tpAmb><chCTe>${cteBuilt.key}</chCTe><nProt>${cteProtocol}</nProt><cStat>100</cStat></infProt></protCTe></cteProc>`;
const source = readMdfeCteSource(authorizedCte, cteBuilt.key, cteProtocol);
const input: MdfeInput = {
  ...source, vehicle: { plate: "ABC1D23", uf: "MG", renavam: "01234567891", tare: 8000, capacity: 13000 },
  driver: { name: "Motorista de Teste", cpf: "52998224725" }, fields: {
    axles: "01", body: "02", trailerBody: "02", cargoType: "05", ncm: "94036000", originZip: source.originZip, destinationZip: source.destinationZip, route: "",
    ciot: "123456789123", ciotIssuer: issuer.document, insurer: "Seguradora de Teste", insurerDocument: sender.document, policy: "1234", endorsement: "5678",
    pix: "teste@example.com", due: "2026-12-28", tollProvider: "", tollProof: "", tollValue: "", tollMode: "", tollCategory: ""
  }
};
const keys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = "01";
cert.validity.notBefore = new Date("2026-01-01T00:00:00Z");
cert.validity.notAfter = new Date("2028-01-01T00:00:00Z");
cert.setSubject([{ name: "commonName", value: "MDF-e local test" }]);
cert.setIssuer(cert.subject.attributes);
cert.sign(keys.privateKey, forge.md.sha256.create());
const signer = { certificatePem: forge.pki.certificateToPem(cert), privateKeyPem: forge.pki.privateKeyToPem(keys.privateKey) };
const { key, xml } = buildMdfe(input, 1, time, "12345678");
const signed = signMdfe("send", xml, signer);
const protocol = "931260000000001";
const eventProtocol = "931260000000002";
const event = signMdfe("close", buildMdfeClosure(key, protocol, source.destination.cityCode, time), signer);
const digest = parseCteXml(signed).getElementsByTagNameNS(ds, "DigestValue").item(0)?.textContent;
const soap = (payload: string) => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>${payload}</soap:Body></soap:Envelope>`;
const prot = `<protMDFe versao="3.00"><infProt><tpAmb>2</tpAmb><verAplic>Teste</verAplic><chMDFe>${key}</chMDFe><dhRecbto>2026-12-16T10:00:00-03:00</dhRecbto><nProt>${protocol}</nProt><digVal>${digest}</digVal><cStat>100</cStat><xMotivo>Autorizado</xMotivo></infProt></protMDFe>`;
const closeResult = `<retEventoMDFe xmlns="${ns}" versao="3.00"><infEvento><tpAmb>2</tpAmb><verAplic>Teste</verAplic><cOrgao>31</cOrgao><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><chMDFe>${key}</chMDFe><tpEvento>110112</tpEvento><xEvento>Encerramento</xEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-12-16T10:00:00-03:00</dhRegEvento><nProt>${eventProtocol}</nProt></infEvento></retEventoMDFe>`;
const sendReply = soap(`<retMDFe xmlns="${ns}" versao="3.00"><tpAmb>2</tpAmb><cUF>31</cUF><verAplic>Teste</verAplic><cStat>100</cStat><xMotivo>Autorizado</xMotivo>${prot}</retMDFe>`);

test("pilot can be enabled only for Santos & Felipe, and source needs an authorized homologation CT-e", () => {
  assert.equal(mdfePilotEnabled(mdfePilotCompany, {}), false);
  assert.equal(mdfePilotEnabled(mdfePilotCompany, { MDFE_MG_HOMOLOGATION: "true" }), true);
  assert.equal(mdfePilotEnabled("other", { MDFE_MG_HOMOLOGATION: "true" }), false);
  assert.equal(source.payer, sender.document);
  assert.deepEqual(source.cargo, cte.cargo);
  assert.throws(() => readMdfeCteSource(authorizedCte.replaceAll("<tpAmb>2", "<tpAmb>1"), cteBuilt.key, cteProtocol));
  assert.throws(() => readMdfeCteSource(authorizedCte, cteBuilt.key, "bad protocol"));
});

test("manifest groups the original CT-e, destination, freight and fleet and rejects missing fiscal data", () => {
  assert.ok(validMdfeKey(key));
  assert.match(xml, new RegExp(`<chCTe>${cteBuilt.key}</chCTe>`));
  assert.match(xml, /<qCTe>1<\/qCTe><vCarga>8000.00<\/vCarga>/);
  assert.match(xml, /<tpComp>04<\/tpComp><vComp>250.00<\/vComp>/);
  assert.match(xml, /Carga de teste A &amp; B/);
  assert.doesNotMatch(xml, /<tpTransp>/);
  assert.throws(() => buildMdfe({ ...input, fields: { ...input.fields, axles: "03" } }, 1), /reboque/);
  assert.throws(() => buildMdfe({ ...input, fields: { ...input.fields, ciot: "", ncm: "" } }, 1), /NCM.*CIOT/);
});

test("duplicate or uncertain replies don't enable a new issue; only a consultation can enable a retry", () => {
  const reply = (code: string) => ({ code, reason: "Teste" });
  for (const code of ["204", "539", "609", "999"]) assert.deepEqual(mdfeResultState("send", "enviando", reply(code)), { status: "enviando", retry_allowed: false });
  assert.deepEqual(mdfeResultState("send", "enviando", reply("215")), { status: "rejeitado", retry_allowed: false });
  assert.deepEqual(mdfeResultState("consult", "enviando", reply("217")), { status: "enviando", retry_allowed: true });
  assert.deepEqual(mdfeResultState("close", "encerrando", reply("631")), { status: "encerrando", retry_allowed: false });
  assert.deepEqual(mdfeResultState("consult", "encerrando", reply("132")), { status: "encerrando", retry_allowed: false });
  assert.deepEqual(mdfeResultState("consult", "encerrando", { ...reply("100"), authorization: { protocol, authorizedXml: xml } }), { status: "encerrando", retry_allowed: true });
});

test("SVRS receives signed gzip MDF-e and a plain signed closure, only in homologation", () => {
  const issue = buildMdfeSoap("send", signed);
  const gzip = parseCteXml(issue.body).getElementsByTagName("mdfeDadosMsg").item(0)?.textContent;
  assert.equal(gunzipSync(Buffer.from(gzip!, "base64")).toString(), signed);
  for (const data of [issue, buildMdfeSoap("close", event), buildMdfeSoap("consult", key)]) assert.match(data.url, /^https:\/\/mdfe-homologacao\.svrs\.rs\.gov\.br\/ws\//);
  assert.match(buildMdfeSoap("close", event).body, /<tpEvento>110112<\/tpEvento>.*<cMun>3170107<\/cMun>/);
  assert.throws(() => buildMdfeSoap("send", signed.replace("<tpAmb>2", "<tpAmb>1")));
  assert.throws(() => buildMdfeSoap("close", event.replace("<tpAmb>2", "<tpAmb>1")));
});

test("accepts only matching protocols, preserves signatures, reconciles closure via consultation", () => {
  const authorized = parseMdfeReply("send", sendReply, key, signed).authorization;
  const closed = parseMdfeReply("close", soap(closeResult), key, signed, event).closure;
  assert.equal(authorized?.protocol, protocol);
  assert.equal(closed?.protocol, eventProtocol);
  for (const doc of [authorized?.authorizedXml, closed?.xml]) {
    assert.ok(doc);
    const verifier = new SignedXml({ publicCert: signer.certificatePem });
    verifier.loadSignature(parseCteXml(doc).getElementsByTagNameNS(ds, "Signature").item(0)!);
    assert.equal(verifier.checkSignature(doc), true);
  }
  assert.throws(() => parseMdfeReply("send", sendReply.replace(String(digest), "wrong"), key, signed));
  assert.throws(() => parseMdfeReply("close", soap(closeResult.replace("110112", "110111")), key, signed, event));
  for (const include of [true, false]) {
    const consult = soap(`<retConsSitMDFe xmlns="${ns}" versao="3.00"><tpAmb>2</tpAmb><cStat>132</cStat><xMotivo>Encerrado</xMotivo>${prot}${include ? `<procEventoMDFe versao="3.00">${event}${closeResult}</procEventoMDFe>` : ""}</retConsSitMDFe>`);
    assert.equal(parseMdfeReply("consult", consult, key, signed).closure?.protocol, include ? eventProtocol : undefined);
  }
});

test("MDF-e, modal and closure conform to the official SVRS schemas", { skip: !process.env.MDFE_SCHEMA_DIR }, () => {
  const temp = mkdtempSync(join(tmpdir(), "erp-mdfe-test-"));
  const schema = (name: string, xsd: string, xml: string) => {
    const file = join(temp, `${name}.xml`);
    writeFileSync(file, xml);
    execFileSync("xmllint", ["--nonet", "--noout", "--schema", join(process.env.MDFE_SCHEMA_DIR!, `${xsd}_v3.00.xsd`), file]);
  };
  const serialize = (xml: string, child: string) => new XMLSerializer().serializeToString(parseCteXml(xml).getElementsByTagNameNS(ns, child).item(0)!);
  try {
    const combination = buildMdfe({ ...input, trailer: { ...input.vehicle, plate: "ABC1234" }, fields: { ...input.fields, axles: "03", body: "00", tollProvider: sender.document, tollProof: "1234", tollMode: "01", tollValue: "42,00", tollCategory: "08" } }, 2, time).xml;
    schema("issue", "mdfe", signed);
    schema("road", "mdfeModalRodoviario", serialize(signed, "rodo"));
    schema("road-with-toll-and-trailer", "mdfeModalRodoviario", serialize(combination, "rodo"));
    schema("closure", "eventoMDFe", event);
    schema("closure-detail", "evEncMDFe", serialize(event, "evEncMDFe"));
    schema("authorized", "procMDFe", parseMdfeReply("send", sendReply, key, signed).authorization!.authorizedXml);
    schema("closed", "procEventoMDFe", parseMdfeReply("close", soap(closeResult), key, signed, event).closure!.xml!);
  } finally { rmSync(temp, { recursive: true, force: true }); }
});

test("database rejects other tenants, production, duplicate manifests and direct browser access", async () => {
  const db = new PGlite();
  const trip = "7a5437b1-4774-4c42-9f44-32a116cb4730";
  const cteId = "a2479a69-f0ca-4486-8530-9391b22b49ab";
  const other = "427a9593-627d-479f-93a6-9dd9a1a4705b";
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create table transport_trips (company_id uuid, id uuid, primary key(company_id,id));
      create table cte_documents (company_id uuid, id uuid, primary key(company_id,id));
      insert into transport_trips values ('${mdfePilotCompany}', '${trip}'), ('${other}', '${trip}');
      insert into cte_documents values ('${mdfePilotCompany}', '${cteId}'), ('${other}', '${cteId}');`);
    await db.exec(readFileSync(new URL("../supabase/migrations/20261217154149_mdfe_santos_felipe_homologacao.sql", import.meta.url), "utf8"));
    await db.exec("set role service_role");
    const insert = "insert into mdfe_pilot_documents(company_id,trip_id,cte_id,environment) values ($1,$2,$3,$4) returning document_number";
    await assert.rejects(db.query(insert, [other, trip, cteId, "homologacao"]), /check constraint/);
    await assert.rejects(db.query(insert, [mdfePilotCompany, trip, cteId, "producao"]), /check constraint/);
    const saved = await db.query(insert, [mdfePilotCompany, trip, cteId, "homologacao"]);
    assert.equal(saved.rows.length, 1);
    await assert.rejects(db.query(insert, [mdfePilotCompany, trip, cteId, "homologacao"]), /unique constraint/);
    await db.exec("reset role; set role authenticated");
    await assert.rejects(db.query("select * from mdfe_pilot_documents"), /permission denied/);
  } finally { await db.close(); }
});
