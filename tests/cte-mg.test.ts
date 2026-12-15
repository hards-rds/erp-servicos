import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import forge from "node-forge";
import { SignedXml } from "xml-crypto";
import { accessKeyDigit, buildCteMg, cteNamespace, validateCteMg, type CteInput } from "../src/domains/transport/cte-mg.ts";
import { buildCteSoap, parseCteXml, readCteResponse, signCte } from "../src/lib/integrations/cte-sefaz-mg.ts";
import { buildDacte, cteBarcodeWidths } from "../src/lib/pdf/dacte.ts";

const address = { state: "MG", city: "Uberlandia", cityCode: "3170206", street: "Rua Teste & Transporte", number: "12", district: "Centro", complement: "", zipCode: "38400100" };
const issuer = { name: "Transportadora de Teste Ltda", document: "11222333000181", ie: "0623079040081", address };
const sender = { name: "Remetente Teste", document: "04252011000110", ie: "0623079040081", address };
const recipient = { name: "Destinatario Teste", document: "52998224725", ie: "", address: { ...address, city: "Uberaba", cityCode: "3170107" } };
const nfeBase = "3126120425201100011055001000000001100000000";
const input: CteInput = {
  environment: "homologacao", modal: "rodoviario", serviceType: "normal", series: 1, issueState: "MG", cfop: "5353", nature: "Transporte de carga",
  issuer, sender, recipient, payer: sender, payerRole: "remetente", origin: address, destination: recipient.address, rntrc: "01234567",
  cargo: { description: "Produtos para teste", weightKg: 100, value: 1200 }, nfeKeys: [nfeBase + accessKeyDigit(nfeBase)], freight: 250, receivable: 250,
  tax: { crt: "3", cst: "00", base: 250, rate: 12, amount: 30, ibsCbs: { ibsCbsCst: "000", ibsCbsTaxClass: "000001", baseAmount: 250, ibsStateRate: 0.1, ibsMunicipalRate: 0, cbsRate: 0.9 } }
};

const time = new Date("2026-12-15T13:00:00Z");
const generate = (data = input) => buildCteMg(data, 1, time, "12345678");
const soap = (payload: string) => `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>${payload}</soap:Body></soap:Envelope>`;
const ds = "http://www.w3.org/2000/09/xmldsig#";

const keys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = "01";
cert.validity.notBefore = new Date("2026-01-01T00:00:00Z");
cert.validity.notAfter = new Date("2028-01-01T00:00:00Z");
cert.setSubject([{ name: "commonName", value: "Teste local CT-e" }]);
cert.setIssuer(cert.subject.attributes);
cert.sign(keys.privateKey, forge.md.sha256.create());
const certificatePem = forge.pki.certificateToPem(cert);
const signer = { certificatePem, privateKeyPem: forge.pki.privateKeyToPem(keys.privateKey) };

function authorizedFixture(operation: "send" | "consult" = "send", keyOverride?: string, digestOverride?: string) {
  const generated = generate();
  const signed = signCte(generated.xml, signer);
  const digest = parseCteXml(signed).getElementsByTagNameNS(ds, "DigestValue").item(0)?.textContent;
  const root = operation === "send" ? "retCTe" : "retConsSitCTe";
  const protocol = `<protCTe versao="4.00"><infProt><tpAmb>2</tpAmb><verAplic>Teste</verAplic><chCTe>${keyOverride || generated.key}</chCTe><dhRecbto>2026-12-15T10:00:00-03:00</dhRecbto><nProt>131260000000001</nProt><digVal>${digestOverride || digest}</digVal><cStat>100</cStat><xMotivo>Autorizado</xMotivo></infProt></protCTe>`;
  const response = soap(`<${root} xmlns="${cteNamespace}" versao="4.00"><tpAmb>2</tpAmb><cUF>31</cUF><verAplic>Teste</verAplic><cStat>${operation === "send" ? "104" : "100"}</cStat><xMotivo>Processado</xMotivo>${protocol}</${root}>`);
  return { ...generated, signed, response };
}

test("CT-e MG uses a valid access key, local time and homologation names", () => {
  const { key, xml, issued } = generate();
  assert.equal(key, "3126121122233300018157001000000001112345678" + accessKeyDigit("3126121122233300018157001000000001112345678"));
  assert.equal(key.length, 44);
  assert.equal(issued, "2026-12-15T09:59:30-03:00");
  assert.equal((xml.match(/SEM VALOR FISCAL/g) || []).length, 2);
  assert.match(xml, /Rua Teste &amp; Transporte/);
  assert.match(xml, /<vTotDFe>250\.00<\/vTotDFe>/);
});

test("blocks production, unsupported service, incomplete documents and mismatched payer", () => {
  const invalid = { ...input, environment: "producao", serviceType: "subcontratacao", series: 890, payer: recipient, nfeKeys: ["1".repeat(44)], rntrc: "123", cfop: "6353" };
  const problems = validateCteMg(invalid).join(" ");
  for (const reason of [/homologacao/, /serie/, /tomador/, /NF-e/, /RNTRC/, /CFOP/]) assert.match(problems, reason);
  assert.throws(() => generate(invalid));
});

test("SOAP posts gzip signed CT-e and queries MG without compression, only in homologation", () => {
  const { key, signed } = authorizedFixture();
  const sending = buildCteSoap("send", signed);
  assert.match(sending.url, /^https:\/\/hcte\.fazenda\.mg\.gov\.br\/.+\/CTeRecepcaoSincV4$/);
  assert.match(sending.action, /CTeRecepcaoSincV4\/cteRecepcao$/);
  const encoded = parseCteXml(sending.body).getElementsByTagName("cteDadosMsg").item(0)?.textContent;
  assert.equal(gunzipSync(Buffer.from(encoded!, "base64")).toString(), signed);
  assert.match(buildCteSoap("consult", key).body, /<tpAmb>2<\/tpAmb><xServ>CONSULTAR<\/xServ>/);
});

test("signature remains valid inside the authorized XML and wrong keys or digests are rejected", () => {
  for (const operation of ["send", "consult"] as const) {
    const { key, signed, response } = authorizedFixture(operation);
    const result = readCteResponse(operation, response, key, signed);
    assert.equal(result.status, "authorized");
    if (result.status !== "authorized") return;
    const signature = parseCteXml(result.authorizedXml).getElementsByTagNameNS(ds, "Signature").item(0)!;
    const verifier = new SignedXml({ publicCert: certificatePem });
    verifier.loadSignature(signature);
    assert.equal(verifier.checkSignature(result.authorizedXml), true);
    assert.throws(() => readCteResponse(operation, authorizedFixture(operation, "1".repeat(44)).response, key, signed), /protocolo/);
    assert.throws(() => readCteResponse(operation, authorizedFixture(operation, undefined, "bad").response, key, signed), /protocolo/);
  }
});

test("duplicate and not-found are pending; an explicit SEFAZ rejection is actionable", () => {
  const { key, signed } = authorizedFixture();
  const result = (tag: string, code: string, env = "2") => soap(`<${tag} xmlns="${cteNamespace}" versao="4.00"><tpAmb>${env}</tpAmb><cUF>31</cUF><cStat>${code}</cStat><xMotivo>Motivo SEFAZ</xMotivo></${tag}>`);
  assert.equal(readCteResponse("send", result("retCTe", "204"), key, signed).status, "pending");
  assert.equal(readCteResponse("consult", result("retConsSitCTe", "217"), key, signed).status, "pending");
  assert.equal(readCteResponse("send", result("retCTe", "215"), key, signed).status, "rejected");
  assert.throws(() => readCteResponse("send", result("retCTe", "215", "1"), key, signed));
});

test("generates DACTE from authorized XML only, with a Code 128C access key", async () => {
  const { key, signed, response } = authorizedFixture();
  const result = readCteResponse("send", response, key, signed);
  assert.equal(result.status, "authorized");
  if (result.status !== "authorized") return;
  const barcode = cteBarcodeWidths(key);
  assert.equal(barcode.length, 25);
  assert.equal(barcode[0], "211232");
  assert.equal(barcode.at(-1), "2331112");
  const pdf = await buildDacte(result.authorizedXml);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  await assert.rejects(() => buildDacte(signed), /autorizado/);
  if (process.env.CTE_FIXTURE_DIR) writeFileSync(join(process.env.CTE_FIXTURE_DIR, "dacte-homologacao.pdf"), pdf);
});

test("signed CT-e, modal, and cteProc match the official 4.00 schemas", { skip: !process.env.CTE_SCHEMA_DIR }, () => {
  const folder = mkdtempSync(join(tmpdir(), "cte-xsd-"));
  function check(name: string, schema: string, xml: string) {
    const file = join(folder, `${name}.xml`);
    writeFileSync(file, xml);
    execFileSync("xmllint", ["--nonet", "--noout", "--schema", join(process.env.CTE_SCHEMA_DIR!, schema), file], { stdio: "pipe" });
  }
  try {
    const { key, signed, response, modalXml } = authorizedFixture();
    check("rodoviario", "cteModalRodoviario_v4.00.xsd", modalXml);
    check("normal", "cte_v4.00.xsd", signed);
    const simples = generate({ ...input, tax: { crt: "1", cst: "", base: 0, rate: 0, amount: 0 } });
    check("simples", "cte_v4.00.xsd", signCte(simples.xml, signer));
    const result = readCteResponse("send", response, key, signed);
    assert.equal(result.status, "authorized");
    if (result.status === "authorized") check("processado", "procCTe_v4.00.xsd", result.authorizedXml);
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
});
